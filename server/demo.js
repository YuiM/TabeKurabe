// API キー未設定時に画面を試すための架空データ（実在の店舗ではありません）
import { stationWalk } from "./station.js";

const BASE = { lat: 35.6595, lng: 139.7005 }; // 渋谷駅付近
const at = (dLat, dLng) => ({ lat: BASE.lat + dLat, lng: BASE.lng + dLng });

const SHOPS = [
  { name: "炭火焼鳥 とりくら", min: 3001, max: 4000, genre: "焼き鳥", hp: "¥3,000〜4,000", g: [4.3, 812], pos: at(0.001, 0.002), both: true, f: ["private_room", "free_drink", "card", "midnight"], seats: 40, walk: 3, close: "日曜日" },
  { name: "トラットリア サンプル", min: 4001, max: 5000, genre: "イタリアン", hp: "¥4,000〜5,000", g: [4.1, 356], pos: at(-0.002, 0.001), both: true, f: ["non_smoking", "card", "lunch"], seats: 28, walk: 5, close: "月曜日" },
  { name: "麺処 くらべや", min: 501, max: 1000, genre: "ラーメン", hp: "¥1,000", g: [3.9, 1204], pos: at(0.003, -0.001), both: true, f: ["non_smoking", "lunch", "midnight"], seats: 12, walk: 6, close: "なし" },
  { name: "鮨 みほん", min: 10001, max: 15000, genre: "寿司", hp: "¥10,000〜15,000", g: null, pos: at(-0.001, -0.003), f: ["private_room", "non_smoking", "card"], seats: 10, walk: 7, close: "水曜日" },
  { name: "居酒屋 ためし", min: 2001, max: 3000, genre: "居酒屋", hp: "¥3,000", g: null, pos: at(0.002, 0.004), f: ["private_room", "free_drink", "midnight"], seats: 80, walk: 9, close: "不定休" },
  { name: "Cafe Demo", genre: "カフェ", hp: null, g: [4.5, 98], pos: at(-0.003, 0.002) },
  { name: "ビストロ テスト", genre: "フレンチ", hp: null, g: [4.0, 221], pos: at(0.004, 0.003) },
];

// デモの店のジャンル → ホットペッパーのジャンルコード
const GENRE_CODE = { 焼き鳥: "G001", イタリアン: "G006", ラーメン: "G013", 寿司: "G004", 居酒屋: "G001", カフェ: "G014", フレンチ: "G006" };

const ADDRESS = "東京都渋谷区道玄坂（サンプル）";
// キーワードをスペースで区切り、すべての語が店名・ジャンル・住所のどれかに含まれれば一致
const match = (s, kw) => (kw ?? "").split(/\s+/).filter(Boolean)
  .every((w) => [s.name, s.genre, ADDRESS].some((t) => t.includes(w)));

const FEATURE_KEYS = ["private_room", "free_drink", "non_smoking", "card", "lunch", "midnight", "charter", "free_food", "tatami", "horigotatsu", "child", "english", "parking", "barrier_free"];

export function demoHotpepper({ keyword, filters = [], ids = [], page = 1, party = null, genre = null }) {
  if (page > 1) return { items: [], total: 0 };
  const items = SHOPS.map((s, i) => ({ s, id: `demo-hp-${i}` }))
    .filter(({ s, id }) => s.hp && (ids.length ? ids.includes(id) : match(s, keyword) && filters.every((f) => s.f.includes(f)) && (!party || s.seats >= party) && (!genre || GENRE_CODE[s.genre] === genre)))
    .map(({ s, id }) => ({
      source: "hotpepper", id, name: s.name, address: ADDRESS,
      ...s.pos, genre: s.genre, genreCode: GENRE_CODE[s.genre], photo: null,
      hotpepper: {
        url: null, budget: s.hp, budgetAverage: null, budgetMax: s.max, budgetMin: s.min, catch: "サンプルデータです", access: `渋谷駅から徒歩${s.walk}分`, walk: stationWalk(`渋谷駅から徒歩${s.walk}分`),
        open: "17:00〜23:00", close: s.close, capacity: s.seats, partyCapacity: s.seats,
        features: Object.fromEntries(FEATURE_KEYS.map((k) => [k, s.f.includes(k)])),
        nonSmoking: s.f.includes("non_smoking") ? "全面禁煙" : "禁煙席なし",
      },
    }));
  return { items, total: items.length };
}

export function demoGoogle({ keyword, ids = [] }) {
  if (ids.length) return [];
  return SHOPS.filter((s) => s.g && match(s, keyword)).map((s, i) => ({
    source: "google", id: `demo-g-${i}`,
    name: s.both ? `${s.name} 渋谷店` : s.name, address: ADDRESS,
    lat: s.pos.lat + 0.0002, lng: s.pos.lng, genre: s.genre, photo: null,
    google: { url: null, rating: s.g[0], ratingCount: s.g[1], price: null, openNow: null },
  }));
}
