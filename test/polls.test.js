import { test } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../server/app.js";
import { openDb } from "../server/db.js";
import { cleanText } from "../server/polls.js";

async function start(options = {}) {
  const server = createApp({ logger: {}, ...options });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  return { base, close: () => new Promise((r) => { server.closeAllConnections(); server.close(r); }) };
}
const json = (method, body, headers = {}) => ({ method, headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });
const VOTER_A = "a".repeat(32), VOTER_B = "b".repeat(32);

test("投票：作成 → 投票 → 変更 → 取り消し", async (t) => {
  const app = await start();
  t.after(app.close);
  const created = await fetch(`${app.base}/api/polls`, json("POST", { title: "金曜の飲み会", ids: ["demo-hp-0", "demo-hp-1"] }));
  assert.equal(created.status, 201);
  const { id } = await created.json();
  assert.match(id, /^[A-Za-z0-9_-]{16}$/);

  let r = await fetch(`${app.base}/api/polls/${id}/vote`, json("PUT", { voter: VOTER_A, name: "たろう", shopId: "demo-hp-0" }));
  assert.equal(r.status, 200);
  await fetch(`${app.base}/api/polls/${id}/vote`, json("PUT", { voter: VOTER_B, name: "はなこ", shopId: "demo-hp-0" }));
  r = await fetch(`${app.base}/api/polls/${id}/vote`, json("PUT", { voter: VOTER_A, name: "たろう", shopId: "demo-hp-1" }));
  const poll = await r.json();
  assert.equal(poll.title, "金曜の飲み会");
  assert.deepEqual(poll.tally, { "demo-hp-0": 1, "demo-hp-1": 1 });
  assert.equal(poll.myVote, "demo-hp-1");
  assert.deepEqual(poll.voters.map((v) => [v.name, v.me]), [["はなこ", false], ["たろう", true]]);
  assert.ok(!JSON.stringify(poll).includes(VOTER_B), "他の人のトークンは返さない");

  r = await fetch(`${app.base}/api/polls/${id}/vote`, json("DELETE", { voter: VOTER_A }));
  assert.deepEqual((await r.json()).tally, { "demo-hp-0": 1 });

  const viewB = await (await fetch(`${app.base}/api/polls/${id}`, { headers: { "X-Voter-Token": VOTER_B } })).json();
  assert.equal(viewB.myVote, "demo-hp-0");
});

test("投票：入力チェック", async (t) => {
  const app = await start();
  t.after(app.close);
  const bad = (body) => fetch(`${app.base}/api/polls`, json("POST", body)).then((r) => r.status);
  assert.equal(await bad({ ids: [] }), 400);
  assert.equal(await bad({ ids: Array.from({ length: 7 }, (_, i) => `J${i}`) }), 400);
  assert.equal(await bad({ ids: ["<script>"] }), 400);
  const { id } = await (await fetch(`${app.base}/api/polls`, json("POST", { ids: ["demo-hp-0"] }))).json();
  const vote = (body) => fetch(`${app.base}/api/polls/${id}/vote`, json("PUT", body)).then((r) => r.status);
  assert.equal(await vote({ voter: "short", name: "x", shopId: "demo-hp-0" }), 400);
  assert.equal(await vote({ voter: VOTER_A, name: "   ", shopId: "demo-hp-0" }), 400);
  assert.equal(await vote({ voter: VOTER_A, name: "x", shopId: "demo-hp-9" }), 400, "投票にない店");
  assert.equal((await fetch(`${app.base}/api/polls/AAAAAAAAAAAAAAAA`)).status, 404);
  assert.equal((await fetch(`${app.base}/api/polls/../../etc`)).status, 404);
});

test("投票：名前の制御文字・双方向文字を取り除き、長さを制限する", () => {
  assert.equal(cleanText("  た\u0000ろ‮う  ", 20), "たろう");
  assert.equal(cleanText("あ".repeat(30), 20).length, 20);
  assert.equal(cleanText(123, 20), "");
});

