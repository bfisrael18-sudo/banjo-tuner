// Fresh copy when online, saved copy when offline
const CACHE = "banjo-v13";
const FILES = ["./", "index.html", "style.css?v=13", "app.js?v=13", "pitch.js?v=13", "tracker.js?v=13", "scene.js?v=13", "manifest.webmanifest", "icon-180.png", "icon-512.png",
  "art/leather.jpg", "art/poster.webp", "art/peghead.jpg", "art/skin.jpg", "art/star.png",
  "vendor/three.module.js", "vendor/three.core.js", "vendor/RoomEnvironment.js", "vendor/RoundedBoxGeometry.js"];
self.addEventListener("install", e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES))); self.skipWaiting(); });
self.addEventListener("activate", e => e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))));
self.addEventListener("fetch", e => {
  if (e.request.method !== "GET") return;
  // pictures and the 3D library never change within a version, so use the saved copy at once
  if (/\/(art|vendor)\//.test(e.request.url)) return e.respondWith(caches.match(e.request, { cacheName: CACHE }).then(hit => hit || fetch(e.request, { cache: "no-cache" })));
  e.respondWith(fetch(e.request, { cache: "no-cache" }).then(res => {
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); }
    return res;
  }).catch(() => caches.match(e.request).then(hit => hit || caches.match(e.request, { ignoreSearch: true }))));
});
