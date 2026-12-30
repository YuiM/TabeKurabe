// 検索の言葉を、こだわり条件・人数・ジャンルに読み替える（B-066）。
// ホットペッパーのキーワードは店の紹介文との一致なので、「博多 子連れ ランチ」「新宿 飲み放題 20人」は 0件になる。
// 一方「子連れOK」「ランチ」の条件・人数（宴会の収容人数）で探すと 100店以上ある。
// そこで、条件にある言葉は条件に移し、キーワードには地名や「女子会」のような言葉だけを残す。
// 画面（app.js）とテスト（test/query-words.test.js）の両方から使うので、DOM に触らない関数だけを置く。

// 言葉 → こだわり条件（キーはホットペッパーの条件名。server/sources/hotpepper.js の FILTERS と同じ）。
// 「ママ友ランチ」「子連れランチ」のように語の後ろに付いていても読み替える
const FILTER_WORDS = [
  ["子連れOK", "child"], ["子連れ", "child"], ["子ども連れ", "child"], ["子供連れ", "child"], ["こども連れ", "child"], ["キッズ", "child"],
  ["ランチ", "lunch"],
  ["個室", "private_room"],
  ["飲み放題", "free_drink"],
  ["食べ放題", "free_food"],
  ["お座敷", "tatami"], ["座敷", "tatami"],
  ["掘りごたつ", "horigotatsu"], ["掘りごたつ席", "horigotatsu"], ["堀りごたつ", "horigotatsu"],
  ["貸し切り", "charter"], ["貸切", "charter"], ["貸切OK", "charter"],
  ["禁煙", "non_smoking"], ["禁煙席", "non_smoking"],
  ["駐車場", "parking"], ["駐車場あり", "parking"],
  ["バリアフリー", "barrier_free"], ["車椅子", "barrier_free"], ["車いす", "barrier_free"],
  ["英語メニュー", "english"],
  // B-068：カード・夜遅く（ホットペッパーの「カードOK」「23時以降も営業」）
  ["カードOK", "card"], ["カード可", "card"], ["カード払い", "card"], ["クレジットカード", "card"], ["クレカ", "card"],
  ["深夜営業", "midnight"], ["深夜", "midnight"], ["朝まで", "midnight"], ["24時間営業", "midnight"], ["24時間", "midnight"], ["23時以降", "midnight"],
].sort((a, b) => b[0].length - a[0].length); // 長い言葉を先に（「子連れOK」を「子連れ」より先に）

// 言葉 → ジャンル（ホットペッパーのジャンルコード）。店名の一部のこともあるので、1語そのままのときだけ
const GENRE_WORDS = {
  居酒屋: "G001", 和食: "G004", 洋食: "G005", イタリアン: "G006", フレンチ: "G006", 中華: "G007", 中華料理: "G007",
  焼肉: "G008", 焼き肉: "G008", ホルモン: "G008", 韓国料理: "G017", 韓国: "G017", ラーメン: "G013",
  お好み焼き: "G016", もんじゃ: "G016", カフェ: "G014", カラオケ: "G011",
};

// 人数の選択肢（index.html の #party と同じ「N人〜」）
export const PARTY_STEPS = [4, 6, 8, 10, 15, 20, 30, 50];

// 「20人」「15名」「２０人」→ 20。人数の選択肢のうち、その人数以下でいちばん大きいもの（12人 → 10人〜）
function partyOf(word) {
  const m = word.match(/^(\d{1,3})(人|名)(以上|くらい|ぐらい|程度|前後)?$/);
  if (!m) return null;
  const n = Number(m[1]);
  if (n < PARTY_STEPS[0]) return null;
  return PARTY_STEPS.filter((s) => s <= n).pop();
}

// 予算の選択肢（index.html の #budget-min「N円〜」と #budget「〜N円」と同じ）
export const BUDGET_MIN_STEPS = [2000, 3000, 4000, 5000, 6000, 8000, 10000, 15000];
export const BUDGET_MAX_STEPS = [1000, 2000, 3000, 4000, 5000, 7000, 10000, 15000, 20000];

// 「4000」「4,000」「1万」「1.5万」「5千」→ 円の数。読めなければ NaN
function yen(text) {
  const m = text.match(/^(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)(万|千)?$/);
  if (!m) return NaN;
  const n = Number(m[1].replaceAll(",", "")) * (m[2] === "万" ? 10000 : m[2] === "千" ? 1000 : 1);
  return Number.isInteger(n) ? n : NaN;
}
const NUM = "(\\d{1,3}(?:,\\d{3})+|\\d+(?:\\.\\d+)?)(万|千)?";
const atMost = (n) => BUDGET_MAX_STEPS.find((s) => s >= n) ?? null; // 上限：その金額が入るいちばん小さい選択肢（4500円 → 〜5,000円）
const atLeast = (n) => BUDGET_MIN_STEPS.filter((s) => s <= n).pop() ?? null; // 下限：その金額以下でいちばん大きい選択肢

