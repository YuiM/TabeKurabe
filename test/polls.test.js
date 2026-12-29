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
  assert.ok(cols.includes("owner") && cols.includes("decided_shop") && cols.includes("deadline") && cols.includes("headcount") && cols.includes("decided_at"));
  db.close();
  fs.rmSync(path.dirname(file), { recursive: true, force: true });
});

test("日程調整：候補の日時を作り、○△×を答え、いちばん都合がよい日が分かる", async (t) => {
  const now = Date.parse("2026-12-02T12:00:00+09:00");
  const app = await start({ clock: () => now });
  t.after(app.close);
  const OWNER = "c".repeat(32);
  const dates = ["2026-12-19T19:00", "2026-12-18T19:00", "2026-12-18T19:00"];
  const { id } = await (await fetch(`${app.base}/api/polls`, json("POST", { title: "忘年会", ids: ["demo-hp-0", "demo-hp-1"], voter: OWNER, dates }))).json();
  const answer = (voter, name, answers) => fetch(`${app.base}/api/polls/${id}/availability`, json("PUT", { voter, name, answers }));
  assert.equal((await answer(VOTER_A, "たろう", { "2026-12-18T19:00": "yes", "2026-12-19T19:00": "maybe" })).status, 200);
  const r = await answer(VOTER_B, "はなこ", { "2026-12-18T19:00": "no", "2026-12-19T19:00": "yes" });
  const poll = await r.json();
  assert.deepEqual(poll.dates, ["2026-12-18T19:00", "2026-12-19T19:00"], "重複を除いて古い順");
  assert.deepEqual(poll.schedule.map((d) => [d.date, d.yes, d.maybe, d.no, d.best]), [
    ["2026-12-18T19:00", ["たろう"], [], ["はなこ"], false],
    ["2026-12-19T19:00", ["はなこ"], ["たろう"], [], true],
  ]);
  assert.deepEqual(poll.myAnswers, { "2026-12-18T19:00": "no", "2026-12-19T19:00": "yes" });
  // 不正な回答
  assert.equal((await answer(VOTER_A, "たろう", { "2026-12-20T19:00": "yes" })).status, 400, "候補の日程への回答がない");
  const extra = await (await answer(VOTER_A, "たろう", { "2026-12-18T19:00": "yes", "2026-12-19T19:00": "maybe", "2026-12-20T19:00": "yes" })).json();
  assert.deepEqual(extra.myAnswers, { "2026-12-18T19:00": "yes", "2026-12-19T19:00": "maybe" }, "候補にない日は無視");
  assert.equal((await answer(VOTER_A, "たろう", { "2026-12-18T19:00": "ok" })).status, 400, "○△×以外");
  assert.equal((await answer(VOTER_A, " ", { "2026-12-18T19:00": "yes" })).status, 400, "名前なし");

  // 店と日程は別々に決められる。日程が決まったら回答は締め切り
  const decide = (body) => fetch(`${app.base}/api/polls/${id}/decision`, json("PUT", { voter: OWNER, ...body }));
  assert.equal((await decide({ date: "2026-12-20T19:00" })).status, 400);
  // 店は正しく日程が不正なとき、店だけ決まってしまわない（ZAP のスキャンで見つかった不具合）
  assert.equal((await decide({ shopId: "demo-hp-1", date: "2026-12-20T19:00" })).status, 400);
  const notYet = await (await fetch(`${app.base}/api/polls/${id}`)).json();
  assert.equal(notYet.decided, null, "エラーのときは何も決まらない");
  assert.equal((await fetch(`${app.base}/api/polls/${id}/decision`, json("PUT", { voter: VOTER_A, date: "2026-12-19T19:00" }))).status, 403);
  let decided = await (await decide({ date: "2026-12-19T19:00" })).json();
  assert.equal(decided.decidedDate, "2026-12-19T19:00");
  assert.equal(decided.decided, null, "店はまだ決まっていない");
  assert.equal((await answer(VOTER_A, "たろう", { "2026-12-18T19:00": "yes" })).status, 409);
  decided = await (await decide({ shopId: "demo-hp-1" })).json();
  assert.equal(decided.decided, "demo-hp-1");
  assert.equal(decided.decidedDate, "2026-12-19T19:00", "店を決めても日程はそのまま");
  assert.equal((await decide({})).status, 400);
});

