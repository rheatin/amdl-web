import type {
  Ceilings,
  Field,
  Format,
  JfAlbum,
  JfAlbumDetail,
  JfArtist,
  JfArtistDetail,
  JfLyrics,
  JfPage,
  JfPlaylist,
  JfPlaylistDetail,
  JfSearch,
  JfStatus,
  JfTrack,
  Job,
  JobRow,
  LyricSourcesPayload,
  QueueState,
  SearchItem
} from "./types";

export type ShelfItem = {
  id: string;
  type: string;
  name: string;
  artistName?: string;
  artwork?: string;
  url?: string;
  previewUrl?: string;
  releaseDate?: string;
};

export type Shelf = { title: string; items: ShelfItem[]; nextUpdate?: string };
export type ChartSection = { type: string; chartName: string; items: ShelfItem[] };

const ART_SIZE = 400;

export function artUrl(tpl: string | undefined, size = ART_SIZE): string {
  if (!tpl) return "";
  if (!tpl.includes("{w}")) return tpl;
  return tpl
    .replace("{w}", String(size))
    .replace("{h}", String(size))
    .replace("{f}", "bb.jpg")
    .replace(/(\d+x\d+)(?=\?|$)/, "$1bb.jpg");
}

export function coverUrl(path: string | undefined, size = 400): string {
  if (!path) return "";
  if (path.startsWith("/")) return `/api/cover?path=${encodeURIComponent(path)}&w=${size}`;
  return artUrl(path, size);
}

export function playUrl(path: string): string {
  return `/api/play?path=${encodeURIComponent(path)}`;
}

export function jfCover(id: string | null | undefined, tag?: string | null, size = 400): string {
  if (!id) return "";
  return `/api/jellyfin/image/${encodeURIComponent(id)}?w=${size}${tag ? `&tag=${encodeURIComponent(tag)}` : ""}`;
}

export function fmtDuration(ms: number | null | undefined): string {
  if (!ms || ms <= 0) return "";
  return `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}`;
}

export function fmtBytes(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) return "";
  return `${(bytes / 1048576).toFixed(0)} MB`;
}

export function fmtClock(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "0:00";
  return `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, "0")}`;
}

function authFail(res: Response, url: string): void {
  if (res.status !== 401 || url.startsWith("/api/login") || url.startsWith("/api/setup")) return;
  const base = (window as { __BOOT__?: { base?: string } }).__BOOT__?.base || "";
  window.location.assign(base + "/login");
}

export async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { credentials: "same-origin" });
  authFail(res, url);
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error((data as { error?: string }).error || `HTTP ${res.status}`);
  }
  return (await res.json()) as T;
}

export async function post<T = unknown>(url: string, body: unknown = {}): Promise<T> {
  const res = await fetch(url, {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body)
  });
  authFail(res, url);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string }).error || `HTTP ${res.status}`);
  return data as T;
}

export async function delJson<T = unknown>(url: string): Promise<T> {
  const res = await fetch(url, { method: "DELETE", credentials: "same-origin" });
  authFail(res, url);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string }).error || `HTTP ${res.status}`);
  return data as T;
}

export type JobList = { jobs: Job[]; queue: QueueState };

export type SearchStreamEvent =
  | { t?: "meta"; type?: "meta"; q: string; region: string; regionName: string }
  | { type: "total"; total: number }
  | { type: "item"; item: SearchItem }
  | { type: "done" }
  | { type: "error"; message: string };

export type DiscoverPayload = {
  shelves: Shelf[];
  nextUpdate?: string;
  reason?: string;
  note?: string;
  cachedAt?: number;
  stale?: boolean;
  hit?: boolean;
};
export type ChartsPayload = {
  sections: ChartSection[];
  note?: string;
  cachedAt?: number;
  stale?: boolean;
  hit?: boolean;
};
export type RecommendationsPayload = {
  latestAlbums: ShelfItem[];
  latestSongs: ShelfItem[];
  forYou: ShelfItem[];
  libraryCount?: number;
  hasUserToken?: boolean;
  cachedAt?: number;
  note?: string;
};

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

export type CodecsPayload = {
  codecs: string[];
  formats?: Format[];
  note?: string;
  summary?: string;
  ceilings?: Ceilings;
};

