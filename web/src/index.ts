import express, { type NextFunction, type Request, type Response } from "express";
import crypto from "node:crypto";
import fs from "node:fs";
import { coverBeside, saveDirs } from "./landed.js";
import { thumbCover } from "./thumb.js";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ZipFile } from "yazl";
import {
    capabilityFor,
    fetchCharts,
    stationNextTracks,
    hasUserToken,
    itemDetail,
    personalShelves,
    type ItemDetail,
    searchCatalog,
    ALL_CODECS,
    songFormats,
    withFormats,
    collectionTracks,
    collectionFormats,
    formatsFromCatalog,
    musicVideoInfo,
    SEARCH_TYPES,
    SEARCH_TRACK_PROBE_LIMIT,
    type TrackCapability
} from "./ampmusic.js";
import { formatsFromTraits, presentFormat, type AudioFormatView } from "./audioformat.js";
import { mapLimit } from "./concurrency.js";
import type { AudioFormat } from "./format.js";

/**
 * 音乐视频的「编码」标识。
 *
 * 它**不是**编码 —— MV 由链接决定，引擎不需要任何标志。之所以仍然放进 codec 字段：
 * 任务记录、重试、界面都需要一个单一的字段来表达"这个任务下的是什么"，
 * 为 MV 新开一套字段只会让每个消费点都要判断两种形状。
 */
const MV_CODEC = "mv";

/*
 * 目录数据的缓存时长。
 * 榜单是编辑维护的（几天才动一次），个性化货架 Apple 每天刷新；两者都没必要
 * 每次进发现页都重抓。界面上的「刷新」按钮传 refresh=1 强制绕过。
 */
const CHARTS_TTL = 6 * 3600_000;
const DISCOVER_TTL = 2 * 3600_000;
import {
    attachUser,
    clearSession,
    hashPassword,
    issueSession,
    readRequestCookie,
    requireAuth,
    seedAdmin,
    verifyPassword
} from "./auth.js";
import { clearLocaleCache, config, language, storefront } from "./config.js";
import { isRadioPlayable, prepareRadioTrack, radioTrackFile } from "./radio.js";
import { explicitJobOptions } from "./jobopts.js";
import { cancelJob, enqueue, isActive, queueDepth, reconcileOnBoot, subscribe } from "./queue.js";
import { resolveRegionPlan, regionLabel, type RegionDeps, type RegionPlan } from "./region.js";
import { progressFromLog } from "./progress.js";
import { buildRecommendations } from "./recommend.js";
import { buildListening, recordListening } from "./listening.js";
import { engineConfigPath, jobConfigDir, removeJobConfigDir } from "./ripper.js";
import {
    editableFields,
    lyricOptionsFromConfig,
    maskConfigText,
    qualityCeilingsFromConfig,
    SECRET_KEYS,
    tryLoadEngineConfig,
    writeEngineConfig
} from "./engineconf.js";
import { beginDirectDownload, cleanupDirectJob, cleanupDirectJobs, cleanupExpiredDirectJobs, cleanupOrphanDirectDirs, directJobDir, endDirectDownload, isDirectJobPath } from "./direct.js";
import { cachePath, isCached, keyForPath, transcodeStream, transcodeToCache } from "./playcache.js";
import { sanitizeJobMeta, store } from "./store.js";
import { getRuntimeStatus } from "./runtime.js";
import {
  clearLyricsCache,
  jellyfinAddToPlaylist,
  jellyfinAlbum,
  jellyfinAlbums,
  jellyfinArtist,
  jellyfinArtists,
  jellyfinConfigured,
  jellyfinCreatePlaylist,
  jellyfinImage,
  jellyfinLyrics,
  jellyfinPlaylist,
  jellyfinPlaylists,
  jellyfinSearch,
  jellyfinSetFavorite,
  jellyfinStatus,
  jellyfinStream,
  jellyfinTracks
} from "./jellyfin.js";
import { clearLyricProviderCache, getLyricSourcesPayload, resolveLyricsWithProviders, updateLyricSources } from "./lyrics.js";
import { readLocalTrackLyrics } from "./locallyrics.js";
import { normalizeRegion, parseAppleMusicUrl } from "./urlinfo.js";
import { cached, clearCache, hydrate as hydrateTtlCache, setPersist as persistTtlCache, type CacheSnapshot } from "./ttlcache.js";

/**
 * 发现页商店选择（按浏览器记忆）。
 *
 * 配置里的 storefront 是全局默认；发现页切换商店是当前浏览器的浏览偏好。
 * 之前只写在 ?region= 里，点进专辑再点侧栏「发现」就丢了。缓存到 cookie 后，
 * 离开再回来、刷新页面都保持上次选的商店；在配置页保存新的默认地区时清掉它。
 */
const BROWSE_REGION_COOKIE = "amdl_region";
function cookieRegion(req: Request): string {
    return normalizeRegion(readRequestCookie(req, BROWSE_REGION_COOKIE)) ?? "";
}
function browseRegion(req: Request): string {
    return normalizeRegion(req.query["region"]) ?? cookieRegion(req) ?? "";
}
const here = path.dirname(fileURLToPath(import.meta.url));
const app = express();
/** 导出给测试用（test/search-stream.test.mjs 自己 listen 到一个随机端口）。 */
export { app };

app.set("view engine", "ejs");
app.set("views", path.join(here, "..", "views"));
app.disable("x-powered-by");
app.use(express.urlencoded({ extended: false }));
app.use(express.json({ limit: "64kb" }));
app.use("/static", express.static(path.join(here, "..", "public")));
/* 有些浏览器/书签仍会直接请求 /favicon.ico；转到真正的 SVG，避免又一次 404。 */
app.get("/favicon.ico", (_req: Request, res: Response) => res.redirect(308, "/static/favicon.svg?v=3"));
/* React 前端（迁移预览）：/app 提供构建产物，/next 提供带 boot 数据的 HTML 外壳。 */
/*
 * app.js 不带版本查询：Vite 的 chunk 会 import "../app.js"（无查询），
 * 如果入口带 ?v= 就会被当成第二个模块，整个 main 执行两遍，React 页面 root
 * 也会建两份 —— 任务/配置页切走时的 removeChild 冲突正是这个原因。
 * 这里用 no-cache + ETag 保证每次都校验，不靠 URL 版本。
 */
app.use(
    "/app",
    express.static(path.join(here, "..", "public", "app"), {
        setHeaders(res, filePath) {
            if (filePath.endsWith(".js") || filePath.endsWith(".css")) {
                res.setHeader("cache-control", "no-cache");
            }
        }
    })
);

app.use(attachUser);

/*
 * 封面：只服务**音频文件所在目录下的 cover.jpg**。
 *
 * 为什么不直接 express.static(MUSIC_DIR)：那等于把整个音乐目录（含所有音频）
 * 变成 HTTP 可读，而这个站点大概率挂在公网/反代后面 —— 音频文件通常几十上百 MB，
 * 不该被随手拖走。所以这里只认「一个曲目的 path」这一种输入，
 * 且必须先确认它落在引擎的落盘目录里（saveDirs()，见 landed.ts）。
 *
 * 三重限制，缺一不可：
 *   1. 路径必须解析到某个已知落盘目录之下（含目录判定，防 ../ 穿越）
 *   2. 文件名固定为 cover.jpg，不接受用户指定的文件名
 *   3. 必须登录
 * 即便如此仍然只暴露封面本身，不暴露同名目录里的其它文件。
 */
app.get("/api/cover", requireAuth, (req: Request, res: Response) => {
    const raw = String(req.query["path"] ?? "");
    if (!raw) {
        res.status(400).json({ error: "missing path" });
        return;
    }
    const resolved = path.resolve(raw);
    const roots = saveDirs().map((d) => path.resolve(d));
    // 包含性判定：必须是某个落盘目录的真子路径（目录本身不算）
    const inside = roots.some((r) => resolved.startsWith(r + path.sep));
    if (!inside) {
        res.status(404).json({ error: "not found" });
        return;
    }
    const file = coverBeside(resolved);
    if (!file) {
        res.status(404).json({ error: "no cover" });
        return;
    }
    /*
     * `?w=` 让封面按需缩到指定宽度。
     *
     * 磁盘上的 cover.jpg 是**内嵌到音频里的原图**，实测常见 2-5MB
     * （最大一张 4.9MB）。音乐库一页 9 张卡、每张显示 187 CSS px，
     * 却要下 30MB+ 的图 —— 这是实打实的浪费，尤其在 NAS 上走千兆内网也慢。
     *
     * 缩到 2x 显示宽度就够了：187 * 2 = 374，取 400。
     * 不带 w 参数时仍然原样返回（老链接与直接打开封面都不受影响）。
     *
     * 缩放在**内存里**做，不落盘：封面是只读产物，生成缓存文件会引入
     * 清理与失效问题，而一次缩放的 CPU 开销远小于省下的传输。
     */
    const wantW = Number(req.query["w"] ?? 0);
    if (!Number.isFinite(wantW) || wantW <= 0 || wantW > 2000) {
        res.sendFile(file, { maxAge: "1h" }, (err) => {
            if (err && !res.headersSent) res.status(404).json({ error: "not found" });
        });
        return;
    }
    thumbCover(file, Math.round(wantW), (err, buf, mime) => {
        if (err || !buf) {
            /* 缩放失败就退回原图：宁可多传一点，也不要给用户一个破图 */
            res.sendFile(file, { maxAge: "1h" }, (e2) => {
                if (e2 && !res.headersSent) res.status(404).json({ error: "not found" });
            });
            return;
        }
        res.type(mime ?? "image/jpeg").set("Cache-Control", "public, max-age=3600").send(buf);
    });
});

// 供视图高亮当前导航项
app.use((req: Request, res: Response, next) => {
    res.locals.current = req.path;
    next();
});

// 顶栏的遥测胶囊（队列 / wrapper 后端 / 商店）要在**每个页面**都拿得到，
// 所以挂在全局而不是逐个 render 里传 —— 漏一个页面顶栏就少一块。
// 顺带把 engineDir 这类部署信息也放进来：顶栏是"这台机器现在什么状态"的最短路径。
app.use((_req: Request, res: Response, next) => {
    const q = queueDepth();
    res.locals.telemetry = {
        running: q.running,
        pending: q.pending,
        storefront: storefront(),
        liteServer: config.liteServer
    };
    next();
});

// 静态资源版本号：内容一变就变 —— 否则浏览器会继续用缓存里的旧 app.js
// （曾导致「新功能已部署但界面上看不到」）。模板里以 ?v= 引用。
//
// 把 public/ 下**所有**文件都算进去，而不是写死入口文件名：
// 漏掉一个文件名就等于「改了它但版本号不变」——search.js 就正好踩过这个坑。
// 文件名也参与哈希，这样增删文件同样会推动版本号。
app.locals.assetVersion = ((): string => {
    /*
     * 递归哈希：前端构建产物在 public/app 下（含 chunks/），只算顶层文件会让
     * app.js 改了、版本号却不变 —— 浏览器继续用旧包。相对路径也参与哈希，
     * 这样新增/删除 chunk 同样会推动版本号。
     */
    try {
        const root = path.join(here, "..", "public");
        const h = crypto.createHash("sha1");
        const walk = (dir: string, rel: string): void => {
            for (const name of fs.readdirSync(dir).sort()) {
                const abs = path.join(dir, name);
                const key = rel ? `${rel}/${name}` : name;
                try {
                    const st = fs.statSync(abs);
                    if (st.isDirectory()) {
                        walk(abs, key);
                    } else if (st.isFile()) {
                        h.update(key);
                        h.update(fs.readFileSync(abs));
                    }
                } catch {
                    /* 不可读的文件跳过：版本号少一项，总比整个页面起不来强 */
                }
            }
        };
        walk(root, "");
        return h.digest("hex").slice(0, 8);
    } catch {
        return "dev";
    }
})();

