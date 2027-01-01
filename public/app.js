import { defaultPollDates, defaultPollTitle, isNewYear } from "./poll-defaults.js";
import { readMyPolls, rememberPoll, remaining, isOver, pollStatus } from "./my-polls.js";
import { createAnswerSender } from "./poll-answers.js";
import { parseMembers } from "./poll-members.js";
import { NEED_GROUPS, needsText, summarizeNeeds, needsShopMessage } from "./poll-needs.js";
import { pollStanding, canDecide, decisionFrom, tiePick, decideFirst } from "./poll-standing.js";
import { canSuggest, suggestCenter, suggestParams, suggestList, shopsFailed } from "./poll-suggest.js";
import { splitBill, splitWithDiff, smallerUnit, splitHeadcount, splitMessage } from "./split-bill.js";
import { readQueryWords, dropWordFromTyped, readConditionsStillOn, wordsToRemember, typedFromRecent } from "./query-words.js";

const $ = (id) => document.getElementById(id);
const form = $("search"), locateBtn = $("locate");
let position = null;
// 「近くの似たお店」：この店の位置を中心に、同じジャンルの店を探しているとき { key, name, lat, lng, prevKeyword }
let anchor = null;
let filterLabels = {};
// 言葉から読み替えた条件 [{ key, value }]（key は relax と同じ「filter:child」「budget_max」など、value は読み替えたときの値）。
// 検索欄の下に ✕ 付きで出す（B-068）
let readKeys = [];
const activeFilters = new Set();
const SOURCE_LABEL = { hotpepper: "ホットペッパー", google: "Google" };
const MAX_SHORTLIST = 6;
// 画面の版。public/sw.js の VERSION と同じにする（scripts/check.sh とテストで確かめる）。
// サーバーの版と違えば、古い app.js が動いているので1回だけ読み直す（B-049）
const APP_VERSION = "tabekurabe-v60";
const OPEN_NOW = "open_now"; // 「営業中」はホットペッパーの条件ではなく、営業時間から判定する
const narrow = window.matchMedia("(max-width: 700px)");

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  for (const c of children.flat()) if (c != null && c !== false) node.append(c);
  return node;
}

const storage = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* 保存できない環境では何もしない */ } },
};
const readJson = (k, fallback) => { try { return JSON.parse(storage.get(k) ?? "") ?? fallback; } catch { return fallback; } };

const distanceText = (m) => (m == null ? null : `${m < 1000 ? `${m}m` : `${(m / 1000).toFixed(1)}km`}・徒歩${Math.max(1, Math.round(m / 80))}分`);
const hoursBadge = (hours) => hours?.label && el("span", { className: `status ${hours.state}`, textContent: hours.label });

// ---- 候補リスト（この端末のブラウザに保存） ----
const STORE_KEY = "tabekurabe.shortlist";
const shortlist = new Map(readJson(STORE_KEY, []).map((s) => [s.key, s]));

function saveShortlist() {
  storage.set(STORE_KEY, JSON.stringify([...shortlist.values()]));
  renderTray();
  for (const btn of document.querySelectorAll("[data-pick]")) syncPickButton(btn);
  restyleMarkers();
}

function togglePick(shop) {
  if (shortlist.has(shop.key)) shortlist.delete(shop.key);
  else if (shortlist.size >= MAX_SHORTLIST) return toast(`候補は${MAX_SHORTLIST}店までです`);
  else shortlist.set(shop.key, searchArea ? { ...shop, pickedIn: searchArea } : shop);
  saveShortlist();
}

function syncPickButton(btn) {
  const on = shortlist.has(btn.dataset.pick);
  btn.setAttribute("aria-pressed", String(on));
  btn.textContent = on ? "✓ 候補" : "＋ 候補に入れる";
}

function pickButton(shop) {
  const pick = el("button", { type: "button", className: "pick" });
  pick.dataset.pick = shop.key;
  pick.addEventListener("click", () => togglePick(shop));
  syncPickButton(pick);
  return pick;
}

// いま探している地域（「天神」）。候補を入れた地域と違えば、帯に「天神の候補」と出す
// （博多を探しているのに、前に天神で入れた候補が「候補3店」とだけ出て、どこの店か分からなかった。B-084）
let searchArea = null;
function trayArea() {
  const areas = new Set([...shortlist.values()].map((s) => s.pickedIn ?? null));
  const [area] = areas;
  return areas.size === 1 && area && searchArea && area !== searchArea ? area : null;
}
let trayCount = 0;
function renderTray() {
  const before = trayCount;
  trayCount = shortlist.size;
  $("tray").hidden = shortlist.size === 0;
  // 地域は小さく上の行に（「丸の内の候補1店」を1行にすると、ふだんの文字の大きさでも ✕ が次の行に落ちた）
  const area = trayArea();
  $("tray-count").replaceChildren(...(area ? [el("small", { textContent: `${area}の` })] : []), `候補${shortlist.size}店`);
  if (before && before !== trayCount) {
    $("tray").classList.remove("bump");
    void $("tray").offsetWidth; // アニメーションをやり直す
    $("tray").classList.add("bump");
  }
}

// お知らせ。開いているダイアログ（比較表・マイリスト）の上にも出るよう、使えるときは popover で最前面に出す
function toast(message) {
  const t = $("toast");
  t.textContent = message;
  t.hidden = false;
  if (t.showPopover) { try { t.hidePopover(); } catch { /* 出ていない */ } t.showPopover(); }
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => {
    if (t.hidePopover) { try { t.hidePopover(); } catch { /* 出ていない */ } }
    t.hidden = true;
  }, 3000);
}

// ---- マイリスト（行きたい・行った・メモ。この端末のブラウザにだけ保存） ----
const MYLIST_KEY = "tabekurabe.mylist";
const MYLIST_MAX = 200;
const mylist = new Map(readJson(MYLIST_KEY, []).filter((e) => e?.shop?.key).map((e) => [e.shop.key, e]));
let editing = null, mylistTab = "want";

function saveMylist() {
  storage.set(MYLIST_KEY, JSON.stringify([...mylist.values()]));
  $("mylist-count").textContent = mylist.size ? ` ${mylist.size}` : "";
  for (const btn of document.querySelectorAll("[data-save]")) syncSaveButton(btn);
  if ($("mylist").open) renderMylist();
}

function syncSaveButton(btn) {
  const e = mylist.get(btn.dataset.save);
  btn.setAttribute("aria-pressed", String(Boolean(e)));
  btn.textContent = !e ? "♡ 保存" : e.status === "visited" ? "✓ 行った" : "♡ 行きたい";
}

function saveButton(shop) {
  const btn = el("button", { type: "button", className: "save" });
  btn.dataset.save = shop.key;
  btn.addEventListener("click", () => (mylist.has(shop.key) ? openSaveDialog(shop) : quickSave(shop)));
  syncSaveButton(btn);
  return btn;
}

// まだ保存していない店は、1回押すだけで「行きたい」に残す（家事の合間に使う P3 は、ダイアログで2タップ目が要った。B-083）。
// メモ・「行った」・削除は、もう一度押して開くダイアログで
// 候補の帯のための印（候補を入れた地域）は、マイリストには残さない
const plainShop = ({ pickedIn, ...shop }) => shop;

function quickSave(shop) {
  if (mylist.size >= MYLIST_MAX) return toast(`マイリストは${MYLIST_MAX}店までです`);
  mylist.set(shop.key, { shop: plainShop(shop), status: "want", memo: "", savedAt: Date.now(), updatedAt: Date.now(), rating: null, visitedOn: null });
  saveMylist();
  toast("「行きたい」に保存しました。もう一度押すと、メモや「行った」を付けられます");
}

const todayJst = () => new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);
const syncVisitFields = () => {
  const visited = $("save-form").elements.status.value === "visited";
  $("visit-fields").hidden = !visited;
  // iPhone では空の日付欄が何も表示されず分かりにくいので、「行った」にしたら今日を入れておく
  if (visited && !$("save-visited-on").value) $("save-visited-on").value = todayJst();
};

function openSaveDialog(shop) {
  editing = shop;
  const e = mylist.get(shop.key);
  $("save-shop").textContent = shop.name;
  for (const r of $("save-form").elements.status) r.checked = r.value === (e?.status ?? "want");
  for (const r of $("save-form").elements.rating) r.checked = r.value === String(e?.rating ?? "");
  $("save-visited-on").value = e?.visitedOn ?? "";
  $("save-visited-on").max = todayJst();
  syncVisitFields();
  $("save-memo").value = e?.memo ?? "";
  $("save-delete").hidden = !e;
  $("save-dialog").showModal();
  $("save-title").focus(); // Safari が最初の選択肢に枠線を出さないよう、見出しに移す
}

function submitSave(ev) {
  ev.preventDefault();
  if (!editing) return;
  const status = $("save-form").elements.status.value === "visited" ? "visited" : "want";
  const memo = $("save-memo").value.trim().slice(0, 200);
  const prev = mylist.get(editing.key);
  if (!prev && mylist.size >= MYLIST_MAX) { toast(`マイリストは${MYLIST_MAX}店までです`); return; }
  // 行ったお店：自分の評価（★1〜5）と行った日。「行った」にしたときに日付が空なら今日にする
  const rating = Number($("save-form").elements.rating.value) || null;
  const visitedOn = status === "visited" ? ($("save-visited-on").value || todayJst()) : null;
  mylist.set(editing.key, {
    shop: prev?.shop ?? plainShop(editing), status, memo, savedAt: prev?.savedAt ?? Date.now(), updatedAt: Date.now(),
    rating: status === "visited" ? rating : null, visitedOn,
  });
  mylistTab = status; // 一覧を開いているときは、変更した店が見えるタブに移る
  saveMylist();
  $("save-dialog").close();
  toast(status === "visited" ? "「行った」に保存しました" : "「行きたい」に保存しました");
}

function deleteSaved() {
  if (!editing) return;
  mylist.delete(editing.key);
  saveMylist();
  $("save-dialog").close();
  toast("マイリストから削除しました");
}

// マイリストを開いたときに取り直した最新の情報（営業状態など）。key → 店
let mylistFresh = new Map(), mylistOpenOnly = false;
const stars = (n) => "★".repeat(n) + "☆".repeat(5 - n);

async function refreshMylist() {
  const ids = [...mylist.values()].map((e) => e.shop).filter((s) => s.hotpepper && /^(J\d{6,12}|demo-hp-\d{1,2})$/.test(s.id)).map((s) => s.id);
  const fresh = new Map();
  // API は1回20店まで
  for (let i = 0; i < ids.length; i += 20) {
    try {
      const data = await api(`/api/search?ids=${encodeURIComponent(ids.slice(i, i + 20).join(","))}`);
      for (const r of data.results) fresh.set(`hotpepper:${r.id}`, r);
    } catch { /* 取り直せなくても保存した情報で表示できる */ }
  }
  mylistFresh = fresh;
  if ($("mylist").open) renderMylist();
}

function renderMylist() {
  $("mylist-open-only").setAttribute("aria-pressed", String(mylistOpenOnly));
  $("mylist-share").hidden = mylistTab !== "want";
  showNewYearNote($("mylist-newyear"), null); // マイリストは今日の営業を出す（B-101）
  $("mylist-newyear").hidden ||= !mylist.size;
  for (const b of document.querySelectorAll("[data-mytab]")) {
    const n = [...mylist.values()].filter((e) => e.status === b.dataset.mytab).length;
    b.setAttribute("aria-pressed", String(b.dataset.mytab === mylistTab));
    b.textContent = `${b.dataset.mytab === "visited" ? "行った" : "行きたい"}（${n}）`;
  }
  // 「行った」は行った日の新しい順、「行きたい」は更新順
  const entries = [...mylist.values()].filter((e) => e.status === mylistTab)
    .filter((e) => !mylistOpenOnly || mylistFresh.get(e.shop.key)?.hours?.state === "open")
    .sort((a, b) => (mylistTab === "visited" ? (b.visitedOn ?? "").localeCompare(a.visitedOn ?? "") : 0) || b.updatedAt - a.updatedAt);
  const emptyText = mylistOpenOnly ? "いま営業中のお店はありません"
    : mylistTab === "visited" ? "「行った」お店はまだありません。行ったお店は評価とメモを残しておけます" : "気になるお店は「♡ 保存」でここに残せます";
  $("mylist-items").replaceChildren(...(entries.length ? entries.map((e) => {
    const s = e.shop;
    const fresh = mylistFresh.get(s.key);
    const facts = [
      e.rating && el("span", { className: "my-rating", textContent: stars(e.rating), ariaLabel: `自分の評価 ${e.rating}` }),
      e.visitedOn && el("span", { textContent: `${e.visitedOn.replaceAll("-", "/")} に行った` }),
      hoursBadge(fresh?.hours),
    ].filter(Boolean);
    return el("li", { className: "my-item" },
      s.photo ? el("img", { className: "thumb", src: s.photo, alt: "", loading: "lazy" }) : el("div", { className: "thumb empty", ariaHidden: "true", textContent: "🍽" }),
      el("div", { className: "body" },
        el("strong", { textContent: s.name }),
        facts.length ? el("p", { className: "facts" }, facts) : null,
        closedNote(fresh?.hours),
        el("p", { className: "meta", textContent: [s.genre, s.hotpepper?.access || s.address].filter(Boolean).join("・") }),
        e.memo && el("p", { className: "memo", textContent: e.memo })),
      // 行く前に口コミを見返せるよう、一覧と同じリンク（道順・ホットペッパー・食べログ・一休）を出す（B-037）。
      // 一覧と同じ形（写真の下まで使う帯・札のリンク）にして、スマホ幅でも4つを1行に収める（B-040）
      el("div", { className: "actions" },
        el("div", { className: "row" },
          el("button", { type: "button", className: "chip", textContent: "編集", onclick: () => openSaveDialog(s) }),
          pickButton(s)),
        el("nav", { className: "sites", ariaLabel: `${s.name}をほかのサイトで見る` }, siteLinks(s))),
    );
  }) : [el("li", { className: "empty", textContent: emptyText })]));
}

// 「行きたい」お店を共有リンクにする（ホットペッパーの店、20店まで）
async function shareMylist() {
  const ids = [...mylist.values()].filter((e) => e.status === "want" && e.shop.hotpepper).map((e) => e.shop.id).slice(0, 20);
  if (!ids.length) return toast("共有できるお店がありません（ホットペッパーに載っている店だけ共有できます）");
  const url = `${location.origin}/?ids=${encodeURIComponent(ids.join(","))}`;
  try {
    if (navigator.share) { await navigator.share({ title: "食べくらべ：行きたいお店", url }); return; }
    await navigator.clipboard.writeText(url);
    toast(`行きたいお店${ids.length}店のリンクをコピーしました`);
  } catch (err) {
    if (err?.name !== "AbortError") toast(`このリンクを送ってください：${url}`);
  }
}

// ---- マイリストの書き出し・読み込み（ほかの端末へ移す） ----
function exportMylist() {
  if (!mylist.size) return toast("マイリストが空です");
  const body = JSON.stringify({ app: "tabekurabe", kind: "mylist", version: 1, exportedAt: new Date().toISOString(), items: [...mylist.values()] }, null, 2);
  const url = URL.createObjectURL(new Blob([body], { type: "application/json" }));
  const a = el("a", { href: url, download: `tabekurabe-mylist-${todayJst()}.json` });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  toast(`${mylist.size}店を書き出しました`);
}

// 読み込むファイルは信用しない：使う項目だけを、決まった形・長さで取り出す。リンクと画像は https だけ
const URL_KEYS = new Set(["url", "photo", "coupon", "tabelog", "ikyu"]);
const safeHttps = (v) => { try { return new URL(v).protocol === "https:" ? v.slice(0, 2000) : null; } catch { return null; } };
function cleanValue(v, key, depth) {
  if (typeof v === "string") return URL_KEYS.has(key) ? safeHttps(v) : v.slice(0, 500);
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "boolean" || v === null) return v;
  if (depth >= 3 || typeof v !== "object") return null;
  if (Array.isArray(v)) return v.slice(0, 20).map((x) => cleanValue(x, "", depth + 1));
  const out = {};
  for (const [k, x] of Object.entries(v).slice(0, 40)) {
    if (k === "__proto__" || k === "constructor" || k === "prototype") continue;
    out[k] = cleanValue(x, k, depth + 1);
  }
  return out;
}
function cleanEntry(e) {
  const shop = e && typeof e === "object" ? cleanValue(e.shop, "shop", 0) : null;
  if (!shop || typeof shop.key !== "string" || !/^(hotpepper|google):[\w-]{1,100}$/.test(shop.key) || typeof shop.name !== "string" || !shop.name.trim()) return null;
  if (shop.links !== null && typeof shop.links !== "object") shop.links = null;
  shop.links ??= {};
  const time = (t) => (Number.isFinite(t) && t > 0 && t < 4102444800000 ? t : Date.now());
  const status = e.status === "visited" ? "visited" : "want";
  return {
    shop,
    status,
    memo: typeof e.memo === "string" ? e.memo.slice(0, 200) : "",
    savedAt: time(e.savedAt), updatedAt: time(e.updatedAt),
    rating: status === "visited" && Number.isInteger(e.rating) && e.rating >= 1 && e.rating <= 5 ? e.rating : null,
    visitedOn: status === "visited" && typeof e.visitedOn === "string" && /^\d{4}-\d{2}-\d{2}$/.test(e.visitedOn) ? e.visitedOn : null,
  };
}

async function importMylist(ev) {
  const file = ev.target.files?.[0];
  ev.target.value = ""; // 同じファイルをもう一度選べるように
  if (!file) return;
  if (file.size > 1_000_000) return toast("ファイルが大きすぎます（1MB まで）");
  let data;
  try { data = JSON.parse(await file.text()); } catch { return toast("読み込めませんでした（食べくらべで書き出したファイルを選んでください）"); }
  if (data?.app !== "tabekurabe" || data?.kind !== "mylist" || !Array.isArray(data.items)) return toast("食べくらべのマイリストのファイルではありません");
  let added = 0, updated = 0, skipped = 0;
  for (const raw of data.items.slice(0, MYLIST_MAX)) {
    const e = cleanEntry(raw);
    if (!e) { skipped++; continue; }
    const prev = mylist.get(e.shop.key);
    if (prev && prev.updatedAt >= e.updatedAt) continue; // 新しい方を残す
    if (!prev && mylist.size >= MYLIST_MAX) { skipped++; continue; }
    mylist.set(e.shop.key, e);
    prev ? updated++ : added++;
  }
  saveMylist();
  refreshMylist();
  toast(`読み込みました：追加 ${added}店・更新 ${updated}店${skipped ? `・読み込めなかった ${skipped}件` : ""}`);
}

