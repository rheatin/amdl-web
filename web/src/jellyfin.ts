import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";
import type { Request, Response as ExpressResponse } from "express";
import { config } from "./config.js";
import {
    enabledThirdPartyProviders,
    fetchProviderLyrics,
    getLyricProvider,
    providerPriority,
    type LyricLine,
    type LyricsResult
} from "./lyrics.js";

/**
 * Jellyfin 本地音乐接入。
 *
 * 这一层只做三件事：
 *   1. 把 Jellyfin 的 /Items 响应映射成前端自己的 Jf* 形状；
 *   2. 缓存目录查询与图片，避免每次切页都打 Jellyfin；
 *   3. 把音频代理成同源 /api/jellyfin/stream/:id：
 *      · 浏览器原生支持的格式直接 Range 透传；
 *      · ALAC / APE / DSD 等先由 Jellyfin 转成 FLAC 落到本地缓存，再支持 Range 拖动。
 *
 * Jellyfin 的 API key 只留在服务端，不进入浏览器。
 */

export type JfStatus = {
    configured: boolean;
    reachable: boolean;
    serverName?: string;
    version?: string;
    userName?: string;
    error?: string;
};

export type JfAlbum = {
    id: string;
    name: string;
    artist: string;
    year: number | null;
    trackCount: number | null;
    imageTag: string | null;
    genres: string[];
    favorite: boolean;
};

export type JfArtist = {
    id: string;
    name: string;
    imageTag: string | null;
    albumCount: number | null;
    songCount: number | null;
    overview: string;
};

export type JfTrack = {
    id: string;
    name: string;
    artist: string;
    album: string;
    albumId: string | null;
    indexNumber: number | null;
    discNumber: number | null;
    durationMs: number | null;
    imageTag: string | null;
    container: string | null;
    codec: string | null;
    favorite: boolean;
};

export type JfPlaylist = {
    id: string;
    name: string;
    trackCount: number | null;
    imageTag: string | null;
    overview: string;
    favorite: boolean;
};

export type JfPage<T> = { items: T[]; total: number; offset: number; limit: number };
export type JfAlbumDetail = { album: JfAlbum; tracks: JfTrack[] };
export type JfArtistDetail = { artist: JfArtist; albums: JfAlbum[]; topTracks: JfTrack[] };
export type JfPlaylistDetail = { playlist: JfPlaylist; tracks: JfTrack[] };
export type JfSearch = { albums: JfAlbum[]; artists: JfArtist[]; tracks: JfTrack[] };
export type JfLyrics = {
    synced: boolean;
    wordSynced?: boolean;
    source?: string;
    sourceLabel?: string;
    lines: LyricLine[];
};

type JfItem = Record<string, unknown>;

const USER_TTL = 10 * 60_000;
const STATUS_TTL = 10_000;
const LIST_TTL = 45_000;
const DETAIL_TTL = 120_000;
const ITEM_TTL = 10 * 60_000;
const LYRICS_TTL = 10 * 60_000;
const API_TIMEOUT = 20_000;

type Entry = { at: number; value: unknown };
const memo = new Map<string, Entry>();
const inflight = new Map<string, Promise<unknown>>();
let userIdCache: { at: number; id: string } | null = null;

/** 歌词源配置变更后清掉 Jellyfin 歌词结果缓存，让新的来源选择立即生效。 */
export function clearLyricsCache(): void {
    for (const key of [...memo.keys()]) {
        if (key.startsWith("lyrics:")) memo.delete(key);
    }
    for (const key of [...inflight.keys()]) {
        if (key.startsWith("lyrics:")) inflight.delete(key);
    }
}

function configured(): boolean {
    return Boolean(config.jellyfinUrl && config.jellyfinApiKey);
}

function baseUrl(): string {
    return config.jellyfinUrl.replace(/\/+$/, "");
}

function authHeaders(json = true): Record<string, string> {
    return {
        ...(json ? { accept: "application/json" } : {}),
        authorization: `MediaBrowser Token="${config.jellyfinApiKey}"`
    };
}

async function rawFetch(pathname: string, init: RequestInit = {}, timeout = API_TIMEOUT): Promise<Response> {
    if (!configured()) throw new Error("Jellyfin 未配置：请设置 JELLYFIN_URL 和 JELLYFIN_API_KEY");
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    try {
        const res = await fetch(baseUrl() + pathname, {
            ...init,
            signal: init.signal ?? controller.signal,
            headers: { ...authHeaders(), ...(init.headers || {}) }
        });
        if (!res.ok) {
            const text = await res.text().catch(() => "");
            throw new Error(`Jellyfin HTTP ${res.status}${text ? `: ${text.slice(0, 180)}` : ""}`);
        }
        return res;
    } finally {
        clearTimeout(timer);
    }
}

