// 日程の ○△× を、押した順にすべて送る（B-071）。
// 送るのは「自分の答え全部」（{ 日付: "○" … }）なので、返事が来る前に次の日程を押すと、
// 画面を描いたときの古い答えに1つ足しただけのものが後から届き、先に押した答えが消えていた
// （2026-12-19：名前を入れて 12/25 に ○ → すぐ 12/26 に △ で、12/25 の ○ が残らなかった）。
// ここでは1つずつ順番に送り、送るときに「最後に保存できた答え ＋ 押した1つ」を組み立てる。
// - 送る途中のものがなく、渡された投票が新しい（更新ボタン・別のタブの変更を含むサーバーの答え）なら、その答えから始める。
//   すでに返事で追い越された古い投票（描き直す前のボタンから押したとき）なら、最後に保存できた答えを使う
// - 失敗した答えは、あとの送信に含めない（失敗と知らせた答えが、こっそり保存されないように）
// 画面（app.js）とテスト（test/poll-answers.test.js）の両方から使うので、DOM に触らない。

// send(pollId, answers, name) は答え全部を送って新しい投票を返す。失敗したら例外を投げる
export function createAnswerSender(send) {
  const states = new Map(); // pollId → { base: 最後に保存できた自分の答え, pending: 送る途中の数 }
  const outdated = new WeakSet(); // 送ったあとの返事で追い越された投票
  let queue = Promise.resolve();
  return function answer(poll, date, a, name) {
    let st = states.get(poll.id);
    if (!st || (st.pending === 0 && !outdated.has(poll))) states.set(poll.id, (st = { base: { ...(poll.myAnswers ?? {}) }, pending: 0 }));
    st.pending++;
    const run = queue
      .then(async () => {
        const answers = { ...st.base, [date]: a };
        const res = await send(poll.id, answers, name);
        st.base = { ...(res?.myAnswers ?? answers) };
        outdated.add(poll);
        if (st.last) outdated.add(st.last); // 前の返事も、この返事に追い越された
        if (res && typeof res === "object") st.last = res;
        return res;
      })
      .finally(() => { st.pending--; });
    queue = run.catch(() => {});
    return run;
  };
}