function openMylist() {
  renderMylist();
  refreshMylist();
  $("mylist").showModal();
  $("mylist-title").focus();
}

// 年末年始の休みがあるかもしれない店は、店が書いた定休日の文をそのまま見せる（B-095）。一覧・マイリスト・地図・おすすめのお店で使う（B-101）
const closedNote = (hours) => hours?.note && el("p", { className: "meta", textContent: `定休日：${hours.note.replace(/^[■◆・\s]*【?定休日】?[:：\s]*(?=.)/, "")}` });

// ---- 検索結果のカード ----
function card(shop) {
  const g = shop.google, hp = shop.hotpepper;
  // いちばん知りたい「開いているか・いくらか・どれくらい遠いか」を1行に
  // ランチで探しているときは、その日に昼を開けているかと昼の値段を先に出す（ホットペッパーの「予算」は夜の区分。B-055）
  const lunch = activeFilters.has("lunch") && shop.lunch;
  const lunchPrice = activeFilters.has("lunch") && hp?.lunchBudget;
  const facts = [
    lunch && el("span", { className: `status ${lunch.open ? "open" : "closed"}`, textContent: lunch.label }),
    // 昼を開けていて今も営業中なら、緑の札が2つ並ぶだけなので営業中の札は省く
    !(lunch?.open && shop.hours?.state === "open") && hoursBadge(shop.hours),
    g?.rating != null && el("span", { className: "stars", textContent: `★${g.rating.toFixed(1)}` }),
    lunchPrice && el("span", { className: "lunch-price", textContent: `ランチ${lunchPrice}` }),
    hp?.budget && el("span", { textContent: `${activeFilters.has("lunch") ? "夜 " : ""}${hp.budget.replace(/～/g, "〜")}` }),
    g?.price && !hp?.budget && el("span", { textContent: g.price }),
    g?.openNow != null && !shop.hours && el("span", { textContent: g.openNow ? "営業中" : "営業時間外" }),
    shop.distance != null && el("span", { textContent: distanceText(shop.distance) }),
    // 人数で絞ったときは、何人まで入れるかを見せる
    $("party").value && hp?.partyCapacity && el("span", { className: "party", textContent: `宴会${hp.partyCapacity}名まで` }),
    // 駅からの近さで探しているときは、どの駅から何分かを見せる（B-069）
    ($("walk").value || $("sort").value === "walk") && hp?.walk && el("span", { className: "walk", textContent: hp.walk.label }),
  ].filter(Boolean);
  // 住所の全文より、最寄り駅からの行き方の方が役に立つ
  const where = hp?.access || shop.address;
  return el("li", { className: "card" },
    shop.photo
      ? el("img", { className: "thumb", src: shop.photo, alt: "", loading: "lazy", width: 96, height: 96 })
      : el("div", { className: "thumb empty", ariaHidden: "true", textContent: "🍽" }),
    el("div", { className: "body" },
      el("h2", { textContent: shop.name }),
      el("p", { className: "facts" }, facts),
      closedNote(shop.hours),
      el("p", { className: "meta", textContent: [shop.genre, where].filter(Boolean).join("・") }),
      hp?.features && featureTags(hp.features),
      hp?.catch && el("p", { className: "catch", textContent: hp.catch }),
    ),
    el("div", { className: "actions" }, el("div", { className: "row" }, pickButton(shop), saveButton(shop), similarButton(shop)), el("nav", { className: "sites", ariaLabel: `${shop.name}をほかのサイトで見る` }, siteLinks(shop))),
  );
}

// 満席・定休日のときの代わりに：この店の近く（500m）で、同じジャンルの店を探す
function similarButton(shop) {
  if (shop.lat == null || shop.lng == null || !shop.genreCode || anchor?.key === shop.key) return null;
  // スマホ幅では「似たお店」と短くし、候補・保存と1行に収める（候補に入れた前後で行が増減してずれないように。B-025）
  return el("button", { type: "button", className: "chip similar",
    title: `${shop.name}から500m以内で、同じジャンル（${shop.genre ?? ""}）のお店を探します`,
    onclick: () => findSimilar(shop) }, el("span", { className: "wide-only", textContent: "近くの" }), "似たお店");
}

function findSimilar(shop) {
  // 解除したときに元の検索へ戻せるよう、最初の検索条件を覚えておく
  const prev = anchor?.prev ?? { keyword: $("keyword").value, radius: $("radius").value, sort: $("sort").value, genre: $("genre").value };
  anchor = { key: shop.key, name: shop.name, lat: shop.lat, lng: shop.lng, prev };
  $("keyword").value = "";
  if ([...$("genre").options].some((o) => o.value === shop.genreCode)) $("genre").value = shop.genreCode;
  $("radius").value = "500";
  refreshSortOptions();
  $("sort").value = "distance";
  updateOptionsCount();
  renderAnchor();
  if ($("compare").open) $("compare").close();
  if ($("mylist").open) $("mylist").close();
  window.scrollTo({ top: 0, behavior: "smooth" });
  search({ collapse: true });
}

function clearAnchor({ restore = true } = {}) {
  if (!anchor) return;
  const { prev } = anchor;
  anchor = null;
  renderAnchor();
  $("genre").value = prev.genre;
  $("radius").value = prev.radius;
  updateOptionsCount();
  refreshSortOptions();
  if (!restore) return;
  $("keyword").value = prev.keyword;
  $("sort").value = prev.sort;
  refreshSortOptions();
  if (hasQuery()) search();
  else { $("results").replaceChildren(); $("summary").textContent = ""; $("view-toggle").hidden = true; renderStart(); $("start").hidden = false; }
}

function renderAnchor() {
  $("anchor").hidden = !anchor;
  $("anchor-text").textContent = anchor ? `「${anchor.name}」の近くの似たお店` : "";
}

// 店までの徒歩ルート。iPhone・iPad では Apple マップ、それ以外は Google マップで開く
const isAppleMobile = !/Android/.test(navigator.userAgent)
  && (/iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1));
function directionsUrl(shop) {
  if (shop.lat == null || shop.lng == null) return null;
  const at = `${shop.lat},${shop.lng}`;
  return isAppleMobile
    ? `https://maps.apple.com/?daddr=${at}&dirflg=w&q=${encodeURIComponent(shop.name)}`
    : `https://www.google.com/maps/dir/?api=1&destination=${at}&travelmode=walking`;
}
const directionsLink = (shop) => {
  const href = directionsUrl(shop);
  return href && el("a", { className: "route", href, target: "_blank", rel: "noopener noreferrer", textContent: "道順", title: "この店までの徒歩ルートを地図アプリで開きます" });
};

// 特徴のタグ。絞り込みに使っている条件を先に、多いときは5個まで出して残りは件数にする
function featureTags(features) {
  const on = Object.entries(features).filter(([, v]) => v).map(([k]) => k)
    .sort((a, b) => Number(!activeFilters.has(a)) - Number(!activeFilters.has(b)));
  const shown = on.slice(0, 5);
  return el("ul", { className: "tags", ariaLabel: "特徴" },
    shown.map((k) => el("li", { textContent: filterLabels[k] ?? k })),
    on.length > 5 && el("li", { className: "more-tags", textContent: `+${on.length - 5}`, title: on.slice(5).map((k) => filterLabels[k] ?? k).join("・") }));
}

function siteLinks(shop) {
  const link = (cls, label, href, isData) => href && el("a", {
    className: cls, href, target: "_blank", rel: "noopener noreferrer", textContent: label,
    title: isData ? "このアプリに情報を取り込んでいるサイトの店舗ページ" : "店名で検索した結果を開きます",
  });
  return [
    directionsLink(shop),
    link("hotpepper", "ホットペッパー", shop.hotpepper?.url, true),
    link("google", "Googleマップ", shop.google?.url, true),
    link("tabelog", "食べログ", shop.links?.tabelog),
    link("ikyu", "一休", shop.links?.ikyu),
  ];
}

// 検索中はカードの形だけ先に出し、何が起きているか分かるようにする
function showSkeleton() {
  $("results").replaceChildren(...Array.from({ length: 4 }, () => el("li", { className: "card skeleton", ariaHidden: "true" },
    el("div", { className: "thumb" }), el("div", { className: "body" }, el("span"), el("span"), el("span")))));
}

// 0件・少ないとき：条件を1つ外したら何店になるかを出し、押すとその条件だけ外して探し直す（B-058）
const RELAX_FEW = 5;
// 条件の名前（「予算〜4,000円」「子連れOK」「「ママ友」」）。key は relax の API と同じ
function conditionLabel(key) {
  const opt = (id) => $(id).selectedOptions[0]?.textContent ?? "";
  if (key === "party") return opt("party");
  if (key === "genre") return opt("genre");
  if (key === "budget_max") return `予算${opt("budget")}`;
  if (key === "budget_min") return `予算${opt("budget-min")}`;
  if (key === "walk_max") return `駅から${opt("walk")}`;
  if (key === "open_now") return $("when").value ? "その時間に営業" : "営業中";
  if (key.startsWith("filter:")) return filterLabels[key.slice(7)] ?? key.slice(7);
  if (key.startsWith("word:")) return `「${key.slice(5)}」`;
  return null;
}
// その条件のいまの値（言葉から読み替えた条件を、外された・手で変えられたら帯から消すため）
function conditionValue(key) {
  if (key === "party") return $("party").value;
  if (key === "genre") return $("genre").value;
  if (key === "budget_max") return $("budget").value;
  if (key === "budget_min") return $("budget-min").value;
  if (key === "walk_max") return $("walk").value;
  if (key.startsWith("filter:")) return activeFilters.has(key.slice(7)) ? "on" : "";
  return "";
}
function relaxLabel(key) {
  const label = conditionLabel(key);
  return label && `${label}を外す`;
}
function dropCondition(key) {
  if (key === "party") $("party").value = "";
  else if (key === "genre") $("genre").value = "";
  else if (key === "budget_max") $("budget").value = "";
  else if (key === "budget_min") $("budget-min").value = "";
  else if (key === "walk_max") $("walk").value = "";
  else if (key.startsWith("word:")) {
    const before = $("keyword").value.trim();
    $("keyword").value = before.split(/\s+/).filter((w) => w !== key.slice(5)).join(" ");
    // 言葉から読み替えた条件の帯は残す（「博多 ママ友ランチ」で「ママ友」を外しても、ランチは言葉から読んだまま）
    // 投票のタイトル（入力された言葉）からも外した言葉を除く
    if (typedKeyword?.rest === before) {
      typedKeyword.rest = $("keyword").value.trim();
      typedKeyword.typed = dropWordFromTyped(typedKeyword.typed, key.slice(5));
    }
  }
  else {
    const f = key === "open_now" ? OPEN_NOW : key.slice(7);
    activeFilters.delete(f);
    for (const c of document.querySelectorAll("#filters .chip")) if (c.dataset.key === f) c.setAttribute("aria-pressed", "false");
  }
  updateOptionsCount();
  search();
}
async function showRelax(params, seq, current) {
  let data;
  try {
    data = await api(`/api/search/relax?${params}`);
  } catch {
    return; // 件数が出せなくても、ふだんの案内（条件をすべて外す）は残っている
  }
  if (seq !== searchSeq) return; // もっと新しい検索が出ている
  // 外しても増えないものは出さない。多くなる順に3つまで
  const better = data.options.filter((o) => o.count > current && relaxLabel(o.key))
    .sort((a, b) => Number(b.more) - Number(a.more) || b.count - a.count).slice(0, 3);
  if (!better.length) return;
  const parts = () => [
    el("p", { className: "relax-title", textContent: current ? `${current}店だけでした。条件を1つ外すと：` : "条件を1つ外すと：" }),
    // 件数は「（99店 / 以上）」と折り返さないかたまりに（文字を大きくしたとき。B-067）
    el("div", { className: "row center" }, better.map((o) => el("button", { type: "button", className: "chip relax-chip", onclick: () => dropCondition(o.key) },
      relaxLabel(o.key), el("span", { className: "count", textContent: `（${o.count}${o.more ? "店以上" : "店"}）` }))))];
  // 0件なら「見つかりませんでした」の中、「条件をすべて外す」の上に。
  // 少ないときは一覧の前に（後ろだと4店のカードの下で、スクロールしないと見えなかった。「丸の内 個室 接待」4店。B-081）
  const empty = $("results").querySelector(".empty");
  if (empty) empty.lastElementChild.before(el("div", { className: "relax" }, parts()));
  else $("results").prepend(el("li", { className: "relax" }, parts()));
}
const hasConditions = () => Boolean(activeFilters.size || $("budget").value || $("budget-min").value || $("party").value || $("genre").value || $("walk").value);
// 外して試せるものがあるか：条件か、キーワードに地名のほかの言葉（「博多 ママ友」の「ママ友」）がある（B-066）
const canRelax = () => hasConditions() || $("keyword").value.trim().split(/\s+/).length > 1;

// 0件のとき：次にできることを出す
function emptyState() {
  const actions = [];
  if (activeFilters.size || $("budget").value || $("budget-min").value || $("party").value || $("when").value || $("genre").value || $("walk").value) {
    actions.push(el("button", { type: "button", className: "chip", textContent: "条件をすべて外す", onclick: () => {
      activeFilters.clear();
      $("budget").value = "";
      $("budget-min").value = "";
      $("party").value = "";
      $("walk").value = "";
      $("genre").value = "";
      $("when").value = "";
      $("when-custom").hidden = true;
      for (const c of document.querySelectorAll("#filters .chip")) c.setAttribute("aria-pressed", "false");
      updateOptionsCount();
      search();
    } }));
  }
  if ((position || anchor) && Number($("radius").value) < 3000) {
    actions.push(el("button", { type: "button", className: "chip", textContent: "範囲を3kmに広げる", onclick: () => { $("radius").value = "3000"; search(); } }));
  }
  return el("li", { className: "empty" },
    el("p", { className: "empty-title", textContent: "条件に合うお店が見つかりませんでした" }),
    // 言葉が2つ以上あれば、下に「「慰労会」を外す」が出ることがある（B-067）
    el("p", { className: "hint", textContent: actions.length ? "条件をゆるめると見つかるかもしれません"
      : $("keyword").value.trim().split(/\s+/).length > 1 ? "言葉を1つ外すか、変えて探してみてください" : "キーワードを変えて探してみてください" }),
    el("div", { className: "row center" }, actions));
}

// ---- 比較表 ----
const yn = (v) => (v === true ? "○" : v === false ? "×" : "—");
const ROWS = [
  [() => (compareAt ? `${fmtDate(compareAt)}の営業` : "今日の営業"), (s) => s.hours?.label ? `${s.hours.label}${s.hours.today && s.hours.today !== "休み" ? `（${s.hours.state === "check" ? "ふだんは " : ""}${s.hours.today}）` : ""}` : null],
  ["距離", (s) => distanceText(s.distance)],
  ["駅から", (s) => s.hotpepper?.walk?.label],
  ["アクセス", (s) => s.hotpepper?.access],
  ["予算", (s) => s.hotpepper?.budget ?? s.google?.price],
  ["平均予算", (s) => s.hotpepper?.budgetAverage],
  ["Google評価", (s) => s.google?.rating != null ? `★${s.google.rating.toFixed(1)}（${s.google.ratingCount}件）` : null],
  ["ジャンル", (s) => s.genre],
  ["定休日", (s) => s.hotpepper?.close],
  ["席数", (s) => s.hotpepper?.capacity ? `${s.hotpepper.capacity}席` : null],
  ["宴会", (s) => s.hotpepper?.partyCapacity ? `${s.hotpepper.partyCapacity}名まで` : null],
  ["個室", (s) => yn(s.hotpepper?.features?.private_room)],
  ["飲み放題", (s) => yn(s.hotpepper?.features?.free_drink)],
  ["禁煙", (s) => s.hotpepper?.nonSmoking],
  ["カード", (s) => yn(s.hotpepper?.features?.card)],
  ["23時以降", (s) => yn(s.hotpepper?.features?.midnight)],
  // ランチの有無に、その日の昼の営業時間と昼の値段を添える（B-055）
  ["ランチ", (s) => s.hotpepper?.features?.lunch !== true ? yn(s.hotpepper?.features?.lunch)
    // 一覧と同じ言い方にする。通し営業の店は「11:30〜翌2:30」だと夜中までランチに見えるので「11:30から（通し営業）」（B-060）
    : ["○", s.lunch?.label?.replace(/^ランチ /, ""), s.hotpepper?.lunchBudget].filter(Boolean).join("・")],
  ["貸切", (s) => yn(s.hotpepper?.features?.charter)],
  ["食べ放題", (s) => yn(s.hotpepper?.features?.free_food)],
  ["座敷", (s) => yn(s.hotpepper?.features?.tatami)],
  ["掘りごたつ", (s) => yn(s.hotpepper?.features?.horigotatsu)],
  ["子連れ", (s) => yn(s.hotpepper?.features?.child)],
  ["英語メニュー", (s) => yn(s.hotpepper?.features?.english)],
  ["駐車場", (s) => s.hotpepper?.parking ?? yn(s.hotpepper?.features?.parking)],
  ["バリアフリー", (s) => s.hotpepper?.barrierFree ?? yn(s.hotpepper?.features?.barrier_free)],
];