test("日程調整：不正な日程・日程のない投票", async (t) => {
  const now = Date.parse("2026-12-02T12:00:00+09:00");
  const app = await start({ clock: () => now });
  t.after(app.close);
  const create = (dates) => fetch(`${app.base}/api/polls`, json("POST", { ids: ["demo-hp-0"], dates })).then((r) => r.status);
  assert.equal(await create(["2026-02-30T19:00"]), 400, "存在しない日付");
  assert.equal(await create(["2026-12-18 19:00"]), 400, "形式違い");
  assert.equal(await create(["2028-01-01T19:00"]), 400, "1年より先");
  assert.equal(await create(["2026-11-01T19:00"]), 400, "過去");
  assert.equal(await create(Array.from({ length: 6 }, (_, i) => `2026-12-${10 + i}T19:00`)), 400, "6つ以上");
  assert.equal(await create("2026-12-18T19:00"), 400, "配列でない");
  const { id } = await (await fetch(`${app.base}/api/polls`, json("POST", { ids: ["demo-hp-0"] }))).json();
  const poll = await (await fetch(`${app.base}/api/polls/${id}`)).json();
  assert.deepEqual(poll.dates, []);
  assert.equal((await fetch(`${app.base}/api/polls/${id}/availability`, json("PUT", { voter: VOTER_A, name: "a", answers: {} }))).status, 400);
});

test("投票の名前に SQL の文に見える値を入れても、文字としてそのまま保存される（ZAP 40018 の確認）", async (t) => {
  const app = await start();
  t.after(app.close);
  const { id } = await (await fetch(`${app.base}/api/polls`, json("POST", { ids: ["demo-hp-0", "demo-hp-1"] }))).json();
  const payloads = ["ZAP AND 1=1", "ZAP AND 1=2", "' OR '1'='1", "x'); DROP TABLE votes;--", "1 UNION SELECT"];
  for (const name of payloads) {
    const r = await fetch(`${app.base}/api/polls/${id}/vote`, json("PUT", { voter: VOTER_A, name, shopId: "demo-hp-0" }));
    assert.equal(r.status, 200, name);
    const poll = await r.json();
    assert.deepEqual(poll.voters.map((v) => v.name), [name.slice(0, 20)], "名前は文字としてそのまま（20文字まで）");
    assert.deepEqual(poll.tally, { "demo-hp-0": 1 }, "1人1票のまま（条件で件数が変わらない）");
  }
  // 表が消えていない
  const after = await (await fetch(`${app.base}/api/polls/${id}`)).json();
  assert.equal(after.voters.length, 1);
});

test("候補の追加：作った人だけが、合わせて6店まで足せる。決定後は足せない", async (t) => {
  const app = await start();
  t.after(app.close);
  const { id } = await (await fetch(`${app.base}/api/polls`, json("POST", { title: "t", ids: ["demo-hp-0"], voter: VOTER_A }))).json();
  await fetch(`${app.base}/api/polls/${id}/vote`, json("PUT", { voter: VOTER_B, name: "はなこ", shopId: "demo-hp-0" }));
  // 作った人以外は 403
  assert.equal((await fetch(`${app.base}/api/polls/${id}/shops`, json("PUT", { voter: VOTER_B, ids: ["demo-hp-1"] }))).status, 403);
  const r = await fetch(`${app.base}/api/polls/${id}/shops`, json("PUT", { voter: VOTER_A, ids: ["demo-hp-1", "demo-hp-0", "demo-hp-2"] }));
  assert.equal(r.status, 200);
  const poll = await r.json();
  assert.deepEqual(poll.ids, ["demo-hp-0", "demo-hp-1", "demo-hp-2"]); // 重複は1つに、元の順を保つ
  assert.deepEqual(poll.tally, { "demo-hp-0": 1 }); // 前の票はそのまま
  // 足した店に投票できる
  assert.equal((await fetch(`${app.base}/api/polls/${id}/vote`, json("PUT", { voter: VOTER_B, name: "はなこ", shopId: "demo-hp-2" }))).status, 200);
  // 7店以上・不正な ID・空は 400
  const many = ["J000000001", "J000000002", "J000000003", "J000000004"];
  assert.equal((await fetch(`${app.base}/api/polls/${id}/shops`, json("PUT", { voter: VOTER_A, ids: many }))).status, 400);
  for (const ids of [[], ["../x"], "demo-hp-3", [1]]) {
    assert.equal((await fetch(`${app.base}/api/polls/${id}/shops`, json("PUT", { voter: VOTER_A, ids }))).status, 400, JSON.stringify(ids));
  }
  // 決定後は 409
  await fetch(`${app.base}/api/polls/${id}/decision`, json("PUT", { voter: VOTER_A, shopId: "demo-hp-1" }));
  assert.equal((await fetch(`${app.base}/api/polls/${id}/shops`, json("PUT", { voter: VOTER_A, ids: ["demo-hp-3"] }))).status, 409);
  assert.equal((await fetch(`${app.base}/api/polls/nopenopenopenope/shops`, json("PUT", { voter: VOTER_A, ids: ["demo-hp-3"] }))).status, 404);
});

