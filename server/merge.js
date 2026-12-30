import { externalLinks } from "./sources/links.js";

// 店名を比較用に正規化（全角半角・空白・記号・カッコ内の読み仮名などを除く）
export function normalizeName(name = "") {
  return name
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[（(【\[].*?[）)】\]]/g, "")
    .replace(/[\s・\-‐－—'’"“”.,、。!！?？&＆]/g, "");
}

export function distanceMeters(a, b) {
  if ([a.lat, a.lng, b.lat, b.lng].some((v) => v == null || Number.isNaN(v))) return Infinity;
  const R = 6371000, rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

// 片方の名前がもう片方を含み（「本店」「〇〇店」などの付き方の違いを吸収）、かつ 150m 以内なら同じ店
export function isSameShop(a, b) {
  const na = normalizeName(a.name), nb = normalizeName(b.name);
  if (!na || !nb) return false;
  const nameMatch = na === nb || (Math.min(na.length, nb.length) >= 2 && (na.includes(nb) || nb.includes(na)));
  return nameMatch && distanceMeters(a, b) <= 150;
}

// 各ソースの結果を1店舗1件にまとめる。まとめるのは違うソースどうしだけ。
// 同じソースの店は ID が違えば別の店（「もつ鍋 花」と、同じ建物の「もつ鍋 花 別館」を1つにすると、投票の列が消える。B-091）
export function mergeResults(lists, origin = null) {
  const merged = [];
  for (const entry of lists.flat()) {
    const hit = merged.find((m) => !m.sources.includes(entry.source) && isSameShop(m, entry));
    if (hit) {
      hit.sources.push(entry.source);
      hit[entry.source] = entry[entry.source];
      hit.photo ??= entry.photo;
      hit.genre ??= entry.genre;
      hit.genreCode ??= entry.genreCode;
      if (entry.source === "hotpepper") { hit.name = entry.name; hit.address = entry.address || hit.address; }
    } else {
      merged.push({ ...entry, sources: [entry.source], source: undefined });
    }
  }
  return merged.map((m) => ({
    ...m,
    key: `${m.sources[0]}:${m.id}`,
    links: externalLinks(m.name, m.address),
    distance: origin ? Math.round(distanceMeters(origin, m)) : null,
  }));
}

export function sortResults(items, sort) {
  const rating = (m) => m.google?.rating ?? -1;
  const by = {
    rating: (a, b) => rating(b) - rating(a) || (b.google?.ratingCount ?? 0) - (a.google?.ratingCount ?? 0),
    distance: (a, b) => (a.distance ?? Infinity) - (b.distance ?? Infinity),
    sources: (a, b) => b.sources.length - a.sources.length || rating(b) - rating(a),
    // 予算が安い順：ホットペッパーの予算区分の上限で比べ、予算が分からない店は最後
    budget: (a, b) => (a.hotpepper?.budgetMax ?? Infinity) - (b.hotpepper?.budgetMax ?? Infinity),
    // 予算が高い順（接待で高い店から見たい。B-006）：区分の上限が高い順、同じなら下限が高い順。予算が分からない店は最後
    budget_desc: (a, b) => (b.hotpepper?.budgetMax ?? -1) - (a.hotpepper?.budgetMax ?? -1) || (b.hotpepper?.budgetMin ?? -1) - (a.hotpepper?.budgetMin ?? -1),
    // 駅から近い順：行き方の文から駅までの分数が読めない店は最後（B-069）
    walk: (a, b) => (a.hotpepper?.walk?.minutes ?? Infinity) - (b.hotpepper?.walk?.minutes ?? Infinity) || 0,
  }[sort] ?? (() => 0); // recommend：各サイトが返した順（ホットペッパーのおすすめ順）
  return [...items].sort(by);
}
