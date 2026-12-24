// 幹事の「いまの結果」：1位の店・いちばん都合がよい日と、同点のときの選び方（B-046・B-072）。
// 画面（app.js）とテスト（test/poll-standing.test.js）の両方から使うので、DOM に触らない。

export const countsText = (d) => `○${d.yes.length} △${d.maybe.length} ×${d.no.length}`;

// 同じくらいの日程（○を2点・△を1点とした点数が同じ）から、選ぶ目安の1つを出す。
// ×が少ない日 → それも同じなら○が多い日。1つに絞れなければ null（決めるのは幹事。これは目安だけ）
export function suggestDate(tied) {
  if (!Array.isArray(tied) || tied.length < 2) return null;
  const minNo = Math.min(...tied.map((d) => d.no.length));
  const fewNo = tied.filter((d) => d.no.length === minNo);
  if (fewNo.length === 1) return { date: fewNo[0].date, reason: "×がいちばん少ない日" };
  const maxYes = Math.max(...fewNo.map((d) => d.yes.length));
  const manyYes = fewNo.filter((d) => d.yes.length === maxYes);
  if (manyYes.length > 1) return null;
  return { date: manyYes[0].date, reason: fewNo.length === tied.length ? "○がいちばん多い日" : "×が少なく、○が多い日" };
}

// 店と日程それぞれ { decided, lead（1つに決まる候補）, tied（同点の候補）, text }。日程のない投票は date が null。
// tied は [{ value: 店の ID か日付, label, detail }]。suggest は目安の { value, reason }（店の同点には出さない）
export function pollStanding(poll, { shopName, fmtDate }) {
  const leaders = poll.leadingShops ?? [];
  const votes = leaders.length ? poll.tally[leaders[0]] : 0;
  const shop = poll.decided
    ? { decided: true, lead: null, text: `「${shopName(poll.decided)}」に決定` }
    : leaders.length === 1 ? { lead: leaders[0], text: `「${shopName(leaders[0])}」が1位（${votes}票）` }
    : leaders.length > 1 ? {
      lead: null,
      text: `${leaders.map((i) => `「${shopName(i)}」`).join("")}が同点（${votes}票ずつ）`,
      tied: leaders.map((i) => ({ value: i, label: shopName(i), detail: `${votes}票` })),
      suggest: null,
    }
    : { lead: null, text: "まだ票がありません" };
  if (!poll.dates?.length) return { shop, date: null };
  if (poll.decidedDate) return { shop, date: { decided: true, lead: null, text: `${fmtDate(poll.decidedDate)}に決定` } };
  const best = poll.schedule.filter((d) => d.best);
  if (best.length === 1) return { shop, date: { lead: best[0].date, text: `${fmtDate(best[0].date)}がいちばん都合がよい（${countsText(best[0])}）` } };
  if (best.length > 1) {
    const s = suggestDate(best);
    return { shop, date: {
      lead: null,
      // 数は日ごとに違う（○1 と △2 が同じ点数になる）ので、それぞれに書く
      text: `${best.map((d) => `${fmtDate(d.date)}（${countsText(d)}）`).join("と")}が同じくらい`,
      tied: best.map((d) => ({ value: d.date, label: fmtDate(d.date), detail: countsText(d) })),
      suggest: s && { value: s.date, reason: s.reason },
    } };
  }
  // 点数がどれも0：全員が × か、まだ誰も答えていないか
  const text = poll.schedule.some((d) => d.no.length) ? "来られる日がまだありません（答えはすべて×）" : "まだ回答がありません";
  return { shop, date: { lead: null, text } };
}

// 同点のうち選んでおくもの：幹事が選んだもの（まだ同点に残っていれば）→ 目安 → なし（B-089）
export const tiePick = (p, picked) => (p.tied.some((t) => t.value === picked) ? picked : p.suggest?.value ?? null);

// 決めどき（全員が答えた・しめきりを過ぎた）で回答があれば、しめきり・人数・名前の欄より先に結果を見せる（B-072）
export const decideFirst = ({ anyAnswer, due, allIn }) => Boolean(anyAnswer && (due || allIn));

// まとめて決められるか：まだ決まっていないものすべてに、1位か同点の候補がある
export const canDecide = (standing) => [standing.shop, standing.date].filter(Boolean).every((p) => p.decided || p.lead || p.tied);

// 決める内容。picked は同点のものから幹事が選んだ { shop, date }。
// 同点なのに選んでいない（か、候補にない）ものがあれば missing に入れて返す
export function decisionFrom(standing, picked = {}) {
  const out = { body: {}, missing: [] };
  for (const [kind, key] of [["date", "date"], ["shop", "shopId"]]) {
    const p = standing[kind];
    if (!p || p.decided) continue;
    const value = p.lead ?? p.tied?.find((t) => t.value === picked[kind])?.value;
    if (value) out.body[key] = value;
    else out.missing.push(kind);
  }
  return out;
}