test("おすすめの店：受け取った人が1人1店だけ足せる。取り下げは本人か幹事、ほかの人の票があれば不可（B-073）", async (t) => {
  const app = await start();
  t.after(app.close);
  const VOTER_C = "c".repeat(32);
  const { id } = await (await fetch(`${app.base}/api/polls`, json("POST", { title: "t", ids: ["demo-hp-0"], voter: VOTER_A }))).json();
  const put = (voter, shopId, name = "はなこ") => fetch(`${app.base}/api/polls/${id}/suggestion`, json("PUT", { voter, name, shopId }));
  const del = (voter, shopId) => fetch(`${app.base}/api/polls/${id}/suggestion`, json("DELETE", { voter, shopId }));
  const vote = (voter, shopId) => fetch(`${app.base}/api/polls/${id}/vote`, json("PUT", { voter, name: "x", shopId }));
  const view = async (voter) => (await fetch(`${app.base}/api/polls/${id}`, { headers: { "X-Voter-Token": voter } })).json();

  // 名前なし・不正な ID・実在しない店は 400、もう候補にある店は 409。どれも候補は変わらない
  assert.equal((await put(VOTER_B, "demo-hp-1", " ")).status, 400);
  for (const bad of ["../x", 1, null, ["demo-hp-1"], "demo-hp-99"]) assert.equal((await put(VOTER_B, bad)).status, 400, JSON.stringify(bad));
  assert.equal((await put(VOTER_B, "demo-hp-0")).status, 409);
  assert.equal((await put("短い", "demo-hp-1")).status, 400);
  assert.deepEqual((await view(VOTER_B)).ids, ["demo-hp-0"]);

  let r = await put(VOTER_B, "demo-hp-1");
  assert.equal(r.status, 200);
  let poll = await r.json();
  assert.deepEqual(poll.ids, ["demo-hp-0", "demo-hp-1"]);
  assert.deepEqual(poll.suggestions, [{ shopId: "demo-hp-1", name: "はなこ", me: true, canRemove: true }]);
  assert.ok(!JSON.stringify(poll).includes(VOTER_B), "トークンは返さない");
  assert.equal((await put(VOTER_B, "demo-hp-2")).status, 409, "2店目は足せない");
  assert.equal((await put(VOTER_C, "demo-hp-1")).status, 409, "同じ店は足せない");
  assert.equal((await put(VOTER_C, "demo-hp-2", "けん")).status, 200, "別の人は足せる");

  // 取り下げ：関係ない人は 403、幹事が作った候補は 404
  assert.equal((await del(VOTER_C, "demo-hp-1")).status, 403);
  assert.equal((await del(VOTER_A, "demo-hp-0")).status, 404);
  // ほかの人の票があれば本人も幹事も外せない
  await vote(VOTER_C, "demo-hp-1");
  assert.equal((await del(VOTER_B, "demo-hp-1")).status, 409);
  assert.equal((await del(VOTER_A, "demo-hp-1")).status, 409);
  assert.equal((await view(VOTER_A)).suggestions[0].canRemove, false);
  // 票が本人のものだけなら外せて、その票も消える。ほかの票とほかのおすすめは残る
  await vote(VOTER_C, "demo-hp-0");
  await vote(VOTER_B, "demo-hp-1");
  assert.equal((await view(VOTER_C)).suggestions[0].canRemove, false, "関係ない人には外すボタンを出さない");
  r = await del(VOTER_B, "demo-hp-1");
  assert.equal(r.status, 200);
  poll = await r.json();
  assert.deepEqual(poll.ids, ["demo-hp-0", "demo-hp-2"]);
  assert.deepEqual(poll.tally, { "demo-hp-0": 1 });
  assert.deepEqual(poll.suggestions.map((s) => s.name), ["けん"]);
  // 取り下げたら、もう1度足せる。幹事はほかの人のおすすめを外せる
  assert.equal((await put(VOTER_B, "demo-hp-3")).status, 200);
  assert.equal((await del(VOTER_A, "demo-hp-2")).status, 200);
  // お店の決定後は足せない・外せない
  await fetch(`${app.base}/api/polls/${id}/decision`, json("PUT", { voter: VOTER_A, shopId: "demo-hp-0" }));
  assert.equal((await put(VOTER_C, "demo-hp-4")).status, 409);
  assert.equal((await del(VOTER_B, "demo-hp-3")).status, 409);
  assert.equal((await fetch(`${app.base}/api/polls/nopenopenopenope/suggestion`, json("PUT", { voter: VOTER_B, name: "x", shopId: "demo-hp-3" }))).status, 404);
});

