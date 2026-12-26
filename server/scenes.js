// 宴会の場面の言葉（B-100）。ホットペッパーのキーワードは店の紹介文との一致なので、「天神 新年会」は 8店・
// 「新宿 打ち上げ」は 0店になる（宴会に使える店は 100店以上あるのに、紹介文にその言葉がないだけ）。
// これらの言葉で探したときは、言葉のある店を先に、そのあとに同じ地名・条件で宴会のできる店を続ける。
// 「女子会」「接待」のように店の雰囲気を選ぶ言葉は入れない（広げると、探しているものと違う店が並ぶ）
const SCENE_WORDS = new Set([
  "新年会", "忘年会", "歓送迎会", "歓迎会", "送別会", "同窓会", "同期会", "慰労会", "打ち上げ", "打上げ", "懇親会", "親睦会",
]);

// 人数を選んでいないとき、「宴会のできる店」とみなす収容人数
export const SCENE_PARTY = 10;

// 「天神 新年会 もつ鍋」→ { words: ["新年会"], rest: "天神 もつ鍋" }。場面の言葉がなければ null
export function splitScene(keyword) {
  const all = String(keyword ?? "").normalize("NFKC").split(/\s+/).filter(Boolean);
  const words = [...new Set(all.filter((w) => SCENE_WORDS.has(w)))];
  return words.length ? { words, rest: all.filter((w) => !SCENE_WORDS.has(w)).join(" ") } : null;
}
