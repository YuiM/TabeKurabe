import { test } from "node:test";
import assert from "node:assert/strict";
import { createAnswerSender } from "../public/poll-answers.js";

const later = (ms, v) => new Promise((r) => setTimeout(() => r(v), ms));

test("返事が来る前に続けて押しても、先に押した答えが消えない（B-071）", async () => {
  const sent = [];
  let active = 0, maxActive = 0;
  const answer = createAnswerSender(async (pollId, answers, name) => {
    active++; maxActive = Math.max(maxActive, active);
    sent.push({ pollId, answers, name });
    await later(5);
    active--;
    return { id: pollId, myAnswers: answers };
  });
  const poll = { id: "p1", myAnswers: {} }; // 画面を描いたときの答え（古いまま）
  const [a, b] = await Promise.all([
    answer(poll, "2026-12-25T19:00", "○", "はなこ"),
    answer(poll, "2026-12-26T19:00", "△", "はなこ"),
  ]);
  assert.equal(maxActive, 1, "1つずつ順番に送る");
  assert.deepEqual(sent[1].answers, { "2026-12-25T19:00": "○", "2026-12-26T19:00": "△" });
  assert.deepEqual(b.myAnswers, { "2026-12-25T19:00": "○", "2026-12-26T19:00": "△" });
  assert.deepEqual(a.myAnswers, { "2026-12-25T19:00": "○" });
  assert.equal(sent[0].name, "はなこ");
});

test("前に答えた分を引き継ぎ、同じ日程は押し直した答えにする", async () => {
  const answer = createAnswerSender(async (pollId, answers) => ({ id: pollId, myAnswers: answers }));
  const poll = { id: "p1", myAnswers: { "2026-12-25T19:00": "×" } };
  await answer(poll, "2026-12-26T19:00", "○", "a");
  const r = await answer(poll, "2026-12-25T19:00", "○", "a");
  assert.deepEqual(r.myAnswers, { "2026-12-25T19:00": "○", "2026-12-26T19:00": "○" });
});

test("別の投票の答えはまぜない", async () => {
  const answer = createAnswerSender(async (pollId, answers) => ({ id: pollId, myAnswers: answers }));
  await answer({ id: "p1", myAnswers: {} }, "2026-12-25T19:00", "○", "a");
  const r = await answer({ id: "p2", myAnswers: {} }, "2027-01-08T19:00", "△", "a");
  assert.equal(r.id, "p2");
  assert.deepEqual(r.myAnswers, { "2027-01-08T19:00": "△" });
});

test("送るのに失敗した答えは、あとの送信に含めない", async () => {
  let fail = true;
  const answer = createAnswerSender(async (pollId, answers) => {
    if (fail) { fail = false; throw new Error("決定済みです"); }
    return { id: pollId, myAnswers: answers };
  });
  const poll = { id: "p1", myAnswers: { "2026-12-25T19:00": "△" } };
  await assert.rejects(answer(poll, "2026-12-26T19:00", "○", "a"), /決定済み/);
  const r = await answer(poll, "2026-12-25T19:00", "○", "a");
  assert.deepEqual(r.myAnswers, { "2026-12-25T19:00": "○" });
});

test("失敗の直後に続けて押しても、待っていた答えは消えず、失敗した答えはまざらない（確認役の指摘）", async () => {
  const sent = [];
  let n = 0;
  const answer = createAnswerSender(async (pollId, answers) => {
    sent.push(answers);
    await later(5);
    if (n++ === 0) throw new Error("通信エラー");
    return { id: pollId, myAnswers: answers };
  });
  const poll = { id: "p1", myAnswers: {} };
  const A = answer(poll, "2026-12-25T19:00", "○", "a"); // 失敗する
  const B = answer(poll, "2026-12-26T19:00", "△", "a");
  await assert.rejects(A, /通信エラー/);
  const C = answer(poll, "2026-12-27T19:00", "×", "a"); // A が失敗し、B が返る前に押す
  await B;
  const r = await C;
  assert.deepEqual(sent[1], { "2026-12-26T19:00": "△" }, "失敗した A の ○ は B に入れない");
  assert.deepEqual(r.myAnswers, { "2026-12-26T19:00": "△", "2026-12-27T19:00": "×" });
});

test("送る途中のものがなければ、画面を更新したあとの答えから始める（別のタブの変更を消さない。確認役の指摘）", async () => {
  const answer = createAnswerSender(async (pollId, answers) => ({ id: pollId, myAnswers: answers }));
  await answer({ id: "p1", myAnswers: {} }, "2026-12-25T19:00", "○", "a"); // タブA
  // タブBで 12/25 ×・12/26 ○ にしたあと、タブAで更新した画面
  const refreshed = { id: "p1", myAnswers: { "2026-12-25T19:00": "×", "2026-12-26T19:00": "○" } };
  const r = await answer(refreshed, "2026-12-27T19:00", "△", "a");
  assert.deepEqual(r.myAnswers, { "2026-12-25T19:00": "×", "2026-12-26T19:00": "○", "2026-12-27T19:00": "△" });
});