test("おすすめの店：候補と同じ建物で名前が似た店を足しても、?ids= で両方の店が返る（B-091）", async (t) => {
  const names = { J000000001: "もつ鍋 花", J000000002: "もつ鍋 花 別館" };
  const shopFetch = async (url) => Response.json({ results: { shop: new URL(url).searchParams.get("id").split(",")
    .map((id) => ({ id, name: names[id], lat: "33.5", lng: "130.4" })) } });
  const app = await start({ hotpepperKey: "test-key", fetch: shopFetch });
  t.after(app.close);
  for (const [first, second] of [["J000000001", "J000000002"], ["J000000002", "J000000001"]]) {
    const { id } = await (await fetch(`${app.base}/api/polls`, json("POST", { title: "t", ids: [first], voter: VOTER_A }))).json();
    const r = await fetch(`${app.base}/api/polls/${id}/suggestion`, json("PUT", { voter: VOTER_B, name: "x", shopId: second }));
    const { ids } = await r.json();
    const { results } = await (await fetch(`${app.base}/api/search?ids=${ids.join(",")}`)).json();
    assert.deepEqual(results.map((s) => [s.id, s.name]), [[first, names[first]], [second, names[second]]]);
  }
});

test("おすすめの店：合わせて6店まで・しめきり後は足せない。店を確かめられないときは 503 で足さない（B-073）", async (t) => {
  let now = Date.parse("2026-12-25T12:00:00+09:00");
  let down = false;
  const shopFetch = async (url) => {
    if (down) throw new Error("timeout");
    const ids = (new URL(url).searchParams.get("id") ?? "").split(",").filter(Boolean);
    return Response.json({ results: { shop: ids.map((i) => ({ id: i, name: i, lat: "33.5", lng: "130.4" })) } });
  };
  const app = await start({ hotpepperKey: "test-key", fetch: shopFetch, clock: () => now });
  t.after(app.close);
  const make = async (n, extra) => (await (await fetch(`${app.base}/api/polls`, json("POST", { title: "t", voter: VOTER_A,
    ids: Array.from({ length: n }, (_, i) => `J00000000${i}`), ...extra }))).json()).id;
  const put = (id, voter, shopId) => fetch(`${app.base}/api/polls/${id}/suggestion`, json("PUT", { voter, name: "x", shopId }));
  const full = await make(5);
  assert.equal((await put(full, VOTER_B, "J000000008")).status, 200);
  assert.equal((await put(full, "c".repeat(32), "J000000009")).status, 409);
  const due = await make(1, { deadline: "2026-12-25" });
  down = true;
  assert.equal((await put(due, VOTER_B, "J000000007")).status, 503);
  down = false;
  now += 86400000;
  assert.equal((await put(due, VOTER_B, "J000000007")).status, 409);
  assert.deepEqual((await (await fetch(`${app.base}/api/polls/${due}`)).json()).ids, ["J000000000"]);
});

test("ひとこと：1人1つ、書き直し・空で削除、自分のものが分かる。決定後も書ける", async (t) => {
  const app = await start();
  t.after(app.close);
  const { id } = await (await fetch(`${app.base}/api/polls`, json("POST", { title: "t", ids: ["demo-hp-0"], voter: VOTER_A }))).json();
  const say = (voter, name, text) => fetch(`${app.base}/api/polls/${id}/comment`, json("PUT", { voter, name, text }));
  assert.equal((await say(VOTER_A, "たろう", "辛いのは苦手です")).status, 200);
  await say(VOTER_B, "はなこ", "30分遅れます‮");
  let poll = await (await say(VOTER_A, "たろう", "  個室がいいです  ")).json();
  assert.deepEqual(poll.comments.map((c) => [c.name, c.text]), [["はなこ", "30分遅れます"], ["たろう", "個室がいいです"]]);
  assert.equal(poll.comments.find((c) => c.me).name, "たろう");
  // 長い文は100文字まで。名前がないと 400
  poll = await (await say(VOTER_B, "はなこ", "あ".repeat(300))).json();
  assert.equal(poll.comments.find((c) => c.name === "はなこ").text.length, 100);
  assert.equal((await say(VOTER_B, "", "x")).status, 400);
  assert.equal((await say("bad", "x", "x")).status, 400);
  // 決定後も書ける・空で消える
  await fetch(`${app.base}/api/polls/${id}/decision`, json("PUT", { voter: VOTER_A, shopId: "demo-hp-0" }));
  poll = await (await say(VOTER_A, "たろう", "")).json();
  assert.deepEqual(poll.comments.map((c) => c.name), ["はなこ"]);
  // 見る人のトークンで「自分のもの」が変わる
  const other = await (await fetch(`${app.base}/api/polls/${id}`, { headers: { "X-Voter-Token": VOTER_B } })).json();
  assert.equal(other.comments[0].me, true);
});