// 予算の言葉（B-068）。ホットペッパーのキーワードでは「天神 女子会 4000円」は 1店、「天神 女子会」＋〜4,000円は 21店（2026-12-18 の実データ）。
// 「4000円」「4000円まで」「〜4000円」「予算4000」→ 上限、「8000円以上」「1万円〜」→ 下限、
// 「3000〜4000円」→ 下限と上限、「3000円台」→ 3,000円〜・〜4,000円。円か「予算」が付いているときだけ（「2000」だけでは読まない）
function budgetOf(raw) {
  const budget = raw.startsWith("予算");
  const word = (budget ? raw.slice(2) : raw).replace(/^[:：は]/, "");
  const re = (s) => new RegExp(`^${s}$`);
  let m;
  const out = (min, max) => {
    const lo = min == null ? null : atLeast(min);
    let hi = max == null ? null : atMost(max);
    if (lo == null && hi == null) return null;
    if (lo != null && hi != null && lo >= hi) hi = null;
    return { min: lo, max: hi };
  };
  // 範囲：3000〜4000円・3000-4000円・3千〜4千円
  if ((m = word.match(re(`${NUM}円?[〜~\\-ー]${NUM}円?`))) && (budget || word.endsWith("円"))) {
    const a = yen(m[1] + (m[2] ?? "")), b = yen(m[3] + (m[4] ?? ""));
    return a < b ? out(a, b) : null;
  }
  // 「3000円台」：その桁の幅（1万円台 → 1万〜2万）
  if ((m = word.match(re(`${NUM}円台`)))) {
    const a = yen(m[1] + (m[2] ?? ""));
    return a >= 1000 ? out(a, a + (a >= 10000 ? 10000 : 1000)) : null;
  }
  // 下限：8000円以上・1万円から・8000円〜
  if ((m = word.match(re(`${NUM}円(以上|から|〜|~)`)))) return out(yen(m[1] + (m[2] ?? "")), null);
  // 上限：4000円・4000円まで・〜4000円・予算4000
  if ((m = word.match(re(`[〜~]?${NUM}(円)?(以内|まで|以下|くらい|ぐらい|程度|前後)?`))) && (budget || m[3])) {
    const n = yen(m[1] + (m[2] ?? ""));
    return n >= 500 ? out(null, n) : null;
  }
  return null;
}

// 駅からの近さの選択肢（index.html の #walk「徒歩N分まで」と同じ）
export const WALK_STEPS = [3, 5, 10];
const NEAR_STATION = 5; // 「駅近」「駅チカ」「駅前」とだけ打ったとき

// 駅からの近さの言葉（B-069）。「天神 女子会 駅近」は、紹介文に「駅近」と書いた店だけになり 0店だった。
// 「駅近」「駅チカ」「駅前」→ 徒歩5分まで、「徒歩3分以内」「駅から10分」→ その分数が入る選択肢。「天神駅近」は「天神駅」を残す。
// 「札幌駅前」のように駅名の付いた「駅前」は地名なので読まない。「駅そば」は料理のこともあるので読まない
function walkOf(word) {
  if (word === "駅前") return { max: NEAR_STATION, rest: "" };
  let m = word.match(/^(.*?)駅(?:近|近く|近い|の近く|チカ|ちか|から近い|に近い|すぐ)$/);
  if (m) return { max: NEAR_STATION, rest: m[1] && `${m[1]}駅` };
  m = word.match(/^(.*駅)?(?:から|より)?(徒歩)?(\d{1,2})分(?:以内|圏内|まで|以下|くらい|ぐらい|程度)?$/);
  if (!m || !(m[1] || m[2]) || Number(m[3]) < 1) return null;
  const max = WALK_STEPS.find((s) => s >= Number(m[3]));
  return max ? { max, rest: m[1] && m[1] !== "駅" ? m[1] : "" } : null;
}

// 1語の後ろから、こだわり条件の言葉を取れるだけ取る（「ママ友ランチ」→ 残り「ママ友」・lunch）
function peelFilters(word) {
  const found = [];
  let rest = word;
  for (let guard = 0; rest && guard < 4; guard++) {
    const hit = FILTER_WORDS.find(([w]) => rest.endsWith(w));
    if (!hit) break;
    found.unshift(hit);
    rest = rest.slice(0, -hit[0].length);
  }
  return { rest, found };
}

