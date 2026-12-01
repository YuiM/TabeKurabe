// API キー未設定時に画面を試すための架空データ（実在の店舗ではありません）
const BASE = { lat: 35.6595, lng: 139.7005 }; // 渋谷駅付近
const at = (dLat, dLng) => ({ lat: BASE.lat + dLat, lng: BASE.lng + dLng });

const SHOPS = [
  { name: "炭火焼鳥 とりくら", genre: "焼き鳥", hp: "¥3,000〜4,000", g: [4.3, 812], pos: at(0.001, 0.002), both: true },
  { name: "トラットリア サンプル", genre: "イタリアン", hp: "¥4,000〜5,000", g: [4.1, 356], pos: at(-0.002, 0.001), both: true },
  { name: "麺処 くらべや", genre: "ラーメン", hp: "¥1,000", g: [3.9, 1204], pos: at(0.003, -0.001), both: true },
  { name: "鮨 みほん", genre: "寿司", hp: "¥10,000〜15,000", g: null, pos: at(-0.001, -0.003) },
  { name: "居酒屋 ためし", genre: "居酒屋", hp: "¥3,000", g: null, pos: at(0.002, 0.004) },
  { name: "Cafe Demo", genre: "カフェ", hp: null, g: [4.5, 98], pos: at(-0.003, 0.002) },
  { name: "ビストロ テスト", genre: "フレンチ", hp: null, g: [4.0, 221], pos: at(0.004, 0.003) },
];

const ADDRESS = "東京都渋谷区道玄坂（サンプル）";
// キーワードをスペースで区切り、すべての語が店名・ジャンル・住所のどれかに含まれれば一致
const match = (s, kw) => (kw ?? "").split(/\s+/).filter(Boolean)
  .every((w) => [s.name, s.genre, ADDRESS].some((t) => t.includes(w)));

export function demoHotpepper({ keyword }) {
  return SHOPS.filter((s) => s.hp && match(s, keyword)).map((s, i) => ({
    source: "hotpepper", id: `demo-hp-${i}`, name: s.name, address: ADDRESS,
    ...s.pos, genre: s.genre, photo: null,
    hotpepper: { url: null, budget: s.hp, catch: "サンプルデータです", access: "渋谷駅から徒歩5分", open: null },
  }));
}

export function demoGoogle({ keyword }) {
  return SHOPS.filter((s) => s.g && match(s, keyword)).map((s, i) => ({
    source: "google", id: `demo-g-${i}`,
    name: s.both ? `${s.name} 渋谷店` : s.name, address: ADDRESS,
    lat: s.pos.lat + 0.0002, lng: s.pos.lng, genre: s.genre, photo: null,
    google: { url: null, rating: s.g[0], ratingCount: s.g[1], price: null, openNow: null },
  }));
}
