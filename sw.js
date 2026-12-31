const CACHE_NAME = "fm26-cache-v22";

const CORE_ASSETS = [
  "./",
  "./index.html",
  "./style.css",
  "./menus.css",
  "./race.css",
  "./mobile.css",
  "./mobile.js",
  "./logger.js",
  "./data.js",
  "./audio.js",
  "./audio-worklet.js",
  "./planner.js",
  "./view3d.js",
  "./net2p.js",
  "./rules.js",
  "./race.js",
  "./caos.js",
  "./lobby-core.js",
  "./tips.js",
  "./menus.js",
  "./lobby-ui.js",
  "./engine.js",
  "./vendor/three.min.js",
  "./vendor/peerjs.min.js",
  "./icon.svg",
  "./manifest.json",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(CORE_ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            // Only our own caches: the github.io origin may host other projects
            .filter((key) => key.startsWith("fm26-cache-") && key !== CACHE_NAME)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  let url;
  try {
    url = new URL(req.url);
  } catch {
    return;
  }

  // Never intercept WebSockets, PeerJS/WebRTC signaling, or cross-origin requests
  if (url.protocol === "ws:" || url.protocol === "wss:") return;
  if (url.hostname === "0.peerjs.com" || url.hostname.endsWith(".peerjs.com")) return;
  if (url.origin !== self.location.origin) return;

  // Network-first with cache fallback for same-origin requests
  event.respondWith(
    fetch(req)
      .then((networkResp) => {
        if (networkResp && networkResp.ok && networkResp.type === "basic") {
          const copy = networkResp.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
        }
        return networkResp;
      })
      .catch(() =>
        caches.match(req, { ignoreSearch: true }).then((cached) => {
          if (cached) return cached;
          if (req.mode === "navigate") {
            return caches.match("./index.html");
          }
          return Response.error();
        })
      )
  );
});
