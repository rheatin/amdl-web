/**
 * 歌词来源与解析模块。
 *
 * 内置来源：
 *   · Apple Music（wrapper-lite /lyrics，逐字/逐行 TTML）
 *   · 网易云音乐（公开搜索 + /song/lyric，YRC 逐字 / LRC 逐行）
 *   · LRCLIB（逐行 LRC / 纯文本）
 * 另支持在设置页手动添加自定义 HTTP 歌词源（模板 URL）。
 *
 * 所有网络请求都带短超时，失败返回 null，不影响 Jellyfin 原生歌词。
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { config, language, storefront } from "./config.js";

export type LyricSyllable = { text: string; start: number; end: number | null };
export type LyricLine = {
    text: string;
    start: number | null;
    end?: number | null;
    syllables?: LyricSyllable[];
};
export type LyricsSource = string;
export type LyricsResult = {
    synced: boolean;
    wordSynced?: boolean;
    source?: LyricsSource;
    sourceLabel?: string;
    lines: LyricLine[];
};
export type TrackLyricsMeta = {
    id?: string;
    name: string;
    artist: string;
    album?: string;
    durationMs?: number | null;
};

export type CustomLyricSource = {
    id: string;
    name: string;
    urlTemplate: string;
    format: "auto" | "lrc" | "ttml" | "text";
    enabled: boolean;
};

export type LyricProviderInfo = {
    id: string;
    label: string;
    builtin: boolean;
    wordCapable: boolean;
    enabled: boolean;
    locked?: boolean;
};

export type LyricSourcesPayload = {
    serverEnabled: boolean;
    builtin: LyricProviderInfo[];
    custom: CustomLyricSource[];
};

export type LyricSourcesConfig = {
    builtin: { jellyfin: boolean; apple: boolean; netease: boolean; lrclib: boolean };
    custom: CustomLyricSource[];
};

export const BUILTIN_PROVIDERS: { id: string; label: string; wordCapable: boolean; locked?: boolean }[] = [
    { id: "jellyfin", label: "Jellyfin 原生", wordCapable: false, locked: true },
    { id: "apple", label: "Apple Music", wordCapable: true },
    { id: "netease", label: "网易云音乐", wordCapable: true },
    { id: "lrclib", label: "LRCLIB", wordCapable: false }
];

const UA = "amdl-web/0.1 (self-hosted lyrics fallback)";
const BROWSER_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";
const NETWORK_TIMEOUT = 6000;
const CACHE_TTL = 6 * 3600_000;
const NEGATIVE_TTL = 5 * 60_000;
const CACHE_MAX = 400;

type CacheEntry = { at: number; value: LyricsResult | null };
const cache = new Map<string, CacheEntry>();

function cacheGet(key: string): LyricsResult | null | undefined {
    const entry = cache.get(key);
    if (!entry) return undefined;
    const ttl = entry.value ? CACHE_TTL : NEGATIVE_TTL;
    if (Date.now() - entry.at > ttl) {
        cache.delete(key);
        return undefined;
    }
    return entry.value;
}

function cacheSet(key: string, value: LyricsResult | null): void {
    if (cache.size >= CACHE_MAX) {
        const oldest = cache.keys().next().value;
        if (oldest !== undefined) cache.delete(oldest);
    }
    cache.set(key, { at: Date.now(), value });
}

function decodeXml(input: string): string {
    return input
        .replace(/&#x([0-9a-f]+);/gi, (_m, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
        .replace(/&#(\d+);/g, (_m, dec: string) => String.fromCodePoint(Number(dec)))
        .replace(/&nbsp;/g, " ")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'")
        .replace(/&amp;/g, "&");
}

function stripTags(input: string): string {
    return input.replace(/<[^>]*>/g, "");
}

function attr(attrs: string, name: string): string | undefined {
    const m = new RegExp(`\\b${name}\\s*=\\s*"([^"]*)"`, "i").exec(attrs);
    return m ? m[1] : undefined;
}

/** TTML 时间：秒（0.589）或 mm:ss.mmm / hh:mm:ss.mmm。 */
function parseTime(value: string | undefined): number | null {
    if (!value) return null;
    const raw = value.trim();
    if (!raw) return null;
    const parts = raw.split(":");
    let seconds = 0;
    for (const part of parts) {
        const n = Number(part);
        if (!Number.isFinite(n)) return null;
        seconds = seconds * 60 + n;
    }
    return seconds;
}

/**
 * 解析 Apple Music TTML。
 *
 * 逐字歌词的正文在 `<p>` 里由若干带 begin/end 的 `<span>` 组成；
 * 逐行歌词的 `<p>` 里则只有纯文本。只读正文，忽略 head 里的翻译/罗马音。
 */
