import { test } from "node:test";
import assert from "node:assert/strict";
import { canSuggest, suggestCenter, suggestParams, suggestList, shopsFailed, SUGGEST_SHOWN } from "../public/poll-suggest.js";

const poll = (over) => ({ ids: ["J1", "J2"], decided: null, isOwner: false, pastDeadline: false, suggestions: [], ...over });
const shop = (id, name, over) => ({ id, name, hotpepper: {}, ...over });

test("足せるか：受け取った人は1人1店・しめきりまで。幹事は6店まで。決定後はだれも足せない（B-073）", () => {
  assert.equal(canSuggest(poll(), 6), true);
  assert.equal(canSuggest(poll({ suggestions: [{ me: false }] }), 6), true, "ほかの人が足していても足せる");
  assert.equal(canSuggest(poll({ suggestions: [{ me: true }] }), 6), false);
  assert.equal(canSuggest(poll({ pastDeadline: true }), 6), false);
  assert.equal(canSuggest(poll({ pastDeadline: true, isOwner: true }), 6), true);
  assert.equal(canSuggest(poll({ decided: "J1", isOwner: true }), 6), false);
  assert.equal(canSuggest(poll({ ids: ["1", "2", "3", "4", "5", "6"], isOwner: true }), 6), false);
  assert.equal(canSuggest(null, 6), false);
});

test("探す条件：候補の近くを近い順に。言葉がなければおすすめ順、場所も言葉もなければ探せない", () => {
  const center = suggestCenter([shop("a", "A", { lat: NaN, lng: NaN }), shop("b", "B", { lat: 33.5, lng: 130.4 })]);
  assert.equal(center.id, "b");
  assert.equal(suggestCenter([]), null);
  assert.deepEqual(Object.fromEntries(suggestParams(" もつ鍋 ", center, "2027-01-08T19:00")),
    { keyword: "もつ鍋", lat: "33.5", lng: "130.4", radius: "1000", sort: "distance", at: "2027-01-08T19:00" });
  assert.equal(suggestParams("", center).get("sort"), null);
  assert.deepEqual(Object.fromEntries(suggestParams("博多 もつ鍋", null)), { keyword: "博多 もつ鍋" });
  assert.equal(suggestParams("  ", null), null);
});

test("見せる店：もう候補にある店とホットペッパー以外は除き、店名が合う店を先に", () => {
  const results = [shop("J1", "もつ鍋 一番"), shop("J3", "居酒屋 二番"), { id: "g", name: "もつ鍋 G" }, shop("J4", "ﾓﾂ鍋 もつ太郎"), shop("J5", "三番")];
  assert.deepEqual(suggestList(results, poll(), "もつ").map((s) => s.id), ["J4", "J3", "J5"]);
  assert.deepEqual(suggestList(results, poll(), "").map((s) => s.id), ["J3", "J4", "J5"]);
  const many = Array.from({ length: 30 }, (_, i) => shop(`J${i + 10}`, `店${i}`));
  assert.equal(suggestList(many, poll(), "").length, SUGGEST_SHOWN);
});

test("ホットペッパーから取れなかったときは、0店と区別する", () => {
  assert.equal(shopsFailed({ results: [], status: [{ source: "hotpepper", ok: false }] }), true);
  assert.equal(shopsFailed({ results: [], status: [{ source: "hotpepper", ok: true }] }), false);
  assert.equal(shopsFailed({ results: [], status: [{ source: "hotpepper", ok: true }, { source: "google", ok: false }] }), false);
});
