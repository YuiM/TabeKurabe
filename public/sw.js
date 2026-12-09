// 食べくらべ Service Worker
// 画面（HTML・CSS・JS・アイコン）を保存し、電波が弱くても開けるようにする。
// API（検索・投票）は常に最新が必要なので保存しない。
const VERSION = "tabekurabe-v29";
const SHELL = [
  "/", "/index.html", "/styles.css", "/app.js", "/icon.svg", "/icons/icon-180.png", "/icons/icon-192.png", "/manifest.webmanifest",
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
  event.respondWith(
    fetch(event.request)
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