export function parseTtml(ttml: string): LyricsResult {
    const lines: LyricLine[] = [];
    const pRe = /<p\b([^>]*)>([\s\S]*?)<\/p>/gi;
    let pm: RegExpExecArray | null;
    while ((pm = pRe.exec(ttml))) {
        const attrs = pm[1] || "";
        const inner = pm[2] || "";
        const start = parseTime(attr(attrs, "begin"));
        const end = parseTime(attr(attrs, "end"));

        const syllables: LyricSyllable[] = [];
        let hasUntimedSpan = false;
        const tokenRe = /<span\b([^>]*)>([\s\S]*?)<\/span>|([^<]+)/gi;
        let tm: RegExpExecArray | null;
        while ((tm = tokenRe.exec(inner))) {
            if (tm[1] !== undefined) {
                const stext = decodeXml(stripTags(tm[2] || "")).replace(/\s+/g, " ");
                const sb = parseTime(attr(tm[1], "begin"));
                const se = parseTime(attr(tm[1], "end"));
                if (sb === null) {
                    hasUntimedSpan = true;
                    if (stext && syllables.length && !/\s$/.test(syllables[syllables.length - 1].text)) {
                        syllables[syllables.length - 1].text += " ";
                    }
                    if (stext) syllables.push({ text: stext, start: -1, end: se });
                } else {
                    if (stext) syllables.push({ text: stext, start: sb, end: se });
                }
            } else {
                const raw = tm[3] || "";
                if (/\s/.test(raw) && syllables.length && !/\s$/.test(syllables[syllables.length - 1].text)) {
                    syllables[syllables.length - 1].text += " ";
                }
            }
        }

        const validSyllables =
            !hasUntimedSpan && syllables.length > 1 && syllables.every((s) => s.start >= 0);
        const plainText = decodeXml(stripTags(inner)).replace(/\s+/g, " ").trim();
        let text = plainText;
        let finalSyllables: LyricSyllable[] | undefined;
        if (validSyllables) {
            const cleaned = syllables
                .map((s, i) => ({
                    text: i === syllables.length - 1 ? s.text.replace(/\s+$/, "") : s.text,
                    start: s.start,
                    end: s.end
                }))
                .filter((s) => s.text.length > 0);
            if (cleaned.length > 1) {
                finalSyllables = cleaned;
                text = cleaned.map((s) => s.text).join("").replace(/\s+/g, " ").trim();
            }
        }
        if (!text) continue;
        const line: LyricLine = { text, start };
        if (end !== null) line.end = end;
        if (finalSyllables) line.syllables = finalSyllables;
        lines.push(line);
    }

    const synced = lines.some((line) => line.start !== null);
    const wordSynced = lines.some(
        (line) => line.start !== null && Boolean(line.syllables && line.syllables.length > 1)
    );
    return { synced, wordSynced, lines };
}

/** 解析 LRC；一行多时间戳会展开成多行，元数据标签忽略。 */
export function parseLrc(lrc: string): LyricsResult {
    const rows: { start: number; text: string }[] = [];
    for (const rawLine of lrc.split(/\r?\n/)) {
        let rest = rawLine.trim();
        if (!rest) continue;
        const stamps: number[] = [];
        for (;;) {
            const m = /^\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/.exec(rest);
            if (!m) break;
            const frac = (m[3] || "").padEnd(3, "0").slice(0, 3);
            stamps.push(Number(m[1]) * 60 + Number(m[2]) + Number(frac || "0") / 1000);
            rest = rest.slice(m[0].length);
        }
        if (stamps.length === 0) continue;
        const text = decodeXml(stripTags(rest)).replace(/\s+/g, " ").trim();
        if (!text) continue;
        for (const start of stamps) rows.push({ start, text });
    }
    rows.sort((a, b) => a.start - b.start);
    return {
        synced: rows.length > 0,
        wordSynced: false,
        lines: rows.map((row) => ({ text: row.text, start: row.start }))
    };
}

export function plainLyrics(text: string): LyricsResult {
    const lines = text
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line) => ({ text: line, start: null }));
    return { synced: false, wordSynced: false, lines };
}

/* --------------------------------------------------------------- Apple Music */

type ItunesSong = {
    trackId?: number;
    trackName?: string;
    artistName?: string;
    collectionName?: string;
    trackTimeMillis?: number;
};

function norm(input: string): string {
    return input
        .normalize("NFKC")
        .toLowerCase()
        .replace(/\b(feat|ft|featuring)\.?\s+.*$/i, "")
        .replace(/[^\p{L}\p{N}]+/gu, "");
}

function artistParts(artist: string): string[] {
    return artist
        .split(/\s*(?:\/|,|&|\bfeat\.?\b|\bft\.?\b)\s*/i)
        .map(norm)
        .filter(Boolean);
}

function scoreCandidate(meta: TrackLyricsMeta, candidate: ItunesSong): number {
    const title = norm(meta.name);
    const candTitle = norm(candidate.trackName || "");
    if (!title || !candTitle) return -1;

    let score = 0;
    if (title === candTitle) score += 8;
    else if (candTitle.includes(title) || title.includes(candTitle)) score += 4;
    else {
        const a = meta.name.toLowerCase().split(/\s+/).filter(Boolean);
        const b = (candidate.trackName || "").toLowerCase().split(/\s+/).filter(Boolean);
        const common = a.filter((x) => b.includes(x)).length;
        if (common === 0) return -1;
        score += Math.min(3, common);
    }

    const artist = norm(meta.artist);
    const candArtist = norm(candidate.artistName || "");
    if (artist && candArtist) {
        if (artist === candArtist || candArtist.includes(artist) || artist.includes(candArtist)) score += 4;
        else if (artistParts(meta.artist).some((p) => candArtist.includes(p) || p.includes(candArtist))) score += 2;
        else return -1;
    }

    const duration = meta.durationMs || 0;
    const candDuration = candidate.trackTimeMillis || 0;
    if (duration > 0 && candDuration > 0) {
        const diffSec = Math.abs(duration - candDuration) / 1000;
        if (diffSec > 15) return -1;
        if (diffSec <= 2) score += 4;
        else if (diffSec <= 5) score += 2;
        else score += 1;
    }

    if (meta.album && candidate.collectionName && norm(meta.album) === norm(candidate.collectionName)) score += 1;
    return score;
}