/* ------------------------------------------------- 页面用的音质明细小工具 */

/**
 * 给搜索结果补上音质明细，供视图直接渲染。
 *
 * 设计约束：
 *   * **不用 traits 猜数字**。位深/采样率只有 master playlist 说得准，所以这里真的去取；
 *     取不到就是空数组，视图显示"未取到"，而不是硬写一个 16/44.1。
 *   * 探测失败**不能让搜索页报错** —— 音质是附加信息，目录搜索结果本身才是主功能。
 *   * 只对 `song`/`album` 探测：artist 没有音质可言，music-video 走的是视频轨道
 *     （MV 没有位深/采样率，界面上给一个"下载 MV"按钮即可）。
 *   * 交给视图的必须是 presentFormat 的**呈现形态**（含 detail/label），
 *     不是原始 AudioFormat —— 否则 EJS 里取 f.detail 全是空字符串（上线时实测到过）。
 *   * 曲目**优先用目录直接给的 enhancedHls**（搜索响应里就有，约 100ms），
 *     不去问 wrapper-lite（每次约 780ms）。这是搜索从 19 秒降到几秒的关键。
 *   * 仍要限并发并给专辑设首数上限：12 条结果各拉整张专辑的清单，不加约束同样会拖垮页面。
 */
const SEARCH_PROBE_LIMIT = 3;

function decorateFormats(
    items: Array<{ id: string; type: string; traits?: string[] }>
): Array<{ formats: AudioFormatView[] }> {
    return items.map((item) => ({ formats: formatsFromTraits(item.traits).map(presentFormat) }));
}

/** 搜索页：从目录自带 traits 构建音质芯片，零额外请求。 */
function decorateSearchResults(
    results: Array<{ id: string; type: string; enhancedHls?: string; traits?: string[] }>
): Array<{ id: string; type: string; enhancedHls?: string; traits?: string[] }> {
    return results.map((r, i) => ({ ...r, formats: decorateFormats([r])[0].formats || [] }));
}

/**
 * 单曲的音质明细（解析链接预览用）。非法 id 直接返回空 —— 不拿一个空 id 去打 wrapper。
 * 专辑/播放列表走 ampmusic.withFormats（逐曲探测再合并）。
 */
async function formatsFor(id: string): Promise<AudioFormat[]> {
    if (!/^\d+$/.test(id)) return [];
    try {
        return await songFormats(id);
    } catch {
        return [];
    }
}

/**
 * 探测音质的总时限：宁可界面先出来显示"未知"，也不要卡住整个解析预览。
 * 专辑/播放列表是逐曲探测的，长列表下这个兜底保证预览不会无限期挂着。
 */
const FORMAT_PROBE_BUDGET_MS = 20_000;

async function attachFormats(cap: TrackCapability, storefrontOverride?: string, limit?: number): Promise<TrackCapability> {
    const budget = new Promise<TrackCapability>((resolve) =>
        setTimeout(() => resolve(cap), FORMAT_PROBE_BUDGET_MS)
    );
    try {
        return await Promise.race([withFormats(cap, storefrontOverride, limit), budget]);
    } catch {
        return cap;
    }
}

/* ------------------------------------------------------------ 视图辅助函数 */

/*
 * 把 Apple 链接变成一句人能读的标签：`周杰伦-muliebritty · 677907037`。
 *
 * 为什么需要：JobMeta 是后加的字段，历史任务记录里没有标题/艺人。
 * 它们的 URL 带百分号编码（`%E5%91%A8%E6%9D%B0%E4%BC%A6`），直接当标题会让
 * 整页变成一堆乱码 —— 这正是重构前的老毛病。
 *
 * 只用于**展示**：引擎只认 URL，返回值不参与任何行为判断。
 * 放在这里（由 app.locals 注入）而不是各视图各写一份，是因为检视器与队列行都要用；
 * 与 art 一样，避免两处副本漂移。
 */
app.locals.linkLabel = (u: string): string => {
    try {
        const parts = new URL(u).pathname.split("/").filter(Boolean);
        // /cn/album/名字/1465693512?i=… → 第 2 段是中文名，第 3 段是 id
        const name = parts[2] ? decodeURIComponent(parts[2]) : "";
        const id = parts[3] || parts[parts.length - 1] || "";
        if (name && id) return `${name} · ${id}`;
        return name || id || u;
    } catch {
        return u;
    }
};


/* ------------------------------------------------------------ 流式搜索结果 */

/**
 * 把搜索结果**流式**推给浏览器（NDJSON，一行一个事件）。
 *
 * 用户的原始抱怨是「没有任何状态显示，一定是请求完才显示结果」——
 * 根因是搜索页把目录搜索与音质探测串在一次服务端渲染里。
 *
 * 现在只有一步：`meta` → `total` → 逐条 `card`。
 *
 * 曾经的"骨架 + 逐条回填"两阶段是为音质探测（每条问 wrapper 约 780ms，26 条实测
 * 23.9 秒）而设计的。但音质**档位**其实目录搜索结果就自带（`audioTraits`，零请求），
 * 于是换成从 traits 出芯片 —— 回填这件事没有了存在理由，配套的 worker 队列、
 * pendingFill 兜底、data-fill-id 骨架一起删掉。
 *
 * 具体的 kHz/位深仍然只在解析预览里给（那才是必须问 wrapper 的地方），
 * 理由见 audioformat.ts 的 formatsFromTraits 注释。
 *
 * 客户端断开（按 Esc、关标签）时写会抛错，这里一律当成"提前收工"。
 */
async function streamSearchResults(req: Request, res: Response, q: string, region: string): Promise<void> {
    res.writeHead(200, {
        "content-type": "application/x-ndjson; charset=utf-8",
        "cache-control": "no-store, no-transform",
        // 反向代理/隧道不要缓冲：x-accel-buffering 给 nginx，no-transform 给中间层
        "x-accel-buffering": "no",
        connection: "keep-alive"
    });
    let alive = true;
    const write = (obj: unknown): boolean => {
        if (!alive) return false;
        try {
            res.write(`${JSON.stringify(obj)}\n`);
            return true;
        } catch {
            alive = false;
            return false;
        }
    };
    const end = (): void => {
        if (!alive) return;
        alive = false;
        try {
            res.end();
        } catch {
            /* 连接已经没了 */
        }
    };
    const onClose = (): void => {
        alive = false;
    };
    req.on("close", onClose);

    // 心跳：目录搜索阶段可能几秒没有任何字节，代理与浏览器都更容易把这种连接当死连接。
    // 注释行不是合法 JSON，客户端会直接忽略 —— 与 jobs 的 SSE 用同一套约定。
    const beat = setInterval(() => {
        if (!alive || res.writableEnded) {
            alive = false;
            return;
        }
        try {
            res.write(": ping\n\n");
        } catch {
            alive = false;
        }
    }, 15_000);

    try {
        write({ type: "meta", q, region: region || "", regionName: regionLabel(region || storefront()) });

        let items: Awaited<ReturnType<typeof searchCatalog>> = [];
        try {
            items = await searchCatalog(q, SEARCH_TYPES, 12, region || undefined);
        } catch (err) {
            write({ type: "error", message: err instanceof Error ? err.message : String(err) });
            return;
        }
        if (!alive) return;
        write({ type: "total", total: items.length });

        for (const r of items) {
            if (!alive) return;
            const decorated = decorateFormats([r])[0];
            write({ type: "item", item: { ...r, formats: decorated.formats } });
        }
        write({ type: "done" });
    } finally {
        clearInterval(beat);
        req.off("close", onClose);
        end();
    }
}

/** 搜索结果流式接口：发现页的内联搜索走这条；旧的 /search 链接会重定向到发现页。 */
app.get("/api/search/stream", requireAuth, async (req: Request, res: Response) => {
    const q = String(req.query["q"] ?? "").trim();
    const region = normalizeRegion(req.query["region"]) ?? "";
    if (!q) {
        res.status(400).json({ error: "missing q" });
        return;
    }
    await streamSearchResults(req, res, q, region);
});

/* ------------------------------------------------------------------ pages */

/*
 * 页面全部由 React 前端渲染（web/app），这里只负责把「这一页需要的数据」
 * 以 boot 的形式注入 HTML 外壳。旧 EJS 页面仍保留在 views/ 里作为
 * 无 JS 的降级参考与单测夹具，但**不再被页面路由使用**。
 */
const NEXT_BASE = "/next";
const NEXT_REGIONS = [
    { value: "", label: "默认" },
    { value: "cn", label: "中国 cn" },
    { value: "jp", label: "日本 jp" },
    { value: "us", label: "美国 us" },
    { value: "gb", label: "英国 gb" },
    { value: "kr", label: "韩国 kr" },
    { value: "hk", label: "香港 hk" },
    { value: "tw", label: "台湾 tw" },
    { value: "sg", label: "新加坡 sg" },
    { value: "de", label: "德国 de" },
    { value: "fr", label: "法国 fr" },
    { value: "ca", label: "加拿大 ca" },
    { value: "au", label: "澳大利亚 au" }
];

type Boot = Record<string, unknown> & { path: string; base: string };

function renderNext(res: Response, boot: Boot, status = 200): void {
    if (status !== 200) res.status(status);
    res.render("next", { boot: { ...boot, features: { jellyfin: jellyfinConfigured() } } });
}

function username(res: Response): string {
    return (res.locals.user as { username: string }).username;
}

function requireNextAuth(req: Request, res: Response, next: NextFunction): void {
    if (!res.locals.user) {
        res.redirect(NEXT_BASE + "/login");
        return;
    }
    next();
}

function bootLogin(base: string, req: Request): Boot {
    return {
        path: "login",
        base,
        firstRun: store.users().length === 0,
        error: typeof req.query["error"] === "string" ? req.query["error"] : null
    };
}

function bootDiscover(base: string, res: Response, req: Request): Boot {
    const q = String(req.query["q"] ?? "").trim();
    /* 显式 ?region= 优先；否则沿用本浏览器上次在发现页选的商店，最后才回落到 config 默认。 */
    const region = browseRegion(req);
    const active = region || storefront();
    return {
        path: "discover",
        base,
        user: username(res),
        ...(q ? { q } : {}),
        ...(region ? { region } : {}),
        storefront: active,
        regionLabel: regionLabel(active),
        regions: NEXT_REGIONS,
        ceilings: qualityCeilingsFromConfig()
    };
}

