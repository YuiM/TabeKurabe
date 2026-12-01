const $ = (id) => document.getElementById(id);
const form = $("search"), locateBtn = $("locate");
let position = null;
let filterLabels = {};
const activeFilters = new Set();
const SOURCE_LABEL = { hotpepper: "ホットペッパー", google: "Google" };
const MAX_SHORTLIST = 6;

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  for (const c of children.flat()) if (c != null && c !== false) node.append(c);
  return node;
}

// ---- 候補リスト（この端末のブラウザに保存） ----
const STORE_KEY = "tabekurabe.shortlist";
const shortlist = new Map();
try {
  for (const s of JSON.parse(localStorage.getItem(STORE_KEY) ?? "[]")) shortlist.set(s.key, s);
} catch { /* 保存領域が使えない環境ではメモリ上だけで動かす */ }

function saveShortlist() {
  try { localStorage.setItem(STORE_KEY, JSON.stringify([...shortlist.values()])); } catch { /* 無視 */ }
  renderTray();
  for (const btn of document.querySelectorAll("[data-pick]")) syncPickButton(btn);
  restyleMarkers();
}

function togglePick(shop) {
  if (shortlist.has(shop.key)) shortlist.delete(shop.key);
  else if (shortlist.size >= MAX_SHORTLIST) return toast(`候補は${MAX_SHORTLIST}店までです`);
  else shortlist.set(shop.key, shop);
  saveShortlist();
}

function syncPickButton(btn) {
  const on = shortlist.has(btn.dataset.pick);
  btn.setAttribute("aria-pressed", String(on));
  btn.textContent = on ? "✓ 候補に追加済み" : "＋ 候補に入れる";
}

function renderTray() {
  $("tray").hidden = shortlist.size === 0;
  $("tray-count").textContent = `候補 ${shortlist.size}店`;
}

function toast(message) {
  const t = $("toast");
  t.textContent = message;
  t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { t.hidden = true; }, 2500);
}

// ---- 検索結果のカード ----
function card(shop) {
  const g = shop.google, hp = shop.hotpepper;
  const facts = [
    g?.rating != null && el("span", {}, el("span", { className: "stars", textContent: `★ ${g.rating.toFixed(1)}` }), ` (${g.ratingCount.toLocaleString()}件・Google)`),
    hp?.budget && el("span", { textContent: `予算 ${hp.budget}` }),
    g?.price && !hp?.budget && el("span", { textContent: `価格帯 ${g.price}` }),
    g?.openNow != null && el("span", { textContent: g.openNow ? "営業中" : "営業時間外" }),
    shop.distance != null && el("span", { textContent: shop.distance < 1000 ? `${shop.distance}m` : `${(shop.distance / 1000).toFixed(1)}km` }),
  ];
  const pick = el("button", { type: "button", className: "pick" });
  pick.dataset.pick = shop.key;
  pick.addEventListener("click", () => togglePick(shop));
  syncPickButton(pick);
  return el("li", { className: "card" },
    el("h2", { textContent: shop.name }),
    shop.photo && el("img", { src: shop.photo, alt: "", loading: "lazy" }),
    el("p", { className: "meta", textContent: [shop.genre, shop.address].filter(Boolean).join("・") }),
    el("p", { className: "facts" }, facts),
    hp?.features && el("ul", { className: "tags", ariaLabel: "特徴" },
      Object.entries(hp.features).filter(([, v]) => v).map(([k]) => el("li", { textContent: filterLabels[k] ?? k }))),
    hp?.catch && el("p", { className: "catch", textContent: hp.catch }),
    el("div", { className: "links" }, pick, siteLinks(shop)),
  );
}

