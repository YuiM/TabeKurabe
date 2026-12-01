import { test } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../server/app.js";

async function start(options) {
  const server = createApp({ logger: {}, ...options });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  return { base, close: () => new Promise((r) => { server.closeAllConnections(); server.close(r); }) };
}

test("キー未設定ならデモモードで検索できる", async (t) => {
  const app = await start({});
  t.after(app.close);
  const res = await fetch(`${app.base}/api/search?keyword=${encodeURIComponent("焼き鳥")}`);
  const body = await res.json();
  assert.equal(res.status, 200);
  assert.equal(body.demo, true);
  assert.equal(body.results.length, 1);
  assert.deepEqual(body.results[0].sources, ["hotpepper", "google"]);
});

test("入力チェック：キーワードも現在地もなければ 400", async (t) => {
  const app = await start({});
  t.after(app.close);
  assert.equal((await fetch(`${app.base}/api/search`)).status, 400);
  assert.equal((await fetch(`${app.base}/api/search?lat=999&lng=0`)).status, 400);
});

test("実 API：両ソースを呼び、片方が失敗しても他方の結果を返す", async (t) => {
  const calls = [];
  const fakeFetch = async (url, init) => {
    calls.push(String(url));
    if (String(url).includes("recruit")) {
      return Response.json({ results: { shop: [{ id: "J1", name: "麺処 くらべや", address: "東京都渋谷区", lat: "35.66", lng: "139.70", genre: { name: "ラーメン" }, urls: { pc: "https://www.hotpepper.jp/strJ1/" }, budget: { name: "～1000円" } }] } });
    }
    assert.equal(init.headers["X-Goog-Api-Key"], "gkey");
    return Response.json({ error: { message: "API key not valid" } }, { status: 400 });
  };
  const app = await start({ hotpepperKey: "hkey", googleKey: "gkey", fetch: fakeFetch });
  t.after(app.close);
  const body = await (await fetch(`${app.base}/api/search?keyword=ramen&lat=35.66&lng=139.70&radius=500`)).json();
  assert.equal(body.demo, false);
  assert.equal(body.results.length, 1);
  assert.equal(body.results[0].hotpepper.url, "https://www.hotpepper.jp/strJ1/");
  const google = body.status.find((s) => s.source === "google");
  assert.equal(google.ok, false);
  assert.match(google.error, /API key not valid/);
  assert.match(calls.find((u) => u.includes("recruit")), /range=2/);
});

test("静的ファイル配信とパストラバーサル防止", async (t) => {
  const app = await start({});
  t.after(app.close);
  const html = await fetch(`${app.base}/`);
  assert.equal(html.status, 200);
  assert.match(await html.text(), /食べくらべ/);
  assert.equal((await fetch(`${app.base}/..%2Fpackage.json`)).status, 404);
});
