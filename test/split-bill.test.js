import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { splitBill, splitWithDiff, smallerUnit, splitHeadcount, splitMessage, SPLIT_UNITS } from "../public/split-bill.js";

const more = (count, diff = 1000) => ({ count, diff });
const less = (count, diff = 1000) => ({ count, diff });
const amounts = (r) => Object.fromEntries(r.rows.map((x) => [x.key, x.amount]));

test("全員同じ額：幹事の額が1人分に近い案だけを添える（B-041・B-099）", () => {
  assert.deepEqual(splitBill(38500, 8, 1000), { up: 5000, extra: 1500, each: 5000, organizer: 3500 });
  assert.deepEqual(splitBill(93500, 20, 1000), { up: 5000, extra: 6500, each: null, organizer: null }, "幹事が 17,500円になる案は出さない");
  assert.deepEqual(splitBill(40000, 8, 1000), { up: 5000, extra: 0, each: 5000, organizer: 5000 });
  assert.equal(splitBill(3000, 1, 100).each, null, "1人のときは幹事の案なし");
  for (const [t, p, u] of [[0, 8, 100], [1000, 0, 100], [1000.5, 8, 100], [1000, 2.5, 100], [NaN, 8, 100], [1000, 8, 300]]) assert.equal(splitBill(t, p, u), null);
});

test("多め・少なめ：差は言われたとおりで、必ずお会計以上が集まる（B-099）", () => {
  const r = splitWithDiff(93500, 20, 500, more(3, 2000), less(2, 1000));
  assert.deepEqual(amounts(r), { more: 6500, normal: 4500, less: 3500 });
  assert.equal(r.extra, 3 * 6500 + 15 * 4500 + 2 * 3500 - 93500);
});

test("払わない人：残りの人で割る", () => {
  const r = splitWithDiff(90000, 20, 1000, more(0), less(2, null));
  assert.deepEqual(r, { rows: [{ key: "normal", label: "ふつう", count: 18, amount: 5000 }, { key: "less", label: "払わない", count: 2, amount: 0 }], extra: 0 });
});

test("つけられない差・人数は、理由を返す", () => {
  const err = (...a) => splitWithDiff(...a).error;
  assert.match(err(10000, 4, 100, more(3), less(2)), /5人.*4人/);
  assert.match(err(10000, 4, 100, more(1.5), less(0)), /整数/);
  assert.match(err(10000, 4, 100, more(NaN), less(0)), /整数/);
  assert.match(err(10000, 4, 100, more(0), less(-1)), /整数/);
  assert.match(err(10000, 4, 100, more(0), less(4, null)), /払う人がいません/);
  assert.match(err(4000, 4, 100, more(1, 10000), less(0)), /多めの差/);
  assert.match(err(4000, 4, 100, more(0), less(1, 3000)), /少なめの人/);
  assert.equal(splitWithDiff(0, 4, 100, more(1), less(0)), null);
});

test("総当たり：集まる額・人数・差・単位がいつも合う", () => {
  let n = 0;
  for (const total of [1, 999, 3000, 38500, 93500, 100001]) for (const people of [1, 2, 5, 20]) for (const unit of SPLIT_UNITS)
    for (let m = 0; m <= Math.min(people, 4); m++) for (let l = 0; l <= Math.min(people - m, 4); l++)
      for (const a of [1000, 10000]) for (const b of [1000, 3000, null]) {
        const r = splitWithDiff(total, people, unit, more(m, a), less(l, b));
        if (r.error) continue;
        n++;
        const by = amounts(r), at = JSON.stringify([total, people, unit, m, a, l, b, r]);
        assert.equal(r.rows.reduce((s, x) => s + x.count, 0), people, at);
        assert.equal(r.rows.reduce((s, x) => s + x.count * x.amount, 0), total + r.extra, at);
        assert.ok(r.extra >= 0 && r.extra < unit * people, at);
        assert.ok(r.rows.every((x) => x.amount % unit === 0 && (x.amount > 0 || x.label === "払わない")), at);
        if (m && by.normal) assert.equal(by.more - by.normal, a, at);
        if (l && b !== null && by.normal) assert.equal(by.normal - by.less, b, at);
        if (!m && !l) assert.equal(by.normal, splitBill(total, people, unit).up, at);
      }
  assert.ok(n > 1000, String(n));
});

test("小さい単位をすすめるのは、1人の額が下がるときだけ", () => {
  const at = (total, people) => (u) => splitBill(total, people, u).up;
  assert.equal(smallerUnit(1000, at(93500, 20)), 100, "500円では 5,000円のまま");
  assert.equal(smallerUnit(1000, at(90000, 20)), 500);
  assert.equal(smallerUnit(1000, at(100000, 20)), null);
  assert.equal(smallerUnit(100, at(93510, 20)), null, "1円単位はすすめない");
});

test("人数の最初の値：決めた人数から × の人を引く。答えた人が多ければそちら", () => {
  const poll = (o) => ({ voters: [], comments: [], schedule: [], decidedDate: null, headcount: null, ...o });
  const day = (o) => ({ decidedDate: "d1", schedule: [{ date: "d1", yes: [], maybe: [], no: [], ...o }, { date: "d2", yes: ["よその日"], maybe: [], no: [] }] });
  assert.equal(splitHeadcount(poll({ headcount: 20, voters: [{ name: "あ" }] })), 20);
  assert.equal(splitHeadcount(poll({ headcount: 20, ...day({ yes: ["あ"], no: ["い", "う"] }) })), 18);
  assert.equal(splitHeadcount(poll({ headcount: 2, ...day({ yes: ["あ", "い"], maybe: ["う"] }) })), 3);
  assert.equal(splitHeadcount(poll({ voters: [{ name: "あ" }, { name: "い" }], comments: [{ name: "う" }], ...day({ yes: ["あ"], no: ["い"] }) })), 2, "来ない人は数えない");
  assert.equal(splitHeadcount(poll({ voters: [{ name: "あ" }] })), null);
  assert.equal(splitHeadcount(poll()), null);
});

test("送る文：同じ額は1行、差があれば1行ずつ。払わない人に 0円と書かない", () => {
  assert.equal(splitMessage("新年会", 40000, 8, [{ key: "normal", label: "ふつう", count: 8, amount: 5000 }]), "【新年会】\nお会計 40,000円・8人\n1人 5,000円");
  const { rows } = splitWithDiff(93500, 20, 500, more(3, 2000), less(2, null));
  assert.equal(splitMessage(null, 93500, 20, rows), "【割り勘】\nお会計 93,500円・20人\n多め（3人） 1人 7,000円\nふつう（15人） 1人 5,000円\n払わない（2人）");
});

test("画面の部品は Service Worker の保存する一覧に入っている", () => {
  const sw = fs.readFileSync(new URL("../public/sw.js", import.meta.url), "utf8");
  const files = fs.readdirSync(new URL("../public/", import.meta.url)).filter((f) => f.endsWith(".js") && f !== "sw.js");
  for (const f of files) assert.ok(sw.includes(`"/${f}"`), f);
});