// keyword：入力された言葉。genre：いま選んでいるジャンル（選んでいればジャンルの言葉は読み替えない）
// 戻り値：{ keyword（残りの言葉）, filters（足す条件）, party（人数・なければ null）, genre（なければ null）,
//   budgetMin・budgetMax（予算の選択肢の値・なければ null）, walk（駅から徒歩何分まで・なければ null）, words（読み替えた言葉） }
export function readQueryWords(keyword, { genre = "" } = {}) {
  const words = String(keyword ?? "").normalize("NFKC").split(/\s+/).filter(Boolean);
  const out = { keyword: words.join(" "), filters: [], party: null, genre: null, budgetMin: null, budgetMax: null, walk: null, words: [] };
  const keep = [];
  for (const word of words) {
    const party = partyOf(word);
    if (party && out.party === null) { out.party = party; out.words.push(word); continue; }
    const budget = out.budgetMin === null && out.budgetMax === null ? budgetOf(word) : null;
    if (budget) { out.budgetMin = budget.min; out.budgetMax = budget.max; out.words.push(word); continue; }
    if (!genre && !out.genre && Object.hasOwn(GENRE_WORDS, word)) { out.genre = GENRE_WORDS[word]; out.words.push(word); continue; }
    const peeled = peelFilters(word);
    const { found } = peeled;
    let { rest } = peeled;
    const walk = rest ? walkOf(rest) : null; // 「駅近ランチ」は両方。「駅近 徒歩3分」のように2つあれば短いほう
    if (walk) { out.walk = Math.min(out.walk ?? walk.max, walk.max); out.words.push(walk.rest ? rest.slice(walk.rest.length - 1) : rest); rest = walk.rest; }
    if (!found.length && !walk) { keep.push(word); continue; }
    for (const [w, f] of found) {
      if (!out.filters.includes(f)) out.filters.push(f);
      out.words.push(w);
    }
    if (rest) keep.push(rest);
  }
  if (!out.words.length) return out;
  out.keyword = keep.join(" ");
  return out;
}

// 0件の案内で外した言葉を、投票のタイトル（入力された言葉）からも除く。
// 外す言葉は読み替えの残り（「ママ友ランチ」→「ママ友」）なので、語の頭に付いていればその部分だけ除く（→「ランチ」）
export function dropWordFromTyped(typed, word) {
  return String(typed ?? "").normalize("NFKC").split(/\s+/).filter(Boolean)
    .map((w) => (w.startsWith(word) ? w.slice(word.length) : w)).filter(Boolean).join(" ");
}

// 言葉から読み替えた条件のうち、まだ読み替えたときの値のままのもの（手で変えた・外したものは帯から消す）。
// read：[{ key, value }]、valueOf(key)：いまの値（なければ ""）
export function readConditionsStillOn(read, valueOf) {
  return read.filter(({ key, value }) => valueOf(key) === value);
}

// 「最近の検索」に残す言葉（B-094）。条件に移したあとの残り（「博多」）だけを残すと、開き直して押したときに
// 子連れ・座敷・ランチが消えて別の検索になる。打った言葉のままなら、押したときにもう一度条件に読み替えられる。
// 読み替えた条件をどれか外した・変えたあとは、押すと外した条件が戻ってしまうので、残りの言葉だけにする。
// keyword：いまの検索の言葉、typed：{ typed: 打った言葉, rest: 残り }（なければ null）、valueOf(key)：条件のいまの値（こだわり条件は "on"）
export function wordsToRemember(keyword, typed, valueOf) {
  if (!keyword || typed?.rest !== keyword) return keyword;
  const r = readQueryWords(typed.typed);
  const same = r.keyword === keyword
    && r.filters.every((f) => valueOf(`filter:${f}`) === "on")
    && [["party", r.party], ["genre", r.genre], ["budget_min", r.budgetMin], ["budget_max", r.budgetMax], ["walk_max", r.walk]]
      .every(([key, v]) => v == null || valueOf(key) === String(v));
  return same ? typed.typed : keyword;
}

// URL から検索を戻したとき（再読み込み）に、打った言葉を思い出す（B-094）。URL には残りの言葉と条件しかないので、
// いちばん新しい「最近の検索」が同じ検索（残りの言葉と条件が合う）なら、それを打った言葉とみなす。違えば null
export function typedFromRecent(keyword, last, valueOf) {
  if (!keyword || typeof last !== "string" || last === keyword) return null;
  const typed = { typed: last, rest: keyword };
  return wordsToRemember(keyword, typed, valueOf) === last ? typed : null;
}