// 比較表の長い文（ホットペッパーの定休日に「12月26日から1月7日につきましてはお席時間に規定があります。NETの…」など）は
// 3行で切って「続きを読む」で開く。そのままだと表が縦に7行以上伸びて、ほかの店と比べにくかった（B-085）
const LONG_TEXT = 40;
function longText(v) {
  if (typeof v !== "string" || v.length <= LONG_TEXT) return v;
  const text = el("span", { className: "clamp", textContent: v });
  const more = el("button", { type: "button", className: "more-text", textContent: "続きを読む", ariaExpanded: "false" });
  more.addEventListener("click", () => {
    const open = text.classList.toggle("open");
    more.textContent = open ? "閉じる" : "続きを読む";
    more.setAttribute("aria-expanded", String(open));
  });
  return [text, more];
}

let compareKind = null; // shortlist（自分の候補）/ poll（投票）/ shared（共有リンク）
function openCompare(shops, { title = "候補をくらべる", shared = false, poll = null } = {}) {
  const dialog = $("compare");
  compareKind = poll ? "poll" : shared ? "shared" : "shortlist";
  if (poll) saveMyPolls(rememberPoll(myPolls(), poll, shops));
  showNewYearNote($("compare-newyear"), compareAt);
  $("compare-title").textContent = title;
  renderVoter(poll);
  renderPollExtras(poll);
  const leader = poll ? Math.max(0, ...Object.values(poll.tally)) : 0;
  const head = el("tr", {}, el("th", { scope: "col", className: "corner" }),
    shops.map((s) => el("th", { scope: "col" },
      s.photo && el("img", { src: s.photo, alt: "", loading: "lazy" }),
      el("span", { className: "shop-name", textContent: s.name }),
      poll && suggestedBy(poll, s),
      shared ? null : el("button", { type: "button", className: "remove", textContent: "外す", onclick: () => {
        shortlist.delete(s.key);
        saveShortlist();
        shortlist.size ? openCompare(shops.filter((x) => x.key !== s.key)) : dialog.close();
      } }),
    )));
  const body = ROWS
    .filter(([, get]) => shops.some((s) => { const v = get(s); return v && v !== "—"; }))
    .map(([label, get]) => {
      const name = typeof label === "function" ? label() : label;
      const best = bestKeys(name, shops);
      return el("tr", {}, el("th", { scope: "row", textContent: name }),
        shops.map((s) => {
          const v = get(s) || "—";
          const cls = [v === "○" ? "yes" : v === "×" ? "no" : "", best.has(s.key) ? "best" : ""].filter(Boolean).join(" ");
          const td = el("td", { className: cls, title: best.has(s.key) ? "候補の中でいちばん" : "" }, longText(v));
          // 「いちばん」の判子（安・近・広・大・良）。CSS が data-hanko を朱の丸枠で表示する
          if (best.has(s.key)) td.dataset.hanko = BEST[name].hanko;
          return td;
        }));
    });
  const links = el("tr", {}, el("th", { scope: "row", textContent: "詳しく見る" }),
    shops.map((s) => el("td", {}, el("div", { className: "links" }, siteLinks(s),
      // クーポンの有無は API から分からないため「確認」とする
      s.hotpepper?.coupon && el("a", { className: "hotpepper", href: s.hotpepper.coupon, target: "_blank", rel: "noopener noreferrer", textContent: "クーポンを確認" })))));
  const votes = poll && el("tr", { className: "vote-row" }, el("th", { scope: "row", textContent: "投票" }),
    shops.map((s) => {
      const n = poll.tally[s.id] ?? 0;
      const mine = poll.myVote === s.id;
      const btn = el("button", { type: "button", className: "vote", disabled: Boolean(poll.decided) },
        ...(poll.decided ? [`${n}票`] : [el("span", { className: "count", textContent: mine ? "✓ 投票済み" : "ここがいい" }), el("span", { className: "count", textContent: `（${n}票）` })]));
      btn.setAttribute("aria-pressed", String(mine));
      btn.dataset.place = `vote:${s.id}`;
      btn.addEventListener("click", () => castVote(poll, s.id));
      const names = poll.voters.filter((v) => v.shopId === s.id).map((v) => v.name).join("、");
      const cls = poll.decided ? (poll.decided === s.id ? "chosen" : "") : n && n === leader ? "lead" : "";
      return el("td", { className: cls }, btn, names && el("small", { className: "voters", textContent: names }));
    }));
  // 幹事（投票を作った人）だけに出す：この店に決定／決定を取り消す
  const decide = poll?.isOwner && el("tr", { className: "decide-row" }, el("th", { scope: "row", textContent: "幹事" }),
    shops.map((s) => el("td", { className: poll.decided === s.id ? "chosen" : "" },
      poll.decided === s.id
        ? el("button", { type: "button", className: "chip", textContent: "決定を取り消す", onclick: () => decideShop(poll, null) })
        : el("button", { type: "button", className: "decide", onclick: () => decideShop(poll, s.id) }, "この店に", el("span", { className: "count", textContent: "決定" })))));
  $("compare-table").replaceChildren(el("thead", {}, head), el("tbody", {}, votes, decide, body, links));
  // 投票ページでは「共有」でこのページのリンクを送る。共有リンク（?ids=）を開いた人には出さない
  $("compare-share").hidden = shared && !poll;
  // 自分の候補をくらべているときは、下の帯と同じ「投票で決める」（「共有」だと何が起きるか分からない。B-065）
  $("compare-share").textContent = compareKind === "poll" ? "共有" : "投票で決める";
  if (!dialog.open) {
    dialog.showModal();
    // Safari は最初のボタンに選択を移して枠線を出すため、見出しに移す（読み上げも見出しから始まる）
    $("compare-title").focus();
  }
}

// 候補は保存した時点の情報なので、開くたびに最新の営業状態などを取り直す
// 比較表で「いちばん」の店（安い・近い・広い・評価が高い）。全店が同じ値なら印を付けない
let compareAt = null; // 比較表の営業状態をこの日時（日本時間）で見る
// 年末年始（12/31〜1/3）を見ているときの一言。定休日の欄に年末年始を書いていない店は、
// ふだんの営業時間で「営業時間内」と出るため（B-101）。at がなければ今日で見る
function showNewYearNote(box, at) {
  box.hidden = !isNewYear((at ?? jstToday()).slice(0, 10));
}
const BEST = {
  "予算": { hanko: "安", pick: Math.min, get: (s) => s.hotpepper?.budgetMax },
  "距離": { hanko: "近", pick: Math.min, get: (s) => s.distance },
  "駅から": { hanko: "近", pick: Math.min, get: (s) => s.hotpepper?.walk?.minutes },
  "席数": { hanko: "広", pick: Math.max, get: (s) => s.hotpepper?.capacity },
  "宴会": { hanko: "大", pick: Math.max, get: (s) => s.hotpepper?.partyCapacity },
  "Google評価": { hanko: "良", pick: Math.max, get: (s) => s.google?.rating },
};
function bestKeys(row, shops) {
  const rule = BEST[row];
  if (!rule || shops.length < 2) return new Set();
  const values = shops.map((s) => [s.key, rule.get(s)]).filter(([, v]) => typeof v === "number" && Number.isFinite(v));
  if (values.length < 2) return new Set();
  const best = rule.pick(...values.map(([, v]) => v));
  const keys = values.filter(([, v]) => v === best).map(([k]) => k);
  return keys.length === values.length ? new Set() : new Set(keys);
}

async function compareShortlist() {
  // まず保存した情報（今の営業状態）で開き、取り直せたら指定した日時の営業状態にする
  compareAt = null;
  const at = currentAt();
  const shops = [...shortlist.values()];
  openCompare(shops);
  const ids = shops.filter((s) => s.hotpepper).map((s) => s.id);
  if (!ids.length) return;
  try {
    const data = await api(`/api/search?ids=${encodeURIComponent(ids.join(","))}${at ? `&at=${encodeURIComponent(at)}` : ""}`);
    const fresh = new Map(data.results.map((r) => [r.id, r]));
    const updated = shops.map((s) => (fresh.has(s.id) ? { ...fresh.get(s.id), key: s.key, distance: s.distance } : s));
    if ($("compare").open && compareKind === "shortlist") { compareAt = at; openCompare(updated); }
  } catch { /* 取り直せなくても保存した情報で比べられる */ }
}

// ---- 投票 ----
const VOTER_KEY = "tabekurabe.voter", NAME_KEY = "tabekurabe.name";
const voterToken = (() => {
  let t = storage.get(VOTER_KEY);
  if (!/^[a-f0-9]{32}$/.test(t ?? "")) { t = crypto.randomUUID().replaceAll("-", ""); storage.set(VOTER_KEY, t); }
  return t;
})();

