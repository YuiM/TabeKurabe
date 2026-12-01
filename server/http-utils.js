export class HttpError extends Error {
  constructor(status, message, headers = {}) {
    super(message);
    this.status = status;
    this.headers = headers;
  }
}

// JSON の本文を読む（Content-Type と大きさを確認する）
export async function readJson(req, limit = 4096) {
  const type = (req.headers["content-type"] ?? "").split(";")[0].trim().toLowerCase();
  if (type !== "application/json") throw new HttpError(415, "Content-Type は application/json にしてください");
  const declared = Number(req.headers["content-length"]);
  if (declared > limit) throw new HttpError(413, "送信データが大きすぎます");
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new HttpError(413, "送信データが大きすぎます");
    chunks.push(chunk);
  }
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (body === null || typeof body !== "object" || Array.isArray(body)) throw new Error("not an object");
    return body;
  } catch {
    throw new HttpError(400, "JSON の形式が正しくありません");
  }
}

// 利用者の IP。リバースプロキシの後ろで動かすとき（TRUST_PROXY=1）だけ X-Forwarded-For を信じる
export function clientIp(req, trustProxy) {
  if (trustProxy) {
    const xff = String(req.headers["x-forwarded-for"] ?? "").split(",").map((s) => s.trim()).filter(Boolean);
    if (xff.length) return xff[xff.length - 1]; // 自分のプロキシが最後に付けた値（利用者が偽装できない）
  }
  return req.socket.remoteAddress ?? "unknown";
}

export function isHttps(req, trustProxy) {
  return Boolean(req.socket.encrypted) || (trustProxy && req.headers["x-forwarded-proto"] === "https");
}

// 書き込み系のリクエストが同じサイトの画面から来たかを確かめる（CSRF 対策）
export function isSameOrigin(req) {
  const site = req.headers["sec-fetch-site"];
  if (site && site !== "same-origin" && site !== "none") return false;
  const origin = req.headers.origin;
  if (!origin) return true; // ブラウザ以外（curl など）。Cookie を使わないので CSRF の対象にならない
  try {
    return new URL(origin).host === req.headers.host;
  } catch {
    return false;
  }
}

// 固定窓の回数制限（IP ごと）
export function createRateLimiter({ limit, windowMs, clock = () => Date.now() }) {
  const hits = new Map();
  const timer = setInterval(() => {
    const now = clock();
    for (const [k, v] of hits) if (v.reset <= now) hits.delete(k);
  }, Math.min(windowMs, 60_000));
  timer.unref?.();
  return {
    // 制限を超えたら、あと何秒待てばよいかを返す。超えていなければ 0
    hit(key) {
      const now = clock();
      let v = hits.get(key);
      if (!v || v.reset <= now) { v = { count: 0, reset: now + windowMs }; hits.set(key, v); }
      v.count += 1;
      return v.count > limit ? Math.ceil((v.reset - now) / 1000) : 0;
    },
  };
}

// 外部 API の結果を短時間だけ覚えておく（同じ検索で API の利用回数を消費しないように）
export function createTtlCache({ ttlMs, max = 200, clock = () => Date.now() }) {
  const map = new Map();
  return {
    get(key) {
      const v = map.get(key);
      if (!v) return undefined;
      if (v.expires <= clock()) { map.delete(key); return undefined; }
      return v.value;
    },
    set(key, value) {
      if (map.size >= max) map.delete(map.keys().next().value);
      map.set(key, { value, expires: clock() + ttlMs });
    },
  };
}