/** 旧的独立搜索页已取消；把链接与任务页的关键词搜索转进发现页的内联搜索。 */
function redirectToDiscoverSearch(base: string, req: Request, res: Response): void {
    const params = new URLSearchParams();
    const q = String(req.query["q"] ?? "").trim();
    const region = browseRegion(req);
    if (q) params.set("q", q);
    if (region) params.set("region", region);
    const query = params.toString();
    res.redirect(302, `${base}/${query ? `?${query}` : ""}`);
}

function bootJobs(base: string, res: Response, req: Request): Boot {
    const jobs = store.jobs().slice().reverse().map((j) => ({
        id: j.id,
        url: j.url,
        codec: j.codec,
        status: j.status,
        createdAt: j.createdAt,
        startedAt: j.startedAt ?? null,
        finishedAt: j.finishedAt ?? null,
        error: j.error ?? null,
        summary: j.summary ?? null,
        meta: j.meta ?? null,
        region: j.region ?? null,
        options: j.options ?? {},
        direct: j.direct === true,
        directCleaned: j.directCleaned === true,
        tracksCount: j.tracks.length,
        progress: progressFromLog(j.log)
    }));
    const selId = Number(req.query["job"]);
    const selectedId = (Number.isFinite(selId) && jobs.some((j) => j.id === selId) ? selId : jobs[0]?.id) ?? null;
    return {
        path: "jobs",
        base,
        user: username(res),
        jobs,
        selectedId,
        queue: queueDepth(),
        opts: lyricOptionsFromConfig(),
        ceilings: qualityCeilingsFromConfig(),
        defaultRegionName: regionLabel(storefront()),
        regions: NEXT_REGIONS,
        concurrency: config.concurrency
    };
}

/** 本地音乐（Jellyfin）页面：数据由前端按需拉，boot 只带身份与当前详情目标。 */
function bootJellyfin(base: string, res: Response, req: Request): Boot {
    const album = String(req.query["album"] ?? "").trim();
    const artist = String(req.query["artist"] ?? "").trim();
    const playlist = String(req.query["playlist"] ?? "").trim();
    return {
        path: "jellyfin",
        base,
        user: username(res),
        configured: jellyfinConfigured(),
        ...(album ? { albumId: album } : {}),
        ...(artist ? { artistId: artist } : {}),
        ...(playlist ? { playlistId: playlist } : {})
    };
}

function bootLibrary(base: string, res: Response): Boot {
    return {
        path: "library",
        base,
        user: username(res),
        tracks: store.allTracks().map((t) => ({
            path: t.path,
            artist: t.artist,
            album: t.album,
            song: t.song,
            size: t.size ?? null,
            durationMs: t.durationMs ?? null,
            artwork: t.artwork ?? "",
            jobId: t.jobId,
            at: t.at
        })),
        musicDir: config.musicDir
    };
}

/* ------------------------------------------------------------------ local downloads */

/*
 * 音乐库的「下载到本机」：
 *   · 单曲直接发原始文件（ALAC/MV 等），浏览器按 Content-Disposition 存到本机；
 *   · 专辑按 artist + album 精确匹配音乐库，边读边打包成 zip。
 *
 * 两条路由都只认 store 里登记过的 path / 专辑对，不接受任意文件路径 ——
 * 和 /api/play 的边界一致，避免把音乐目录变成任意文件读取。
 */
const DOWNLOAD_MIME: Record<string, string> = {
    ".m4a": "audio/mp4",
    ".mp4": "audio/mp4",
    ".m4v": "video/mp4",
    ".mov": "video/quicktime",
    ".flac": "audio/flac",
    ".mp3": "audio/mpeg",
    ".wav": "audio/wav",
    ".aac": "audio/aac",
    ".mkv": "video/x-matroska",
    ".webm": "video/webm"
};