// 「2026-12-19T19:00」→「12/19(土) 19:00」
const fmtDate = (d) => new Date(`${d}:00+09:00`).toLocaleString("ja-JP", { month: "numeric", day: "numeric", weekday: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Tokyo" });
// 回答のしめきり（B-048）：「2026-12-12」→「12/12(土)」。今日（日本時間）から何日後か
const fmtDay = (d) => new Date(`${d}T12:00:00+09:00`).toLocaleDateString("ja-JP", { month: "numeric", day: "numeric", weekday: "short", timeZone: "Asia/Tokyo" });
const jstToday = () => new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);
const addDays = (day, n) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const daysUntil = (day) => Math.round((Date.parse(`${day}T12:00:00Z`) - Date.parse(`${jstToday()}T12:00:00Z`)) / 86400000);
function deadlineText(poll) {
  if (!poll?.deadline) return "";
  if (poll.pastDeadline) return `回答のしめきり（${fmtDay(poll.deadline)}）を過ぎました`;
  const n = daysUntil(poll.deadline);
  return `回答は${fmtDay(poll.deadline)}まで${n <= 0 ? "（今日まで）" : `（あと${n}日）`}`;
}

// 何人が答えたか（B-059）。参加する人数を決めていれば「8人中3人が回答」、日程があれば内訳も
function answeredText(poll) {
  const detail = poll.dates?.length ? `お店 ${poll.voters.length}人・日程 ${poll.answerers ?? 0}人` : "";
  if (!poll.headcount) return detail ? `${detail}が回答` : `${poll.voters.length}人が投票`;
  return `${poll.headcount}人中${poll.respondents ?? 0}人が回答${detail ? `（${detail}）` : ""}`;
}
// 参加する人数より名前が少ない（名前が一部だけ）か。「あと5人」と「まだの2人」が食い違って見えないように言い分ける
const partialMembers = (poll) => Boolean(poll?.headcount && poll.members?.length && poll.members.length < poll.headcount);
// 催促の文で呼ぶときの名前（「さん」などが付いていなければ「さん」を付ける）（B-074）
const withSan = (n) => (/(さん|くん|君|ちゃん|様|さま|氏)$/u.test(n) ? n : `${n}さん`);
const headcountOptions = () => [el("option", { value: "", textContent: "決めない" }),
  ...Array.from({ length: 49 }, (_, i) => el("option", { value: String(i + 2), textContent: `${i + 2}人` }))];

function decisionText(poll) {
  const chosen = poll?.decided && pollShops.find((s) => s.id === poll.decided);
  const parts = [poll?.decidedDate && fmtDate(poll.decidedDate), chosen && `「${chosen.name}」`].filter(Boolean);
  return parts.length ? { text: `${parts.join("・")}に決まりました`, chosen } : null;
}

// LINE で送る文面。決まる前は「何をしてほしいか」、決まった後は案内（日時・お店・行き方）にする（B-004）
function pollMessage(poll) {
  const decision = decisionText(poll);
  if (!decision) {
    const ask = poll.dates?.length ? "どのお店がいいか投票し、日程に ○△× で答えてください" : "どのお店がいいか投票してください";
    return [`【${poll.title}】`, ask, poll.canTellNeeds && "食べられない物がある人は、同じページで幹事に伝えられます", poll.deadline && `回答のしめきり：${fmtDay(poll.deadline)}`, location.href].filter(Boolean).join("\n");
  }
  const shop = decision.chosen;
  return [
    `【${poll.title}】が決まりました`,
    poll.decidedDate ? `日時：${fmtDate(poll.decidedDate)}` : (poll.dates?.length && "日時：まだ決まっていません"),
    shop ? `お店：${shop.name}` : "お店：まだ決まっていません",
    shop && (shop.hotpepper?.access || shop.address) && `行き方：${shop.hotpepper?.access || shop.address}`,
    shop?.hotpepper?.url && `お店のページ：${shop.hotpepper.url}`,
    `詳しく・地図：${location.href}`,
  ].filter(Boolean).join("\n");
}

// ---- 幹事の「いまの結果」：1位の店・いちばん都合がよい日をまとめて見せ、1回で決められるようにする（B-046） ----
// 決まりごと（1位・同点・目安）は poll-standing.js
const shopNameOf = (id) => pollShops.find((s) => s.id === id)?.name ?? "このお店";
const standingOf = (poll) => pollStanding(poll, { shopName: shopNameOf, fmtDate });

// 同点のものから幹事が選んだ店・日程（B-072）。「更新」などで描き直しても残す。別の投票を開いたら忘れる
let tiePicks = { pollId: null };
function picksFor(poll) {
  if (tiePicks.pollId !== poll.id) tiePicks = { pollId: poll.id };
  return tiePicks;
}

// 同点の候補を、それぞれの数つきで並べて1つ選ぶ欄。日程は目安（×が少ない → ○が多い）の日を選んでおく
function tieChooser(poll, kind, p) {
  const picks = picksFor(poll);
  const picked = tiePick(p, picks[kind]);
  return el("fieldset", { className: "plan-tie" },
    el("legend", { textContent: kind === "shop" ? "お店が同点です。1つ選んでください" : "日程が同じくらいです。1つ選んでください" }),
    p.tied.map((t) => {
      const shop = kind === "shop" && pollShops.find((s) => s.id === t.value);
      const hint = p.suggest?.value === t.value ? `目安：${p.suggest.reason}` : shop?.hotpepper?.budget;
      return el("label", {}, el("input", { type: "radio", name: `tie-${kind}`, value: t.value, checked: t.value === picked, onchange: () => { picks[kind] = t.value; } }),
        el("span", {}, el("strong", { textContent: t.label }), " ", el("span", { className: "counts", textContent: t.detail }),
          hint && el("small", { textContent: hint })));
    }));
}

// 途中経過の LINE の文面：まだの人に答えてもらうため、いまの結果とリンクを送る
function progressMessage(poll, standing) {
  const left = remaining(poll);
  const answered = answeredText(poll) + (left ? `・あと${left}人` : "");
  const days = poll.deadline && !poll.pastDeadline ? daysUntil(poll.deadline) : null;
  // 名前を入れていれば、まだの人を名前で呼ぶ（B-074）。名前が人数より少なければ、分かっている人だけだと添える
  const who = poll.pending?.length ? `まだの人${partialMembers(poll) ? "（名前が分かっている人）" : ""}：${poll.pending.map(withSan).join("・")}` : null;
  const ask = !poll.deadline ? "まだの人は、ここから答えてください"
    : poll.pastDeadline ? "しめきりを過ぎました。まだの人は、すぐに答えてください"
    : days <= 1 ? `しめきりは${days <= 0 ? "今日" : "明日"}（${fmtDay(poll.deadline)}）です。まだの人は、ここから答えてください`
    : `まだの人は、${fmtDay(poll.deadline)}までに ここから答えてください`;
  // 途中で足されたお店は、もう投票した人が気づかないので知らせる（B-073）
  const added = (poll.suggestions ?? []).map((s) => `「${shopNameOf(s.shopId)}」（${withSan(s.name)}のおすすめ）`).join("");
  return [`【${poll.title}】途中経過（${answered}）`, added && `足されたお店：${added}`, `お店：${standing.shop.text}`, standing.date && `日程：${standing.date.text}`,
    who, ask, location.href].filter(Boolean).join("\n");
}

function renderPollPlan(poll) {
  const box = $("poll-plan");
  const open = poll && !poll.decided || (poll?.dates?.length && !poll.decidedDate);
  const anyAnswer = poll && (poll.voters.length || poll.answerers);
  // しめきりを決めていれば、まだ誰も答えていなくても出す（しめきりを変える・前日に催促するため。B-054）
  box.hidden = !(poll?.isOwner && open && (anyAnswer || poll.deadline || poll.headcount || poll.members?.length));
  if (box.hidden) return;
  const standing = standingOf(poll);
  // まだ決まっていないものすべてに1位か同点の候補があるときだけ、まとめて決められる（同点は下の欄で1つ選ぶ。B-072）
  const ready = canDecide(standing);
  const line = (label, p) => el("li", { className: p.decided ? "done" : p.lead ? "lead" : "" }, el("strong", { textContent: label }), el("span", { textContent: p.text }));
  // しめきりを過ぎたら、決めどきだと分かるように見出しと枠を変える（B-048）
  const due = Boolean(poll.pastDeadline);
  // しめきりの前日・当日は、まだの人への催促（途中経過の LINE）を勧める（B-054）
  const left = poll.deadline && !due ? daysUntil(poll.deadline) : null;
  const soon = left != null && left <= 1;
  // まだ誰も答えていなければ、途中経過ではなく最初の案内（しめきり入り）を送り直す
  const sendLabel = anyAnswer ? "途中経過をLINEで送る" : "LINEでもう一度送る";
  // 参加する人数を決めていれば、何人中何人が答えたか・あと何人か。全員が答えたら決めどき（B-059）
  const rest = remaining(poll);
  const allIn = rest === 0;
  box.classList.toggle("due", due || allIn);
  const resultFirst = decideFirst({ anyAnswer, due, allIn });
  const editors = [deadlineEditor(poll, due), headcountEditor(poll), membersEditor(poll)];
  const rows = [["お店", "shop", standing.shop], ["日程", "date", standing.date]].filter(([, , p]) => p);
  const choose = (p) => ready && p.tied;
  box.replaceChildren(...[
    el("h3", { textContent: allIn ? "全員が答えました。いまの結果で決めましょう"
      : due ? (anyAnswer ? "しめきりを過ぎました。いまの結果で決めましょう" : "しめきりを過ぎました。まだ回答がありません") : "いまの結果" }),
    poll.headcount && el("div", { className: "plan-count" },
      el("p", { textContent: allIn ? `${poll.headcount}人中${poll.respondents}人が回答しました` : `${poll.headcount}人中${poll.respondents ?? 0}人が回答・あと${rest}人` }),
      el("progress", { max: poll.headcount, value: Math.min(poll.respondents ?? 0, poll.headcount), ariaLabel: "回答した人の割合" })),
    ...(resultFirst ? [] : editors),
    soon && !allIn && el("p", { className: "plan-remind", textContent: `しめきりは${left <= 0 ? "今日" : "明日"}です。まだの${poll.pending?.length && !partialMembers(poll) ? `${poll.pending.length}人（${poll.pending.join("・")}）` : rest ? `${rest}人${poll.pending?.length ? `（${poll.pending.join("・")}など）` : ""}` : "人"}に「${sendLabel}」で知らせましょう` }),
    due && !anyAnswer && el("p", { className: "hint", textContent: "「しめきりを延ばす」で日を決め直し、もう一度みんなに送りましょう" }),
    anyAnswer && el("ul", {}, ...rows.filter(([, , p]) => !choose(p)).map(([label, , p]) => line(label, p))),
    ...(anyAnswer ? rows.filter(([, , p]) => choose(p)).map(([, kind, p]) => tieChooser(poll, kind, p)) : []),
    el("div", { className: "plan-actions" }, ...[
      anyAnswer && ready && el("button", { type: "button", className: "decide", textContent: "この内容で決める", onclick: () => decideAll(poll, standing) }),
      // まだ誰も答えていなくて、しめきりも近くなければ、上の「LINEで送る」と並べない（まだ1回も送っていないのに「もう一度」になるため。B-057）
      (anyAnswer || soon || due) && el("a", { className: soon || (due && !anyAnswer) ? "chip line" : "chip", target: "_blank", rel: "noopener noreferrer", textContent: sendLabel,
        href: `https://line.me/R/share?text=${encodeURIComponent(anyAnswer ? progressMessage(poll, standing) : pollMessage(poll))}` }),
    ].filter(Boolean)),
    anyAnswer && !ready && el("p", { className: "hint", textContent: "まとめて決められないものは、下の「この店に決定」「この日に決定」で選べます" }),
    ...(resultFirst ? editors : []),
  ].filter(Boolean));
}

// 幹事が、あとからしめきりを変える・延ばす・なくす（B-054）。ふだんは1行の文と札、押すと選ぶ欄になる
function deadlineEditor(poll, due) {
  const wrap = el("div", { className: "plan-deadline" });
  const label = !poll.deadline ? "しめきりを決める" : due ? "しめきりを延ばす" : "しめきりを変える";
  const show = () => wrap.replaceChildren(
    el("span", { className: "hint", textContent: poll.deadline ? deadlineText(poll) : "回答のしめきり：決めていません" }),
    el("button", { type: "button", className: "chip", textContent: label, onclick: edit }));
  function edit() {
    const select = el("select", { ariaLabel: "回答のしめきり" }, ...deadlineOptions(deadlineChoices(poll.dates?.[0]?.slice(0, 10), poll.deadline)));
    // いまのしめきりが過ぎていれば、いちばん近い日（明日など）を選んでおく
    select.value = poll.deadline && [...select.options].some((o) => o.value === poll.deadline) ? poll.deadline : select.options[1]?.value ?? "";
    wrap.replaceChildren(el("label", { className: "plan-deadline-edit" }, "回答のしめきり", select),
      el("button", { type: "button", className: "chip decide", textContent: "保存", onclick: () => saveDeadline(poll, select.value || null) }),
      el("button", { type: "button", className: "chip", textContent: "やめる", onclick: show }));
    select.focus();
  }
  show();
  return wrap;
}

// 幹事が、あとから参加する人数を決める・変える・なくす（B-059）。しめきりの行と同じ形
function headcountEditor(poll) {
  const wrap = el("div", { className: "plan-deadline" });
  const show = () => wrap.replaceChildren(
    el("span", { className: "hint", textContent: poll.headcount ? `参加する人数：${poll.headcount}人` : "参加する人数：決めていません" }),
    el("button", { type: "button", className: "chip", textContent: poll.headcount ? "人数を変える" : "人数を決める", onclick: edit }));
  function edit() {
    const select = el("select", { ariaLabel: "参加する人数（あなたを含む）" }, ...headcountOptions());
    // 決めていなければ、いま答えている人数＋1人（幹事）から選びはじめる
    select.value = String(poll.headcount ?? Math.min(50, Math.max(2, (poll.respondents ?? 0) + 1)));
    wrap.replaceChildren(el("label", { className: "plan-deadline-edit" }, "参加する人数", select),
      el("button", { type: "button", className: "chip decide", textContent: "保存", onclick: () => saveHeadcount(poll, select.value ? Number(select.value) : null) }),
      el("button", { type: "button", className: "chip", textContent: "やめる", onclick: show }));
    select.focus();
  }
  show();
  return wrap;
}

// 幹事が、参加する人の名前を入れる（任意）。答えた名前と照らして「まだ：たなか・すずき」を出す（B-074）。
// 名前は幹事の画面にだけ出る（サーバーも幹事にだけ返す）。催促の LINE の文には、幹事が送るときだけ入る
function membersEditor(poll) {
  const wrap = el("div", { className: "plan-deadline plan-members" });
  const members = poll.members ?? [];
  const show = () => wrap.replaceChildren(...[
    members.length
      ? el("p", { className: poll.pending?.length ? "plan-pending" : "hint", textContent: poll.pending?.length
        ? `${partialMembers(poll) ? `名前を入れた${members.length}人のうち、まだ` : "まだ答えていない人"}：${poll.pending.join("・")}（${poll.pending.length}人）`
        : `名前を入れた${members.length}人が全員答えました` })
      : el("span", { className: "hint", textContent: "名前を入れると、まだ答えていない人が分かります" }),
    poll.unlisted?.length && el("p", { className: "hint", textContent: `名前にない回答：${poll.unlisted.join("・")}（呼び名がちがうときは、名前を直してください）` }),
    el("button", { type: "button", className: "chip", textContent: members.length ? "名前を直す" : "参加する人の名前を入れる", onclick: edit }),
  ].filter(Boolean));
  function edit() {
    // はじめは、もう答えた人の名前を入れておく（足りない人を足すだけにする）
    const answered = [...new Set([...poll.voters.map((v) => v.name), ...(poll.schedule ?? []).flatMap((d) => [...d.yes, ...d.maybe, ...d.no])])];
    const area = el("textarea", { rows: 3, ariaLabel: "参加する人の名前", placeholder: "さとう たなか すずき",
      value: (members.length ? members : answered).join("\n") });
    wrap.replaceChildren(el("label", { className: "plan-members-edit" },
      el("span", { textContent: "参加する人の名前（1行に1人・あなたにだけ見えます）" }), area),
    el("button", { type: "button", className: "chip decide", textContent: "保存", onclick: () => saveMembers(poll, parseMembers(area.value)) }),
    el("button", { type: "button", className: "chip", textContent: "やめる", onclick: show }));
    area.focus();
  }
  show();
  return wrap;
}

async function saveMembers(poll, members) {
  const next = members.length ? members : null;
  if (JSON.stringify(next) === JSON.stringify(poll.members ?? null)) return renderPollPlan(poll);
  try {
    currentPoll = await api(`/api/polls/${encodeURIComponent(poll.id)}/members`, { method: "PUT", body: { voter: voterToken, members: next } });
    showPoll();
    toast(next ? `${next.length}人の名前を入れました` : "名前をなくしました");
  } catch (e) {
    toast(e.message);
  }
}

async function saveHeadcount(poll, headcount) {
  if (headcount === (poll.headcount ?? null)) return renderPollPlan(poll);
  try {
    currentPoll = await api(`/api/polls/${encodeURIComponent(poll.id)}/headcount`, { method: "PUT", body: { voter: voterToken, headcount } });
    showPoll();
    toast(headcount ? `参加する人数を${headcount}人にしました` : "参加する人数をなくしました");
  } catch (e) {
    toast(e.message);
  }
}

async function saveDeadline(poll, deadline) {
  if (deadline === (poll.deadline ?? null)) return renderPollPlan(poll);
  try {
    currentPoll = await api(`/api/polls/${encodeURIComponent(poll.id)}/deadline`, { method: "PUT", body: { voter: voterToken, deadline } });
    showPoll();
    toast(deadline ? `しめきりを${fmtDay(deadline)}にしました。LINEでみんなに知らせましょう` : "しめきりをなくしました");
  } catch (e) {
    toast(e.message);
  }
}

// 1位の店と、いちばん都合がよい日を1回で決める（確認も1回）。同点のものは選ばれている候補にする（B-072）
async function decideAll(poll, standing) {
  const { body: choice, missing } = decisionFrom(standing, Object.fromEntries(["shop", "date"].map((kind) =>
    [kind, $("poll-plan").querySelector(`input[name="tie-${kind}"]:checked`)?.value])));
  if (missing.length) {
    $("poll-plan").querySelector(`input[name="tie-${missing[0]}"]`)?.focus();
    return toast(`${missing.map((k) => (k === "shop" ? "お店" : "日程")).join("と")}を1つ選んでください`);
  }
  const body = { voter: voterToken, ...choice };
  const what = [body.date && fmtDate(body.date), body.shopId && `「${pollShops.find((s) => s.id === body.shopId)?.name ?? "このお店"}」`].filter(Boolean).join("・");
  if (!window.confirm(`${what}に決定しますか？（決定すると投票・回答は締め切られます）`)) return;
  try {
    currentPoll = await api(`/api/polls/${encodeURIComponent(poll.id)}/decision`, { method: "PUT", body });
    if (body.date) await loadPollShops(); // 決めた日の営業状態に切り替える
    showPoll();
    showPollNotice();
    showAnnounce();
    toast("決定しました。「LINEで案内」でみんなに知らせましょう");
  } catch (e) {
    toast(e.message);
  }
}

// 決めたあと、次に押す「LINEで案内」を見える所に出す（B-103）
function showAnnounce() {
  $("compare").scrollTop = 0;
  $("line-share").focus({ preventScroll: true });
}

async function copyPollMessage(poll) {
  const text = pollMessage(poll);
  try { await navigator.clipboard.writeText(text); toast("案内文をコピーしました"); } catch { toast(text); }
}

function renderVoter(poll) {
  $("voter").hidden = !poll;
  const decision = decisionText(poll);
  $("decided").hidden = !decision;
  if (decision) {
    const canCalendar = poll.decidedDate && decision.chosen;
    $("decided").replaceChildren(...[el("span", { textContent: decision.text }),
      canCalendar && el("button", { type: "button", className: "chip", textContent: "📅 カレンダーに追加", onclick: () => downloadIcs(poll, decision.chosen) }),
      decision.chosen && el("button", { type: "button", className: "chip", textContent: "💴 割り勘", onclick: () => openSplit(poll) }),
      el("button", { type: "button", className: "chip", textContent: "📋 案内文をコピー", onclick: () => copyPollMessage(poll) }),
      needsButton(poll)].filter(Boolean));
  }
  renderSchedule(poll);
  renderPollPlan(poll);
  if (!poll) return;
  // 受け取った人が何をすればいいか（B-007）。決まる前で、まだお店に投票していない間だけ出す
  const steps = ["名前を入れる", poll.dates?.length && "日程に ○△× で答える", "行きたいお店の「ここがいい」を押す"].filter(Boolean);
  // 幹事はしめきり後は「いまの結果」で決める番なので、手順の案内は出さない（いまの結果をすぐ下に見せる）
  $("poll-howto").hidden = Boolean(decision || poll.myVote || (poll.isOwner && poll.pastDeadline));
  // 手順ごとに1かたまりにし、「答え / る」のように手順の途中で折り返さない（B-026）
  const by = poll.deadline && !poll.pastDeadline ? `（${fmtDay(poll.deadline)}までに）` : "";
  $("poll-howto").replaceChildren(poll.isOwner ? "「LINEで送る」でみんなに送りましょう。あなたも投票できます：" : `やること${by}：`,
    ...steps.map((t, i) => el("span", { className: "step" }, `${"①②③"[i]} `,
      // 1行に入りきらない大きさの文字でも「ここがい / い」と割れないように（B-097）
      ...t.split(/(「[^」]*」を?)/).filter(Boolean).map((part) => el("span", { className: "chunk", textContent: part })))));
  $("line-share").href = `https://line.me/R/share?text=${encodeURIComponent(pollMessage(poll))}`;
  // 送るのは幹事の役目。受け取った人には目立たせず、何のボタンか分かる言葉にする（B-022）
  $("line-share").classList.toggle("line", Boolean(poll.isOwner));
  $("line-share").textContent = poll.isOwner ? (decision ? "LINEで案内" : "LINEで送る") : "LINEでほかの人にも送る";
  if (!$("voter-name").value) $("voter-name").value = storage.get(NAME_KEY) ?? "";
  // 日程だけ答えた人がいると「0人が投票」と「日程（1人が回答）」が食い違って見えるので、分けて書く（B-035）
  const answered = answeredText(poll);
  // 「2027/1/8まで」だけだと回答のしめきりに見える（実際はページの有効期限）ので、しめきりがあればそれを、なければ「ページは〜まで」と書く（B-048）
  // 幹事は「いまの結果」の中にしめきりと「しめきりを変える」があるので、上の行は回答数だけにする（2か所に出さない。B-062）
  const planShowsDeadline = poll.isOwner && poll.deadline && !$("poll-plan").hidden;
  const until = decision || planShowsDeadline ? "" : poll.deadline ? deadlineText(poll) : `ページは${new Date(poll.expiresAt).toLocaleDateString("ja-JP")}まで`;
  // 文字を大きくしたとき「日程 0 / 人）」と折り返さないよう、かっこ・中点の前後でかたまりにする（B-097）。
  // 後読み (?<= は使わない（古い iPhone の Safari では、app.js 全体が読み込めなくなる）
  $("poll-info").replaceChildren(...[answered, until].filter(Boolean).join("・").match(/（?[^・（]+・?/g).map((t) => el("span", { className: "chunk", textContent: t })));
}

// つながらないとき、ブラウザの英語のエラー（Safari は「Load failed」）がそのまま画面に出ていた（B-079）
const OFFLINE_MESSAGE = "通信できませんでした。電波のよい所で、もう一度お試しください";
async function api(path, { method = "GET", body } = {}) {
  let res;
  try {
    res = await fetch(path, {
      method,
      headers: { "X-Voter-Token": voterToken, ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body && JSON.stringify(body),
    });
  } catch (err) {
    throw new Error(OFFLINE_MESSAGE, { cause: err });
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error ?? `エラーが発生しました（${res.status}）`), { status: res.status });
  return data;
}

let currentPoll = null;
let pollShops = [];

// 押したボタンを、描き直したあとも画面の同じ所に置く（B-082・B-086）。
// iPhone の Safari には描き直しで見ている所を保つ仕組み（scroll anchoring）がなく、答えるたびに表が描き直されると
// 位置が上下にずれ、名前を入れたまま押したときはキーボードが閉じてさらに大きくずれて、続けて押した ○△× が外れていた
let place = null; // { key, top, until }
const placed = (key) => $("compare").querySelector(`[data-place="${CSS.escape(key)}"]`);
function holdPlace(key) {
  if (place?.key === key && Date.now() <= place.until) return; // 指が触れたときに覚えた位置を使う
  const b = placed(key);
  place = b ? { key, top: b.getBoundingClientRect().top, until: Date.now() + 2000 } : null;
}
function restorePlace() {
  if (!place || Date.now() > place.until || !$("compare").open) return;
  const b = placed(place.key);
  if (b) $("compare").scrollTop += b.getBoundingClientRect().top - place.top;
}

// 指が触れた時点で覚える（Safari は触れた時点で名前の欄が外れてキーボードが閉じ始め、click のときにはもう動いている）
$("compare").addEventListener("pointerdown", (e) => {
  const b = e.target.closest?.("[data-place]");
  if (b) { place = null; holdPlace(b.dataset.place); }
}, true);

async function castVote(poll, shopId) {
  const name = $("voter-name").value.trim();
  if (!name) { place = null; $("voter-name").focus(); return toast("先に名前を入れてください"); }
  storage.set(NAME_KEY, name);
  holdPlace(`vote:${shopId}`);
  try {
    const undo = poll.myVote === shopId;
    currentPoll = await api(`/api/polls/${encodeURIComponent(poll.id)}/vote`, {
      method: undo ? "DELETE" : "PUT",
      body: undo ? { voter: voterToken } : { voter: voterToken, name, shopId },
    });
    showPoll();
    toast(undo ? "投票を取り消しました" : "投票しました");
  } catch (e) {
    place = null;
    // 見ている間に店が外された（おすすめの取り下げ）・決まったときは、いまの投票を出し直す（B-073）
    if (e.status === 400 || e.status === 409) await refreshPoll();
    toast(e.message);
  }
}

async function decideShop(poll, shopId) {
  const name = pollShops.find((s) => s.id === shopId)?.name;
  if (shopId && !window.confirm(`${name ? `「${name}」` : "このお店"}に決定しますか？（決定すると投票は締め切られます）`)) return;
  try {
    currentPoll = await api(`/api/polls/${encodeURIComponent(poll.id)}/decision`, { method: "PUT", body: { voter: voterToken, shopId } });
    showPoll();
    showPollNotice();
    if (shopId && (!currentPoll.dates?.length || currentPoll.decidedDate)) showAnnounce();
    toast(shopId ? "お店を決定しました。投票は締め切られます" : "決定を取り消しました");
  } catch (e) {
    toast(e.message);
  }
}

// 投票ページでは、検索して比較表を閉じても投票に戻れるよう、上に案内を出したままにする
function showPollNotice() {
  const decision = decisionText(currentPoll);
  $("poll-bar").hidden = false;
  $("poll-bar").replaceChildren(decision ? `「${currentPoll.title}」：${decision.text}。` : `「${currentPoll.title}」の投票ページです。`,
    el("button", { type: "button", className: "chip", textContent: decision ? "結果を見る" : "投票を開く", onclick: refreshPoll }));
}

// ---- 候補の追加（幹事）・ひとこと ----
// 幹事の「候補」（この端末の候補リスト）のうち、まだ投票にない店
const shopsToAdd = (poll) => [...shortlist.values()].filter((s) => s.hotpepper && !poll.ids.includes(s.id));

function renderPollExtras(poll) {
  const box = $("add-shops");
  const canAdd = poll?.isOwner && !poll.decided && poll.ids.length < MAX_SHORTLIST;
  const extra = canAdd ? shopsToAdd(poll).slice(0, MAX_SHORTLIST - poll.ids.length) : [];
  box.hidden = !extra.length;
  if (extra.length) {
    box.replaceChildren(el("button", { type: "button", className: "chip", textContent: `＋ 候補の${extra.length}店を投票に追加`,
      title: extra.map((s) => s.name).join("、"), onclick: () => addShops(poll, extra) }));
  }
  renderNeeds(poll);
  renderSuggest(poll);
  $("comments").hidden = !poll;
  if (!poll) return;
  $("comments-title").textContent = `ひとこと（${poll.comments.length}）`;
  $("to-comments").textContent = `💬 ひとこと（${poll.comments.length}）`;
  $("comment-list").replaceChildren(...(poll.comments.length
    ? poll.comments.map((c) => el("li", { className: c.me ? "mine" : "" }, el("strong", { textContent: c.name }), c.text))
    : [el("li", { className: "empty", textContent: "遅れる連絡などを、みんなに伝えられます" })]));
  const mine = poll.comments.find((c) => c.me);
  if (document.activeElement !== $("comment-text")) $("comment-text").value = mine?.text ?? "";
}

async function addShops(poll, shops) {
  try {
    currentPoll = await api(`/api/polls/${encodeURIComponent(poll.id)}/shops`, { method: "PUT", body: { voter: voterToken, ids: shops.map((s) => s.id) } });
    const loaded = await showChangedShops();
    toast(`${shops.length}店を投票に追加しました${loaded ? "" : SHOPS_LATER}`);
    return true;
  } catch (e) {
    toast(e.message);
    return false;
  }
}

// 候補の店が増えた・減ったあと、比較表と後ろの一覧の両方を出し直す。店の情報を取れたかを返す
const SHOPS_LATER = "。お店の情報は、少し待って「更新」を押すと出ます";
async function showChangedShops() {
  const loaded = await loadPollShops();
  showResults(pollShops);
  // 前の検索の「年末年始は…」を残さず、いま一覧に出している日で見直す（B-101）
  if (loaded) showNewYearNote($("newyear"), compareAt);
  else $("newyear").hidden = true;
  $("summary").textContent = `「${currentPoll.title}」の候補 ${currentPoll.ids.length}店`;
  openCompare(pollShops, { title: currentPoll.title, shared: true, poll: currentPoll });
  return loaded;
}

// ---- 食べられない物（アレルギー・苦手）を幹事に伝える・幹事がまとめて見る（B-098） ----
// 欄を開いている間は、投票や「更新」で描き直しても、選びかけの札を消さない。別の投票を開いたら忘れる
let needsForm = { pollId: null, open: false };
const needsInputs = () => [...$("needs-tags").querySelectorAll("input")];
$("needs-tags").replaceChildren(...NEED_GROUPS.map((g) => el("fieldset", {}, el("legend", { textContent: g.title }),
  el("div", { className: "needs-grid" }, g.tags.map((t) => el("label", {}, el("input", { type: "checkbox", value: t.key }), el("span", { textContent: t.label })))))));

function renderNeeds(poll) {
  const ok = Boolean(poll?.canTellNeeds);
  $("needs").hidden = !ok;
  if (!ok) return; // 投票ではない比較表を開いただけなら、選びかけの内容は残す
  if (needsForm.pollId !== poll.id) needsForm = { pollId: poll.id, open: false };
  const mine = poll.myNeeds;
  renderNeedsSummary(poll);
  $("needs-mine").hidden = !mine || needsForm.open;
  $("needs-mine").replaceChildren(el("strong", { textContent: poll.isOwner ? "あなたの分" : "幹事に伝えた内容" }), needsText(mine));
  $("needs-open").hidden = needsForm.open;
  $("needs-open").setAttribute("aria-expanded", String(needsForm.open));
  $("needs-open").textContent = mine ? "食べられない物を直す" : poll.isOwner ? "＋ あなたの食べられない物を入れる" : "＋ 食べられない物を幹事に伝える";
  $("needs-form").hidden = !needsForm.open;
  $("needs-save").textContent = poll.isOwner ? "保存" : "伝える";
  const until = new Date(poll.expiresAt).toLocaleDateString("ja-JP", { month: "numeric", day: "numeric", timeZone: "Asia/Tokyo" });
  $("needs-note").textContent = poll.isOwner ? "ほかの人には見えません" : `名前と内容は幹事にだけ見えます（${until}まで）。アレルギーは、当日お店の人にも伝えてください`;
}

// 幹事のまとめ：何が何人か・だれか。決まったあとの「お店に伝える文」は、上の決定の帯に出す
function renderNeedsSummary(poll) {
  const box = $("needs-summary");
  box.hidden = !poll.needs?.length;
  if (box.hidden) return;
  const { people, groups, others } = summarizeNeeds(poll.needs);
  // 名前は1人ずつかたまりにし、「けんたろ / う」のように途中で折り返さない
  const who = (names) => el("span", { className: "needs-who" }, names.map((n) => el("span", { textContent: n })));
  box.replaceChildren(...[
    el("h3", { textContent: `食べられない物（${people}人）` }),
    ...groups.flatMap((g) => [el("h4", { textContent: g.title }), el("ul", {}, g.items.map((t) => el("li", {},
      el("strong", { textContent: t.label }), el("span", { className: "needs-count", textContent: `${t.names.length}人` }), who(t.names))))]),
    ...(others.length ? [el("h4", { textContent: "そのほか" }), el("ul", {}, others.map((o) => el("li", { className: "free" }, el("strong", { textContent: o.text }), who([o.name]))))] : []),
    el("p", { className: "hint", textContent: "あなたにだけ見えます。対応できるかは、予約のときにお店に確かめてください" }),
    !decisionText(poll) && needsButton(poll),
  ].filter(Boolean));
}

// お店に伝える文（人数と内容だけ。名前は入れない）。みんなに送る「LINEで案内」には、健康に関わるので入れない
const needsButton = (poll) => (poll.needs?.length
  ? el("button", { type: "button", className: "chip", textContent: "📋 お店に伝える文をコピー", onclick: () => copyNeeds(poll) }) : null);

async function copyNeeds(poll) {
  const text = needsShopMessage(poll.needs, { when: poll.decidedDate && fmtDate(poll.decidedDate) });
  try { await navigator.clipboard.writeText(text); toast("お店に伝える文をコピーしました（名前は入れていません）"); } catch { toast(text); }
}

function openNeeds() {
  const mine = currentPoll.myNeeds;
  for (const i of needsInputs()) i.checked = Boolean(mine?.tags.includes(i.value));
  $("needs-other").value = mine?.other ?? "";
  needsForm.open = true;
  renderNeeds(currentPoll);
  needsInputs()[0].focus();
}

function closeNeeds() {
  needsForm.open = false;
  renderNeeds(currentPoll);
  $("needs-open").focus();
}

async function sendNeeds(ev) {
  ev.preventDefault();
  const poll = currentPoll;
  if (!poll || $("needs-save").disabled) return;
  const tags = needsInputs().filter((i) => i.checked).map((i) => i.value);
  const other = $("needs-other").value.trim();
  const empty = !tags.length && !other;
  if (empty && !poll.myNeeds) return toast("食べられない物を選ぶか、書いてください");
  const name = $("voter-name").value.trim();
  if (!empty && !name) { $("voter-name").focus(); return toast("先に名前を入れてください。選んだものは残っています"); }
  if (name) storage.set(NAME_KEY, name);
  $("needs-save").disabled = true; // 続けて押しても1回だけ送る
  try {
    const next = await api(`/api/polls/${encodeURIComponent(poll.id)}/needs`, { method: "PUT", body: { voter: voterToken, name, tags, other } });
    if (currentPoll?.id !== poll.id) return; // 待っている間に別の投票を開いた
    currentPoll = next;
    closeNeeds();
    showPoll();
    toast(empty ? "食べられない物を消しました" : next.isOwner ? "食べられない物を保存しました" : "食べられない物を幹事に伝えました");
  } catch (e) {
    toast(e.message);
  } finally {
    $("needs-save").disabled = false;
  }
}

// ---- 投票ページから、おすすめのお店を足す（受け取った人は1人1店、幹事は6店まで。B-073） ----
// 欄を開いているか・どの検索の結果かは、投票するたびに描き直しても残す。別の投票を開いたら忘れる
let suggesting = { pollId: null, open: false, seq: 0 };

function renderSuggest(poll) {
  const ok = canSuggest(poll, MAX_SHORTLIST);
  if (!ok || suggesting.pollId !== poll.id) resetSuggest(poll?.id ?? null);
  $("suggest").hidden = !ok;
  $("suggest-open").hidden = suggesting.open;
  $("suggest-open").setAttribute("aria-expanded", String(suggesting.open));
  $("suggest-panel").hidden = !suggesting.open;
}

function resetSuggest(pollId) {
  suggesting = { pollId, open: false, seq: suggesting.seq + 1 };
  $("suggest-word").value = "";
  $("suggest-note").textContent = "";
  $("suggest-list").replaceChildren();
}

function openSuggest() {
  suggesting.open = true;
  renderSuggest(currentPoll);
  const near = suggestCenter(pollShops);
  $("suggest-note").textContent = `${near ? `「${near.name}」の近くから探します。` : ""}${currentPoll.isOwner ? "候補は合わせて6店までです" : "足せるのは1人1店です"}`;
  $("suggest-word").focus();
}

function closeSuggest() {
  resetSuggest(currentPoll?.id ?? null);
  renderSuggest(currentPoll);
  $("suggest-open").focus();
}

async function findShops(params) {
  const data = await api(`/api/search?${params}`);
  if (shopsFailed(data)) throw new Error("いまお店を探せません。少し待ってからもう一度お試しください");
  return data;
}

async function searchSuggest(ev) {
  ev.preventDefault();
  if (!currentPoll) return;
  const word = $("suggest-word").value.trim();
  const center = suggestCenter(pollShops);
  const params = suggestParams(word, center, compareAt);
  if (!params) { $("suggest-note").textContent = "お店の名前か、地名と食べたいものを入れてください"; return; }
  $("suggest-word").blur(); // キーボードを閉じて、結果を見せる
  const seq = ++suggesting.seq;
  $("suggest-note").textContent = "探しています…";
  $("suggest-list").replaceChildren();
  try {
    let shops = center ? suggestList((await findShops(params)).results, currentPoll, word) : [];
    let area = null;
    // 近くになければ（候補の場所が分からないときも）、言葉の中の地名で探す（「博多 もつ鍋」）。
    // 地名がないときは全国の店が出てしまうので使わない
    if (!shops.length && word) {
      const data = await findShops(suggestParams(word, null, compareAt));
      area = data.area;
      if (area) shops = suggestList(data.results, currentPoll, word);
    }
    if (seq !== suggesting.seq) return; // もっと新しい検索が出ている・欄を閉じた
    $("suggest-note").textContent = !shops.length ? "近くには見つかりませんでした。店名の一部や、ほかの言葉で探してみてください"
      : area ? `近くにはないので、${area.name}のお店を出しています` : word ? `「${center.name}」から近い順です（店名が合うお店が先）` : `「${center.name}」の近くのお店です`;
    $("suggest-list").replaceChildren(...shops.map(suggestItem));
  } catch (e) {
    if (seq === suggesting.seq) $("suggest-note").textContent = e.message;
  }
}

function suggestItem(shop) {
  const add = el("button", { type: "button", className: "chip decide", textContent: "足す", ariaLabel: `${shop.name}を候補に足す` });
  add.addEventListener("click", async () => {
    add.disabled = true; // 続けて押しても1回だけ送る
    await suggestShop(shop);
    add.disabled = false;
  });
  return el("li", {}, el("div", {},
    el("strong", { textContent: shop.name }),
    el("p", { className: "hint" }, hoursBadge(shop.hours),
      [shop.genre, shop.hotpepper.budget?.replace(/～/g, "〜"), distanceText(shop.distance), shop.hotpepper.access || shop.address].filter(Boolean).join("・")),
    closedNote(shop.hours)), add);
}

async function suggestShop(shop) {
  const poll = currentPoll;
  if (poll.isOwner) {
    if (await addShops(poll, [shop])) { closeSuggest(); showVoteButton(shop.id); }
    return;
  }
  const name = $("voter-name").value.trim();
  if (!name) { $("voter-name").focus(); return toast("先に名前を入れてください"); }
  storage.set(NAME_KEY, name);
  try {
    currentPoll = await api(`/api/polls/${encodeURIComponent(poll.id)}/suggestion`, { method: "PUT", body: { voter: voterToken, name, shopId: shop.id } });
    const loaded = await showChangedShops();
    showVoteButton(shop.id);
    toast(`「${shop.name}」を候補に足しました${loaded ? "。「ここがいい」で投票もできます" : SHOPS_LATER}`);
  } catch (e) {
    if (e.status === 409) await refreshPoll(); // ほかの人が先に足した・決まった
    toast(e.message);
  }
}

// 足した店の「ここがいい」を見える所に出す（続けて投票できるように）
function showVoteButton(shopId) {
  const b = placed(`vote:${shopId}`);
  b?.scrollIntoView({ block: "center", inline: "center" });
  b?.focus({ preventScroll: true });
}

// 比較表の店名の下：だれのおすすめか。足した本人と幹事には外すボタンも（ほかの人が投票したあとは外せない）
function suggestedBy(poll, shop) {
  const s = poll.suggestions?.find((x) => x.shopId === shop.id);
  if (!s) return null;
  return el("span", { className: "suggested" }, el("small", { textContent: s.me ? "あなたのおすすめ" : `${withSan(s.name)}のおすすめ` }),
    s.canRemove && el("button", { type: "button", className: "remove", textContent: s.me ? "取り下げる" : "外す", onclick: () => removeSuggested(poll, shop) }));
}

async function removeSuggested(poll, shop) {
  const voted = poll.tally[shop.id] ? "このお店への投票も取り消されます。" : "";
  if (!window.confirm(`「${shop.name}」を候補から外しますか？${voted}`)) return;
  try {
    currentPoll = await api(`/api/polls/${encodeURIComponent(poll.id)}/suggestion`, { method: "DELETE", body: { voter: voterToken, shopId: shop.id } });
    await showChangedShops();
    toast("候補から外しました");
  } catch (e) {
    if (e.status === 404 || e.status === 409) await refreshPoll();
    toast(e.message);
  }
}

async function sendComment(ev) {
  ev.preventDefault();
  if (!currentPoll) return;
  const text = $("comment-text").value.trim();
  const name = $("voter-name").value.trim();
  if (text && !name) { $("voter-name").focus(); return toast("先に名前を入れてください"); }
  if (name) storage.set(NAME_KEY, name);
  try {
    currentPoll = await api(`/api/polls/${encodeURIComponent(currentPoll.id)}/comment`, { method: "PUT", body: { voter: voterToken, name, text } });
    $("comment-text").blur();
    showPoll();
    toast(text ? "ひとことを送りました" : "ひとことを消しました");
  } catch (e) {
    toast(e.message);
  }
}

// ---- 割り勘（この端末で計算するだけ。サーバーには送らない。計算は split-bill.js） ----
const yen = (n) => `${n.toLocaleString("ja-JP")}円`;
const SPLIT_FIELDS = ["split-total", "split-people", "split-unit", "split-more", "split-more-diff", "split-less", "split-less-diff"];
let splitPoll = null;
let splitFilled = ""; // こちらで入れた人数。幹事が直していなければ、開くたびに新しい人数にする

function openSplit(poll) {
  if (splitPoll?.id !== poll.id) { // 別の会の金額・人数を残さない
    $("split-form").reset();
    $("split-diff").open = false;
    splitFilled = "";
  }
  splitPoll = poll;
  if ($("split-people").value === splitFilled) $("split-people").value = splitFilled = String(splitHeadcount(poll) ?? "");
  // お酒を控えている人の数は、幹事にだけ見える（B-098）。来ない人は数えない
  const no = poll.schedule?.find((d) => d.date === poll.decidedDate)?.no ?? [];
  const sober = (poll.needs ?? []).filter((n) => n.tags.includes("alcohol") && !no.includes(n.name)).length;
  $("split-sober").hidden = !sober;
  $("split-sober").textContent = sober ? `お酒が苦手・控えている人は${sober}人です（あなたにだけ見えます）` : "";
  renderSplit();
  $("split-dialog").showModal();
  $("split-title").focus();
}

function splitInputs() {
  const num = (id) => ($(id).validity.badInput ? NaN : Number($(id).value));
  const diff = (id) => ($(id).value === "free" ? null : Number($(id).value));
  return {
    total: num("split-total"), people: num("split-people"), unit: num("split-unit"),
    more: { count: num("split-more"), diff: diff("split-more-diff") }, less: { count: num("split-less"), diff: diff("split-less-diff") },
  };
}

// いまの入力の結果。差をつけていなければ全員同じ額の1行にする
function splitResult({ total, people, unit, more, less }) {
  if (more.count === 0 && less.count === 0) {
    const r = splitBill(total, people, unit);
    return r && { ...r, rows: [{ key: "normal", label: "ふつう", count: people, amount: r.up }] };
  }
  return splitWithDiff(total, people, unit, more, less);
}

// 決まったお店の予算（1人あたり）からお会計の目安を出す。ホットペッパーの予算は区分（4,001〜5,000円など）なので幅で出す（B-012）
function billEstimate(shop, people) {
  const hp = shop?.hotpepper;
  const max = hp?.budgetMax;
  if (!Number.isFinite(max) || max <= 0) return null;
  const min = Number.isFinite(hp.budgetMin) && hp.budgetMin > 0 ? hp.budgetMin - 1 : null; // 4,001 → 4,000円 と丸めて見せる
  const per = min ? `${yen(min)}〜${yen(max)}` : `〜${yen(max)}`;
  if (!(Number.isInteger(people) && people >= 1)) return `お店の予算は1人 ${per}です。人数を入れると、お会計の目安を出します`;
  return `お会計の目安：${min ? `${yen(min * people)}〜` : "〜"}${yen(max * people)}（1人 ${per} × ${people}人）`;
}

function renderSplit() {
  const input = splitInputs();
  const { total, people, unit } = input;
  const r = splitResult(input);
  $("split-copy").disabled = !r?.rows;
  if (!r) {
    const estimate = !total && billEstimate(decisionText(splitPoll)?.chosen, people);
    $("split-result").replaceChildren(...[el("p", { textContent: people >= 1 && !total ? "お会計を入れてください" : "お会計と人数を入れてください" }), estimate && el("p", { className: "hint", textContent: estimate })].filter(Boolean));
    return;
  }
  if (r.error) return $("split-result").replaceChildren(el("p", { textContent: r.error }));
  const same = "up" in r;
  const lines = same
    ? [el("p", {}, "1人 ", el("strong", { textContent: yen(r.up) }), r.extra ? `（${yen(r.extra)}多く集まります）` : "")]
    : [el("ul", { className: "split-rows" }, r.rows.map((row) => el("li", {},
      el("span", { textContent: `${row.label} ${row.count}人` }),
      row.amount ? el("span", {}, "1人 ", el("strong", { textContent: yen(row.amount) })) : el("span", { textContent: "0円" })))),
    r.extra > 0 && el("p", { className: "hint", textContent: `合わせて ${yen(total + r.extra)}（${yen(r.extra)}多く集まります）` })];
  if (same && r.extra && r.each) lines.push(el("p", { className: "hint", textContent: `または 幹事以外の${people - 1}人が ${yen(r.each)}ずつ、幹事が ${yen(r.organizer)}` })); // 幹事が上乗せで払うと読まれないよう、誰がいくらかを書く（B-036）
  else if (r.extra) {
    const at = (u) => {
      const x = splitResult({ ...input, unit: u });
      return x?.rows ? { amount: Math.max(...x.rows.map((row) => row.amount)), extra: x.extra } : { amount: Infinity };
    };
    const small = smallerUnit(unit, (u) => at(u).amount);
    if (small) lines.push(el("p", { className: "hint", textContent: `集める単位を${yen(small)}にすると、多く集まる分は${yen(at(small).extra)}になります` }));
  }
  $("split-result").replaceChildren(...lines.filter(Boolean));
}

async function copySplit() {
  const input = splitInputs();
  const r = splitResult(input);
  if (!r?.rows) return;
  const text = splitMessage(splitPoll?.title, input.total, input.people, r.rows);
  try { await navigator.clipboard.writeText(text); toast("割り勘の結果をコピーしました"); } catch { toast(text); }
}

// ---- 日程調整（○△×） ----
const MARKS = { yes: "○", maybe: "△", no: "×" };
function renderSchedule(poll) {
  const box = $("schedule");
  box.hidden = !poll?.dates?.length;
  if (box.hidden) return;
  const closed = Boolean(poll.decidedDate);
  const rows = poll.schedule.map((d) => {
    const mine = poll.myAnswers[d.date];
    const choose = Object.entries(MARKS).map(([a, mark]) => {
      const b = el("button", { type: "button", className: `mark ${a}`, textContent: mark, disabled: closed, ariaLabel: `${fmtDate(d.date)}：${mark}` });
      b.setAttribute("aria-pressed", String(mine === a));
      b.dataset.place = `date:${d.date}:${a}`;
      b.addEventListener("click", () => answerDate(poll, d.date, a));
      return b;
    });
    const names = [["○", d.yes], ["△", d.maybe], ["×", d.no]].filter(([, n]) => n.length).map(([m, n]) => `${m} ${n.join("、")}`).join("　");
    const isChosen = poll.decidedDate === d.date;
    // スマホでも収まるよう、日程ごとに「日時と件数」「○△×と決定」「名前」の小さなブロックにする
    return el("li", { className: `date-item${isChosen ? " chosen" : !closed && d.best ? " lead" : ""}` },
      el("div", { className: "date-head" },
        el("strong", { textContent: fmtDate(d.date) }),
        !closed && d.best && el("span", { className: "best", textContent: "いちばん都合がよい" }),
        isChosen && el("span", { className: "stamp", textContent: "決定" }),
        el("span", { className: "counts", textContent: `○${d.yes.length} △${d.maybe.length} ×${d.no.length}` })),
      el("div", { className: "date-actions" },
        el("div", { className: "marks", role: "group", ariaLabel: `${fmtDate(d.date)} のあなたの都合` }, choose),
        poll.isOwner && (isChosen
          ? el("button", { type: "button", className: "chip", textContent: "決定を取り消す", onclick: () => decideDate(poll, null) })
          : el("button", { type: "button", className: "decide", textContent: "この日に決定", onclick: () => decideDate(poll, d.date) }))),
      // 答えた人の行はいつも出しておく。最初の答えで行が増えると下の日程がずれ、続けて押した ○△× が外れていた（B-078）
      el("small", { className: "voters", textContent: names || (closed ? "回答なし" : "まだ回答なし") }),
    );
  });
  box.replaceChildren(
    el("h3", { textContent: `日程（${poll.answerers ?? 0}人が回答）` }),
    el("ul", { className: "date-list" }, rows),
  );
}

// 続けて押した ○△× を取りこぼさないよう、手元で重ねて順番に送る（B-071）
const sendAnswers = createAnswerSender((pollId, answers, name) => api(`/api/polls/${encodeURIComponent(pollId)}/availability`, {
  method: "PUT", body: { voter: voterToken, name, answers },
}));

async function answerDate(poll, date, a) {
  const name = $("voter-name").value.trim();
  if (!name) { place = null; $("voter-name").focus(); return toast("先に名前を入れてください"); }
  storage.set(NAME_KEY, name);
  holdPlace(`date:${date}:${a}`);
  try {
    currentPoll = await sendAnswers(poll, date, a, name);
    showPoll();
  } catch (e) {
    place = null;
    toast(e.message);
  }
}

async function decideDate(poll, date) {
  if (date && !window.confirm(`${fmtDate(date)} に決定しますか？（決定すると日程の回答は締め切られます）`)) return;
  try {
    currentPoll = await api(`/api/polls/${encodeURIComponent(poll.id)}/decision`, { method: "PUT", body: { voter: voterToken, date } });
    await loadPollShops(); // 決めた日の営業状態に切り替える
    showPoll();
    showPollNotice();
    if (date && currentPoll.decided) showAnnounce();
    toast(date ? "日程を決定しました" : "日程の決定を取り消しました");
  } catch (e) {
    toast(e.message);
  }
}

// 決まった予定をカレンダーに追加するファイル（.ics）を作る（2時間の予定として）
function icsText(value) {
  return String(value ?? "").replace(/\\/g, "\\\\").replace(/[,;]/g, (c) => `\\${c}`).replace(/\r?\n/g, "\\n");
}
function downloadIcs(poll, shop) {
  const start = new Date(`${poll.decidedDate}:00+09:00`);
  const end = new Date(start.getTime() + 2 * 3600000);
  const utc = (d) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const lines = [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//TabeKurabe//JA", "CALSCALE:GREGORIAN",
    "BEGIN:VEVENT",
    `UID:${poll.id}@tabekurabe`,
    `DTSTAMP:${utc(new Date())}`,
    `DTSTART:${utc(start)}`,
    `DTEND:${utc(end)}`,
    `SUMMARY:${icsText(`${poll.title}（${shop.name}）`)}`,
    `LOCATION:${icsText([shop.name, shop.address].filter(Boolean).join(" "))}`,
    `DESCRIPTION:${icsText([shop.hotpepper?.url, location.href].filter(Boolean).join("\n"))}`,
    shop.lat != null ? `GEO:${shop.lat};${shop.lng}` : null,
    "END:VEVENT", "END:VCALENDAR",
  ].filter(Boolean);
  const url = URL.createObjectURL(new Blob([lines.join("\r\n") + "\r\n"], { type: "text/calendar;charset=utf-8" }));
  const a = el("a", { href: url, download: "tabekurabe.ics" });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

async function loadPoll(id, { justCreated = false } = {}) {
  hideStart();
  $("summary").textContent = "投票を読み込み中…";
  try {
    currentPoll = await api(`/api/polls/${encodeURIComponent(id)}`);
    // お店の情報を取れなくても、日程には答えられるように投票は開く
    const loaded = await showChangedShops();
    // 比較表を閉じても投票に戻れるように
    showPollNotice();
    if (!loaded) toast(SHOPS_FAILED);
    else if (justCreated) toast("投票ページを作りました。「LINEで送る」でみんなに送ってください");
  } catch (e) {
    // 受け取った人が行き止まりにならないよう、次にすることを添える（B-080）
    $("summary").textContent = e.status === 404 ? `${e.message}。送ってくれた人に、リンクをもう一度送ってもらってください` : e.message;
  }
}

// 投票の店を取り直す。日程があれば、決定した日（なければいちばん都合がよい日）の営業状態で見る
let pollShopIds = ""; // pollShops を取ったときの候補の店
const SHOPS_FAILED = "お店の情報を取れませんでした。少し待って「更新」を押してください";
async function fetchPollShops() {
  const ids = currentPoll.ids.join(",");
  const day = currentPoll.decidedDate ?? currentPoll.schedule?.find((d) => d.best)?.date ?? currentPoll.dates?.[0] ?? null;
  const data = await api(`/api/search?ids=${encodeURIComponent(ids)}${day ? `&at=${encodeURIComponent(day)}` : ""}`);
  if (currentPoll.ids.join(",") !== ids) return fetchPollShops(); // 待っている間に候補が変わった・別の投票を開いた
  if (shopsFailed(data)) throw new Error(SHOPS_FAILED);
  compareAt = day;
  pollShops = data.results;
  pollShopIds = ids;
}

// 取り直せなかったら、手元にある店のうち今も候補のものを使い続け、次の操作でまた取り直す（比較表が空にならないように）
async function loadPollShops() {
  try {
    await fetchPollShops();
    return true;
  } catch {
    pollShops = pollShops.filter((s) => currentPoll.ids.includes(s.id));
    pollShopIds = "";
    return false;
  }
}

// 投票・回答などのあとの描き直し。まず今ある店の情報で出し、返事で候補の店が変わっていたら
// （ほかの人がおすすめを足した・外した）、店の情報を取ってからもう一度出す（B-073）
async function showPoll() {
  const { id } = currentPoll;
  const draw = () => {
    openCompare(pollShops, { title: currentPoll.title, shared: true, poll: currentPoll });
    restorePlace();
  };
  pollShops = pollShops.filter((s) => currentPoll.ids.includes(s.id)); // 外された店はすぐ消す
  draw();
  if (currentPoll.ids.join(",") === pollShopIds) return;
  // 待っている間に比較表を閉じた・別の表を開いたら、出し直さない
  if (await loadPollShops() && $("compare").open && compareKind === "poll" && currentPoll.id === id) draw();
}

async function refreshPoll() {
  if (!currentPoll) return;
  try {
    currentPoll = await api(`/api/polls/${encodeURIComponent(currentPoll.id)}`);
    const loaded = await loadPollShops();
    openCompare(pollShops, { title: currentPoll.title, shared: true, poll: currentPoll });
    if (!loaded) toast(SHOPS_FAILED);
  } catch (e) { toast(e.message); }
}

// ---- 共有（幹事モード）：投票ページを作り、作った人もそのページへ移動する ----
// 日程の入力欄を1つ足す。前の候補の翌日、なければ次の金曜 19:00 を入れておく
function addDateInput(value) {
  const inputs = $("date-inputs").querySelectorAll("input");
  if (inputs.length >= 5) return toast("日程は5つまでです");
  if (!value) {
    const last = inputs[inputs.length - 1]?.value;
    // 1つ目は3日以上先の金曜（B-064。みんなが答える日数を残す）、2つ目からは前の日程の翌日
    if (!last) value = defaultPollDates({ today: jstToday(), lunch: activeFilters.has("lunch") })[0];
    else value = new Date(Date.parse(`${last}:00+09:00`) + 86400000 + 9 * 3600000).toISOString().slice(0, 16);
  }
  const input = el("input", { type: "datetime-local", value, step: 900, ariaLabel: "日程の候補" });
  // datetime-local は曜日を出さないので、横に「(金)」を出す（B-018）。
  // 文字がとても大きいと欄に「2026/12/11 1…」までしか入らず時刻が切れるので、
  // 曜日が欄の下の行に回ったときは「12/11(金) 19:00」と日時をすべて書く（B-042）
  const dow = el("span", { className: "dow", ariaHidden: "true" });
  const row = el("div", { className: "date-row" }, input, dow,
    el("button", { type: "button", className: "chip", textContent: "✕", ariaLabel: "この日程を消す", onclick: () => { dateRows.unobserve(row); row.remove(); fillDeadlineOptions(); } }));
  row.showDow = () => {
    const ok = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(input.value);
    // いったん「(金)」の形に戻して、欄の横に収まるかを測る（測る間は描かれないので、ちらつかない）
    row.classList.remove("wrapped");
    dow.textContent = ok ? `(${"日月火水木金土"[new Date(`${input.value.slice(0, 10)}T12:00:00+09:00`).getUTCDay()]})` : "";
    if (ok && dow.offsetTop > input.offsetTop + input.offsetHeight / 2) {
      row.classList.add("wrapped");
      dow.textContent = fmtDate(input.value);
    }
  };
  for (const type of ["input", "change"]) input.addEventListener(type, row.showDow);
  input.addEventListener("change", fillDeadlineOptions);
  $("date-inputs").append(row);
  fillDeadlineOptions();
  row.showDow();
  dateRows.observe(row);
}

// 回答のしめきりの選択肢（B-048）：明日〜2週間後と「最初の日程の前日」。最初の日程の日より後は出さない。
// 決めておくと、受け取った人に「いつまでに」が伝わり、過ぎたら幹事に「決めましょう」と出る。
// あとから変えるとき（B-054）は、いまのしめきり（keep）も選択肢に残す
function deadlineChoices(first, keep = null) {
  const today = jstToday();
  const days = new Map();
  for (const [n, label] of [[1, "明日"], [2, "2日後"], [3, "3日後"], [7, "1週間後"], [14, "2週間後"]]) days.set(addDays(today, n), label);
  if (first) {
    const before = addDays(first, -1);
    if (before >= today) days.set(before, "最初の日程の前日");
    if (first <= addDays(today, 1)) days.set(today, "今日");
  }
  if (keep && keep >= today && !days.has(keep)) days.set(keep, "いまのしめきり");
  return [...days].filter(([d]) => !first || d <= first).sort(([a], [b]) => a.localeCompare(b));
}
const deadlineOptions = (ok) => [el("option", { value: "", textContent: "決めない" }),
  ...ok.map(([d, label]) => el("option", { value: d, textContent: `${fmtDay(d)}（${label}）` }))];

function fillDeadlineOptions() {
  const select = $("share-deadline");
  const prev = select.value;
  const today = jstToday();
  const first = [...$("date-inputs").querySelectorAll("input")].map((i) => i.value.slice(0, 10)).filter((v) => /^\d{4}-\d{2}-\d{2}$/.test(v)).sort()[0];
  const ok = deadlineChoices(first);
  select.replaceChildren(...deadlineOptions(ok));
  // 前に選んでいたものが残っていればそのまま。なければ3日後（最初の日程が近ければ、その前日まで）
  const keep = ok.find(([d]) => d === prev);
  if (keep || (prev === "" && select.dataset.touched)) { select.value = prev; return; }
  const three = addDays(today, 3);
  const pick = ok.filter(([d]) => d <= three && (!first || d < first)).pop() ?? ok[0];
  select.value = pick ? pick[0] : "";
}

// 日程の行の幅が変わったら（ダイアログを開いた・文字の大きさが変わった）、曜日だけか日時すべてかを出し直す（B-042）
const dateRows = new ResizeObserver((entries) => entries.forEach((e) => e.target.showDow?.()));

function openShareDialog() {
  const ids = [...shortlist.values()].filter((s) => s.hotpepper).map((s) => s.id);
  if (!ids.length) return toast("投票にできるのはホットペッパーに載っている店だけです");
  $("date-inputs").replaceChildren();
  delete $("share-deadline").dataset.touched;
  $("share-deadline").value = "";
  // 日程とタイトルを最初から入れておき、打たずに「作成する」まで進めるようにする（B-064）。
  // 日程は検索の「いつ行く？」があればその日時、なければ3日以上先の金・土。いらなければ ✕ で消せる
  for (const d of defaultPollDates({ today: jstToday(), at: currentAt(), lunch: activeFilters.has("lunch") })) addDateInput(d);
  fillDeadlineOptions();
  // 参加する人数（B-059）：検索で人数を選んでいれば、その人数から始める
  $("share-headcount").replaceChildren(...headcountOptions());
  $("share-headcount").value = $("party").value && Number($("party").value) <= 50 ? $("party").value : "";
  // 言葉を条件に移したとき（B-066）は、入力された言葉（「博多 子連れ ランチ」）をタイトルにする
  const keyword = typedKeyword && typedKeyword.rest === $("keyword").value.trim() ? typedKeyword.typed : $("keyword").value;
  $("share-name").value = defaultPollTitle({ keyword, lastTitle: storage.get("tabekurabe.lastTitle") ?? "" });
  $("share-dialog").showModal();
  // タイトルが入っていれば「作成する」に合わせる（欄に合わせると iPhone でキーボードが出て、下の「作成する」が隠れる）
  if ($("share-name").value) $("share-form").querySelector("button[type=submit]").focus();
  else $("share-name").focus();
}

async function createPoll(e) {
  e.preventDefault();
  const title = $("share-name").value.trim();
  if (!title) return;
  const ids = [...shortlist.values()].filter((s) => s.hotpepper).map((s) => s.id);
  try {
    const dates = [...$("date-inputs").querySelectorAll("input")].map((i) => i.value).filter(Boolean);
    const deadline = $("share-deadline").value || null;
    const headcount = $("share-headcount").value ? Number($("share-headcount").value) : null;
    const { id } = await api("/api/polls", { method: "POST", body: { title, ids, voter: voterToken, dates, deadline, headcount } });
    storage.set("tabekurabe.lastTitle", title);
    $("share-dialog").close();
    if ($("compare").open) $("compare").close();
    history.pushState(null, "", `/?poll=${encodeURIComponent(id)}`);
    shownPoll = id;
    await loadPoll(id, { justCreated: true });
  } catch (err) {
    toast(err.message);
  }
}

async function shareCurrentPage() {
  const url = location.href;
  const title = currentPoll ? `食べくらべ：${currentPoll.title}` : "食べくらべ";
  try {
    if (navigator.share) {
      await navigator.share({ title, text: "どのお店がいいか投票してください", url });
      return;
    }
    await navigator.clipboard.writeText(url);
    toast("リンクをコピーしました");
  } catch (err) {
    if (err?.name === "AbortError") return;
    toast(`このリンクを送ってください：${url}`);
  }
}

async function loadShared(ids) {
  compareAt = null;
  hideStart();
  $("summary").textContent = "共有された候補を読み込み中…";
  try {
    const data = await api(`/api/search?ids=${encodeURIComponent(ids)}`);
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
let map = null, markerLayer = null, hereLayer = null;
const markers = new Map(); // shop.key → 地図上のマーカー
// 店の印：地図の赤い記号に紛れないよう、候補でない店は藍・候補は朱の塗りに白い縁。大きめにして押しやすく（B-029）
const cssVar = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const markerRadius = (picked) => (picked ? 12 : 10);
const markerStyle = (picked) => ({
  radius: markerRadius(picked), weight: 3, color: cssVar("--card"), fillColor: cssVar(picked ? "--accent" : "--ai"), fillOpacity: 1,
});
function restyleMarkers() {
  for (const [key, m] of markers) { const p = shortlist.has(key); m.setStyle(markerStyle(p)); m.setRadius(markerRadius(p)); if (p) m.bringToFront(); }
}

function showResults(results, { append = false } = {}) {
  lastResults = append ? [...lastResults, ...results] : results;
  if (append) $("results").append(...results.map(card));
  else $("results").replaceChildren(...results.map(card));
  $("view-toggle").hidden = !lastResults.some((r) => r.lat != null);
  if (view === "map") renderMap();
}

// 場面の言葉で探したとき（B-100）：言葉のある店と、続けて出している宴会のできる店の境に見出しを入れる
// named が null（言葉のある店を取れなかった）のときは、「ありません」と言い切らない（失敗は上のお知らせに出る）
function showSceneHeads({ words, named, party }) {
  const word = words.map((w) => `「${w}」`).join("");
  const cards = $("results").children;
  const from = named ?? 0;
  if (cards.length <= from) return; // 続けて出した店がない
  const head = (title, note) => el("li", { className: "scene-head" }, el("h2", { textContent: title }), note && el("p", { textContent: note }));
  cards[from].before(head(`${named ? "ほかの、" : ""}${party}人以上で宴会できるお店`,
    named !== 0 ? null : `紹介文に${word}があるお店はありません`));
  if (named) cards[0].before(head(`紹介文に${word}があるお店（${named}店）`));
}

function setView(next) {
  view = next;
  for (const b of document.querySelectorAll("[data-view]")) b.setAttribute("aria-pressed", String(b.dataset.view === view));
  $("map").hidden = view !== "map";
  $("results").hidden = view === "map";
  if (view === "map") renderMap();
}

function popupContent(shop) {
  const detail = [shop.hotpepper?.budget, distanceText(shop.distance)].filter(Boolean).join("・");
  return el("div", { className: "map-popup" },
    shop.photo && el("img", { src: shop.photo, alt: "" }),
    el("strong", { textContent: shop.name }),
    el("p", {}, hoursBadge(shop.hours), " ", detail),
    closedNote(shop.hours),
    el("div", { className: "links" }, pickButton(shop),
      directionsLink(shop),
      shop.hotpepper?.url && el("a", { className: "hotpepper data", href: shop.hotpepper.url, target: "_blank", rel: "noopener noreferrer", textContent: "詳しく" })),
  );
}

function renderMap() {
  if (!window.L) { $("map").textContent = "地図を読み込めませんでした"; return; }
  if (!map) {
    map = L.map("map", { scrollWheelZoom: false });
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors',
    }).addTo(map);
    map.createPane("here").style.zIndex = 650; // 現在地は店のマーカーより上に出す
    markerLayer = L.layerGroup().addTo(map);
    hereLayer = L.layerGroup().addTo(map);
    map.on("zoomend", drawShops); // 縮尺が変わったら、まとめ方を作り直す
  }
  map.invalidateSize();
  hereLayer.clearLayers();
  const points = lastResults.filter((s) => s.lat != null && s.lng != null).map((s) => [s.lat, s.lng]);
  if (position) {
    const here = [Number(position.lat), Number(position.lng)];
    L.circleMarker(here, { pane: "here", radius: 9, weight: 3, color: "#fff", fillColor: "#1a73e8", fillOpacity: 1 })
      .bindTooltip("現在地", { permanent: true, direction: "top", offset: [0, -8], pane: "here" }).addTo(hereLayer);
  }
  const focus = focusPoints(points);
  if (position) focus.push([Number(position.lat), Number(position.lng)]);
  if (focus.length) map.fitBounds(focus, { padding: [24, 24], maxZoom: 17, animate: false });
  drawShops();
}

// 近くに重なるマーカーを、件数付きの丸1つにまとめる（地図を約40px四方のマスに区切る）。
// 押すとその範囲まで拡大する。候補に入れた店と、十分に拡大したときは1軒ずつ出す
const CELL = 40;
function drawShops() {
  if (!map) return;
  markerLayer.clearLayers();
  markers.clear();
  const zoom = map.getZoom();
  const cells = new Map();
  for (const shop of lastResults) {
    if (shop.lat == null || shop.lng == null) continue;
    if (zoom >= 18 || shortlist.has(shop.key)) { addShopMarker(shop); continue; }
    const pt = map.project([shop.lat, shop.lng], zoom);
    const k = `${Math.floor(pt.x / CELL)}:${Math.floor(pt.y / CELL)}`;
    if (!cells.has(k)) cells.set(k, []);
    cells.get(k).push(shop);
  }
  for (const group of cells.values()) {
    if (group.length === 1) { addShopMarker(group[0]); continue; }
    const lat = group.reduce((a, s) => a + s.lat, 0) / group.length;
    const lng = group.reduce((a, s) => a + s.lng, 0) / group.length;
    L.marker([lat, lng], {
      icon: L.divIcon({ className: "cluster", html: String(group.length), iconSize: [36, 36] }),
      title: `${group.length}店（押すと拡大）`, alt: `${group.length}店`, keyboard: true,
    }).on("click", () => map.fitBounds(group.map((s) => [s.lat, s.lng]), { padding: [48, 48], maxZoom: 18 })).addTo(markerLayer);
  }
  restyleMarkers();
}

function addShopMarker(shop) {
  const marker = L.circleMarker([shop.lat, shop.lng], markerStyle(shortlist.has(shop.key)))
    .bindPopup(() => popupContent(shop), { maxWidth: 240 }).addTo(markerLayer);
  markers.set(shop.key, marker);
}

// 離れた数軒に引っ張られて縮尺が広くなりすぎないよう、店が集まっている範囲（中心から近い8割）に合わせる
function focusPoints(points) {
  if (points.length < 5) return [...points];
  const mid = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
  const center = [mid(points.map((p) => p[0])), mid(points.map((p) => p[1]))];
  const d = (p) => Math.hypot(p[0] - center[0], (p[1] - center[1]) * Math.cos((center[0] * Math.PI) / 180));
  const sorted = [...points].sort((a, b) => d(a) - d(b));
  return sorted.slice(0, Math.max(5, Math.ceil(points.length * 0.8)));
}

// ---- 検索 ----
let currentParams = null, currentPage = 1;
// 条件を続けて変えると検索が重なり、先に出した検索の応答が後から届くことがある。最後に出した検索の結果だけを表示する
let searchSeq = 0;

function buildParams() {
  const params = new URLSearchParams({ keyword: $("keyword").value.trim(), radius: $("radius").value, sort: $("sort").value });
  const center = anchor ?? position;
  if (center) { params.set("lat", center.lat); params.set("lng", center.lng); }
  if ($("genre").value) params.set("genre", $("genre").value);
  const filters = [...activeFilters].filter((f) => f !== OPEN_NOW);
  if (filters.length) params.set("filters", filters.join(","));
  if (activeFilters.has(OPEN_NOW)) params.set("open_now", "1");
  const at = currentAt();
  if (at) params.set("at", at);
  if ($("budget").value) params.set("budget_max", $("budget").value);
  if ($("budget-min").value) params.set("budget_min", $("budget-min").value);
  if ($("party").value) params.set("party", $("party").value);
  if ($("walk").value) params.set("walk_max", $("walk").value);
  return params;
}

function summaryText(data, count) {
  const where = anchor ? `${anchor.name}から${Number($("radius").value) < 1000 ? `${$("radius").value}m` : `${Number($("radius").value) / 1000}km`}以内で `
    : data.area ? `${data.area.pref && data.area.pref !== data.area.name ? `${data.area.pref}・` : ""}${data.area.name}で ` : position ? "現在地の周辺で " : "";
  const sources = data.status.filter((s) => s.ok).map((s) => s.source);
  const via = sources.length > 1 ? `（${sources.map((s) => SOURCE_LABEL[s]).join("・")}）` : "";
  const when = data.at ? `・${fmtDate(data.at)}の営業状態` : "";
  const genre = $("genre").value ? `${$("genre").selectedOptions[0].textContent}の ` : "";
  return `${where}${genre}${count}店${via}${when}`;
}

// URL に残す検索の条件（q=キーワード・budget・party・genre・walk・when・f=こだわり・sort）。既定のままの条件は書かない
function searchUrlParams(keyword) {
  const u = new URLSearchParams({ q: keyword });
  for (const id of ["budget", "party", "genre", "walk"]) if ($(id).value) u.set(id, $(id).value);
  if ($("budget-min").value) u.set("budget_min", $("budget-min").value);
  const when = $("when").value === "custom" ? $("when-custom").value : $("when").value;
  if (when) u.set("when", when);
  if (activeFilters.size) u.set("f", [...activeFilters].join(","));
  if ($("sort").value !== "recommend") u.set("sort", $("sort").value);
  return u;
}

// URL の条件を画面に戻す。選択肢にない値（古いリンク・書き換えられた URL）は無視する
function restoreSearchConditions(qs) {
  const pick = (id, v) => { if (v && [...$(id).options].some((o) => o.value === v && !o.disabled)) $(id).value = v; };
  for (const id of ["budget", "party", "genre", "walk", "sort"]) pick(id, qs.get(id));
  pick("budget-min", qs.get("budget_min"));
  fixBudgetRange();
  const when = qs.get("when") ?? "";
  if (when === "today" || when === "tomorrow") $("when").value = when;
  else if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(when)) { $("when").value = "custom"; $("when-custom").value = when; $("when-custom").hidden = false; }
  const keys = new Set((qs.get("f") ?? "").split(",").slice(0, 20));
  for (const chip of $("filters").children) {
    if (!keys.has(chip.dataset.key)) continue;
    activeFilters.add(chip.dataset.key);
    chip.setAttribute("aria-pressed", "true");
  }
  updateOptionsCount();
}

// 「いつ行く？」の選択 → 日本時間の「2026-12-05T19:00」。今なら null
function currentAt() {
  const v = $("when").value;
  if (!v) return null;
  if (v === "custom") return $("when-custom").value || null;
  const d = new Date(Date.now() + 9 * 3600000 + (v === "tomorrow" ? 86400000 : 0));
  return `${d.toISOString().slice(0, 10)}T${whenHour()}`;
}
// ランチで探しているときは「今日・明日」を昼の 12:00 で見る（明日のランチを前の晩に探す人のため。B-056）
const whenHour = () => (activeFilters.has("lunch") ? "12:00" : "19:00");

// 検索の言葉のうち、こだわり条件・人数・ジャンルにあるもの（「子連れ」「ランチ」「20人」「焼肉」）を条件に移す（B-066）。
// ホットペッパーのキーワードは店の紹介文との一致なので、「博多 子連れ ランチ」は 0件、「博多」＋子連れOK・ランチは 100店以上になる
let typedKeyword = null; // { typed: 入力された言葉, rest: 条件に移したあとの言葉 }。投票のタイトルには入力された言葉を使う
const hasOption = (id, v) => [...$(id).options].some((o) => o.value === v);
function moveWordsToConditions() {
  const typed = $("keyword").value.trim();
  // 言葉を打ち直したら、前の読み替えの帯は消す（条件そのものは今までどおり残す）
  if (typedKeyword && typedKeyword.rest !== typed) readKeys = [];
  const r = readQueryWords(typed, { genre: $("genre").value });
  if (!r.words.length) { renderReadWords(); return; }
  // 言葉がすべて条件になり、地名も現在地もなくなるときは、そのまま言葉で探す
  if (!r.keyword && !position && !anchor) { renderReadWords(); return; }
  const keys = [];
  for (const f of r.filters) {
    if (activeFilters.has(f)) continue; // 自分で選んでいた条件は帯に出さない（✕ で自分の条件が外れないように）
    keys.push(`filter:${f}`);
    activeFilters.add(f);
    for (const c of document.querySelectorAll("#filters .chip")) if (c.dataset.key === f) c.setAttribute("aria-pressed", "true");
  }
  if (r.party && !$("party").value && hasOption("party", String(r.party))) { $("party").value = String(r.party); keys.push("party"); }
  if (r.genre && hasOption("genre", r.genre)) { $("genre").value = r.genre; keys.push("genre"); }
  // 予算は、打った言葉を優先して下限・上限とも置き換える（「4000円」と打ったのに前に選んだ 5,000円〜 が残ると、言葉が黙って消えたように見える）
  if (r.budgetMin || r.budgetMax) {
    const min = r.budgetMin && hasOption("budget-min", String(r.budgetMin)) ? String(r.budgetMin) : "";
    const max = r.budgetMax && hasOption("budget", String(r.budgetMax)) ? String(r.budgetMax) : "";
    $("budget-min").value = min;
    $("budget").value = max;
    if (min) keys.push("budget_min");
    if (max) keys.push("budget_max");
  }
  // 予算と同じく、打った言葉を優先する
  if (r.walk && hasOption("walk", String(r.walk))) { $("walk").value = String(r.walk); keys.push("walk_max"); }
  $("keyword").value = r.keyword;
  typedKeyword = { typed, rest: r.keyword };
  readKeys = keys.map((key) => ({ key, value: conditionValue(key) }));
  updateOptionsCount();
}

// 検索欄の下：「言葉から条件にしました：予算〜4,000円 ✕ 子連れOK ✕」。✕ でその条件だけ外して探し直す。
// 前はお知らせ（トースト）が3秒で消え、何が条件になったか・どう外すかが残らなかった（B-068）
function renderReadWords() {
  const box = $("read-words");
  const keys = readConditionsStillOn(readKeys, conditionValue).map((r) => r.key);
  box.hidden = !keys.length;
  box.replaceChildren(...(keys.length ? [
    el("span", { className: "read-words-label", textContent: "言葉から条件にしました：" }),
    ...keys.map((k) => el("button", { type: "button", className: "chip read-chip", ariaLabel: `${conditionLabel(k)}を外して探し直す`, onclick: () => dropCondition(k) },
      conditionLabel(k), el("span", { ariaHidden: "true", textContent: " ✕" }))),
  ] : []));
}

async function search({ more = false, collapse = false, remember = true } = {}) {
  if (!more) moveWordsToConditions();
  const params = more ? new URLSearchParams(currentParams) : buildParams();
  if (!params.get("keyword") && !position && !anchor) { $("summary").textContent = "キーワードを入れるか「現在地」を選んでください"; return; }
  currentPage = more ? currentPage + 1 : 1;
  params.set("page", String(currentPage));
  if (!more) {
    currentParams = new URLSearchParams(params);
    currentParams.delete("page");
    hideStart();
    if (remember) rememberSearch(wordsToRemember(params.get("keyword"), typedKeyword, conditionValue));
    // 再読み込みや共有で同じ検索を開けるよう、キーワードと条件を URL に残す（現在地は個人情報なので残さない。B-005）
    if (!new URLSearchParams(location.search).get("poll")) {
      const kw = params.get("keyword");
      history.replaceState(null, "", kw && !position && !anchor ? `/?${searchUrlParams(kw)}` : "/");
    }
    // スマホでは検索したら条件を畳み、結果を広く見せる（条件チップを続けて選んでいる間は畳まない）
    if (collapse && narrow.matches) setOptionsOpen(false);
    $("summary").textContent = "検索中…";
    $("newyear").hidden = true;
    lastResults = [];
    showSkeleton();
  }
  $("more").hidden = true;
  const seq = ++searchSeq;
  setBusy(true);
  try {
    const data = await api(`/api/search?${params}`);
    if (seq !== searchSeq) return; // もっと新しい検索が出ている
    if (!more) { searchArea = data.area?.name ?? null; renderTray(); }
    const notes = [];
    if (data.demo) notes.push("デモモードです（API キー未設定のため架空のサンプル店舗を表示しています）");
    for (const s of data.status.filter((s) => !s.ok)) notes.push(`${SOURCE_LABEL[s.source]} から取得できませんでした：${s.error}`);
    $("notice").hidden = !notes.length;
    $("notice").textContent = notes.join(" / ");
    // 「近くの似たお店」では、元の店そのものは出さない
    showResults(anchor ? data.results.filter((r) => r.key !== anchor.key) : data.results, { append: more });
    if (!more && data.scene) showSceneHeads(data.scene);
    if (!lastResults.length) $("results").replaceChildren(emptyState());
    if (!more && !data.hasMore && lastResults.length < RELAX_FEW && canRelax()) showRelax(params, seq, lastResults.length);
    $("summary").textContent = summaryText(data, lastResults.length);
    if (lastResults.length) showNewYearNote($("newyear"), data.at);
    $("options-done").textContent = `${lastResults.length}${data.hasMore ? "店以上" : "店"}を見る`;
    $("more").hidden = !data.hasMore;
  } catch (e) {
    if (seq !== searchSeq) return;
    $("summary").textContent = e.message;
    if (more) currentPage -= 1;
    else $("results").replaceChildren();
  } finally {
    if (seq === searchSeq) setBusy(false);
  }
}

function setBusy(busy) {
  $("results").setAttribute("aria-busy", String(busy));
  form.querySelector("button[type=submit]").disabled = busy;
  $("more").disabled = busy;
  $("more").textContent = busy && currentPage > 1 ? "読み込み中…" : "もっと見る";
}

// ---- 条件の開閉（スマホでは検索後に畳む） ----
function setOptionsOpen(open) {
  $("options").hidden = !open;
  $("toggle-options").setAttribute("aria-expanded", String(open));
}
function updateOptionsCount() {
  const n = activeFilters.size + ["budget", "budget-min", "party", "when", "genre", "walk"].filter((id) => $(id).value).length;
  // 日時を指定したら「営業中」チップは「その時間に営業」
  const chip = [...$("filters").children].find((c) => c.dataset.key === OPEN_NOW);
  if (chip) chip.textContent = $("when").value ? "その時間に営業" : "営業中";
  for (const o of $("when").options) if (o.value === "today" || o.value === "tomorrow") o.textContent = `${o.value === "today" ? "今日" : "明日"} ${whenHour()}`;
  $("options-count").textContent = n ? `（${n}）` : "";
  renderReadWords();
}

// ---- 最初の画面：近くを探す・最近の検索 ----
const RECENT_KEY = "tabekurabe.recent";
function rememberSearch(keyword) {
  if (!keyword) return;
  const list = [keyword, ...readJson(RECENT_KEY, []).filter((k) => k !== keyword)].slice(0, 5);
  storage.set(RECENT_KEY, JSON.stringify(list));
}
function renderStart() {
  const recent = readJson(RECENT_KEY, []).filter((k) => typeof k === "string").slice(0, 5);
  $("recent-wrap").hidden = !recent.length;
  $("recent").replaceChildren(...recent.map((k) => el("button", { type: "button", className: "chip", textContent: k, onclick: () => { $("keyword").value = k; search({ collapse: true }); } })));
}
function hideStart() { $("start").hidden = true; }

// ---- 最初の画面：あなたの投票（B-106） ----
// 幹事がアプリを開き直しても、LINE でリンクを探さずに投票へ戻れて、「決めどき」が分かるようにする。
// 並びは最後に開いた順のまま動かさない（様子が届いたときに行が入れ替わると、押し間違えるため）
const MY_POLLS_KEY = "tabekurabe.polls";
const myPolls = () => readMyPolls(readJson(MY_POLLS_KEY, []));
const saveMyPolls = (list) => storage.set(MY_POLLS_KEY, JSON.stringify(list));
let myPollsSeq = 0;

function myPollRow(entry, status) {
  return el("li", {}, el("a", { className: `my-poll ${status.state}`, href: `/?poll=${encodeURIComponent(entry.id)}` },
    el("span", { className: "my-poll-title", textContent: entry.title }),
    status.tag && el("span", { className: "my-poll-tag", textContent: status.tag }),
    status.state === "done" && el("span", { className: "stamp", textContent: "決定" }),
    el("span", { className: "my-poll-text", textContent: status.text })));
}

async function renderMyPolls() {
  const list = myPolls();
  $("my-polls").hidden = !list.length;
  if (!list.length) return;
  const seq = ++myPollsSeq;
  // 開き直したときは、前の様子を出したまま新しい様子を待つ
  if (!$("my-polls-list").childElementCount) $("my-polls-list").replaceChildren(...list.map((e) => myPollRow(e, { state: "wait", text: "いまの様子を確かめています…" })));
  const results = await Promise.all(list.map((e) => api(`/api/polls/${encodeURIComponent(e.id)}`).catch((err) => ({ failed: err.status ?? 0 }))));
  if (seq !== myPollsSeq) return;
  const today = jstToday();
  // 期限切れ（404）と、終わって数日たった会は一覧から外す。通信の失敗では外さない
  const gone = new Set(list.filter((e, i) => results[i].failed === 404 || (!results[i].failed && results[i].id && isOver(results[i], today))).map((e) => e.id));
  if (gone.size) saveMyPolls(myPolls().filter((e) => !gone.has(e.id)));
  const rows = list.flatMap((e, i) => (gone.has(e.id) ? [] : [myPollRow(e, results[i].id
    ? pollStatus(results[i], { today, fmtDate, fmtDay, shopName: (id) => e.shops[id] ?? "" })
    : { state: "wait", text: "いまの様子を取れませんでした。押すと投票を開きます" })]));
  $("my-polls-list").replaceChildren(...rows);
  $("my-polls").hidden = !rows.length;
}
// ホーム画面のアプリに戻ってきたとき・「戻る」で最初の画面に戻ったときも、新しい様子にする
const refreshMyPolls = () => { if (!document.hidden && !$("start").hidden) renderMyPolls(); };
document.addEventListener("visibilitychange", refreshMyPolls);
addEventListener("pageshow", (e) => { if (e.persisted) refreshMyPolls(); });

// 投票を作ると URL が投票ページに変わる。そのあと「戻る」を押すと URL だけが前に戻り、画面は投票のままなので、
// 「LINEで送る」に投票ではないリンクが入っていた（B-107）。URL と画面が食い違ったら、URL のページを開き直す
const urlPoll = () => new URLSearchParams(location.search).get("poll");
let shownPoll = urlPoll(); // 画面に出している投票
addEventListener("popstate", () => { if (urlPoll() !== shownPoll) location.reload(); });

// サーバーで使えるソースに合わせて並び順の選択肢を出し分ける
let enabled = new Set(["hotpepper", "google"]);
function refreshSortOptions() {
  for (const opt of $("sort").options) {
    const need = opt.dataset.needs;
    const ok = !need || (need === "location" ? Boolean(position || anchor) : enabled.has(need));
    opt.hidden = opt.disabled = !ok;
  }
  if ($("sort").selectedOptions[0]?.disabled) $("sort").value = "recommend";
}

const hasQuery = () => $("results").childElementCount || $("keyword").value.trim() || position || anchor;

// 文字がとても大きい（iPhone のアクセシビリティの文字サイズなど）と、上に貼り付く検索欄（B-033）や、
// ダイアログの上の見出し・下のボタンの帯（B-038）が画面の多くを隠す。画面の高さの 1/5 を超えたら貼り付けない
{
  const boxes = [$("search"), ...document.querySelectorAll(".compare-head, .sheet form > .row.end")];
  const fitSticky = (box) => box.classList.toggle("no-stick", box.offsetHeight > innerHeight / 5);
  const ro = new ResizeObserver((entries) => entries.forEach((e) => fitSticky(e.target)));
  boxes.forEach((box) => ro.observe(box));
  addEventListener("resize", () => boxes.forEach(fitSticky));
}

// 古い app.js（Service Worker やブラウザが保存していた分）で開いたとき、新しい版を入れてから同じ URL を読み直す。
// 共有リンクの ?q= や ?poll= は URL に残るので、読み直したあと新しい画面で検索・投票が開く（B-049）。
// 同じ版への読み直しは1回だけ（サーバーと食い違ったままでも、繰り返し読み直さない）
const RELOAD_KEY = "tabekurabe.reloadedFor";
async function reloadForUpdate(version) {
  try {
    if (sessionStorage.getItem(RELOAD_KEY) === version) return false;
    sessionStorage.setItem(RELOAD_KEY, version);
  } catch { return false; }
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    await reg?.update();
    const next = reg?.installing ?? reg?.waiting;
    // 新しい Service Worker が動き出すまで待つ（待ちすぎないよう 3秒まで）
    if (next) {
      await Promise.race([
        new Promise((done) => next.addEventListener("statechange", () => next.state === "activated" && done())),
        new Promise((done) => setTimeout(done, 3000)),
      ]);
    }
  } catch { /* 更新できなくても読み直しはする */ }
  location.reload();
  return true;
}

