/*
 * kmner-music-web 线上服务：静态文件托管 + 网易云「发现歌单」代理
 * 由 build-web.mjs 复制为 kmner-music-web/server.mjs
 * 用法：PORT=3000 node server.mjs（平台会自动注入 PORT，必须监听 0.0.0.0）
 */
import http from "http";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const root = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || "0.0.0.0";

const MIME = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".gif": "image/gif",
    ".svg": "image/svg+xml",
    ".ico": "image/x-icon",
    ".woff": "font/woff",
    ".woff2": "font/woff2"
};

function json(res, code, obj) {
    const body = JSON.stringify(obj);
    res.writeHead(code, {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Length": Buffer.byteLength(body),
        "Cache-Control": "no-store"
    });
    res.end(body);
}

/* ---------- 发现歌单代理（与本地 server.mjs 保持一致的字段与分类） ---------- */
const DISCOVER_CATS = new Set([
    "华语", "欧美", "日语", "韩语", "粤语",
    "流行", "摇滚", "民谣", "电子", "舞曲", "说唱", "轻音乐", "爵士", "乡村", "R&B/Soul", "古典", "民族",
    "英伦", "金属", "朋克", "蓝调", "雷鬼", "世界音乐", "拉丁", "New Age", "古风", "后摇", "Bossa Nova",
    "清晨", "夜晚", "学习", "工作", "午休", "下午茶", "地铁", "驾车", "运动", "旅行", "散步", "酒吧",
    "怀旧", "清新", "浪漫", "伤感", "治愈", "放松", "孤独", "感动", "兴奋", "快乐", "安静", "思念",
    "综艺", "影视原声", "ACG", "儿童", "校园", "游戏", "70后", "80后", "90后", "网络歌曲", "KTV", "经典",
    "翻唱", "吉他", "钢琴", "器乐", "榜单", "00后"
]);
const DISCOVER_TTL = 5 * 60 * 1000;
const discoverCache = new Map();

