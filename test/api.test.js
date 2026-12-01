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

test("条件で絞り込むとホットペッパーに条件が渡り、条件を確かめられない店は外れる", async (t) => {
  const app = await start({});
  t.after(app.close);
  const body = await (await fetch(`${app.base}/api/search?keyword=${encodeURIComponent("渋谷")}&filters=private_room,free_drink`)).json();
  assert.deepEqual(body.results.map((r) => r.name).sort(), ["居酒屋 ためし", "炭火焼鳥 とりくら"]);
  assert.ok(body.results.every((r) => r.hotpepper.features.private_room));
  assert.equal((await fetch(`${app.base}/api/search?keyword=a&filters=evil`)).status, 400);
});

test("共有リンク：ids 指定で、その店だけを指定順に返す", async (t) => {
  const app = await start({});
  t.after(app.close);
  const body = await (await fetch(`${app.base}/api/search?ids=demo-hp-3,demo-hp-0`)).json();
  assert.deepEqual(body.results.map((r) => r.id), ["demo-hp-3", "demo-hp-0"]);
  assert.equal((await fetch(`${app.base}/api/search?ids=${"J000000001,".repeat(21)}J000000001`)).status, 400);
  // 店舗ID として存在しえない値（パス名・記号）は受け付けない
  for (const bad of ["search", "../etc/passwd", "J1", "demo-hp-100"]) {
    assert.equal((await fetch(`${app.base}/api/search?ids=${encodeURIComponent(bad)}`)).status, 400, bad);
  }
});

test("実 API：条件と ids がホットペッパーのパラメータになる", async (t) => {
  const urls = [];
  const fakeFetch = async (url) => { urls.push(new URL(url)); return Response.json({ results: { shop: [] } }); };
  const app = await start({ hotpepperKey: "hkey", fetch: fakeFetch });
  t.after(app.close);
  await fetch(`${app.base}/api/search?keyword=ramen&filters=lunch,card`);
  await fetch(`${app.base}/api/search?ids=J000000001,J000000002`);
  assert.equal(urls[0].searchParams.get("lunch"), "1");
  assert.equal(urls[0].searchParams.get("card"), "1");
  assert.equal(urls[1].searchParams.get("id"), "J000000001,J000000002");
  assert.equal(urls[1].searchParams.get("keyword"), null);
});

test("予算の上限：予算区分の上限がその金額以下の店だけ返す", async (t) => {
  const app = await start({});
  t.after(app.close);
  const body = await (await fetch(`${app.base}/api/search?keyword=${encodeURIComponent("渋谷")}&budget_max=4000`)).json();
  assert.deepEqual(body.results.map((r) => r.name).sort(), ["居酒屋 ためし", "炭火焼鳥 とりくら", "麺処 くらべや"].sort());
  assert.equal((await fetch(`${app.base}/api/search?keyword=a&budget_max=10`)).status, 400);
});

test("実 API：予算の上限があると100件取得し、予算コードから上限を判定する", async (t) => {
  const urls = [];
  const fakeFetch = async (url) => {
    urls.push(new URL(url));
    return Response.json({ results: { shop: [
      { id: "J1", name: "安い店", lat: "35.66", lng: "139.70", budget: { code: "B002", name: "2001～3000円" } },
      { id: "J2", name: "高い店", lat: "35.67", lng: "139.71", budget: { code: "B005", name: "7001～10000円" } },
      { id: "J3", name: "予算不明", lat: "35.68", lng: "139.72" },
    ] } });
  };
  const app = await start({ hotpepperKey: "hkey", fetch: fakeFetch });
  t.after(app.close);
  const body = await (await fetch(`${app.base}/api/search?keyword=x&budget_max=3000`)).json();
  assert.equal(urls[0].searchParams.get("count"), "100");
  assert.deepEqual(body.results.map((r) => r.id), ["J1"]);
});