const ready = api("/api/health").then(async (h) => {
  // 読み直す間は検索・投票を始めない（古い画面で一瞬だけ動かないように）
  if (h.app && h.app !== APP_VERSION && await reloadForUpdate(h.app)) return new Promise(() => {});
  enabled = new Set(h.sources);
  filterLabels = h.filters ?? {};
  if (enabled.has("google")) $("credit").append(" / Google");
  refreshSortOptions();
  $("genre").append(...Object.entries(h.genres ?? {}).map(([code, name]) => el("option", { value: code, textContent: name })));
  const chips = { [OPEN_NOW]: "営業中", ...filterLabels };
  $("filters").replaceChildren(...Object.entries(chips).map(([key, label]) => {
    const chip = el("button", { type: "button", className: "chip", textContent: label });
    chip.dataset.key = key;
    chip.setAttribute("aria-pressed", "false");
    chip.addEventListener("click", () => {
      const on = !activeFilters.has(key);
      on ? activeFilters.add(key) : activeFilters.delete(key);
      chip.setAttribute("aria-pressed", String(on));
      updateOptionsCount();
      if (hasQuery()) search();
    });
    return chip;
  }));
}).catch(() => {});

function locate() {
  if (position) { position = null; locateBtn.setAttribute("aria-pressed", "false"); refreshSortOptions(); return; }
  if (!navigator.geolocation) { $("summary").textContent = "このブラウザは位置情報に対応していません"; return; }
  $("summary").textContent = "現在地を取得中…";
  navigator.geolocation.getCurrentPosition(
    (p) => {
      position = { lat: p.coords.latitude.toFixed(5), lng: p.coords.longitude.toFixed(5) };
      clearAnchor({ restore: false });
      locateBtn.setAttribute("aria-pressed", "true");
      refreshSortOptions();
      search({ collapse: true });
    },
    () => { $("summary").textContent = "現在地を取得できませんでした（位置情報の許可を確認してください）"; },
    { timeout: 10000, maximumAge: 60000 },
  );
}

