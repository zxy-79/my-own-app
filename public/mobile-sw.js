/* 手机端的离线壳：只接管 /mobile.html 及其静态资源，不影响桌面版。 */
const CACHE = "muzi-mobile-v2";
const SHELL = ["/mobile.html", "/mobile-manifest.webmanifest", "/assets/neo/muzi-app-icon-v1.png"];

/** 预缓存：拉取 mobile.html，解析出打包后的 js/css 一起存下，保证首访后就能离线。 */
async function precacheShell() {
  const cache = await caches.open(CACHE);
  await Promise.all(SHELL.map(async (url) => {
    const response = await fetch(url, { cache: "reload" }).catch(() => null);
    if (response && response.ok) await cache.put(url, response);
  }));
  const page = await fetch("/mobile.html", { cache: "reload" }).catch(() => null);
  if (!page || !page.ok) return;
  await cache.put("/mobile.html", page.clone());
  const html = await page.text();
  const assets = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((match) => match[1]);
  await Promise.all(assets.map(async (url) => {
    const response = await fetch(url).catch(() => null);
    if (response && response.ok) await cache.put(url, response);
  }));
}

self.addEventListener("install", (event) => {
  event.waitUntil(precacheShell().catch(() => undefined).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // 页面导航：联网优先；断网时只有 mobile.html 回退到缓存副本
  if (request.mode === "navigate") {
    const isMobile = url.pathname === "/mobile.html" || url.pathname === "/mobile";
    event.respondWith((async () => {
      try {
        const response = await fetch(request);
        if (isMobile) {
          const cache = await caches.open(CACHE);
          cache.put("/mobile.html", response.clone());
        }
        return response;
      } catch (error) {
        if (!isMobile) throw error;
        const cached = await caches.match("/mobile.html");
        if (cached) return cached;
        throw error;
      }
    })());
    return;
  }

  // 静态资源：缓存优先，命中后直接返回
  event.respondWith((async () => {
    const cached = await caches.match(request);
    if (cached) return cached;
    const response = await fetch(request);
    if (response.ok && url.pathname.startsWith("/assets/")) {
      const cache = await caches.open(CACHE);
      cache.put(request, response.clone());
    }
    return response;
  })());
});
