import { test } from "node:test";
import assert from "node:assert/strict";
import { suggestDate, pollStanding, canDecide, decisionFrom, tiePick, decideFirst } from "../public/poll-standing.js";

const names = (n, p) => Array.from({ length: n }, (_, i) => `${p}${i}`);
const day = (date, y, m, n, best = true) => ({ date, yes: names(y, "y"), maybe: names(m, "m"), no: names(n, "n"), best });
const opt = { shopName: (id) => ({ a: "店A", b: "店B" })[id] ?? "このお店", fmtDate: (d) => d };
const poll = (over) => ({ leadingShops: ["a"], tally: { a: 2, b: 2 }, dates: ["d1", "d2"], schedule: [day("d1", 1, 0, 0), day("d2", 0, 2, 0)], ...over });

test("同点の日程の目安：×が少ない日 → ○が多い日。絞れなければ出さない（B-072）", () => {
  assert.deepEqual(suggestDate([day("d1", 2, 0, 1), day("d2", 1, 2, 0)]), { date: "d2", reason: "×がいちばん少ない日" });
  assert.deepEqual(suggestDate([day("d1", 0, 2, 0), day("d2", 1, 0, 0)]), { date: "d2", reason: "○がいちばん多い日" });
  assert.deepEqual(suggestDate([day("d1", 3, 0, 1), day("d2", 2, 2, 0), day("d3", 1, 4, 0)]), { date: "d2", reason: "×が少なく、○が多い日" });
  assert.equal(suggestDate([day("d1", 1, 1, 1), day("d2", 1, 1, 1)]), null, "まったく同じ");
  assert.equal(suggestDate([day("d1", 1, 0, 0)]), null, "1つだけ");
  assert.equal(suggestDate(undefined), null);
});

test("同点の文は、日ごとの数を書く。候補と目安を返す", () => {
  const s = pollStanding(poll({ leadingShops: ["a", "b"] }), opt);
  assert.equal(s.date.text, "d1（○1 △0 ×0）とd2（○0 △2 ×0）が同じくらい");
  assert.deepEqual(s.date.tied.map((t) => [t.value, t.detail]), [["d1", "○1 △0 ×0"], ["d2", "○0 △2 ×0"]]);
  assert.deepEqual(s.date.suggest, { value: "d1", reason: "○がいちばん多い日" });
  assert.equal(s.shop.text, "「店A」「店B」が同点（2票ずつ）");
  assert.equal(s.shop.suggest, null, "店の同点には目安を出さない");
  assert.equal(canDecide(s), true);
});

test("決める内容：1位はそのまま、同点は選んだもの。選んでいない・候補にないものは missing", () => {
  const s = pollStanding(poll({ leadingShops: ["a", "b"] }), opt);
  assert.deepEqual(decisionFrom(s, { shop: "b", date: "d2" }), { body: { date: "d2", shopId: "b" }, missing: [] });
  assert.deepEqual(decisionFrom(s, { date: "d1" }), { body: { date: "d1" }, missing: ["shop"] });
  assert.deepEqual(decisionFrom(s, { shop: "z", date: "d1" }).missing, ["shop"], "もう同点でない店");
  const one = pollStanding(poll({ schedule: [day("d1", 2, 0, 0), day("d2", 1, 0, 1, false)] }), opt);
  assert.deepEqual(decisionFrom(one, { shop: "b" }), { body: { date: "d1", shopId: "a" }, missing: [] }, "1位が決まっていれば選択は見ない");
});

test("決定済みのものは送らない（もう一方の同点だけを決める）", () => {
  const s = pollStanding(poll({ decided: "b" }), opt);
  assert.equal(s.shop.text, "「店B」に決定");
  assert.deepEqual(decisionFrom(s, { date: "d2" }), { body: { date: "d2" }, missing: [] });
  const d = pollStanding(poll({ decidedDate: "d1", leadingShops: ["a", "b"] }), opt);
  assert.deepEqual(decisionFrom(d, { shop: "a" }), { body: { shopId: "a" }, missing: [] });
});

test("票・回答がないものがあれば、まとめて決められない。日程のない投票は店だけ", () => {
  const none = [day("d1", 0, 0, 0, false), day("d2", 0, 0, 0, false)];
  assert.equal(pollStanding(poll({ schedule: none }), opt).date.text, "まだ回答がありません");
  assert.equal(canDecide(pollStanding(poll({ schedule: none }), opt)), false);
  assert.equal(canDecide(pollStanding(poll({ leadingShops: [] }), opt)), false);
  const allNo = pollStanding(poll({ schedule: [day("d1", 0, 0, 2, false), day("d2", 0, 0, 1, false)] }), opt);
  assert.match(allNo.date.text, /来られる日がまだありません/);
  assert.equal(canDecide(allNo), false);
  const shopOnly = pollStanding(poll({ dates: [], schedule: [], leadingShops: ["a", "b"] }), opt);
  assert.equal(shopOnly.date, null);
  assert.deepEqual(decisionFrom(shopOnly, { shop: "b" }), { body: { shopId: "b" }, missing: [] });
});

test("同点で選んだものは、同点に残っている間は残す。なければ目安、目安もなければ選ばない（B-089）", () => {
  const p = { tied: [{ value: "d1" }, { value: "d2" }], suggest: { value: "d1", reason: "" } };
  assert.equal(tiePick(p, "d2"), "d2", "更新しても幹事が選んだもの");
  assert.equal(tiePick(p, undefined), "d1");
  assert.equal(tiePick(p, "d9"), "d1", "選んだ日が同点でなくなった");
  assert.equal(tiePick({ ...p, suggest: null }, "d9"), null);
});

test("結果を先に見せるのは、回答があって、全員が答えたかしめきりを過ぎたとき（B-089）", () => {
  assert.equal(decideFirst({ anyAnswer: 1, due: false, allIn: true }), true);
  assert.equal(decideFirst({ anyAnswer: 1, due: true, allIn: false }), true);
  assert.equal(decideFirst({ anyAnswer: 1, due: false, allIn: false }), false);
  assert.equal(decideFirst({ anyAnswer: 0, due: true, allIn: false }), false);
});
