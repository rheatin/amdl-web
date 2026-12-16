import fs from "node:fs";
import path from "node:path";
import { config } from "./config.js";
import type { Track } from "./store.js";

export type ListeningEvent = {
    key: string;
    song?: string;
    artist?: string;
    album?: string;
    artwork?: string;
    path?: string;
    source?: string;
    trackId?: string;
    jellyfinId?: string;
    at: number;
};

export type ListeningTrack = {
    key: string;
    path: string;
    song: string;
    artist: string;
    album: string;
    artwork?: string;
    source: "library";
};

export type ListeningMix = {
    id: string;
    title: string;
    subtitle: string;
    tracks: ListeningTrack[];
};

export type ListeningPayload = {
    stats: {
        totalPlays: number;
        uniqueTracks: number;
        topArtists: { name: string; count: number }[];
    };
    recent: ListeningEvent[];
    mixes: ListeningMix[];
};

const MAX_EVENTS = 400;
const DAY_MS = 24 * 3600_000;

function listeningFile(): string {
    return path.join(config.dataDir, "listening.json");
}

function loadEvents(): ListeningEvent[] {
    try {
        const raw = fs.readFileSync(listeningFile(), "utf8");
        const data = JSON.parse(raw) as { events?: unknown };
        if (!Array.isArray(data.events)) return [];
        return data.events.filter(
            (e): e is ListeningEvent =>
                typeof e === "object" &&
                e !== null &&
                typeof (e as ListeningEvent).key === "string" &&
                typeof (e as ListeningEvent).at === "number"
        );
    } catch {
        return [];
    }
}

function saveEvents(events: ListeningEvent[]): void {
    const file = listeningFile();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ events }, null, 2), "utf8");
    fs.renameSync(tmp, file);
}

function text(value: unknown, max = 300): string {
    return typeof value === "string" ? value.slice(0, max) : "";
}

export function recordListening(input: unknown): void {
    if (typeof input !== "object" || input === null) return;
    const o = input as Record<string, unknown>;
    const key = text(o.key, 400);
    if (!key) return;
    const event: ListeningEvent = {
        key,
        song: text(o.song),
        artist: text(o.artist),
        album: text(o.album),
        artwork: text(o.artwork, 1200),
        path: text(o.path, 1000),
        source: text(o.source, 40),
        trackId: text(o.trackId, 120),
        jellyfinId: text(o.jellyfinId, 120),
        at: Date.now()
    };
    const events = [event, ...loadEvents()].slice(0, MAX_EVENTS);
    try {
        saveEvents(events);
    } catch {
        /* 播放记录只是锦上添花，写盘失败不能影响播放 */
    }
}

function hash(value: string): number {
    let h = 2166136261;
    for (let i = 0; i < value.length; i += 1) {
        h ^= value.charCodeAt(i);
        h = Math.imul(h, 16777619);
    }
    return h >>> 0;
}

function diversify(tracks: Array<Track & { jobId: number; at: number }>, limit: number, maxPerArtist = 2): typeof tracks {
    const out: typeof tracks = [];
    const counts = new Map<string, number>();
    for (const track of tracks) {
        const artist = (track.artist || "").toLocaleLowerCase();
        const count = counts.get(artist) ?? 0;
        if (artist && count >= maxPerArtist) continue;
        out.push(track);
        if (artist) counts.set(artist, count + 1);
        if (out.length >= limit) break;
    }
    return out;
}

function toListeningTrack(track: Track & { jobId: number; at: number }): ListeningTrack {
    return {
        key: `lib:${track.path}`,
        path: track.path,
        song: track.song || "未知曲目",
        artist: track.artist || "未知艺人",
        album: track.album || "未知专辑",
        artwork: track.artwork || undefined,
        source: "library"
    };
}

/**
 * 本地「听歌 DNA」：播放历史 + 音乐库。
 * 不依赖外部推荐接口；没有历史时仍然给出稳定的今日混音与最近入库。
 */
export function buildListening(tracks: Array<Track & { jobId: number; at: number }>, now = Date.now()): ListeningPayload {
    const events = loadEvents();
    const recent = events.slice(0, 12);
    const artistCounts = new Map<string, number>();
    const trackCounts = new Map<string, number>();
    for (const event of events) {
        if (event.artist) artistCounts.set(event.artist, (artistCounts.get(event.artist) ?? 0) + 1);
        trackCounts.set(event.key, (trackCounts.get(event.key) ?? 0) + 1);
    }
    const topArtists = [...artistCounts.entries()]
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .slice(0, 6)
        .map(([name, count]) => ({ name, count }));

    const library = tracks.filter((track) => track.path && track.song);
    const byPath = new Map(library.map((track) => [track.path, track]));
    const day = Math.floor(now / DAY_MS);
    const daySeed = (track: Track & { jobId: number; at: number }) => hash(`${track.path}:${day}`) / 0xffffffff;

    const mixes: ListeningMix[] = [];

    if (library.length > 0) {
        const today = [...library].sort((a, b) => {
            const scoreA = (artistCounts.get(a.artist || "") ?? 0) * 4 + (trackCounts.get(`lib:${a.path}`) ?? 0) * 3 + daySeed(a) * 2;
            const scoreB = (artistCounts.get(b.artist || "") ?? 0) * 4 + (trackCounts.get(`lib:${b.path}`) ?? 0) * 3 + daySeed(b) * 2;
            return scoreB - scoreA;
        });
        const todayTracks = diversify(today, 10, 2);
        if (todayTracks.length > 0) {
            mixes.push({
                id: "today",
                title: "今日混音",
                subtitle: "根据你的播放偏好与音乐库生成",
                tracks: todayTracks.map(toListeningTrack)
            });
        }

        const familiar = topArtists.length > 0
            ? library
                  .filter((track) => artistCounts.has(track.artist || ""))
                  .sort((a, b) => (artistCounts.get(b.artist || "") ?? 0) - (artistCounts.get(a.artist || "") ?? 0))
            : [...library].sort((a, b) => b.at - a.at);
        const familiarTracks = diversify(familiar, 10, 2);
        if (familiarTracks.length > 0) {
            mixes.push({
                id: topArtists.length > 0 ? "familiar" : "recent-add",
                title: topArtists.length > 0 ? "熟悉的声音" : "最近入库",
                subtitle: topArtists.length > 0 ? "你常听的艺人与曲目" : "音乐库里最近加入的专辑",
                tracks: familiarTracks.map(toListeningTrack)
            });
        }

        const continueTracks: typeof library = [];
        const seen = new Set<string>();
        for (const event of events) {
            if (!event.path || seen.has(event.path)) continue;
            const track = byPath.get(event.path);
            if (!track) continue;
            seen.add(event.path);
            continueTracks.push(track);
            if (continueTracks.length >= 8) break;
        }
        if (continueTracks.length > 0) {
            mixes.push({
                id: "continue",
                title: "继续聆听",
                subtitle: "从最近播放过的曲目接着听",
                tracks: continueTracks.map(toListeningTrack)
            });
        }
    }

    return {
        stats: {
            totalPlays: events.length,
            uniqueTracks: new Set(events.map((event) => event.key)).size,
            topArtists
        },
        recent,
        mixes
    };
}