test("いちばん票の多い店（leadingShops）：同点は複数、票がなければ空。店と日程を1回で決められる", async (t) => {
  const now = Date.parse("2026-12-02T12:00:00+09:00");
  const app = await start({ clock: () => now });
  t.after(app.close);
  const OWNER = "c".repeat(32), VOTER_C = "d".repeat(32);
  const dates = ["2026-12-18T19:00", "2026-12-19T19:00"];
  const { id } = await (await fetch(`${app.base}/api/polls`, json("POST", { ids: ["demo-hp-0", "demo-hp-1", "demo-hp-2"], voter: OWNER, dates }))).json();
  const view = () => fetch(`${app.base}/api/polls/${id}`, { headers: { "X-Voter-Token": OWNER } }).then((r) => r.json());
  const vote = (voter, shopId) => fetch(`${app.base}/api/polls/${id}/vote`, json("PUT", { voter, name: "x", shopId }));
  assert.deepEqual((await view()).leadingShops, [], "票がないときは空");
  await vote(VOTER_A, "demo-hp-1");
  await vote(VOTER_B, "demo-hp-2");
  assert.deepEqual((await view()).leadingShops, ["demo-hp-1", "demo-hp-2"], "同点は候補の順で複数");
  await vote(VOTER_C, "demo-hp-2");
  assert.deepEqual((await view()).leadingShops, ["demo-hp-2"]);
  // 「この内容で決める」：店と日程を1回で決める
  const decided = await (await fetch(`${app.base}/api/polls/${id}/decision`, json("PUT", { voter: OWNER, shopId: "demo-hp-2", date: dates[1] }))).json();
  assert.equal(decided.decided, "demo-hp-2");
  assert.equal(decided.decidedDate, dates[1]);
});

test("しめきり：作成時に日付を選べ、その日の終わりを過ぎると pastDeadline になる（答えるのはそのまま可）", async (t) => {
  let now = Date.parse("2026-12-09T15:00:00+09:00");
  const app = await start({ clock: () => now });
  t.after(app.close);
  const create = (body) => fetch(`${app.base}/api/polls`, json("POST", { ids: ["demo-hp-0", "demo-hp-1"], voter: VOTER_A, ...body }));
  const dates = ["2026-12-18T19:00", "2026-12-19T19:00"];
  const bad = async (deadline, why) => assert.equal((await create({ dates, deadline })).status, 400, why);
  await bad("2026-12-08", "昨日");
  await bad("2026-12-19", "いちばん早い候補の日より後");
  await bad("2026-02-30", "存在しない日付");
  await bad("2026/12/12", "形式違い");
  await bad(20261212, "文字列でない");
  assert.equal((await create({ deadline: "2027-02-08" })).status, 400, "60日より先");
  assert.equal((await create({ deadline: "2026-12-09" })).status, 201, "今日は可");
  assert.equal((await create({ dates, deadline: "2026-12-18" })).status, 201, "候補の当日は可");

  const { id } = await (await create({ dates, deadline: "2026-12-12" })).json();
  const get = async () => (await fetch(`${app.base}/api/polls/${id}`)).json();
  let poll = await get();
  assert.equal(poll.deadline, "2026-12-12");
  assert.equal(poll.pastDeadline, false);
  now = Date.parse("2026-12-12T23:59:00+09:00");
  assert.equal((await get()).pastDeadline, false, "しめきりの日のうちは過ぎていない");
  now = Date.parse("2026-12-13T00:00:00+09:00");
  assert.equal((await get()).pastDeadline, true);
  const late = await fetch(`${app.base}/api/polls/${id}/availability`, json("PUT", { voter: VOTER_B, name: "おそめ", answers: { "2026-12-18T19:00": "yes" } }));
  assert.equal(late.status, 200, "しめきり後も答えられる（目安）");

  const none = await (await create({ dates })).json();
  poll = await (await fetch(`${app.base}/api/polls/${none.id}`)).json();
  assert.equal(poll.deadline, null);
  assert.equal(poll.pastDeadline, false);
});

