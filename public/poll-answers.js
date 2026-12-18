// 日程の ○△× を、押した順にすべて送る（B-071）。
// 送るのは「自分の答え全部」（{ 日付: "○" … }）なので、返事が来る前に次の日程を押すと、
// 画面を描いたときの古い答えに1つ足しただけのものが後から届き、先に押した答えが消えていた
// （2026-12-19：名前を入れて 12/25 に ○ → すぐ 12/26 に △ で、12/25 の ○ が残らなかった）。
// ここでは押した答えをその場で手元に重ね、送るのは1つずつ順番に行う。
// 画面（app.js）とテスト（test/poll-answers.test.js）の両方から使うので、DOM に触らない。

// send(pollId, answers, name) は答え全部を送って新しい投票を返す。失敗したら例外を投げる
export function createAnswerSender(send) {
  let draft = null; // { pollId, answers } — 送った・送る途中の自分の答え
  let queue = Promise.resolve();
  return function answer(poll, date, a, name) {
    if (!draft || draft.pollId !== poll.id) draft = { pollId: poll.id, answers: { ...(poll.myAnswers ?? {}) } };
    draft.answers[date] = a;
    const answers = { ...draft.answers };
    const run = queue.then(() => send(poll.id, answers, name)).catch((e) => {
      draft = null; // 失敗したら、次は画面（サーバー）の答えから始め直す
      throw e;
    });
    queue = run.catch(() => {});
    return run;
  };
}