function siteLinks(shop) {
  const link = (cls, label, href, isData) => href && el("a", {
    className: `${cls}${isData ? " data" : ""}`, href, target: "_blank", rel: "noopener noreferrer", textContent: label,
    title: isData ? "このアプリに情報を取り込んでいるサイト" : "店名で検索した結果を開きます",
  });
  return [
    link("hotpepper", "ホットペッパー", shop.hotpepper?.url, true),
    link("google", "Googleマップ", shop.google?.url, true),
    link("tabelog", "食べログで見る", shop.links.tabelog),
    link("ikyu", "一休で探す", shop.links.ikyu),
  ];
}

// ---- 比較表 ----
const yn = (v) => (v === true ? "○" : v === false ? "×" : "—");
const ROWS = [
  ["ジャンル", (s) => s.genre],
  ["予算", (s) => s.hotpepper?.budget ?? s.google?.price],
  ["平均予算", (s) => s.hotpepper?.budgetAverage],
  ["Google評価", (s) => s.google?.rating != null ? `★${s.google.rating.toFixed(1)}（${s.google.ratingCount}件）` : null],
  ["アクセス", (s) => s.hotpepper?.access],
  ["営業時間", (s) => s.hotpepper?.open],
  ["定休日", (s) => s.hotpepper?.close],
  ["席数", (s) => s.hotpepper?.capacity ? `${s.hotpepper.capacity}席` : null],
  ["個室", (s) => yn(s.hotpepper?.features?.private_room)],
  ["飲み放題", (s) => yn(s.hotpepper?.features?.free_drink)],
  ["禁煙", (s) => s.hotpepper?.nonSmoking],
  ["カード", (s) => yn(s.hotpepper?.features?.card)],
  ["ランチ", (s) => yn(s.hotpepper?.features?.lunch)],
  ["23時以降", (s) => yn(s.hotpepper?.features?.midnight)],
];

function openCompare(shops, { title = "候補をくらべる", shared = false } = {}) {
  const dialog = $("compare");
  $("compare-title").textContent = title;
  const head = el("tr", {}, el("th", { scope: "col", className: "corner" }),
    shops.map((s) => el("th", { scope: "col" },
      s.photo && el("img", { src: s.photo, alt: "", loading: "lazy" }),
      el("span", { className: "shop-name", textContent: s.name }),
      shared ? null : el("button", { type: "button", className: "remove", textContent: "外す", onclick: () => {
        shortlist.delete(s.key);
        saveShortlist();
        shortlist.size ? openCompare([...shortlist.values()]) : dialog.close();
      } }),
    )));
  const body = ROWS
    .filter(([, get]) => shops.some((s) => { const v = get(s); return v && v !== "—"; }))
    .map(([label, get]) => el("tr", {}, el("th", { scope: "row", textContent: label }),
      shops.map((s) => { const v = get(s) || "—"; return el("td", { textContent: v, className: v === "○" ? "yes" : v === "×" ? "no" : "" }); })));
  const links = el("tr", {}, el("th", { scope: "row", textContent: "詳しく見る" }),
    shops.map((s) => el("td", {}, el("div", { className: "links" }, siteLinks(s)))));
  $("compare-table").replaceChildren(el("thead", {}, head), el("tbody", {}, body, links));
  $("compare-share").hidden = shared;
  if (!dialog.open) dialog.showModal();
}

// ---- 共有（幹事モード） ----
async function shareShortlist() {
  const ids = [...shortlist.values()].filter((s) => s.hotpepper).map((s) => s.id);
  if (!ids.length) return toast("共有できるのはホットペッパーに載っている店だけです");
  const url = `${location.origin}/?ids=${encodeURIComponent(ids.join(","))}`;
  const skipped = shortlist.size - ids.length;
  const note = skipped ? `（ホットペッパーにない${skipped}店は含まれません）` : "";
  try {
    if (navigator.share) {
      await navigator.share({ title: "食べくらべ：お店の候補", text: "どのお店がいいか見比べてください", url });
      return;
    }
    await navigator.clipboard.writeText(url);
    toast(`共有リンクをコピーしました${note}`);
  } catch (e) {
    if (e?.name === "AbortError") return;
    window.prompt("このリンクを送ってください", url);
  }
}

