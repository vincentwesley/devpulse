// DevPulse service worker, emitted as /sw.js by vite.config.ts with a per-build cache id.
const V = "__BUILD__";
const API = `api-${V}`, ASSETS = `assets-${V}`, PAGE = `page-${V}`, IMG = `img-${V}`;

// Save the shell right away: a visitor who only ever opened a project page (a shared link) can still open the site offline.
const SHELL = ["/", "/logo-init.js"];
const keep = async (url) => {
  const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
  if (res.ok) await (await caches.open(PAGE)).put(url, res);
};
self.addEventListener("install", (e) => e.waitUntil(Promise.allSettled(SHELL.map(keep)).then(() => self.skipWaiting())));
self.addEventListener("activate", (e) =>
  e.waitUntil(
    caches.keys()
      .then((ks) => Promise.all(ks.filter((k) => ![API, ASSETS, PAGE, IMG].includes(k)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  ),
);

// Tell the page it is looking at a saved copy (it shows a one-line note).
const saved = (e) => {
  try { e.waitUntil(self.clients.matchAll().then((cs) => cs.forEach((c) => c.postMessage({ stale: true })))); } catch { /* the note is a nicety: never break the answer */ }
};

const WAIT_MS = 8000; // with a saved copy at hand, a server that hasn't answered by then counts as failing (the page gives up at 15 s)
const SLOW_MS = 30_000; // after one wait like that, the rest of the page comes straight from the saved copy, not 8 s apiece
let slowUntil = 0;
const bad = (res) => !res || res === "late" || res.status >= 500 || res.status === 429;
/** Network first; when it fails, answers with an error or takes too long, the saved copy (and say so). `store`: keep good answers under `key`. */
async function networkFirst(e, req, cacheName, key = req, store = true) {
  const cache = await caches.open(cacheName);
  const net = fetch(req).then((res) => {
    slowUntil = 0;
    if (store && res.ok) e.waitUntil(cache.put(key, res.clone()).catch(() => {}));
    return res;
  }).catch(() => null);
  const hit = await cache.match(key);
  const wait = Date.now() < slowUntil ? 0 : WAIT_MS;
  const res = hit ? await Promise.race([net, new Promise((r) => setTimeout(r, wait, "late"))]) : await net;
  if (res === "late") slowUntil = Date.now() + SLOW_MS;
  if (hit && bad(res)) {
    e.waitUntil(net); // a late answer is still kept for the next visit
    saved(e);
    return hit;
  }
  return res ?? Response.error();
}

// Cover images (/img/<name>?v=hash): cache-first keyed on the full URL incl. query, so a new ?v= misses and refetches; only only 200s, newest 30 kept.
async function imgFirst(e, r) {
  const c = await caches.open(IMG);
  const hit = await c.match(r);
  if (hit) return hit;
  const res = await fetch(r);
  if (res.status === 200)
    e.waitUntil(c.put(r, res.clone()).then(() => c.keys()).then((ks) => Promise.all(ks.slice(0, -30).map((k) => c.delete(k)))).catch(() => {}));
  return res;
}

self.addEventListener("fetch", (e) => {
  const r = e.request;
  const u = new URL(r.url);
  if (r.method !== "GET" || u.origin !== location.origin) return;
  if (u.pathname.startsWith("/api/")) e.respondWith(networkFirst(e, r, API));
  else if (u.pathname.startsWith("/assets/"))
    e.respondWith(caches.open(ASSETS).then(async (c) => (await c.match(r)) ?? fetch(r).then((res) => { if (res.ok) e.waitUntil(c.put(r, res.clone()).catch(() => {})); return res; })));
  else if (u.pathname.startsWith("/img/")) e.respondWith(imgFirst(e, r));
  else if (u.pathname === "/logo-init.js") // blocks the first paint: the saved one at once, a newer one for next time
    e.respondWith(caches.match(r).then((hit) => { const net = keep(u.pathname).catch(() => {}); if (hit) e.waitUntil(net); return hit ?? fetch(r); }));
  else if (r.mode === "navigate" && (u.pathname.startsWith("/p/") || u.pathname === "/week" || u.pathname === "/year")) // project page, This week, the year: network, else the saved "/" shell (same app)
    e.respondWith(networkFirst(e, r, PAGE, "/", false));
  else if (r.mode === "navigate" && u.pathname === "/") e.respondWith(networkFirst(e, r, PAGE, "/"));
});