async function getJson<T = Record<string, unknown>>(pathname: string, timeout = API_TIMEOUT): Promise<T> {
    const res = await rawFetch(pathname, { method: "GET" }, timeout);
    return (await res.json()) as T;
}

async function memoize<T>(key: string, ttl: number, load: () => Promise<T>, force = false): Promise<T> {
    const hit = memo.get(key);
    if (!force && hit && Date.now() - hit.at < ttl) return hit.value as T;
    const running = inflight.get(key);
    if (!force && running) return (await running) as T;
    const task = load()
        .then((value) => {
            memo.set(key, { at: Date.now(), value });
            return value;
        })
        .finally(() => {
            if (inflight.get(key) === task) inflight.delete(key);
        });
    inflight.set(key, task);
    return task;
}

function asRecord(value: unknown): JfItem {
    return value && typeof value === "object" ? (value as JfItem) : {};
}

function str(value: unknown): string {
    return typeof value === "string" ? value : "";
}

function num(value: unknown): number | null {
    return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function imageTag(item: JfItem): string | null {
    const tags = asRecord(item["ImageTags"]);
    return str(tags["Primary"]) || str(tags["Thumb"]) || null;
}

function artistsOf(item: JfItem): string[] {
    const raw = item["Artists"];
    if (Array.isArray(raw)) return raw.filter((x): x is string => typeof x === "string" && x.length > 0);
    return [];
}

function artistName(item: JfItem): string {
    return str(item["AlbumArtist"]) || artistsOf(item).join(" / ") || str(item["AlbumArtist"]) || "未知艺人";
}

function trackArtist(item: JfItem): string {
    return artistsOf(item).join(" / ") || str(item["AlbumArtist"]) || "未知艺人";
}

function ticksToMs(value: unknown): number | null {
    const ticks = num(value);
    return ticks === null ? null : Math.round(ticks / 10_000);
}

function isFavorite(item: JfItem): boolean {
    return asRecord(item["UserData"])["IsFavorite"] === true;
}

function mapAlbum(item: JfItem): JfAlbum {
    const genres = Array.isArray(item["Genres"]) ? item["Genres"].filter((x): x is string => typeof x === "string") : [];
    return {
        id: str(item["Id"]),
        name: str(item["Name"]) || "未知专辑",
        artist: artistName(item),
        year: num(item["ProductionYear"]),
        trackCount: num(item["ChildCount"]) ?? num(item["RecursiveItemCount"]),
        imageTag: imageTag(item),
        genres,
        favorite: isFavorite(item)
    };
}

function mapPlaylist(item: JfItem): JfPlaylist {
    return {
        id: str(item["Id"]),
        name: str(item["Name"]) || "未命名播放列表",
        trackCount: num(item["ChildCount"]) ?? num(item["RecursiveItemCount"]),
        imageTag: imageTag(item),
        overview: str(item["Overview"]).trim(),
        favorite: isFavorite(item)
    };
}

function mapArtist(item: JfItem): JfArtist {
    return {
        id: str(item["Id"]),
        name: str(item["Name"]) || "未知艺人",
        imageTag: imageTag(item),
        albumCount: num(item["ChildCount"]),
        songCount: num(item["RecursiveItemCount"]),
        overview: str(item["Overview"]).trim()
    };
}

function mapTrack(item: JfItem): JfTrack {
    const sources = Array.isArray(item["MediaSources"]) ? item["MediaSources"] : [];
    const source = asRecord(sources[0]);
    const streams = Array.isArray(source["MediaStreams"]) ? source["MediaStreams"] : [];
    const stream = asRecord(streams.find((s) => asRecord(s)["Type"] === "Audio") ?? streams[0]);
    return {
        id: str(item["Id"]),
        name: str(item["Name"]) || "未知曲目",
        artist: trackArtist(item),
        album: str(item["Album"]),
        albumId: str(item["AlbumId"]) || null,
        indexNumber: num(item["IndexNumber"]),
        discNumber: num(item["ParentIndexNumber"]),
        durationMs: ticksToMs(item["RunTimeTicks"] ?? source["RunTimeTicks"]),
        imageTag: imageTag(item) || null,
        container: str(source["Container"]) || str(item["Container"]) || null,
        codec: str(stream["Codec"]) || null,
        favorite: isFavorite(item)
    };
}

function userList(data: unknown): JfItem[] {
    const raw = Array.isArray(data) ? data : asRecord(data)["Items"];
    return Array.isArray(raw) ? raw.map(asRecord) : [];
}

async function resolveUserId(): Promise<string> {
    if (config.jellyfinUserId) return config.jellyfinUserId;
    if (userIdCache && Date.now() - userIdCache.at < USER_TTL) return userIdCache.id;
    const users = await getJson<unknown>("/Users");
    const list = userList(users);
    const first = list.find((u) => asRecord(u["Policy"])["IsAdministrator"]) ?? list[0];
    const id = str(first?.["Id"]);
    if (!id) throw new Error("Jellyfin 没有可用用户");
    userIdCache = { at: Date.now(), id };
    return id;
}

function userPath(suffix: string): Promise<string> {
    return resolveUserId().then((uid) => `/Users/${encodeURIComponent(uid)}${suffix}`);
}

export function jellyfinConfigured(): boolean {
    return configured();
}

export async function jellyfinStatus(force = false): Promise<JfStatus> {
    if (!configured()) return { configured: false, reachable: false, error: "未设置 JELLYFIN_URL / JELLYFIN_API_KEY" };
    return memoize("status", STATUS_TTL, async () => {
        try {
            const pub = await getJson<JfItem>("/System/Info/Public", 5000);
            const uid = await resolveUserId();
            const users = await getJson<unknown>("/Users", 5000);
            const user = userList(users).find((u) => str(u["Id"]) === uid);
            return {
                configured: true,
                reachable: true,
                serverName: str(pub["ServerName"]) || "Jellyfin",
                version: str(pub["Version"]),
                userName: str(user?.["Name"]) || undefined
            };
        } catch (err) {
            return {
                configured: true,
                reachable: false,
                error: err instanceof Error ? err.message : String(err)
            };
        }
    }, force);
}

export type AlbumQuery = { offset?: number; limit?: number; sort?: string; q?: string; seed?: string; favoriteOnly?: boolean; force?: boolean };
export type ListQuery = { offset?: number; limit?: number; sort?: string; q?: string; seed?: string; favoriteOnly?: boolean; force?: boolean };

const ITEM_FIELDS = [
    "PrimaryImageAspectRatio",
    "ProductionYear",
    "Genres",
    "ChildCount",
    "RecursiveItemCount",
    "RunTimeTicks",
    "Artists",
    "AlbumArtist",
    "Album",
    "AlbumId",
    "Container",
    "MediaSources",
    "MediaStreams",
    "IndexNumber",
    "ParentIndexNumber"
].join(",");

function clamp(value: number | undefined, lo: number, hi: number, def: number): number {
    if (value === undefined || !Number.isFinite(value)) return def;
    return Math.min(hi, Math.max(lo, Math.trunc(value)));
}

function pageParams(offset: number, limit: number, extra: Record<string, string>): string {
    return new URLSearchParams({
        Recursive: "true",
        StartIndex: String(offset),
        Limit: String(limit),
        Fields: ITEM_FIELDS,
        ...extra
    }).toString();
}

const ALL_TTL = 5 * 60_000;
const RANKED_TTL = 5 * 60_000;
const RANKED_MAX = 32;
const rankedMemo = new Map<string, { at: number; items: JfItem[] }>();

/** 拉全量目录（只用于随机排序）；原始条目缓存 5 分钟，分页时只需重新切片。 */
async function allItems(type: string, q: string, favoriteOnly = false): Promise<JfItem[]> {
    return memoize(`all:${type}:${q}:${favoriteOnly ? "fav" : "all"}`, ALL_TTL, async () => {
        const path = await userPath("/Items");
        const extra = {
            IncludeItemTypes: type,
            ...(favoriteOnly ? { Filters: "IsFavorite" } : {}),
            ...(q ? { SearchTerm: q } : {})
        };
        const pageSize = 500;
        const first = await getJson<{ Items?: unknown[]; TotalRecordCount?: number }>(`${path}?${pageParams(0, pageSize, extra)}`);
        const total = num(first.TotalRecordCount) ?? first.Items?.length ?? 0;
        const pages = Math.max(1, Math.ceil(total / pageSize));
        const head = (first.Items || []).map(asRecord);
        if (pages === 1) return head;
        const chunks: JfItem[][] = new Array(pages - 1);
        let next = 1;
        const workers = Array.from({ length: Math.min(4, pages - 1) }, async () => {
            while (true) {
                const page = next++;
                if (page >= pages) break;
                const data = await getJson<{ Items?: unknown[] }>(`${path}?${pageParams(page * pageSize, pageSize, extra)}`);
                chunks[page - 1] = (data.Items || []).map(asRecord);
            }
        });
        await Promise.all(workers);
        return head.concat(...chunks);
    });
}

function seededRank(seed: string, id: string): number {
    let h = 2166136261;
    const text = `${seed}\u0000${id}`;
    for (let i = 0; i < text.length; i += 1) {
        h ^= text.charCodeAt(i);
        h = Math.imul(h, 16777619);
    }
    return h >>> 0;
}

/** 0 未播放 · 1 30 天前 · 2 7–30 天前 · 3 最近七天播放过。同档内由 seed 决定随机顺序。 */
function randomPriority(item: JfItem, now: number): number {
    const userData = asRecord(item["UserData"]);
    const count = num(userData["PlayCount"]) ?? 0;
    if (count <= 0) return 0;
    const played = Date.parse(str(userData["LastPlayedDate"]));
    if (!Number.isFinite(played)) return 1;
    const days = (now - played) / 86_400_000;
    if (days >= 30) return 1;
    if (days >= 7) return 2;
    return 3;
}

function rankedRandom(type: string, q: string, seed: string, items: JfItem[]): JfItem[] {
    const key = `${type}:${q}:${seed}`;
    const hit = rankedMemo.get(key);
    if (hit && Date.now() - hit.at < RANKED_TTL) return hit.items;
    const now = Date.now();
    const ranked = items
        .map((item) => ({
            item,
            priority: randomPriority(item, now),
            rank: seededRank(seed, str(item["Id"]))
        }))
        .sort((a, b) => a.priority - b.priority || a.rank - b.rank || str(a.item["Id"]).localeCompare(str(b.item["Id"])))
        .map((x) => x.item);
    rankedMemo.set(key, { at: Date.now(), items: ranked });
    if (rankedMemo.size > RANKED_MAX) {
        const oldest = rankedMemo.keys().next().value;
        if (oldest !== undefined) rankedMemo.delete(oldest);
    }
    return ranked;
}

async function randomPage<T>(
    type: string,
    q: string,
    seed: string,
    offset: number,
    limit: number,
    map: (item: JfItem) => T,
    favoriteOnly = false
): Promise<JfPage<T>> {
    const all = await allItems(type, q, favoriteOnly);
    const ranked = rankedRandom(`${type}:${favoriteOnly ? "fav" : "all"}`, q, seed || "0", all);
    return {
        items: ranked.slice(offset, offset + limit).map(map),
        total: ranked.length,
        offset,
        limit
    };
}

export async function jellyfinAlbums(input: AlbumQuery = {}): Promise<JfPage<JfAlbum>> {
    const offset = clamp(input.offset, 0, 100_000, 0);
    const limit = clamp(input.limit, 1, 100, 48);
    const q = (input.q || "").trim();
    const sort = input.sort || "name";
    const favoriteOnly = input.favoriteOnly === true;
    if (sort === "random") {
        return randomPage("MusicAlbum", q, String(input.seed ?? ""), offset, limit, mapAlbum, favoriteOnly);
    }
    const sortBy = sort === "recent" ? "DateCreated,SortName" : sort === "year" ? "ProductionYear,SortName" : sort === "artist" ? "AlbumArtist,SortName" : "SortName";
    const sortOrder = sort === "recent" ? "Descending" : "Ascending";
    const key = `albums:${offset}:${limit}:${sort}:${q}:${favoriteOnly ? "fav" : "all"}`;
    return memoize(key, LIST_TTL, async () => {
        const path = await userPath("/Items");
        const params = pageParams(offset, limit, {
            IncludeItemTypes: "MusicAlbum",
            SortBy: sortBy,
            SortOrder: sortOrder,
            ...(favoriteOnly ? { Filters: "IsFavorite" } : {}),
            ...(q ? { SearchTerm: q } : {})
        });
        const data = await getJson<{ Items?: unknown[]; TotalRecordCount?: number }>(`${path}?${params}`);
        return {
            items: (data.Items || []).map((it) => mapAlbum(asRecord(it))),
            total: num(data.TotalRecordCount) ?? 0,
            offset,
            limit
        };
    }, input.force);
}

export async function jellyfinPlaylists(input: ListQuery = {}): Promise<JfPage<JfPlaylist>> {
    const offset = clamp(input.offset, 0, 100_000, 0);
    const limit = clamp(input.limit, 1, 100, 36);
    const q = (input.q || "").trim();
    const sort = input.sort || "name";
    const favoriteOnly = input.favoriteOnly === true;
    if (sort === "random") {
        return randomPage("Playlist", q, String(input.seed ?? ""), offset, limit, mapPlaylist, favoriteOnly);
    }
    const sortBy = sort === "recent" ? "DateCreated,SortName" : "SortName";
    const sortOrder = sort === "recent" ? "Descending" : "Ascending";
    const key = `playlists:${offset}:${limit}:${sort}:${q}:${favoriteOnly ? "fav" : "all"}`;
    return memoize(key, LIST_TTL, async () => {
        const path = await userPath("/Items");
        const params = pageParams(offset, limit, {
            IncludeItemTypes: "Playlist",
            SortBy: sortBy,
            SortOrder: sortOrder,
            ...(favoriteOnly ? { Filters: "IsFavorite" } : {}),
            ...(q ? { SearchTerm: q } : {})
        });
        const data = await getJson<{ Items?: unknown[]; TotalRecordCount?: number }>(`${path}?${params}`);
        return {
            items: (data.Items || []).map((it) => mapPlaylist(asRecord(it))),
            total: num(data.TotalRecordCount) ?? 0,
            offset,
            limit
        };
    }, input.force);
}

export async function jellyfinArtists(input: ListQuery = {}): Promise<JfPage<JfArtist>> {
    const offset = clamp(input.offset, 0, 100_000, 0);
    const limit = clamp(input.limit, 1, 100, 60);
    const q = (input.q || "").trim();
    const key = `artists:${offset}:${limit}:${q}`;
    return memoize(key, LIST_TTL, async () => {
        const path = await userPath("/Items");
        const params = pageParams(offset, limit, {
            IncludeItemTypes: "MusicArtist",
            SortBy: "SortName",
            SortOrder: "Ascending",
            ...(q ? { SearchTerm: q } : {})
        });
        const data = await getJson<{ Items?: unknown[]; TotalRecordCount?: number }>(`${path}?${params}`);
        return {
            items: (data.Items || []).map((it) => mapArtist(asRecord(it))),
            total: num(data.TotalRecordCount) ?? 0,
            offset,
            limit
        };
    }, input.force);
}

export async function jellyfinTracks(input: ListQuery = {}): Promise<JfPage<JfTrack>> {
    const offset = clamp(input.offset, 0, 100_000, 0);
    const limit = clamp(input.limit, 1, 100, 60);
    const q = (input.q || "").trim();
    const sort = input.sort || "name";
    const favoriteOnly = input.favoriteOnly === true;
    if (sort === "random") {
        return randomPage("Audio", q, String(input.seed ?? ""), offset, limit, mapTrack, favoriteOnly);
    }
    const key = `tracks:${offset}:${limit}:${sort}:${q}:${favoriteOnly ? "fav" : "all"}`;
    return memoize(key, LIST_TTL, async () => {
        const path = await userPath("/Items");
        const params = pageParams(offset, limit, {
            IncludeItemTypes: "Audio",
            SortBy: "SortName",
            SortOrder: "Ascending",
            ...(favoriteOnly ? { Filters: "IsFavorite" } : {}),
            ...(q ? { SearchTerm: q } : {})
        });
        const data = await getJson<{ Items?: unknown[]; TotalRecordCount?: number }>(`${path}?${params}`);
        return {
            items: (data.Items || []).map((it) => mapTrack(asRecord(it))),
            total: num(data.TotalRecordCount) ?? 0,
            offset,
            limit
        };
    }, input.force);
}

/** 同步收藏状态到 Jellyfin，并更新本地缓存里的 IsFavorite，避免下一次列表立即变旧。 */
export async function jellyfinSetFavorite(itemId: string, favorite: boolean): Promise<{ id: string; favorite: boolean }> {
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(itemId)) throw new Error("无效的条目 id");
    const path = await userPath(`/FavoriteItems/${encodeURIComponent(itemId)}`);
    await rawFetch(path, { method: favorite ? "POST" : "DELETE" });
    for (const [key, entry] of memo) {
        if (key.startsWith("all:")) {
            const items = entry.value;
            if (Array.isArray(items)) {
                for (const raw of items) {
                    const item = asRecord(raw);
                    if (str(item["Id"]) === itemId) {
                        item["UserData"] = { ...asRecord(item["UserData"]), IsFavorite: favorite };
                    }
                }
            }
        } else if (!key.startsWith("status")) {
            memo.delete(key);
        }
    }
    return { id: itemId, favorite };
}

