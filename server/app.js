import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { searchHotpepper, FILTERS } from "./sources/hotpepper.js";
import { searchGoogle } from "./sources/google.js";
import { demoHotpepper, demoGoogle } from "./demo.js";
import { mergeResults, sortResults } from "./merge.js";

const PUBLIC_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../public");
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".txt": "text/plain; charset=utf-8", ".webmanifest": "application/manifest+json" };
const SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  // 地図タイル（OpenStreetMap）の利用規約で Referer が必要なため、送るのはオリジンだけにする
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Content-Security-Policy": "default-src 'self'; img-src 'self' https://imgfp.hotp.jp https://tile.openstreetmap.org data:; style-src 'self'; script-src 'self'",
};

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
  };
  if (q.budgetMax !== null && !(q.budgetMax >= 500 && q.budgetMax <= 100000)) return { error: "budget_max が不正です" };
  if (q.filters.some((f) => !(f in FILTERS))) return { error: "filters が不正です" };
  if (q.ids.length > 20 || q.ids.some((id) => !/^[A-Za-z0-9_-]{1,32}$/.test(id))) return { error: "ids が不正です" };
  if (q.ids.length) return { query: q };
  if (q.lat !== null && !(Math.abs(q.lat) <= 90)) return { error: "lat が不正です" };
  if (q.lng !== null && !(Math.abs(q.lng) <= 180)) return { error: "lng が不正です" };
  if ((q.lat === null) !== (q.lng === null)) return { error: "lat と lng は両方指定してください" };
  if (!(q.radius > 0 && q.radius <= 50000)) return { error: "radius が不正です" };
  if (!q.keyword && q.lat === null) return { error: "キーワードか現在地を指定してください" };
  return { query: q };
}

export function createApp({ hotpepperKey, googleKey, fetch = globalThis.fetch, logger = console } = {}) {
  const demo = !hotpepperKey && !googleKey;
  const providers = demo
    ? [{ name: "hotpepper", run: async (q) => demoHotpepper(q) }, { name: "google", run: async (q) => demoGoogle(q) }]
    : [
        hotpepperKey && { name: "hotpepper", run: (q) => searchHotpepper(q, { apiKey: hotpepperKey, fetch }) },
        googleKey && { name: "google", run: (q) => (q.ids.length ? [] : searchGoogle(q, { apiKey: googleKey, fetch })) },
      ].filter(Boolean);

  async function search(q) {
    const settled = await Promise.allSettled(providers.map((p) => p.run(q)));
    const status = providers.map((p, i) => settled[i].status === "fulfilled"
      ? { source: p.name, ok: true, count: settled[i].value.length }
      : { source: p.name, ok: false, error: settled[i].reason?.message ?? String(settled[i].reason) });
    for (const s of status) if (!s.ok) logger.error?.(`[${s.source}] ${s.error}`);
    const lists = settled.filter((s) => s.status === "fulfilled").map((s) => s.value);
    const origin = q.lat !== null ? { lat: q.lat, lng: q.lng } : null;
    let results = mergeResults(lists, origin);
    // 条件で絞り込んだときは、条件を確かめられないホットペッパー以外だけの店を外す
    if (q.filters.length) results = results.filter((r) => r.hotpepper);
    // 予算の上限：予算区分の上限がその金額以下の店だけ残す（予算が不明な店は外す）
    if (q.budgetMax) results = results.filter((r) => r.hotpepper?.budgetMax != null && r.hotpepper.budgetMax <= q.budgetMax);
    // 共有リンク（ids 指定）のときは、指定された順に並べる
    results = q.ids.length
      ? q.ids.map((id) => results.find((r) => r.id === id)).filter(Boolean)
      : sortResults(results, q.sort);
    return { demo, status, results };
  }

  return http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://localhost");
    const send = (code, body, type = "application/json; charset=utf-8") => {
      res.writeHead(code, { "Content-Type": type, ...SECURITY_HEADERS });
      res.end(typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body));
    };
    try {
      if (req.method !== "GET") return send(405, { error: "Method Not Allowed" });
      if (url.pathname === "/api/health") {
        return send(200, { ok: true, demo, sources: providers.map((p) => p.name), filters: FILTERS });
      }
      if (url.pathname === "/api/search") {
        const { query, error } = parseQuery(url.searchParams);
        if (error) return send(400, { error });
        return send(200, await search(query));
      }
      const file = path.resolve(PUBLIC_DIR, "." + (url.pathname === "/" ? "/index.html" : decodeURIComponent(url.pathname)));
      if (!file.startsWith(PUBLIC_DIR + path.sep)) return send(404, { error: "Not Found" });
      const data = await fs.readFile(file).catch(() => null);
      if (!data) return send(404, { error: "Not Found" });
      return send(200, data, TYPES[path.extname(file)] ?? "application/octet-stream");
    } catch (e) {
      logger.error?.(e);
      return send(500, { error: "サーバーエラーが発生しました" });
    }
  });
}
