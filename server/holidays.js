// 日本の国民の祝日（2000〜2099年）。祝日法の規則から計算する。
// 春分・秋分の日は近似式（国立天文台の公表と2099年まで一致することが知られている式）
const cache = new Map();
const key = (m, d) => `${m}-${d}`;

function nthMonday(year, month, n) {
  const first = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  return 1 + ((8 - first) % 7) + (n - 1) * 7;
}

export function holidaysOf(year) {
  if (cache.has(year)) return cache.get(year);
  const set = new Set();
  const add = (m, d) => set.add(key(m, d));
  add(1, 1);                                   // 元日
  add(1, nthMonday(year, 1, 2));               // 成人の日
  add(2, 11);                                  // 建国記念の日
  if (year >= 2020) add(2, 23);                // 天皇誕生日
  add(3, Math.floor(20.8431 + 0.242194 * (year - 1980) - Math.floor((year - 1980) / 4))); // 春分の日
  add(4, 29);                                  // 昭和の日
  add(5, 3); add(5, 4); add(5, 5);             // 憲法記念日・みどりの日・こどもの日
  add(7, nthMonday(year, 7, 3));               // 海の日
  if (year >= 2016) add(8, 11);                // 山の日
  add(9, nthMonday(year, 9, 3));               // 敬老の日
  add(9, Math.floor(23.2488 + 0.242194 * (year - 1980) - Math.floor((year - 1980) / 4))); // 秋分の日
  add(10, nthMonday(year, 10, 2));             // スポーツの日
  add(11, 3); add(11, 23);                     // 文化の日・勤労感謝の日

  const isHoliday = (date) => set.has(key(date.getUTCMonth() + 1, date.getUTCDate()));
  const day = (m, d) => new Date(Date.UTC(year, m - 1, d));
  const base = [...set].map((k) => { const [m, d] = k.split("-").map(Number); return day(m, d); });
  // 国民の休日：前後が祝日の平日（敬老の日と秋分の日の間など）
  for (const d of base) {
    const next2 = new Date(d.getTime() + 2 * 86400000);
    const mid = new Date(d.getTime() + 86400000);
    if (isHoliday(next2) && !isHoliday(mid) && mid.getUTCDay() !== 0 && mid.getUTCFullYear() === year) add(mid.getUTCMonth() + 1, mid.getUTCDate());
  }
  // 振替休日：日曜の祝日の後の最初の平日
  for (const d of base) {
    if (d.getUTCDay() !== 0) continue;
    let sub = new Date(d.getTime() + 86400000);
    while (isHoliday(sub)) sub = new Date(sub.getTime() + 86400000);
    if (sub.getUTCFullYear() === year) add(sub.getUTCMonth() + 1, sub.getUTCDate());
  }
  cache.set(year, set);
  return set;
}

// date は「日本時間の日付」を UTC の年月日として持つ Date
export function isHolidayJst(date) {
  return holidaysOf(date.getUTCFullYear()).has(key(date.getUTCMonth() + 1, date.getUTCDate()));
}