test("しめきりの変更：幹事だけが、あとから変える・延ばす・なくせる。過ぎたあとに延ばすと pastDeadline が戻る（B-054）", async (t) => {
  let now = Date.parse("2026-12-09T15:00:00+09:00");
  const app = await start({ clock: () => now });
  t.after(app.close);
  const dates = ["2026-12-18T19:00", "2026-12-19T19:00"];
  const { id } = await (await fetch(`${app.base}/api/polls`, json("POST", { ids: ["demo-hp-0", "demo-hp-1"], voter: VOTER_A, dates, deadline: "2026-12-10" }))).json();
  const put = (body) => fetch(`${app.base}/api/polls/${id}/deadline`, json("PUT", body));
  assert.equal((await put({ voter: VOTER_B, deadline: "2026-12-12" })).status, 403, "幹事以外");
  assert.equal((await put({ voter: VOTER_A })).status, 400, "deadline がない");
  assert.equal((await put({ voter: VOTER_A, deadline: "2026-12-19" })).status, 400, "いちばん早い候補の日より後");
  assert.equal((await put({ voter: VOTER_A, deadline: "2026-12-08" })).status, 400, "昨日");
  assert.equal((await put({ voter: VOTER_A, deadline: "12/12" })).status, 400, "形式違い");

  now = Date.parse("2026-12-11T09:00:00+09:00");
  let r = await fetch(`${app.base}/api/polls/${id}`, { headers: { "X-Voter-Token": VOTER_A } });
  assert.equal((await r.json()).pastDeadline, true);
  r = await put({ voter: VOTER_A, deadline: "2026-12-14" });
  assert.equal(r.status, 200);
  let poll = await r.json();
  assert.equal(poll.deadline, "2026-12-14");
  assert.equal(poll.pastDeadline, false, "延ばしたら、まだ過ぎていない");
  assert.equal(poll.isOwner, true);

  poll = await (await put({ voter: VOTER_A, deadline: null })).json();
  assert.equal(poll.deadline, null, "なくせる");
  assert.equal((await put({ voter: VOTER_A, deadline: "2026-12-13" })).status, 200, "なくしたあとで決め直せる");

  // 店だけ決まっても日程が残っていれば変えられる。両方決まったら変えられない
  await fetch(`${app.base}/api/polls/${id}/decision`, json("PUT", { voter: VOTER_A, shopId: "demo-hp-0" }));
  assert.equal((await put({ voter: VOTER_A, deadline: "2026-12-15" })).status, 200);
  await fetch(`${app.base}/api/polls/${id}/decision`, json("PUT", { voter: VOTER_A, date: dates[0] }));
  assert.equal((await put({ voter: VOTER_A, deadline: "2026-12-16" })).status, 409);
  assert.equal((await fetch(`${app.base}/api/polls/AAAAAAAAAAAAAAAA/deadline`, json("PUT", { voter: VOTER_A, deadline: null }))).status, 404);
});

test("参加する人数：作成時とあとから決められ、お店か日程に答えた人を1人ずつ数える（B-059）", async (t) => {
  const app = await start({ clock: () => Date.parse("2026-12-09T15:00:00+09:00") });
  t.after(app.close);
  const dates = ["2026-12-18T19:00", "2026-12-19T19:00"];
  const create = (body) => fetch(`${app.base}/api/polls`, json("POST", { ids: ["demo-hp-0", "demo-hp-1"], voter: VOTER_A, dates, ...body }));
  for (const bad of [1, 51, 2.5, "8", -3]) assert.equal((await create({ headcount: bad })).status, 400, `人数 ${bad}`);
  const none = await (await create({})).json();
  let poll = await (await fetch(`${app.base}/api/polls/${none.id}`)).json();
  assert.equal(poll.headcount, null);
  assert.equal(poll.respondents, 0);

  const { id } = await (await create({ headcount: 8 })).json();
  const get = async () => (await fetch(`${app.base}/api/polls/${id}`)).json();
  assert.equal((await get()).headcount, 8);
  // B はお店と日程の両方、C は日程だけ、D はひとことだけ（回答に数えない）
  await fetch(`${app.base}/api/polls/${id}/vote`, json("PUT", { voter: VOTER_B, name: "びー", shopId: "demo-hp-0" }));
  await fetch(`${app.base}/api/polls/${id}/availability`, json("PUT", { voter: VOTER_B, name: "びー", answers: { [dates[0]]: "yes" } }));
  const C = "c".repeat(32), D = "d".repeat(32);
  await fetch(`${app.base}/api/polls/${id}/availability`, json("PUT", { voter: C, name: "しー", answers: { [dates[1]]: "maybe" } }));
  await fetch(`${app.base}/api/polls/${id}/comment`, json("PUT", { voter: D, name: "でぃー", text: "遅れます" }));
  assert.equal((await get()).respondents, 2, "同じ人は1人、ひとことだけは数えない");

  const put = (body) => fetch(`${app.base}/api/polls/${id}/headcount`, json("PUT", body));
  assert.equal((await put({ voter: VOTER_B, headcount: 10 })).status, 403, "幹事以外");
  assert.equal((await put({ voter: VOTER_A })).status, 400, "headcount がない");
  assert.equal((await put({ voter: VOTER_A, headcount: 0 })).status, 400);
  poll = await (await put({ voter: VOTER_A, headcount: 12 })).json();
  assert.equal(poll.headcount, 12);
  poll = await (await put({ voter: VOTER_A, headcount: null })).json();
  assert.equal(poll.headcount, null, "なくせる");
  await fetch(`${app.base}/api/polls/${id}/decision`, json("PUT", { voter: VOTER_A, shopId: "demo-hp-0", date: dates[0] }));
  assert.equal((await put({ voter: VOTER_A, headcount: 8 })).status, 409, "決定後は変えられない");
  assert.equal((await fetch(`${app.base}/api/polls/AAAAAAAAAAAAAAAA/headcount`, json("PUT", { voter: VOTER_A, headcount: 8 }))).status, 404);
});