form.addEventListener("submit", (e) => {
  e.preventDefault();
  // キーワードを入れて検索し直したら、「近くの似たお店」をやめて普通の検索に戻る
  if (anchor && $("keyword").value.trim()) clearAnchor({ restore: false });
  search({ collapse: true });
});

// 地名の入力候補：最初の語を打っている間だけ、エリア名を候補に出す（日本語の変換中は取りにいかない）
let suggestTimer = null, lastSuggest = "";
$("keyword").addEventListener("input", (e) => {
  if (e.isComposing) return;
  clearTimeout(suggestTimer);
  const v = $("keyword").value;
  const word = v.trim();
  if (!word || /\s/.test(v) || word.length > 20 || word === lastSuggest) return;
  suggestTimer = setTimeout(async () => {
    lastSuggest = word;
    try {
      const { areas } = await api(`/api/areas?q=${encodeURIComponent(word)}`);
      $("area-suggest").replaceChildren(...areas.map((a) => el("option", { value: `${a.name} `, label: a.pref ? `${a.name}（${a.pref}）` : a.name })));
    } catch { /* 候補が出せなくても検索はできる */ }
  }, 250);
});
$("keyword").addEventListener("compositionend", () => $("keyword").dispatchEvent(new Event("input")));
$("sort").addEventListener("change", () => $("results").childElementCount && search());
// 下限が上限以上になったら、いま変えなかったほうを外す（サーバーは下限 < 上限だけ受け付ける）
function fixBudgetRange(changed = "budget-min") {
  const min = Number($("budget-min").value), max = Number($("budget").value);
  if (min && max && min >= max) $(changed === "budget" ? "budget-min" : "budget").value = "";
}
for (const id of ["budget", "budget-min"]) {
  $(id).addEventListener("change", () => { fixBudgetRange(id); updateOptionsCount(); if (hasQuery()) search(); });
}
$("walk").addEventListener("change", () => { updateOptionsCount(); if (hasQuery()) search(); });
$("party").addEventListener("change", () => { updateOptionsCount(); if (hasQuery()) search(); });
$("genre").addEventListener("change", () => { updateOptionsCount(); if (hasQuery()) search(); });
$("radius").addEventListener("change", () => { if (anchor) search(); });
$("anchor-clear").addEventListener("click", () => clearAnchor());
$("when").addEventListener("change", () => {
  const custom = $("when").value === "custom";
  $("when-custom").hidden = !custom;
  if (custom && !$("when-custom").value) {
    $("when-custom").value = `${new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10)}T19:00`;
  }
  updateOptionsCount();
  if (hasQuery()) search();
});
$("when-custom").addEventListener("change", () => { if (hasQuery()) search(); });
$("toggle-options").addEventListener("click", () => setOptionsOpen($("options").hidden));
$("more").addEventListener("click", () => search({ more: true }));
locateBtn.addEventListener("click", locate);
$("start-locate").addEventListener("click", locate);
for (const b of document.querySelectorAll("[data-view]")) b.addEventListener("click", () => setView(b.dataset.view));
$("tray-compare").addEventListener("click", compareShortlist);
$("tray-share").addEventListener("click", openShareDialog);
$("compare-share").addEventListener("click", () => (compareKind === "poll" ? shareCurrentPage() : openShareDialog()));
$("tray-clear").addEventListener("click", () => { shortlist.clear(); saveShortlist(); });
$("compare-close").addEventListener("click", () => $("compare").close());
// 外側（背景）をタップしたら閉じる。ダイアログの中の余白も target がダイアログ自身になるため、位置で外側かを確かめる
// （スマホで、ボタンの少し横の余白をタップしただけで閉じてしまわないように）
function closeOnBackdrop(dialog) {
  dialog.addEventListener("click", (e) => {
    if (e.target !== dialog) return;
    const r = dialog.getBoundingClientRect();
    const inside = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
    if (!inside) dialog.close();
  });
}
closeOnBackdrop($("compare"));

