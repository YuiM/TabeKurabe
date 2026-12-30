import { test } from "node:test";
import assert from "node:assert/strict";
import { readQueryWords, dropWordFromTyped, readConditionsStillOn, wordsToRemember, typedFromRecent } from "../public/query-words.js";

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

test("外した言葉を投票のタイトルから除く：語の頭に付いた部分も（ママ友ランチ → ランチ）", () => {
  assert.equal(dropWordFromTyped("天神 女子会 駅近 4000円", "駅近"), "天神 女子会 4000円");
  assert.equal(dropWordFromTyped("博多 ママ友ランチ", "ママ友"), "博多 ランチ");
  assert.equal(dropWordFromTyped("西新　慰労会", "慰労会"), "西新"); // 全角の空白
  assert.equal(dropWordFromTyped("博多 ママ友", "ママ友"), "博多");
});

test("読み替えた条件の帯：外した・手で値を変えた条件は消す", () => {
  const read = [{ key: "budget_max", value: "4000" }, { key: "filter:private_room", value: "on" }];
  const now = (m) => (k) => m[k] ?? "";
  assert.deepEqual(readConditionsStillOn(read, now({ budget_max: "4000", "filter:private_room": "on" })).map((r) => r.key), ["budget_max", "filter:private_room"]);
  // 上限を手で〜7,000円に変えたら、言葉から読んだ条件ではない
  assert.deepEqual(readConditionsStillOn(read, now({ budget_max: "7000", "filter:private_room": "on" })).map((r) => r.key), ["filter:private_room"]);
  assert.deepEqual(readConditionsStillOn(read, now({})), []);
});

test("最近の検索には、条件に読み替えた言葉も入れて残す（B-094）", () => {
  const typed = { typed: "博多 子連れ 20人 4000円", rest: "博多" };
  const now = { "filter:child": "on", party: "20", budget_max: "4000" };
  const valueOf = (over = {}) => (key) => ({ ...now, ...over })[key] ?? "";
  const saved = wordsToRemember("博多", typed, valueOf());
  assert.equal(saved, "博多 子連れ 20人 4000円");
  // 残した言葉で探し直すと、同じ条件になる
  const again = readQueryWords(saved);
  assert.deepEqual([again.keyword, again.filters, again.party, again.budgetMax], ["博多", ["child"], 20, 4000]);
  // 読み替えた条件を外した・変えたあとは、残りの言葉だけ（押したときに外した条件が戻らないように）
  assert.equal(wordsToRemember("博多", typed, valueOf({ "filter:child": "" })), "博多");
  assert.equal(wordsToRemember("博多", typed, valueOf({ party: "10" })), "博多");
  assert.equal(wordsToRemember("博多", typed, valueOf({ budget_max: "" })), "博多");
  // 読み替えていない・別の言葉で探した・言葉がない（現在地だけ）
  assert.equal(wordsToRemember("天神 女子会", null, valueOf()), "天神 女子会");
  assert.equal(wordsToRemember("天神", typed, valueOf()), "天神");
  assert.equal(wordsToRemember(null, typed, valueOf()), null);
});

test("再読み込みしたとき、同じ検索なら打った言葉を最近の検索から思い出す（B-094）", () => {
  const valueOf = (now) => (key) => now[key] ?? "";
  const on = { "filter:child": "on", "filter:lunch": "on" };
  const last = "博多 子連れ ランチ";
  const typed = typedFromRecent("博多", last, valueOf(on));
  assert.deepEqual(typed, { typed: last, rest: "博多" });
  // そのあと並べ替えて探しても、条件の抜けた「博多」にならない
  assert.equal(wordsToRemember("博多", typed, valueOf(on)), last);
  // 条件や地名が違う（共有されたリンクなど）・読み替えのない言葉・記録がない・壊れている
  assert.equal(typedFromRecent("博多", last, valueOf({ "filter:child": "on" })), null);
  assert.equal(typedFromRecent("天神", last, valueOf(on)), null);
  assert.equal(typedFromRecent("博多", "博多", valueOf(on)), null);
  assert.equal(typedFromRecent("博多", undefined, valueOf(on)), null);
  assert.equal(typedFromRecent("博多", 5, valueOf(on)), null);
});

test("駅からの近さ：「駅近」「駅チカ」「駅前」「徒歩N分」を選択肢に（B-069）", () => {
  const w = (k) => { const r = readQueryWords(k); return [r.keyword, r.walk]; };
  assert.deepEqual(w("天神 女子会 駅近"), ["天神 女子会", 5]);
  assert.deepEqual(w("天神 駅チカ"), ["天神", 5]);
  assert.deepEqual(w("天神 駅前"), ["天神", 5]);
  assert.deepEqual(w("天神駅近 居酒屋"), ["天神駅", 5]);
  assert.deepEqual(w("天神 徒歩3分以内"), ["天神", 3]);
  assert.deepEqual(w("天神 駅から7分"), ["天神", 10]);
  assert.deepEqual(w("天神駅徒歩5分"), ["天神駅", 5]);
  assert.deepEqual(w("天神 徒歩５分"), ["天神", 5]);
  // 2つあれば短いほう。どちらも言葉に残さない
  assert.deepEqual(w("天神 駅近 徒歩3分"), ["天神", 3]);
  assert.deepEqual(w("天神 徒歩10分 女子会 駅チカ"), ["天神 女子会", 5]);
  const both = readQueryWords("博多 駅近ランチ");
  assert.deepEqual([both.keyword, both.walk, both.filters], ["博多", 5, ["lunch"]]);
  // 読み替えないもの：地名・料理・分だけ・選択肢より遠い
  for (const k of ["札幌駅前 宴会", "博多 駅そば", "天神 5分", "天神 徒歩20分", "天神駅 宴会", "近江町"]) assert.deepEqual(w(k), [k, null], k);
});

test("「最近の検索」：駅からの近さを外したあとは、「駅近」を戻さない（B-069）", () => {
  const typed = { typed: "天神 駅近", rest: "天神" };
  assert.equal(wordsToRemember("天神", typed, (k) => (k === "walk_max" ? "5" : "")), "天神 駅近");
  assert.equal(wordsToRemember("天神", typed, () => ""), "天神");
});
