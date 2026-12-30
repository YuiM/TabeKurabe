import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { searchHotpepper, FILTERS, GENRES, SHOP_ID, PAGE_SIZE } from "./sources/hotpepper.js";
import { createAreaResolver, createAreaSuggester } from "./areas.js";
import { lunchStatus, openStatus } from "./hours.js";
import { splitScene, SCENE_PARTY } from "./scenes.js";
import { searchGoogle } from "./sources/google.js";
import { demoHotpepper, demoGoogle } from "./demo.js";
import { mergeResults, sortResults } from "./merge.js";
import { openDb } from "./db.js";
import { createPollStore } from "./polls.js";
import { HttpError, readJson, clientIp, isHttps, isSameOrigin, createRateLimiter, createTtlCache } from "./http-utils.js";

const PUBLIC_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../public");

// 画面の版（public/sw.js の VERSION）。画面が自分の版と比べ、古ければ読み直す（B-049）。
// サーバーを止めずに public/ を入れ替えても合うよう、毎回ファイルから読む（数百バイト）
async function appVersion() {
  const sw = await fs.readFile(path.join(PUBLIC_DIR, "sw.js"), "utf8").catch(() => "");
  return /^const VERSION = "([\w.-]+)";/m.exec(sw)?.[1] ?? null;
}
const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml", ".png": "image/png", ".txt": "text/plain; charset=utf-8",
  ".webmanifest": "application/manifest+json", ".json": "application/json; charset=utf-8",
};

export const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data: https://imgfp.hotp.jp https://tile.openstreetmap.org",
  "connect-src 'self'",
  "font-src 'self'",
  "manifest-src 'self'",
  "worker-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

export const SECURITY_HEADERS = {
  "Content-Security-Policy": CSP,
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  // 地図タイル（OpenStreetMap）の利用規約で Referer が必要なため、外部へはオリジンだけを送る
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": "geolocation=(self), camera=(), microphone=(), payment=(), usb=(), interest-cohort=()",
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Resource-Policy": "same-origin",
};

// 「2026-12-18T19:00」形式で、実在する日時（2000〜2099年）か
export function isJstDateTime(v) {
  if (typeof v !== "string" || !/^20\d{2}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v)) return false;
  const t = Date.parse(`${v}:00+09:00`);
  return !Number.isNaN(t) && new Date(t + 9 * 3600000).toISOString().slice(0, 16) === v;
}

export function parseQuery(searchParams) {
  const num = (k) => { const v = searchParams.get(k); return v === null || v === "" ? null : Number(v); };
  const q = {
    keyword: (searchParams.get("keyword") ?? "").trim().slice(0, 100),
    lat: num("lat"), lng: num("lng"),
    radius: num("radius") ?? 1000,
    sort: searchParams.get("sort") ?? "recommend",
    filters: (searchParams.get("filters") ?? "").split(",").filter(Boolean),
    ids: (searchParams.get("ids") ?? "").split(",").filter(Boolean),
    budgetMax: num("budget_max"),
    budgetMin: num("budget_min"),
    walkMax: num("walk_max"),
    openNow: searchParams.get("open_now") === "1",
    at: searchParams.get("at") || null, // この日時（日本時間）の営業状態で判定する。なければ今
    page: num("page") ?? 1,
    party: num("party"),
    genre: searchParams.get("genre") || null,
  };
  if (q.party !== null && !(Number.isInteger(q.party) && q.party >= 2 && q.party <= 200)) return { error: "party が不正です" };
  if (!(Number.isInteger(q.page) && q.page >= 1 && q.page <= 10)) return { error: "page が不正です" };
  if (q.at !== null && !isJstDateTime(q.at)) return { error: "at は 2026-12-18T19:00 の形で指定してください" };
  if (q.budgetMax !== null && !(q.budgetMax >= 500 && q.budgetMax <= 100000)) return { error: "budget_max が不正です" };
  if (q.budgetMin !== null && !(q.budgetMin >= 500 && q.budgetMin <= 100000)) return { error: "budget_min が不正です" };
  if (q.budgetMin !== null && q.budgetMax !== null && q.budgetMin >= q.budgetMax) return { error: "budget_min は budget_max より小さくしてください" };
  if (q.walkMax !== null && !(Number.isInteger(q.walkMax) && q.walkMax >= 1 && q.walkMax <= 60)) return { error: "walk_max が不正です" };
  if (q.filters.some((f) => !(f in FILTERS))) return { error: "filters が不正です" };
  if (q.genre !== null && !Object.hasOwn(GENRES, q.genre)) return { error: "genre が不正です" };
  if (q.ids.length > 20 || q.ids.some((id) => !SHOP_ID.test(id))) return { error: "ids が不正です" };
  if (q.ids.length) return { query: q };
  if (q.lat !== null && !(Math.abs(q.lat) <= 90)) return { error: "lat が不正です" };
  if (q.lng !== null && !(Math.abs(q.lng) <= 180)) return { error: "lng が不正です" };
  if ((q.lat === null) !== (q.lng === null)) return { error: "lat と lng は両方指定してください" };
  if (!(q.radius > 0 && q.radius <= 50000)) return { error: "radius が不正です" };
  if (!q.keyword && q.lat === null) return { error: "キーワードか現在地を指定してください" };
  return { query: q };
}

