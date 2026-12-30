// ホットペッパーグルメ サーチAPI（リクルートWebサービス）
// https://webservice.recruit.co.jp/doc/hotpepper/reference.html
import { stationWalk } from "../station.js";

const ENDPOINT = "https://webservice.recruit.co.jp/hotpepper/gourmet/v1/";

// 絞り込み条件（API のパラメータ名 → 画面表示名）
export const FILTERS = {
  private_room: "個室",
  free_drink: "飲み放題",
  non_smoking: "禁煙席",
  card: "カードOK",
  lunch: "ランチ",
  midnight: "23時以降も営業",
  charter: "貸切OK",
  free_food: "食べ放題",
  tatami: "座敷",
  horigotatsu: "掘りごたつ",
  child: "子連れOK",
  english: "英語メニュー",
  parking: "駐車場あり",
  barrier_free: "バリアフリー",
};

// ジャンル（ホットペッパーのジャンルマスタ。https://webservice.recruit.co.jp/hotpepper/genre/v1/ と同じ）
export const GENRES = {
  G001: "居酒屋", G002: "ダイニングバー・バル", G003: "創作料理", G004: "和食", G005: "洋食",
  G006: "イタリアン・フレンチ", G007: "中華", G008: "焼肉・ホルモン", G017: "韓国料理",
  G009: "アジア・エスニック料理", G010: "各国料理", G011: "カラオケ・パーティ", G012: "バー・カクテル",
  G013: "ラーメン", G016: "お好み焼き・もんじゃ", G014: "カフェ・スイーツ", G015: "その他グルメ",
};

// 予算コード → その区分の上限（円）。予算マスタ https://webservice.recruit.co.jp/hotpepper/budget/v1/ と同じ。
// 5,001円以上は 2026 年時点で 1,000〜3,000円刻みの B015〜B021 に細かくなっている（B004〜B006 は古い区分。残っている店のために残す）。
// 対応表にないコードの店は「予算の上限が分からない」として予算の絞り込みで落ちるため、マスタが変わったら必ず足す（B-015）
export const BUDGET_MAX = {
  B009: 500, B010: 1000, B011: 1500, B001: 2000, B002: 3000, B003: 4000, B008: 5000,
  B015: 6000, B016: 7000, B017: 8000, B018: 9000, B019: 10000, B020: 12000, B021: 15000,
  B012: 20000, B013: 30000, B014: Infinity,
  B004: 7000, B005: 10000, B006: 15000,
};

// 予算コード → その区分の下限（円）。「8,000円〜」のような予算の下限で、区分の下限がその金額を超える店だけ残すのに使う（B-006）
export const BUDGET_MIN = {
  B009: 0, B010: 501, B011: 1001, B001: 1501, B002: 2001, B003: 3001, B008: 4001,
  B015: 5001, B016: 6001, B017: 7001, B018: 8001, B019: 9001, B020: 10001, B021: 12001,
  B012: 15001, B013: 20001, B014: 30001,
  B004: 5001, B005: 7001, B006: 10001,
};

// 店舗ID の形式（ホットペッパーは J + 数字。デモデータは demo-hp-数字）。これ以外は受け付けない
export const SHOP_ID = /^(J\d{6,12}|demo-hp-\d{1,2})$/;

// 検索半径(m) → API の range 値（1:300m 2:500m 3:1000m 4:2000m 5:3000m）
export function rangeCode(radius) {
  const steps = [300, 500, 1000, 2000, 3000];
  const i = steps.findIndex((m) => radius <= m);
  return String(i === -1 ? 5 : i + 1);
}

export const PAGE_SIZE = 100; // API の1回の上限

// 戻り値：{ items: 店の一覧, total: 条件に合う全件数 }
export async function searchHotpepper({ keyword, lat, lng, radius = 1000, filters = [], ids = [], area = null, page = 1, party = null, genre = null }, { apiKey, fetch = globalThis.fetch } = {}) {
  const params = new URLSearchParams({ key: apiKey, format: "json", count: String(PAGE_SIZE) });
  if (ids.length) {
    params.set("id", ids.join(","));
  } else {
    if (keyword) params.set("keyword", keyword);
    if (area) params.set(area.param, area.codes.join(","));
    if (page > 1) params.set("start", String((page - 1) * PAGE_SIZE + 1));
    if (lat != null && lng != null) {
      params.set("lat", String(lat));
      params.set("lng", String(lng));
      params.set("range", rangeCode(radius));
    }
    for (const f of filters) params.set(f, "1");
    if (genre) params.set("genre", genre);
    if (party) params.set("party_capacity", String(party)); // 宴会の収容人数が party 人以上の店
  }
  const res = await fetch(`${ENDPOINT}?${params}`, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`ホットペッパー API エラー (HTTP ${res.status})`);
  const body = await res.json();
  const err = body?.results?.error?.[0];
  if (err) throw new Error(`ホットペッパー API エラー: ${err.message}`);
  const items = (body?.results?.shop ?? []).map(toEntry);
  return { items, total: Number(body?.results?.results_available) || items.length };
}