// iPhone ではキーボードが開いても画面（レイアウト）の高さは変わらず、ダイアログの下の方の入力欄がキーボードに隠れる。
// キーボードが開いている間は、ダイアログを見えている範囲に合わせ、入力中の欄をその中に表示する
if (window.visualViewport) {
  const vv = window.visualViewport;
  const root = document.documentElement;
  const fit = () => {
    const keyboard = window.innerHeight - vv.height > 120;
    root.classList.toggle("kb-open", keyboard);
    root.style.setProperty("--vv-top", `${Math.round(vv.offsetTop)}px`);
    root.style.setProperty("--vv-h", `${Math.round(vv.height)}px`);
    if (!keyboard) requestAnimationFrame(restorePlace); // 名前の欄から ○△× を押してキーボードが閉じたとき（B-082）
    const active = document.activeElement;
    if (keyboard && active?.closest("dialog[open]")) requestAnimationFrame(() => active.scrollIntoView({ block: "nearest" }));
  };
  vv.addEventListener("resize", fit);
  vv.addEventListener("scroll", fit);
}
$("share-form").addEventListener("submit", createPoll);
$("add-date").addEventListener("click", () => addDateInput());
$("share-deadline").addEventListener("change", (e) => { e.target.dataset.touched = "1"; });
$("share-cancel").addEventListener("click", () => $("share-dialog").close());
$("poll-refresh").addEventListener("click", refreshPoll);
$("needs-open").addEventListener("click", openNeeds);
$("needs-cancel").addEventListener("click", closeNeeds);
$("needs-form").addEventListener("submit", sendNeeds);
$("suggest-open").addEventListener("click", openSuggest);
$("suggest-cancel").addEventListener("click", closeSuggest);
$("suggest-form").addEventListener("submit", searchSuggest);
$("comment-form").addEventListener("submit", sendComment);
$("to-comments").addEventListener("click", () => {
  $("comments").scrollIntoView({ behavior: "smooth", block: "end" });
  $("comment-text").focus({ preventScroll: true });
});
for (const id of SPLIT_FIELDS) $(id).addEventListener("input", renderSplit);
$("split-copy").addEventListener("click", copySplit);
$("open-mylist").addEventListener("click", openMylist);
$("mylist-close").addEventListener("click", () => $("mylist").close());
closeOnBackdrop($("mylist"));
for (const b of document.querySelectorAll("[data-mytab]")) b.addEventListener("click", () => { mylistTab = b.dataset.mytab; renderMylist(); });
$("save-form").addEventListener("submit", submitSave);
for (const r of $("save-form").elements.status) r.addEventListener("change", syncVisitFields);
$("mylist-open-only").addEventListener("click", () => { mylistOpenOnly = !mylistOpenOnly; renderMylist(); });
$("mylist-share").addEventListener("click", shareMylist);
$("mylist-export").addEventListener("click", exportMylist);
$("mylist-import").addEventListener("change", importMylist);
$("save-cancel").addEventListener("click", () => $("save-dialog").close());
$("save-delete").addEventListener("click", deleteSaved);