// 条件を1つだけ外した検索の一覧（B-058）。key は画面で「何を外すか」を表す。
// API の呼び出しが増えすぎないよう、外す候補は RELAX_MAX 個まで（キーワードの言葉・人数・ジャンル・予算・駅からの分数・営業中を先に、こだわり条件は選んだ順）
// words：外してよいキーワードの言葉（地名を除いたもの。「博多 ママ友」なら ["ママ友"]）。
// 「ママ友」「同窓会」のような言葉は店の紹介文に無いと 0件になるので、外すと何店かも出す（B-066）
export const RELAX_MAX = 8;
export const RELAX_WORDS_MAX = 3;
export function relaxVariants(q, words = []) {
  const out = [];
  const all = q.keyword.split(/\s+/).filter(Boolean);
  for (const w of [...new Set(words)].slice(0, RELAX_WORDS_MAX)) {
    const rest = all.filter((x) => x !== w);
    // 外したら何も残らない（地名も現在地もない）ときは探せないので出さない
    if (rest.length === all.length || (!rest.length && q.lat === null)) continue;
    out.push({ key: `word:${w}`, query: { ...q, keyword: rest.join(" ") } });
  }
  if (q.party !== null) out.push({ key: "party", query: { ...q, party: null } });
  if (q.genre !== null) out.push({ key: "genre", query: { ...q, genre: null } });
  if (q.budgetMax !== null) out.push({ key: "budget_max", query: { ...q, budgetMax: null } });
  if (q.budgetMin !== null) out.push({ key: "budget_min", query: { ...q, budgetMin: null } });
  if (q.walkMax != null) out.push({ key: "walk_max", query: { ...q, walkMax: null } });
  if (q.openNow) out.push({ key: "open_now", query: { ...q, openNow: false } });
  for (const f of q.filters) out.push({ key: `filter:${f}`, query: { ...q, filters: q.filters.filter((x) => x !== f) } });
  return out.slice(0, RELAX_MAX);
}

