// ホットペッパーの営業時間の文章から「今開いているか」を判定する。
// 例：「月～金: 11:30～14:30 （料理L.O. 14:00）17:00～23:30 土: 16:00～翌3:00」
// 「祝日」「祝前日」の指定は、日本の祝日（holidays.js）で判定する。
import { isHolidayJst } from "./holidays.js";

const DAY_CHARS = "日月火水木金土"; // Date#getUTCDay() の順
const JST = 9 * 60 * 60 * 1000;

function normalize(text) {
  return String(text ?? "")
    .normalize("NFKC")
    .replace(/[〜～~]/g, "~")
    .replace(/\([^)]*\)/g, " ") // （料理L.O. …）などの注記を除く
    .replace(/[\s　]+/g, " ");
}

export const HOLIDAY = "holiday", EVE = "eve";

function parseDays(spec) {
  const days = new Set();
  for (const part of spec.split(/[、,・]/).map((p) => p.trim()).filter(Boolean)) {
    if (/^祝前日?$/.test(part)) { days.add(EVE); continue; }
    if (/^祝日?$/.test(part)) { days.add(HOLIDAY); continue; }
    const range = part.match(/^([日月火水木金土])~([日月火水木金土])$/);
    if (range) {
      let d = DAY_CHARS.indexOf(range[1]);
      const end = DAY_CHARS.indexOf(range[2]);
      for (let i = 0; i < 7; i++) { days.add(d); if (d === end) break; d = (d + 1) % 7; }
      continue;
    }
    const single = part.match(/^([日月火水木金土])(?:曜日?)?$/);
    if (single) days.add(DAY_CHARS.indexOf(single[1]));
  }
  return days;
}

function parseRanges(text) {
  const ranges = [];
  for (const m of text.matchAll(/(翌)?(\d{1,2}):(\d{2})\s*~\s*(翌)?(\d{1,2}):(\d{2})/g)) {
    const start = Number(m[2]) * 60 + Number(m[3]) + (m[1] ? 1440 : 0);
    let end = Number(m[5]) * 60 + Number(m[6]) + (m[4] ? 1440 : 0);
    if (end <= start) end += 1440; // 「22:00～2:00」のように翌が省略されている場合
    ranges.push([start, end]);
  }
  return ranges;
}

// 戻り値：曜日(0-6)・holiday・eve → その日に始まる営業時間帯 [開始分, 終了分] の配列。読めなければ null
export function parseHours(text) {
  const t = normalize(text);
  const schedule = new Map();
  const seg = /([日月火水木金土祝前、,・~]+)\s*:\s*((?:\s*翌?\d{1,2}:\d{2}\s*~\s*翌?\d{1,2}:\d{2})+)/g;
  let found = false;
  for (const m of t.matchAll(seg)) {
    const days = parseDays(m[1]);
    const ranges = parseRanges(m[2]);
    if (!ranges.length) continue;
    found = true;
    for (const d of days) schedule.set(d, [...(schedule.get(d) ?? []), ...ranges]);
  }
  if (!found) {
    // 曜日の指定がなく時間だけ書かれている場合は毎日とみなす
    const ranges = parseRanges(t);
    if (!ranges.length) return null;
    for (let d = 0; d < 7; d++) schedule.set(d, ranges);
  }
  return schedule;
}

const fmt = (min) => {
  const m = ((min % 1440) + 1440) % 1440;
  return `${min >= 1440 ? "翌" : ""}${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`;
};

// 定休日の欄が「月」「月、火」「水曜日」のように曜日だけのときに、その曜日を返す
function closedDays(closeText) {
  const t = normalize(closeText).trim();
  if (!/^[日月火水木金土](曜日?)?([、,・ ][日月火水木金土](曜日?)?)*$/.test(t)) return new Set();
  return parseDays(t.replace(/曜日?/g, "").replace(/ /g, "、"));
}

// 年末年始（12/29〜1/4）に、定休日の文が年末年始に触れているか（B-095）。
// 「年中無休（※12/31、1/1は休み）」「元日休業」「年末年始は店舗にお問い合わせください」など書き方がまちまちで、
// 去年の日付のままの店もあるので、どの日が休みかは読み切らない。触れていれば「営業時間内」と言わず、店に確かめてもらう
const NEW_YEAR_WORDS = /年末|年始|正月|元日|元旦|大晦日|(?<!\d)12\s*[/月]\s*(29|30|31)|(?<!\d)0?1\s*[/月]\s*0?[1-4](?!\d)/;
// 「年末年始も休まず営業」は休みではない。間に別の休み（定休・店休日・休館・休ませて）や、「以外」「まで」「から」などの
// 区切りがあれば、「休まず」は年末年始のことではないかもしれないので除かない（「年末年始は定休、GWは休まず営業」）
const OPEN_ALL_YEAR = /(年末年始|年末|年始|正月)(?:(?!以外|除|のぞ|のみ|だけ|まで|から|休(?!まず))[^。\n]){0,20}?休まず/g;
const isNewYearSeason = (jst) => {
  const m = jst.getUTCMonth() + 1, d = jst.getUTCDate();
  return (m === 12 && d >= 29) || (m === 1 && d <= 4);
};
export function newYearCheck(closeText, jstDate) {
  if (!isNewYearSeason(jstDate)) return false;
  return NEW_YEAR_WORDS.test(String(closeText ?? "").normalize("NFKC").replace(OPEN_ALL_YEAR, " "));
}

