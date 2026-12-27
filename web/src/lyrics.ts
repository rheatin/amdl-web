/**
 * 第三方歌词来源（Jellyfin 原生歌词之外的补充）。
 *
 * 优先级由调用方决定，本模块只负责「查 + 解析」：
 *   1. Apple Music（wrapper-lite /lyrics）：可返回逐字/逐行 TTML，质量最高；
 *   2. LRCLIB（公开 API）：逐行 LRC 或纯文本，兜底没有 Apple 歌词的曲目。
 *
 * 所有网络请求都带短超时，失败返回 null，不影响 Jellyfin 原生歌词。
 */
import { config, language, storefront } from "./config.js";

export type LyricSyllable = { text: string; start: number; end: number | null };
export type LyricLine = {
    text: string;
    start: number | null;
    end?: number | null;
    syllables?: LyricSyllable[];
};
export type LyricsSource = "jellyfin" | "apple" | "lrclib";
export type LyricsResult = {
    synced: boolean;
    wordSynced?: boolean;
    source?: LyricsSource;
    sourceLabel?: string;
    lines: LyricLine[];
};
export type TrackLyricsMeta = {
    name: string;
    artist: string;
    album?: string;
    durationMs?: number | null;
};

const UA = "amdl-web/0.1 (self-hosted lyrics fallback)";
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
        else score -= 2;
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