// 「あり ：〜」「なし」「未確認」のような値を true / false / null に
export function yesNo(v) {
  if (!v) return null;
  if (/^(なし|不可|利用不可|営業していない|禁煙席なし|お子様連れ(お断り|不可)|貸切不可)/.test(v)) return false;
  if (/^(未確認|-)/.test(v)) return null;
  return true;
}

// 「あり ：〜」を「あり：〜」に整え、長すぎる説明（宣伝の語の羅列など）は切る
function detail(v) {
  if (!v || /^(未確認|-)/.test(v)) return null;
  const text = String(v).replace(/\s*：\s*/, "：").replace(/：[-－\s]*$/, "").trim();
  return text.length > 40 ? `${text.slice(0, 40)}…` : text;
}

// 平均予算の文から、ランチの値段だけを取り出す（B-055）。ホットペッパーの「予算」は夜の区分なので、
// ランチで探す人には「ランチ ～999円」「ランチ平均：900円」「lunch：2500円」のように店が書いた昼の値段を見せる。
// 例：「ランチ ～999円(税込)/ディナー～3,990円」→「〜999円」、「ランチ1000円～」→「1,000円〜」、「ランチ：1000～1500円」→「1,000〜1,500円」
const yen = (v) => {
  const n = Number(v.replace(/,/g, ""));
  return n >= 100 && n <= 30000 ? n.toLocaleString("ja-JP") : null;
};
export function lunchPrice(average) {
  if (!average) return null;
  const t = String(average).normalize("NFKC").replace(/[〜～~]/g, "~");
  const m = t.match(/(?:ランチ|lunch|昼)[^\d~円/／]{0,8}?(~\s*)?(\d[\d,]*)\s*(円)?\s*(?:~\s*(\d[\d,]*)\s*(円)?|(~))?/i);
  if (!m || !(m[3] || m[5])) return null; // 「円」が付いていない数字（時間・人数など）は使わない
  const from = yen(m[2]);
  if (!from) return null;
  if (m[4]) {
    const to = yen(m[4]);
    return to ? `${from}〜${to}円` : null;
  }
  return `${m[1] ? "〜" : ""}${from}円${m[6] ? "〜" : ""}`;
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
    genreCode: s.genre?.code ?? null,
    photo: s.photo?.pc?.l ?? null,
    hotpepper: {
      url: s.urls?.pc ?? null,
      budget: s.budget?.name || null,
      budgetAverage: s.budget?.average || null,
      lunchBudget: lunchPrice(s.budget?.average),
      budgetMax: BUDGET_MAX[s.budget?.code] ?? null,
      budgetMin: BUDGET_MIN[s.budget?.code] ?? null,
      catch: s.catch || null,
      access: s.mobile_access || s.access || null,
      walk: stationWalk(s.mobile_access, s.access), // 最寄り駅から徒歩何分か { station, minutes, label }。読めなければ null（B-069）
      open: s.open || null,
      close: s.close || null,
      capacity: Number(s.capacity) || null,
      partyCapacity: Number(s.party_capacity) || null,
      features: {
        private_room: yesNo(s.private_room),
        free_drink: yesNo(s.free_drink),
        non_smoking: s.non_smoking ? !/禁煙席なし/.test(s.non_smoking) : null,
        card: yesNo(s.card),
        lunch: yesNo(s.lunch),
        midnight: yesNo(s.midnight),
        charter: yesNo(s.charter),
        free_food: yesNo(s.free_food),
        tatami: yesNo(s.tatami),
        horigotatsu: yesNo(s.horigotatsu),
        child: yesNo(s.child),
        english: yesNo(s.english),
        parking: yesNo(s.parking),
        barrier_free: yesNo(s.barrier_free),
      },
      // 駐車場・バリアフリーは「あり ：近くにコインパーキング有」のように中身が大事なので、文も残す（B-013）
      parking: detail(s.parking),
      barrierFree: detail(s.barrier_free),
      coupon: s.coupon_urls?.sp || null,
      nonSmoking: s.non_smoking || null,
    },
  };
}
