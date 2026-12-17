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
