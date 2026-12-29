// 最初の画面の「あなたの投票」：この端末で作った・開いた投票と、いまの様子（B-106）。
// 覚えるのは投票の ID・タイトル・候補の店の名前だけで、端末の中にだけ置く（いまの様子は毎回サーバーに聞く）。
// 画面（app.js）とテスト（test/my-polls.test.js）の両方から使うので、DOM に触らない。

export const MAX_MY_POLLS = 5;
// 会が終わってもこの日数は残す（割り勘・お礼の連絡のため）
export const KEEP_DAYS_AFTER = 3;
const POLL_ID = /^[A-Za-z0-9_-]{16}$/;

// 保存してあった一覧を読む。形の違うもの・壊れたものは捨てる
export function readMyPolls(saved) {
  if (!Array.isArray(saved)) return [];
  const seen = new Set();
  return saved.filter((e) => {
    if (typeof e?.id !== "string" || !POLL_ID.test(e.id) || typeof e.title !== "string" || seen.has(e.id)) return false;
    seen.add(e.id);
    return true;
  }).slice(0, MAX_MY_POLLS)
    .map(({ id, title, shops }) => ({ id, title, shops: shops && typeof shops === "object" && !Array.isArray(shops) ? shops : {} }));
}

// 開いた投票をいちばん上にして覚える。店の名前は、取れなかった店の分だけ前に覚えたものを使う
export function rememberPoll(list, poll, shops) {
  const before = list.find((e) => e.id === poll.id)?.shops ?? {};
  const names = Object.fromEntries(poll.ids.map((id) => [id, shops.find((s) => s.id === id)?.name ?? before[id]]).filter(([, n]) => typeof n === "string"));
  return [{ id: poll.id, title: poll.title, shops: names }, ...list.filter((e) => e.id !== poll.id)].slice(0, MAX_MY_POLLS);
}

// まだ答えていない人数（参加する人数を決めていなければ、名前を入れた人のうちまだの人数。どちらもなければ null。予定より多く答えても 0）
export const remaining = (poll) => (poll?.headcount ? Math.max(0, poll.headcount - (poll.respondents ?? 0))
  : poll?.members?.length ? (poll.pending?.length ?? 0) : null);

// 会が終わって数日たったか（日程のない投票は、ページの期限が切れるまで残す）
export function isOver(poll, today) {
  const last = poll.decidedDate ?? poll.dates?.at(-1);
  if (!last) return false;
  return Date.parse(`${today}T00:00:00Z`) - Date.parse(`${last.slice(0, 10)}T00:00:00Z`) > KEEP_DAYS_AFTER * 86400000;
}

// 一覧の1行。state：act（あなたの番。tag に札の言葉）/ wait（待っている）/ done（決まった）
export function pollStatus(poll, { today, shopName, fmtDate, fmtDay }) {
  const needDate = Boolean(poll.dates?.length && !poll.decidedDate);
  if (poll.decided && !needDate) {
    return { state: "done", text: [poll.decidedDate && fmtDate(poll.decidedDate), shopName(poll.decided)].filter(Boolean).join(" ") || "お店が決まりました" };
  }
  const half = poll.decided ? "お店は決まりました。" : poll.decidedDate ? `${fmtDate(poll.decidedDate)}に決まりました。` : "";
  const rest = poll.decided ? "日程" : "お店";
  const answeredShop = Boolean(poll.myVote), answeredDate = Object.keys(poll.myAnswers ?? {}).length > 0;
  const count = poll.respondents ?? 0;
  const left = remaining(poll);
  const progress = poll.headcount ? `${poll.headcount}人中${count}人が回答` : count ? `${count}人が回答` : "まだ回答がありません";
  const limit = !poll.deadline ? "" : poll.pastDeadline ? "しめきりを過ぎました"
    : poll.deadline === today ? "しめきりは今日" : `しめきりは${fmtDay(poll.deadline)}`;
  const line = (...parts) => half + parts.filter(Boolean).join("、");

  if (poll.isOwner) {
    if (count && left === 0) return { state: "act", tag: "決めどき", text: line(half ? `${rest}を決めましょう` : "全員が答えました") };
    if (count && poll.pastDeadline) return { state: "act", tag: "決めどき", text: line(limit, progress) };
    return { state: "wait", text: line(progress, limit) };
  }
  // 受け取った人：まだ決まっていないもののうち、答えていないものがあれば「あなたの番」
  const missing = [!poll.decided && !answeredShop && "お店", needDate && !answeredDate && "日程"].filter(Boolean);
  if (missing.length) return { state: "act", tag: "未回答", text: line(`${missing.join("と")}にまだ答えていません`, limit) };
  return { state: "wait", text: line("回答ずみ", progress) };
}
