import { test } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../server/app.js";
import { splitScene, SCENE_PARTY } from "../server/scenes.js";

test("場面の言葉を分ける：地名とほかの言葉は残す。「女子会」「接待」「宴会」は場面の言葉にしない（B-100）", () => {
  assert.deepEqual(splitScene("天神　新年会 もつ鍋"), { words: ["新年会"], rest: "天神 もつ鍋" });
  assert.deepEqual(splitScene("新宿 歓迎会 送別会 歓迎会"), { words: ["歓迎会", "送別会"], rest: "新宿" });
  assert.deepEqual(splitScene("新年会"), { words: ["新年会"], rest: "" });
  for (const k of ["天神 女子会", "丸の内 接待", "西新 宴会", "天神 新年会プラン", "", null]) assert.equal(splitScene(k), null, String(k));
});

const shop = (n, over = {}) => ({ id: `J00000000${n}`, name: `店${n}`, lat: "33.59", lng: `130.4${n}`, open: "月～日: 17:00～23:00", ...over });

// 「新年会」が紹介文にある店は named、言葉を外して探すと wide を返す偽のホットペッパー
async function start({ named = [], wide = [], namedTotal, wideTotal, wideDown = false, namedDown = false }) {
  const calls = [];
  const server = createApp({ hotpepperKey: "hkey", logger: { error() {} }, clock: () => Date.parse("2027-01-06T12:00:00+09:00"), fetch: async (url) => {
    const u = new URL(url);
    if (u.pathname.includes("_area/")) {
      const hit = u.pathname.includes("middle_area") && u.searchParams.get("keyword") === "天神";
      return Response.json({ results: hit ? { middle_area: [{ code: "Y706", name: "天神", large_area: { name: "福岡" } }] } : {} });
    }
    calls.push(u.searchParams);
    const isNamed = /新年会/.test(u.searchParams.get("keyword") ?? "");
    if (isNamed && namedDown) return new Response("err", { status: 500 });
    if (isNamed) return Response.json({ results: { shop: named, results_available: namedTotal ?? named.length } });
    if (wideDown) return new Response("err", { status: 500 });
    return Response.json({ results: { shop: wide, results_available: wideTotal ?? wide.length } });
  } });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const get = async (q) => (await fetch(`http://127.0.0.1:${server.address().port}/api/search?${new URLSearchParams(q)}`)).json();
  return { calls, get, close: () => server.close() };
}
const names = (b) => b.results.map((r) => r.name);

test("「天神 新年会」：言葉のある店を先に、続けて宴会のできる店を重複なく出す（B-100）", async (t) => {
  const app = await start({ named: [shop(1), shop(2)], wide: [shop(3), shop(1), shop(4)], wideTotal: 250 });
  t.after(app.close);
  const b = await app.get({ keyword: "天神 新年会" });
  assert.deepEqual(names(b), ["店1", "店2", "店3", "店4"]);
  assert.deepEqual(b.scene, { words: ["新年会"], named: 2, party: SCENE_PARTY });
  assert.equal(b.hasMore, true);
  assert.equal(b.area.name, "天神");
  const wide = app.calls.find((p) => !p.get("keyword"));
  assert.deepEqual([wide.get("middle_area"), wide.get("party_capacity")], ["Y706", "10"]);
  // 続き（2ページ目）は宴会のできる店だけ。1ページ目に出した「言葉のある店」はくり返さない
  assert.deepEqual(names(await app.get({ keyword: "天神 新年会", page: "2" })), ["店3", "店4"]);
  // 選んだ人数・条件は、続けて出す店にも効く
  app.calls.length = 0;
  assert.equal((await app.get({ keyword: "天神 新年会", party: "20", filters: "free_drink" })).scene.party, 20);
  assert.deepEqual(app.calls.map((p) => [p.get("party_capacity"), p.get("free_drink")]), [["20", "1"], ["20", "1"]]);
});

test("その時間に営業の絞り込みは、両方の店に効き、言葉のある店の数も絞ったあとの数（B-100）", async (t) => {
  const lunchOnly = { open: "月～日: 11:00～15:00" };
  const app = await start({ named: [shop(1, lunchOnly), shop(2)], wide: [shop(3, lunchOnly), shop(4)] });
  t.after(app.close);
  const b = await app.get({ keyword: "天神 新年会", at: "2027-01-08T19:00", open_now: "1" });
  assert.deepEqual([names(b), b.scene.named], [["店2", "店4"], 1]);
});

test("広げない：地名が分からない・言葉のある店が100店を超える・店ID指定。言葉のある店が0でも広げる（B-100）", async (t) => {
  const app = await start({ named: [shop(1)], wide: [shop(2)] });
  t.after(app.close);
  // 地名がないまま言葉を外すと、全国の店になってしまう
  for (const keyword of ["新年会", "どこか 新年会"]) {
    const b = await app.get({ keyword });
    assert.deepEqual([names(b), b.scene], [["店1"], null], keyword);
  }
  // 現在地があれば、言葉だけでも広げる
  assert.deepEqual(names(await app.get({ keyword: "新年会", lat: "33.59", lng: "130.4" })), ["店1", "店2"]);
  assert.equal((await app.get({ keyword: "天神" })).scene, null);
  assert.equal((await app.get({ ids: "J000000001" })).scene, null);

  const many = await start({ named: [shop(1)], namedTotal: 150, wide: [shop(2)] });
  t.after(many.close);
  const b = await many.get({ keyword: "天神 新年会" });
  assert.deepEqual([names(b), b.scene, b.hasMore], [["店1"], null, true]);
  assert.equal((await many.get({ keyword: "天神 新年会", page: "2" })).page, 2);

  const none = await start({ named: [], wide: [shop(2)] });
  t.after(none.close);
  const z = await none.get({ keyword: "天神 新年会" });
  assert.deepEqual([names(z), z.scene.named], [["店2"], 0]);
});

test("宴会のできる店だけ取れなかったとき：言葉のある店は出し、取れなかったと伝える（B-100）", async (t) => {
  const app = await start({ named: [shop(1)], wideDown: true });
  t.after(app.close);
  const b = await app.get({ keyword: "天神 新年会" });
  assert.deepEqual(names(b), ["店1"]);
  assert.equal(b.status[0].ok, false);
});

test("言葉のある店だけ取れなかったとき：「0店」と言い切らず、取れなかったと伝えて宴会のできる店を出す（B-100）", async (t) => {
  const app = await start({ namedDown: true, wide: [shop(2)] });
  t.after(app.close);
  const b = await app.get({ keyword: "天神 新年会" });
  assert.deepEqual([names(b), b.scene.named, b.status[0].ok], [["店2"], null, false]);
});
