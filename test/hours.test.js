import { test } from "node:test";
import assert from "node:assert/strict";
import { lunchStatus, newYearCheck, openStatus, parseHours } from "../server/hours.js";

// 2026-12-01 は火曜日。時刻は日本時間で指定する
const at = (s) => Date.parse(`${s}+09:00`);
const IZAKAYA = "月～金: 11:30～14:30 （料理L.O. 14:00 ドリンクL.O. 14:00）17:00～23:30 （料理L.O. 23:00 ドリンクL.O. 23:00）土: 16:00～23:30 （料理L.O. 23:00）日、祝日: 16:00～23:00 （料理L.O. 22:30）";
const LATE = "月～木、日、祝日、祝前日: 16:00～翌1:00 （料理L.O. 翌0:00）金: 16:00～翌3:00 （料理L.O. 翌2:00）土: 16:00～翌3:00";
const TUE_TO_SUN = "火～日: 17:30～翌1:00 （料理L.O. 翌0:30 ドリンクL.O. 翌0:30）";

test("昼と夜の2部制：時間帯ごとの状態", () => {
  assert.deepEqual(openStatus(IZAKAYA, "12/31,1/1", at("2026-12-01T12:00:00")).label, "営業中・14:30まで");
  assert.deepEqual(openStatus(IZAKAYA, "", at("2026-12-01T15:30:00")).label, "17:00から");
  assert.equal(openStatus(IZAKAYA, "", at("2026-12-01T18:10:00")).label, "営業中・23:30まで");
  assert.equal(openStatus(IZAKAYA, "", at("2026-12-01T23:45:00")).label, "本日の営業は終了");
  assert.equal(openStatus(IZAKAYA, "", at("2026-12-01T18:10:00")).today, "11:30〜14:30 / 17:00〜23:30");
});

test("深夜0時をまたぐ営業（翌）と曜日の範囲", () => {
  assert.equal(openStatus(LATE, "", at("2026-12-01T19:00:00")).label, "営業中・翌1:00まで");
  // 火曜 0:30 は、月曜から続いている営業
  assert.equal(openStatus(LATE, "", at("2026-12-01T00:30:00")).label, "営業中・1:00まで");
  // 日時を指定したとき（投票の日程など）は「営業中」と言わない
  assert.equal(openStatus(LATE, "", at("2026-12-01T19:00:00"), { future: true }).label, "営業時間内・翌1:00まで");
  assert.equal(openStatus(LATE, "", at("2026-12-01T00:30:00"), { future: true }).label, "営業時間内・1:00まで");
  // 土曜 2:00 は金曜の営業（翌3:00まで）
  assert.equal(openStatus(LATE, "", at("2026-12-05T02:00:00")).label, "営業中・3:00まで");
});

test("定休日の曜日は「本日定休」", () => {
  assert.equal(openStatus(TUE_TO_SUN, "月", at("2026-11-30T19:00:00")).label, "本日定休");
  assert.equal(openStatus(TUE_TO_SUN, "月", at("2026-12-01T19:00:00")).label, "営業中・翌1:00まで");
  // 月曜 0:30 は日曜からの営業が続いている
  assert.equal(openStatus(TUE_TO_SUN, "月", at("2026-11-30T00:30:00")).state, "open");
});

test("曜日の指定がなければ毎日、読めなければ unknown", () => {
  assert.equal(openStatus("17:00～23:00", "", at("2026-12-01T20:00:00")).label, "営業中・23:00まで");
  assert.equal(openStatus("月～日、祝日、祝前日: 11:00～翌6:00", "", at("2026-12-06T05:00:00")).state, "open");
  assert.deepEqual(openStatus("お問い合わせください", "", at("2026-12-01T20:00:00")), { state: "unknown", label: null, today: null });
  assert.equal(parseHours(""), null);
});

test("祝日・祝前日の営業時間（日本の祝日で判定）", () => {
  const HOLIDAY_HOURS = "月～金: 17:00～23:00 土、日、祝日: 12:00～22:00 祝前日: 17:00～翌2:00";
  // 2026-11-23（月）は勤労感謝の日 → 祝日の時間（12:00～）
  assert.equal(openStatus(HOLIDAY_HOURS, "", at("2026-11-23T13:00:00")).label, "営業中・22:00まで");
  // 2026-11-24（火）は平日 → 17:00から
  assert.equal(openStatus(HOLIDAY_HOURS, "", at("2026-11-24T13:00:00")).label, "17:00から");
  // 2026-11-02（月）は祝前日（翌日が文化の日）→ 翌2:00まで
  assert.equal(openStatus(HOLIDAY_HOURS, "", at("2026-11-02T23:30:00")).label, "営業中・翌2:00まで");
  // 2026-11-03（火・祝）の 1:00 は、祝前日の営業が続いている
  assert.equal(openStatus(HOLIDAY_HOURS, "", at("2026-11-03T01:00:00")).label, "営業中・2:00まで");
  // 「祝日」の指定がない店は、祝日も曜日どおり
  assert.equal(openStatus("月～金: 17:00～23:00", "", at("2026-11-23T18:00:00")).label, "営業中・23:00まで");
});

