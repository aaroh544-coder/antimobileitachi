// Keeps the mobile app shell available completely offline.
// User data, API keys, and encrypted PC pairing secrets live in page storage, never in this cache.
const VERSION = "itachi-mobile-v2";
const SHELL = [
  "./",
  "./index.html",
  "./styles.css",
  "./anek.ttf",
  "./icon.svg",
  "./icon-192.png",
  "./icon-512.png",
  "./apple-touch-icon.png",
  "./manifest.webmanifest",
  "./js/app.js",
  "./js/store.js",
  "./js/intents.js",
  "./js/ai.js",
  "./js/voice.js",
  "./js/sound.js",
  "./js/box.js"
];

self.addEventListener("install", event => {
  event.waitUntil(
    caches.open(VERSION)
      .then(cache => cache.addAll(SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", event => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  // Never cache cross-origin AI requests or PC sync API endpoints
  if (url.origin !== self.location.origin || url.pathname.startsWith("/v1/")) return;

  event.respondWith(
    fetch(req)
      .then(res => {
        if (res.ok) {
          const clone = res.clone();
          caches.open(VERSION).then(cache => cache.put(req, clone));
        }
        return res;
      })
      .catch(() => caches.match(req, { ignoreSearch: true }).then(m => m || caches.match("./index.html")))
  );
});
