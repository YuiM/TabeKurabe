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

// ホットペッパーの店名に付きがちな「業態の飾り」。食べログの店名には含まれないことが多い
const GENERIC = /^(個室|完全個室|全席個室)?(居酒屋|大衆居酒屋|酒場|焼肉|焼鳥|焼き鳥|炭火焼鳥|炭火焼き鳥|串焼き|串カツ|もつ鍋|しゃぶしゃぶ|寿司|鮨|ラーメン|中華|中華料理|韓国料理|イタリアン|フレンチ|スペインバル|バル|ダイニング|ダイニングバー|和食|創作和食|創作料理|海鮮|肉バル|食べ放題|飲み放題|カフェ|バー)$/;

// 食べログの検索は「店名にその文字列を含む」で絞り込むため、店名の核になる語だけを使う
export function coreName(name = "") {
  const tokens = name.normalize("NFKC")
    .replace(/[【\[(（].*?[】\])）]/g, " ")
    .split(/\s+/).filter(Boolean);
  const core = tokens.filter((t) => !GENERIC.test(t) && !(t.length > 1 && /店$/.test(t)));
  if (!core.length) return tokens.join(" ") || name;
  return core.reduce((a, b) => (b.length > a.length ? b : a));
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
