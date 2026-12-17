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