export async function jellyfinAlbum(id: string): Promise<JfAlbumDetail> {
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(id)) throw new Error("无效的专辑 id");
    return memoize(`album:${id}`, DETAIL_TTL, async () => {
        const path = await userPath(`/Items/${encodeURIComponent(id)}`);
        const albumItem = asRecord(await getJson(path));
        const album = mapAlbum(albumItem);
        const listPath = await userPath("/Items");
        const params = pageParams(0, 500, {
            ParentId: id,
            IncludeItemTypes: "Audio",
            SortBy: "ParentIndexNumber,IndexNumber",
            SortOrder: "Ascending"
        });
        const data = await getJson<{ Items?: unknown[] }>(`${listPath}?${params}`);
        const tracks = (data.Items || []).map((it) => {
            const track = mapTrack(asRecord(it));
            if (!track.imageTag) track.imageTag = album.imageTag;
            if (!track.album) track.album = album.name;
            if (!track.albumId) track.albumId = album.id;
            return track;
        });
        return { album, tracks };
    });
}

function trackIdList(value: unknown, allowEmpty: boolean): string[] {
    if (!Array.isArray(value)) throw new Error("无效的曲目列表");
    const ids: string[] = [];
    const seen = new Set<string>();
    for (const raw of value) {
        if (typeof raw !== "string" || !/^[a-zA-Z0-9_-]{1,64}$/.test(raw)) throw new Error("无效的曲目 id");
        if (!seen.has(raw)) {
            seen.add(raw);
            ids.push(raw);
        }
    }
    if (!allowEmpty && ids.length === 0) throw new Error("没有要加入的曲目");
    if (ids.length > 500) throw new Error("一次最多操作 500 首曲目");
    return ids;
}

