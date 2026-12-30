// 店が書いた行き方の文から「どの駅から徒歩何分か」を読む（B-069）。
// 「駅近」「駅チカ」で探すと、紹介文にその言葉がある店だけになり「天神 女子会 駅近」は 0店だった。
// ホットペッパーに駅からの分数の条件はないので、行き方の文（「天神駅 1番出口 徒歩3分」「JR渋谷駅3分」「札幌駅直結」）から読む。
// 駅からの分数と言い切れないもの（「大丸から徒歩1分」「バス10分」「飲み放題90分」）は読まない。分からない店は null

const MAX_WALK = 60;
// 正規表現の後戻りで遅くならないよう、読む長さを決めておく（店の文は長くても200字ほど）
const MAX_TEXT = 400;
const MAX_AFTER = 60;
// 区切り。ここをまたいで駅と分数を結びつけない
const BREAK = "/|、,。!?☆★♪◆◇■□●○◎※|\\n";
// 駅の名前と、そのあとの文（次の区切り・次の駅まで）。「駅前」は駅ではなく地名・バス停のことが多いので読まない
const STATION = new RegExp(`((?:[^\\s${BREAK}・駅()]|\\([^()${BREAK}駅]{1,8}\\))+)(駅|電停)(?!前)(?=([^${BREAK}駅]*))`, "g");
// 駅のあとの出口・改札（「東口」「1番出口」「出口9」「ヒカリエ改札B5出口」「(八重洲口)」）。「商店街入口」は駅の出口ではない
const EXIT = "(?:\\([^()]{1,16}\\)\\s*)?(?:[^はがをにで分]{0,16}?(?:(?<!入り?)口|改札|番線?))?\\s*(?:[A-Za-z]?\\d{1,2}(?:-?[A-Za-z])?(?![\\d分秒]))?(?:番?出口)?\\s*(?:\\([^()]{1,16}\\))?";
const FROM = "(?:を?出て|から出て|から|より|下車|の|:|-)?";
const HEAD = `^\\s*${EXIT}\\s*(?:各線)?${FROM}\\s*`;
// 「西新駅から商店街を通って徒歩3分」「博多駅から南へ徒歩3分」。駅から歩き始めているときだけ
const VIA = "(?:(?<=から|より|から\\s|より\\s)[^はが分車]{0,20}(?:を通って|を抜けて|直進|方向[にへ]|方面[にへ](?:進み)?|向け|[東西南北][にへ]))?";
// 分数。幅があるとき（2〜3分）は長いほう
const MIN = "(?:約|およそ)?\\s*(?:\\d{1,2}\\s*[~〜-]\\s*)?(\\d{1,2})\\s*(分|秒)";
const WALK = new RegExp(`${HEAD}${VIA}\\s*(?:約\\s*)?(?:徒歩|歩いて|歩)(?:で)?\\s*${MIN}`);
// 「徒歩」がないとき（「渋谷駅3分」）は、出口のすぐあとの分数だけ。「駅から車で8分」「飲み放題90分」「10分間隔」は読まない
const BARE = new RegExp(`${HEAD}${MIN}(?!\\s*(?:間|制|飲|食|おき|毎))`);
const DIRECT = new RegExp(`${HEAD}(?:地下)?\\s*直結(?:\\s*徒歩(?:約)?\\s*(\\d{1,2})\\s*分)?`); // 「直結 徒歩3分」は3分とする
const SOON = new RegExp(`${HEAD}(?:徒歩)?\\s*(?:すぐ|スグ)(?!れ)`);

// 文字の形をそろえ、駅の名前を囲むかっこ・矢印をなくす（「【西新駅】⇒徒歩5分」→「 西新駅 徒歩5分」）
const tidy = (text) => String(text ?? "").slice(0, MAX_TEXT).normalize("NFKC").slice(0, MAX_TEXT)
  .replace(/[\[【「『≪《<]([^\[\]【】「」『』≪≫《》<>]{1,20}駅(?:\([^()]{1,10}\))?)[\]】」』≫》>]/g, " $1 ")
  .replace(/「([^「」]{1,10})」駅/g, " $1駅")
  .replace(/[【】「」『』≪≫《》<>\[\]⇒→]/g, " ")
  .replace(/\s+/g, " ");

