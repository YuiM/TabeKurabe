// ホットペッパーグルメ サーチAPI（リクルートWebサービス）
// https://webservice.recruit.co.jp/doc/hotpepper/reference.html
const ENDPOINT = "https://webservice.recruit.co.jp/hotpepper/gourmet/v1/";

// 検索半径(m) → API の range 値（1:300m 2:500m 3:1000m 4:2000m 5:3000m）
export function rangeCode(radius) {
  const steps = [300, 500, 1000, 2000, 3000];
  const i = steps.findIndex((m) => radius <= m);
  return String(i === -1 ? 5 : i + 1);
}

export async function searchHotpepper({ keyword, lat, lng, radius = 1000 }, { apiKey, fetch = globalThis.fetch } = {}) {
  const params = new URLSearchParams({ key: apiKey, format: "json", count: "50" });
  if (keyword) params.set("keyword", keyword);
  if (lat != null && lng != null) {
    params.set("lat", String(lat));
    params.set("lng", String(lng));
    params.set("range", rangeCode(radius));
  }
  const res = await fetch(`${ENDPOINT}?${params}`, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`ホットペッパー API エラー (HTTP ${res.status})`);
  const body = await res.json();
  const err = body?.results?.error?.[0];
  if (err) throw new Error(`ホットペッパー API エラー: ${err.message}`);
  return (body?.results?.shop ?? []).map(toEntry);
}

function toEntry(s) {
  return {
    source: "hotpepper",
    id: s.id,
    name: s.name,
    address: s.address,
    lat: Number(s.lat),
    lng: Number(s.lng),
    genre: s.genre?.name ?? null,
    photo: s.photo?.pc?.l ?? null,
    hotpepper: {
      url: s.urls?.pc ?? null,
      budget: s.budget?.name || null,
      catch: s.catch || null,
      access: s.mobile_access || s.access || null,
      open: s.open || null,
    },
  };
}
