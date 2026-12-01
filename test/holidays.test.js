import { test } from "node:test";
import assert from "node:assert/strict";
import { holidaysOf, isHolidayJst } from "../server/holidays.js";

const d = (s) => new Date(`${s}T00:00:00Z`);

test("2026年の祝日（内閣府の公表と一致）", () => {
  const expected = ["1-1", "1-12", "2-11", "2-23", "3-20", "4-29", "5-3", "5-4", "5-5", "5-6", "7-20", "8-11", "9-21", "9-22", "9-23", "10-12", "11-3", "11-23"];
  assert.deepEqual([...holidaysOf(2026)].sort(), expected.sort());
});

test("振替休日・国民の休日・春分秋分", () => {
  assert.ok(isHolidayJst(d("2026-05-06")), "5/3 が日曜 → 5/6 が振替休日");
  assert.ok(isHolidayJst(d("2026-09-22")), "敬老の日と秋分の日に挟まれた国民の休日");
  assert.ok(isHolidayJst(d("2025-03-20")) && isHolidayJst(d("2025-09-23")));
  assert.ok(isHolidayJst(d("2027-03-21")) && isHolidayJst(d("2027-09-23")));
  assert.ok(isHolidayJst(d("2025-11-24")), "11/23 が日曜 → 11/24 が振替休日");
  assert.ok(!isHolidayJst(d("2026-12-02")));
});