// 乗り物での分数（「博多駅(バス)10分」）。「下車」「駐車場」は乗り物の分数ではない
const RIDE = /バス|(?<![下駐電])車|タクシー/;
// 「徒歩」が付いていなければ、これも乗り物とみなす（「博多駅(地下鉄)10分」。「(市電)徒歩3分」は読む）
const TRAIN = /地下鉄|電車|市電|モノレール/;
// 地下街の出口からの分数（「名古屋駅ユニモール10番出口より徒歩1分」）
const MALL = /モール|地下街/;
// 「すぐ」「直結」のあとに別の起点が続く（「駅すぐのバス停から徒歩10分」）。駅からの近さとは言い切れない。
// 「ランチは11時から」「2000円より」は起点ではないので、分数か「すぐ」が続くときだけ
const OTHER_START = /(?:から|より)[^からより]{0,12}(?:\d\s*[分秒]|すぐ|スグ)/;
// 駅の名前ではないもの（「2駅5分」「次の駅」「…の隣の駅」「最寄り駅」）
const NOT_NAME = /^(?:で|あと)?\d|^の|^(?:次|隣|お隣|となり|最寄り?|数|同|ひと|ふた)$/;

// 路線・会社の名前と、前に続く宣伝の文を外して駅の名前だけにする。名前らしくないもの（長すぎる・文の途中）は null
function stationName(raw) {
  const name = raw.replace(/^.*(?:線|レール|メトロ|鉄道|ライン|系統|系|地下鉄|市電|琴電|ことでん|JR|各線|バス|より|から|徒歩|\d分)(?=.)/, "")
    .replace(/^.{2,}[のはがを](?=.{2,})/, "").replace(/^[:各)-]+/, "");
  if (name === "名") return "名古屋"; // 「名駅」は名古屋駅のこと
  return /^[^\s(各][^\s]{0,13}$/.test(name) && !NOT_NAME.test(name) && !/各$|ず$|ない$|^から$|^.{0,3}口$/.test(name) ? name : null;
}

function readOne(text) {
  const out = [];
  for (const [, raw, kind, tail] of tidy(text).matchAll(STATION)) {
    const after = tail.slice(0, MAX_AFTER);
    const name = stationName(raw);
    if (!name) continue;
    const station = name + kind;
    const walk = after.match(WALK);
    const m = walk ?? after.match(BARE);
    if (m) {
      if (RIDE.test(m[0]) || MALL.test(m[0]) || (!walk && TRAIN.test(m[0]))) continue;
      const minutes = m[2] === "秒" ? 1 : Math.max(1, Number(m[1]));
      if (minutes <= MAX_WALK) out.push({ station, minutes, how: "walk" });
      continue;
    }
    const direct = after.match(DIRECT);
    const near = direct ?? after.match(SOON);
    if (!near || RIDE.test(near[0]) || OTHER_START.test(tail.slice(near[0].length))) continue;
    if (direct) out.push(Number(direct[1]) ? { station, minutes: Number(direct[1]), how: "walk" } : { station, minutes: 0, how: "direct" });
    else out.push({ station, minutes: 1, how: "soon" });
  }
  return out;
}

// texts：行き方の文（短いもの・長いもの）。戻り値：いちばん近い駅 { station, minutes, label } か null。
// 同じ駅の分数が文によって違うときは、長いほうを使う（近いと言いすぎないように）
export function stationWalk(...texts) {
  const byStation = new Map();
  for (const text of texts) {
    // 1つの文に同じ駅が何度も出るとき（出口ごとの分数）は、短いほう
    const inText = new Map();
    for (const w of readOne(text)) if (!inText.has(w.station) || w.minutes < inText.get(w.station).minutes) inText.set(w.station, w);
    for (const w of inText.values()) if (!byStation.has(w.station) || w.minutes > byStation.get(w.station).minutes) byStation.set(w.station, w);
  }
  const best = [...byStation.values()].sort((a, b) => a.minutes - b.minutes)[0];
  if (!best) return null;
  const how = { direct: "直結", soon: "すぐ", walk: `徒歩${best.minutes}分` }[best.how];
  return { station: best.station, minutes: best.minutes, label: `${best.station} ${how}` };
}