export type RuntimeState = "ok" | "twofa" | "unreachable" | "error" | "degraded" | "unknown";
export type RuntimeStatus = {
  state: RuntimeState;
  label: string;
  detail: string;
  checkedAt: number;
  cached: boolean;
  wrapper: {
    url: string;
    reachable: boolean;
    code: number | null;
    msg: string;
    regions: string[];
    latencyMs: number | null;
    tokenAgeSec: number | null;
    twofaPending: boolean;
  };
  queue: QueueState;
  jobs: number;
  authWarning: string | null;
  tokenStale: boolean;
};

const codecsMemo = new Map<string, { at: number; value: Promise<CodecsPayload> }>();
const CODECS_MEMO_TTL = 10 * 60_000;

function query(params: Record<string, string | undefined>): string {
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v) u.set(k, v);
  const s = u.toString();
  return s ? `?${s}` : "";
}

export const api = {
  discover: (refresh = false, region = "") =>
    getJson<DiscoverPayload>(`/api/discover${query({ refresh: refresh ? "1" : "", region })}`),
  charts: (refresh = false, region = "") =>
    getJson<ChartsPayload>(`/api/charts${query({ refresh: refresh ? "1" : "", region })}`),
  recommendations: (refresh = false, region = "") =>
    getJson<RecommendationsPayload>(`/api/recommendations${query({ refresh: refresh ? "1" : "", region })}`),
  listening: (refresh = false) => getJson<ListeningPayload>(`/api/listening${refresh ? "?refresh=1" : ""}`),
  recordPlay: (body: Record<string, unknown>) => post<{ ok: true }>("/api/listening/play", body),
  searchCatalog: (q: string) => getJson<{ results: SearchItem[] }>(`/api/search?q=${encodeURIComponent(q)}`),
  login: (username: string, password: string) => post("/api/login", { username, password }),
  setup: (username: string, password: string) => post("/api/setup", { username, password }),
  logout: () => post("/api/logout", {}),
  jobs: () => getJson<JobList>("/api/jobs"),
  status: (refresh = false) => getJson<RuntimeStatus>(`/api/status${refresh ? "?refresh=1" : ""}`),
  createJob: (body: Record<string, unknown>) => post<{ job: Job }>("/api/jobs", body),
  retryJob: (id: number) => post<{ job: Job }>(`/api/jobs/${id}/retry`, {}),
  cancelJob: (id: number) => post<{ ok: true; job: Job }>(`/api/jobs/${id}/cancel`, {}),
  deleteJob: (id: number) => delJson<{ ok: true }>(`/api/jobs/${id}`),
  clearFinished: () => post<{ ok: true; removed: number }>("/api/jobs/clear-finished", {}),
  saveConfig: (fields: Record<string, string>) =>
    post<{ ok: true; file: string; backup: string; written: string[]; changed: string[]; fields: Field[] }>("/api/config", {
      fields
    }),
  submit2fa: (code: string) => post<{ ok: true; file: string; hint: string }>("/api/apple/2fa", { code }),
  format: (id: string, hls?: string) =>
    getJson<{ formats: SearchItem["formats"] }>(`/api/format?id=${encodeURIComponent(id)}${hls ? `&hls=${encodeURIComponent(hls)}` : ""}`),
  codecs: (url: string, region?: string) => {
    const key = `${region || ""}|${url}`;
    const hit = codecsMemo.get(key);
    if (hit && Date.now() - hit.at < CODECS_MEMO_TTL) return hit.value;
    const value = getJson<CodecsPayload>(
      `/api/codecs?url=${encodeURIComponent(url)}${region ? `&region=${encodeURIComponent(region)}` : ""}`
    );
    codecsMemo.set(key, { at: Date.now(), value });
    /* 失败不缓存：wrapper 刚重启时的一次 502 不该把整张专辑钉住十分钟。 */
    value.catch(() => codecsMemo.delete(key));
    return value;
  },
  prepareRadio: (trackId: string, url: string) => post<{ path: string; cached: boolean }>("/api/radio/prepare", { trackId, url }),
  stationNext: (id: string, from?: string) =>
    getJson<{ tracks: SearchItem[]; hasUserToken: boolean; note?: string }>(
      `/api/station/next/${encodeURIComponent(id)}${from ? `?from=${encodeURIComponent(from)}` : ""}`
    ),
  ceilings: async (): Promise<Ceilings> => (await getJson<{ ceilings: Ceilings }>("/api/config")).ceilings,
  jellyfinStatus: (refresh = false) => getJson<JfStatus>(`/api/jellyfin/status${refresh ? "?refresh=1" : ""}`),
  jellyfinAlbums: (params: { offset?: number; limit?: number; sort?: string; q?: string; seed?: string; favorite?: boolean; refresh?: boolean } = {}) =>
    getJson<JfPage<JfAlbum>>(
      `/api/jellyfin/albums${query({
        offset: params.offset !== undefined ? String(params.offset) : "",
        limit: params.limit !== undefined ? String(params.limit) : "",
        sort: params.sort,
        q: params.q,
        seed: params.seed,
        favorite: params.favorite ? "1" : "",
        refresh: params.refresh ? "1" : ""
      })}`
    ),
  jellyfinPlaylists: (params: { offset?: number; limit?: number; sort?: string; q?: string; seed?: string; favorite?: boolean; refresh?: boolean } = {}) =>
    getJson<JfPage<JfPlaylist>>(
      `/api/jellyfin/playlists${query({
        offset: params.offset !== undefined ? String(params.offset) : "",
        limit: params.limit !== undefined ? String(params.limit) : "",
        sort: params.sort,
        q: params.q,
        seed: params.seed,
        favorite: params.favorite ? "1" : "",
        refresh: params.refresh ? "1" : ""
      })}`
    ),
  jellyfinArtists: (params: { offset?: number; limit?: number; q?: string; refresh?: boolean } = {}) =>
    getJson<JfPage<JfArtist>>(
      `/api/jellyfin/artists${query({
        offset: params.offset !== undefined ? String(params.offset) : "",
        limit: params.limit !== undefined ? String(params.limit) : "",
        q: params.q,
        refresh: params.refresh ? "1" : ""
      })}`
    ),
  jellyfinTracks: (params: { offset?: number; limit?: number; sort?: string; seed?: string; q?: string; favorite?: boolean; refresh?: boolean } = {}) =>
    getJson<JfPage<JfTrack>>(
      `/api/jellyfin/tracks${query({
        offset: params.offset !== undefined ? String(params.offset) : "",
        limit: params.limit !== undefined ? String(params.limit) : "",
        sort: params.sort,
        seed: params.seed,
        q: params.q,
        favorite: params.favorite ? "1" : "",
        refresh: params.refresh ? "1" : ""
      })}`
    ),
  jellyfinSetFavorite: (id: string, favorite: boolean) => post<{ id: string; favorite: boolean }>("/api/jellyfin/favorite", { id, favorite }),
  jellyfinPlaylistCreate: (name: string, trackIds: string[] = []) => post<JfPlaylist>("/api/jellyfin/playlists", { name, trackIds }),
  jellyfinPlaylistAdd: (playlistId: string, trackIds: string[]) =>
    post<{ id: string; added: number }>(`/api/jellyfin/playlist/${encodeURIComponent(playlistId)}/items`, { trackIds }),
  jellyfinAlbum: (id: string) => getJson<JfAlbumDetail>(`/api/jellyfin/album/${encodeURIComponent(id)}`),
  jellyfinPlaylist: (id: string) => getJson<JfPlaylistDetail>(`/api/jellyfin/playlist/${encodeURIComponent(id)}`),
  jellyfinArtist: (id: string) => getJson<JfArtistDetail>(`/api/jellyfin/artist/${encodeURIComponent(id)}`),
  jellyfinSearch: (q: string) => getJson<JfSearch>(`/api/jellyfin/search?q=${encodeURIComponent(q)}`),
  jellyfinLyrics: (id: string, thirdParty = true, source = "auto") => {
    const params = new URLSearchParams();
    if (!thirdParty) params.set("third_party", "0");
    if (source && source !== "auto") params.set("source", source);
    const qs = params.toString();
    return getJson<JfLyrics>(`/api/jellyfin/lyrics/${encodeURIComponent(id)}${qs ? `?${qs}` : ""}`);
  },
  libraryLyrics: (path: string, thirdParty = true, source = "auto") => {
    const params = new URLSearchParams({ path });
    if (!thirdParty) params.set("third_party", "0");
    if (source && source !== "auto") params.set("source", source);
    return getJson<JfLyrics>(`/api/library/lyrics?${params.toString()}`);
  },
  lyricSources: () => getJson<LyricSourcesPayload>("/api/lyrics/sources"),
  saveLyricSources: (body: {
    builtin?: Record<string, boolean>;
    add?: { name: string; urlTemplate: string; format?: string };
    update?: { id: string; enabled?: boolean; name?: string; urlTemplate?: string; format?: string };
    remove?: string;
  }) => post<LyricSourcesPayload>("/api/lyrics/sources", body)
};