export function pickItunesCandidate(meta: TrackLyricsMeta, candidates: ItunesSong[]): ItunesSong | null {
    let best: ItunesSong | null = null;
    let bestScore = 0;
    for (const candidate of candidates) {
        const score = scoreCandidate(meta, candidate);
        if (score > bestScore) {
            best = candidate;
            bestScore = score;
        }
    }
    return bestScore >= 8 ? best : null;
}

async function itunesSearch(meta: TrackLyricsMeta, region: string): Promise<ItunesSong[]> {
    const params = new URLSearchParams({
        term: `${meta.name} ${meta.artist}`.trim(),
        entity: "song",
        limit: "10",
        country: region,
        media: "music"
    });
    const res = await fetch(`https://itunes.apple.com/search?${params.toString()}`, {
        headers: { accept: "application/json", "user-agent": UA },
        signal: AbortSignal.timeout(NETWORK_TIMEOUT)
    });
    if (!res.ok) return [];
    const body = (await res.json().catch(() => null)) as { results?: ItunesSong[] } | null;
    return Array.isArray(body?.results) ? body.results : [];
}

async function findItunesTrack(meta: TrackLyricsMeta): Promise<ItunesSong | null> {
    const regions = [...new Set([storefront(), "us", "jp"])].filter((r) => /^[a-z]{2}$/.test(r));
    for (const region of regions) {
        try {
            const candidates = await itunesSearch(meta, region);
            const match = pickItunesCandidate(meta, candidates);
            if (match?.trackId) return match;
        } catch {
            /* 换下一个地区继续找 */
        }
    }
    return null;
}

async function fetchAppleLyrics(meta: TrackLyricsMeta): Promise<LyricsResult | null> {
    const key = `apple:${norm(meta.name)}:${norm(meta.artist)}:${meta.durationMs || 0}`;
    const hit = cacheGet(key);
    if (hit !== undefined) return hit;

    const match = await findItunesTrack(meta);
    if (!match?.trackId) {
        cacheSet(key, null);
        return null;
    }

    const base = config.liteServer.replace(/\/+$/, "");
    const params = new URLSearchParams({
        adamId: String(match.trackId),
        language: (language().split("-")[0] || "en").toLowerCase(),
        syllable: "1"
    });
    try {
        const res = await fetch(`${base}/lyrics?${params.toString()}`, {
            headers: { accept: "application/json" },
            signal: AbortSignal.timeout(NETWORK_TIMEOUT)
        });
        if (!res.ok) {
            cacheSet(key, null);
            return null;
        }
        const body = (await res.json().catch(() => null)) as {
            code?: number;
            data?: { lyrics?: string };
        } | null;
        const ttml = body?.data?.lyrics;
        if (body?.code !== 0 || typeof ttml !== "string" || !ttml.trim()) {
            cacheSet(key, null);
            return null;
        }
        const parsed = parseTtml(ttml);
        const result: LyricsResult | null = parsed.lines.length
            ? { ...parsed, source: "apple", sourceLabel: "Apple Music" }
            : null;
        cacheSet(key, result);
        return result;
    } catch {
        cacheSet(key, null);
        return null;
    }
}

/* -------------------------------------------------------------------- LRCLIB */

type LrclibItem = {
    id?: number;
    trackName?: string;
    artistName?: string;
    albumName?: string;
    duration?: number;
    instrumental?: boolean;
    syncedLyrics?: string | null;
    plainLyrics?: string | null;
};

function lrclibToResult(item: LrclibItem): LyricsResult | null {
    if (item.instrumental) return null;
    const synced = typeof item.syncedLyrics === "string" ? item.syncedLyrics.trim() : "";
    if (synced) {
        const parsed = parseLrc(synced);
        if (parsed.lines.length) return { ...parsed, source: "lrclib", sourceLabel: "LRCLIB" };
    }
    const plain = typeof item.plainLyrics === "string" ? item.plainLyrics.trim() : "";
    if (plain) return { ...plainLyrics(plain), source: "lrclib", sourceLabel: "LRCLIB" };
    return null;
}

function lrclibScore(meta: TrackLyricsMeta, item: LrclibItem): number {
    let score = 0;
    if (norm(item.trackName || "") === norm(meta.name)) score += 5;
    else if (norm(item.trackName || "").includes(norm(meta.name))) score += 2;
    if (norm(item.artistName || "") && norm(item.artistName || "") === norm(meta.artist)) score += 3;
    if (meta.durationMs && item.duration) {
        const diff = Math.abs(meta.durationMs / 1000 - item.duration);
        if (diff <= 2) score += 4;
        else if (diff <= 5) score += 2;
        else if (diff > 15) return -1;
    }
    if (item.syncedLyrics) score += 1;
    return score;
}

