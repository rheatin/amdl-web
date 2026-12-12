/**
 * 首页的「最新发行 / 为你精选」排序。
 *
 * 数据来源仍然是 Apple 目录（个性化货架 + 公开榜单），但不再把 Apple 的
 * 推荐顺序直接当结果：
 *   · 最新：按 releaseDate 倒序，专辑/单曲分开；
 *   · 为你精选：用本地音乐库的艺人亲和度 + 发行新鲜度重排，并做简单的
 *     艺人多样性约束；已入库的专辑/歌曲不再推荐。
 *
 * 这个模块刻意是纯函数，方便单测，也不把「怎么算推荐」散落在路由和 React 里。
 */
import type { ChartSection, SearchItem, Shelf } from "./ampmusic.js";
import type { Track } from "./store.js";

export type Recommendations = {
    latestAlbums: SearchItem[];
    latestSongs: SearchItem[];
    forYou: SearchItem[];
};

const DAY = 24 * 3600_000;

function norm(value: string | undefined): string {
    return (value ?? "").trim().toLocaleLowerCase();
}

function albumKey(artist: string | undefined, album: string | undefined): string {
    return `${norm(artist)}|${norm(album)}`;
}

function songKey(artist: string | undefined, song: string | undefined): string {
    return `${norm(artist)}|${norm(song)}`;
}

function releaseTime(item: SearchItem): number {
    if (!item.releaseDate) return 0;
    const t = Date.parse(item.releaseDate);
    return Number.isFinite(t) ? t : 0;
}

function isWanted(item: SearchItem): boolean {
    return item.type === "album" || item.type === "song";
}

/**
 * 把货架和榜单合并成一个候选池。
 *
 * 同一个条目可能同时出现在 Apple 推荐和榜单里；按 `type:id` 去重，
 * 先出现的保留。榜单的条目通常带 releaseDate，推荐货架也带。
 */
function candidatePool(shelves: Shelf[], sections: ChartSection[]): SearchItem[] {
    const seen = new Set<string>();
    const out: SearchItem[] = [];
    for (const item of [
        ...shelves.flatMap((shelf) => shelf.items),
        ...sections.flatMap((section) => section.items)
    ]) {
        if (!item.id || !isWanted(item)) continue;
        const key = `${item.type}:${item.id}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(item);
    }
    return out;
}

function libraryIndex(tracks: Track[]): {
    artists: Map<string, number>;
    albums: Set<string>;
    songs: Set<string>;
} {
    const artists = new Map<string, number>();
    const albums = new Set<string>();
    const songs = new Set<string>();
    for (const track of tracks) {
        const artist = norm(track.artist);
        if (artist) artists.set(artist, (artists.get(artist) ?? 0) + 1);
        if (track.album) albums.add(albumKey(track.artist, track.album));
        if (track.song) songs.add(songKey(track.artist, track.song));
    }
    return { artists, albums, songs };
}

function alreadyOwned(item: SearchItem, lib: ReturnType<typeof libraryIndex>): boolean {
    if (item.type === "album") return lib.albums.has(albumKey(item.artistName, item.name));
    if (item.type === "song") return lib.songs.has(songKey(item.artistName, item.name));
    return false;
}

/**
 * 新鲜度：一年内线性衰减；没有日期时给一个较低的中性值，避免旧条目
 * 仅凭「没有日期」排到最前。
 */
function freshness(item: SearchItem, now: number): number {
    const t = releaseTime(item);
    if (!t) return 0.2;
    const days = Math.max(0, (now - t) / DAY);
    return Math.max(0, 1 - days / 365);
}

function score(item: SearchItem, lib: ReturnType<typeof libraryIndex>, now: number): number {
    const artist = lib.artists.get(norm(item.artistName)) ?? 0;
    const affinity = Math.min(1, artist / 3);
    return 0.50 * freshness(item, now) + 0.35 * affinity + 0.15 * 0.5;
}

/** 最新单曲：同一张专辑只留第一首，并限制同艺人数量，避免一张新专辑霸屏。 */
function latestSongsFor(items: SearchItem[], limit: number): SearchItem[] {
    const albums = new Set<string>();
    const artists = new Map<string, number>();
    const out: SearchItem[] = [];
    for (const item of items) {
        const artist = norm(item.artistName) || "__unknown__";
        const album = norm(item.albumName) || norm(item.artwork) || norm(item.name);
        const key = `${artist}|${album}`;
        if (albums.has(key)) continue;
        const n = artists.get(artist) ?? 0;
        if (n >= 2) continue;
        albums.add(key);
        artists.set(artist, n + 1);
        out.push(item);
        if (out.length >= limit) break;
    }
    return out;
}

/** 每个艺人最多保留 `maxPerArtist` 条，同一张专辑最多一条，避免刷屏。 */
function diversify(items: SearchItem[], limit: number, maxPerArtist = 2): SearchItem[] {
    const counts = new Map<string, number>();
    const albums = new Set<string>();
    const out: SearchItem[] = [];
    for (const item of items) {
        const artist = norm(item.artistName) || "__unknown__";
        const album = norm(item.albumName) ? albumKey(item.artistName, item.albumName) : "";
        if (album && albums.has(album)) continue;
        const n = counts.get(artist) ?? 0;
        if (n >= maxPerArtist) continue;
        counts.set(artist, n + 1);
        if (album) albums.add(album);
        out.push(item);
        if (out.length >= limit) break;
    }
    return out;
}

export function buildRecommendations(
    shelves: Shelf[],
    sections: ChartSection[],
    tracks: Track[],
    now = Date.now()
): Recommendations {
    const pool = candidatePool(shelves, sections);
    const lib = libraryIndex(tracks);

    const byDate = [...pool].sort((a, b) => releaseTime(b) - releaseTime(a));
    const latestAlbums = byDate
        .filter((item) => item.type === "album" && !alreadyOwned(item, lib))
        .slice(0, 12);
    const latestSongs = latestSongsFor(byDate.filter((item) => item.type === "song" && !alreadyOwned(item, lib)), 12);

    /* 最新区已经展示过的条目不重复塞进「为你精选」，否则两个区块看起来像复制粘贴。 */
    const latestKeys = new Set([...latestAlbums, ...latestSongs].map((item) => `${item.type}:${item.id}`));
    const ranked = pool
        .filter((item) => !alreadyOwned(item, lib) && !latestKeys.has(`${item.type}:${item.id}`))
        .map((item) => ({ item, score: score(item, lib, now) }))
        .sort((a, b) => b.score - a.score)
        .map((entry) => entry.item);

    return {
        latestAlbums,
        latestSongs,
        forYou: diversify(ranked, 12, 2)
    };
}
