// 投票ページを作るときに最初から入れておく値（B-064）。
// 幹事が「投票で決める」を押したら、タイトルと日程を打たずに「作成する」→「LINEで送る」まで進めるようにする。
// 画面（app.js）とテスト（test/poll-defaults.test.js）の両方から使うので、DOM に触らない関数だけを置く。

const addDays = (day, n) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const weekday = (day) => new Date(`${day}T12:00:00Z`).getUTCDay();

// みんなが答えるまでの日数。最初の日程がこれより近いと、しめきり（最初の日程の前日）までに答えがそろわない
export const MIN_LEAD_DAYS = 3;

// 日程の候補の最初の値。
// - 検索で「いつ行く？」を決めていれば（今日・明日・日時指定）、その日時1つ（日にちは決まっていて、来られるかを ○△× で聞く）
// - 決めていなければ、今日から3日以上先の最初の金曜と土曜（ランチで探していれば 12:00、ほかは 19:00）
// today は日本時間の「2026-12-17」、at は「2026-12-19T19:00」か null
export function defaultPollDates({ today, at = null, lunch = false }) {
  if (typeof at === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(at) && at.slice(0, 10) >= today) return [at];
  let fri = addDays(today, MIN_LEAD_DAYS);
  while (weekday(fri) !== 5) fri = addDays(fri, 1);
  const time = lunch ? "12:00" : "19:00";
  return [`${fri}T${time}`, `${addDays(fri, 1)}T${time}`];
}

// タイトルの最初の値。いま探している言葉（「天神 女子会」）があればそれ、なければ前回の投票のタイトル
export function defaultPollTitle({ keyword = "", lastTitle = "" } = {}) {
  const k = String(keyword ?? "").replace(/\s+/g, " ").trim();
  return (k || String(lastTitle ?? "").trim()).slice(0, 40);
}
