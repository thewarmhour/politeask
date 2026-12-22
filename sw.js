/* PoliteAsk — service worker. Offline cache for the app shell.
   Documents and js/config.js are network-first so updates and config
   changes show on the next open; other static assets are
   stale-while-revalidate. Cross-origin requests (Supabase, CDNs) are
   never intercepted. */
const CACHE = "politeask-v2";
const SHELL = [
  "./",
  "index.html",
  "app/",
  "app/index.html",
  "app/app.js",
  "compare.html",
  "privacy.html",
  "terms.html",
  "style.css",
  "manifest.json",
  "js/config.js",
  "js/utils.js",
  "js/templates.js",
  "js/chase-logic.js",
  "js/cloud.js",
  "icons/icon-192.png",
  "icons/icon-512.png",
  "icons/icon-maskable-512.png",
  "icons/apple-touch-icon.png"
];

self.addEventListener("install", (e) => {
  e.waitUntil(
    caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return;
  const isDoc =
    e.request.mode === "navigate" ||
    url.pathname.endsWith(".html") ||
    url.pathname.endsWith("/") ||
    url.pathname.endsWith("/js/config.js");
  if (isDoc) {
    // Network first, cache fallback when offline.
    e.respondWith(
      fetch(e.request)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(e.request, copy));
          }
          return res;
        })
        .catch(() => caches.match(e.request, { ignoreSearch: true }))
    );
    return;
  }
  // Stale-while-revalidate for static assets.
  e.respondWith(
    caches.match(e.request, { ignoreSearch: true }).then((hit) => {
      const net = fetch(e.request)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(e.request, copy));
          }
          return res;
        })
        .catch(() => hit);
      return hit || net;
    })
  );
});
