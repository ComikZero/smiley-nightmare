/* Smiley: Nightmare Dimension — offline cache for iPhone Home Screen / web play */
const CACHE = "smiley-nightmare-v5";
const PRECACHE = [
  "./",
  "./index.html",
  "./manifest.webmanifest",
  "./icon.png",
  "./apple-touch-icon.png",
  "./icon-192.png",
  "./icon-512.png",
  "./smiley-face.png",
  "./audio/smiley-open-your-eyes.mp3",
  "./audio/smiley-where-are-you.mp3",
  "./audio/smiley-i-see-you.mp3",
  "./audio/smiley-little-brother.mp3",
  "./audio/smiley-almost-got-you.mp3",
  "./audio/smiley-chase-chuckle.mp3",
];

async function precacheAll() {
  const cache = await caches.open(CACHE);
  await Promise.all(PRECACHE.map((u) => cache.add(u).catch(() => {})));
  // Discover the hashed JS/CSS bundles referenced by index.html so the very
  // first visit is enough for offline play.
  try {
    const res = await fetch("./index.html", { cache: "no-cache" });
    const html = await res.text();
    const urls = new Set();
    const re = /(?:src|href)=["']([.][/][^"']+)["']/g;
    let m;
    while ((m = re.exec(html))) urls.add(m[1]);
    await Promise.all([...urls].map((u) => cache.add(u).catch(() => {})));
  } catch (e) {
    /* offline during install: runtime caching will fill in later */
  }
}

self.addEventListener("install", (event) => {
  event.waitUntil(precacheAll().then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Navigations: network first (fresh build when online), cached shell offline.
  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put("./index.html", copy)).catch(() => {});
          return res;
        })
        .catch(() => caches.match("./index.html").then((hit) => hit || caches.match("./")))
    );
    return;
  }

  // Assets: cache first, then network (and store).
  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then((hit) => {
      if (hit) return hit;
      return fetch(req).then((res) => {
        if (res && res.ok && res.type === "basic") {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
        }
        return res;
      });
    })
  );
});
