// 投票ページから、おすすめのお店を1店足す（B-073）。
// 受け取った人は1人1店・しめきりまで。幹事は何店でも（合わせて6店まで。決まりはサーバーの server/polls.js と同じ）。
// 画面（app.js）とテスト（test/poll-suggest.test.js）の両方から使うので、DOM に触らない。

export const SUGGEST_SHOWN = 10;
const RADIUS = 1000;

// いま、この人が投票ページからお店を足せるか
export function canSuggest(poll, maxShops) {
  if (!poll || poll.decided || poll.ids.length >= maxShops) return false;
  if (poll.isOwner) return true;
  return !poll.pastDeadline && !(poll.suggestions ?? []).some((s) => s.me);
}

// 探す範囲のまんなか：いまの候補のうち、場所が分かる最初の店
export const suggestCenter = (shops) => shops.find((s) => Number.isFinite(s.lat) && Number.isFinite(s.lng)) ?? null;

// 検索 API に渡す条件。center があればその近く、なければ言葉（地名）だけで探す。
// 言葉があれば近い順、なければおすすめ順。at は会の日時（その日に開いているかを出すため）。探せないときは null
export function suggestParams(word, center, at = null) {
  const keyword = word.trim().slice(0, 100);
  if (!keyword && !center) return null;
  const p = new URLSearchParams({ keyword });
  if (center) {
    p.set("lat", String(center.lat));
    p.set("lng", String(center.lng));
    p.set("radius", String(RADIUS));
    if (keyword) p.set("sort", "distance");
  }
  if (at) p.set("at", at);
  return p;
}

// ホットペッパーから取れなかったか（/api/search は、取れなくても 200 で results を空にして返す）。
// 「見つからなかった」「候補が0店になった」と取り違えないように見る
export const shopsFailed = (data) => Boolean(data.status?.some((s) => s.source === "hotpepper" && !s.ok));

// 見せる店：ホットペッパーの店のうち、まだ候補にないもの。店名に言葉がすべて入る店を先に（店名で探す人のため）
export function suggestList(results, poll, word) {
  const words = word.normalize("NFKC").toLowerCase().split(/\s+/).filter(Boolean);
  const byName = (s) => words.length > 0 && words.every((w) => s.name.normalize("NFKC").toLowerCase().includes(w));
  const list = results.filter((s) => s.hotpepper && !poll.ids.includes(s.id));
  return [...list.filter(byName), ...list.filter((s) => !byName(s))].slice(0, SUGGEST_SHOWN);
}
