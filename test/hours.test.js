import { test } from "node:test";
import assert from "node:assert/strict";
import { openStatus, parseHours } from "../server/hours.js";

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