test("投票：30日を過ぎた投票は見えなくなる", async (t) => {
  let now = Date.parse("2026-12-01T00:00:00Z");
  const db = openDb(":memory:");
  const app = await start({ db, clock: () => now });
  t.after(app.close);
  const { id } = await (await fetch(`${app.base}/api/polls`, json("POST", { ids: ["demo-hp-0"] }))).json();
  assert.equal((await fetch(`${app.base}/api/polls/${id}`)).status, 200);
  now += 31 * 24 * 60 * 60 * 1000;
  assert.equal((await fetch(`${app.base}/api/polls/${id}`)).status, 404);
});

test("セキュリティ：別サイトからの書き込みは 403", async (t) => {
  const app = await start();
  t.after(app.close);
  const r1 = await fetch(`${app.base}/api/polls`, json("POST", { ids: ["demo-hp-0"] }, { Origin: "https://evil.example" }));
  assert.equal(r1.status, 403);
  const r2 = await fetch(`${app.base}/api/polls`, json("POST", { ids: ["demo-hp-0"] }, { "Sec-Fetch-Site": "cross-site" }));
  assert.equal(r2.status, 403);
});

test("セキュリティ：Content-Type・大きさ・メソッドの制限", async (t) => {
  const app = await start();
  t.after(app.close);
  const form = await fetch(`${app.base}/api/polls`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: "ids=1" });
  assert.equal(form.status, 415);
  const big = await fetch(`${app.base}/api/polls`, json("POST", { ids: ["demo-hp-0"], pad: "x".repeat(10_000) }));
  assert.equal(big.status, 413);
  const broken = await fetch(`${app.base}/api/polls`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{" });
  assert.equal(broken.status, 400);
  const wrong = await fetch(`${app.base}/api/search?keyword=a`, { method: "DELETE" });
  assert.equal(wrong.status, 405);
  assert.equal(wrong.headers.get("allow"), "GET, HEAD");
  assert.equal((await fetch(`${app.base}/${"a".repeat(3000)}`)).status, 414);
  assert.equal((await fetch(`${app.base}/%E0%A4%A`)).status, 400);
});

test("セキュリティ：回数制限を超えると 429 と Retry-After", async (t) => {
  const app = await start({ limitScale: 0.1 }); // 検索は1分に3回まで
  t.after(app.close);
  const codes = [];
  for (let i = 0; i < 4; i++) codes.push((await fetch(`${app.base}/api/search?keyword=${i}`)).status);
  assert.deepEqual(codes, [200, 200, 200, 429]);
  const r = await fetch(`${app.base}/api/search?keyword=x`);
  assert.ok(Number(r.headers.get("retry-after")) > 0);
});

test("セキュリティ：ヘッダー（CSP・クリックジャッキング・HSTS）", async (t) => {
  const app = await start({ trustProxy: true });
  t.after(app.close);
  const r = await fetch(`${app.base}/`);
  const csp = r.headers.get("content-security-policy");
  assert.match(csp, /script-src 'self'(;|$)/);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.doesNotMatch(csp, /unsafe-inline|unsafe-eval/);
  assert.equal(r.headers.get("x-frame-options"), "DENY");
  assert.equal(r.headers.get("x-content-type-options"), "nosniff");
  assert.equal(r.headers.get("strict-transport-security"), null, "HTTP では HSTS を送らない");
  const https = await fetch(`${app.base}/`, { headers: { "X-Forwarded-Proto": "https" } });
  assert.match(https.headers.get("strict-transport-security"), /max-age=31536000/);
  const apiRes = await fetch(`${app.base}/api/health`);
  assert.equal(apiRes.headers.get("cache-control"), "no-store");
});

test("同じ検索は5分間キャッシュし、外部 API を呼び直さない", async (t) => {
  let calls = 0;
  const fakeFetch = async () => { calls++; return Response.json({ results: { shop: [] } }); };
  const app = await start({ hotpepperKey: "k", fetch: fakeFetch });
  t.after(app.close);
  await fetch(`${app.base}/api/search?keyword=x`);
  await fetch(`${app.base}/api/search?keyword=x`);
  await fetch(`${app.base}/api/search?keyword=y`);
  assert.equal(calls, 2);
});

test("決定：作った人だけが店を決められ、決定後は投票できない", async (t) => {
  const app = await start();
  t.after(app.close);
  const OWNER = "c".repeat(32);
  const { id } = await (await fetch(`${app.base}/api/polls`, json("POST", { title: "忘年会", ids: ["demo-hp-0", "demo-hp-1"], voter: OWNER }))).json();
  const view = await (await fetch(`${app.base}/api/polls/${id}`, { headers: { "X-Voter-Token": OWNER } })).json();
  assert.equal(view.isOwner, true);
  assert.equal(view.decided, null);
  const other = await (await fetch(`${app.base}/api/polls/${id}`, { headers: { "X-Voter-Token": VOTER_A } })).json();
  assert.equal(other.isOwner, false);

  // 作った人以外は決められない
  assert.equal((await fetch(`${app.base}/api/polls/${id}/decision`, json("PUT", { voter: VOTER_A, shopId: "demo-hp-0" }))).status, 403);
  assert.equal((await fetch(`${app.base}/api/polls/${id}/decision`, json("PUT", { voter: OWNER, shopId: "demo-hp-9" }))).status, 400);
  const decided = await (await fetch(`${app.base}/api/polls/${id}/decision`, json("PUT", { voter: OWNER, shopId: "demo-hp-1" }))).json();
  assert.equal(decided.decided, "demo-hp-1");

  // 決定後は投票・取り消しできない
  assert.equal((await fetch(`${app.base}/api/polls/${id}/vote`, json("PUT", { voter: VOTER_A, name: "a", shopId: "demo-hp-0" }))).status, 409);
  assert.equal((await fetch(`${app.base}/api/polls/${id}/vote`, json("DELETE", { voter: VOTER_A }))).status, 409);
  // 決定を取り消すと、また投票できる
  await fetch(`${app.base}/api/polls/${id}/decision`, json("PUT", { voter: OWNER, shopId: null }));
  assert.equal((await fetch(`${app.base}/api/polls/${id}/vote`, json("PUT", { voter: VOTER_A, name: "a", shopId: "demo-hp-0" }))).status, 200);
});

test("決定：作成者のトークンなしで作った投票は誰も決定できない（古い投票）", async (t) => {
  const app = await start();
  t.after(app.close);
  const { id } = await (await fetch(`${app.base}/api/polls`, json("POST", { ids: ["demo-hp-0"] }))).json();
  assert.equal((await fetch(`${app.base}/api/polls/${id}/decision`, json("PUT", { voter: VOTER_A, shopId: "demo-hp-0" }))).status, 403);
});

test("DB：列を追加する前に作られた DB もそのまま使える", async () => {
  const { DatabaseSync } = await import("node:sqlite");
  const fs = await import("node:fs");
  const os = await import("node:os");
  const path = await import("node:path");
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "tk-")), "old.db");
  const old = new DatabaseSync(file);
  old.exec("CREATE TABLE polls (id TEXT PRIMARY KEY, title TEXT NOT NULL, shop_ids TEXT NOT NULL, created_at INTEGER NOT NULL)");
  old.prepare("INSERT INTO polls VALUES (?, ?, ?, ?)").run("AAAAAAAAAAAAAAAA", "旧", '["demo-hp-0"]', Date.now());
  old.close();
  const db = openDb(file);
  const cols = db.prepare("PRAGMA table_info(polls)").all().map((c) => c.name);
  assert.ok(cols.includes("owner") && cols.includes("decided_shop"));
  db.close();
  fs.rmSync(path.dirname(file), { recursive: true, force: true });
});