async function fetchLrclibLyrics(meta: TrackLyricsMeta): Promise<LyricsResult | null> {
    const key = `lrclib:${norm(meta.name)}:${norm(meta.artist)}:${meta.durationMs || 0}`;
    const hit = cacheGet(key);
    if (hit !== undefined) return hit;

    const durationSec = meta.durationMs ? String(Math.round(meta.durationMs / 1000)) : "";
    const headers = { accept: "application/json", "user-agent": UA };
    try {
        const params = new URLSearchParams({ track_name: meta.name, artist_name: meta.artist });
        if (meta.album) params.set("album_name", meta.album);
        if (durationSec) params.set("duration", durationSec);
        const res = await fetch(`https://lrclib.net/api/get?${params.toString()}`, {
            headers,
            signal: AbortSignal.timeout(NETWORK_TIMEOUT)
        });
        if (res.ok) {
            const item = (await res.json().catch(() => null)) as LrclibItem | null;
            const result = item ? lrclibToResult(item) : null;
            if (result) {
                cacheSet(key, result);
                return result;
            }
        }

        const search = new URLSearchParams({ track_name: meta.name, artist_name: meta.artist });
        const sres = await fetch(`https://lrclib.net/api/search?${search.toString()}`, {
            headers,
            signal: AbortSignal.timeout(NETWORK_TIMEOUT)
        });
        if (!sres.ok) {
            cacheSet(key, null);
            return null;
        }
        const list = (await sres.json().catch(() => null)) as LrclibItem[] | null;
        const sorted = (Array.isArray(list) ? list : [])
            .map((item) => ({ item, score: lrclibScore(meta, item) }))
            .filter((x) => x.score >= 5)
            .sort((a, b) => b.score - a.score);
        for (const { item } of sorted) {
            const result = lrclibToResult(item);
            if (result) {
                cacheSet(key, result);
                return result;
            }
        }
    } catch {
        /* 网络失败按无结果处理 */
    }
    cacheSet(key, null);
    return null;
}

/**
 * 并行/按需查询第三方歌词。
 * Apple 逐字命中时不再请求 LRCLIB；Apple 只有逐行时也优先 Apple。
 */
export async function fetchThirdPartyLyrics(
    meta: TrackLyricsMeta,
    options: { skipLrclib?: boolean } = {}
): Promise<{ apple: LyricsResult | null; lrclib: LyricsResult | null }> {
    const apple = await fetchAppleLyrics(meta).catch(() => null);
    if (apple?.synced || options.skipLrclib) return { apple, lrclib: null };
    const lrclib = await fetchLrclibLyrics(meta).catch(() => null);
    return { apple, lrclib };
}

/* ------------------------------------------------------- source configuration */

const DEFAULT_BUILTIN: LyricSourcesConfig["builtin"] = {
    jellyfin: true,
    apple: true,
    netease: true,
    lrclib: true
};

let sourcesCache: LyricSourcesConfig | null = null;

function sourcesFile(): string {
    return path.join(config.dataDir, "lyric-sources.json");
}

function sanitizeFormat(value: unknown): CustomLyricSource["format"] {
    return value === "lrc" || value === "ttml" || value === "text" || value === "auto" ? value : "auto";
}

function loadSourcesConfig(): LyricSourcesConfig {
    if (sourcesCache) return sourcesCache;
    const fallback: LyricSourcesConfig = { builtin: { ...DEFAULT_BUILTIN }, custom: [] };
    try {
        const raw = JSON.parse(fs.readFileSync(sourcesFile(), "utf8")) as Record<string, unknown>;
        const b = (raw["builtin"] && typeof raw["builtin"] === "object" ? raw["builtin"] : {}) as Record<string, unknown>;
        const builtin = {
            jellyfin: true,
            apple: b["apple"] !== false,
            netease: b["netease"] !== false,
            lrclib: b["lrclib"] !== false
        };
        const custom = (Array.isArray(raw["custom"]) ? raw["custom"] : [])
            .map((item) => {
                const o = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
                const id = String(o["id"] ?? "").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 32);
                const name = String(o["name"] ?? "").trim().slice(0, 40);
                const urlTemplate = String(o["urlTemplate"] ?? o["url"] ?? "").trim().slice(0, 600);
                if (!id || !name || !/^https?:\/\//i.test(urlTemplate)) return null;
                return {
                    id,
                    name,
                    urlTemplate,
                    format: sanitizeFormat(o["format"]),
                    enabled: o["enabled"] !== false
                } satisfies CustomLyricSource;
            })
            .filter((x): x is CustomLyricSource => Boolean(x))
            .slice(0, 12);
        sourcesCache = { builtin, custom };
        return sourcesCache;
    } catch {
        sourcesCache = fallback;
        return sourcesCache;
    }
}

function persistSourcesConfig(cfg: LyricSourcesConfig): void {
    fs.mkdirSync(config.dataDir, { recursive: true });
    const file = sourcesFile();
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(cfg, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, file);
    sourcesCache = cfg;
}

export function getLyricSourcesPayload(): LyricSourcesPayload {
    const cfg = loadSourcesConfig();
    return {
        serverEnabled: config.lyricsThirdParty,
        builtin: BUILTIN_PROVIDERS.map((p) => ({
            id: p.id,
            label: p.label,
            builtin: true,
            wordCapable: p.wordCapable,
            enabled: p.locked ? true : cfg.builtin[p.id as keyof LyricSourcesConfig["builtin"]] !== false,
            ...(p.locked ? { locked: true } : {})
        })),
        custom: cfg.custom.map((c) => ({ ...c }))
    };
}

/**
 * 设置页保存歌词源。
 * body: `{ builtin?: {apple?, netease?, lrclib?}, add?: {name,urlTemplate,format?}, remove?: id }`
 */