function clearPlaylistMemo(id?: string): void {
    for (const key of [...memo.keys()]) {
        if (key.startsWith("playlists:") || key.startsWith("all:Playlist:") || (id ? key === `playlist:${id}` : key.startsWith("playlist:"))) {
            memo.delete(key);
        }
    }
    rankedMemo.clear();
}

export async function jellyfinCreatePlaylist(name: string, trackIds: unknown = []): Promise<JfPlaylist> {
    const cleanName = name.trim();
    if (!cleanName || cleanName.length > 120) throw new Error("无效的播放列表名称");
    const ids = trackIdList(trackIds, true);
    const uid = await resolveUserId();
    const res = await rawFetch(`/Playlists?userId=${encodeURIComponent(uid)}`, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({ Name: cleanName, Ids: ids, MediaType: "Audio" })
    });
    const data = asRecord(await res.json().catch(() => ({})));
    const id = str(data["Id"]);
    if (!id) throw new Error("Jellyfin 未返回新播放列表 id");
    clearPlaylistMemo(id);
    const item = asRecord(await getJson(await userPath(`/Items/${encodeURIComponent(id)}`)));
    return mapPlaylist(item);
}

export async function jellyfinAddToPlaylist(playlistId: string, trackIds: unknown): Promise<{ id: string; added: number }> {
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(playlistId)) throw new Error("无效的播放列表 id");
    const ids = trackIdList(trackIds, false);
    const uid = await resolveUserId();
    const qs = new URLSearchParams({ ids: ids.join(","), userId: uid });
    await rawFetch(`/Playlists/${encodeURIComponent(playlistId)}/Items?${qs}`, { method: "POST" });
    clearPlaylistMemo(playlistId);
    return { id: playlistId, added: ids.length };
}