test("参加する人の名前：幹事にだけ、まだ答えていない人を返す（B-074）", async (t) => {
  const app = await start({ clock: () => Date.parse("2026-12-09T15:00:00+09:00") });
  t.after(app.close);
  const dates = ["2026-12-18T19:00", "2026-12-19T19:00"];
  const { id } = await (await fetch(`${app.base}/api/polls`, json("POST", { ids: ["demo-hp-0", "demo-hp-1"], voter: VOTER_A, dates }))).json();
  const put = (body) => fetch(`${app.base}/api/polls/${id}/members`, json("PUT", body));
  const view = async (voter) => (await fetch(`${app.base}/api/polls/${id}`, { headers: { "X-Voter-Token": voter } })).json();
  assert.equal((await view(VOTER_A)).members, null, "名前がなければ null");

  assert.equal((await put({ voter: VOTER_B, members: ["さとう"] })).status, 403, "幹事以外");
  assert.equal((await put({ voter: VOTER_A })).status, 400, "members がない");
  for (const bad of ["さとう", [1], Array.from({ length: 51 }, (_, i) => `p${i}`)]) assert.equal((await put({ voter: VOTER_A, members: bad })).status, 400);
  let poll = await (await put({ voter: VOTER_A, members: ["さとう", " たなか ", "サトウ", "", "すずき\u200b", "あ".repeat(30), "こばやし"] })).json();
  assert.deepEqual(poll.members, ["さとう", "たなか", "すずき", "あ".repeat(20), "こばやし"], "空白・見えない文字・表記ゆれの重複を除き、20文字まで");
  assert.deepEqual(poll.pending, poll.members);

  // B はお店、C は日程だけ、D はひとことだけ（答えに数えない）、E は名前にない人
  const C = "c".repeat(32), D = "d".repeat(32), E = "e".repeat(32);
  await fetch(`${app.base}/api/polls/${id}/vote`, json("PUT", { voter: VOTER_B, name: "さとうさん", shopId: "demo-hp-0" }));
  await fetch(`${app.base}/api/polls/${id}/availability`, json("PUT", { voter: C, name: "たなか", answers: { [dates[1]]: "no" } }));
  await fetch(`${app.base}/api/polls/${id}/comment`, json("PUT", { voter: D, name: "すずき", text: "遅れます" }));
  await fetch(`${app.base}/api/polls/${id}/vote`, json("PUT", { voter: E, name: "やまだ", shopId: "demo-hp-1" }));
  poll = await view(VOTER_A);
  assert.deepEqual(poll.pending, ["すずき", "あ".repeat(20), "こばやし"]);
  assert.deepEqual(poll.unlisted, ["やまだ"]);
  // 幹事でない人には、名前の一覧もまだの人も返さない
  const other = await view(VOTER_B);
  assert.ok(!("members" in other) && !("pending" in other) && !("unlisted" in other));
  assert.ok(!JSON.stringify(await (await fetch(`${app.base}/api/polls/${id}`)).json()).includes("こばやし"));

  poll = await (await put({ voter: VOTER_A, members: [] })).json();
  assert.equal(poll.members, null, "空でなくせる");
  poll = await (await put({ voter: VOTER_A, members: null })).json();
  assert.equal(poll.pending, null);
  await fetch(`${app.base}/api/polls/${id}/decision`, json("PUT", { voter: VOTER_A, shopId: "demo-hp-0", date: dates[0] }));
  assert.equal((await put({ voter: VOTER_A, members: ["さとう"] })).status, 409, "決定後は変えられない");
  assert.equal((await fetch(`${app.base}/api/polls/AAAAAAAAAAAAAAAA/members`, json("PUT", { voter: VOTER_A, members: [] }))).status, 404);
});