test("ランチの営業：その日に昼（11:00〜14:00）を開けているか（B-055）", () => {
  const WEEKDAY_LUNCH = "月～金: 11:30～15:00 （料理L.O. 14:30）17:00～23:00 土、日、祝日: 17:00～23:00";
  // 2026-12-11 は金曜、12-12 は土曜
  assert.deepEqual(lunchStatus(WEEKDAY_LUNCH, "", at("2026-12-11T12:00:00")), { open: true, text: "11:30〜15:00", label: "ランチ 11:30〜15:00" });
  assert.deepEqual(lunchStatus(WEEKDAY_LUNCH, "", at("2026-12-12T12:00:00")), { open: false, label: "今日はランチ営業なし" });
  assert.equal(lunchStatus(WEEKDAY_LUNCH, "", at("2026-12-12T12:00:00"), { future: true }).label, "この日はランチ営業なし");
  // 通しで営業している店も昼に開いている
  assert.deepEqual(lunchStatus("11:00～23:00", "", at("2026-12-12T20:00:00")), { open: true, text: "11:00〜23:00", label: "ランチ 11:00から（通し営業）" });
  // 夜だけ・深夜まで（前日から続く 0:00〜5:00 は昼ではない）
  assert.equal(lunchStatus("月～日: 18:00～翌5:00", "", at("2026-12-12T12:00:00")).open, false);
  // 読めない
  assert.equal(lunchStatus("", "", at("2026-12-12T12:00:00")), null);
});

test("年末年始：定休日の文が年末年始に触れている店は「営業時間内」と言わず、店に確かめてもらう（B-095）", () => {
  const OPEN = "月～日、祝日、祝前日: 17:00～23:00";
  const at19 = (day, close, opt = { future: true }) => openStatus(OPEN, close, at(`${day}T19:00:00`), opt);
  const CLOSE = "年中無休 (※12/31、1/1、1/2は休み)";
  assert.deepEqual(at19("2027-01-01", CLOSE), { state: "check", label: "年末年始は店に確認", today: "17:00〜23:00", note: CLOSE });
  // 日時を指定しない（今日が大晦日）ときも、これから開く時間でも同じ
  assert.equal(at19("2026-12-31", CLOSE, {}).state, "check");
  assert.equal(openStatus(OPEN, CLOSE, at("2026-12-31T12:00:00")).state, "check");
  // 12/29〜1/4 だけ
  assert.deepEqual(["2026-12-28", "2026-12-29", "2027-01-04", "2027-01-05"].map((d) => at19(d, CLOSE).state), ["open", "check", "check", "open"]);
  // 年末年始に触れていない店・もう閉まっている時間は今までどおり
  for (const c of ["", "無", "年中無休", "日曜日", null, undefined]) assert.equal(at19("2027-01-01", c).state, "open", String(c));
  assert.equal(openStatus(OPEN, CLOSE, at("2027-01-01T23:30:00"), { future: true }).state, "ended");
  // ふだんの定休日はそのまま（2027-01-01 は金曜）
  assert.equal(openStatus("月～木: 17:00～23:00", "金、年末年始", at("2027-01-01T19:00:00"), { future: true }).label, "定休日");
  // ランチも「ランチ 11:30〜」と言わない
  assert.equal(lunchStatus("11:30～15:00", "元日休業", at("2027-01-01T12:00:00"), { future: true }), null);
  assert.equal(lunchStatus("11:30～15:00", "無", at("2027-01-01T12:00:00"), { future: true }).open, true);
});

test("年末年始の書き方（2026-12-27 の実データ）を読む・ほかの日付と取り違えない（B-095）", () => {
  const day = new Date("2027-01-01T00:00:00Z");
  for (const c of ["2027年1月1日（金）休業", "元旦のみ休業", "１２月３１日、１月１日", "12/31~1/3", "12月31.1月1日", "無休（但し、1／1及び法定点検日は除く）",
    "12月30・31日　定休日", "なし／年始休みあり", "不定休(大晦日、元旦のみ定休)", "無年末年始の営業日はお問い合わせ下さい。", "お盆休み/正月休みなど",
    "年末年始以外は休まず営業", "年末年始は定休、GWは休まず営業", "年末年始は店休日、お盆は休まず営業", "年末年始は休館、GWは休まず営業",
    "年末年始は休ませて頂きます、お盆は休まず", "年末は30日まで、年始は4日から休まず営業", "年末年始は休業、GWは休まず営業", "年末年始も休まず営業（1/1は休み）"]) assert.equal(newYearCheck(c, day), true, c);
  for (const c of ["年末年始、お盆・その他、休まず営業中", "年中無休（GW・お盆・年末年始も休まず営業）", "11/1、11/3", "11月1日 店舗点検", "1/10、1/17", "2月12日", "臨時休業あり", "新年会・忘年会のご予約はお早めに"]) assert.equal(newYearCheck(c, day), false, c);
});