// スマホでは条件の欄を畳んで始める。開いたままだと最初の画面が条件だけになり、文字を大きくした人には使い方も見えない（B-010）
if (narrow.matches) setOptionsOpen(false);
$("options-done").addEventListener("click", () => {
  setOptionsOpen(false);
  // 畳むと検索欄がまた上に貼り付くので、その下に件数が見える位置まで動かす
  const top = $("summary").getBoundingClientRect().top + window.scrollY - document.querySelector(".search").offsetHeight - 16;
  window.scrollTo({ top: Math.max(0, top), behavior: "smooth" });
});
renderTray();
renderStart();
saveMylist();
updateOptionsCount();
const qs = new URLSearchParams(location.search);
if (qs.get("poll")) ready.then(() => loadPoll(qs.get("poll")));
else if (qs.get("ids")) ready.then(() => loadShared(qs.get("ids")));
else if (qs.get("q")) {
  $("keyword").value = qs.get("q").slice(0, 100);
  ready.then(() => {
    restoreSearchConditions(qs);
    typedKeyword = typedFromRecent($("keyword").value.trim(), readJson(RECENT_KEY, [])?.[0], conditionValue);
    // 再読み込み・共有のリンクで開いただけの検索は「最近の検索」に足さない（条件の抜けた「博多」が増えるため。B-094）
    search({ collapse: true, remember: false });
  });
} else renderMyPolls();

// ホーム画面に追加して使えるように（PWA）。電波が弱いときも画面を開ける
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("/sw.js").catch(() => { /* 使えない環境では何もしない */ });
}
