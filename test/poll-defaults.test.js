import { test } from "node:test";
import assert from "node:assert/strict";
import { defaultPollDates, defaultPollTitle } from "../public/poll-defaults.js";

test("日程の最初の値：いつを決めていなければ、3日以上先の最初の金・土 19:00（B-064）", () => {
  // 2026-12-17 は木曜。明日の金曜ではみんなが答える時間がないので、翌週の金・土
  assert.deepEqual(defaultPollDates({ today: "2026-12-17" }), ["2026-12-25T19:00", "2026-12-26T19:00"]);
  // 月曜なら同じ週の金曜（4日後）
  assert.deepEqual(defaultPollDates({ today: "2026-12-14" }), ["2026-12-18T19:00", "2026-12-19T19:00"]);
  // 火曜なら3日後の金曜
  assert.deepEqual(defaultPollDates({ today: "2026-12-15" }), ["2026-12-18T19:00", "2026-12-19T19:00"]);
  // 金曜なら翌週の金曜。月をまたいでも正しく数える
  assert.deepEqual(defaultPollDates({ today: "2027-01-29" }), ["2027-02-05T19:00", "2027-02-06T19:00"]);
});

test("日程の最初の値：年末年始（12/31〜1/3）にかかる週は飛ばす（B-093）", () => {
  // 2027-01-01 は金曜。元日と 1/2 ではなく、次の週の金・土
  assert.deepEqual(defaultPollDates({ today: "2026-12-26" }), ["2027-01-08T19:00", "2027-01-09T19:00"]);
  assert.deepEqual(defaultPollDates({ today: "2026-12-26", lunch: true }), ["2027-01-08T12:00", "2027-01-09T12:00"]);
  // 金曜が 12/30・土曜が 12/31 の年（2022）も、土曜だけがかかるので飛ばす
  assert.deepEqual(defaultPollDates({ today: "2022-12-26" }), ["2023-01-06T19:00", "2023-01-07T19:00"]);
  // 12/29・12/30 と 1/4 からは今までどおり（2023-12-29 は金曜、2019-01-04 は金曜）
  assert.deepEqual(defaultPollDates({ today: "2023-12-25" }), ["2023-12-29T19:00", "2023-12-30T19:00"]);
  assert.deepEqual(defaultPollDates({ today: "2018-12-31" }), ["2019-01-04T19:00", "2019-01-05T19:00"]);
  // 自分で決めた日時はそのまま
  assert.deepEqual(defaultPollDates({ today: "2026-12-26", at: "2027-01-02T19:00" }), ["2027-01-02T19:00"]);
});

test("日程の最初の値：ランチで探していれば 12:00", () => {
  assert.deepEqual(defaultPollDates({ today: "2026-12-14", lunch: true }), ["2026-12-18T12:00", "2026-12-19T12:00"]);
});

test("日程の最初の値：検索の「いつ行く？」があればその日時1つ。過去・形の違う値は使わない", () => {
  assert.deepEqual(defaultPollDates({ today: "2026-12-17", at: "2026-12-19T19:00" }), ["2026-12-19T19:00"]);
  assert.deepEqual(defaultPollDates({ today: "2026-12-17", at: "2026-12-17T12:00" }), ["2026-12-17T12:00"]);
  assert.deepEqual(defaultPollDates({ today: "2026-12-17", at: "2026-12-16T19:00" }), ["2026-12-25T19:00", "2026-12-26T19:00"]);
  assert.deepEqual(defaultPollDates({ today: "2026-12-17", at: "あした" }), ["2026-12-25T19:00", "2026-12-26T19:00"]);
});

test("タイトルの最初の値：探している言葉 → 前回のタイトル → 空。40文字まで", () => {
  assert.equal(defaultPollTitle({ keyword: "  天神　 女子会 ", lastTitle: "忘年会" }), "天神 女子会");
  assert.equal(defaultPollTitle({ keyword: "", lastTitle: "忘年会" }), "忘年会");
  assert.equal(defaultPollTitle({}), "");
  assert.equal(defaultPollTitle({ keyword: "あ".repeat(60) }).length, 40);
});