export async function jellyfinPlaylist(id: string): Promise<JfPlaylistDetail> {
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(id)) throw new Error("无效的播放列表 id");
    return memoize(`playlist:${id}`, DETAIL_TTL, async () => {
        const playlistItem = asRecord(await getJson(await userPath(`/Items/${encodeURIComponent(id)}`)));
        const playlist = mapPlaylist(playlistItem);
        const uid = await resolveUserId();
        const qs = new URLSearchParams({
            UserId: uid,
            StartIndex: "0",
            Limit: "500",
            Fields: ITEM_FIELDS
        });
        const data = await getJson<{ Items?: unknown[] }>(`/Playlists/${encodeURIComponent(id)}/Items?${qs}`);
        const tracks = (data.Items || [])
            .map(asRecord)
            .filter((item) => !item["Type"] || str(item["Type"]) === "Audio")
            .map((item) => {
                const track = mapTrack(item);
                if (!track.imageTag) track.imageTag = playlist.imageTag;
                return track;
            });
        return { playlist: { ...playlist, trackCount: playlist.trackCount ?? tracks.length }, tracks };
    });
}

export async function jellyfinArtist(id: string): Promise<JfArtistDetail> {
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(id)) throw new Error("无效的艺人 id");
    return memoize(`artist:${id}`, DETAIL_TTL, async () => {
        const artistItem = asRecord(await getJson(await userPath(`/Items/${encodeURIComponent(id)}`)));
        const artist = mapArtist(artistItem);
        const listPath = await userPath("/Items");
        const albumParams = pageParams(0, 50, {
            IncludeItemTypes: "MusicAlbum",
            AlbumArtistIds: id,
            SortBy: "ProductionYear,SortName",
            SortOrder: "Descending"
        });
        const trackParams = pageParams(0, 12, {
            IncludeItemTypes: "Audio",
            ArtistIds: id,
            SortBy: "PlayCount,SortName",
            SortOrder: "Descending"
        });
        const [albumsData, tracksData] = await Promise.all([
            getJson<{ Items?: unknown[] }>(`${listPath}?${albumParams}`),
            getJson<{ Items?: unknown[] }>(`${listPath}?${trackParams}`)
        ]);
        return {
            artist,
            albums: (albumsData.Items || []).map((it) => mapAlbum(asRecord(it))),
            topTracks: (tracksData.Items || []).map((it) => mapTrack(asRecord(it)))
        };
    });
}

