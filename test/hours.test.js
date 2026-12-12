import { test } from "node:test";
import assert from "node:assert/strict";
import { lunchStatus, openStatus, parseHours } from "../server/hours.js";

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
