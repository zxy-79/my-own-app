/* 手机端的离线壳：只接管 mobile.html 及其静态资源，不影响桌面版。 */
const CACHE = "muzi-mobile-v4";
// 部署在子路径（GitHub Pages 的 /仓库名/）时，SW 就在这个子路径下
const BASE = new URL("./", self.location.href).pathname;
const url = (path) => `${BASE}${path.replace(/^\//, "")}`;

/** 预缓存：拉取 mobile.html，解析出打包后的 js/css 一起存下，保证首访后就能离线。 */
async function precacheShell() {
  const cache = await caches.open(CACHE);
  const shell = [url("mobile.html"), url("mobile-manifest.webmanifest"), url("assets/neo/muzi-app-icon-v1.png")];
  await Promise.all(shell.map(async (target) => {
    const response = await fetch(target, { cache: "reload" }).catch(() => null);
    if (response && response.ok) await cache.put(target, response);
  }));
  const page = await fetch(shell[0], { cache: "reload" }).catch(() => null);
  if (!page || !page.ok) return;
  await cache.put(shell[0], page.clone());
  const html = await page.text();
  const assets = [...html.matchAll(/(?:src|href)="([^"]*\/assets\/[^"]+)"/g)].map((match) => match[1]);
  await Promise.all(assets.map(async (asset) => {
    // GitHub Pages 下 HTML 里的资源已经是带前缀的绝对路径，别再加一次
    const target = asset.startsWith("http") ? asset : asset.startsWith(BASE) ? asset : url(asset);
    const response = await fetch(target).catch(() => null);
    if (response && response.ok) await cache.put(new Request(target), response);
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
  const target = new URL(request.url);
  if (target.origin !== self.location.origin) return;

  // 页面导航：联网优先；断网时只有手机端的地址回退到缓存副本
  if (request.mode === "navigate") {
    const isMobile = target.pathname === url("mobile.html") || target.pathname === BASE || target.pathname === `${BASE}index.html`;
    event.respondWith((async () => {
      try {
        const response = await fetch(request);
        if (isMobile) {
          const cache = await caches.open(CACHE);
          cache.put(url("mobile.html"), response.clone());
        }
        return response;
      } catch (error) {
        if (!isMobile) throw error;
        const cached = await caches.match(url("mobile.html"));
        if (cached) return cached;
        throw error;
      }
    })());
    return;
  }

  // 静态资源：缓存优先
  event.respondWith((async () => {
    const cached = await caches.match(request);
    if (cached) return cached;
    const response = await fetch(request);
    if (response.ok && target.pathname.includes("/assets/")) {
      const cache = await caches.open(CACHE);
      cache.put(request, response.clone());
    }
    return response;
  })());
});
