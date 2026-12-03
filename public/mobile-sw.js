/* 手机端的离线壳：只接管 mobile.html 及其静态资源，不影响桌面版。 */
const CACHE = "muzi-mobile-v7";
// 部署在子路径（GitHub Pages 的 /仓库名/）时，SW 就在这个子路径下
const BASE = new URL("./", self.location.href).pathname;
const url = (path) => `${BASE}${path.replace(/^\//, "")}`;
// Cloudflare Pages 开了 Pretty URLs：/mobile.html 会被 308 跳到 /mobile，两个都算手机端
const PAGE_KEYS = [url("mobile.html"), url("mobile"), BASE, `${BASE}index.html`];

async function cachedPage() {
  for (const key of PAGE_KEYS) {
    const hit = await caches.match(key);
    if (hit) return hit;
  }
  return null;
}

/** 预缓存：拉取页面，解析出打包后的 js/css 一起存下，保证首访后就能离线。 */
async function precacheShell() {
  const cache = await caches.open(CACHE);
  const shell = [url("mobile-manifest.webmanifest"), url("assets/neo/muzi-app-icon-v1.png")];
  // 优先取不带 .html 的地址（Cloudflare Pages 的 Pretty URLs 会 308 跳转，跳转后的响应存不进缓存）
  let page = null;
  for (const candidate of [url("mobile"), url("mobile.html")]) {
    const response = await fetch(candidate, { cache: "reload" }).catch(() => null);
    if (response && response.ok) {
      page = response;
      break;
    }
  }
  if (page) {
    await cache.put(url("mobile"), page.clone()).catch(() => undefined);
    await cache.put(url("mobile.html"), page.clone()).catch(() => undefined);
  }
  for (const target of shell) {
    const response = await fetch(target, { cache: "reload" }).catch(() => null);
    if (response && response.ok) await cache.put(target, response).catch(() => undefined);
  }
  if (!page) return;
  const html = await page.text();
  const assets = [...html.matchAll(/(?:src|href)="([^"]*\/assets\/[^"]+)"/g)].map((match) => match[1]);
  await Promise.all(assets.map(async (asset) => {
    // HTML 里的资源可能已经是带前缀的绝对路径，别再加一次
    const target = asset.startsWith("http") ? asset : asset.startsWith(BASE) ? asset : url(asset);
    const response = await fetch(target).catch(() => null);
    if (response && response.ok) await cache.put(target, response).catch(() => undefined);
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

  // 页面导航：联网优先；断网时回退到缓存里的手机端页面
  if (request.mode === "navigate") {
    const isMobile = PAGE_KEYS.includes(target.pathname);
    event.respondWith((async () => {
      if (isMobile) {
        try {
          const response = await fetch(request);
          const cache = await caches.open(CACHE);
          await cache.put(url("mobile.html"), response.clone()).catch(() => undefined);
          return response;
        } catch (error) {
          const cached = await cachedPage();
          if (cached) return cached;
          throw error;
        }
      }
      return fetch(request);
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
      await cache.put(request, response.clone()).catch(() => undefined);
    }
    return response;
  })());
});
