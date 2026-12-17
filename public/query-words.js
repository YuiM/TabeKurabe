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
// 戻り値：{ keyword（残りの言葉）, filters（足す条件）, party（人数・なければ null）, genre（なければ null）, words（読み替えた言葉） }
export function readQueryWords(keyword, { genre = "" } = {}) {
  const words = String(keyword ?? "").normalize("NFKC").split(/\s+/).filter(Boolean);
  const out = { keyword: words.join(" "), filters: [], party: null, genre: null, words: [] };
  const keep = [];
  for (const word of words) {
    const party = partyOf(word);
    if (party && out.party === null) { out.party = party; out.words.push(word); continue; }
    if (!genre && !out.genre && Object.hasOwn(GENRE_WORDS, word)) { out.genre = GENRE_WORDS[word]; out.words.push(word); continue; }
    const { rest, found } = peelFilters(word);
    if (!found.length) { keep.push(word); continue; }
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
