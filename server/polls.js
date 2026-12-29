import crypto from "node:crypto";
import { HttpError } from "./http-utils.js";
import { SHOP_ID } from "./sources/hotpepper.js";
import { MAX_MEMBERS, MAX_MEMBER_NAME, matchMembers, normalizeName } from "../public/poll-members.js";
import { cleanNeedTags, MAX_NEEDS_OTHER } from "../public/poll-needs.js";

export const POLL_TTL_DAYS = 30;
export const MAX_SHOPS = 6;
export const MAX_VOTERS = 50;
const DAY = 24 * 60 * 60 * 1000;
const POLL_ID = /^[A-Za-z0-9_-]{16}$/;
const VOTER = /^[a-f0-9]{32}$/;
export const MAX_DATES = 5;
const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;
const ANSWERS = new Set(["yes", "maybe", "no"]);
export const MAX_COMMENT = 100;

// 日程の候補：「2026-12-18T19:00」形式。実在する日時で、重複なし、最大5つ、古い順に並べる
export function cleanDates(input, now = Date.now()) {
  if (input == null) return [];
  if (!Array.isArray(input) || input.length > MAX_DATES) throw new HttpError(400, `日程は${MAX_DATES}つまで指定できます`);
  const dates = [...new Set(input)];
  for (const d of dates) {
    const t = typeof d === "string" && DATE_TIME.test(d) ? Date.parse(`${d}:00+09:00`) : NaN;
    // 存在しない日付（2月30日など）は Date が繰り上げるので、往復して一致するか確かめる
    const back = Number.isNaN(t) ? "" : new Date(t + 9 * 3600000).toISOString().slice(0, 16);
    if (back !== d) throw new HttpError(400, "日程の形式が正しくありません");
    if (t < now - 86400000 || t > now + 366 * 86400000) throw new HttpError(400, "日程は今日から1年以内で指定してください");
  }
  return dates.sort();
}

// 回答のしめきり：「2026-12-12」形式（日本時間のその日の終わりまで）。今日から60日以内で、
// 日程の候補があるときは、いちばん早い候補の日まで（それより後だと、しめきる前に会が来てしまう）
const DAY_ONLY = /^\d{4}-\d{2}-\d{2}$/;
export const MAX_DEADLINE_DAYS = 60;
const jstDay = (t) => new Date(t + 9 * 3600000).toISOString().slice(0, 10);
export function cleanDeadline(input, dates = [], now = Date.now()) {
  if (input == null || input === "") return null;
  const t = typeof input === "string" && DAY_ONLY.test(input) ? Date.parse(`${input}T00:00:00+09:00`) : NaN;
  if (Number.isNaN(t) || jstDay(t) !== input) throw new HttpError(400, "しめきりの形式が正しくありません");
  if (input < jstDay(now) || input > jstDay(now + MAX_DEADLINE_DAYS * 86400000)) {
    throw new HttpError(400, `しめきりは今日から${MAX_DEADLINE_DAYS}日以内で指定してください`);
  }
  if (dates.length && input > dates[0].slice(0, 10)) throw new HttpError(400, "しめきりは、いちばん早い日程の候補の日までにしてください");
  return input;
}
// しめきりの日の終わり（翌日 0:00 の日本時間）を過ぎたか
export const isPastDeadline = (deadline, now = Date.now()) =>
  Boolean(deadline) && now >= Date.parse(`${deadline}T00:00:00+09:00`) + 86400000;

// 参加する人数（幹事を含む）：2〜50人の整数。null・空なら決めない（B-059）
export function cleanHeadcount(input) {
  if (input == null || input === "") return null;
  if (!Number.isInteger(input) || input < 2 || input > MAX_VOTERS) throw new HttpError(400, `参加する人数は2〜${MAX_VOTERS}人で指定してください`);
  return input;
}

// 参加する人の名前（B-074）：文字列の配列。50人まで・1人20文字まで。重複（表記ゆれ込み）と空は除く。
// 空・null なら名簿なし（null）
export function cleanMembers(input) {
  if (input == null) return null;
  if (!Array.isArray(input) || input.length > MAX_MEMBERS || input.some((n) => typeof n !== "string")) {
    throw new HttpError(400, `参加する人の名前は${MAX_MEMBERS}人まで、文字で指定してください`);
  }
  const seen = new Set();
  const out = [];
  for (const raw of input) {
    const name = cleanText(raw, MAX_MEMBER_NAME);
    const key = normalizeName(name);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(name);
  }
  return out.length ? out : null;
}

