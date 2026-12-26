// キーワードの中の地名を、ホットペッパーのエリア（大・中・小エリア）に置き換える。
// 例：「博多 もつ鍋」→ 中エリア「博多」＋ キーワード「もつ鍋」
// 地名をキーワードのまま検索すると、店名や紹介文に「博多」を含む全国の店が出てしまうため。
const BASE = "https://webservice.recruit.co.jp/hotpepper";
const DAY = 24 * 60 * 60 * 1000;

async function lookup(kind, word, { apiKey, fetch }) {
  const params = new URLSearchParams({ key: apiKey, format: "json", keyword: word });
  const res = await fetch(`${BASE}/${kind}/v1/?${params}`, { signal: AbortSignal.timeout(5000) });
  // エラーは「地名ではない」と区別する（1日覚えてしまわないように、呼び出し元で失敗として扱う）
  if (!res.ok) throw new Error(`エリア API エラー (HTTP ${res.status})`);
  const body = await res.json().catch(() => ({}));
  return body?.results?.[kind] ?? [];
}

// 名前が完全に一致するもの → 名前がその語で始まるもの、の順に選ぶ
function pick(items, word) {
  const exact = items.filter((i) => i.name === word);
  if (exact.length) return exact;
  return items.filter((i) => i.name.startsWith(word));
}

// 「天神駅」→「天神」。駅名のエリアがないとき（「横浜駅」「京都駅」はある）に、駅を外した地名で探し直すための語（B-092）。
// 「駅」だけ・「A駅」のように短すぎるものは対象にしない
const withoutStation = (word) => (word.endsWith("駅") && word.length >= 3 ? word.slice(0, -1) : null);

export function createAreaResolver({ apiKey, fetch = globalThis.fetch, clock = () => Date.now() }) {
  const cache = new Map(); // 地名 → { area, expires }（エリアの一覧はほとんど変わらないので1日覚える）

  async function findArea(word) {
    const hit = cache.get(word);
    if (hit && hit.expires > clock()) return hit.area;
    let area = null;
    const large = pick(await lookup("large_area", word, { apiKey, fetch }), word);
    if (large.length === 1) {
      area = { param: "large_area", codes: [large[0].code], name: large[0].name, pref: large[0].name };
    } else {
      const middle = pick(await lookup("middle_area", word, { apiKey, fetch }), word);
      const exactMiddle = middle.length && middle[0].name === word;
      // 中エリアの名前がその語で始まるだけ（「西新・姪浜・その他西エリア」）で、同じ名前の小エリア（「西新」）があれば、
      // 小エリアを使う。中エリアだと 10km 先の店まで混ざるため（B-045）
      const small = exactMiddle ? [] : (await lookup("small_area", word, { apiKey, fetch })).filter((s) => s.name === word);
      if (small.length) {
        area = { param: "small_area", codes: small.slice(0, 5).map((s) => s.code), name: small[0].name, pref: small[0].large_area?.name ?? null };
      } else if (middle.length) {
        area = { param: "middle_area", codes: middle.slice(0, 5).map((m) => m.code), name: middle[0].name, pref: middle[0].large_area?.name ?? null };
      }
    }
    const station = area ? null : withoutStation(word);
    if (station) area = await findStationArea(station);
    if (cache.size > 500) cache.clear();
    cache.set(word, { area, expires: clock() + DAY });
    return area;
  }

  // 駅を外した地名は、名前が同じ中エリア・小エリアだけを使う（なければ、名前の最初の地名が同じ中エリア「品川･目黒･…」）。
  // 大エリアは見ない：「東京駅」で東京都全体になってしまうため。「大阪」で始まるだけの「大阪市その他」なども使わない
  async function findStationArea(name) {
    const middle = await lookup("middle_area", name, { apiKey, fetch });
    const same = (items) => items.filter((i) => i.name === name);
    let param = "middle_area";
    let shown = name;
    let hits = same(middle);
    if (!hits.length) {
      hits = same(await lookup("small_area", name, { apiKey, fetch }));
      if (hits.length) param = "small_area";
      else {
        hits = middle.filter((m) => m.name.split(/[・･]/)[0] === name);
        shown = `${name}駅`; // 「東京・東京で 100店」ではなく「東京・東京駅で 100店」と出す（東京都全体と間違えないように）
      }
    }
    if (!hits.length) return null;
    return { param, codes: hits.slice(0, 5).map((h) => h.code), name: shown, pref: hits[0].large_area?.name ?? null };
  }

  // キーワードを語に分け、最初に見つかった地名を1つだけエリアにする（残りの語はキーワードのまま）
  // エリアの API に届かなかった語があれば failed を返す（地名なしの結果を覚えてしまわないように）
  return async function resolve(keyword) {
    const words = keyword.split(/\s+/).filter(Boolean);
    let failed = false;
    for (const [i, word] of words.entries()) {
      if (i >= 3 || word.length < 2 || word.length > 20) continue;
      const area = await findArea(word).catch(() => { failed = true; return null; });
      if (area) return { area, keyword: words.filter((_, j) => j !== i).join(" "), failed: false };
    }
    return { area: null, keyword, failed };
  };
}

// 入力途中の語から、エリア名の候補を返す（例：「天」→ 天神・天神橋筋六丁目…）
export function createAreaSuggester({ apiKey, fetch = globalThis.fetch, clock = () => Date.now() }) {
  const cache = new Map();
  return async function suggest(word) {
    const hit = cache.get(word);
    if (hit && hit.expires > clock()) return hit.list;
    let failed = false;
    const fail = () => { failed = true; return []; };
    const [middle, small] = await Promise.all([
      lookup("middle_area", word, { apiKey, fetch }).catch(fail),
      lookup("small_area", word, { apiKey, fetch }).catch(fail),
    ]);
    const seen = new Set();
    const list = [];
    // 語で始まる名前を先に、中エリア → 小エリアの順
    const ranked = [...middle, ...small].sort((a, b) => Number(!a.name.startsWith(word)) - Number(!b.name.startsWith(word)));
    for (const a of ranked) {
      // 「天神・西中洲・春吉」のような中エリア名は、最初の地名だけを候補にする
      const name = a.name.split("・")[0];
      const pref = a.large_area?.name ?? null;
      const k = `${name}|${pref}`;
      if (seen.has(k) || !name.includes(word)) continue;
      seen.add(k);
      list.push({ name, pref });
      if (list.length >= 8) break;
    }
    if (failed) return list; // 取れなかったときは覚えない（次の入力で取り直す）
    if (cache.size > 1000) cache.clear();
    cache.set(word, { list, expires: clock() + DAY });
    return list;
  };
}