export async function jellyfinSearch(q: string): Promise<JfSearch> {
    const term = q.trim();
    if (!term) return { albums: [], artists: [], tracks: [] };
    return memoize(`search:${term}`, 30_000, async () => {
        const path = await userPath("/Items");
        const params = pageParams(0, 36, {
            IncludeItemTypes: "MusicAlbum,MusicArtist,Audio",
            SearchTerm: term,
            SortBy: "SortName",
            SortOrder: "Ascending"
        });
        const data = await getJson<{ Items?: unknown[] }>(`${path}?${params}`);
        const albums: JfAlbum[] = [];
        const artists: JfArtist[] = [];
        const tracks: JfTrack[] = [];
        for (const raw of data.Items || []) {
            const item = asRecord(raw);
            const type = str(item["Type"]);
            if (type === "MusicAlbum" && albums.length < 12) albums.push(mapAlbum(item));
            else if (type === "MusicArtist" && artists.length < 12) artists.push(mapArtist(item));
            else if (type === "Audio" && tracks.length < 18) tracks.push(mapTrack(item));
        }
        return { albums, artists, tracks };
    });
}

async function jellyfinNativeLyrics(id: string): Promise<JfLyrics> {
    try {
        const data = await getJson<{ Lyrics?: unknown[] }>(`/Audio/${encodeURIComponent(id)}/Lyrics`, 8000);
        const lines = (Array.isArray(data.Lyrics) ? data.Lyrics : []).map((raw) => {
            const item = asRecord(raw);
            const startTicks = num(item["Start"]);
            return {
                text: str(item["Text"]),
                start: startTicks === null ? null : startTicks / 10_000_000
            };
        }).filter((line) => line.text.length > 0);
        return { synced: lines.some((line) => line.start !== null), lines };
    } catch {
        return { synced: false, lines: [] };
    }
}