export function updateLyricSources(input: unknown): LyricSourcesPayload {
    const body = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
    const cfg = loadSourcesConfig();
    const next: LyricSourcesConfig = {
        builtin: { ...cfg.builtin },
        custom: cfg.custom.map((c) => ({ ...c }))
    };

    const builtinInput = body["builtin"];
    if (builtinInput && typeof builtinInput === "object") {
        const b = builtinInput as Record<string, unknown>;
        for (const key of ["apple", "netease", "lrclib"] as const) {
            if (typeof b[key] === "boolean") next.builtin[key] = b[key];
        }
    }

    const removeId = typeof body["remove"] === "string" ? body["remove"].trim() : "";
    if (removeId) {
        next.custom = next.custom.filter((c) => c.id !== removeId);
    }

    const updateInput = body["update"];
    if (updateInput && typeof updateInput === "object") {
        const u = updateInput as Record<string, unknown>;
        const id = String(u["id"] ?? "");
        const target = next.custom.find((c) => c.id === id);
        if (!target) throw new Error("找不到要更新的自定义歌词源");
        if (typeof u["enabled"] === "boolean") target.enabled = u["enabled"];
        if (typeof u["name"] === "string") {
            const name = u["name"].trim();
            if (!name || name.length > 40) throw new Error("来源名称需为 1–40 个字符");
            target.name = name;
        }
        if (typeof u["urlTemplate"] === "string") {
            const urlTemplate = u["urlTemplate"].trim();
            if (!/^https?:\/\//i.test(urlTemplate) || urlTemplate.length > 600) throw new Error("URL 模板无效");
            target.urlTemplate = urlTemplate;
        }
        if (u["format"] !== undefined) target.format = sanitizeFormat(u["format"]);
    }

    const addInput = body["add"];
    if (addInput && typeof addInput === "object") {
        const a = addInput as Record<string, unknown>;
        const name = String(a["name"] ?? "").trim();
        const urlTemplate = String(a["urlTemplate"] ?? a["url"] ?? "").trim();
        if (!name || name.length > 40) throw new Error("来源名称需为 1–40 个字符");
        if (!urlTemplate || urlTemplate.length > 600) throw new Error("URL 模板不能为空且不超过 600 字符");
        if (!/^https?:\/\//i.test(urlTemplate)) throw new Error("URL 模板需以 http:// 或 https:// 开头");
        try {
            new URL(urlTemplate.replace(/\{[a-z]+\}/gi, "test"));
        } catch {
            throw new Error("URL 模板格式无效");
        }
        if (next.custom.length >= 12) throw new Error("最多添加 12 个自定义歌词源");
        next.custom.push({
            id: `c${crypto.randomBytes(5).toString("hex")}`,
            name,
            urlTemplate,
            format: sanitizeFormat(a["format"]),
            enabled: true
        });
    }

    persistSourcesConfig(next);
    return getLyricSourcesPayload();
}

export function clearLyricProviderCache(): void {
    cache.clear();
}

export function getLyricProvider(providerId: string): LyricProviderInfo | null {
    const payload = getLyricSourcesPayload();
    if (providerId === "auto") {
        return { id: "auto", label: "自动", builtin: false, wordCapable: false, enabled: true };
    }
    if (providerId.startsWith("custom:")) {
        const id = providerId.slice("custom:".length);
        const c = payload.custom.find((x) => x.id === id);
        return c
            ? { id: providerId, label: c.name, builtin: false, wordCapable: false, enabled: c.enabled }
            : null;
    }
    return payload.builtin.find((p) => p.id === providerId) ?? null;
}

/* ------------------------------------------------------------------- 网易云 */

type NeteaseSong = {
    id?: number;
    name?: string;
    artists?: { name?: string }[];
    album?: { name?: string };
    duration?: number;
};

const CREDIT_RE = /^(联合出品|出品监制|出品人|监制|总策划|策划|制作统筹|音乐制作|营销|宣传|发行|版权|出品|制作人|监制|统筹|企划|作词|作曲|编曲|混音|母带|录音|和声|吉他|贝斯|鼓|弦乐|人声|配唱|录音室|音频编辑|词版权|曲版权|词曲版权|版权管理|版权代理|OP|SP|词|曲|制作|编|后期|键盘|钢琴)\s*[:：]/i;
const CREDIT_WORDS = /版权管理方|版权代理|版权所有|未经许可|录音制作者|发行方|出品方|录音作品|版权\s*[:：]|著作权/;

function isCreditLine(text: string): boolean {
    const trimmed = text.trim();
    return CREDIT_RE.test(trimmed) || CREDIT_WORDS.test(trimmed);
}

function withoutCredits(result: LyricsResult): LyricsResult {
    const lines = result.lines.filter((line) => !isCreditLine(line.text));
    return {
        ...result,
        lines,
        synced: lines.some((line) => line.start !== null),
        wordSynced: lines.some((line) => line.start !== null && (line.syllables?.length ?? 0) > 1)
    };
}

function neteaseScore(meta: TrackLyricsMeta, song: NeteaseSong): number {
    const title = norm(meta.name);
    const candTitle = norm(song.name || "");
    if (!title || !candTitle) return -1;
    let score = 0;
    if (title === candTitle) score += 8;
    else if (candTitle.includes(title) || title.includes(candTitle)) score += 4;
    else {
        const a = meta.name.toLowerCase().split(/\s+/).filter(Boolean);
        const b = (song.name || "").toLowerCase().split(/\s+/).filter(Boolean);
        const common = a.filter((x) => b.includes(x)).length;
        if (common === 0) return -1;
        score += Math.min(3, common);
    }
    const artist = norm(meta.artist);
    const candArtist = norm((song.artists ?? []).map((a) => a.name ?? "").join(" "));
    if (artist && candArtist) {
        if (artist === candArtist || candArtist.includes(artist) || artist.includes(candArtist)) score += 4;
        else if (artistParts(meta.artist).some((p) => candArtist.includes(p) || p.includes(candArtist))) score += 2;
        else return -1;
    }
    const dur = meta.durationMs || 0;
    const candDur = song.duration || 0;
    if (dur > 0 && candDur > 0) {
        const diff = Math.abs(dur - candDur) / 1000;
        if (diff > 15) return -1;
        if (diff <= 2) score += 4;
        else if (diff <= 5) score += 2;
        else score += 1;
    }
    if (meta.album && song.album?.name && norm(meta.album) === norm(song.album.name)) score += 1;
    return score;
}

export function pickNeteaseCandidate(meta: TrackLyricsMeta, songs: NeteaseSong[]): NeteaseSong | null {
    let best: NeteaseSong | null = null;
    let bestScore = 0;
    for (const song of songs) {
        const score = neteaseScore(meta, song);
        if (score > bestScore) {
            best = song;
            bestScore = score;
        }
    }
    return bestScore >= 8 ? best : null;
}

/**
 * 网易云 YRC 逐字歌词：
 * `[lineStartMs,lineDurationMs](wordStartMs,wordDurationMs,0)字(wordStartMs,...`
 */
export function parseYrc(yrc: string): LyricsResult {
    const lines: LyricLine[] = [];
    for (const raw of yrc.split(/\r?\n/)) {
        const row = raw.trim();
        if (!row) continue;
        const lm = /^\[(\d+),(\d+)\](.*)$/.exec(row);
        if (!lm) continue;
        const lineStart = Number(lm[1]);
        const lineDur = Number(lm[2]);
        if (lineStart === 0 && lineDur === 0) continue;
        const body = lm[3] ?? "";
        const syllables: LyricSyllable[] = [];
        const wordRe = /\((\d+),(\d+),-?\d+\)([^(]*)/g;
        let wm: RegExpExecArray | null;
        while ((wm = wordRe.exec(body))) {
            const ws = Number(wm[1]);
            const wd = Number(wm[2]);
            const text = decodeXml(wm[3] || "").replace(/\s+/g, " ");
            if (!text) continue;
            const start = ws / 1000;
            const end = (ws + wd) / 1000;
            syllables.push({ text, start, end: end > start ? end : null });
        }
        let lineText = syllables.map((s) => s.text).join("").replace(/\s+/g, " ").trim();
        if (!lineText) {
            lineText = decodeXml(body.replace(/\(\d+,\d+(?:,-?\d+)?\)/g, "")).replace(/\s+/g, " ").trim();
        }
        if (!lineText || isCreditLine(lineText)) continue;
        const line: LyricLine = { text: lineText, start: lineStart / 1000 };
        if (lineDur > 0) line.end = (lineStart + lineDur) / 1000;
        if (syllables.length > 1) {
            const cleaned = syllables
                .map((s, i) => (i === syllables.length - 1 ? { ...s, text: s.text.replace(/\s+$/, "") } : s))
                .filter((s) => s.text.length > 0);
            if (cleaned.length > 1) {
                line.syllables = cleaned;
                line.text = cleaned.map((s) => s.text).join("").replace(/\s+/g, " ").trim();
            }
        }
        lines.push(line);
    }
    const synced = lines.some((line) => line.start !== null);
    const wordSynced = lines.some((line) => line.start !== null && (line.syllables?.length ?? 0) > 1);
    return { synced, wordSynced, lines };
}

function neteaseHeaders(): Record<string, string> {
    return {
        accept: "application/json",
        "user-agent": BROWSER_UA,
        referer: "https://music.163.com/"
    };
}

async function fetchNeteaseLyrics(meta: TrackLyricsMeta): Promise<LyricsResult | null> {
    const key = `netease:${norm(meta.name)}:${norm(meta.artist)}:${meta.durationMs || 0}`;
    const hit = cacheGet(key);
    if (hit !== undefined) return hit;

    try {
        const params = new URLSearchParams({ s: `${meta.name} ${meta.artist}`.trim(), type: "1", offset: "0", limit: "10" });
        const searchRes = await fetch(`https://music.163.com/api/search/get/web?${params.toString()}`, {
            headers: neteaseHeaders(),
            signal: AbortSignal.timeout(NETWORK_TIMEOUT)
        });
        if (!searchRes.ok) {
            cacheSet(key, null);
            return null;
        }
        const searchBody = (await searchRes.json().catch(() => null)) as {
            result?: { songs?: NeteaseSong[] };
        } | null;
        const songs = Array.isArray(searchBody?.result?.songs) ? searchBody.result.songs : [];
        const match = pickNeteaseCandidate(meta, songs);
        if (!match?.id) {
            cacheSet(key, null);
            return null;
        }

        const lyricRes = await fetch(
            `https://music.163.com/api/song/lyric?id=${encodeURIComponent(String(match.id))}&lv=1&kv=1&tv=-1&yv=1`,
            { headers: neteaseHeaders(), signal: AbortSignal.timeout(NETWORK_TIMEOUT) }
        );
        if (!lyricRes.ok) {
            cacheSet(key, null);
            return null;
        }
        const lyricBody = (await lyricRes.json().catch(() => null)) as {
            yrc?: { lyric?: string };
            lrc?: { lyric?: string };
        } | null;
        let parsed: LyricsResult | null = null;
        const yrc = lyricBody?.yrc?.lyric?.trim() || "";
        if (yrc) {
            const p = parseYrc(yrc);
            if (p.lines.length) parsed = p;
        }
        if (!parsed) {
            const lrc = lyricBody?.lrc?.lyric?.trim() || "";
            if (lrc) {
                const p = withoutCredits(parseLrc(lrc));
                if (p.lines.length) parsed = p;
            }
        }
        const result: LyricsResult | null = parsed && parsed.lines.length
            ? { ...parsed, source: "netease", sourceLabel: "网易云音乐" }
            : null;
        cacheSet(key, result);
        return result;
    } catch {
        cacheSet(key, null);
        return null;
    }
}

/* ------------------------------------------------------- custom HTTP sources */

function fillTemplate(template: string, meta: TrackLyricsMeta): string {
    const values: Record<string, string> = {
        title: meta.name,
        artist: meta.artist,
        album: meta.album || "",
        duration: meta.durationMs ? String(Math.round(meta.durationMs / 1000)) : "",
        id: meta.id || ""
    };
    return template.replace(/\{([a-z]+)\}/gi, (match, key: string) => {
        const value = values[key.toLowerCase()];
        return value === undefined ? match : encodeURIComponent(value);
    });
}

export function parseFlexibleLyrics(text: string, format: CustomLyricSource["format"]): LyricsResult | null {
    const trimmed = text.trim();
    if (!trimmed) return null;
    if (format === "ttml" || (format === "auto" && /^<tt[\s>]/i.test(trimmed))) {
        const parsed = parseTtml(trimmed);
        return parsed.lines.length ? parsed : null;
    }
    if (format === "auto" && (trimmed.startsWith("{") || /^\[\s*[{"]/.test(trimmed))) {
        try {
            const parsed = lyricsFromJson(JSON.parse(trimmed), 0);
            if (parsed?.lines.length) return parsed;
        } catch {
            /* 不是 JSON，继续按 LRC / 纯文本解析 */
        }
    }
    if (format === "lrc" || (format === "auto" && /(^|\n)\s*\[\d{1,3}:\d{2}/.test(trimmed))) {
        const parsed = parseLrc(trimmed);
        return parsed.lines.length ? parsed : null;
    }
    if (format === "text" || format === "auto") {
        const parsed = plainLyrics(trimmed);
        return parsed.lines.length ? parsed : null;
    }
    return null;
}

function lyricsFromJson(value: unknown, depth: number): LyricsResult | null {
    if (depth > 3 || value === null || value === undefined) return null;
    if (typeof value === "string") return parseFlexibleLyrics(value, "auto");
    if (Array.isArray(value)) {
        const lines: LyricLine[] = [];
        for (const item of value) {
            if (typeof item === "string") {
                if (item.trim()) lines.push({ text: item.trim(), start: null });
            } else if (item && typeof item === "object") {
                const o = item as Record<string, unknown>;
                const text = String(o["text"] ?? o["line"] ?? "").trim();
                if (!text) continue;
                const startRaw = Number(o["start"] ?? o["time"] ?? NaN);
                const start = Number.isFinite(startRaw) ? startRaw : null;
                const endRaw = Number(o["end"] ?? NaN);
                const syllables = Array.isArray(o["syllables"])
                    ? (o["syllables"] as unknown[])
                        .map((s) => {
                            const so = (s && typeof s === "object" ? s : {}) as Record<string, unknown>;
                            const st = String(so["text"] ?? "");
                            const ss = Number(so["start"] ?? NaN);
                            if (!st || !Number.isFinite(ss)) return null;
                            const se = Number(so["end"] ?? NaN);
                            return { text: st, start: ss, end: Number.isFinite(se) ? se : null };
                        })
                        .filter((x): x is LyricSyllable => Boolean(x))
                    : undefined;
                lines.push({
                    text,
                    start,
                    ...(Number.isFinite(endRaw) ? { end: endRaw } : {}),
                    ...(syllables && syllables.length ? { syllables } : {})
                });
            }
        }
        if (!lines.length) return null;
        const synced = lines.some((line) => line.start !== null);
        const wordSynced = lines.some((line) => line.start !== null && (line.syllables?.length ?? 0) > 1);
        return { synced, wordSynced, lines };
    }
    if (typeof value === "object") {
        const obj = value as Record<string, unknown>;
        for (const key of ["ttml", "lrc", "syncedLyrics", "lyrics", "plainLyrics", "text", "content"]) {
            const v = obj[key];
            if (typeof v === "string" && v.trim()) {
                const format = key === "ttml" ? "ttml" : key === "lrc" || key === "syncedLyrics" ? "lrc" : key === "plainLyrics" ? "text" : "auto";
                const parsed = parseFlexibleLyrics(v, format);
                if (parsed?.lines.length) return parsed;
            } else if (v && typeof v === "object") {
                const parsed = lyricsFromJson(v, depth + 1);
                if (parsed?.lines.length) return parsed;
            }
        }
        for (const key of ["data", "result", "lines"]) {
            const v = obj[key];
            if (v && typeof v === "object") {
                const parsed = lyricsFromJson(v, depth + 1);
                if (parsed?.lines.length) return parsed;
            }
        }
    }
    return null;
}

async function fetchCustomLyrics(source: CustomLyricSource, meta: TrackLyricsMeta): Promise<LyricsResult | null> {
    const key = `custom:${source.id}:${norm(meta.name)}:${norm(meta.artist)}:${meta.durationMs || 0}`;
    const hit = cacheGet(key);
    if (hit !== undefined) return hit;

    try {
        const url = fillTemplate(source.urlTemplate, meta);
        if (!/^https?:\/\//i.test(url)) {
            cacheSet(key, null);
            return null;
        }
        const res = await fetch(url, {
            headers: { accept: "application/json, text/plain, */*", "user-agent": UA },
            signal: AbortSignal.timeout(NETWORK_TIMEOUT)
        });
        if (!res.ok) {
            cacheSet(key, null);
            return null;
        }
        const text = await res.text();
        const parsed = parseFlexibleLyrics(text, source.format);
        const result: LyricsResult | null = parsed && parsed.lines.length
            ? { ...parsed, source: `custom:${source.id}`, sourceLabel: source.name }
            : null;
        cacheSet(key, result);
        return result;
    } catch {
        cacheSet(key, null);
        return null;
    }
}

/* ------------------------------------------------------- provider dispatch */

export async function fetchProviderLyrics(providerId: string, meta: TrackLyricsMeta): Promise<LyricsResult | null> {
    if (!config.lyricsThirdParty) return null;
    const cfg = loadSourcesConfig();
    if (providerId === "apple") return cfg.builtin.apple ? fetchAppleLyrics(meta) : null;
    if (providerId === "netease") return cfg.builtin.netease ? fetchNeteaseLyrics(meta) : null;
    if (providerId === "lrclib") return cfg.builtin.lrclib ? fetchLrclibLyrics(meta) : null;
    if (providerId.startsWith("custom:")) {
        const id = providerId.slice("custom:".length);
        const source = cfg.custom.find((c) => c.id === id);
        if (!source || !source.enabled) return null;
        return fetchCustomLyrics(source, meta);
    }
    return null;
}

export function providerPriority(providerId: string): number {
    if (providerId === "apple") return 6;
    if (providerId === "netease") return 5;
    if (providerId === "jellyfin") return 4;
    if (providerId === "lrclib") return 2;
    if (providerId.startsWith("custom:")) return 3;
    return 1;
}

export function enabledThirdPartyProviders(): string[] {
    if (!config.lyricsThirdParty) return [];
    const payload = getLyricSourcesPayload();
    const list: string[] = [];
    for (const p of payload.builtin) {
        if (p.id !== "jellyfin" && p.enabled) list.push(p.id);
    }
    for (const c of payload.custom) {
        if (c.enabled) list.push(`custom:${c.id}`);
    }
    return list;
}

/**
 * 统一歌词解析：Jellyfin 原生与音乐库本地歌词共用同一套回退顺序。
 *
 * 自动模式：逐字 > 本地/Jellyfin 原生 > 其它逐行 > 纯文本。
 * 指定来源：只返回该来源；该来源没有歌词时返回空结果让界面提示换源。
 */
export async function resolveLyricsWithProviders(opts: {
    native: LyricsResult;
    meta: TrackLyricsMeta;
    allowThirdParty: boolean;
    source?: string;
}): Promise<LyricsResult> {
    const wanted = (opts.source || "auto").trim() || "auto";
    const useThirdParty = opts.allowThirdParty && config.lyricsThirdParty;
    if (!useThirdParty) return opts.native;
    if (wanted === "jellyfin" || wanted === "local") return opts.native;

    if (wanted !== "auto") {
        const provider = getLyricProvider(wanted);
        if (!provider || !provider.enabled) return opts.native;
        const res = await fetchProviderLyrics(wanted, opts.meta).catch(() => null);
        if (res?.lines.length) return res;
        return {
            synced: false,
            wordSynced: false,
            source: wanted,
            sourceLabel: provider.label,
            lines: []
        };
    }

    const enabled = enabledThirdPartyProviders();
    const primaryIds = enabled.filter((pid) => pid !== "lrclib");
    const primary = await Promise.all(
        primaryIds.map(async (pid) => ({
            id: pid,
            res: await fetchProviderLyrics(pid, opts.meta).catch(() => null)
        }))
    );
    const candidates: { id: string; res: LyricsResult }[] = [];
    if (opts.native.lines.length > 0) candidates.push({ id: "jellyfin", res: opts.native });
    for (const item of primary) {
        if (item.res?.lines?.length) candidates.push({ id: item.id, res: item.res });
    }

    const hasTimed = candidates.some((c) => c.res.synced || c.res.wordSynced);
    if (!hasTimed && enabled.includes("lrclib")) {
        const lrc = await fetchProviderLyrics("lrclib", opts.meta).catch(() => null);
        if (lrc?.lines.length) candidates.push({ id: "lrclib", res: lrc });
    }
    if (candidates.length === 0) return opts.native;

    const rank = (c: { id: string; res: LyricsResult }) => {
        if (c.res.wordSynced) return 300 + providerPriority(c.id);
        if (c.id === "jellyfin") return 250;
        if (c.res.synced) return 200 + providerPriority(c.id);
        return 100 + providerPriority(c.id);
    };
    candidates.sort((a, b) => rank(b) - rank(a));
    return candidates[0].res;
}
