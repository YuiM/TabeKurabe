import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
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

test("画面の版：health が public/sw.js の VERSION を返し、app.js の APP_VERSION と同じ（B-049）", async (t) => {
  const app = await start({});
  t.after(app.close);
  const sw = await readFile(new URL("../public/sw.js", import.meta.url), "utf8");
  const js = await readFile(new URL("../public/app.js", import.meta.url), "utf8");
  const swVersion = /^const VERSION = "([^"]+)";/m.exec(sw)?.[1];
  const appVersion = /^const APP_VERSION = "([^"]+)";/m.exec(js)?.[1];
  assert.ok(swVersion);
  assert.equal(appVersion, swVersion, "public/ を変えたら sw.js の VERSION と app.js の APP_VERSION を同じ値に上げる");
  const health = await (await fetch(`${app.base}/api/health`)).json();
  assert.equal(health.app, swVersion);
});

test("ジャンルで絞る：ジャンルが分かるホットペッパーの店だけ返し、ジャンル一覧を health で返す", async (t) => {
  const app = await start({});
  t.after(app.close);
  const health = await (await fetch(`${app.base}/api/health`)).json();
  assert.equal(health.genres.G001, "居酒屋");
  const body = await (await fetch(`${app.base}/api/search?keyword=${encodeURIComponent("渋谷")}&genre=G001`)).json();
  assert.deepEqual(body.results.map((r) => r.name).sort(), ["居酒屋 ためし", "炭火焼鳥 とりくら"]);
  assert.ok(body.results.every((r) => r.genreCode === "G001"));
  // 近くの似たお店：店の位置を中心に、同じジャンルで探せる
  const near = await (await fetch(`${app.base}/api/search?lat=35.6605&lng=139.7025&radius=500&genre=G006`)).json();
  assert.deepEqual(near.results.map((r) => r.name), ["トラットリア サンプル"]);
  assert.ok(near.results[0].distance > 0);
  for (const bad of ["G999", "g001", "G001,G002", "__proto__", "toString"]) {
    assert.equal((await fetch(`${app.base}/api/search?keyword=a&genre=${encodeURIComponent(bad)}`)).status, 400, bad);
  }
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
  const fakeFetch = async (url) => {
    if (String(url).includes("_area/")) return Response.json({ results: {} }); // 地名ではない
    urls.push(new URL(url));
    return Response.json({ results: { shop: [] } });
  };
  const app = await start({ hotpepperKey: "hkey", fetch: fakeFetch });
  t.after(app.close);
  await fetch(`${app.base}/api/search?keyword=ramen&filters=lunch,card&genre=G013`);
  await fetch(`${app.base}/api/search?ids=J000000001,J000000002&genre=G013`);
  assert.equal(urls[0].searchParams.get("lunch"), "1");
  assert.equal(urls[0].searchParams.get("card"), "1");
  assert.equal(urls[0].searchParams.get("genre"), "G013");
  assert.equal(urls[1].searchParams.get("genre"), null); // 共有リンクの店はジャンルで外さない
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

test("実 API：新しい予算コード（B015〜B021）も上限が分かり、予算の絞り込みで落ちない（B-015）", async (t) => {
  const fakeFetch = async () => Response.json({ results: { shop: [
    { id: "J1", name: "6千円台", lat: "35.66", lng: "139.70", budget: { code: "B016", name: "6001～7000円" } },
    { id: "J2", name: "7千円台", lat: "35.67", lng: "139.71", budget: { code: "B017", name: "7001～8000円" } },
    { id: "J3", name: "1万2千円台", lat: "35.68", lng: "139.72", budget: { code: "B021", name: "12001～15000円" } },
  ] } });
  const app = await start({ hotpepperKey: "hkey", fetch: fakeFetch });
  t.after(app.close);
  const seven = await (await fetch(`${app.base}/api/search?keyword=x&budget_max=7000`)).json();
  assert.deepEqual(seven.results.map((r) => r.id), ["J1"]);
  const ten = await (await fetch(`${app.base}/api/search?keyword=x&budget_max=10000`)).json();
  assert.deepEqual(ten.results.map((r) => r.id).sort(), ["J1", "J2"]);
  assert.equal(ten.results.find((r) => r.id === "J2").hotpepper.budgetMax, 8000);
});

test("予算の下限と「予算が高い順」：区分の下限が下限を超える店を、高い順に返す（B-006）", async (t) => {
  const fakeFetch = async () => Response.json({ results: { shop: [
    { id: "J1", name: "7千円台", lat: "35.66", lng: "139.70", budget: { code: "B017", name: "7001～8000円" } },
    { id: "J2", name: "4千円台", lat: "35.67", lng: "139.71", budget: { code: "B008", name: "4001～5000円" } },
    { id: "J3", name: "1万2千円台", lat: "35.68", lng: "139.72", budget: { code: "B021", name: "12001～15000円" } },
    { id: "J4", name: "8千円台", lat: "35.69", lng: "139.73", budget: { code: "B018", name: "8001～9000円" } },
    { id: "J5", name: "予算不明", lat: "35.70", lng: "139.74" },
  ] } });
  const app = await start({ hotpepperKey: "hkey", fetch: fakeFetch });
  t.after(app.close);
  const desc = await (await fetch(`${app.base}/api/search?keyword=x&sort=budget_desc`)).json();
  assert.deepEqual(desc.results.map((r) => r.id), ["J3", "J4", "J1", "J2", "J5"]);
  // 「8,000円〜」：7,001〜8,000円の区分は含めず、8,001円〜の区分から
  const min = await (await fetch(`${app.base}/api/search?keyword=x&budget_min=8000&sort=budget_desc`)).json();
  assert.deepEqual(min.results.map((r) => r.id), ["J3", "J4"]);
  assert.equal(min.results[0].hotpepper.budgetMin, 12001);
  const range = await (await fetch(`${app.base}/api/search?keyword=x&budget_min=5000&budget_max=10000`)).json();
  assert.deepEqual(range.results.map((r) => r.id).sort(), ["J1", "J4"]);
  assert.equal((await fetch(`${app.base}/api/search?keyword=x&budget_min=10000&budget_max=5000`)).status, 400);
  assert.equal((await fetch(`${app.base}/api/search?keyword=x&budget_min=10`)).status, 400);
});

test("デモデータ：予算の下限で高い店だけになる", async (t) => {
  const app = await start({});
  t.after(app.close);
  const body = await (await fetch(`${app.base}/api/search?keyword=${encodeURIComponent("渋谷")}&budget_min=5000`)).json();
  assert.deepEqual(body.results.map((r) => r.name), ["鮨 みほん"]);
});

test("地名はエリアの条件にし、残りの語だけでキーワード検索する（福岡で「博多 もつ鍋」）", async (t) => {
  const gourmet = [];
  const areaCalls = [];
  const fakeFetch = async (url) => {
    const u = new URL(url);
    if (u.pathname.includes("_area/")) {
      areaCalls.push(u.pathname);
      const word = u.searchParams.get("keyword");
      if (u.pathname.includes("middle_area") && word === "博多") {
        return Response.json({ results: { middle_area: [{ code: "Y700", name: "博多", large_area: { name: "福岡" } }] } });
      }
      return Response.json({ results: {} });
    }
    gourmet.push(u);
    return Response.json({ results: { results_available: 250, shop: [{ id: "J000000001", name: "もつ鍋 一番", lat: "33.59", lng: "130.42", open: "17:00～23:00" }] } });
  };
  const app = await start({ hotpepperKey: "hkey", fetch: fakeFetch });
  t.after(app.close);
  const body = await (await fetch(`${app.base}/api/search?keyword=${encodeURIComponent("博多 もつ鍋")}`)).json();
  assert.equal(gourmet[0].searchParams.get("middle_area"), "Y700");
  assert.equal(gourmet[0].searchParams.get("keyword"), "もつ鍋");
  assert.equal(gourmet[0].searchParams.get("count"), "100");
  assert.deepEqual(body.area, { name: "博多", pref: "福岡" });
  assert.equal(body.hasMore, true, "250件中100件なので続きがある");
  assert.ok(body.results[0].hours, "営業状態が付く");
  // 2ページ目は start=101。エリアの判定は覚えているので API を呼び直さない
  const before = areaCalls.length;
  await fetch(`${app.base}/api/search?keyword=${encodeURIComponent("博多 もつ鍋")}&page=2`);
  assert.equal(gourmet[1].searchParams.get("start"), "101");
  assert.equal(areaCalls.length, before);
  // 現在地で探すときは地名の判定をしない
  await fetch(`${app.base}/api/search?keyword=${encodeURIComponent("もつ鍋")}&lat=33.59&lng=130.40`);
  assert.equal(gourmet[2].searchParams.get("middle_area"), null);
});

test("中エリアの名前が地名で始まるだけなら、同じ名前の小エリアを使う（「西新 宴会」で 10km 先の店が混ざらない。B-045）", async (t) => {
  const gourmet = [];
  const fakeFetch = async (url) => {
    const u = new URL(url);
    if (u.pathname.includes("middle_area")) {
      return Response.json({ results: { middle_area: [{ code: "Y710", name: "西新・姪浜・その他西エリア", large_area: { name: "福岡" } }] } });
    }
    if (u.pathname.includes("small_area")) {
      return Response.json({ results: { small_area: [
        { code: "X708", name: "西新", large_area: { name: "福岡" } },
        { code: "XA02", name: "西新宿", large_area: { name: "東京" } },
      ] } });
    }
    if (u.pathname.includes("_area/")) return Response.json({ results: {} });
    gourmet.push(u);
    return Response.json({ results: { shop: [] } });
  };
  const app = await start({ hotpepperKey: "hkey", fetch: fakeFetch });
  t.after(app.close);
  const body = await (await fetch(`${app.base}/api/search?keyword=${encodeURIComponent("西新 宴会")}`)).json();
  assert.equal(gourmet[0].searchParams.get("small_area"), "X708");
  assert.equal(gourmet[0].searchParams.get("middle_area"), null);
  assert.equal(gourmet[0].searchParams.get("keyword"), "宴会");
  assert.deepEqual(body.area, { name: "西新", pref: "福岡" });
});

test("「天神駅」のように駅の付いた地名は、駅名のエリアがなければ駅を外した地名で探す（B-092）", async (t) => {
  const large = [{ code: "Z011", name: "東京" }, { code: "Z023", name: "大阪" }];
  const L = (name) => ({ large_area: { name } });
  const middle = [
    { code: "Y706", name: "天神", ...L("福岡") },
    { code: "Y200", name: "横浜", ...L("神奈川") }, { code: "Y201", name: "横浜駅", ...L("神奈川") },
    { code: "Y020", name: "品川･目黒･田町･浜松町･五反田", ...L("東京") },
    { code: "Y099", name: "東京都その他", ...L("東京") }, { code: "Y399", name: "大阪市その他", ...L("大阪") },
    { code: "Y710", name: "西新・姪浜・その他西エリア", ...L("福岡") },
  ];
  const small = [{ code: "X708", name: "西新", ...L("福岡") }, { code: "XA02", name: "西新宿", ...L("東京") }, { code: "X039", name: "東京タワー", ...L("東京") }];
  const gourmet = [];
  let areaDown = false;
  const fakeFetch = async (url) => {
    const u = new URL(url);
    const kind = u.pathname.match(/(large|middle|small)_area/)?.[0];
    if (kind) {
      const word = u.searchParams.get("keyword");
      if (areaDown && !word.endsWith("駅")) throw new Error("timeout");
      const items = { large_area: large, middle_area: middle, small_area: small }[kind];
      return Response.json({ results: { [kind]: items.filter((i) => i.name.includes(word)) } });
    }
    gourmet.push(u);
    return Response.json({ results: { shop: [] } });
  };
  const app = await start({ hotpepperKey: "hkey", fetch: fakeFetch });
  t.after(app.close);
  const search = async (keyword) => {
    const body = await (await fetch(`${app.base}/api/search?keyword=${encodeURIComponent(keyword)}`)).json();
    const p = gourmet.at(-1).searchParams;
    return { area: body.area?.name ?? null, code: p.get("large_area") ?? p.get("middle_area") ?? p.get("small_area"), keyword: p.get("keyword") };
  };
  // エリアの API が一時的に失敗したら「地名ではない」と覚えない
  areaDown = true;
  assert.deepEqual(await search("天神駅 宴会"), { area: null, code: null, keyword: "天神駅 宴会" });
  areaDown = false;
  assert.deepEqual(await search("天神駅 宴会"), { area: "天神", code: "Y706", keyword: "宴会" });
  assert.deepEqual(await search("西新駅 宴会"), { area: "西新", code: "X708", keyword: "宴会" }, "同じ名前の小エリア");
  assert.deepEqual(await search("品川駅 宴会"), { area: "品川駅", code: "Y020", keyword: "宴会" }, "最初の地名が同じ中エリア");
  assert.deepEqual(await search("横浜駅 宴会"), { area: "横浜駅", code: "Y201", keyword: "宴会" }, "駅名のエリアがあればそれ");
  // 都道府県全体や「その他」には広げない（今までどおり言葉で探す）
  assert.deepEqual(await search("東京駅 個室"), { area: null, code: null, keyword: "東京駅 個室" });
  assert.deepEqual(await search("大阪駅 宴会"), { area: null, code: null, keyword: "大阪駅 宴会" });
});

test("地名の判定に一時的に失敗したときは結果を覚えず、次の検索で判定し直す", async (t) => {
  let areaDown = true;
  const gourmet = [];
  const fakeFetch = async (url) => {
    const u = new URL(url);
    if (u.pathname.includes("_area/")) {
      if (areaDown) throw new Error("timeout");
      if (u.pathname.includes("middle_area") && u.searchParams.get("keyword") === "天神") {
        return Response.json({ results: { middle_area: [{ code: "Y706", name: "天神", large_area: { name: "福岡" } }] } });
      }
      return Response.json({ results: {} });
    }
    gourmet.push(u);
    return Response.json({ results: { shop: [] } });
  };
  const app = await start({ hotpepperKey: "hkey", fetch: fakeFetch });
  t.after(app.close);
  const url = `${app.base}/api/search?keyword=${encodeURIComponent("天神 もつ鍋")}`;
  let body = await (await fetch(url)).json();
  assert.equal(body.area, null); // 地名なしでも結果は返す
  assert.equal(gourmet[0].searchParams.get("keyword"), "天神 もつ鍋");
  areaDown = false;
  body = await (await fetch(url)).json();
  assert.deepEqual(body.area, { name: "天神", pref: "福岡" });
  assert.equal(gourmet[1].searchParams.get("middle_area"), "Y706");
  // HTTP エラーも「地名ではない」と覚えない
  let status = 500;
  const app2 = await start({ hotpepperKey: "hkey", fetch: async (u) => (String(u).includes("_area/")
    ? (status === 500 ? new Response("err", { status }) : Response.json({ results: { middle_area: [{ code: "Y700", name: "博多", large_area: { name: "福岡" } }] } }))
    : Response.json({ results: { shop: [] } })) });
  t.after(app2.close);
  const url2 = `${app2.base}/api/search?keyword=${encodeURIComponent("博多 ラーメン")}`;
  assert.equal((await (await fetch(url2)).json()).area, null);
  status = 200;
  assert.equal((await (await fetch(url2)).json()).area?.name, "博多");
  // 地名の入力候補も、失敗した結果を覚えない
  status = 500;
  assert.deepEqual((await (await fetch(`${app2.base}/api/areas?q=${encodeURIComponent("博")}`)).json()).areas, []);
  status = 200;
  assert.equal((await (await fetch(`${app2.base}/api/areas?q=${encodeURIComponent("博")}`)).json()).areas[0]?.name, "博多");
});

test("営業中だけに絞る（open_now=1）", async (t) => {
  // 2026-12-01（火）20:00 JST
  const clock = () => Date.parse("2026-12-01T20:00:00+09:00");
  const fakeFetch = async (url) => {
    if (String(url).includes("_area/")) return Response.json({ results: {} });
    return Response.json({ results: { shop: [
      { id: "J000000001", name: "夜の店", lat: "33.59", lng: "130.40", open: "月～日: 17:00～23:00" },
      { id: "J000000002", name: "昼の店", lat: "33.59", lng: "130.41", open: "月～日: 11:00～15:00" },
      { id: "J000000003", name: "時間不明", lat: "33.59", lng: "130.42", open: "" },
    ] } });
  };
  const app = await start({ hotpepperKey: "hkey", fetch: fakeFetch, clock });
  t.after(app.close);
  const all = await (await fetch(`${app.base}/api/search?keyword=x`)).json();
  assert.deepEqual(all.results.map((r) => r.hours.label), ["営業中・23:00まで", "本日の営業は終了", null]);
  const open = await (await fetch(`${app.base}/api/search?keyword=x&open_now=1`)).json();
  assert.deepEqual(open.results.map((r) => r.name), ["夜の店"]);
  assert.equal((await fetch(`${app.base}/api/search?keyword=x&page=11`)).status, 400);
});

test("駐車場・バリアフリー：絞り込みを渡し、あり／なしと説明の文を返す（B-013）", async (t) => {
  const urls = [];
  const fakeFetch = async (url) => {
    if (String(url).includes("_area/")) return Response.json({ results: {} });
    urls.push(new URL(url));
    return Response.json({ results: { shop: [{ id: "J000000001", name: "駐車場のある店", lat: "33.59", lng: "130.40",
      parking: "あり ：近くにコインパーキング有", barrier_free: "なし ：段差があります" },
      { id: "J000000002", name: "説明なし", lat: "33.59", lng: "130.41", parking: "なし ：-", barrier_free: "未確認" }] } });
  };
  const app = await start({ hotpepperKey: "hkey", fetch: fakeFetch });
  t.after(app.close);
  const body = await (await fetch(`${app.base}/api/search?keyword=x&filters=parking,barrier_free`)).json();
  assert.equal(urls[0].searchParams.get("parking"), "1");
  assert.equal(urls[0].searchParams.get("barrier_free"), "1");
  const hp = body.results[0].hotpepper;
  assert.equal(hp.features.parking, true);
  assert.equal(hp.features.barrier_free, false);
  assert.equal(hp.parking, "あり：近くにコインパーキング有");
  assert.equal(hp.barrierFree, "なし：段差があります");
  assert.equal(body.results[1].hotpepper.parking, "なし");
  assert.equal(body.results[1].hotpepper.barrierFree, null);
});

test("人数で絞る：宴会の収容人数をホットペッパーに渡す", async (t) => {
  const urls = [];
  const fakeFetch = async (url) => {
    if (String(url).includes("_area/")) return Response.json({ results: {} });
    urls.push(new URL(url));
    return Response.json({ results: { shop: [{ id: "J000000001", name: "宴会場", lat: "33.59", lng: "130.40", party_capacity: "40" }] } });
  };
  const app = await start({ hotpepperKey: "hkey", fetch: fakeFetch });
  t.after(app.close);
  const body = await (await fetch(`${app.base}/api/search?keyword=x&party=10`)).json();
  assert.equal(urls[0].searchParams.get("party_capacity"), "10");
  assert.equal(body.results[0].hotpepper.partyCapacity, 40);
  for (const bad of ["1", "201", "2.5", "abc"]) assert.equal((await fetch(`${app.base}/api/search?keyword=x&party=${bad}`)).status, 400, bad);
});

test("地名の入力候補：中・小エリアから語で始まる名前を先に、重複なく返す", async (t) => {
  let calls = 0;
  const fakeFetch = async (url) => {
    const u = new URL(url);
    calls++;
    if (u.pathname.includes("middle_area")) return Response.json({ results: { middle_area: [{ code: "Y706", name: "天神・西中洲・春吉", large_area: { name: "福岡" } }] } });
    if (u.pathname.includes("small_area")) return Response.json({ results: { small_area: [
      { code: "X310", name: "お初天神", large_area: { name: "大阪" } },
      { code: "X702", name: "天神", large_area: { name: "福岡" } },
      { code: "X330", name: "天神橋筋六丁目", large_area: { name: "大阪" } },
    ] } });
    return Response.json({ results: {} });
  };
  const app = await start({ hotpepperKey: "hkey", fetch: fakeFetch });
  t.after(app.close);
  const body = await (await fetch(`${app.base}/api/areas?q=${encodeURIComponent("天")}`)).json();
  assert.deepEqual(body.areas, [
    { name: "天神", pref: "福岡" },
    { name: "天神橋筋六丁目", pref: "大阪" },
    { name: "お初天神", pref: "大阪" },
  ]);
  await fetch(`${app.base}/api/areas?q=${encodeURIComponent("天")}`);
  assert.equal(calls, 2, "2回目はキャッシュ");
  assert.equal((await fetch(`${app.base}/api/areas?q=`)).status, 400);
  const long = await fetch(`${app.base}/api/areas?q=${encodeURIComponent("あ".repeat(21))}`);
  assert.equal(long.status, 200);
  assert.deepEqual((await long.json()).areas, [], "地名より長い入力は候補なし（API を呼ばない）");
  assert.equal(calls, 2);
});

test("日時を指定して探す：その日時の営業状態で判定し、その時間に営業している店に絞れる", async (t) => {
  const clock = () => Date.parse("2026-12-03T10:00:00+09:00"); // 木曜の朝
  const fakeFetch = async (url) => {
    if (String(url).includes("_area/")) return Response.json({ results: {} });
    return Response.json({ results: { shop: [
      { id: "J000000001", name: "夜の店", lat: "33.59", lng: "130.40", open: "月～土: 17:00～23:00", close: "日" },
      { id: "J000000002", name: "昼の店", lat: "33.59", lng: "130.41", open: "月～日: 11:00～15:00" },
    ] } });
  };
  const app = await start({ hotpepperKey: "hkey", fetch: fakeFetch, clock });
  t.after(app.close);
  const now = await (await fetch(`${app.base}/api/search?keyword=x`)).json();
  assert.deepEqual(now.results.map((r) => r.hours.label), ["17:00から", "11:00から"]);
  // 土曜 19:00
  const sat = await (await fetch(`${app.base}/api/search?keyword=x&at=2026-12-05T19:00`)).json();
  assert.equal(sat.at, "2026-12-05T19:00");
  assert.deepEqual(sat.results.map((r) => r.hours.label), ["営業時間内・23:00まで", "営業時間外"]);
  const satOpen = await (await fetch(`${app.base}/api/search?keyword=x&at=2026-12-05T19:00&open_now=1`)).json();
  assert.deepEqual(satOpen.results.map((r) => r.name), ["夜の店"]);
  // 日曜は夜の店が定休日（「本日定休」ではなく「定休日」）
  const sun = await (await fetch(`${app.base}/api/search?keyword=x&at=2026-12-06T19:00`)).json();
  assert.equal(sun.results[0].hours.label, "定休日");
  for (const bad of ["2026-12-05 19:00", "2026-02-30T19:00", "1999-12-05T19:00", "x"]) {
    assert.equal((await fetch(`${app.base}/api/search?keyword=x&at=${encodeURIComponent(bad)}`)).status, 400, bad);
  }
});

test("ランチで探す：昼の値段と、その日に昼を開けているかを返し、昼を開けていない店は後ろへ（B-055）", async (t) => {
  // 2026-12-12（土）12:00 JST
  const clock = () => Date.parse("2026-12-12T12:00:00+09:00");
  const fakeFetch = async (url) => {
    if (String(url).includes("_area/")) return Response.json({ results: {} });
    return Response.json({ results: { shop: [
      { id: "J000000001", name: "平日だけランチ", lat: "33.59", lng: "130.40", lunch: "あり", open: "月～金: 11:30～15:00 17:00～23:00 土、日: 17:00～23:00", budget: { name: "3001～4000円", average: "3,001～4,000円" } },
      { id: "J000000002", name: "毎日ランチ", lat: "33.59", lng: "130.41", lunch: "あり", open: "月～日: 11:00～22:00", budget: { name: "1501～2000円", average: "ランチ ～999円(税込)/ディナー～3,990円(税込)" } },
      { id: "J000000003", name: "時間不明", lat: "33.59", lng: "130.42", lunch: "あり", open: "" },
    ] } });
  };
  const app = await start({ hotpepperKey: "hkey", fetch: fakeFetch, clock });
  t.after(app.close);
  const body = await (await fetch(`${app.base}/api/search?keyword=x&filters=lunch`)).json();
  assert.deepEqual(body.results.map((r) => r.name), ["毎日ランチ", "時間不明", "平日だけランチ"]);
  assert.deepEqual(body.results.map((r) => r.lunch?.label ?? null), ["ランチ 11:00から（通し営業）", null, "今日はランチ営業なし"]);
  assert.equal(body.results[0].hotpepper.lunchBudget, "〜999円");
  assert.equal(body.results[2].hotpepper.lunchBudget, null);
  // ランチで探していないときは付けない・並べ替えない
  const plain = await (await fetch(`${app.base}/api/search?keyword=x`)).json();
  assert.equal(plain.results[0].name, "平日だけランチ");
  assert.equal("lunch" in plain.results[0], false);
  // 比較表で取り直す（ids）ときも付けるが、並び順は指定どおり
  const ids = await (await fetch(`${app.base}/api/search?ids=J000000001,J000000002`)).json();
  assert.deepEqual(ids.results.map((r) => [r.name, r.lunch?.open]), [["平日だけランチ", false], ["毎日ランチ", true]]);
  // 日時を指定したときは「この日は」
  const future = await (await fetch(`${app.base}/api/search?keyword=x&filters=lunch&at=2026-12-14T12:00`)).json();
  assert.equal(future.results.find((r) => r.name === "平日だけランチ").lunch.label, "ランチ 11:30〜15:00");
});

test("0件のとき：条件を1つずつ外したら何店になるかを返す（B-058）", async (t) => {
  const app = await start({});
  t.after(app.close);
  const q = `keyword=${encodeURIComponent("渋谷")}&filters=private_room,non_smoking&budget_max=5000`;
  const none = await (await fetch(`${app.base}/api/search?${q}`)).json();
  assert.equal(none.results.length, 0);
  const res = await fetch(`${app.base}/api/search/relax?${q}`);
  assert.equal(res.status, 200);
  const { options } = await res.json();
  assert.deepEqual(options.map((o) => [o.key, o.count, o.more]), [
    ["budget_max", 1, false], ["filter:private_room", 2, false], ["filter:non_smoking", 2, false],
  ]);
  // 共有リンク（ids）や不正な条件は受け付けない
  assert.equal((await fetch(`${app.base}/api/search/relax?ids=demo-hp-0`)).status, 400);
  assert.equal((await fetch(`${app.base}/api/search/relax?keyword=a&filters=evil`)).status, 400);
  assert.equal((await fetch(`${app.base}/api/search/relax?${q}`, { method: "POST" })).status, 405); // 読むだけの API
});

test("0件のとき：キーワードの言葉を外したら何店になるかも返す。地名は外さない（B-066）", async (t) => {
  const keywords = [];
  const fakeFetch = async (url) => {
    const u = new URL(url);
    if (u.pathname.includes("small_area")) return Response.json({ results: {} });
    if (u.pathname.includes("middle_area")) {
      const hit = u.searchParams.get("keyword") === "博多";
      return Response.json({ results: { middle_area: hit ? [{ code: "Y540", name: "博多", large_area: { name: "福岡" } }] : [] } });
    }
    const kw = u.searchParams.get("keyword") ?? "";
    keywords.push(kw);
    const shop = kw ? [] : [{ id: "J000000001", name: "博多の店", address: "福岡市博多区", lat: 33.59, lng: 130.42, genre: { name: "居酒屋", code: "G001" }, budget: {}, photo: { pc: {} }, urls: {} }];
    return Response.json({ results: { shop, results_available: shop.length } });
  };
  const app = await start({ hotpepperKey: "hkey", fetch: fakeFetch });
  t.after(app.close);
  const { options } = await (await fetch(`${app.base}/api/search/relax?keyword=${encodeURIComponent("博多 ママ友")}&filters=lunch`)).json();
  // 「ママ友」を外すと地名（博多）だけで探す。「博多」は外す候補にしない
  assert.deepEqual(options.map((o) => [o.key, o.count]), [["word:ママ友", 1], ["filter:lunch", 0]]);
  assert.equal(keywords.includes("ママ友"), true); // 条件（ランチ）を外した検索は言葉を残す
});

test("外す候補の言葉：外して何も残らない言葉は出さない（B-066）", async () => {
  const { relaxVariants } = await import("../server/app.js");
  const base = { keyword: "渋谷 ママ友", lat: null, lng: null, filters: [], party: null, genre: null, budgetMax: null, budgetMin: null, openNow: false };
  assert.deepEqual(relaxVariants(base, ["ママ友"]).map((v) => [v.key, v.query.keyword]), [["word:ママ友", "渋谷"]]);
  assert.deepEqual(relaxVariants({ ...base, keyword: "ママ友" }, ["ママ友"]), []);
  // 現在地で探しているときは、言葉をすべて外してもよい
  assert.deepEqual(relaxVariants({ ...base, keyword: "ママ友", lat: 35, lng: 139 }, ["ママ友"]).map((v) => v.query.keyword), [""]);
});

test("条件を外した件数：外す候補は8個まで・回数制限は1分10回（B-058）", async (t) => {
  const calls = [];
  const fakeFetch = async (url) => {
    if (String(url).includes("_area/")) return Response.json({ results: {} });
    calls.push(new URL(url));
    return Response.json({ results: { shop: [], results_available: 0 } });
  };
  const app = await start({ hotpepperKey: "hkey", fetch: fakeFetch, limitScale: 1 });
  t.after(app.close);
  const all = "private_room,free_drink,non_smoking,card,lunch,midnight,charter,free_food,tatami";
  const { options } = await (await fetch(`${app.base}/api/search/relax?keyword=x&filters=${all}&party=10&genre=G001`)).json();
  assert.equal(options.length, 8);
  assert.deepEqual(options.slice(0, 2).map((o) => o.key), ["party", "genre"]);
  assert.equal(calls.length, 8);
  let last;
  for (let i = 0; i < 10; i++) last = await fetch(`${app.base}/api/search/relax?keyword=y${i}&filters=card`);
  assert.equal(last.status, 429);
});

test("駅から徒歩N分まで・駅から近い順：行き方の文から読んだ分数で絞る。読めない店は外す／最後（B-069）", async (t) => {
  const shop = (id, access) => ({ id, name: id, lat: "33.59", lng: "130.39", access });
  const fakeFetch = async () => Response.json({ results: { shop: [
    shop("J000001", "天神駅 徒歩8分"), shop("J000002", "国際通り沿い"), shop("J000003", "天神南駅より徒歩約5分"),
    shop("J000004", "天神駅から車で3分"), shop("J000005", "天神駅直結"),
  ] } });
  const app = await start({ hotpepperKey: "hkey", fetch: fakeFetch });
  t.after(app.close);
  const get = async (q) => (await fetch(`${app.base}/api/search?lat=33.59&lng=130.39&${q}`)).json();
  assert.deepEqual((await get("walk_max=5&sort=walk")).results.map((r) => r.id), ["J000005", "J000003"]);
  const all = (await get("sort=walk")).results;
  assert.deepEqual(all.map((r) => r.id), ["J000005", "J000003", "J000001", "J000002", "J000004"]);
  assert.equal(all[1].hotpepper.walk.label, "天神南駅 徒歩5分");
  assert.equal(all[3].hotpepper.walk, null);
  for (const bad of ["0", "61", "2.5", "x"]) assert.equal((await fetch(`${app.base}/api/search?keyword=x&walk_max=${bad}`)).status, 400, bad);
  // 少ないときの案内で「駅から徒歩5分までを外す」を出せる
  const relax = await (await fetch(`${app.base}/api/search/relax?lat=33.59&lng=130.39&walk_max=5`)).json();
  assert.deepEqual(relax.options, [{ key: "walk_max", count: 5, more: false }]);
});
