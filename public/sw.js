// 食べくらべ Service Worker
// 画面（HTML・CSS・JS・アイコン）を保存し、電波が弱くても開けるようにする。
// API（検索・投票）は常に最新が必要なので保存しない。
const VERSION = "tabekurabe-v60";
const SHELL = [
  "/", "/index.html", "/styles.css", "/app.js", "/my-polls.js", "/poll-defaults.js", "/poll-answers.js", "/poll-members.js", "/poll-needs.js", "/poll-standing.js", "/poll-suggest.js", "/query-words.js", "/split-bill.js", "/icon.svg", "/icons/icon-180.png", "/icons/icon-192.png", "/manifest.webmanifest",
  "/vendor/leaflet/leaflet.css", "/vendor/leaflet/leaflet.js",
];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "GET" || url.origin !== location.origin || url.pathname.startsWith("/api/")) return;
  // 画面はネットワーク優先（更新をすぐ反映）、つながらないときだけ保存分を使う
  // 画面の部品（app.js など）はブラウザの保存分を使わず、毎回サーバーに確かめる。
  // 古い app.js が返って共有リンクの検索語が無視されないように（B-049）。ページ本体（navigate）はそのまま
  const request = event.request.mode === "navigate" ? event.request : new Request(event.request, { cache: "no-cache" });
  event.respondWith(
    fetch(request)
      .then((res) => {
        if (res.ok && SHELL.includes(url.pathname)) {
          const copy = res.clone();
          caches.open(VERSION).then((c) => c.put(event.request, copy));
        }
        return res;
      })
      .catch(() => caches.match(event.request, { ignoreSearch: true }).then((hit) => hit ?? caches.match("/index.html"))),
  );
});
