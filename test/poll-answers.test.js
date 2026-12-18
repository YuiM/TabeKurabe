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

test("送るのに失敗したら、次は画面の答えから始め直し、あとの送信は止まらない", async () => {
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
