/**
 * 音乐库（已下载到 MUSIC_DIR 的曲目）的本地歌词读取。
 *
 * 优先级：
 *   1. 与音频同名的 .lrc / .ttml 侧车文件（引擎 save-lrc-file 默认会写）
 *   2. 音频标签里内嵌的 lyrics（ffprobe 只读标签，不解码）
 *
 * 读不到时返回 null，由上层继续走 Apple Music / 网易云 / LRCLIB / 自定义源。
 * 路径必须由调用方先按 store.allTracks() 校验，本模块不接受任意路径。
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { parseFlexibleLyrics, type LyricsResult } from "./lyrics.js";

const MAX_LYRICS_BYTES = 2 * 1024 * 1024;
const CACHE_TTL = 10 * 60_000;
const CACHE_MAX = 300;

type CacheEntry = { at: number; value: LyricsResult | null };
const cache = new Map<string, CacheEntry>();

function parseText(text: string): LyricsResult | null {
    const trimmed = text.replace(/^\uFEFF/, "").replace(/\u0000+$/g, "").trim();
    if (!trimmed) return null;
    const parsed = parseFlexibleLyrics(trimmed, "auto");
    return parsed && parsed.lines.length > 0 ? parsed : null;
}

function readSidecar(filePath: string): LyricsResult | null {
    const ext = path.extname(filePath);
    const stem = ext ? filePath.slice(0, -ext.length) : filePath;
    for (const suffix of [".lrc", ".LRC", ".ttml", ".TTML"]) {
        const candidate = stem + suffix;
        try {
            const stat = fs.statSync(candidate);
            if (!stat.isFile() || stat.size <= 0 || stat.size > MAX_LYRICS_BYTES) continue;
            const parsed = parseText(fs.readFileSync(candidate, "utf8"));
            if (parsed) return parsed;
        } catch {
            /* 没有这个侧车文件，继续找下一个 */
        }
    }
    return null;
}

function collectTags(raw: unknown): string[] {
    if (!raw || typeof raw !== "object") return [];
    const tags = raw as Record<string, unknown>;
    const found: string[] = [];
    for (const [key, value] of Object.entries(tags)) {
        const k = key.toLowerCase().replace(/[^a-z0-9]/g, "");
        if (!["lyrics", "lyric", "unsyncedlyrics", "syncedlyrics", "wmlyrics"].includes(k)) continue;
        if (typeof value === "string" && value.trim()) found.push(value);
    }
    return found;
}

function probeEmbedded(filePath: string): Promise<LyricsResult | null> {
    return new Promise((resolve) => {
        let settled = false;
        let out = "";
        const finish = (value: LyricsResult | null) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            resolve(value);
        };
        const ff = spawn(
            "ffprobe",
            ["-v", "error", "-show_entries", "format_tags:stream_tags", "-of", "json", filePath],
            { stdio: ["ignore", "pipe", "ignore"] }
        );
        const timer = setTimeout(() => {
            try {
                ff.kill("SIGKILL");
            } catch {
                /* 进程可能已经退出 */
            }
            finish(null);
        }, 5000);
        ff.stdout.on("data", (chunk: Buffer) => {
            if (out.length < MAX_LYRICS_BYTES * 2) out += chunk.toString();
        });
        ff.on("error", () => finish(null));
        ff.on("close", () => {
            try {
                const data = JSON.parse(out) as {
                    format?: { tags?: unknown };
                    streams?: Array<{ tags?: unknown }>;
                };
                const candidates = [
                    ...collectTags(data.format?.tags),
                    ...(Array.isArray(data.streams) ? data.streams.flatMap((s) => collectTags(s?.tags)) : [])
                ];
                for (const text of candidates) {
                    const parsed = parseText(text);
                    if (parsed) {
                        finish(parsed);
                        return;
                    }
                }
            } catch {
                /* 标签不是合法 JSON 或没有歌词 */
            }
            finish(null);
        });
    });
}

export async function readLocalTrackLyrics(filePath: string): Promise<LyricsResult | null> {
    const now = Date.now();
    const hit = cache.get(filePath);
    if (hit && now - hit.at < CACHE_TTL) return hit.value;

    const sidecar = readSidecar(filePath);
    const value = sidecar ?? (await probeEmbedded(filePath));

    if (cache.size >= CACHE_MAX) {
        const oldest = cache.keys().next().value;
        if (oldest !== undefined) cache.delete(oldest);
    }
    cache.set(filePath, { at: now, value });
    return value;
}
