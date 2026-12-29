import { test } from "node:test";
import assert from "node:assert/strict";
import { openDb } from "../server/db.js";
import { createPollStore } from "../server/polls.js";
import { median, pollStats, report } from "../scripts/poll-stats.mjs";

const OWNER = "a".repeat(32), GUEST = "b".repeat(32);
const HOUR = 3600000;

test("決まった時刻：店と日程がそろったときに残し、取り消すと消える（B-075）", () => {
  let now = Date.parse("2026-12-29T12:00:00+09:00");
  const start = now;
  const db = openDb();
  const store = createPollStore(db, { clock: () => now });
  const at = (id) => db.prepare("SELECT decided_at FROM polls WHERE id = ?").get(id).decided_at;
  const dates = ["2027-01-08T19:00", "2027-01-09T19:00"];
  const { id } = store.create({ ids: ["demo-hp-1", "demo-hp-2"], voter: OWNER, dates });
  now += HOUR;
  store.decide(id, { voter: OWNER, shopId: "demo-hp-1" });
  assert.equal(at(id), null, "日程がまだ");
  now += HOUR;
  store.decide(id, { voter: OWNER, date: dates[0] });
  assert.equal(at(id), start + 2 * HOUR);
  now += HOUR;
  store.decide(id, { voter: OWNER, date: dates[1] });
  assert.equal(at(id), start + 2 * HOUR, "決まったまま変えても最初の時刻");
  store.decide(id, { voter: OWNER, shopId: null });
  assert.equal(at(id), null);
  store.decide(id, { voter: OWNER, shopId: "demo-hp-2" });
  assert.equal(at(id), start + 3 * HOUR);
  const noDates = store.create({ ids: ["demo-hp-1"], voter: OWNER }).id;
  store.decide(noDates, { voter: OWNER, shopId: "demo-hp-1" });
  assert.equal(at(noDates), now, "日程のない投票は店だけでそろう");
});

test("決まった時刻：列を足す前に決まった投票は、店や日を変えても null のまま。取り消して決め直せば残す（B-075）", () => {
  let now = Date.parse("2026-12-29T12:00:00+09:00");
  const db = openDb();
  const store = createPollStore(db, { clock: () => now });
  const at = (id) => db.prepare("SELECT decided_at FROM polls WHERE id = ?").get(id).decided_at;
  const dates = ["2027-01-08T19:00", "2027-01-09T19:00"];
  const { id } = store.create({ ids: ["demo-hp-1", "demo-hp-2"], voter: OWNER, dates });
  store.decide(id, { voter: OWNER, shopId: "demo-hp-1", date: dates[0] });
  db.prepare("UPDATE polls SET decided_at = NULL WHERE id = ?").run(id);
  now += 240 * HOUR;
  store.decide(id, { voter: OWNER, date: dates[1] });
  store.decide(id, { voter: OWNER, shopId: "demo-hp-2" });
  assert.equal(at(id), null);
  assert.equal(pollStats(db).medianHoursToDecide, null);
  store.decide(id, { voter: OWNER, date: null });
  store.decide(id, { voter: OWNER, date: dates[0] });
  assert.equal(at(id), now);
});

test("集計：決まった割合・時間と回答率の中央値。名前やタイトルは出さない（B-075）", () => {
  let now = Date.parse("2026-12-29T12:00:00+09:00");
  const db = openDb();
  const store = createPollStore(db, { clock: () => now });
  assert.match(report(pollStats(db)), /投票：0件/);
  const make = (headcount) => store.create({ title: "ひみつの会", ids: ["demo-hp-1"], voter: OWNER, headcount }).id;
  const [a, b, c] = [make(4), make(2), make(null)];
  store.vote(a, { voter: OWNER, name: "ひみつ", shopId: "demo-hp-1" });
  store.vote(b, { voter: OWNER, name: "ひみつ", shopId: "demo-hp-1" });
  store.vote(b, { voter: GUEST, name: "ひみつ2", shopId: "demo-hp-1" });
  now += 2 * HOUR;
  store.decide(a, { voter: OWNER, shopId: "demo-hp-1" });
  now += 2 * HOUR;
  store.decide(b, { voter: OWNER, shopId: "demo-hp-1" });
  store.decide(c, { voter: OWNER, shopId: "demo-hp-1" });
  db.prepare("UPDATE polls SET decided_at = NULL WHERE id = ?").run(c); // 列を足す前に決まった投票
  const s = pollStats(db);
  assert.deepEqual(s, { polls: 3, answered: 2, decided: 3, timed: 2, medianHoursToDecide: 3, sized: 2, medianAnswerRate: 0.625 });
  assert.ok(!report(s).includes("ひみつ"));
});

test("中央値", () => {
  assert.equal(median([]), null);
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([4, 1]), 2.5);
});
