const $ = (id) => document.getElementById(id);
const form = $("search"), locateBtn = $("locate");
let position = null;
let filterLabels = {};
const activeFilters = new Set();

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  for (const c of children.flat()) if (c != null && c !== false) node.append(c);
  return node;
}

const SOURCE_LABEL = { hotpepper: "ホットペッパー", google: "Google" };

function card(shop) {
  const g = shop.google, hp = shop.hotpepper;
  const facts = [
    g?.rating != null && el("span", {}, el("span", { className: "stars", textContent: `★ ${g.rating.toFixed(1)}` }), ` (${g.ratingCount.toLocaleString()}件・Google)`),
    hp?.budget && el("span", { textContent: `予算 ${hp.budget}` }),
    g?.price && !hp?.budget && el("span", { textContent: `価格帯 ${g.price}` }),
    g?.openNow != null && el("span", { textContent: g.openNow ? "営業中" : "営業時間外" }),
    shop.distance != null && el("span", { textContent: shop.distance < 1000 ? `${shop.distance}m` : `${(shop.distance / 1000).toFixed(1)}km` }),
  ];
  const link = (cls, label, href, isData) => href && el("a", {
    className: `${cls}${isData ? " data" : ""}`, href, target: "_blank", rel: "noopener noreferrer", textContent: label,
    title: isData ? "このアプリに情報を取り込んでいるサイト" : "店名で検索した結果を開きます",
  });
  return el("li", { className: "card" },
    el("h2", { textContent: shop.name }),
    shop.photo && el("img", { src: shop.photo, alt: "", loading: "lazy" }),
    el("p", { className: "meta", textContent: [shop.genre, shop.address].filter(Boolean).join("・") }),
    el("p", { className: "facts" }, facts),
    hp?.features && el("ul", { className: "tags", ariaLabel: "特徴" },
      Object.entries(hp.features).filter(([, v]) => v).map(([k]) => el("li", { textContent: filterLabels[k] ?? k }))),
    hp?.catch && el("p", { className: "catch", textContent: hp.catch }),
    el("div", { className: "links" },
      link("hotpepper", "ホットペッパー", hp?.url, true),
      link("google", "Googleマップ", g?.url, true),
      link("tabelog", "食べログで見る", shop.links.tabelog),
      link("ikyu", "一休で探す", shop.links.ikyu),
    ),
  );
}

async function search() {
  const params = new URLSearchParams({ keyword: $("keyword").value.trim(), radius: $("radius").value, sort: $("sort").value });
  if (position) { params.set("lat", position.lat); params.set("lng", position.lng); }
  if (activeFilters.size) params.set("filters", [...activeFilters].join(","));
  if (!params.get("keyword") && !position) { $("summary").textContent = "キーワードを入れるか「現在地の周辺」を選んでください"; return; }
  $("summary").textContent = "検索中…";
  $("results").replaceChildren();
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
    $("results").replaceChildren(...data.results.map(card));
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
fetch("/api/health").then((r) => r.json()).then((h) => {
  enabled = new Set(h.sources);
  filterLabels = h.filters ?? {};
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
  if (enabled.has("google")) $("credit").append(" / Google");
  refreshSortOptions();
}).catch(() => {});

form.addEventListener("submit", (e) => { e.preventDefault(); search(); });
$("sort").addEventListener("change", () => $("results").childElementCount && search());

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
