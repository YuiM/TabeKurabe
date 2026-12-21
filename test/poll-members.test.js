import { test } from "node:test";
import assert from "node:assert/strict";
import { parseMembers, normalizeName, matchMembers } from "../public/poll-members.js";

test("名前の入力：空白・改行・読点で区切り、表記ゆれの重複と空を除く（B-074）", () => {
  assert.deepEqual(parseMembers("さとう たなか\nすずき、やまだ,  \n\nさとう"), ["さとう", "たなか", "すずき", "やまだ"]);
  assert.deepEqual(parseMembers("ｻﾄｳ　サトウさん さとう"), ["ｻﾄｳ"], "全角半角・カタカナとひらがな・敬称のゆれは同じ人");
  assert.deepEqual(parseMembers(""), []);
  assert.deepEqual(parseMembers(null), []);
  assert.equal(parseMembers("あ".repeat(30))[0].length, 20, "20文字まで");
});

test("名前のそろえ方：全角半角・空白・大文字・敬称", () => {
  assert.equal(normalizeName(" Ｔａｒｏ さん "), "taro");
  assert.equal(normalizeName("スズキ"), "すずき");
  assert.equal(normalizeName("さん"), "さん", "敬称だけの名前は消さない");
  assert.equal(normalizeName(undefined), "");
});

test("まだの人：同じ名前を先に結び、姓だけ↔姓名も結ぶ。1人の答えは1人にだけ", () => {
  const r = matchMembers(["佐藤", "田中花子", "すずき", "やまだ"], ["佐藤 太郎", "田中", "スズキ", "鈴木", "たろう"]);
  assert.deepEqual(r.pending, ["やまだ"], "スズキ＝すずき");
  assert.deepEqual(r.extra, ["鈴木", "たろう"], "漢字とかなは別");
  // 同じ名前の人がいれば、そちらを先に結ぶ（佐藤花子の答えが「佐藤」を取らない）
  const r2 = matchMembers(["佐藤", "佐藤花子"], ["佐藤花子", "佐藤"]);
  assert.deepEqual(r2.pending, []);
  // 1文字の名前は前方一致にしない（「た」が「たなか」を取らない）
  assert.deepEqual(matchMembers(["たなか"], ["た"]).pending, ["たなか"]);
  assert.deepEqual(matchMembers(["さとうさん"], ["さとう"]).pending, [], "さん付けでも同じ人");
  assert.deepEqual(matchMembers([], ["a"]), { pending: [], extra: ["a"] });
});