export async function jellyfinLyrics(id: string, allowThirdParty = true, source = "auto"): Promise<JfLyrics> {
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(id)) throw new Error("无效的曲目 id");
    const wanted = (source || "auto").trim() || "auto";
    const useThirdParty = allowThirdParty && config.lyricsThirdParty;
    return memoize(`lyrics:${id}:${useThirdParty ? "tp" : "native"}:${wanted}`, LYRICS_TTL, async () => {
        const native = await jellyfinNativeLyrics(id);
        const nativeResult: JfLyrics = { ...native, source: "jellyfin", sourceLabel: "Jellyfin" };
        if (!useThirdParty) return nativeResult;
        if (wanted === "jellyfin") return nativeResult;

        let meta: ItemInfo | null = null;
        try {
            meta = await itemInfo(id);
        } catch {
            return nativeResult;
        }
        const trackMeta = {
            id,
            name: meta.name,
            artist: meta.artist,
            album: meta.album,
            durationMs: meta.durationMs
        };

        /* 手动指定来源：只取这个来源，不命中时返回空结果让界面提示换源。 */
        if (wanted !== "auto") {
            const provider = getLyricProvider(wanted);
            if (!provider || !provider.enabled) return nativeResult;
            const res = await fetchProviderLyrics(wanted, trackMeta).catch(() => null);
            if (res?.lines.length) return res;
            return {
                synced: false,
                wordSynced: false,
                source: wanted,
                sourceLabel: provider.label,
                lines: []
            };
        }

        /* 自动模式：逐字优先，其次回退到 Jellyfin 原生，再轮到其它逐行 / 纯文本来源。 */
        const enabled = enabledThirdPartyProviders();
        const primaryIds = enabled.filter((pid) => pid !== "lrclib");
        const primary = await Promise.all(
            primaryIds.map(async (pid) => ({ id: pid, res: await fetchProviderLyrics(pid, trackMeta).catch(() => null) }))
        );
        const candidates: { id: string; res: LyricsResult }[] = [];
        if (native.lines.length > 0) candidates.push({ id: "jellyfin", res: nativeResult });
        for (const item of primary) {
            if (item.res?.lines?.length) candidates.push({ id: item.id, res: item.res });
        }

        const hasTimed = candidates.some((c) => c.res.synced || c.res.wordSynced);
        if (!hasTimed && enabled.includes("lrclib")) {
            const lrc = await fetchProviderLyrics("lrclib", trackMeta).catch(() => null);
            if (lrc?.lines.length) candidates.push({ id: "lrclib", res: lrc });
        }
        if (candidates.length === 0) return nativeResult;

        const rank = (c: { id: string; res: LyricsResult }) => {
            if (c.res.wordSynced) return 300 + providerPriority(c.id);
            if (c.id === "jellyfin") return 250;
            if (c.res.synced) return 200 + providerPriority(c.id);
            return 100 + providerPriority(c.id);
        };
        candidates.sort((a, b) => rank(b) - rank(a));
        return candidates[0].res;
    });
}

export async function jellyfinImage(id: string, width = 400, tag?: string): Promise<Response> {
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(id)) throw new Error("无效的封面 id");
    const w = clamp(width, 32, 1200, 400);
    const qs = new URLSearchParams({ maxWidth: String(w), quality: "90" });
    if (tag) qs.set("tag", tag);
    return rawFetch(`/Items/${encodeURIComponent(id)}/Images/Primary?${qs.toString()}`, { method: "GET" }, 15000);
}

