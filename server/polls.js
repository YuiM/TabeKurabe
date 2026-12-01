import crypto from "node:crypto";
import { HttpError } from "./http-utils.js";
import { SHOP_ID } from "./sources/hotpepper.js";

export const POLL_TTL_DAYS = 30;
export const MAX_SHOPS = 6;
export const MAX_VOTERS = 50;
const DAY = 24 * 60 * 60 * 1000;
const POLL_ID = /^[A-Za-z0-9_-]{16}$/;
const VOTER = /^[a-f0-9]{32}$/;

// 制御文字を除いて前後の空白を取り、長さを制限する
export function cleanText(v, max) {
  if (typeof v !== "string") return "";
  return v.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/g, "").trim().slice(0, max);
}

// 投票者のトークンはそのまま保存せず、ハッシュにする（DB が漏れても他人になりすませないように）
const hashVoter = (token) => crypto.createHash("sha256").update(token).digest("hex");

export function createPollStore(db, { clock = () => Date.now() } = {}) {
  const stmt = {
    insert: db.prepare("INSERT INTO polls (id, title, shop_ids, created_at, owner) VALUES (?, ?, ?, ?, ?)"),
    get: db.prepare("SELECT id, title, shop_ids, created_at, owner, decided_shop FROM polls WHERE id = ? AND created_at >= ?"),
    decide: db.prepare("UPDATE polls SET decided_shop = ? WHERE id = ?"),
    votes: db.prepare("SELECT voter, name, shop_id FROM votes WHERE poll_id = ? ORDER BY updated_at"),
    countVoters: db.prepare("SELECT COUNT(*) AS n FROM votes WHERE poll_id = ?"),
    hasVoter: db.prepare("SELECT 1 FROM votes WHERE poll_id = ? AND voter = ?"),
    upsert: db.prepare(`INSERT INTO votes (poll_id, voter, name, shop_id, updated_at) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT (poll_id, voter) DO UPDATE SET name = excluded.name, shop_id = excluded.shop_id, updated_at = excluded.updated_at`),
    remove: db.prepare("DELETE FROM votes WHERE poll_id = ? AND voter = ?"),
    purge: db.prepare("DELETE FROM polls WHERE created_at < ?"),
  };
  const cutoff = () => clock() - POLL_TTL_DAYS * DAY;
  // 投票の順番（updated_at）が同じミリ秒で並ばないよう、前回より必ず大きい値にする
  let lastStamp = 0;
  const stamp = () => (lastStamp = Math.max(clock(), lastStamp + 1));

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
      stmt.purge.run(cutoff());
      const id = crypto.randomBytes(12).toString("base64url");
      stmt.insert.run(id, title, JSON.stringify(ids), clock(), owner);
      return { id };
    },

    get(id, voterToken) {
      const row = find(id);
      if (!row) return null;
      const me = typeof voterToken === "string" && VOTER.test(voterToken) ? hashVoter(voterToken) : null;
      const votes = stmt.votes.all(row.id);
      const tally = {};
      for (const v of votes) tally[v.shop_id] = (tally[v.shop_id] ?? 0) + 1;
      return {
        id: row.id,
        title: row.title,
        ids: JSON.parse(row.shop_ids),
        expiresAt: new Date(row.created_at + POLL_TTL_DAYS * DAY).toISOString(),
        tally,
        voters: votes.map((v) => ({ name: v.name, shopId: v.shop_id, me: v.voter === me })),
        myVote: votes.find((v) => v.voter === me)?.shop_id ?? null,
        isOwner: Boolean(me && row.owner && me === row.owner),
        decided: row.decided_shop ?? null,
      };
    },

    // 幹事が店を決める（shopId が null なら決定を取り消す）。決定後は投票できない
    decide(id, input) {
      const row = find(id);
      if (!row) throw new HttpError(404, "投票が見つかりません（期限切れの可能性があります）");
      const me = requireVoter(input?.voter);
      if (!row.owner || me !== row.owner) throw new HttpError(403, "決定できるのは投票を作った人だけです");
      const shopId = input?.shopId ?? null;
      if (shopId !== null && !JSON.parse(row.shop_ids).includes(shopId)) throw new HttpError(400, "この投票にない店です");
      stmt.decide.run(shopId, row.id);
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
