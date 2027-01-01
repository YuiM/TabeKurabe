// 割り勘の計算（B-012・B-041・B-099）。この端末で計算するだけで、サーバーには送らない。
// 画面（app.js）とテスト（test/split-bill.test.js）の両方から使うので、DOM に触らない。

export const SPLIT_UNITS = [1000, 500, 100, 1];
const isCount = (n) => Number.isInteger(n) && n >= 0;
const validBill = (total, people, unit) => Number.isInteger(total) && total > 0 && Number.isInteger(people) && people >= 1 && SPLIT_UNITS.includes(unit);

// 全員同じ額：単位で切り上げ（多く集まった分はおつり）と、幹事以外は単位でそろえて幹事が残りを払う、の2通り。
// 幹事以外を切り上げる（幹事が少なく払う）か切り捨てる（幹事が多く払う）かは、幹事の額が1人分に近い方にする（B-041）。
// それでも幹事が1人分の2倍を超えるときは organizer を null にして、すすめない（B-099）
export function splitBill(total, people, unit) {
  if (!validBill(total, people, unit)) return null;
  const up = Math.ceil(total / people / unit) * unit;
  const down = Math.floor(total / people / unit) * unit;
  const less = total - up * (people - 1), more = total - down * (people - 1), avg = total / people;
  const [each, organizer] = less > 0 && Math.abs(less - avg) <= Math.abs(more - avg) ? [up, less] : [down, more];
  const fair = people > 1 && each > 0 && organizer <= avg * 2;
  return { up, extra: up * people - total, each: fair ? each : null, organizer: fair ? organizer : null };
}

// 多め・少なめの差をつける（B-099）。
// more・less = { count: 人数, diff: ふつうの人との差（円） }。less.diff が null なら払わない（歓送迎会の主役など）。
// ふつうの額を単位で切り上げて、差は言われたとおりにつける。必ずお会計以上が集まる。
// 返すのは { rows: [{ key, label, count, amount }], extra } か、計算できない理由 { error }。お会計・人数がまだなら null
export function splitWithDiff(total, people, unit, more, less) {
  if (!validBill(total, people, unit)) return null;
  if (!isCount(more.count) || !isCount(less.count)) return { error: "多め・少なめの人数は、0以上の整数で入れてください" };
  if (more.count + less.count > people) return { error: `多めと少なめの合計（${more.count + less.count}人）が、全員の人数（${people}人）より多くなっています` };
  const free = less.diff === null;
  const payers = people - (free ? less.count : 0);
  if (!payers) return { error: "払う人がいません。払わない人の人数を減らしてください" };
  const base = Math.ceil((total - more.count * more.diff + (free ? 0 : less.count * less.diff)) / payers / unit) * unit;
  const normal = people - more.count - less.count;
  // ふつうの人・少なめの人の額が 0円以下になる差は、つけられない
  if (base <= 0 && (normal || !free && less.count)) return { error: "多めの差が大きすぎます。差か人数を小さくしてください" };
  if (less.count && !free && base - less.diff <= 0) return { error: "少なめの人の額が0円以下になります。差を小さくするか「払わない」を選んでください" };
  const rows = [
    { key: "more", label: "多め", count: more.count, amount: base + more.diff },
    { key: "normal", label: "ふつう", count: normal, amount: base },
    { key: "less", label: free ? "払わない" : "少なめ", count: less.count, amount: free ? 0 : base - less.diff },
  ].filter((r) => r.count);
  return { rows, extra: rows.reduce((sum, r) => sum + r.count * r.amount, 0) - total };
}

// おつりが多いとき、1人の額が下がるいちばん大きい単位（1,000円 → 500円では変わらず 100円で下がる、など）。なければ null。
// amountAt は、単位を渡すと1人の額を返す関数
export function smallerUnit(unit, amountAt) {
  const now = amountAt(unit);
  return SPLIT_UNITS.find((u) => u < unit && u >= 100 && amountAt(u) < now) ?? null;
}

// 割り勘の人数の最初の値。答えた人の名前だけで数えると、答えていない人が抜ける（20人の会で3人になる）ので、
// 投票で決めた人数があれば、そこから決まった日に × の人を引いた数と、来ると答えた人の数の、多いほうにする
export function splitHeadcount(poll) {
  const day = poll.schedule?.find((d) => d.date === poll.decidedDate);
  const no = new Set(day?.no ?? []);
  const coming = new Set([...poll.voters.map((v) => v.name), ...(day ? [...day.yes, ...day.maybe] : []), ...poll.comments.map((c) => c.name)]
    .filter((name) => !no.has(name)));
  const n = Math.max(coming.size, (poll.headcount ?? 0) - no.size);
  return n > 1 ? n : null;
}

// みんなに送る文。お酒を飲まない人の数など、幹事にだけ見えるものは入れない
export function splitMessage(title, total, people, rows) {
  const yen = (n) => `${n.toLocaleString("ja-JP")}円`;
  return [`【${title ?? "割り勘"}】`, `お会計 ${yen(total)}・${people}人`,
    ...(rows.length === 1 && rows[0].key === "normal" ? [`1人 ${yen(rows[0].amount)}`]
      : rows.map((r) => (r.amount ? `${r.label}（${r.count}人） 1人 ${yen(r.amount)}` : `${r.label}（${r.count}人）`)))].join("\n");
}
