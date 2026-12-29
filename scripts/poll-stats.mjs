// 投票がどれだけ決まったか・決まるまでの時間を、手元の DB から数える（B-075）。
// 使い方：node scripts/poll-stats.mjs [DB のファイル]（既定は data/tabekurabe.db）
// 読むだけ（DB は読み取り専用で開く）。出すのは数だけで、タイトル・名前・ひとこと・食べられない物は読まない。
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";

export function median(values) {
  if (!values.length) return null;
  const v = [...values].sort((a, b) => a - b);
  const mid = Math.floor(v.length / 2);
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}

export function pollStats(db) {
  const rows = db.prepare(`SELECT created_at, decided_at, headcount,
      decided_shop IS NOT NULL AND (dates IS NULL OR decided_date IS NOT NULL) AS decided,
      (SELECT COUNT(*) FROM (SELECT voter FROM votes WHERE poll_id = polls.id UNION SELECT voter FROM availability WHERE poll_id = polls.id)) AS respondents
    FROM polls`).all();
  const timed = rows.filter((r) => r.decided && r.decided_at != null);
  const sized = rows.filter((r) => r.headcount);
  return {
    polls: rows.length,
    answered: rows.filter((r) => r.respondents > 0).length,
    decided: rows.filter((r) => r.decided).length,
    timed: timed.length,
    medianHoursToDecide: median(timed.map((r) => (r.decided_at - r.created_at) / 3600000)),
    sized: sized.length,
    // 予定より多く答えた投票は 100% とみなす
    medianAnswerRate: median(sized.map((r) => Math.min(1, r.respondents / r.headcount))),
  };
}

export function report(s) {
  const percent = (v) => (v == null ? "—" : `${Math.round(v * 100)}%`);
  const time = (h) => (h == null ? "—" : h < 1 ? `${Math.round(h * 60)}分` : h < 48 ? `${h.toFixed(1)}時間` : `${(h / 24).toFixed(1)}日`);
  return [
    `投票：${s.polls}件（1人以上が答えた ${s.answered}件）`,
    `決まった割合：${percent(s.polls ? s.decided / s.polls : null)}（${s.decided}件）`,
    `作ってから決まるまで（中央値）：${time(s.medianHoursToDecide)}（時刻のある ${s.timed}件）`,
    `回答率（中央値）：${percent(s.medianAnswerRate)}（人数を決めた ${s.sized}件）`,
  ].join("\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const file = process.argv[2] ?? "data/tabekurabe.db";
  let db;
  try {
    db = new DatabaseSync(file, { readOnly: true });
    console.log(report(pollStats(db)));
  } catch (e) {
    console.error(/decided_at/.test(e.message) ? "この DB にはまだ決めた時刻の列がありません。新しい版のサーバーで一度開いてから、もう一度実行してください"
      : `DB を読めませんでした（${file}）：${e.message}`);
    process.exitCode = 1;
  } finally {
    db?.close();
  }
}