function discoverCover(u) {
    let s = String(u || "").trim();
    if (!s) return "";
    s = s.replace(/^http:\/\//i, "https://").replace(/\?.*$/, "");
    return s + "?param=360y360";
}
function sanitizeDiscover(p) {
    if (!p || typeof p !== "object") return null;
    const id = String(p.id || "").trim();
    if (!id) return null;
    return {
        id: id,
        name: String(p.name || "未命名歌单").slice(0, 200),
        cover: discoverCover(p.coverImgUrl),
        playCount: Math.max(0, Number(p.playCount) || 0),
        trackCount: Math.max(0, Number(p.trackCount) || 0),
        creator: (p.creator && p.creator.nickname) ? String(p.creator.nickname).slice(0, 60) : "",
        tags: Array.isArray(p.tags) ? p.tags.slice(0, 4).map((t) => String(t).slice(0, 20)) : [],
        updateTime: Number(p.updateTime) || 0,
        highQuality: !!p.highQuality
    };
}
async function handleDiscover(req, res) {
    if (req.method !== "GET") return json(res, 405, { error: "只支持 GET" });
    let q;
    try { q = new URL(req.url, "http://x").searchParams; }
    catch (e) { return json(res, 400, { error: "请求格式不正确" }); }

    const mode = q.get("mode") === "high" ? "high" : "hot";
    const cat = q.get("cat") || "全部";
    if (cat !== "全部" && !DISCOVER_CATS.has(cat)) {
        return json(res, 400, { error: "不支持的歌单分类" });
    }
    const limit = Math.max(1, Math.min(50, parseInt(q.get("limit") || "20", 10) || 20));
    const offset = Math.max(0, parseInt(q.get("offset") || "0", 10) || 0);
    const lasttime = String(q.get("lasttime") || "").replace(/[^0-9]/g, "").slice(0, 16);

    const key = [mode, cat, offset, limit, lasttime].join("|");
    const now = Date.now();
    const hit = discoverCache.get(key);
    if (hit && hit.expires > now) return json(res, 200, hit.data);

    let upstream;
    if (mode === "high") {
        upstream = "https://music.163.com/api/playlist/highquality/list?cat=" + encodeURIComponent(cat) +
            "&limit=" + limit + "&total=true" + (lasttime ? "&lasttime=" + lasttime : "");
    } else {
        upstream = "https://music.163.com/api/playlist/list?cat=" + encodeURIComponent(cat) +
            "&order=hot&offset=" + offset + "&limit=" + limit + "&total=true";
    }
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 10000);
    try {
        const up = await fetch(upstream, {
            signal: ctrl.signal,
            headers: {
                "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36",
                "Referer": "https://music.163.com/",
                "Accept": "application/json, text/plain, */*"
            }
        });
        clearTimeout(timer);
        if (!up.ok) throw new Error("上游 HTTP " + up.status);
        const raw = await up.json();
        const list = Array.isArray(raw.playlists) ? raw.playlists : [];
        const items = list.map(sanitizeDiscover).filter(Boolean);
        const last = list[list.length - 1];
        const data = {
            ok: true,
            mode: mode,
            cat: cat,
            limit: limit,
            offset: mode === "high" ? 0 : offset,
            total: Math.max(0, Number(raw.total) || 0),
            more: !!raw.more && items.length > 0,
            nextOffset: mode === "high" ? 0 : offset + items.length,
            nextLasttime: (mode === "high" && last) ? (Number(last.updateTime) || 0) : 0,
            fetchedAt: new Date().toISOString(),
            items: items
        };
        if (discoverCache.size >= 200) {
            for (const [k, v] of discoverCache) { if (v.expires <= now) discoverCache.delete(k); }
            if (discoverCache.size >= 200) discoverCache.delete(discoverCache.keys().next().value);
        }
        discoverCache.set(key, { expires: now + DISCOVER_TTL, data });
        return json(res, 200, data);
    } catch (e) {
        clearTimeout(timer);
        if (hit) return json(res, 200, Object.assign({}, hit.data, { stale: true }));
        const msg = e && e.name === "AbortError" ? "上游请求超时" : (e && e.message) || "网络错误";
        return json(res, 502, { error: "网易云歌单接口暂时不可用：" + msg });
    }
}

/* ---------- 静态文件 ---------- */
function serveStatic(req, res, pathname) {
    const urlPath = pathname === "/" ? "/index.html" : pathname;
    let decoded;
    try { decoded = decodeURIComponent(urlPath); } catch (e) { decoded = urlPath; }
    // 不对外暴露服务端脚本与包描述
    if (/(^|\/)(server\.mjs|package\.json)$/.test(decoded)) {
        res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
        return res.end("404");
    }
    const filePath = path.resolve(root, "." + decoded);
    if (filePath !== root && !filePath.startsWith(root + path.sep)) {
        res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
        return res.end("forbidden");
    }
    fs.readFile(filePath, (err, buf) => {
        if (err) {
            res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
            return res.end("404 not found");
        }
        const ext = path.extname(filePath).toLowerCase();
        const noCache = [".html", ".js", ".css", ".json"].indexOf(ext) !== -1;
        res.writeHead(200, {
            "Content-Type": MIME[ext] || "application/octet-stream",
            "Cache-Control": noCache ? "no-store" : "public, max-age=3600"
        });
        res.end(buf);
    });
}

const server = http.createServer((req, res) => {
    let pathname = "/";
    try { pathname = new URL(req.url, "http://" + HOST).pathname; }
    catch (e) { pathname = req.url.split("?")[0]; }
    if (pathname === "/api/discover") return handleDiscover(req, res);
    if (pathname === "/healthz") return json(res, 200, { ok: true });
    if (req.method !== "GET" && req.method !== "HEAD") {
        res.writeHead(405, { "Content-Type": "text/plain; charset=utf-8" });
        return res.end("method not allowed");
    }
    serveStatic(req, res, pathname);
});

server.on("error", (e) => {
    console.error("服务器启动失败：", e.message);
    process.exit(1);
});
server.listen(PORT, HOST, () => {
    console.log("kmner-music-web 已启动： http://127.0.0.1:" + PORT + "/index.html");
});