export function createApp({
  hotpepperKey, googleKey, fetch = globalThis.fetch, logger = console,
  db = openDb(":memory:"), trustProxy = false, limitScale = 1, clock = () => Date.now(),
} = {}) {
  const demo = !hotpepperKey && !googleKey;
  const providers = demo
    ? [{ name: "hotpepper", run: async (q) => demoHotpepper(q) }, { name: "google", run: async (q) => demoGoogle(q) }]
    : [
        hotpepperKey && { name: "hotpepper", run: (q) => searchHotpepper(q, { apiKey: hotpepperKey, fetch }) },
        googleKey && { name: "google", run: (q) => (q.ids.length ? [] : searchGoogle(q, { apiKey: googleKey, fetch })) },
      ].filter(Boolean);
  const polls = createPollStore(db, { clock });
  const resolveArea = hotpepperKey ? createAreaResolver({ apiKey: hotpepperKey, fetch, clock }) : null;
  const suggestArea = hotpepperKey ? createAreaSuggester({ apiKey: hotpepperKey, fetch, clock }) : null;
  const DEMO_AREAS = [{ name: "渋谷", pref: "東京" }, { name: "渋谷センター街", pref: "東京" }, { name: "天神", pref: "福岡" }, { name: "博多", pref: "福岡" }];
  const cache = createTtlCache({ ttlMs: 5 * 60_000, clock });
  const limits = {
    search: createRateLimiter({ limit: 30 * limitScale, windowMs: 60_000, clock }),
    pollCreate: createRateLimiter({ limit: 20 * limitScale, windowMs: 60 * 60_000, clock }),
    vote: createRateLimiter({ limit: 60 * limitScale, windowMs: 10 * 60_000, clock }),
    // 条件を1つずつ外した件数（B-058）は、1回でホットペッパーを条件の数だけ呼ぶので、検索より少なくする
    relax: createRateLimiter({ limit: 10 * limitScale, windowMs: 60_000, clock }),
  };

  // 0件・少ないとき、条件を1つずつ外したら何店になるか（B-058）。各検索は search() のキャッシュを使う
  async function relax(input) {
    const q = { ...input, page: 1 };
    // 地名はエリアの条件になるので外さない。地名が分からないとき（デモ・現在地）は、2語以上あればどれも外してよい
    let words = [];
    if (q.keyword && !q.ids.length) {
      const all = q.keyword.split(/\s+/).filter(Boolean);
      if (resolveArea && q.lat === null) {
        const r = await resolveArea(q.keyword).catch(() => null);
        if (r?.area) words = r.keyword.split(/\s+/).filter(Boolean);
      } else if (all.length > 1 || q.lat !== null) {
        words = all;
      }
    }
    const variants = relaxVariants(q, words);
    const counts = await Promise.all(variants.map(async ({ key, query }) => {
      try {
        const r = await searchWithScene(query);
        // 取れなかった情報源があるときは件数が当てにならないので出さない
        if (!r.status.every((s) => s.ok)) return null;
        return { key, count: r.results.length, more: r.hasMore };
      } catch {
        return null;
      }
    }));
    return { options: counts.filter(Boolean) };
  }

  async function search(input) {
    const cacheKey = JSON.stringify(input);
    const cached = cache.get(cacheKey);
    if (cached) return withStatus(cached);
    // キーワードの中の地名をエリアの条件にする（現在地・共有リンクのときは不要）
    let q = { ...input, area: null };
    let areaFailed = false;
    if (resolveArea && q.keyword && q.lat === null && !q.ids.length) {
      const { area, keyword, failed } = await resolveArea(q.keyword);
      if (area) q = { ...q, area, keyword };
      areaFailed = failed;
    }
    const runs = providers.map((p) => (p.name === "google" && q.page > 1 ? Promise.resolve([]) : p.run(p.name === "google" ? input : q)));
    const settled = await Promise.allSettled(runs);
    const values = settled.map((s) => (s.status !== "fulfilled" ? null : Array.isArray(s.value) ? { items: s.value, total: s.value.length } : s.value));
    const status = providers.map((p, i) => values[i]
      ? { source: p.name, ok: true, count: values[i].items.length }
      : { source: p.name, ok: false, error: settled[i].reason?.message ?? String(settled[i].reason) });
    for (const s of status) if (!s.ok) logger.error?.(`[${s.source}] ${s.error}`);
    const lists = values.filter(Boolean).map((v) => v.items);
    const origin = q.lat !== null ? { lat: q.lat, lng: q.lng } : null;
    let results = mergeResults(lists, origin);
    // 条件で絞り込んだときは、条件を確かめられないホットペッパー以外だけの店を外す
    if (q.filters.length || q.openNow || q.genre) results = results.filter((r) => r.hotpepper);
    // 予算の上限：予算区分の上限がその金額以下の店だけ残す（予算が不明な店は外す）
    if (q.budgetMax) results = results.filter((r) => r.hotpepper?.budgetMax != null && r.hotpepper.budgetMax <= q.budgetMax);
    // 予算の下限：予算区分の下限がその金額を超える店だけ残す（「8,000円〜」なら 8,001円〜の区分。予算が不明な店は外す。B-006）
    if (q.budgetMin) results = results.filter((r) => r.hotpepper?.budgetMin != null && r.hotpepper.budgetMin > q.budgetMin);
    // 駅から徒歩N分まで：店が書いた行き方の文から読んだ分数で絞る（読めない店は外す。B-069）
    if (q.walkMax) results = results.filter((r) => r.hotpepper?.walk && r.hotpepper.walk.minutes <= q.walkMax);
    // 共有リンク（ids 指定）のときは、指定された順に並べる
    results = q.ids.length
      ? q.ids.map((id) => results.find((r) => r.id === id)).filter(Boolean)
      : sortResults(results, q.sort);
    const hpIndex = providers.findIndex((p) => p.name === "hotpepper");
    const hpTotal = values[hpIndex]?.total ?? 0;
    const out = {
      demo, status, results,
      area: q.area ? { name: q.area.name, pref: q.area.pref } : null,
      page: q.page,
      hasMore: !q.ids.length && hpTotal > q.page * PAGE_SIZE && q.page < 10,
    };
    // 失敗を含む結果は覚えない（地名の判定に失敗したときも。次の検索でエリアを判定し直す）
    if (status.every((s) => s.ok) && !areaFailed) cache.set(cacheKey, out);
    return withStatus(out);

    // 営業中かどうかは時刻で変わるので、キャッシュした結果にも毎回付け直す
    function withStatus(o) {
      const when = input.at ? Date.parse(`${input.at}:00+09:00`) : clock();
      const future = Boolean(input.at);
      const lunch = input.filters.includes("lunch");
      let list = o.results.map((r) => (r.hotpepper ? {
        ...r,
        hours: openStatus(r.hotpepper.open, r.hotpepper.close, when, { future }),
        // ランチで探しているとき・比較表で店を取り直すとき（ids）は、その日に昼を開けているか（B-055）
        ...((lunch || input.ids.length > 0) && { lunch: lunchStatus(r.hotpepper.open, r.hotpepper.close, when, { future }) }),
      } : r));
      if (input.openNow) list = list.filter((r) => r.hours?.state === "open");
      // 「ランチあり」でも、その日は昼を開けていない店（土日は夕方からなど）は後ろへ。共有リンク（ids）の順は変えない
      if (lunch && !input.ids.length) list = [...list.filter((r) => r.lunch?.open !== false), ...list.filter((r) => r.lunch?.open === false)];
      return { ...o, results: list, at: input.at };
    }
  }

  // 場面の言葉（「新年会」など）で探したとき：言葉のある店を先に、そのあとに同じ地名・条件で宴会のできる店を続ける（B-100）。
  // scene：{ words, named＝言葉のある店の数（取れなかったときは null）, party＝続けた店の収容人数 }。広げなかったときは null
  async function searchWithScene(input) {
    const scene = input.ids.length ? null : splitScene(input.keyword);
    if (!scene || !(await canWiden(input, scene))) return { ...(await search(input)), scene: null };
    const party = input.party ?? SCENE_PARTY;
    const [named, wide] = await Promise.all([
      search({ ...input, page: 1 }),
      search({ ...input, keyword: scene.rest, party }),
    ]);
    // 言葉のある店だけで1ページに収まらないほどあれば、広げなくてよい
    if (named.hasMore) return { ...(input.page === 1 ? named : await search(input)), scene: null };
    const seen = new Set(named.results.map((r) => r.key));
    const others = wide.results.filter((r) => !seen.has(r.key));
    return {
      ...wide,
      // どちらかで取れなかった情報源は、取れなかったと伝える
      status: wide.status.map((s, i) => (s.ok ? named.status[i] : s)),
      results: input.page === 1 ? [...named.results, ...others] : others,
      scene: { words: scene.words, named: named.status.every((s) => s.ok) ? named.results.length : null, party },
    };
  }

  // 地名か現在地が決まっているときだけ広げる（言葉を外すと全国の店になってしまうため）
  async function canWiden(input, scene) {
    if (input.lat !== null) return true;
    if (!scene.rest) return false;
    if (!resolveArea) return true; // デモ
    return Boolean((await resolveArea(input.keyword)).area);
  }

  // 受け取った人が足す店は、実在するか確かめる（形だけ正しい ID を入れると、画面に出ない候補が6店の枠を埋めてしまうため。B-073）
  async function requireShop(id) {
    if (typeof id !== "string" || !SHOP_ID.test(id)) throw new HttpError(400, "shopId が不正です");
    const { results, status } = await search(parseQuery(new URLSearchParams({ ids: id })).query);
    if (results.some((r) => r.id === id)) return;
    if (status.every((s) => s.ok)) throw new HttpError(400, "お店が見つかりませんでした");
    throw new HttpError(503, "いまお店を確かめられません。少し待ってからもう一度お試しください");
  }

  function limit(limiter, req) {
    const wait = limiter.hit(clientIp(req, trustProxy));
    if (wait) throw new HttpError(429, "リクエストが多すぎます。しばらく待ってからもう一度お試しください", { "Retry-After": String(wait) });
  }

  async function api(req, url) {
    const { method } = req;
    const p = url.pathname;
    const allow = (...methods) => {
      if (!methods.includes(method)) throw new HttpError(405, "Method Not Allowed", { Allow: methods.join(", ") });
    };
    if (method !== "GET" && method !== "HEAD" && !isSameOrigin(req)) throw new HttpError(403, "別のサイトからの送信は受け付けません");

    if (p === "/api/health" || p === "/healthz") {
      allow("GET", "HEAD");
      return { ok: true, demo, app: await appVersion(), sources: providers.map((pr) => pr.name), filters: FILTERS, genres: GENRES };
    }
    if (p === "/api/search") {
      allow("GET", "HEAD");
      const { query, error } = parseQuery(url.searchParams);
      if (error) throw new HttpError(400, error);
      limit(limits.search, req);
      return searchWithScene(query);
    }
    if (p === "/api/search/relax") {
      allow("GET", "HEAD");
      const { query, error } = parseQuery(url.searchParams);
      if (error) throw new HttpError(400, error);
      if (query.ids.length) throw new HttpError(400, "ids は指定できません");
      limit(limits.search, req);
      limit(limits.relax, req);
      return relax(query);
    }
    if (p === "/api/areas") {
      allow("GET", "HEAD");
      const q = (url.searchParams.get("q") ?? "").trim();
      if (!q) throw new HttpError(400, "q を指定してください");
      // 地名より長い入力は候補なし（入力途中の候補なので、エラーにはしない）
      if (q.length > 20) return { areas: [] };
      limit(limits.search, req);
      const list = suggestArea ? await suggestArea(q) : DEMO_AREAS.filter((a) => a.name.includes(q));
      return { areas: list };
    }
    if (p === "/api/polls") {
      allow("POST");
      limit(limits.pollCreate, req);
      return [201, polls.create(await readJson(req))];
    }
    const av = p.match(/^\/api\/polls\/([^/]+)\/availability$/);
    if (av) {
      allow("PUT");
      limit(limits.vote, req);
      const input = await readJson(req);
      polls.answer(av[1], input);
      return polls.get(av[1], input.voter);
    }
    const sh = p.match(/^\/api\/polls\/([^/]+)\/shops$/);
    if (sh) {
      allow("PUT");
      limit(limits.vote, req);
      const input = await readJson(req);
      polls.addShops(sh[1], input);
      return polls.get(sh[1], input.voter);
    }
    const sg = p.match(/^\/api\/polls\/([^/]+)\/suggestion$/);
    if (sg) {
      allow("PUT", "DELETE");
      limit(limits.vote, req);
      const input = await readJson(req);
      if (method === "PUT") {
        if (!polls.get(sg[1])) throw new HttpError(404, "投票が見つかりません（期限切れの可能性があります）");
        await requireShop(input?.shopId);
        polls.suggest(sg[1], input);
      } else {
        polls.unsuggest(sg[1], input);
      }
      return polls.get(sg[1], input.voter);
    }
    const cm = p.match(/^\/api\/polls\/([^/]+)\/comment$/);
    if (cm) {
      allow("PUT");
      limit(limits.vote, req);
      const input = await readJson(req);
      polls.comment(cm[1], input);
      return polls.get(cm[1], input.voter);
    }
    const nd = p.match(/^\/api\/polls\/([^/]+)\/needs$/);
    if (nd) {
      allow("PUT");
      limit(limits.vote, req);
      const input = await readJson(req);
      polls.setNeeds(nd[1], input);
      return polls.get(nd[1], input.voter);
    }
    const dl = p.match(/^\/api\/polls\/([^/]+)\/deadline$/);
    if (dl) {
      allow("PUT");
      limit(limits.vote, req);
      const input = await readJson(req);
      polls.setDeadline(dl[1], input);
      return polls.get(dl[1], input.voter);
    }
    const hc = p.match(/^\/api\/polls\/([^/]+)\/headcount$/);
    if (hc) {
      allow("PUT");
      limit(limits.vote, req);
      const input = await readJson(req);
      polls.setHeadcount(hc[1], input);
      return polls.get(hc[1], input.voter);
    }
    const mb = p.match(/^\/api\/polls\/([^/]+)\/members$/);
    if (mb) {
      allow("PUT");
      limit(limits.vote, req);
      const input = await readJson(req);
      polls.setMembers(mb[1], input);
      return polls.get(mb[1], input.voter);
    }
    const d = p.match(/^\/api\/polls\/([^/]+)\/decision$/);
    if (d) {
      allow("PUT");
      limit(limits.vote, req);
      const input = await readJson(req);
      polls.decide(d[1], input);
      return polls.get(d[1], input.voter);
    }
    const m = p.match(/^\/api\/polls\/([^/]+)(\/vote)?$/);
    if (m && !m[2]) {
      allow("GET", "HEAD");
      const poll = polls.get(m[1], req.headers["x-voter-token"]);
      if (!poll) throw new HttpError(404, "投票が見つかりません（期限切れの可能性があります）");
      return poll;
    }
    if (m && m[2]) {
      allow("PUT", "DELETE");
      limit(limits.vote, req);
      const input = await readJson(req);
      if (method === "PUT") polls.vote(m[1], input);
      else polls.unvote(m[1], input);
      return polls.get(m[1], input.voter);
    }
    throw new HttpError(404, "Not Found");
  }

  async function serveStatic(req, url) {
    if (req.method !== "GET" && req.method !== "HEAD") throw new HttpError(405, "Method Not Allowed", { Allow: "GET, HEAD" });
    let rel;
    try { rel = decodeURIComponent(url.pathname); } catch { throw new HttpError(400, "Bad Request"); }
    if (rel.includes("\0")) throw new HttpError(400, "Bad Request");
    const file = path.resolve(PUBLIC_DIR, "." + (rel === "/" ? "/index.html" : rel));
    if (!file.startsWith(PUBLIC_DIR + path.sep)) throw new HttpError(404, "Not Found");
    const data = await fs.readFile(file).catch(() => null);
    if (!data) throw new HttpError(404, "Not Found");
    return { data, type: TYPES[path.extname(file)] ?? "application/octet-stream" };
  }

  const server = http.createServer(async (req, res) => {
    const started = clock();
    const headers = { ...SECURITY_HEADERS };
    if (isHttps(req, trustProxy)) headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains";
    const send = (code, body, type, extra = {}) => {
      res.writeHead(code, { "Content-Type": type, ...headers, ...extra });
      res.end(req.method === "HEAD" ? undefined : body);
      logger.info?.(`${req.method} ${url?.pathname ?? "-"} status=${code} ${clock() - started}ms`);
    };
    let url;
    try {
      if ((req.url ?? "").length > 2048) throw new HttpError(414, "URI Too Long");
      url = new URL(req.url, "http://localhost");
      if (url.pathname.startsWith("/api/") || url.pathname === "/healthz") {
        const out = await api(req, url);
        const [code, body] = Array.isArray(out) ? out : [200, out];
        return send(code, JSON.stringify(body), "application/json; charset=utf-8", { "Cache-Control": "no-store" });
      }
      const { data, type } = await serveStatic(req, url);
      // Service Worker は更新をすぐ反映させるため、毎回確認させる
      return send(200, data, type, { "Cache-Control": "no-cache", ...(url.pathname === "/sw.js" ? { "Service-Worker-Allowed": "/" } : {}) });
    } catch (e) {
      const status = e instanceof HttpError ? e.status : 500;
      if (status === 500) logger.error?.(e);
      const message = status === 500 ? "サーバーエラーが発生しました" : e.message;
      return send(status, JSON.stringify({ error: message }), "application/json; charset=utf-8", { "Cache-Control": "no-store", ...(e.headers ?? {}) });
    }
  });
  server.requestTimeout = 15_000;
  server.headersTimeout = 10_000;
  return server;
}
