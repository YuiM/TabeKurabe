// 食べログ・一休レストランは公開 API がなく、利用規約で自動取得を禁止しているため、
// データは取得せず「店名で検索した結果ページ」へのリンクだけを作る。

const PREFS = {
  北海道: "hokkaido", 青森県: "aomori", 岩手県: "iwate", 宮城県: "miyagi", 秋田県: "akita", 山形県: "yamagata", 福島県: "fukushima",
  茨城県: "ibaraki", 栃木県: "tochigi", 群馬県: "gunma", 埼玉県: "saitama", 千葉県: "chiba", 東京都: "tokyo", 神奈川県: "kanagawa",
  新潟県: "niigata", 富山県: "toyama", 石川県: "ishikawa", 福井県: "fukui", 山梨県: "yamanashi", 長野県: "nagano", 岐阜県: "gifu",
  静岡県: "shizuoka", 愛知県: "aichi", 三重県: "mie", 滋賀県: "shiga", 京都府: "kyoto", 大阪府: "osaka", 兵庫県: "hyogo",
  奈良県: "nara", 和歌山県: "wakayama", 鳥取県: "tottori", 島根県: "shimane", 岡山県: "okayama", 広島県: "hiroshima", 山口県: "yamaguchi",
  徳島県: "tokushima", 香川県: "kagawa", 愛媛県: "ehime", 高知県: "kochi", 福岡県: "fukuoka", 佐賀県: "saga", 長崎県: "nagasaki",
  熊本県: "kumamoto", 大分県: "oita", 宮崎県: "miyazaki", 鹿児島県: "kagoshima", 沖縄県: "okinawa",
};

// ホットペッパーの店名には、店名の前に宣伝文句や業態が付くことが多い。
// 例：「宴会飲み放題無制限 はかた料理専門店 はかた商店 志木店」→ 店名は「はかた商店」
const GENERIC = /^(個室|完全個室|全席個室)?(居酒屋|大衆居酒屋|酒場|焼肉|焼鳥|焼き鳥|炭火焼鳥|炭火焼き鳥|串焼き|串カツ|もつ鍋|しゃぶしゃぶ|寿司|鮨|ラーメン|中華|中華料理|韓国料理|イタリアン|フレンチ|スペインバル|バル|ダイニング|ダイニングバー|和食|創作和食|創作料理|海鮮|肉バル|食べ放題|飲み放題|カフェ|バー)$/;
// 宣伝文句らしい語（これを含む語は店名として使わない）
const PROMO = /(飲み放題|食べ放題|無制限|個室|宴会|喫煙|禁煙|貸切|専門店|料理店|居酒屋|名物|自慢|×|[!！♪★☆])/;
// 支店名（「渋谷店」「本店」「駅前店」など）。「商店」「飯店」「酒店」は店名の一部なので除く
const BRANCH = /^(?!.*(商店|飯店|酒店|専門店|料理店|名店)$).+店$/;
// 場所を表す語（「キャナルシティ博多前」「博多駅筑紫口」など）も支店名と同じに扱う
const PLACE = /^.{2,}(前|駅|口|通り|周辺|近く)$/;
const ASCII = /^[\x20-\x7e]+$/;

// 英語の業態語（「kitchen&drinks」「Bar and Grill」など）。店名として使わない
const GENERIC_EN = /^(the|and|bar|grill|kitchen|drinks?|dining|bistro|cafe|café|restaurant|izakaya)$/i;
const KANA = /^[\p{Script=Katakana}ー・･]+$/u;
const script = (t) => (ASCII.test(t) ? "en" : KANA.test(t) ? "kana" : "ja");

// 食べログの検索は「店名にその文字列を含む」で絞り込むため、店名の核になる語だけを使う。
// 空白で区切った語は「すべてを含む」で探すので、カタカナ・英字で続く店名（「オザミ トーキョー」）はまとめて使う。
// 食べログは英字の店名もカタカナで見つかる（「トーキョー」で「TAKE TOKYO」）ため、英字よりカタカナ・日本語の語を選ぶ
export function coreName(name = "") {
  const tokens = name.normalize("NFKC")
    .replace(/[【\[(（].*?[】\])）]/g, " ")
    .replace(/[-~〜][^-~〜\s]+[-~〜]/g, " ") // 「平成屋-へいせいや-」の読み仮名
    .split(/\s+/).filter(Boolean);
  if (!tokens.length) return name;
  if (tokens.every((t) => ASCII.test(t))) return tokens.join(" "); // 「LE BISTRO AKi」のような英字の店名はそのまま
  const isBranch = (t) => BRANCH.test(t) || PLACE.test(t);
  const isGenericEn = (t) => ASCII.test(t) && t.split(/[&+]/).every((w) => !w || GENERIC_EN.test(w));
  const isName = (t) => !GENERIC.test(t) && !PROMO.test(t) && !isBranch(t) && !isGenericEn(t);
  // 店名らしい語を、同じ文字の種類（カタカナ・英字）で続くものはひとまとまりにして並べる
  const phrases = (list) => {
    const out = [];
    let prev = null;
    for (const t of list) {
      if (!isName(t)) { prev = null; continue; }
      const kind = script(t);
      if (prev && prev.kind === kind && kind !== "ja") prev.words.push(t);
      else out.push(prev = { kind, words: [t] });
    }
    return out.map((p) => ({ ...p, text: p.words.join(" "), size: p.words.join("").length }));
  };
  const local = (p) => p.kind !== "en";
  // 1. 支店名の直前の語（「はかた商店 志木店」→「はかた商店」）。英字と日本語の両方があれば日本語
  const branchAt = tokens.findLastIndex((t, i) => i > 0 && isBranch(t));
  if (branchAt > 0) {
    const before = phrases(tokens.slice(0, branchAt));
    const pick = before.findLast(local) ?? before.at(-1);
    if (pick) return pick.text;
  }
  // 2. 支店名がなければ、宣伝文句・業態を除いた語のうち最も長いもの（日本語を先に）
  const all = phrases(tokens);
  const pool = all.some(local) ? all.filter(local) : all;
  if (pool.length) return pool.reduce((a, b) => (b.size > a.size ? b : a)).text;
  return tokens.join(" ");
}

export function externalLinks(name, address = "") {
  const pref = address.match(/^(東京都|北海道|(?:京都|大阪)府|.{2,3}県)/)?.[1];
  const city = (address.match(/^(?:.{2,3}?[都道府県])?(.+?[市区町村])/)?.[1] ?? "").trim();
  const core = coreName(name);
  const slug = PREFS[pref];
  return {
    tabelog: `https://tabelog.com/${slug ? `${slug}/` : ""}rstLst/?sw=${encodeURIComponent(core)}`,
    ikyu: `https://www.google.com/search?q=${encodeURIComponent(`site:restaurant.ikyu.com ${[core, city].filter(Boolean).join(" ")}`)}`,
  };
}