// 制御文字を除いて前後の空白を取り、長さを制限する
export function cleanText(v, max) {
  if (typeof v !== "string") return "";
  return v.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/g, "").trim().slice(0, max);
}

// 投票者のトークンはそのまま保存せず、ハッシュにする（DB が漏れても他人になりすませないように）
const hashVoter = (token) => crypto.createHash("sha256").update(token).digest("hex");

export function createPollStore(db, { clock = () => Date.now() } = {}) {
  // 日程ごとの○△×の数と名前。いちばん都合がよい日（○が多い → △が多い）に best を付ける
  function schedule(row, me) {
    const dates = JSON.parse(row.dates ?? "[]");
    if (!dates.length) return { dates: [], schedule: [], myAnswers: {}, decidedDate: null };
    const rows = stmt.answers.all(row.id).map((r) => ({ ...r, answers: JSON.parse(r.answers) }));
    const list = dates.map((date) => {
      const by = (a) => rows.filter((r) => r.answers[date] === a).map((r) => r.name);
      return { date, yes: by("yes"), maybe: by("maybe"), no: by("no") };
    });
    const score = (d) => d.yes.length * 2 + d.maybe.length;
    const top = Math.max(...list.map(score));
    for (const d of list) d.best = top > 0 && score(d) === top;
    return {
      dates,
      schedule: list,
      answerers: rows.length,
      myAnswers: rows.find((r) => r.voter === me)?.answers ?? {},
      decidedDate: row.decided_date ?? null,
    };
  }

  const stmt = {
    insert: db.prepare("INSERT INTO polls (id, title, shop_ids, created_at, owner, dates, deadline, headcount) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"),
    get: db.prepare("SELECT id, title, shop_ids, created_at, owner, decided_shop, dates, decided_date, deadline, headcount, members FROM polls WHERE id = ? AND created_at >= ?"),
    decide: db.prepare("UPDATE polls SET decided_shop = ? WHERE id = ?"),
    decideDate: db.prepare("UPDATE polls SET decided_date = ? WHERE id = ?"),
    // すべて決まったら時刻を残し、決定を取り消したら消す（B-075）
    stampDecided: db.prepare(`UPDATE polls SET decided_at = CASE
      WHEN decided_shop IS NOT NULL AND (dates IS NULL OR decided_date IS NOT NULL) THEN ? END WHERE id = ?`),
    setDeadline: db.prepare("UPDATE polls SET deadline = ? WHERE id = ?"),
    setHeadcount: db.prepare("UPDATE polls SET headcount = ? WHERE id = ?"),
    setMembers: db.prepare("UPDATE polls SET members = ? WHERE id = ?"),
    // お店に投票した人と日程に答えた人を合わせた人数（同じ人は1人と数える）
    countRespondents: db.prepare("SELECT COUNT(*) AS n FROM (SELECT voter FROM votes WHERE poll_id = ? UNION SELECT voter FROM availability WHERE poll_id = ?)"),
    answers: db.prepare("SELECT voter, name, answers FROM availability WHERE poll_id = ? ORDER BY updated_at"),
    countAnswerers: db.prepare("SELECT COUNT(*) AS n FROM availability WHERE poll_id = ?"),
    hasAnswerer: db.prepare("SELECT 1 FROM availability WHERE poll_id = ? AND voter = ?"),
    upsertAnswer: db.prepare(`INSERT INTO availability (poll_id, voter, name, answers, updated_at) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT (poll_id, voter) DO UPDATE SET name = excluded.name, answers = excluded.answers, updated_at = excluded.updated_at`),
    votes: db.prepare("SELECT voter, name, shop_id FROM votes WHERE poll_id = ? ORDER BY updated_at"),
    countVoters: db.prepare("SELECT COUNT(*) AS n FROM votes WHERE poll_id = ?"),
    hasVoter: db.prepare("SELECT 1 FROM votes WHERE poll_id = ? AND voter = ?"),
    upsert: db.prepare(`INSERT INTO votes (poll_id, voter, name, shop_id, updated_at) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT (poll_id, voter) DO UPDATE SET name = excluded.name, shop_id = excluded.shop_id, updated_at = excluded.updated_at`),
    remove: db.prepare("DELETE FROM votes WHERE poll_id = ? AND voter = ?"),
    purge: db.prepare("DELETE FROM polls WHERE created_at < ?"),
    setShops: db.prepare("UPDATE polls SET shop_ids = ? WHERE id = ?"),
    comments: db.prepare("SELECT voter, name, text FROM comments WHERE poll_id = ? ORDER BY updated_at"),
    countCommenters: db.prepare("SELECT COUNT(*) AS n FROM comments WHERE poll_id = ?"),
    hasCommenter: db.prepare("SELECT 1 FROM comments WHERE poll_id = ? AND voter = ?"),
    upsertComment: db.prepare(`INSERT INTO comments (poll_id, voter, name, text, updated_at) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT (poll_id, voter) DO UPDATE SET name = excluded.name, text = excluded.text, updated_at = excluded.updated_at`),
    suggestions: db.prepare("SELECT voter, name, shop_id FROM suggestions WHERE poll_id = ? ORDER BY created_at"),
    insertSuggestion: db.prepare("INSERT INTO suggestions (poll_id, voter, name, shop_id, created_at) VALUES (?, ?, ?, ?, ?)"),
    removeSuggestion: db.prepare("DELETE FROM suggestions WHERE poll_id = ? AND shop_id = ?"),
    removeShopVotes: db.prepare("DELETE FROM votes WHERE poll_id = ? AND shop_id = ?"),
    removeComment: db.prepare("DELETE FROM comments WHERE poll_id = ? AND voter = ?"),
    needs: db.prepare("SELECT voter, name, tags, other FROM needs WHERE poll_id = ? ORDER BY updated_at"),
    countNeeds: db.prepare("SELECT COUNT(*) AS n FROM needs WHERE poll_id = ?"),
    hasNeeds: db.prepare("SELECT 1 FROM needs WHERE poll_id = ? AND voter = ?"),
    upsertNeeds: db.prepare(`INSERT INTO needs (poll_id, voter, name, tags, other, updated_at) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT (poll_id, voter) DO UPDATE SET name = excluded.name, tags = excluded.tags, other = excluded.other, updated_at = excluded.updated_at`),
    removeNeeds: db.prepare("DELETE FROM needs WHERE poll_id = ? AND voter = ?"),
  };
  const cutoff = () => clock() - POLL_TTL_DAYS * DAY;
  // 投票の順番（updated_at）が同じミリ秒で並ばないよう、前回より必ず大きい値にする
  let lastStamp = 0;
  const stamp = () => (lastStamp = Math.max(clock(), lastStamp + 1));

  // 名簿と、お店か日程に答えた人の名前を照らす（ひとことだけの人は答えに数えない。respondents と同じ）
  function memberStatus(row, votes, schedule) {
    const members = row.members ? JSON.parse(row.members) : null;
    if (!members?.length) return { members: null, pending: null, unlisted: null };
    const names = [...votes.map((v) => v.name), ...schedule.flatMap((d) => [...d.yes, ...d.maybe, ...d.no])];
    const { pending, extra } = matchMembers(members, names);
    return { members, pending, unlisted: extra };
  }

  // 食べられない物（B-098）。健康に関わるので、返すのは本人の分だけ。ほかの人の分は幹事にだけ、名前つきで返す。
  // 幹事のいない投票（端末の情報なしで作ったもの）は、伝えても見る人がいないので受け付けない（canTellNeeds）
  function needsStatus(row, me, isOwner) {
    const rows = stmt.needs.all(row.id).map((r) => ({ voter: r.voter, name: r.name, tags: JSON.parse(r.tags), other: r.other }));
    const mine = me && rows.find((r) => r.voter === me);
    return {
      canTellNeeds: Boolean(row.owner),
      myNeeds: mine ? { tags: mine.tags, other: mine.other } : null,
      ...(isOwner ? { needs: rows.map(({ name, tags, other }) => ({ name, tags, other })) } : {}),
    };
  }

  // 2つ以上の書き込みを、全部できるか・何も変えないかのどちらかにする
  function atomically(write) {
    db.exec("BEGIN");
    try {
      write();
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
  }

  // おすすめの店に、足した本人と自分以外の票が入っているか（入っていれば外せない）
  const votedByOthers = (votes, s, me) => votes.some((v) => v.shop_id === s.shop_id && v.voter !== me && v.voter !== s.voter);

  function find(id) {
    if (typeof id !== "string" || !POLL_ID.test(id)) return null;
    return stmt.get.get(id, cutoff()) ?? null;
  }

  function requireVoter(token) {
    if (typeof token !== "string" || !VOTER.test(token)) throw new HttpError(400, "voter が不正です");
    return hashVoter(token);
  }

  return {
    create(input) {
      const ids = Array.isArray(input?.ids) ? [...new Set(input.ids)] : [];
      if (!ids.length || ids.length > MAX_SHOPS || ids.some((i) => typeof i !== "string" || !SHOP_ID.test(i))) {
        throw new HttpError(400, `ids は1〜${MAX_SHOPS}店で指定してください`);
      }
      const title = cleanText(input?.title, 40) || "お店の候補";
      // 作った人（幹事）だけが決定できるよう、端末のトークンをハッシュで覚える（なくても作れる）
      const owner = typeof input?.voter === "string" && VOTER.test(input.voter) ? hashVoter(input.voter) : null;
      const dates = cleanDates(input?.dates, clock());
      const deadline = cleanDeadline(input?.deadline, dates, clock());
      const headcount = cleanHeadcount(input?.headcount);
      stmt.purge.run(cutoff());
      const id = crypto.randomBytes(12).toString("base64url");
      stmt.insert.run(id, title, JSON.stringify(ids), clock(), owner, dates.length ? JSON.stringify(dates) : null, deadline, headcount);
      return { id };
    },

    get(id, voterToken) {
      const row = find(id);
      if (!row) return null;
      const me = typeof voterToken === "string" && VOTER.test(voterToken) ? hashVoter(voterToken) : null;
      const votes = stmt.votes.all(row.id);
      const tally = {};
      for (const v of votes) tally[v.shop_id] = (tally[v.shop_id] ?? 0) + 1;
      // いちばん票の多い店（同点なら複数。票がなければ空）。幹事が「この内容で決める」を1回で押せるように
      const ids = JSON.parse(row.shop_ids);
      const top = Math.max(0, ...ids.map((i) => tally[i] ?? 0));
      const leadingShops = top > 0 ? ids.filter((i) => tally[i] === top) : [];
      const isOwner = Boolean(me && row.owner && me === row.owner);
      const sched = schedule(row, me);
      return {
        id: row.id,
        title: row.title,
        ids,
        expiresAt: new Date(row.created_at + POLL_TTL_DAYS * DAY).toISOString(),
        // 回答のしめきり（目安。過ぎても答えられる。幹事に「決めましょう」と知らせるため）
        deadline: row.deadline ?? null,
        pastDeadline: isPastDeadline(row.deadline, clock()),
        // 参加する人数（なければ null）と、お店か日程に答えた人数（同じ人は1人）。「8人中3人が回答」（B-059）
        headcount: row.headcount ?? null,
        respondents: stmt.countRespondents.get(row.id, row.id).n,
        tally,
        voters: votes.map((v) => ({ name: v.name, shopId: v.shop_id, me: v.voter === me })),
        myVote: votes.find((v) => v.voter === me)?.shop_id ?? null,
        isOwner,
        decided: row.decided_shop ?? null,
        leadingShops,
        // 受け取った人が足したおすすめの店と、足した人の名前（B-073）
        suggestions: stmt.suggestions.all(row.id).map((s) => ({
          shopId: s.shop_id, name: s.name, me: s.voter === me,
          canRemove: !row.decided_shop && (s.voter === me || isOwner) && !votedByOthers(votes, s, me),
        })),
        comments: stmt.comments.all(row.id).map((c) => ({ name: c.name, text: c.text, me: c.voter === me })),
        ...sched,
        // 参加する人の名前と、まだ答えていない人（B-074）。名簿は幹事が入れたものなので、幹事にだけ返す
        ...(isOwner ? memberStatus(row, votes, sched.schedule) : {}),
        ...needsStatus(row, me, isOwner),
      };
    },

    // 幹事が店・日程を決める（null なら決定を取り消す）。店と日程は別々に決められる。決定後はその投票を締め切る
    decide(id, input) {
      const row = find(id);
      if (!row) throw new HttpError(404, "投票が見つかりません（期限切れの可能性があります）");
      const me = requireVoter(input?.voter);
      if (!row.owner || me !== row.owner) throw new HttpError(403, "決定できるのは投票を作った人だけです");
      const hasShop = Object.hasOwn(input, "shopId"), hasDate = Object.hasOwn(input, "date");
      if (!hasShop && !hasDate) throw new HttpError(400, "shopId か date を指定してください");
      // 先に両方を確かめてから、まとめて書き込む（片方だけ決まってエラーを返すことがないように）
      const shopId = hasShop ? input.shopId ?? null : undefined;
      const date = hasDate ? input.date ?? null : undefined;
      if (shopId != null && !JSON.parse(row.shop_ids).includes(shopId)) throw new HttpError(400, "この投票にない店です");
      if (date != null && !JSON.parse(row.dates ?? "[]").includes(date)) throw new HttpError(400, "この投票にない日程です");
      atomically(() => {
        if (hasShop) stmt.decide.run(shopId, row.id);
        if (hasDate) stmt.decideDate.run(date, row.id);
        // すでにすべて決まっていて店や日を変えただけなら、最初の時刻のまま。列を足す前に決まった投票（null）にも、変えた時刻は入れない
        const wasDecided = row.decided_shop && (row.dates == null || row.decided_date);
        const stillDecided = shopId !== null && date !== null;
        if (!(wasDecided && stillDecided)) stmt.stampDecided.run(clock(), row.id);
      });
    },

    // 幹事があとから回答のしめきりを変える・延ばす・なくす（null）（B-054）。決め方は作るときと同じ
    // （今日から60日以内・いちばん早い日程の候補の日まで）。店も日程も決まったあとは変えられない
    setDeadline(id, input) {
      const row = find(id);
      if (!row) throw new HttpError(404, "投票が見つかりません（期限切れの可能性があります）");
      const me = requireVoter(input?.voter);
      if (!row.owner || me !== row.owner) throw new HttpError(403, "しめきりを変えられるのは投票を作った人だけです");
      const dates = JSON.parse(row.dates ?? "[]");
      if (row.decided_shop && (!dates.length || row.decided_date)) throw new HttpError(409, "決定済みです");
      if (!input || !Object.hasOwn(input, "deadline")) throw new HttpError(400, "deadline を指定してください");
      stmt.setDeadline.run(cleanDeadline(input.deadline, dates, clock()), row.id);
    },

    // 幹事が参加する人数を変える・なくす（null）（B-059）。店も日程も決まったあとは変えられない
    setHeadcount(id, input) {
      const row = find(id);
      if (!row) throw new HttpError(404, "投票が見つかりません（期限切れの可能性があります）");
      const me = requireVoter(input?.voter);
      if (!row.owner || me !== row.owner) throw new HttpError(403, "人数を変えられるのは投票を作った人だけです");
      const dates = JSON.parse(row.dates ?? "[]");
      if (row.decided_shop && (!dates.length || row.decided_date)) throw new HttpError(409, "決定済みです");
      if (!input || !Object.hasOwn(input, "headcount")) throw new HttpError(400, "headcount を指定してください");
      stmt.setHeadcount.run(cleanHeadcount(input.headcount), row.id);
    },

    // 幹事が参加する人の名前を入れる・変える・なくす（null・空）（B-074）。店も日程も決まったあとは変えられない
    setMembers(id, input) {
      const row = find(id);
      if (!row) throw new HttpError(404, "投票が見つかりません（期限切れの可能性があります）");
      const me = requireVoter(input?.voter);
      if (!row.owner || me !== row.owner) throw new HttpError(403, "参加する人を変えられるのは投票を作った人だけです");
      const dates = JSON.parse(row.dates ?? "[]");
      if (row.decided_shop && (!dates.length || row.decided_date)) throw new HttpError(409, "決定済みです");
      if (!input || !Object.hasOwn(input, "members")) throw new HttpError(400, "members を指定してください");
      const members = cleanMembers(input.members);
      stmt.setMembers.run(members ? JSON.stringify(members) : null, row.id);
    },

    // 日程の都合（○△×）を答える。日程が決まったら締め切る
    answer(id, input) {
      const row = find(id);
      if (!row) throw new HttpError(404, "投票が見つかりません（期限切れの可能性があります）");
      const dates = JSON.parse(row.dates ?? "[]");
      if (!dates.length) throw new HttpError(400, "この投票には日程がありません");
      if (row.decided_date) throw new HttpError(409, "日程は決定済みです");
      const voter = requireVoter(input?.voter);
      const name = cleanText(input?.name, 20);
      if (!name) throw new HttpError(400, "名前を入れてください（20文字まで）");
      const answers = input?.answers;
      if (!answers || typeof answers !== "object" || Array.isArray(answers)) throw new HttpError(400, "answers が不正です");
      // 候補にない日付は無視する（古い画面から送られても困らないように）。○△×以外の値はエラー
      const clean = {};
      for (const [d, a] of Object.entries(answers)) {
        if (!dates.includes(d)) continue;
        if (!ANSWERS.has(a)) throw new HttpError(400, "answers が不正です");
        clean[d] = a;
      }
      if (!Object.keys(clean).length) throw new HttpError(400, "候補の日程について答えてください");
      const isNew = !stmt.hasAnswerer.get(row.id, voter);
      if (isNew && stmt.countAnswerers.get(row.id).n >= MAX_VOTERS) throw new HttpError(409, `答えられるのは${MAX_VOTERS}人までです`);
      stmt.upsertAnswer.run(row.id, voter, name, JSON.stringify(clean), stamp());
    },

    // 幹事があとから候補の店を足す（合わせて6店まで。決定後は足せない）。投票済みの票はそのまま
    addShops(id, input) {
      const row = find(id);
      if (!row) throw new HttpError(404, "投票が見つかりません（期限切れの可能性があります）");
      const me = requireVoter(input?.voter);
      if (!row.owner || me !== row.owner) throw new HttpError(403, "お店を追加できるのは投票を作った人だけです");
      if (row.decided_shop) throw new HttpError(409, "お店は決定済みです");
      const add = Array.isArray(input?.ids) ? input.ids : [];
      if (!add.length || add.some((i) => typeof i !== "string" || !SHOP_ID.test(i))) throw new HttpError(400, "ids が不正です");
      const ids = [...new Set([...JSON.parse(row.shop_ids), ...add])];
      if (ids.length > MAX_SHOPS) throw new HttpError(400, `候補は合わせて${MAX_SHOPS}店までです`);
      stmt.setShops.run(JSON.stringify(ids), row.id);
    },

    // 受け取った人が、おすすめの店を1店だけ候補に足す（B-073）。合わせて6店まで。
    // しめきりを過ぎたあと・お店の決定後は足せない（みんなが答え終わってから候補が増えないように）
    suggest(id, input) {
      const row = find(id);
      if (!row) throw new HttpError(404, "投票が見つかりません（期限切れの可能性があります）");
      const voter = requireVoter(input?.voter);
      const name = cleanText(input?.name, 20);
      if (!name) throw new HttpError(400, "名前を入れてください（20文字まで）");
      if (typeof input?.shopId !== "string" || !SHOP_ID.test(input.shopId)) throw new HttpError(400, "shopId が不正です");
      if (row.decided_shop) throw new HttpError(409, "お店は決定済みです");
      if (isPastDeadline(row.deadline, clock())) throw new HttpError(409, "しめきりを過ぎたので、お店は足せません");
      const ids = JSON.parse(row.shop_ids);
      if (ids.includes(input.shopId)) throw new HttpError(409, "そのお店は、もう候補にあります");
      if (stmt.suggestions.all(row.id).some((s) => s.voter === voter)) throw new HttpError(409, "おすすめは1人1店までです。変えるときは、先に取り下げてください");
      if (ids.length >= MAX_SHOPS) throw new HttpError(409, `候補は合わせて${MAX_SHOPS}店までです`);
      atomically(() => {
        stmt.insertSuggestion.run(row.id, voter, name, input.shopId, stamp());
        stmt.setShops.run(JSON.stringify([...ids, input.shopId]), row.id);
      });
    },

    // おすすめの店を外す（足した本人か幹事）。幹事が作った候補は外せない。
    // ほかの人がもう投票していれば外せない（知らないうちに票が消えないように）
    unsuggest(id, input) {
      const row = find(id);
      if (!row) throw new HttpError(404, "投票が見つかりません（期限切れの可能性があります）");
      const me = requireVoter(input?.voter);
      const found = stmt.suggestions.all(row.id).find((s) => s.shop_id === input?.shopId);
      if (!found) throw new HttpError(404, "おすすめのお店が見つかりません");
      if (found.voter !== me && !(row.owner && me === row.owner)) throw new HttpError(403, "外せるのは、足した人と投票を作った人だけです");
      if (row.decided_shop) throw new HttpError(409, "お店は決定済みです");
      if (votedByOthers(stmt.votes.all(row.id), found, me)) throw new HttpError(409, "ほかの人が投票しているので、外せません");
      atomically(() => {
        stmt.removeShopVotes.run(row.id, found.shop_id);
        stmt.removeSuggestion.run(row.id, found.shop_id);
        stmt.setShops.run(JSON.stringify(JSON.parse(row.shop_ids).filter((i) => i !== found.shop_id)), row.id);
      });
    },

    // ひとこと（1人1つ。空にすると消える）。決定後も書ける（「遅れます」など）
    comment(id, input) {
      const row = find(id);
      if (!row) throw new HttpError(404, "投票が見つかりません（期限切れの可能性があります）");
      const voter = requireVoter(input?.voter);
      const text = cleanText(input?.text, MAX_COMMENT);
      if (!text) { stmt.removeComment.run(row.id, voter); return; }
      const name = cleanText(input?.name, 20);
      if (!name) throw new HttpError(400, "名前を入れてください（20文字まで）");
      const isNew = !stmt.hasCommenter.get(row.id, voter);
      if (isNew && stmt.countCommenters.get(row.id).n >= MAX_VOTERS) throw new HttpError(409, `ひとことは${MAX_VOTERS}人までです`);
      stmt.upsertComment.run(row.id, voter, name, text, stamp());
    },

    // 食べられない物を幹事に伝える（1人1つ。札も文も空なら消える）（B-098）。
    // 決まったあとも書ける（予約の前に気づいた人が伝えられるように）
    setNeeds(id, input) {
      const row = find(id);
      if (!row) throw new HttpError(404, "投票が見つかりません（期限切れの可能性があります）");
      const voter = requireVoter(input?.voter);
      if (!row.owner) throw new HttpError(409, "この投票には幹事がいないので、伝えられません");
      const tags = cleanNeedTags(input?.tags ?? []);
      if (!tags) throw new HttpError(400, "tags が不正です");
      const other = cleanText(input?.other, MAX_NEEDS_OTHER);
      if (!tags.length && !other) { stmt.removeNeeds.run(row.id, voter); return; }
      const name = cleanText(input?.name, 20);
      if (!name) throw new HttpError(400, "名前を入れてください（20文字まで）");
      const isNew = !stmt.hasNeeds.get(row.id, voter);
      if (isNew && stmt.countNeeds.get(row.id).n >= MAX_VOTERS) throw new HttpError(409, `伝えられるのは${MAX_VOTERS}人までです`);
      stmt.upsertNeeds.run(row.id, voter, name, JSON.stringify(tags), other, stamp());
    },

    vote(id, input) {
      const row = find(id);
      if (!row) throw new HttpError(404, "投票が見つかりません（期限切れの可能性があります）");
      if (row.decided_shop) throw new HttpError(409, "お店は決定済みです");
      const voter = requireVoter(input?.voter);
      const name = cleanText(input?.name, 20);
      if (!name) throw new HttpError(400, "名前を入れてください（20文字まで）");
      if (!JSON.parse(row.shop_ids).includes(input?.shopId)) throw new HttpError(400, "この投票にない店です");
      const isNew = !stmt.hasVoter.get(row.id, voter);
      if (isNew && stmt.countVoters.get(row.id).n >= MAX_VOTERS) throw new HttpError(409, `投票できるのは${MAX_VOTERS}人までです`);
      stmt.upsert.run(row.id, voter, name, input.shopId, stamp());
    },

    unvote(id, input) {
      const row = find(id);
      if (!row) throw new HttpError(404, "投票が見つかりません（期限切れの可能性があります）");
      if (row.decided_shop) throw new HttpError(409, "お店は決定済みです");
      stmt.remove.run(row.id, requireVoter(input?.voter));
    },
  };
}
