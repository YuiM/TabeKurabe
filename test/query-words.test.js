import { test } from "node:test";
import assert from "node:assert/strict";
import { readQueryWords } from "../public/query-words.js";

const pick = (r) => [r.keyword, r.filters, r.party, r.genre, r.words];

test("言葉を条件に読み替える：子連れ・ランチは条件にし、地名は残す（B-066）", () => {
  // ホットペッパーのキーワードでは 0件、条件なら 100店以上（2026-12-17 の実データ）
  assert.deepEqual(pick(readQueryWords("博多 子連れ ランチ")), ["博多", ["child", "lunch"], null, null, ["子連れ", "ランチ"]]);
  assert.deepEqual(pick(readQueryWords("博多 座敷 子連れ")), ["博多", ["tatami", "child"], null, null, ["座敷", "子連れ"]]);
});

test("言葉の後ろに付いた条件も読み替える（ママ友ランチ → ママ友 ＋ ランチ）", () => {
  assert.deepEqual(pick(readQueryWords("博多 ママ友ランチ")), ["博多 ママ友", ["lunch"], null, null, ["ランチ"]]);
  assert.deepEqual(pick(readQueryWords("天神 子連れランチ")), ["天神", ["child", "lunch"], null, null, ["子連れ", "ランチ"]]);
  // 「子連れOK」は「子連れ」より長い言葉として1つに読む
  assert.deepEqual(readQueryWords("博多 子連れOK").words, ["子連れOK"]);
});

test("人数：「20人」「15名」「２０人」は人数の選択肢に。半端な人数はそれ以下の選択肢（12人 → 10人〜）", () => {
  assert.deepEqual(pick(readQueryWords("新宿 飲み放題 20人")), ["新宿", ["free_drink"], 20, null, ["飲み放題", "20人"]]);
  assert.equal(readQueryWords("西新 15名").party, 15);
  assert.equal(readQueryWords("西新 ２０人").party, 20);
  assert.equal(readQueryWords("西新 12人くらい").party, 10);
  assert.equal(readQueryWords("西新 100人").party, 50);
  // 3人以下は選択肢にないので言葉のまま
  assert.deepEqual(pick(readQueryWords("西新 2人")), ["西新 2人", [], null, null, []]);
});

test("ジャンル：1語そのままのときだけ。ジャンルを選んでいれば読み替えない", () => {
  assert.deepEqual(pick(readQueryWords("博多 焼肉")), ["博多", [], null, "G008", ["焼肉"]]);
  assert.deepEqual(pick(readQueryWords("博多 焼肉", { genre: "G001" })), ["博多 焼肉", [], null, null, []]);
  // 店名の一部（「焼肉きんぐ」）は読み替えない
  assert.deepEqual(readQueryWords("博多 焼肉きんぐ").words, []);
});

test("条件にない言葉だけなら何も変えない（女子会・接待・地名）", () => {
  for (const k of ["天神 女子会", "丸の内 接待", "西新 宴会", "博多", ""]) {
    const r = readQueryWords(k);
    assert.deepEqual([r.keyword, r.words], [k, []]);
  }
  // 空白のゆれ（全角の空白）はまとめる
  assert.equal(readQueryWords("天神　女子会").keyword, "天神 女子会");
});

test("予算の言葉：「4000円」は上限、「8000円以上」は下限、「3000〜4000円」「3000円台」は両方（B-068）", () => {
  const b = (k) => { const r = readQueryWords(k); return [r.keyword, r.budgetMin, r.budgetMax, r.words]; };
  // 「天神 女子会 4000円」はキーワードのままだと 1店、上限 4,000円にすると 21店（2026-12-18 の実データ）
  assert.deepEqual(b("天神 女子会 4000円"), ["天神 女子会", null, 4000, ["4000円"]]);
  assert.deepEqual(b("天神 3000〜4000円"), ["天神", 3000, 4000, ["3000〜4000円"]]);
  assert.deepEqual(b("天神 3000～4000円"), ["天神", 3000, 4000, ["3000~4000円"]]); // 全角のチルダ
  assert.deepEqual(b("西新 3000円台"), ["西新", 3000, 4000, ["3000円台"]]);
  assert.deepEqual(b("丸の内 接待 1万円以上"), ["丸の内 接待", 10000, null, ["1万円以上"]]);
  assert.deepEqual(b("丸の内 1.5万円〜"), ["丸の内", 15000, null, ["1.5万円〜"]]);
  assert.deepEqual(b("新宿 予算5000円"), ["新宿", null, 5000, ["予算5000円"]]);
  assert.deepEqual(b("新宿 予算5000"), ["新宿", null, 5000, ["予算5000"]]);
  assert.deepEqual(b("新宿 ５０００円まで"), ["新宿", null, 5000, ["5000円まで"]]);
  // 選択肢にない金額は、入るいちばん近い選択肢に（上限は上へ・下限は下へ）
  assert.equal(readQueryWords("天神 4,500円まで").budgetMax, 5000);
  assert.equal(readQueryWords("天神 9000円以上").budgetMin, 8000);
});

test("予算に読めない言葉はそのまま：円も「予算」も無い数字・選択肢より高い上限・2つ目の予算", () => {
  assert.deepEqual(readQueryWords("博多 2000").words, []);
  assert.deepEqual(readQueryWords("博多 3万円").words, []); // 上限の選択肢は 20,000円まで
  assert.deepEqual(readQueryWords("博多 1500円以上").words, []); // 下限の選択肢は 2,000円から
  // 予算は1つだけ読む
  assert.deepEqual(readQueryWords("天神 4000円 5000円以上").keyword, "天神 5000円以上");
});

test("カード・夜遅くの言葉を条件に（B-068）", () => {
  assert.deepEqual(pick(readQueryWords("天神 カードOK 深夜")), ["天神", ["card", "midnight"], null, null, ["カードOK", "深夜"]]);
  assert.deepEqual(readQueryWords("新宿 朝まで").filters, ["midnight"]);
  assert.deepEqual(readQueryWords("新宿 クレジットカード").filters, ["card"]);
});