test("食べられない物：中身は本人と幹事にだけ返す（B-098）", async (t) => {
  const app = await start({ clock: () => Date.parse("2026-12-28T12:00:00+09:00") });
  t.after(app.close);
  const C = "c".repeat(32);
  const { id } = await (await fetch(`${app.base}/api/polls`, json("POST", { ids: ["demo-hp-0", "demo-hp-1"], voter: VOTER_A }))).json();
  const put = (body, to = id) => fetch(`${app.base}/api/polls/${to}/needs`, json("PUT", body));
  const view = async (voter) => (await fetch(`${app.base}/api/polls/${id}`, { headers: voter ? { "X-Voter-Token": voter } : {} })).json();

  assert.equal((await put({ voter: "short", name: "x", tags: ["egg"] })).status, 400);
  assert.equal((await put({ voter: VOTER_B, name: " ", tags: ["egg"] })).status, 400, "名前がない");
  for (const bad of ["egg", ["natto"], [null], { egg: true }]) assert.equal((await put({ voter: VOTER_B, name: "x", tags: bad })).status, 400);
  assert.equal((await fetch(`${app.base}/api/polls/${id}/needs`)).status, 405);
  assert.equal((await put({ voter: VOTER_B, name: "x", tags: ["egg"] }, "AAAAAAAAAAAAAAAA")).status, 404);

  let r = await (await put({ voter: VOTER_B, name: "はなこ", tags: ["raw", "egg"], other: ` サバ\u0000のアレルギー${"あ".repeat(80)}` })).json();
  assert.deepEqual(r.myNeeds.tags, ["egg", "raw"]);
  assert.equal(r.myNeeds.other.length, 60);
  assert.ok(!("needs" in r), "伝えた本人にも、全員分は返さない");
  await put({ voter: C, name: "じろう", tags: ["alcohol"] });

  const owner = await view(VOTER_A);
  assert.deepEqual(owner.needs.map((n) => [n.name, n.tags]), [["はなこ", ["egg", "raw"]], ["じろう", ["alcohol"]]]);
  assert.equal(owner.myNeeds, null);
  assert.ok(!JSON.stringify(owner).includes(VOTER_B), "トークンは返さない");
  // 幹事でない人・端末の情報がない人には、ほかの人の中身も、伝えた人の名前も返さない
  for (const v of [C, "d".repeat(32), null]) {
    const text = JSON.stringify(await view(v));
    assert.ok(!text.includes("はなこ") && !text.includes("サバ") && !text.includes("egg"));
  }
  // 日程の回答・投票など、ほかの操作の返事にも混ざらない
  const voted = await (await fetch(`${app.base}/api/polls/${id}/vote`, json("PUT", { voter: C, name: "じろう", shopId: "demo-hp-0" }))).text();
  assert.ok(!voted.includes("はなこ") && !voted.includes("サバ"));
  assert.equal(owner.respondents, 0, "伝えただけでは、回答した人に数えない");

  // 直す（1人1つ）・決まったあとも伝えられる・空で消せる（消すときは名前がいらない）
  await fetch(`${app.base}/api/polls/${id}/decision`, json("PUT", { voter: VOTER_A, shopId: "demo-hp-0" }));
  r = await (await put({ voter: VOTER_B, name: "花子", tags: ["shellfish"] })).json();
  assert.deepEqual(r.myNeeds, { tags: ["shellfish"], other: "" });
  assert.equal((await view(VOTER_A)).needs.length, 2);
  r = await (await put({ voter: VOTER_B, tags: [], other: "  " })).json();
  assert.equal(r.myNeeds, null);
  assert.deepEqual((await view(VOTER_A)).needs.map((n) => n.name), ["じろう"]);
});

test("食べられない物：幹事のいない投票では受け付けない・50人まで（B-098）", async (t) => {
  const app = await start({ limitScale: 100 });
  t.after(app.close);
  const make = async (body) => (await (await fetch(`${app.base}/api/polls`, json("POST", { ids: ["demo-hp-0"], ...body }))).json()).id;
  const put = (id, n) => fetch(`${app.base}/api/polls/${id}/needs`, json("PUT", { voter: String(n).padStart(32, "0"), name: `p${n}`, tags: ["egg"] })).then((r) => r.status);
  const orphan = await make({});
  assert.equal(await put(orphan, 1), 409);
  assert.equal((await (await fetch(`${app.base}/api/polls/${orphan}`)).json()).canTellNeeds, false);
  const id = await make({ voter: VOTER_A });
  for (let n = 1; n <= 50; n++) assert.equal(await put(id, n), 200);
  assert.equal(await put(id, 51), 409);
  assert.equal(await put(id, 50), 200, "伝えた人は直せる");
});

test("食べられない物の表がない前からの DB にも、投票を残したまま足せる（B-098）", async () => {
  const { mkdtempSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const dir = mkdtempSync(`${tmpdir()}/tk-`);
  try {
    let db = openDb(`${dir}/t.db`);
    db.exec("DROP TABLE needs; INSERT INTO polls (id, title, shop_ids, created_at) VALUES ('x', '前の投票', '[]', 1)");
    db.close();
    db = openDb(`${dir}/t.db`);
    assert.equal(db.prepare("SELECT title FROM polls WHERE id = 'x'").get().title, "前の投票");
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM needs").get().n, 0);
    db.close();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
