// ホットペッパーグルメ サーチAPI（リクルートWebサービス）
// https://webservice.recruit.co.jp/doc/hotpepper/reference.html
const ENDPOINT = "https://webservice.recruit.co.jp/hotpepper/gourmet/v1/";

// 絞り込み条件（API のパラメータ名 → 画面表示名）
export const FILTERS = {
  private_room: "個室",
  free_drink: "飲み放題",
  non_smoking: "禁煙席",
  card: "カードOK",
  lunch: "ランチ",
  midnight: "23時以降も営業",
};

// 検索半径(m) → API の range 値（1:300m 2:500m 3:1000m 4:2000m 5:3000m）
export function rangeCode(radius) {
  const steps = [300, 500, 1000, 2000, 3000];
  const i = steps.findIndex((m) => radius <= m);
  return String(i === -1 ? 5 : i + 1);
}

export async function searchHotpepper({ keyword, lat, lng, radius = 1000, filters = [], ids = [] }, { apiKey, fetch = globalThis.fetch } = {}) {
  const params = new URLSearchParams({ key: apiKey, format: "json", count: "50" });
  if (ids.length) {
    params.set("id", ids.join(","));
  } else {
    if (keyword) params.set("keyword", keyword);
    if (lat != null && lng != null) {
      params.set("lat", String(lat));
      params.set("lng", String(lng));
      params.set("range", rangeCode(radius));
    }
    for (const f of filters) params.set(f, "1");
  }
  const res = await fetch(`${ENDPOINT}?${params}`, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`ホットペッパー API エラー (HTTP ${res.status})`);
  const body = await res.json();
  const err = body?.results?.error?.[0];
  if (err) throw new Error(`ホットペッパー API エラー: ${err.message}`);
  return (body?.results?.shop ?? []).map(toEntry);
}

// 「あり ：〜」「なし」「未確認」のような値を true / false / null に
export function yesNo(v) {
  if (!v) return null;
  if (/^(なし|不可|利用不可|営業していない|禁煙席なし|お子様連れお断り)/.test(v)) return false;
  if (/^(未確認|-)/.test(v)) return null;
  return true;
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
      budgetAverage: s.budget?.average || null,
      catch: s.catch || null,
      access: s.mobile_access || s.access || null,
      open: s.open || null,
      close: s.close || null,
      capacity: Number(s.capacity) || null,
      features: {
        private_room: yesNo(s.private_room),
        free_drink: yesNo(s.free_drink),
        non_smoking: s.non_smoking ? !/禁煙席なし/.test(s.non_smoking) : null,
        card: yesNo(s.card),
        lunch: yesNo(s.lunch),
        midnight: yesNo(s.midnight),
      },
      nonSmoking: s.non_smoking || null,
    },
  };
}