function safeDownloadName(value: string, fallback: string): string {
    const clean = String(value)
        .replace(/[\u0000-\u001f\u007f\\/:*?"<>|]/g, "_")
        .replace(/\s+/g, " ")
        .trim()
        .replace(/^\.+$/, "_");
    return (clean || fallback).slice(0, 180);
}

function contentDisposition(filename: string): string {
    const name = safeDownloadName(filename, "download");
    const ascii = name.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_").slice(0, 120) || "download";
    const encoded = encodeURIComponent(name).replace(/'/g, "%27");
    return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

function trackDownloadName(track: { path: string; song: string }): string {
    const ext = path.extname(track.path);
    const stem = path.basename(track.path, ext);
    const name = safeDownloadName(track.song || stem, "track");
    return ext && !name.toLowerCase().endsWith(ext.toLowerCase()) ? name + ext : name;
}

function albumDownloadName(artist: string, album: string): string {
    return safeDownloadName(`${artist || "未知艺人"} - ${album || "未知专辑"}.zip`, "album.zip");
}

function zipSegment(value: string, fallback: string): string {
    return safeDownloadName(value, fallback).replace(/^\.+$/, "_");
}

function audioMime(file: string): string {
    return DOWNLOAD_MIME[path.extname(file).toLowerCase()] ?? "application/octet-stream";
}

function fileIsPresent(file: string): boolean {
    try {
        return fs.statSync(file).isFile();
    } catch {
        return false;
    }
}

app.get("/api/library/lyrics", requireAuth, async (req: Request, res: Response) => {
    const wantedPath = String(req.query["path"] ?? "");
    if (!wantedPath) {
        res.status(400).json({ error: "缺少 path" });
        return;
    }
    const track = store.allTracks().find((t) => t.path === wantedPath);
    if (!track) {
        res.status(404).json({ error: "不在音乐库中" });
        return;
    }
    const allowThirdParty = String(req.query["third_party"] ?? "") !== "0";
    const source = String(req.query["source"] ?? "auto").trim() || "auto";
    try {
        const local = await readLocalTrackLyrics(track.path).catch(() => null);
        const native = local
            ? { ...local, source: "jellyfin", sourceLabel: "本地歌词" }
            : { synced: false, wordSynced: false, source: "jellyfin", sourceLabel: "本地歌词", lines: [] };
        res.json(
            await resolveLyricsWithProviders({
                native,
                meta: {
                    name: track.song || path.basename(track.path),
                    artist: track.artist || "",
                    album: track.album || "",
                    durationMs: track.durationMs ?? null
                },
                allowThirdParty,
                source
            })
        );
    } catch (err) {
        res.status(502).json({ error: err instanceof Error ? err.message : String(err) });
    }
});

app.get("/api/library/track", requireAuth, (req: Request, res: Response) => {
    const wanted = String(req.query["path"] ?? "");
    if (!wanted) {
        res.status(400).json({ error: "缺少 path" });
        return;
    }
    const track = store.allTracks().find((t) => t.path === wanted);
    if (!track) {
        res.status(404).json({ error: "不在音乐库中" });
        return;
    }
    const source = path.resolve(track.path);
    if (!fileIsPresent(source)) {
        res.status(404).json({ error: "文件不存在（可能已被移动或删除）" });
        return;
    }
    res.setHeader("Content-Disposition", contentDisposition(trackDownloadName(track)));
    res.setHeader("Content-Type", audioMime(source));
    res.setHeader("Cache-Control", "private, no-store");
    res.sendFile(source, (err) => {
        if (err && !res.headersSent) res.status(500).json({ error: String(err) });
    });
});

app.get("/api/library/album", requireAuth, (req: Request, res: Response) => {
    const artist = req.query["artist"];
    const album = req.query["album"];
    if (typeof artist !== "string" || typeof album !== "string") {
        res.status(400).json({ error: "缺少 artist / album" });
        return;
    }
    /* artist 或 album 为空是合法的（引擎可能没解析出艺人），所以只看字段在不在，
     * 不要求非空；真正的内容匹配仍然精确到 store 里的原始字符串。 */
    const tracks = store
        .allTracks()
        .filter((t) => (t.artist ?? "") === artist && (t.album ?? "") === album)
        .map((t) => ({ ...t, source: path.resolve(t.path) }))
        .filter((t) => fileIsPresent(t.source));
    if (tracks.length === 0) {
        res.status(404).json({ error: "没有可下载的曲目" });
        return;
    }

    const zip = new ZipFile();
    const folder = `${zipSegment(artist, "未知艺人")}/${zipSegment(album, "未知专辑")}/`;
    const used = new Set<string>();
    for (let i = 0; i < tracks.length; i += 1) {
        const track = tracks[i];
        const original = path.basename(track.source);
        let entry = zipSegment(original, `track-${i + 1}`);
        if (used.has(entry.toLowerCase())) {
            const ext = path.extname(entry);
            const stem = entry.slice(0, entry.length - ext.length);
            entry = `${stem} (${i + 1})${ext}`;
        }
        used.add(entry.toLowerCase());
        /* 音频本身已压缩，zip 再用 deflate 只会多耗 CPU；store 模式更快。 */
        zip.addFile(track.source, folder + entry, { compress: false });
    }

    res.setHeader("Content-Disposition", contentDisposition(albumDownloadName(artist, album)));
    res.setHeader("Content-Type", "application/zip");
    res.setHeader("Cache-Control", "private, no-store");
    const output = zip.outputStream as NodeJS.ReadableStream & { destroy?: () => void };
    output.on("error", (err) => {
        if (!res.headersSent) res.status(500).json({ error: String(err) });
        else res.destroy();
    });
    res.on("close", () => {
        if (!res.writableFinished) output.destroy?.();
    });
    zip.end();
    output.pipe(res);
});

/**
 * 「仅下载到本机」任务的临时文件下载。
 *
 * 只有该任务自己的、位于 data/direct/<jobId> 下的文件会被发送；响应结束
 * （包括客户端中断）后立刻删除整个临时目录。这样浏览器拿到文件，NAS 上
 * 不留下可被音乐库索引的副本。
 */
app.get("/api/jobs/:id/direct", requireAuth, (req: Request, res: Response) => {
    const id = Number(req.params.id);
    const job = store.job(id);
    if (!job || !job.direct) {
        res.status(404).json({ error: "no such direct job" });
        return;
    }
    if (job.directCleaned) {
        res.status(410).json({ error: "临时文件已清理" });
        return;
    }
    if (job.status !== "done" && job.status !== "partial") {
        res.status(409).json({ error: `job is ${job.status}` });
        return;
    }
    const tracks = job.tracks
        .map((t) => ({ ...t, source: path.resolve(t.path) }))
        .filter((t) => isDirectJobPath(id, t.source) && fileIsPresent(t.source));
    if (tracks.length === 0) {
        cleanupDirectJob(id);
        res.status(410).json({ error: "没有可下载的临时文件" });
        return;
    }

    let cleaned = false;
    beginDirectDownload(id);
    const clean = (): void => {
        if (cleaned) return;
        cleaned = true;
        endDirectDownload(id);
        cleanupDirectJob(id);
    };
    res.on("finish", clean);
    res.on("close", clean);
    res.setHeader("Cache-Control", "private, no-store");

    if (tracks.length === 1) {
        const track = tracks[0];
        res.setHeader("Content-Disposition", contentDisposition(trackDownloadName(track)));
        res.setHeader("Content-Type", audioMime(track.source));
        res.sendFile(track.source, (err) => {
            if (err && !res.headersSent) res.status(500).json({ error: String(err) });
        });
        return;
    }

    const baseName = safeDownloadName(job.meta?.albumName || job.meta?.title || "amdl-download", "amdl-download");
    const zipName = baseName.toLowerCase().endsWith(".zip") ? baseName : `${baseName}.zip`;
    const zip = new ZipFile();
    const used = new Set<string>();
    for (let i = 0; i < tracks.length; i += 1) {
        const track = tracks[i];
        const original = path.basename(track.source);
        let entry = zipSegment(original, `track-${i + 1}`);
        if (used.has(entry.toLowerCase())) {
            const ext = path.extname(entry);
            const stem = entry.slice(0, entry.length - ext.length);
            entry = `${stem} (${i + 1})${ext}`;
        }
        used.add(entry.toLowerCase());
        zip.addFile(track.source, entry, { compress: false });
    }

    res.setHeader("Content-Disposition", contentDisposition(zipName));
    res.setHeader("Content-Type", "application/zip");
    const output = zip.outputStream as NodeJS.ReadableStream & { destroy?: () => void };
    output.on("error", (err) => {
        if (!res.headersSent) res.status(500).json({ error: String(err) });
        else res.destroy();
    });
    res.on("close", () => {
        if (!res.writableFinished) output.destroy?.();
    });
    zip.end();
    output.pipe(res);
});

function bootSettings(base: string, res: Response): Boot {
    const engine = tryLoadEngineConfig();
    return {
        path: "settings",
        base,
        user: username(res),
        fields: editableFields(),
        secrets: SECRET_KEYS.map((k) => ({ key: k, set: Boolean((engine?.values[k] ?? "").trim()) })),
        engineFile: engine?.file ?? engineConfigPath(),
        engineText: engine ? maskConfigText(engine.text) : null,
        engineKeys: engine?.keys ?? [],
        ceilings: qualityCeilingsFromConfig(),
        storefront: storefront(),
        language: language(),
        queue: queueDepth(),
        runtime: {
            port: config.port,
            dataDir: config.dataDir,
            musicDir: config.musicDir,
            engineDir: config.engineDir,
            engineBin: config.engineBin,
            liteServer: config.liteServer,
            wrapperDataDir: config.wrapperDataDir,
            concurrency: config.concurrency,
            jobTimeoutSec: config.jobTimeoutSec,
            logLines: config.logLines,
            fileMode: config.fileMode === null ? "keep" : config.fileMode.toString(8),
            sessionDays: config.sessionDays,
            trustProxy: config.trustProxy,
            proxy: config.httpsProxy || config.httpProxy || "",
            tz: process.env["TZ"] ?? "",
            puid: config.puid,
            pgid: config.pgid,
            lyricsThirdParty: config.lyricsThirdParty
        }
    };
}

function bootJobConfig(base: string, res: Response, id: number): Boot | null {
    const job = store.job(id);
    if (!job) return null;
    /* 临时下载的 config 在它自己的临时目录里；下载清理后这里会回落到“尚未生成”。 */
    const file = path.join(job.direct ? directJobDir(id) : jobConfigDir(id), "config.yaml");
    let text = "";
    try {
        text = maskConfigText(fs.readFileSync(file, "utf8"));
    } catch {
        text = "# 这份配置还没有生成（任务尚未启动，或任务记录已被清理）。";
    }
    return {
        path: "jobConfig",
        base,
        user: username(res),
        job: { id: job.id, codec: job.codec, createdAt: job.createdAt, meta: job.meta ?? null, status: job.status },
        file,
        text,
        ceilings: qualityCeilingsFromConfig()
    };
}

function normalizedName(value: string | undefined): string {
    return (value ?? "").trim().toLocaleLowerCase();
}

/** 旧下载的专辑名通常不带 Apple 的 " - EP / - Single" 后缀，比较时一起认。 */
function albumNames(value: string): string[] {
    const name = normalizedName(value);
    return [...new Set([name, name.replace(/\s+-\s+(?:ep|single)$/i, "").trim()])].filter(Boolean);
}

function libraryCountFor(detail: ItemDetail): number {
    const tracks = store.allTracks();
    const artist = normalizedName(detail.artistName);
    if (detail.kind === "song") {
        return tracks.filter((t) => normalizedName(t.song) === normalizedName(detail.name) && (!artist || normalizedName(t.artist) === artist)).length;
    }
    if (detail.kind === "album") {
        const names = albumNames(detail.name);
        return tracks.filter((t) => names.includes(normalizedName(t.album)) && (!artist || normalizedName(t.artist) === artist)).length;
    }
    return 0;
}

async function bootItem(base: string, res: Response, kind: string, id: string, region: string): Promise<Boot> {
    let detail: ItemDetail | null = null;
    let error: string | null = null;
    try {
        detail = await itemDetail(kind, id, region || undefined);
    } catch (err) {
        error = err instanceof Error ? err.message : String(err);
    }
    return {
        path: "item",
        base,
        user: username(res),
        detail,
        error,
        kind,
        id,
        region,
        regionName: regionLabel(region || storefront()),
        ceilings: qualityCeilingsFromConfig(),
        libraryCount: detail ? libraryCountFor(detail) : 0
    };
}

/* ---------------------------------------------------------- clean routes */

app.get("/login", (req: Request, res: Response) => {
    if (res.locals.user) {
        res.redirect("/");
        return;
    }
    renderNext(res, bootLogin("", req));
});

app.post("/login", (req: Request, res: Response) => {
    const user = store.userByName(String(req.body?.username ?? "").trim());
    const password = String(req.body?.password ?? "");
    if (!user || !verifyPassword(user, password)) {
        res.redirect("/login?error=invalid+credentials");
        return;
    }
    issueSession(res, user);
    res.redirect("/");
});

app.post("/logout", (_req: Request, res: Response) => {
    clearSession(res);
    res.redirect("/login");
});

app.get("/", requireAuth, (req: Request, res: Response) => {
    renderNext(res, bootDiscover("", res, req));
});

app.get("/search", requireAuth, (req: Request, res: Response) => {
    redirectToDiscoverSearch("", req, res);
});

app.get("/jobs", requireAuth, (req: Request, res: Response) => {
    renderNext(res, bootJobs("", res, req));
});

app.get("/library", requireAuth, (_req: Request, res: Response) => {
    renderNext(res, bootLibrary("", res));
});

app.get("/jellyfin", requireAuth, (req: Request, res: Response) => {
    renderNext(res, bootJellyfin("", res, req));
});

app.get("/settings", requireAuth, (_req: Request, res: Response) => {
    renderNext(res, bootSettings("", res));
});

app.get("/item", requireAuth, async (req: Request, res: Response) => {
    const kind = String(req.query["kind"] ?? "album").trim();
    const id = String(req.query["id"] ?? "").trim();
    const region = browseRegion(req);
    if (!id) {
        res.redirect("/");
        return;
    }
    renderNext(res, await bootItem("", res, kind, id, region));
});

/**
 * 批量清空已结束的任务（done/partial/failed/cancelled）。
 * 只动任务记录：音乐库里的文件一个都不碰。
 */

app.get("/jobs/:id/config", requireAuth, (req: Request, res: Response) => {
    const boot = bootJobConfig("", res, Number(req.params.id));
    if (!boot) {
        renderNext(res, { path: "notFound", base: "", user: username(res), message: "没有这个任务。它可能已经被清理，或者这个 id 属于另一台机器。", backHref: "/jobs", backLabel: "回到任务" }, 404);
        return;
    }
    renderNext(res, boot);
});

/* --------------------------------------------------- /next (same pages) */

app.get(NEXT_BASE + "/login", (req: Request, res: Response) => {
    if (res.locals.user) { res.redirect(NEXT_BASE); return; }
    renderNext(res, bootLogin(NEXT_BASE, req));
});

app.get(NEXT_BASE, requireNextAuth, (req: Request, res: Response) => {
    renderNext(res, bootDiscover(NEXT_BASE, res, req));
});

app.get(NEXT_BASE + "/search", requireNextAuth, (req: Request, res: Response) => {
    redirectToDiscoverSearch(NEXT_BASE, req, res);
});

app.get(NEXT_BASE + "/jobs", requireNextAuth, (req: Request, res: Response) => {
    renderNext(res, bootJobs(NEXT_BASE, res, req));
});

app.get(NEXT_BASE + "/jobs/:id/config", requireNextAuth, (req: Request, res: Response) => {
    const boot = bootJobConfig(NEXT_BASE, res, Number(req.params.id));
    if (!boot) { renderNext(res, { path: "notFound", base: NEXT_BASE, message: "没有这个任务。", backHref: NEXT_BASE + "/jobs", backLabel: "回到任务" }, 404); return; }
    renderNext(res, boot);
});

app.get(NEXT_BASE + "/library", requireNextAuth, (_req: Request, res: Response) => {
    renderNext(res, bootLibrary(NEXT_BASE, res));
});

app.get(NEXT_BASE + "/jellyfin", requireNextAuth, (req: Request, res: Response) => {
    renderNext(res, bootJellyfin(NEXT_BASE, res, req));
});

app.get(NEXT_BASE + "/item", requireNextAuth, async (req: Request, res: Response) => {
    const kind = String(req.query["kind"] ?? "album").trim();
    const id = String(req.query["id"] ?? "").trim();
    const region = browseRegion(req);
    if (!id) { res.redirect(NEXT_BASE); return; }
    renderNext(res, await bootItem(NEXT_BASE, res, kind, id, region));
});

app.get(NEXT_BASE + "/settings", requireNextAuth, (_req: Request, res: Response) => {
    renderNext(res, bootSettings(NEXT_BASE, res));
});

/* -------------------------------------------------------------------- api */

app.get("/healthz", (_req: Request, res: Response) => {
    res.json({
        ok: true,
        queue: queueDepth(),
        jobs: store.jobs().length,
        liteServer: config.liteServer,
        engineBin: config.engineBin,
        musicDir: config.musicDir,
        storefront: storefront(),
        engineConfig: tryLoadEngineConfig()?.file ?? null
    });
});

/**
 * 播放：把库里的 ALAC 换成 FLAC 后交给浏览器（带 Range，可拖动进度条）。
 *
 * ## 为什么是 FLAC 而不是原文件
 *
 * 引擎落盘的是 ALAC。实测 Chrome：`audio/mp4; codecs="alac"` → 不支持，
 * `audio/flac` → 支持。ALAC 与 FLAC 都是无损，转换不损失任何信息，
 * 只是换一种熵编码 —— 实测 5 分钟曲目 1.1 秒。
 *
 * ## 为什么不接受任意路径
 *
 * 客户端传的是 path，但服务端只在**当前音乐库清单**里找它。
 * 不这样做就是任意文件读取：传 /etc/shadow 也能拿到。
 */
app.get("/api/play", requireAuth, async (req: Request, res: Response) => {
    const wanted = String(req.query["path"] ?? "");
    if (!wanted) {
        res.status(400).json({ error: "缺少 path" });
        return;
    }
    /*
     * 两个合法来源，都是**精确匹配我们自己登记过的路径**：
     *   · 音乐库（下载落盘的曲目）
     *   · 电台临时准备出来的 FLAC（见 radio.ts）
     * 加第二个来源时不能松成"路径存在就发"，否则这条路由就变成任意文件读取。
     */
    const track = store.allTracks().find((t) => t.path === wanted);
    const fromRadio = !track && isRadioPlayable(wanted);
    if (!track && !fromRadio) {
        res.status(404).json({ error: "不在音乐库中" });
        return;
    }
    /* 电台登记的是已经转好的 FLAC，直接发；库内曲目是 ALAC，要转 */
    const source = track?.path ?? wanted;
    if (!fs.existsSync(source)) {
        res.status(404).json({ error: "文件不存在（可能已被移动或删除）" });
        return;
    }

    if (fromRadio) {
        res.type("audio/flac");
        res.sendFile(wanted, (err) => {
            if (err && !res.headersSent) res.status(500).json({ error: String(err) });
        });
        return;
    }

    const key = keyForPath(source);

    /*
     * 两条路径，取决于浏览器要的是"整首"还是"某一段"：
     *
     *   整首（无 Range，或 `bytes=0-`）→ **边转边发**，约 0.3 s 出声
     *   某一段（`bytes=N-`，N>0）      → 必须等缓存完整，再走 sendFile 的 206
     *
     * Chrome 的 <audio> 首次加载发的是 `bytes=0-`，语义上就是整首，
     * 所以它也能走流式 —— 否则"快"就只对不带 Range 的客户端生效了。
     *
     * 拖进度条时浏览器发 `bytes=N-`，此时若还在转码，就只能等它转完
     * （最多几秒）。这是刻意的取舍：真正的随机访问需要完整文件，
     * 而"先出声"和"能任意跳"在单文件流里无法同时满足。
     */
    const range = String(req.headers["range"] ?? "");
    const wholeFile = range === "" || /^bytes=0-$/.test(range.trim());

    if (!wholeFile || isCached(key)) {
        try {
            if (!isCached(key)) await transcodeToCache(source, key);
        } catch (e) {
            res.status(500).json({ error: (e as Error).message });
            return;
        }
        /*
         * sendFile 自带 Range / ETag / 206，进度条 seek 靠的就是它。
         * 显式给 Content-Type：静态推断对 .flac 不可靠。
         */
        res.type("audio/flac");
        res.sendFile(cachePath(key), (err) => {
            if (err && !res.headersSent) res.status(500).json({ error: String(err) });
        });
        return;
    }

    /* ---- 首次播放：边转边发 ---- */
    res.type("audio/flac");
    /*
     * 不设 Content-Length（转完才知道），也不声明 Accept-Ranges ——
     * 声明了却给不出 206 会让浏览器在 seek 时行为不可预测。
     */
    let closed = false;
    res.on("close", () => {
        closed = true;
    });

    try {
        await transcodeStream(source, key, (chunk) => {
            /* 客户端走了就只写缓存，不再往响应里塞（见 transcodeStream 的注释） */
            if (!closed) res.write(chunk);
        }, track?.durationMs);
        if (!closed) res.end();
    } catch (e) {
        if (!res.headersSent) res.status(500).json({ error: (e as Error).message });
        else res.end();
    }
});

app.post("/api/setup", (req: Request, res: Response) => {
    if (store.users().length > 0) {
        res.status(409).json({ error: "already initialised" });
        return;
    }
    const username = String(req.body?.username ?? "").trim();
    const password = String(req.body?.password ?? "");
    if (username.length < 2 || password.length < 8) {
        res.status(400).json({ error: "username >= 2 chars and password >= 8 chars required" });
        return;
    }
    const { hash, salt } = hashPassword(password);
    const user = store.addUser(username, hash, salt);
    issueSession(res, user);
    res.json({ ok: true, username: user.username });
});

app.post("/api/login", (req: Request, res: Response) => {
    const username = String(req.body?.username ?? "").trim();
    const password = String(req.body?.password ?? "");
    const user = store.userByName(username);
    if (!user || !verifyPassword(user, password)) {
        res.status(401).json({ error: "invalid credentials" });
        return;
    }
    issueSession(res, user);
    res.json({ ok: true, username: user.username });
});

app.post("/api/logout", (_req: Request, res: Response) => {
    clearSession(res);
    res.json({ ok: true });
});

app.get("/api/search", requireAuth, async (req: Request, res: Response) => {
    const q = String(req.query["q"] ?? "").trim();
    if (!q) {
        res.status(400).json({ error: "missing q" });
        return;
    }
    try {
        res.json({ results: await searchCatalog(q) });
    } catch (err) {
        res.status(502).json({ error: err instanceof Error ? err.message : String(err) });
    }
});

/*
 * 榜单。用公开开发者 token 即可，**不需要 Apple 账号**。
 *
 * 为什么不和 /api/search 合并：榜单是"无关键词的浏览入口"，搜索是"有关键词的行为" ——
 * 两者的缓存策略与界面落点都不同（榜单常驻工作台首页，搜索结果只在搜索后出现）。
 *
 * 失败时返回空数组而不是 5xx：榜单只是首页的顺带内容，
 * Apple 那边偶发抽风是常态，不该让它把工作台整页打成错误。
 */
app.get("/api/charts", requireAuth, async (req: Request, res: Response) => {
    const force = req.query["refresh"] === "1";
    const region = normalizeRegion(req.query["region"]) || storefront();
    try {
        const r = await cached(`charts:${region}`, CHARTS_TTL, () => fetchCharts(12, region), force);
        res.json({ sections: r.value, cachedAt: r.at, stale: r.stale, hit: r.hit });
    } catch (err) {
        res.json({
            sections: [],
            note: `榜单暂时取不到（${err instanceof Error ? err.message : String(err)}）`
        });
    }
});

/**
 * 发现页的个性化货架（「为你推荐」）。
 *
 * 与 /api/charts 的分工：
 *   · 榜单 = 编辑维护，所有人一样，好几天才动一次
 *   · 这里 = 按账号个性化，Apple **每天**刷新（响应里带 nextUpdateDate）
 *
 * 需要 config.yaml 的 media-user-token。没有它时返回空数组 + 一个说明，
 * 界面据此只显示榜单 —— 而不是让首页报错或空着。
 */
app.get("/api/discover", requireAuth, async (req: Request, res: Response) => {
    if (!hasUserToken()) {
        res.json({
            shelves: [],
            reason: "config.yaml 里没有 media-user-token，无法获取个性化推荐",
            hasUserToken: false
        });
        return;
    }
    const force = req.query["refresh"] === "1";
    const region = normalizeRegion(req.query.region) || storefront();
    try {
        const r = await cached(
            `discover:${region}:${language()}`,
            DISCOVER_TTL,
            async () => {
                const shelves = await personalShelves(12);
                /*
                 * personalShelves 用空数组表示"拿不到"，无法区分"确实没有推荐"与
                 * "上游 401/抽风"。这里把空结果当失败，避免一次故障被缓存两小时；
                 * cached 会回落到旧值，没有旧值就返回空。
                 */
                if (shelves.length === 0) throw new Error("Apple 未返回推荐");
                return shelves;
            },
            force
        );
        const shelves = r.value;
        res.json({
            shelves,
            hasUserToken: true,
            nextUpdate: shelves.find((s) => s.nextUpdate)?.nextUpdate ?? null,
            cachedAt: r.at,
            stale: r.stale,
            hit: r.hit
        });
    } catch (err) {
        res.json({
            shelves: [],
            hasUserToken: true,
            note: `推荐暂时取不到（${err instanceof Error ? err.message : String(err)}）`
        });
    }
});

/**
 * 首页的「最新发行 / 为你精选」。
 *
 * 复用 /api/discover 与 /api/charts 的缓存，不重复打 Apple；库里的曲目
 * 只参与排序和去重，不把文件内容发给客户端。返回空数组是正常状态。
 */
app.get("/api/listening", requireAuth, (_req: Request, res: Response) => {
    res.json(buildListening(store.allTracks()));
});

app.post("/api/listening/play", requireAuth, (req: Request, res: Response) => {
    recordListening(req.body);
    res.json({ ok: true });
});

app.get("/api/recommendations", requireAuth, async (req: Request, res: Response) => {
    const force = req.query["refresh"] === "1";
    const region = normalizeRegion(req.query.region) || storefront();
    const shelfKey = `discover:${region}:${language()}`;
    const chartKey = `charts:${region}`;
    try {
        const [shelvesR, chartsR] = await Promise.allSettled([
            hasUserToken()
                ? cached(shelfKey, DISCOVER_TTL, async () => {
                    const shelves = await personalShelves(12);
                    if (shelves.length === 0) throw new Error("Apple 未返回推荐");
                    return shelves;
                }, force)
                : Promise.resolve({ value: [] as Awaited<ReturnType<typeof personalShelves>>, at: 0 }),
            cached(chartKey, CHARTS_TTL, () => fetchCharts(12, region), force)
        ]);
        const shelves = shelvesR.status === "fulfilled" ? shelvesR.value.value : [];
        const sections = chartsR.status === "fulfilled" ? chartsR.value.value : [];
        const tracks = store.allTracks();
        const rec = buildRecommendations(shelves, sections, tracks);
        res.json({
            ...rec,
            libraryCount: tracks.length,
            hasUserToken: hasUserToken(),
            cachedAt: Math.max(
                shelvesR.status === "fulfilled" ? shelvesR.value.at : 0,
                chartsR.status === "fulfilled" ? chartsR.value.at : 0
            )
        });
    } catch (err) {
        res.status(503).json({
            error: "recommendations unavailable",
            latestAlbums: [],
            latestSongs: [],
            forYou: [],
            hasUserToken: hasUserToken(),
            note: `推荐暂时取不到（${err instanceof Error ? err.message : String(err)}）`
        });
    }
});

/*
 * 任务列表 —— 工作台的队列区直接吃这份数据。
 *
 * 每条都带上 `progress`：运行中的任务由 SSE 实时推进，
 * 而**已结束**的任务没有任何实时事件，所以这里用 job.log 回填一次
 * （见 progressFromLog）—— 于是「刚刷新页面进度条就空了」这个老问题不存在了。
 *
 * 代价是每个任务都要重扫一遍日志。日志上限是 config.logLines（默认 2000 行），
 * 任务数量通常在两位数，扫描量很小；真要担心就在这里加个按任务缓存，
 * 但那会引入"缓存何时失效"的另一套问题，收益不抵复杂度。
 */
/**
 * 运行状态：给侧栏和配置页共用。默认走 5 秒缓存，refresh=1 强刷。
 * queue 在这里补，而不是让 runtime 反向 import queue，保持依赖单向。
 */
app.get("/api/status", requireAuth, async (req: Request, res: Response) => {
    try {
        const status = await getRuntimeStatus(String(req.query["refresh"] ?? "") === "1");
        res.json({ ...status, queue: queueDepth() });
    } catch (err) {
        res.status(503).json({ error: err instanceof Error ? err.message : String(err) });
    }
});

/* ------------------------------------------------------------ Jellyfin 本地音乐 */

function queryInt(value: unknown, fallback: number): number {
    const n = Number(value);
    return Number.isFinite(n) ? Math.trunc(n) : fallback;
}

app.get("/api/jellyfin/status", requireAuth, async (req: Request, res: Response) => {
    res.json(await jellyfinStatus(String(req.query["refresh"] ?? "") === "1"));
});

app.get("/api/jellyfin/albums", requireAuth, async (req: Request, res: Response) => {
    try {
        res.json(await jellyfinAlbums({
            offset: queryInt(req.query["offset"], 0),
            limit: queryInt(req.query["limit"], 48),
            sort: String(req.query["sort"] ?? "name"),
            q: String(req.query["q"] ?? ""),
            seed: String(req.query["seed"] ?? ""),
            favoriteOnly: String(req.query["favorite"] ?? "") === "1",
            force: String(req.query["refresh"] ?? "") === "1"
        }));
    } catch (err) {
        res.status(502).json({ error: err instanceof Error ? err.message : String(err) });
    }
});

app.get("/api/jellyfin/playlists", requireAuth, async (req: Request, res: Response) => {
    try {
        res.json(await jellyfinPlaylists({
            offset: queryInt(req.query["offset"], 0),
            limit: queryInt(req.query["limit"], 36),
            sort: String(req.query["sort"] ?? "name"),
            q: String(req.query["q"] ?? ""),
            seed: String(req.query["seed"] ?? ""),
            favoriteOnly: String(req.query["favorite"] ?? "") === "1",
            force: String(req.query["refresh"] ?? "") === "1"
        }));
    } catch (err) {
        res.status(502).json({ error: err instanceof Error ? err.message : String(err) });
    }
});

app.get("/api/jellyfin/playlist/:id", requireAuth, async (req: Request, res: Response) => {
  try {
    res.json(await jellyfinPlaylist(String(req.params["id"] ?? "")));
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.post("/api/jellyfin/playlists", requireAuth, async (req: Request, res: Response) => {
  try {
    const body = (req.body ?? {}) as { name?: unknown; trackIds?: unknown };
    res.json(await jellyfinCreatePlaylist(String(body.name ?? ""), body.trackIds ?? []));
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.post("/api/jellyfin/playlist/:id/items", requireAuth, async (req: Request, res: Response) => {
  try {
    const body = (req.body ?? {}) as { trackIds?: unknown };
    res.json(await jellyfinAddToPlaylist(String(req.params["id"] ?? ""), body.trackIds));
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.get("/api/jellyfin/artists", requireAuth, async (req: Request, res: Response) => {
    try {
        res.json(await jellyfinArtists({
            offset: queryInt(req.query["offset"], 0),
            limit: queryInt(req.query["limit"], 60),
            q: String(req.query["q"] ?? ""),
            force: String(req.query["refresh"] ?? "") === "1"
        }));
    } catch (err) {
        res.status(502).json({ error: err instanceof Error ? err.message : String(err) });
    }
});

app.get("/api/jellyfin/tracks", requireAuth, async (req: Request, res: Response) => {
    try {
        res.json(await jellyfinTracks({
            offset: queryInt(req.query["offset"], 0),
            limit: queryInt(req.query["limit"], 60),
            sort: String(req.query["sort"] ?? "name"),
            q: String(req.query["q"] ?? ""),
            seed: String(req.query["seed"] ?? ""),
            favoriteOnly: String(req.query["favorite"] ?? "") === "1",
            force: String(req.query["refresh"] ?? "") === "1"
        }));
    } catch (err) {
        res.status(502).json({ error: err instanceof Error ? err.message : String(err) });
    }
});

app.post("/api/jellyfin/favorite", requireAuth, async (req: Request, res: Response) => {
    try {
        const id = String((req.body as { id?: unknown } | undefined)?.id ?? "");
        const favorite = (req.body as { favorite?: unknown } | undefined)?.favorite === true;
        res.json(await jellyfinSetFavorite(id, favorite));
    } catch (err) {
        res.status(502).json({ error: err instanceof Error ? err.message : String(err) });
    }
});

app.get("/api/jellyfin/album/:id", requireAuth, async (req: Request, res: Response) => {
    try {
        res.json(await jellyfinAlbum(String(req.params["id"] ?? "")));
    } catch (err) {
        res.status(502).json({ error: err instanceof Error ? err.message : String(err) });
    }
});

app.get("/api/jellyfin/artist/:id", requireAuth, async (req: Request, res: Response) => {
    try {
        res.json(await jellyfinArtist(String(req.params["id"] ?? "")));
    } catch (err) {
        res.status(502).json({ error: err instanceof Error ? err.message : String(err) });
    }
});

app.get("/api/jellyfin/search", requireAuth, async (req: Request, res: Response) => {
    try {
        res.json(await jellyfinSearch(String(req.query["q"] ?? "")));
    } catch (err) {
        res.status(502).json({ error: err instanceof Error ? err.message : String(err) });
    }
});

app.get("/api/lyrics/sources", requireAuth, (_req: Request, res: Response) => {
    res.json(getLyricSourcesPayload());
});

app.post("/api/lyrics/sources", requireAuth, (req: Request, res: Response) => {
    try {
        const payload = updateLyricSources(req.body);
        clearLyricProviderCache();
        clearLyricsCache();
        res.json(payload);
    } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
});

app.get("/api/jellyfin/lyrics/:id", requireAuth, async (req: Request, res: Response) => {
    try {
        const allowThirdParty = String(req.query["third_party"] ?? "") !== "0";
        const source = String(req.query["source"] ?? "auto").trim() || "auto";
        res.json(await jellyfinLyrics(String(req.params["id"] ?? ""), allowThirdParty, source));
    } catch (err) {
        res.status(502).json({ error: err instanceof Error ? err.message : String(err) });
    }
});

app.get("/api/jellyfin/image/:id", requireAuth, async (req: Request, res: Response) => {
    try {
        const upstream = await jellyfinImage(
            String(req.params["id"] ?? ""),
            queryInt(req.query["w"], 400),
            typeof req.query["tag"] === "string" ? req.query["tag"] : undefined
        );
        const body = Buffer.from(await upstream.arrayBuffer());
        res.setHeader("content-type", upstream.headers.get("content-type") || "image/jpeg");
        res.setHeader("cache-control", "private, max-age=86400");
        if (upstream.headers.get("etag")) res.setHeader("etag", upstream.headers.get("etag")!);
        res.end(body);
    } catch (err) {
        res.status(404).json({ error: err instanceof Error ? err.message : String(err) });
    }
});

app.get("/api/jellyfin/stream/:id", requireAuth, (req: Request, res: Response) => {
    void jellyfinStream(req, res);
});

app.get("/api/jobs", requireAuth, (_req: Request, res: Response) => {
    const jobs = store.jobs().map((j) => ({ ...store.jobView(j.id), progress: progressFromLog(j.log) }));
    res.json({ jobs, queue: queueDepth() });
});

/* --------------------------------------------------------------- 配置接口 */

/**
 * 只读地取回当前生效的配置，便于脚本/自检核对（凭据已打码）。
 * 写入走 POST /api/config（见下），部署类参数仍只在 .env。
 */
app.get("/api/config", requireAuth, (_req: Request, res: Response) => {
    const engine = tryLoadEngineConfig();
    res.json({
        runtime: {
            port: config.port,
            dataDir: config.dataDir,
            musicDir: config.musicDir,
            engineDir: config.engineDir,
            engineBin: config.engineBin,
            liteServer: config.liteServer,
            wrapperDataDir: config.wrapperDataDir,
            concurrency: config.concurrency,
            jobTimeoutSec: config.jobTimeoutSec,
            logLines: config.logLines,
            fileMode: config.fileMode === null ? "keep" : config.fileMode.toString(8),
            sessionDays: config.sessionDays,
            trustProxy: config.trustProxy,
            proxy: config.httpsProxy || config.httpProxy || "",
            storefront: storefront(),
            language: language(),
            lyricsThirdParty: config.lyricsThirdParty,
            tz: process.env["TZ"] ?? ""
        },
        // 有效音质/画质上限：界面要能说清「Apple 有 Hi-Res」与「引擎只下到 48 kHz」的区别。
        ceilings: qualityCeilingsFromConfig(),
        engineConfig: {
            file: engine?.file ?? engineConfigPath(),
            present: engine !== null,
            values: engine?.values ?? {}
        }
    });
});

/**
 * 写入引擎配置。
 *
 * 只有 `fields` 一项：`{ alacMax: "96000", lyricsEmbed: "false", ... }`。
 * 只写**传上来的**键（不做"整表单覆盖"）—— 页面可能只渲染了一部分字段，
 * 整表覆盖会把没渲染的键悄悄清空。
 *
 * 返回 `written`（实际改到的点分路径）与 `changed`（值与原来不同的那些），
 * 界面据此提示「没有变化」而不是假装成功。
 */
app.post("/api/config", requireAuth, (req: Request, res: Response) => {
    const body = (req.body ?? {}) as { fields?: Record<string, unknown> };
    const fields = body.fields;
    if (!fields || typeof fields !== "object" || Array.isArray(fields)) {
        res.status(400).json({ error: "需要 { fields: { ... } }" });
        return;
    }
    const updates = Object.entries(fields).map(([name, value]) => ({ name, value }));
    if (updates.length === 0) {
        res.status(400).json({ error: "没有要写入的项" });
        return;
    }

    /* 写入前先记下旧值，用来算 changed */
    const before = editableFields();
    const oldValue = (name: string): string | undefined => before.find((f) => f.name === name)?.value;
    try {
        const result = writeEngineConfig(updates);
        /*
         * 地区/语言是「首次访问即缓存」的（config.ts），必须显式清掉，
         * 否则文件改了、搜索结果还是旧区。其它键每次读文件，无需处理。
         */
        clearLocaleCache();
        /* 地区/语言/token 变了，目录缓存里的旧结果就不再适用 */
        clearCache();
        const changed = updates
            .filter((u) => oldValue(u.name) !== String(u.value ?? "").trim())
            .map((u) => u.name);
        /* 保存了新默认地区后，让发现页结束按浏览器覆盖，立即跟随新的全局默认。 */
        if (changed.includes("storefront")) res.clearCookie(BROWSE_REGION_COOKIE, { path: "/" });
        res.json({
            ok: true,
            file: result.file,
            backup: result.backup,
            written: result.written,
            changed,
            fields: editableFields()
        });
    } catch (e) {
        res.status(400).json({ error: (e as Error).message });
    }
});

/**
 * 把一首电台曲目准备成可整首播放的 FLAC（下载解密 → 转码 → 清临时文件）。
 *
 * 前端在**播到某首之前**调它（预取），拿到 path 后就能像库内曲目一样走 /api/play。
 * 引擎是串行的（Apple 按 IP 限流），所以快进时多个请求会排队 ——
 * 同一首的重复请求共享同一个在飞任务，不会下两遍。
 *
 * 首次准备约 5–10 秒（真的要从 Apple 取一整首）。
 */
app.post("/api/radio/prepare", requireAuth, async (req: Request, res: Response) => {
    const trackId = String((req.body as any)?.trackId ?? "");
    const url = String((req.body as any)?.url ?? "");
    const cached = radioTrackFile(trackId);
    if (cached) {
        res.json({ path: cached, cached: true });
        return;
    }
    try {
        res.json({ path: await prepareRadioTrack(trackId, url), cached: false });
    } catch (e) {
        res.status(502).json({ error: (e as Error).message });
    }
});

/**
 * 电台：取接下来要播的曲目。
 *
 * 界面在曲目快用完时再来一批（Apple 每次只给 2 首，且每次调用都往前推），
 * 所以这是一个"续杯"接口，而不是一次取完的列表。
 *
 * 没有 media-user-token 时返回空数组：电台本身是账号能力。
 */
app.get("/api/station/next/:id", requireAuth, async (req: Request, res: Response) => {
    const seed = typeof req.query["from"] === "string" ? req.query["from"] : undefined;
    /* 电台 id 形如 ra.xxxx / ra.u-xxxx；形状不对直接不给结果，别把脏值送进 URL */
    const id = String(req.params.id ?? "");
    try {
        const tracks = await stationNextTracks(id, seed);
        res.json({ tracks, hasUserToken: hasUserToken() });
    } catch (err) {
        res.json({ tracks: [], hasUserToken: hasUserToken(), note: err instanceof Error ? err.message : String(err) });
    }
});

/* --------------------------------------------------------------- 任务接口 */

/**
 * 元数据地区探测的真实依赖（计划逻辑在 region.ts，依赖注入以便离线单测）。
 *
 * 三态来自 amp-api 的既有约定（见 ampmusic.catalogGet）：
 *   200 → 有记录；404 → 返回 null（该区没有）；其它异常 → 抛错（查不动）。
 */
const regionDeps: RegionDeps = {
    async track(kind, id, region) {
        const cap = await capabilityFor(kind, id, region);
        return cap
            ? { name: cap.name, artistName: cap.artistName, durationMs: cap.durationMs }
            : null;
    },
    async search(term, region) {
        const items = await searchCatalog(term, "songs", 25, region);
        return items
            .filter((i) => i.type === "song" || i.type === "songs")
            .map((i) => ({
                id: i.id,
                name: i.name,
                artistName: i.artistName,
                albumName: i.albumName,
                url: i.url,
                durationMs: i.durationMs
            }));
    }
};

/** 解析「这次用哪个地区/哪个 URL」，失败也不抛给路由 —— 一律退化成「跟随链接」。 */
async function planRegion(
    url: string,
    requested: unknown,
    autoMatch: boolean
): Promise<RegionPlan> {
    try {
        return await resolveRegionPlan(
            url,
            requested,
            { autoMatch, defaultRegion: storefront() },
            regionDeps
        );
    } catch (err) {
        // resolveRegionPlan 已自行兜住探测异常；走到这里说明出了意料之外的问题，
        // 那就当作用户没选地区（绝不因为一个附加功能让建任务失败）。
        return {
            originalUrl: url,
            effectiveUrl: url,
            requested: normalizeRegion(requested) ?? "",
            effective: parseAppleMusicUrl(url).storefront ?? "",
            changed: false,
            fallback: true,
            reason: "probe_failed",
            note: `地区处理失败（${err instanceof Error ? err.message : String(err)}），已按原链接执行。`
        };
    }
}

/**
 * 单曲真实能力查询 —— 让界面里的编码选项来自 Apple 自己的 audioTraits，
 * 而不是三个硬编码选项。拿不到（播放列表/查询失败）时返回全部并附说明。
 *
 * 这里同时返回**地区计划**（requested/effective/fallback/note），
 * 于是「选了日区但日区没有 → 会回退」这件事在**点下载之前**就能看到。
 *
 * 另外返回 `formats` —— 每个可用变体的**位深与采样率**（以及 Hi-Res / Dolby Atmos 判定）。
 * 它来自 master playlist 的 SAMPLE-RATE/BIT-DEPTH，是 audioTraits 给不出的信息。
 *
 * 音乐视频（`/music-video/...`）单独走一支：MV 是视频，没有位深/采样率可言，
 * 也不需要选编码（引擎按 URL 自行分派到 MV 下载）。返回 `musicVideo: true` +
 * `codecs: ["mv"]`，界面据此换掉编码选择器。
 */
/**
 * 单曲的真实音质明细（位深 / 采样率 / 码率）。
 *
 * ## 为什么单独一条
 *
 * 搜索结果是**流式**出的，每条都去问 wrapper 的话 26 条要 24 秒（实测每次约 920ms）
 * —— 那正是搜索页曾经慢到不可用的原因。所以列表只带 `audioTraits`
 * （零请求、判断 Hi-Res/Atmos 很准，但**没有数字**）。
 *
 * 结果就是海报面板上每个编码都写着「未标注」——用户看不出 24-bit/96 kHz 还是 16/44.1。
 * 这条接口把"要数字的时候再取"这件事做成一次按需请求：
 * 卡片展开下载面板时才调用，且 formatsFromCatalog 自带 10 分钟缓存，
 * 来回悬停同一张卡不会反复打 wrapper。
 *
 * `hls` 是可选的目录清单兜底：wrapper 不可用时仍能给出（可能偏低一档的）数字，
 * 比"未标注"有用。传空串就走纯 wrapper 路径。
 */
app.get("/api/format", requireAuth, async (req: Request, res: Response) => {
    const id = String(req.query["id"] ?? "").trim();
    const hls = String(req.query["hls"] ?? "");
    /* 只接受纯数字 adamId：这条接口会把 id 拼进 wrapper 的请求路径 */
    if (!/^\d+$/.test(id)) {
        res.json({ formats: [] });
        return;
    }
    try {
        const formats = await formatsFromCatalog(id, hls || undefined);
        res.json({ formats: formats.map(presentFormat) });
    } catch {
        /* 音质是附加信息：取不到就返回空数组，让界面保留 traits 那层判断 */
        res.json({ formats: [] });
    }
});

app.get("/api/codecs", requireAuth, async (req: Request, res: Response) => {
    const raw = String(req.query["url"] ?? "").trim();
    const link = parseAppleMusicUrl(raw);
    const plan = await planRegion(raw, req.query["region"], req.query["autoMatch"] === "1");

    if (!link.id) {
        res.json({ codecs: [...ALL_CODECS], note: link.note ?? "无法识别链接", resolved: link, plan });
        return;
    }
    // 自动匹配换的是**另一条记录**，能力/标题要按匹配到的那条查，否则界面会自相矛盾
    const probeKind = plan.reason === "matched" && plan.match ? "song" : link.kind;
    const probeId = plan.reason === "matched" && plan.match ? plan.match.id : link.id;

    // ---- 音乐视频：不查 audioTraits（那不是音频），只取标题/艺人用于确认 ----
    if (link.kind === "music-video") {
        try {
            const mv = await musicVideoInfo(probeId, plan.effective || link.storefront);
            res.json({
                codecs: [MV_CODEC],
                musicVideo: true,
                title: mv?.name ?? "",
                artist: mv?.artistName ?? "",
                album: mv?.albumName ?? "",
                artwork: mv?.artwork ?? "",
                // MV 的画质/音轨上限也要给：引擎按 mv-max / mv-audio-type 下，
                // 界面只印「MV · 视频 + 音轨」等于没告诉用户会拿到什么。
                ceilings: qualityCeilingsFromConfig(),
                summary: "音乐视频（MV）",
                source: "音乐视频",
                resolved: link,
                plan
            });
        } catch (err) {
            // 取不到元数据不影响建任务 —— 引擎只按 URL 工作
            res.json({
                codecs: [MV_CODEC],
                musicVideo: true,
                summary: "音乐视频（MV）",
                note: `未能取到视频信息（${err instanceof Error ? err.message : String(err)}），仍可直接下载`,
                artwork: "",
                ceilings: qualityCeilingsFromConfig(),
                resolved: link,
                plan
            });
        }
        return;
    }

    try {
        // 先按实际会取数的地区查（链接自带的地区 / 用户选的地区），失败再试配置里的地区
        let cap = await capabilityFor(probeKind, probeId, plan.effective || link.storefront);
        if (!cap && plan.effective && plan.effective !== storefront()) {
            cap = await capabilityFor(probeKind, probeId, storefront());
        }
        if (!cap) {
            res.json({
                codecs: [...ALL_CODECS],
                formats: await formatsFor(probeId),
                note: link.note ?? `Apple 未返回该${link.kind}的能力信息`,
                artwork: "",
                ceilings: qualityCeilingsFromConfig(),
                resolved: link,
                plan
            });
            return;
        }
        /* 详情页/解析预览：最多探前 6 首，第一屏约从十几秒降到 2 秒级；
           重复打开同一张专辑时，逐曲缓存和客户端缓存会把这一层再吃掉。 */
        const withQuality = await attachFormats(cap, plan.effective || link.storefront, cap.trackIds.length > 1 ? 6 : undefined);
        res.json({
            codecs: withQuality.codecs,
            traits: withQuality.traits,
            summary: withQuality.summary,
            source: withQuality.source,
            title: withQuality.name,
            artist: withQuality.artistName,
            album: withQuality.albumName,
            artwork: withQuality.artwork,
            ceilings: qualityCeilingsFromConfig(),
            formats: withQuality.formats.map(presentFormat),
            resolved: link,
            plan
        });
    } catch (err) {
        res.json({
            codecs: [...ALL_CODECS],
            note: `查询能力失败：${err instanceof Error ? err.message : String(err)}`,
            artwork: "",
            ceilings: qualityCeilingsFromConfig(),
            resolved: link,
            plan
        });
    }
});

/**
 * Apple 2FA relay.
 *
 * wrapper-lite reads the one-time code from `<base-dir>/2fa.txt` (lite/auth.cpp) and polls
 * that path while a login is pending, so the web UI can drop the code instead of the user
 * having to touch the NAS filesystem. Only that single fixed filename is ever written.
 */
app.post("/api/apple/2fa", requireAuth, (req: Request, res: Response) => {
    const code = String(req.body?.code ?? "").replace(/\D/g, "");
    if (code.length < 4 || code.length > 8) {
        res.status(400).json({ error: "验证码应为 4-8 位数字" });
        return;
    }
    const file = path.join(config.wrapperDataDir, "2fa.txt");
    try {
        fs.writeFileSync(file, code, { mode: 0o666 });
        // entrypoint.sh 会把该目录 chown 成 root，必须显式保住可写位，
        // 否则之后以 uid 1000 运行的进程（以及宿主机上的普通用户）都写不进去。
        fs.chmodSync(file, 0o666);
        res.json({ ok: true, file, hint: "wrapper-lite 会轮询该文件读取验证码" });
    } catch (err) {
        res.status(500).json({
            error: `无法写入 ${file}：${err instanceof Error ? err.message : String(err)}`
        });
    }
});

/**
 * 任务选项的**显式**覆盖 —— 只影响这一个任务，不落盘到任何配置文件（见 jobopts.ts）。
 *
 * 另外接受两个「地区」字段（不是引擎配置键，引擎按 URL 取地区，见 region.ts）：
 *   region    —— 目标目录地区（两位小写字母；空 = 跟随链接）
 *   autoMatch —— 目标区没有时，是否允许换用「艺人 + 时长一致」的另一条记录
 * 服务端把 URL 改写好之后再入队，并且**把实际执行的 URL 存进任务**，
 * 因此重试不会重新探测（目录会变，重试不该漂到别的地区）。
 */
app.post("/api/jobs", requireAuth, async (req: Request, res: Response) => {
    const url = String(req.body?.url ?? "").trim();
    let codec = String(req.body?.codec ?? "alac").trim();
    if (!/^https?:\/\/(music|classical)\.apple\.com\//i.test(url)) {
        res.status(400).json({ error: "expected an https://music.apple.com/... link" });
        return;
    }
    // MV 由**链接**决定，不由 codec 决定：引擎按 URL 里的 /music-video/ 自行分派。
    // 所以贴 MV 链接时即使前端传了 alac 也强制成 mv，避免任务记录写着"alac"、
    // 实际却下了个视频（那会让任务页与重试按钮都在说谎）。
    if (parseAppleMusicUrl(url).kind === "music-video") codec = MV_CODEC;

    if (![...ALL_CODECS, MV_CODEC].includes(codec as never)) {
        res.status(400).json({ error: `codec must be one of ${[...ALL_CODECS, MV_CODEC].join(", ")}` });
        return;
    }
    const rawRegion = req.body?.region;
    const regionGiven = rawRegion === undefined || rawRegion === null ? "" : String(rawRegion).trim();
    if (regionGiven !== "" && !normalizeRegion(regionGiven)) {
        res.status(400).json({ error: "region must be a 2-letter code such as jp" });
        return;
    }

    const user = res.locals.user as { id: number };
    // 未给出的键一律不写进任务配置 → 引擎用 config.yaml 的值
    const options = explicitJobOptions(req.body?.options);
    const plan = await planRegion(url, regionGiven, req.body?.autoMatch === true);
    const meta = sanitizeJobMeta(req.body?.meta);
    /* 仅下载到本机：任务仍走同一条队列，只是落盘目录改到 data/direct/<id>。 */
    const direct = req.body?.direct === true;
    const job = store.addJob(user.id, plan.effectiveUrl, codec, options, plan, meta, direct);
    enqueue(job);
    res.status(201).json({ job });
});

/**
 * 重试：把原任务（同一个链接 / 编码 / 临时覆盖 / 元数据地区）克隆成一个新任务。
 *
 * 之所以「重试」够用而不需要「强制重下」：引擎遇到已存在的文件会先跳过
 * （`Track already exists locally.`），所以重跑一个专辑链接只会补上失败的那几首。
 * 而实测的失败原因是 Apple CDN 偶发掐断 HTTP/2 流，重跑一次通常就好了。
 *
 * 地区：直接复用原任务记录里的 `region`（其 effectiveUrl 就是当初实际执行的 URL），
 * **不重新探测** —— 目标区目录会随时间变化，让重试漂到另一个地区/另一条记录是不对的。
 */
app.post("/api/jobs/:id/retry", requireAuth, (req: Request, res: Response) => {
    const src = store.job(Number(req.params.id));
    if (!src) {
        res.status(404).json({ error: "no such job" });
        return;
    }
    if (src.status === "running" || src.status === "queued") {
        res.status(409).json({ error: "job is still active" });
        return;
    }
    const user = res.locals.user as { id: number };
    // 元数据也一起克隆：重试出来的任务不该退回成「只有一条裸 URL」。
    // 临时下载重试时，旧任务的残留文件也顺手清掉。
    if (src.direct) cleanupDirectJob(src.id);
    const job = store.addJob(user.id, src.url, src.codec, src.options ?? {}, src.region, src.meta, src.direct === true);
    enqueue(job);
    res.status(201).json({ job });
});

/**
 * 取消任务：排队中的直接摘掉，运行中的 SIGKILL 掉引擎（见 queue.cancelJob）。
 * 已经结束的任务返回 409 —— 前端只在 queued/running 时显示这个按钮。
 */
app.post("/api/jobs/:id/cancel", requireAuth, (req: Request, res: Response) => {
    const id = Number(req.params.id);
    const job = store.job(id);
    if (!job) {
        res.status(404).json({ error: "no such job" });
        return;
    }
    if (!cancelJob(id)) {
        res.status(409).json({ error: `job is already ${job.status}` });
        return;
    }
    res.json({ ok: true, job: store.job(id) });
});

app.delete("/api/jobs/:id", requireAuth, (req: Request, res: Response) => {
    const id = Number(req.params.id);
    const job = store.job(id);
    if (!job) {
        res.status(404).json({ error: "no such job" });
        return;
    }
    /**
     * 运行中/排队中的**不能直接删**：execute() 收尾时还会对同一个 id 落库，
     * 记录会「删了又回来」一半；而且用户真正想干的多半是先停下。
     * 前端在这两个状态下给的是「取消」按钮，所以这条 409 正常用不到。
     */
    if (isActive(id)) {
        res.status(409).json({ error: "job is still active — cancel it first" });
        return;
    }
    store.deleteJob(id);
    removeJobConfigDir(id);
    if (job.direct) cleanupDirectJob(id);
    res.json({ ok: true });
});

/**
 * 查看某个任务**实际使用的**引擎配置（只读页面）。
 *
 * 为什么值得单独开一条路由：这个文件是「基础 config.yaml + 本任务的显式覆盖」
 * 叠加出来的产物（见 ripper.writeJobConfig），也就是"这次下载到底按什么跑"的唯一准确答案。
 * 它随任务记录长期存在，但之前除了删除任务时顺手清掉以外从不出现在界面上 ——
 * 于是「我明明改了 config.yaml，为什么这次不是 Hi-Res」只能靠猜。
 *
 * 只读，且只读这一个固定文件名：路径由 jobConfigDir 拼出，不接受任何用户输入。
 * 凭据照常打码（引擎配置里有 Apple 媒体 token）。
 */
/**
 * 批量清空已结束的任务（done/partial/failed/cancelled）。
 * 只动任务记录：音乐库里的文件一个都不碰。
 */
app.post("/api/jobs/clear-finished", requireAuth, (_req: Request, res: Response) => {
    const directIds = store.jobs()
        .filter((j) => j.direct && j.status !== "queued" && j.status !== "running")
        .map((j) => j.id);
    const removed = store.deleteFinished();
    cleanupDirectJobs(directIds);
    res.json({ ok: true, removed });
});

/** Server-sent events: live engine output for one job. */
app.get("/api/jobs/:id/events", requireAuth, (req: Request, res: Response) => {
    const id = Number(req.params.id);
    const job = store.job(id);
    if (!job) {
        res.status(404).end();
        return;
    }
    res.writeHead(200, {
        "content-type": "text/event-stream",
        "cache-control": "no-cache, no-transform",
        connection: "keep-alive",
        "x-accel-buffering": "no"
    });

    const send = (data: unknown): void => {
        res.write(`data: ${JSON.stringify(data)}\n\n`);
    };

    /**
     * 顺序很讲究：**先订阅、再发 hello**。
     * hello 里带着完整的 job.log，客户端收到后是「覆盖式」渲染；
     * 若在 hello 之后再重放一遍 job.log（早先的实现就是这样），开头几行会在控制台上
     * 重复出现（用户实际看到过两遍开头的「引擎配置以 … 为准」）。
     * 但直接在订阅前发 hello 又会漏掉这两步之间产生的日志，所以先订阅、暂存、再补发。
     */
    let live = false;
    const staged: unknown[] = [];
    const unsubscribe = subscribe(id, (ev) => {
        if (live) send(ev);
        else staged.push(ev);
    });

    send({ type: "hello", job: store.jobView(id) ?? job, queue: queueDepth() });
    live = true;
    for (const ev of staged) send(ev);

    const heartbeat = setInterval(() => res.write(": ping\n\n"), 20_000);

    req.on("close", () => {
        clearInterval(heartbeat);
        unsubscribe();
        res.end();
    });
});

/*
 * 兜底 404。
 *
 * Express 的默认响应是**没有 HTML 外壳的纯文本**：浏览器用浅色画一页
 * "Cannot GET /nope"，与整套深色界面完全脱节。API 路径继续返回 JSON。
 */
app.use((req: Request, res: Response) => {
    if (req.path.startsWith("/api/")) {
        res.status(404).json({ error: "not found" });
        return;
    }
    const inNext = req.path.startsWith(NEXT_BASE);
    renderNext(res, { path: "notFound", base: inNext ? NEXT_BASE : "", user: res.locals.user ? username(res) : undefined, message: "这个地址不存在，或者它指向的内容已经被删除了。", backHref: inNext ? NEXT_BASE : "/", backLabel: "回到发现" }, 404);
});

/* ---------------------------------------------------------------- startup */

/** 启动后在后台预热发现页依赖；缓存已新鲜时几乎无成本。 */
async function warmHomeData(): Promise<void> {
    const region = storefront();
    try {
        await cached(`charts:${region}`, CHARTS_TTL, () => fetchCharts(12, region));
    } catch {
        /* 预热失败不阻塞服务，下一次请求会重试 */
    }
    if (!hasUserToken()) return;
    try {
        await cached(`discover:${region}:${language()}`, DISCOVER_TTL, async () => {
            const shelves = await personalShelves(12);
            if (shelves.length === 0) throw new Error("Apple 未返回推荐");
            return shelves;
        });
    } catch {
        /* 同上 */
    }
}

/* 目录缓存落盘：重启后仍能先给出上次的榜单/推荐，再按 TTL 决定是否刷新。 */
const ttlCachePath = path.join(config.dataDir, "ttl-cache.json");
try {
    hydrateTtlCache(JSON.parse(fs.readFileSync(ttlCachePath, "utf8")) as CacheSnapshot);
} catch {
    /* 首次启动或文件损坏：从空缓存开始 */
}
persistTtlCache((data) => {
    try {
        const tmp = `${ttlCachePath}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify(data));
        fs.renameSync(tmp, ttlCachePath);
    } catch (err) {
        console.warn(`[amdl-web] 无法写入目录缓存: ${err instanceof Error ? err.message : String(err)}`);
    }
});

seedAdmin();
reconcileOnBoot();
/* 临时下载的 TTL 清理；unref 让它不阻止测试进程退出。 */
cleanupOrphanDirectDirs();
cleanupExpiredDirectJobs();
setInterval(() => cleanupExpiredDirectJobs(), 10 * 60_000).unref();

/**
 * 监听交给「被 import 的模块」自己做。
 *
 * 测试（test/search-stream.test.mjs）需要**真实**的 Express 应用：路由、中间件、
 * res.render 的 views 查找都一样，只有端口不同。早期版本的条件是
 * `if (!config.dataDir.startsWith(os.tmpdir()))` —— 依赖临时目录名这种脆弱前提，
 * 现在换成显式开关，谁想接管监听谁自己声明。
 */
if (!process.env.AMDL_NO_LISTEN) {
    app.listen(config.port, () => {
        console.log(`[amdl-web] listening on http://0.0.0.0:${config.port}`);
        console.log(`[amdl-web] engine=${config.engineBin} cwd=${config.engineDir} lite=${config.liteServer}`);
        console.log(`[amdl-web] music=${config.musicDir} data=${config.dataDir}`);
        if (store.users().length === 0) {
            console.log("[amdl-web] no users yet — open /login to create the first admin account");
        }
        setTimeout(() => void warmHomeData(), 6_000).unref();
        setTimeout(() => void warmHomeData(), 30_000).unref();
    });
}
