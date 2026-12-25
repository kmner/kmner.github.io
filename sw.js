/* kmner-music 离线壳：缓存优先（车机重复打开几乎零页面流量），发新版升级 CACHE 名自动刷新 */
const CACHE = "kmner-music-v11";

self.addEventListener("install", () => {
    self.skipWaiting();
});

self.addEventListener("activate", (e) => {
    e.waitUntil(
        caches.keys()
            .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
            .then(() => self.clients.claim())
    );
});

self.addEventListener("fetch", (e) => {
    const req = e.request;
    if (req.method !== "GET") return;
    const url = new URL(req.url);
    if (url.origin !== location.origin) return;   // 接口/音频/CDN 交给浏览器
    if (url.pathname.indexOf("/api/") === 0) return; // 动态接口不入缓存
    e.respondWith(
        caches.match(req).then((hit) => {
            if (hit) return hit;                  // 命中缓存直接返回，不再消耗流量
            return fetch(req).then((res) => {
                if (res && res.ok) {
                    const copy = res.clone();
                    caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => { });
                }
                return res;
            }).catch(() => caches.match("./index.html"));
        })
    );
});
