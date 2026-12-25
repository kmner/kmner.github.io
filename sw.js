/* kmner-music 离线壳：网络优先，断网时回退缓存 */
const CACHE = "kmner-music-v10";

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
    if (url.pathname.indexOf("/api/") === 0) return; // 动态接口不入缓存，避免车机拿到旧数据
    e.respondWith(
        fetch(req)
            .then((res) => {
                if (res && res.ok) {
                    const copy = res.clone();
                    caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => { });
                }
                return res;
            })
            .catch(() =>
                caches.match(req).then((hit) => hit || caches.match("./index.html"))
            )
    );
});
