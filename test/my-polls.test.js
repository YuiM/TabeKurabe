import { test } from "node:test";
import assert from "node:assert/strict";
import { readMyPolls, rememberPoll, remaining, isOver, pollStatus, MAX_MY_POLLS } from "../public/my-polls.js";

const ID = (c) => c.repeat(16);
const poll = (over = {}) => ({
  id: ID("a"), title: "新年会", ids: ["J1", "J2"], isOwner: true, decided: null, decidedDate: null, dates: ["2027-01-08T19:00", "2027-01-09T19:00"],
  myVote: null, myAnswers: {}, headcount: 5, respondents: 0, deadline: "2027-01-05", pastDeadline: false, ...over,
});
const NAMES = { J1: "もつ鍋 一" };
const status = (over, today = "2026-12-29") => pollStatus(poll(over), { today, shopName: (id) => NAMES[id] ?? "", fmtDate: (d) => `[${d}]`, fmtDay: (d) => `<${d}>` });

test("あなたの投票：保存が壊れていても、正しい形のものだけ読む（B-106）", () => {
  assert.deepEqual(readMyPolls(null), []);
  assert.deepEqual(readMyPolls({ id: ID("a") }), []);
  assert.deepEqual(readMyPolls([null, 1, { id: "../x", title: "x" }, { id: ID("a") }, { id: ID("a"), title: "新年会", shops: [], extra: 1 }, { id: ID("a"), title: "重複" }]),
    [{ id: ID("a"), title: "新年会", shops: {} }]);
});

test("あなたの投票：開いたものが上に来て、5件まで。取れなかった店の名前は前のものを使う（B-106）", () => {
  let list = [];
  for (const c of "abcdef") list = rememberPoll(list, poll({ id: ID(c) }), [{ id: "J1", name: "一" }]);
  assert.equal(list.length, MAX_MY_POLLS);
  assert.deepEqual(list.map((e) => e.id[0]).join(""), "fedcb");
  list = rememberPoll(list, poll({ id: ID("c"), title: "変えた" }), []);
  assert.deepEqual(list[0], { id: ID("c"), title: "変えた", shops: { J1: "一" } });
  assert.deepEqual(rememberPoll(list, poll({ id: ID("c"), ids: ["J2"] }), [{ id: "J2", name: "二" }])[0].shops, { J2: "二" }, "外された店は忘れる");
});

test("あなたの投票：幹事には、進み具合と決めどきを出す（B-106）", () => {
  assert.deepEqual(status(), { state: "wait", text: "5人中0人が回答、しめきりは<2027-01-05>" });
  assert.deepEqual(status({}, "2027-01-05"), { state: "wait", text: "5人中0人が回答、しめきりは今日" });
  assert.deepEqual(status({ respondents: 5 }), { state: "act", tag: "決めどき", text: "全員が答えました" });
  assert.deepEqual(status({ respondents: 3, pastDeadline: true }), { state: "act", tag: "決めどき", text: "しめきりを過ぎました、5人中3人が回答" });
  assert.equal(status({ respondents: 0, pastDeadline: true }).state, "wait", "誰も答えていなければ決められない");
  assert.deepEqual(status({ headcount: null, deadline: null }), { state: "wait", text: "まだ回答がありません" });
  assert.deepEqual(status({ respondents: 5, decided: "J1" }), { state: "act", tag: "決めどき", text: "お店は決まりました。日程を決めましょう" });
});

test("あなたの投票：受け取った人には、答えていないものを出す（B-106）", () => {
  const me = { isOwner: false, respondents: 2 };
  assert.deepEqual(status(me), { state: "act", tag: "未回答", text: "お店と日程にまだ答えていません、しめきりは<2027-01-05>" });
  assert.equal(status({ ...me, myVote: "J1" }).text, "日程にまだ答えていません、しめきりは<2027-01-05>");
  assert.deepEqual(status({ ...me, myVote: "J1", myAnswers: { "2027-01-08T19:00": "yes" } }), { state: "wait", text: "回答ずみ、5人中2人が回答" });
  assert.equal(status({ ...me, decided: "J1", myAnswers: { "2027-01-08T19:00": "yes" } }).state, "wait", "決まったお店には答えなくてよい");
});

test("あなたの投票：決まったら日時と店。日程のない投票は店だけ（B-106）", () => {
  assert.deepEqual(status({ decided: "J1", decidedDate: "2027-01-08T19:00" }), { state: "done", text: "[2027-01-08T19:00] もつ鍋 一" });
  assert.deepEqual(status({ decided: "J1", dates: [] }), { state: "done", text: "もつ鍋 一" });
  assert.deepEqual(status({ decided: "J2", dates: [] }), { state: "done", text: "お店が決まりました" }, "店の名前を覚えていないとき");
});

test("あなたの投票：会の3日後まで残し、そのあとは外す（B-106）", () => {
  const p = poll({ decidedDate: "2027-01-08T19:00" });
  assert.equal(isOver(p, "2027-01-11"), false);
  assert.equal(isOver(p, "2027-01-12"), true);
  assert.equal(isOver(poll(), "2027-01-12"), false, "決まっていなければ、いちばん遅い候補の日から数える");
  assert.equal(isOver(poll({ dates: [] }), "2028-01-01"), false);
});

test("まだの人数：人数 → 名簿 → 分からない の順", () => {
  assert.equal(remaining({ headcount: 5, respondents: 7 }), 0);
  assert.equal(remaining({ members: ["a", "b"], pending: ["b"] }), 1);
  assert.equal(remaining({}), null);
});