// その日の営業時間帯。祝日なら「祝日」の指定、翌日が祝日なら「祝前日」の指定を曜日より優先する
function rangesOn(schedule, jstDate) {
  if (schedule.has(HOLIDAY) && isHolidayJst(jstDate)) return schedule.get(HOLIDAY);
  if (schedule.has(EVE) && isHolidayJst(new Date(jstDate.getTime() + 86400000))) return schedule.get(EVE);
  return schedule.get(jstDate.getUTCDay()) ?? [];
}

// state: open（営業中）/ later（今日このあと開く）/ ended（今日は終了）/ closed（今日は休み）/ unknown /
//   check（ふだんなら開いているが、年末年始の休みがあるかもしれない。note＝店が書いた定休日の文）
// future: 日時を指定して調べるとき（「営業中」「本日」ではなく「営業時間内」「定休日」「営業時間外」と言う）
export function openStatus(openText, closeText, now = Date.now(), { future = false } = {}) {
  const usual = usualStatus(openText, closeText, now, future);
  if ((usual.state === "open" || usual.state === "later") && newYearCheck(closeText, new Date(now + JST))) {
    return { state: "check", label: "年末年始は店に確認", today: usual.today, note: String(closeText).trim() };
  }
  return usual;
}

// 曜日・祝日の営業時間だけで見た状態
function usualStatus(openText, closeText, now, future) {
  const schedule = parseHours(openText);
  if (!schedule) return { state: "unknown", label: null, today: null };
  const jst = new Date(now + JST);
  const day = jst.getUTCDay();
  const minute = jst.getUTCHours() * 60 + jst.getUTCMinutes();
  const today = rangesOn(schedule, jst);
  const yesterday = rangesOn(schedule, new Date(jst.getTime() - 86400000));
  const todayText = today.length ? today.map(([s, e]) => `${fmt(s)}〜${fmt(e)}`).join(" / ") : "休み";

  // 前日から深夜まで続いている営業
  for (const [s, e] of yesterday) {
    if (e > 1440 && minute + 1440 >= s && minute + 1440 < e) return { state: "open", label: `${future ? "営業時間内" : "営業中"}・${fmt(e - 1440)}まで`, today: todayText };
  }
  for (const [s, e] of today) {
    if (minute >= s && minute < e) return { state: "open", label: `${future ? "営業時間内" : "営業中"}・${fmt(e)}まで`, today: todayText };
  }
  const next = today.map(([s]) => s).filter((s) => s > minute).sort((a, b) => a - b)[0];
  if (next !== undefined) return { state: "later", label: `${fmt(next)}から`, today: todayText };
  if (today.length) return { state: "ended", label: future ? "営業時間外" : "本日の営業は終了", today: todayText };
  if (closedDays(closeText).has(day) || [...schedule.keys()].some((k) => typeof k === "number")) return { state: "closed", label: future ? "定休日" : "本日定休", today: todayText };
  return { state: "unknown", label: null, today: null };
}

// ランチの営業（B-055）：その日の営業時間帯のうち、昼（11:00〜14:00）にかかるもの。
// 「ランチあり」の店でも、土日や定休日は昼を開けていないことがある（夕方から開く）ので、その日に昼を開けているかを返す。
// 戻り値：{ open: true, text: "11:30〜15:00", label } / { open: false, label } / 読めなければ null
const LUNCH_FROM = 11 * 60, LUNCH_TO = 14 * 60;
export function lunchStatus(openText, closeText, now = Date.now(), { future = false } = {}) {
  const schedule = parseHours(openText);
  if (!schedule) return null;
  const jst = new Date(now + JST);
  const ranges = rangesOn(schedule, jst).filter(([s, e]) => s < LUNCH_TO && e > LUNCH_FROM);
  if (ranges.length) {
    if (newYearCheck(closeText, jst)) return null; // 年末年始の休みがあるかもしれないので「ランチ 11:30〜」と言わない（B-095）
    const text = ranges.map(([s, e]) => `${fmt(s)}〜${fmt(e)}`).join(" / ");
    // 夜まで通しで開けている店（11:00〜23:00 など）は、閉店の時刻より「何時から昼に入れるか」が知りたい
    const [s, e] = ranges[0];
    return { open: true, text, label: ranges.length === 1 && e > 16 * 60 ? `ランチ ${fmt(s)}から（通し営業）` : `ランチ ${text}` };
  }
  // その日の営業時間帯が分からない（曜日の指定に当てはまらない・定休日の書き方が読めない）ときは言わない
  const known = rangesOn(schedule, jst).length > 0 || closedDays(closeText).has(jst.getUTCDay()) || [...schedule.keys()].some((k) => typeof k === "number");
  if (!known) return null;
  return { open: false, label: future ? "この日はランチ営業なし" : "今日はランチ営業なし" };
}