type ItemInfo = {
    id: string;
    name: string;
    artist: string;
    album: string;
    durationMs: number | null;
    codec: string | null;
    container: string | null;
    albumId: string | null;
};

async function itemInfo(id: string): Promise<ItemInfo> {
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(id)) throw new Error("无效的曲目 id");
    return memoize(`item:${id}`, ITEM_TTL, async () => {
        const data = asRecord(await getJson(await userPath(`/Items/${encodeURIComponent(id)}?Fields=MediaSources,MediaStreams,Container`)));
        const track = mapTrack(data);
        return {
            id,
            name: track.name,
            artist: track.artist,
            album: track.album,
            durationMs: track.durationMs,
            codec: track.codec,
            container: track.container,
            albumId: track.albumId
        };
    });
}

/** 浏览器能直接解码的编码；其余先转 FLAC 缓存，保证可拖动进度条。 */
function directPlayable(info: ItemInfo): boolean {
    const codec = (info.codec || "").toLowerCase();
    return ["flac", "mp3", "aac", "pcm_s16le", "pcm_s24le", "vorbis", "opus"].includes(codec);
}

function cacheDir(): string {
    return path.join(config.dataDir, "jellyfin-cache");
}

const transcodes = new Map<string, Promise<string>>();

async function ensureFlac(id: string): Promise<string> {
    const dir = cacheDir();
    const out = path.join(dir, `${id}.flac`);
    try {
        if (fs.statSync(out).size > 0) return out;
    } catch {
        /* not cached yet */
    }
    const running = transcodes.get(id);
    if (running) return running;
    const task = (async () => {
        fs.mkdirSync(dir, { recursive: true });
        const uid = await resolveUserId();
        const tmp = `${out}.${process.pid}.${Date.now()}.part`;
        const params = new URLSearchParams({
            UserId: uid,
            MaxStreamingBitrate: "140000000",
            Container: "flac",
            TranscodingContainer: "flac",
            TranscodingProtocol: "http",
            AudioCodec: "flac"
        });
        try {
            const upstream = await rawFetch(`/Audio/${encodeURIComponent(id)}/universal?${params.toString()}`, { method: "GET" }, 120_000);
            if (!upstream.body) throw new Error("Jellyfin 没有返回音频流");
            await pipeline(Readable.fromWeb(upstream.body as NodeReadableStream<Uint8Array>), fs.createWriteStream(tmp));
            fs.renameSync(tmp, out);
            return out;
        } catch (err) {
            try { fs.rmSync(tmp, { force: true }); } catch { /* ignore */ }
            throw err;
        }
    })().finally(() => {
        if (transcodes.get(id) === task) transcodes.delete(id);
    });
    transcodes.set(id, task);
    return task;
}

/** 同源音频代理：支持 Range；不支持的编码先转 FLAC 并缓存。 */
export async function jellyfinStream(req: Request, res: ExpressResponse): Promise<void> {
    const id = String(req.params["id"] || "");
    let info: ItemInfo;
    try {
        info = await itemInfo(id);
    } catch (err) {
        res.status(404).json({ error: err instanceof Error ? err.message : "曲目不存在" });
        return;
    }

    if (!directPlayable(info)) {
        try {
            const file = await ensureFlac(id);
            res.setHeader("Cache-Control", "private, max-age=3600");
            res.type("audio/flac");
            res.sendFile(file, { dotfiles: "allow" }, (err) => {
                if (err && !res.headersSent) res.status(500).json({ error: String(err) });
            });
        } catch (err) {
            if (!res.headersSent) res.status(502).json({ error: err instanceof Error ? err.message : String(err) });
        }
        return;
    }

    const controller = new AbortController();
    res.on("close", () => controller.abort());
    const headers: Record<string, string> = {};
    const range = req.headers.range;
    if (range) headers.range = range;
    try {
        const upstream = await rawFetch(`/Items/${encodeURIComponent(id)}/Download`, {
            method: "GET",
            headers,
            signal: controller.signal
        }, 120_000);
        res.status(upstream.status);
        for (const name of ["content-type", "content-length", "content-range", "accept-ranges"]) {
            const value = upstream.headers.get(name);
            if (value) res.setHeader(name, value);
        }
        res.setHeader("Cache-Control", "private, max-age=3600");
        if (!upstream.body) {
            res.end();
            return;
        }
        await pipeline(Readable.fromWeb(upstream.body as NodeReadableStream<Uint8Array>), res);
    } catch (err) {
        if (controller.signal.aborted) return;
        if (!res.headersSent) res.status(502).json({ error: err instanceof Error ? err.message : String(err) });
        else res.destroy();
    }
}