async function loadShared(ids) {
  $("summary").textContent = "共有された候補を読み込み中…";
  try {
    const res = await fetch(`/api/search?ids=${encodeURIComponent(ids)}`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error ?? "読み込めませんでした");
    $("summary").textContent = `共有された候補 ${data.results.length}店`;
    showResults(data.results);
    if (data.results.length) openCompare(data.results, { title: "共有された候補をくらべる", shared: true });
  } catch (e) {
    $("summary").textContent = e.message;
  }
}

// ---- 結果の表示（リスト／地図） ----
let lastResults = [];
let view = "list";
let map = null, markerLayer = null;
const markers = new Map(); // shop.key → 地図上のマーカー
const markerStyle = (picked) => ({
  radius: picked ? 10 : 8, weight: 2, color: "#9a3412", fillColor: picked ? "#c2410c" : "#fdba74", fillOpacity: 0.9,
});
function restyleMarkers() {
  for (const [key, m] of markers) { m.setStyle(markerStyle(shortlist.has(key))); m.setRadius(shortlist.has(key) ? 10 : 8); }
}

function showResults(results) {
  lastResults = results;
  $("results").replaceChildren(...results.map(card));
  $("view-toggle").hidden = !results.some((r) => r.lat != null);
  if (view === "map") renderMap();
}

function setView(next) {
  view = next;
  for (const b of document.querySelectorAll("[data-view]")) b.setAttribute("aria-pressed", String(b.dataset.view === view));
  $("map").hidden = view !== "map";
  $("results").hidden = view === "map";
  if (view === "map") renderMap();
}

function popupContent(shop) {
  const pick = el("button", { type: "button", className: "pick" });
  pick.dataset.pick = shop.key;
  pick.addEventListener("click", () => togglePick(shop));
  syncPickButton(pick);
  const detail = [shop.genre, shop.hotpepper?.budget, shop.google?.rating != null && `★${shop.google.rating.toFixed(1)}`].filter(Boolean).join("・");
  return el("div", { className: "map-popup" }, el("strong", { textContent: shop.name }), el("p", { textContent: detail }), pick);
}

function renderMap() {
  if (!window.L) { $("map").textContent = "地図を読み込めませんでした"; return; }
  if (!map) {
    map = L.map("map", { scrollWheelZoom: false });
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors',
    }).addTo(map);
    markerLayer = L.layerGroup().addTo(map);
  }
  map.invalidateSize();
  markerLayer.clearLayers();
  markers.clear();
  const points = [];
  for (const shop of lastResults) {
    if (shop.lat == null || shop.lng == null) continue;
    const marker = L.circleMarker([shop.lat, shop.lng], markerStyle(shortlist.has(shop.key)))
      .bindPopup(() => popupContent(shop)).addTo(markerLayer);
    markers.set(shop.key, marker);
    points.push([shop.lat, shop.lng]);
  }
  if (position) {
    const here = [Number(position.lat), Number(position.lng)];
    L.circleMarker(here, { radius: 6, color: "#1a73e8", fillColor: "#1a73e8", fillOpacity: 1 }).bindTooltip("現在地").addTo(markerLayer);
    points.push(here);
  }
  if (points.length) map.fitBounds(points, { padding: [24, 24], maxZoom: 17 });
}

// ---- 検索 ----
async function search() {
  const params = new URLSearchParams({ keyword: $("keyword").value.trim(), radius: $("radius").value, sort: $("sort").value });
  if (position) { params.set("lat", position.lat); params.set("lng", position.lng); }
  if (activeFilters.size) params.set("filters", [...activeFilters].join(","));
  if ($("budget").value) params.set("budget_max", $("budget").value);
  if (!params.get("keyword") && !position) { $("summary").textContent = "キーワードを入れるか「現在地の周辺」を選んでください"; return; }
  $("summary").textContent = "検索中…";
  showResults([]);
  try {
    const res = await fetch(`/api/search?${params}`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error ?? "検索に失敗しました");
    const notes = [];
    if (data.demo) notes.push("デモモードです（API キー未設定のため架空のサンプル店舗を表示しています）");
    for (const s of data.status.filter((s) => !s.ok)) notes.push(`${SOURCE_LABEL[s.source]} から取得できませんでした：${s.error}`);
    $("notice").hidden = !notes.length;
    $("notice").textContent = notes.join(" / ");
    const counts = data.status.filter((s) => s.ok).map((s) => `${SOURCE_LABEL[s.source]} ${s.count}件`).join("・");
    $("summary").textContent = `${data.results.length}店舗（${counts}）`;
    showResults(data.results);
  } catch (e) {
    $("summary").textContent = e.message;
  }
}

// サーバーで使えるソースに合わせて並び順の選択肢を出し分ける
let enabled = new Set(["hotpepper", "google"]);
function refreshSortOptions() {
  for (const opt of $("sort").options) {
    const need = opt.dataset.needs;
    const ok = !need || (need === "location" ? position !== null : enabled.has(need));
    opt.hidden = opt.disabled = !ok;
  }
  if ($("sort").selectedOptions[0]?.disabled) $("sort").value = "recommend";
}

const ready = fetch("/api/health").then((r) => r.json()).then((h) => {
  enabled = new Set(h.sources);
  filterLabels = h.filters ?? {};
  if (enabled.has("google")) $("credit").append(" / Google");
  refreshSortOptions();
  $("filters").replaceChildren(...Object.entries(filterLabels).map(([key, label]) => {
    const chip = el("button", { type: "button", className: "chip", textContent: label });
    chip.setAttribute("aria-pressed", "false");
    chip.addEventListener("click", () => {
      const on = !activeFilters.has(key);
      on ? activeFilters.add(key) : activeFilters.delete(key);
      chip.setAttribute("aria-pressed", String(on));
      if ($("results").childElementCount || $("keyword").value.trim() || position) search();
    });
    return chip;
  }));
}).catch(() => {});

form.addEventListener("submit", (e) => { e.preventDefault(); search(); });
$("sort").addEventListener("change", () => $("results").childElementCount && search());
$("budget").addEventListener("change", () => ($("results").childElementCount || $("keyword").value.trim() || position) && search());
for (const b of document.querySelectorAll("[data-view]")) b.addEventListener("click", () => setView(b.dataset.view));
$("tray-compare").addEventListener("click", () => openCompare([...shortlist.values()]));
$("tray-share").addEventListener("click", shareShortlist);
$("compare-share").addEventListener("click", shareShortlist);
$("tray-clear").addEventListener("click", () => { shortlist.clear(); saveShortlist(); });
$("compare-close").addEventListener("click", () => $("compare").close());
$("compare").addEventListener("click", (e) => { if (e.target === $("compare")) $("compare").close(); });

locateBtn.addEventListener("click", () => {
  if (position) { position = null; locateBtn.setAttribute("aria-pressed", "false"); refreshSortOptions(); return; }
  if (!navigator.geolocation) { $("summary").textContent = "このブラウザは位置情報に対応していません"; return; }
  $("summary").textContent = "現在地を取得中…";
  navigator.geolocation.getCurrentPosition(
    (p) => {
      position = { lat: p.coords.latitude.toFixed(5), lng: p.coords.longitude.toFixed(5) };
      locateBtn.setAttribute("aria-pressed", "true");
      refreshSortOptions();
      search();
    },
    () => { $("summary").textContent = "現在地を取得できませんでした（位置情報の許可を確認してください）"; },
    { timeout: 10000, maximumAge: 60000 },
  );
});

renderTray();
const sharedIds = new URLSearchParams(location.search).get("ids");
if (sharedIds) ready.then(() => loadShared(sharedIds));
