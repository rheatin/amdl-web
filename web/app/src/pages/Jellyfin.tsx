import { useCallback, useEffect, useRef, useState, type MouseEvent } from "react";
import type { Boot } from "../boot";
import { api, fmtDuration, jfCover } from "../api";
import type {
  JfAlbum,
  JfAlbumDetail,
  JfArtist,
  JfArtistDetail,
  JfPage,
  JfPlaylist,
  JfPlaylistDetail,
  JfSearch,
  JfStatus,
  JfTrack,
  Playable
} from "../types";
import { GlassButton } from "../components/liquid-glass/glass-button";
import { GlassCard } from "../components/liquid-glass/glass-card";
import { GlassDialog, GlassDialogContent, GlassDialogDescription, GlassDialogTitle } from "../components/liquid-glass/glass-dialog";
import { GlassInput } from "../components/liquid-glass/glass-input";
import { GlassTabs } from "../components/liquid-glass/glass-tabs";
import {
  GlassMenu,
  GlassMenuContent,
  GlassMenuRadioGroup,
  GlassMenuRadioItem,
  GlassMenuTrigger
} from "../components/liquid-glass/glass-menu";
import { Nav } from "../shell/Nav";
import { Toaster, toast } from "../shell/Toaster";
import { FavoriteButton, favoriteOf } from "../shell/FavoriteButton";
import { usePlayer, type PlayerApi } from "../player/Player";
import { go } from "../nav";

type JellyfinBoot = Extract<Boot, { path: "jellyfin" }>;
type Tab = "albums" | "artists" | "tracks" | "playlists" | "favorites";
type AlbumSort = "random" | "recent" | "name" | "year" | "artist";

const TABS: { value: Tab; label: string }[] = [
  { value: "albums", label: "专辑" },
  { value: "artists", label: "艺人" },
  { value: "tracks", label: "歌曲" },
  { value: "playlists", label: "播放列表" },
  { value: "favorites", label: "收藏" }
];

const ALBUM_SORT_LABEL: Record<AlbumSort, string> = {
  random: "随机",
  recent: "最近添加",
  name: "名称",
  year: "年份",
  artist: "艺人"
};
const ALBUM_SORT_KEYS: AlbumSort[] = ["random", "recent", "name", "year", "artist"];
const ALBUM_LIMIT = 48;
const ARTIST_LIMIT = 60;
const TRACK_LIMIT = 50;
const PLAYLIST_LIMIT = 36;

function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** 每次进入页面或点「换一批」换一个 seed；同一次浏览内翻页沿用同一个 seed。 */
function makeSeed(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

type CachedTab = Exclude<Tab, "favorites">;
type BrowseCache = {
  at: number;
  tab: CachedTab;
  sort: AlbumSort;
  seed: string;
  albums: JfPage<JfAlbum> | null;
  artists: JfPage<JfArtist> | null;
  tracks: JfPage<JfTrack> | null;
  playlists: JfPage<JfPlaylist> | null;
};

const BROWSE_TTL = 30 * 60_000;
const browseCache: BrowseCache = {
  at: 0,
  tab: "albums",
  sort: "random",
  seed: "",
  albums: null,
  artists: null,
  tracks: null,
  playlists: null
};

function rememberBrowse(patch: Partial<BrowseCache>): void {
  Object.assign(browseCache, patch, { at: Date.now() });
}

/** 新建播放列表或加入曲目后，丢弃浏览缓存，回到列表时重新拉取。 */
function invalidatePlaylistCache(): void {
  browseCache.at = 0;
  browseCache.playlists = null;
}

const countsCache: { at: number; value: { albums: number; artists: number; tracks: number } | null } = {
  at: 0,
  value: null
};

const STATUS_CLIENT_TTL = 5 * 60_000;
const statusCache: { at: number; value: JfStatus | null } = {
  at: 0,
  value: null
};

function toPlayable(t: JfTrack): Playable {
  return {
    key: "jf:" + t.id,
    url: "/api/jellyfin/stream/" + encodeURIComponent(t.id),
    song: t.name,
    artist: t.artist,
    album: t.album,
    artwork: jfCover(t.albumId || t.id, t.imageTag, 600),
    jellyfinId: t.id,
    favorite: favoriteOf(t.id, t.favorite),
    source: "jellyfin",
    durationMs: t.durationMs
  };
}

function playTracks(tracks: JfTrack[], at: number, player: PlayerApi, shuffle = false): void {
  if (!tracks.length) return;
  let list = tracks.map(toPlayable);
  let start = Math.max(0, Math.min(at, list.length - 1));
  if (shuffle) {
    for (let i = list.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [list[i], list[j]] = [list[j], list[i]];
    }
    start = 0;
  }
  player.play(list, start);
  player.setExpanded(true);
}

export function Jellyfin({ boot }: { boot: JellyfinBoot }) {
  const player = usePlayer();
  const cachedStatus = statusCache.value && Date.now() - statusCache.at < STATUS_CLIENT_TTL ? statusCache.value : null;
  const [status, setStatus] = useState<JfStatus | null>(cachedStatus);
  const [statusLoading, setStatusLoading] = useState(boot.configured && !cachedStatus);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [statusNonce, setStatusNonce] = useState(0);
  const statusForce = useRef(false);
  const skipStatusOnce = useRef(Boolean(cachedStatus));
  const [refreshNonce, setRefreshNonce] = useState(0);
  const cachedCounts = countsCache.value && Date.now() - countsCache.at < BROWSE_TTL ? countsCache.value : null;
  const [counts, setCounts] = useState<{ albums: number; artists: number; tracks: number } | null>(cachedCounts);
  const seenCountsRefresh = useRef(refreshNonce);

  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");
  const [search, setSearch] = useState<JfSearch | null>(null);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [searchAttempt, setSearchAttempt] = useState(0);

  const loadStatus = useCallback((force = false) => {
    statusForce.current = force;
    setStatusNonce((n) => n + 1);
  }, []);

  useEffect(() => {
    if (!boot.configured) {
      setStatusLoading(false);
      return;
    }
    if (skipStatusOnce.current) {
      skipStatusOnce.current = false;
      if (!statusForce.current) return;
    }
    let cancelled = false;
    setStatusLoading(true);
    setStatusError(null);
    api
      .jellyfinStatus(statusForce.current)
      .then((s) => {
        if (cancelled) return;
        setStatus(s);
        statusCache.value = s;
        statusCache.at = Date.now();
      })
      .catch((e) => {
        if (cancelled) return;
        statusCache.value = null;
        statusCache.at = 0;
        setStatus(null);
        setStatusError(errText(e));
      })
      .finally(() => {
        if (!cancelled) setStatusLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [boot.configured, statusNonce]);

  const configured = boot.configured && (status ? status.configured !== false : true);
  const ready = configured && status?.reachable === true;

  useEffect(() => {
    if (!boot.configured) {
      setCounts(null);
      return;
    }
    if (!ready) {
      const fresh = countsCache.value && Date.now() - countsCache.at < BROWSE_TTL ? countsCache.value : null;
      setCounts(fresh);
      return;
    }
    const force = seenCountsRefresh.current !== refreshNonce;
    seenCountsRefresh.current = refreshNonce;
    const fresh = countsCache.value && Date.now() - countsCache.at < BROWSE_TTL ? countsCache.value : null;
    if (fresh && !force) {
      setCounts(fresh);
      return;
    }
    let cancelled = false;
    Promise.allSettled([
      api.jellyfinAlbums({ offset: 0, limit: 1 }),
      api.jellyfinArtists({ offset: 0, limit: 1 }),
      api.jellyfinTracks({ offset: 0, limit: 1 })
    ]).then(([a, ar, t]) => {
      if (cancelled) return;
      if (a.status === "rejected" && ar.status === "rejected" && t.status === "rejected") return;
      const value = {
        albums: a.status === "fulfilled" ? a.value.total : 0,
        artists: ar.status === "fulfilled" ? ar.value.total : 0,
        tracks: t.status === "fulfilled" ? t.value.total : 0
      };
      countsCache.value = value;
      countsCache.at = Date.now();
      setCounts(value);
    });
    return () => {
      cancelled = true;
    };
  }, [ready, refreshNonce]);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(query.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    if (!ready || !debounced) {
      setSearch(null);
      setSearchError(null);
      setSearchLoading(false);
      return;
    }
    let cancelled = false;
    setSearchLoading(true);
    setSearchError(null);
    setSearch(null);
    api
      .jellyfinSearch(debounced)
      .then((res) => {
        if (!cancelled) setSearch(res);
      })
      .catch((e) => {
        if (!cancelled) setSearchError(errText(e));
      })
      .finally(() => {
        if (!cancelled) setSearchLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [ready, debounced, refreshNonce, searchAttempt]);

  function refresh() {
    loadStatus(true);
    setRefreshNonce((n) => n + 1);
  }

  const q = query.trim();
  const searching = q.length > 0;
  const searchBusy = searching && (searchLoading || q !== debounced);

  const connection =
    !boot.configured || (status && !status.configured)
      ? "尚未配置 Jellyfin"
      : statusError || (status && !status.reachable)
        ? "Jellyfin 无法连接"
        : status
          ? [status.serverName || "Jellyfin", status.userName, status.version ? `v${status.version}` : null]
              .filter(Boolean)
              .join(" · ")
          : "正在连接 Jellyfin…";
  const connectionState =
    !boot.configured || (status && !status.configured)
      ? "off"
      : statusError || (status && !status.reachable)
        ? "bad"
        : status
          ? "ok"
          : "waiting";
  const detailMode = Boolean(boot.albumId || boot.artistId || boot.playlistId);
  const searchField = (
    <GlassInput
      size={detailMode ? "md" : "lg"}
      className="w-full"
      value={query}
      onValueChange={setQuery}
      placeholder="搜索专辑 / 艺人 / 歌曲…"
      clearLabel="清除搜索"
      aria-label="搜索本地音乐"
      start={
        <svg viewBox="0 0 24 24" className="h-4 w-4 fill-none stroke-current stroke-2" aria-hidden>
          <circle cx="11" cy="11" r="6.5" />
          <path d="m16 16 4 4" strokeLinecap="round" />
        </svg>
      }
    />
  );

  return (
    <div className="shell">
      <Nav base={boot.base} user={boot.user || ""} current="jellyfin" />
      <main className="page">
        {detailMode ? (
          <header className="jf-detail-bar">
            <div className="jf-detail-bar-left">
              <button type="button" className="jf-detail-back" onClick={() => go(`${boot.base}/jellyfin`)}>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
                  <path d="M15 5l-7 7 7 7" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                本地音乐
              </button>
              <span className="jf-detail-bar-kicker">LOCAL LIBRARY</span>
            </div>
            <div className="jf-detail-bar-search">{searchField}</div>
          </header>
        ) : (
          <header className="jf-home-hero">
            <div className="jf-home-top">
              <div className="min-w-0">
                <div className="jf-home-eyebrow">LOCAL LIBRARY</div>
                <h1>本地音乐</h1>
                <p className="jf-connection">
                  <i className={`jf-home-dot is-${connectionState}`} aria-hidden />
                  {connection}
                </p>
                {ready && counts ? (
                  <div className="jf-stats" aria-label="音乐库统计">
                    <span><b>{counts.albums}</b> 张专辑</span>
                    <span><b>{counts.artists}</b> 位艺人</span>
                    <span><b>{counts.tracks}</b> 首歌曲</span>
                  </div>
                ) : null}
              </div>
              <div className="jf-home-tools">
                <div className="jf-home-search">{searchField}</div>
                <GlassButton
                  size="md"
                  className="jf-home-refresh h-12 shrink-0 px-4"
                  onClick={refresh}
                  disabled={statusLoading || !boot.configured}
                  aria-label="刷新本地音乐"
                  title="刷新本地音乐"
                >
                  <svg
                    viewBox="0 0 24 24"
                    className={`h-4 w-4 fill-none stroke-current stroke-2 ${statusLoading ? "animate-spin" : ""}`}
                    aria-hidden
                  >
                    <path d="M20 12a8 8 0 1 1-2.3-5.6M20 4v5h-5" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                  <span className="ml-1.5 hidden text-[12px] sm:inline">刷新</span>
                </GlassButton>
              </div>
            </div>
          </header>
        )}

        {!configured ? (
          <SetupCard base={boot.base} />
        ) : statusError || (status && !status.reachable) ? (
          <div className="empty-state empty-state-error">
            <p>无法连接 Jellyfin：{statusError || status?.error || "服务器不可达"}</p>
            <div className="mt-4 flex justify-center">
              <GlassButton size="md" onClick={() => loadStatus(true)} disabled={statusLoading}>
                {statusLoading ? "重试中…" : "重试"}
              </GlassButton>
            </div>
          </div>
        ) : !ready ? (
          <div className="empty-state">正在连接 Jellyfin…</div>
        ) : searching ? (
          <SearchView
            query={q}
            busy={searchBusy}
            error={searchError}
            results={search}
            onRetry={() => setSearchAttempt((n) => n + 1)}
            boot={boot}
            player={player}
          />
        ) : boot.playlistId ? (
          <PlaylistDetail playlistId={boot.playlistId} player={player} refreshNonce={refreshNonce} />
        ) : boot.albumId ? (
          <AlbumDetail boot={boot} albumId={boot.albumId} player={player} refreshNonce={refreshNonce} />
        ) : boot.artistId ? (
          <ArtistDetail boot={boot} artistId={boot.artistId} player={player} refreshNonce={refreshNonce} />
        ) : (
          <Browse boot={boot} player={player} refreshNonce={refreshNonce} />
        )}

        <Toaster />
      </main>
    </div>
  );
}

function SetupCard({ base }: { base: string }) {
  return (
    <GlassCard className="relative isolate max-w-2xl rounded-2xl p-6 sm:p-8">
      <div className="flex items-start gap-4">
        <div
          className="hidden h-12 w-12 shrink-0 place-items-center rounded-full border border-white/10 bg-white/5 text-xl text-[var(--muted)] sm:grid"
          aria-hidden
        >
          ♪
        </div>
        <div className="min-w-0">
          <h2 className="text-[18px] font-semibold tracking-tight">还没有配置 Jellyfin</h2>
          <p className="mt-2 text-[13px] leading-6 text-[var(--muted)]">
            在部署 amdl-web 的环境变量（<code className="rounded bg-white/10 px-1 py-0.5 text-[12px]">.env</code>{" "}
            或容器配置）里填写 Jellyfin 地址与 API Key，重启后即可在这里浏览本地音乐。
          </p>
          <pre className="mt-4 overflow-x-auto rounded-xl border border-white/10 bg-black/25 p-4 font-mono text-[12px] leading-6 text-[var(--fg)]">
            <code>{"JELLYFIN_URL=http://192.168.1.10:8096\nJELLYFIN_API_KEY=your-api-key"}</code>
          </pre>
          <div className="mt-4 flex flex-wrap gap-2">
            <GlassButton size="md" onClick={() => go(`${base}/settings`)}>
              打开配置
            </GlassButton>
          </div>
        </div>
      </div>
    </GlassCard>
  );
}

function Browse({ boot, player, refreshNonce }: { boot: JellyfinBoot; player: PlayerApi; refreshNonce: number }) {
  const cached = Date.now() - browseCache.at < BROWSE_TTL ? browseCache : null;
  const [tab, setTab] = useState<Tab>(cached?.tab ?? "albums");
  const [sort, setSort] = useState<AlbumSort>(cached?.sort ?? "random");
  const [seed, setSeed] = useState(() => cached?.seed || makeSeed());
  const [albums, setAlbums] = useState<JfPage<JfAlbum> | null>(cached?.albums ?? null);
  const [artists, setArtists] = useState<JfPage<JfArtist> | null>(cached?.artists ?? null);
  const [tracks, setTracks] = useState<JfPage<JfTrack> | null>(cached?.tracks ?? null);
  const [playlists, setPlaylists] = useState<JfPage<JfPlaylist> | null>(cached?.playlists ?? null);
  const [favTracks, setFavTracks] = useState<JfPage<JfTrack> | null>(null);
  const [favAlbums, setFavAlbums] = useState<JfPage<JfAlbum> | null>(null);
  const [favPlaylists, setFavPlaylists] = useState<JfPage<JfPlaylist> | null>(null);
  const [allBusy, setAllBusy] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [loading, setLoading] = useState(() => {
    if (!cached) return true;
    if (cached.tab === "albums") return !cached.albums;
    if (cached.tab === "artists") return !cached.artists;
    if (cached.tab === "playlists") return !cached.playlists;
    return !cached.tracks;
  });
  const [error, setError] = useState<string | null>(null);
  const [moreLoading, setMoreLoading] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const seenRefresh = useRef(refreshNonce);
  const useCachedOnce = useRef(Boolean(cached));

  useEffect(() => {
    let cancelled = false;
    const force = seenRefresh.current !== refreshNonce;
    seenRefresh.current = refreshNonce;
    if (useCachedOnce.current) {
      useCachedOnce.current = false;
      if (!force) {
        setLoading(false);
        return;
      }
    }
    setLoading(true);
    setError(null);
    setMoreLoading(false);

    const req =
      tab === "albums"
        ? api.jellyfinAlbums({ offset: 0, limit: ALBUM_LIMIT, sort, seed: sort === "random" ? seed : undefined, refresh: force }).then((page) => {
            if (cancelled) return;
            setAlbums(page);
            rememberBrowse({ tab: "albums", sort, seed, albums: page });
          })
        : tab === "artists"
          ? api.jellyfinArtists({ offset: 0, limit: ARTIST_LIMIT, refresh: force }).then((page) => {
              if (cancelled) return;
              setArtists(page);
              rememberBrowse({ tab: "artists", sort, seed, artists: page });
            })
          : tab === "tracks"
            ? api.jellyfinTracks({ offset: 0, limit: TRACK_LIMIT, sort: "random", seed, refresh: force }).then((page) => {
                if (cancelled) return;
                setTracks(page);
                rememberBrowse({ tab: "tracks", sort, seed, tracks: page });
              })
            : tab === "playlists"
              ? api.jellyfinPlaylists({ offset: 0, limit: PLAYLIST_LIMIT, refresh: force }).then((page) => {
                  if (cancelled) return;
                  setPlaylists(page);
                  rememberBrowse({ tab: "playlists", sort, seed, playlists: page });
                })
              : Promise.all([
                  api.jellyfinTracks({ offset: 0, limit: TRACK_LIMIT, favorite: true, refresh: force }),
                  api.jellyfinAlbums({ offset: 0, limit: ALBUM_LIMIT, sort: "name", favorite: true, refresh: force }),
                  api.jellyfinPlaylists({ offset: 0, limit: PLAYLIST_LIMIT, favorite: true, refresh: force })
                ]).then(([trackPage, albumPage, playlistPage]) => {
                  if (cancelled) return;
                  setFavTracks(trackPage);
                  setFavAlbums(albumPage);
                  setFavPlaylists(playlistPage);
                });

    req
      .catch((e) => {
        if (!cancelled) setError(errText(e));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [tab, sort, seed, refreshNonce, attempt]);

  async function loadMore() {
    if (moreLoading) return;
    setMoreLoading(true);
    try {
      if (tab === "albums" && albums) {
        const next = await api.jellyfinAlbums({
          offset: albums.items.length,
          limit: ALBUM_LIMIT,
          sort,
          seed: sort === "random" ? seed : undefined
        });
        setAlbums((prev) => {
          const merged = prev ? { ...next, items: [...prev.items, ...next.items] } : next;
          rememberBrowse({ tab: "albums", sort, seed, albums: merged });
          return merged;
        });
      } else if (tab === "artists" && artists) {
        const next = await api.jellyfinArtists({ offset: artists.items.length, limit: ARTIST_LIMIT });
        setArtists((prev) => {
          const merged = prev ? { ...next, items: [...prev.items, ...next.items] } : next;
          rememberBrowse({ tab: "artists", sort, seed, artists: merged });
          return merged;
        });
      } else if (tab === "tracks" && tracks) {
        const next = await api.jellyfinTracks({
          offset: tracks.items.length,
          limit: TRACK_LIMIT,
          sort: "random",
          seed
        });
        setTracks((prev) => {
          const merged = prev ? { ...next, items: [...prev.items, ...next.items] } : next;
          rememberBrowse({ tab: "tracks", sort, seed, tracks: merged });
          return merged;
        });
      } else if (tab === "playlists" && playlists) {
        const next = await api.jellyfinPlaylists({
          offset: playlists.items.length,
          limit: PLAYLIST_LIMIT
        });
        setPlaylists((prev) => {
          const merged = prev ? { ...next, items: [...prev.items, ...next.items] } : next;
          rememberBrowse({ tab: "playlists", sort, seed, playlists: merged });
          return merged;
        });
      }
    } catch (e) {
      toast.error("加载更多失败", { description: errText(e) });
    } finally {
      setMoreLoading(false);
    }
  }

  async function loadMoreFavorites(kind: "tracks" | "albums" | "playlists") {
    if (moreLoading) return;
    setMoreLoading(true);
    try {
      if (kind === "tracks" && favTracks) {
        const next = await api.jellyfinTracks({
          offset: favTracks.items.length,
          limit: TRACK_LIMIT,
          favorite: true
        });
        setFavTracks((prev) => (prev ? { ...next, items: [...prev.items, ...next.items] } : next));
      } else if (kind === "albums" && favAlbums) {
        const next = await api.jellyfinAlbums({
          offset: favAlbums.items.length,
          limit: ALBUM_LIMIT,
          sort: "name",
          favorite: true
        });
        setFavAlbums((prev) => (prev ? { ...next, items: [...prev.items, ...next.items] } : next));
      } else if (kind === "playlists" && favPlaylists) {
        const next = await api.jellyfinPlaylists({
          offset: favPlaylists.items.length,
          limit: PLAYLIST_LIMIT,
          favorite: true
        });
        setFavPlaylists((prev) => (prev ? { ...next, items: [...prev.items, ...next.items] } : next));
      }
    } catch (e) {
      toast.error("加载更多收藏失败", { description: errText(e) });
    } finally {
      setMoreLoading(false);
    }
  }

  async function playAllFavorites() {
    if (allBusy) return;
    setAllBusy(true);
    try {
      const first = await api.jellyfinTracks({ offset: 0, limit: 100, sort: "name", favorite: true });
      if (!first.items.length) {
        toast("还没有收藏的歌曲");
        return;
      }
      const pages = Math.ceil(first.total / 100);
      const rest = await Promise.all(
        Array.from({ length: Math.max(0, pages - 1) }, (_, i) =>
          api.jellyfinTracks({ offset: (i + 1) * 100, limit: 100, sort: "name", favorite: true })
        )
      );
      const all = [...first.items, ...rest.flatMap((page) => page.items)];
      playTracks(all, 0, player, true);
      toast.success(`已随机播放收藏 ${all.length} 首`);
    } catch (e) {
      toast.error("读取收藏失败", { description: errText(e) });
    } finally {
      setAllBusy(false);
    }
  }

  function reroll() {
    setSeed(makeSeed());
  }

  async function playAllRandom() {
    if (allBusy) return;
    setAllBusy(true);
    try {
      const allSeed = makeSeed();
      const first = await api.jellyfinTracks({ offset: 0, limit: 100, sort: "random", seed: allSeed });
      const pages = Math.ceil(first.total / 100);
      const rest = await Promise.all(
        Array.from({ length: Math.max(0, pages - 1) }, (_, i) =>
          api.jellyfinTracks({ offset: (i + 1) * 100, limit: 100, sort: "random", seed: allSeed })
        )
      );
      const all = [...first.items, ...rest.flatMap((page) => page.items)];
      if (!all.length) {
        toast.error("音乐库还没有歌曲");
        return;
      }
      playTracks(all, 0, player);
      toast.success(`已随机播放全部 ${all.length} 首`);
    } catch (e) {
      toast.error("读取全部歌曲失败", { description: errText(e) });
    } finally {
      setAllBusy(false);
    }
  }

  return (
    <section>
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div className="max-w-full overflow-x-auto pb-1">
          <GlassTabs<Tab> aria-label="本地音乐分类" value={tab} onValueChange={setTab} options={TABS} size="sm" />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {tab === "tracks" && (
            <GlassButton
              size="sm"
              material="tinted"
              className="h-10 accent-solid px-4 text-white"
              onClick={() => void playAllRandom()}
              disabled={allBusy}
            >
              {allBusy ? "正在整理…" : "随机播放全部"}
            </GlassButton>
          )}
           {tab === "favorites" && (
             <GlassButton
               size="sm"
               material="tinted"
               className="h-10 accent-solid px-4 text-white"
               onClick={() => void playAllFavorites()}
               disabled={allBusy}
             >
               {allBusy ? "正在整理…" : "随机播放收藏"}
             </GlassButton>
           )}
           {tab === "playlists" && (
             <GlassButton
               size="sm"
               material="tinted"
               className="h-10 accent-solid px-4 text-white"
               onClick={() => setCreateOpen(true)}
             >
               新建播放列表
             </GlassButton>
           )}
          {(tab === "tracks" || (tab === "albums" && sort === "random")) && (
            <GlassButton size="sm" className="h-10 shrink-0 px-4 text-[12px]" onClick={reroll}>
              换一批
            </GlassButton>
          )}
          {tab === "albums" && (
            <GlassMenu>
              <GlassMenuTrigger className="h-10 shrink-0 px-4 text-[12px]">
                排序<span className="hidden sm:inline"> · {ALBUM_SORT_LABEL[sort]}</span>
              </GlassMenuTrigger>
              <GlassMenuContent align="end">
                <GlassMenuRadioGroup
                  value={sort}
                  onValueChange={(v) => {
                    const next = v as AlbumSort;
                    if (next === "random" && sort !== "random") setSeed(makeSeed());
                    setSort(next);
                  }}
                >
                  {ALBUM_SORT_KEYS.map((key) => (
                    <GlassMenuRadioItem key={key} value={key}>
                      {ALBUM_SORT_LABEL[key]}
                    </GlassMenuRadioItem>
                  ))}
                </GlassMenuRadioGroup>
              </GlassMenuContent>
            </GlassMenu>
          )}
        </div>
      </div>

      {error ? (
        <div className="empty-state empty-state-error">
          读取失败：{error}
          <div className="mt-4 flex justify-center">
            <GlassButton size="md" onClick={() => setAttempt((n) => n + 1)}>
              重试
            </GlassButton>
          </div>
        </div>
      ) : tab === "albums" ? (
        loading && !albums ? (
          <AlbumSkeleton />
        ) : albums && albums.items.length === 0 ? (
          <JfEmpty title="音乐库还没有专辑" description="在 Jellyfin 里添加音乐后，点右上角刷新即可。" />
        ) : albums ? (
          <>
            {albums.items.length > 0 && (
              <AlbumSpotlight album={albums.items[0]} base={boot.base} player={player} />
            )}
            {albums.items.length > 1 && (
              <div className={"album-grid" + (loading ? " opacity-60" : "")} aria-busy={loading}>
                {albums.items.slice(1).map((album) => (
                  <AlbumCard key={album.id} album={album} base={boot.base} player={player} />
                ))}
              </div>
            )}
            {albums.items.length < albums.total && (
              <LoadMore
                shown={albums.items.length}
                total={albums.total}
                loading={moreLoading}
                onClick={() => void loadMore()}
              />
            )}
          </>
        ) : null
      ) : tab === "artists" ? (
        loading && !artists ? (
          <ArtistSkeleton />
        ) : artists && artists.items.length === 0 ? (
          <JfEmpty title="音乐库还没有艺人" description="添加音乐文件后，Jellyfin 会自动整理艺人信息。" />
        ) : artists ? (
          <>
            <div className={"jf-artist-grid" + (loading ? " opacity-60" : "")} aria-busy={loading}>
              {artists.items.map((artist) => (
                <ArtistCard key={artist.id} artist={artist} base={boot.base} />
              ))}
            </div>
            {artists.items.length < artists.total && (
              <LoadMore
                shown={artists.items.length}
                total={artists.total}
                loading={moreLoading}
                onClick={() => void loadMore()}
              />
            )}
          </>
        ) : null
      ) : tab === "tracks" ? (
        loading && !tracks ? (
          <TrackSkeleton />
        ) : tracks && tracks.items.length === 0 ? (
          <JfEmpty title="音乐库还没有歌曲" description="在 Jellyfin 里添加音乐后，点右上角刷新即可。" />
        ) : tracks ? (
          <>
            <div className={"jf-tracklist" + (loading ? " opacity-60" : "")} aria-busy={loading}>
              {tracks.items.map((track, i) => (
                <TrackRow
                  key={track.id}
                  track={track}
                  index={i}
                  player={player}
                  sub={[track.artist, track.album].filter(Boolean).join(" · ")}
                  onPlay={() => playTracks(tracks.items, i, player)}
                />
              ))}
            </div>
            {tracks.items.length < tracks.total && (
              <LoadMore
                shown={tracks.items.length}
                total={tracks.total}
                loading={moreLoading}
                onClick={() => void loadMore()}
              />
            )}
          </>
        ) : null
      ) : tab === "playlists" ? (
        loading && !playlists ? (
          <AlbumSkeleton />
        ) : playlists && playlists.items.length === 0 ? (
          <JfEmpty
            title="还没有播放列表"
            description="点右上角「新建播放列表」创建第一个，或从歌曲 / 专辑里加入曲目。"
          />
        ) : playlists ? (
          <>
            <div className={"album-grid" + (loading ? " opacity-60" : "")} aria-busy={loading}>
              {playlists.items.map((playlist) => (
                <PlaylistCard key={playlist.id} playlist={playlist} base={boot.base} player={player} />
              ))}
            </div>
            {playlists.items.length < playlists.total && (
              <LoadMore
                shown={playlists.items.length}
                total={playlists.total}
                loading={moreLoading}
                onClick={() => void loadMore()}
              />
            )}
          </>
        ) : null
      ) : tab === "favorites" ? (
        loading && !favTracks && !favAlbums && !favPlaylists ? (
          <TrackSkeleton rows={5} />
        ) : favTracks && favAlbums && favPlaylists && favTracks.total === 0 && favAlbums.total === 0 && favPlaylists.total === 0 ? (
          <JfEmpty
            title="还没有收藏"
            description="在歌曲、专辑或播放列表上点击心形收藏，会同步到 Jellyfin 的收藏列表。"
          />
        ) : (
          <div className="flex flex-col gap-9">
            {favTracks && favTracks.total > 0 && (
              <section>
                <div className="library-section-head">
                  <h2>收藏的歌曲</h2>
                  <span>{favTracks.total} 首</span>
                </div>
                <div className="jf-tracklist">
                  {favTracks.items.map((track, i) => (
                    <TrackRow
                      key={track.id}
                      track={track}
                      index={i}
                      player={player}
                      sub={[track.artist, track.album].filter(Boolean).join(" · ")}
                      onPlay={() => playTracks(favTracks.items, i, player)}
                      onFavoriteChange={(next) => {
                        if (next) return;
                        setFavTracks((prev) =>
                          prev
                            ? {
                                ...prev,
                                total: Math.max(0, prev.total - 1),
                                items: prev.items.filter((x) => x.id !== track.id)
                              }
                            : prev
                        );
                      }}
                    />
                  ))}
                </div>
                {favTracks.items.length < favTracks.total && (
                  <LoadMore
                    shown={favTracks.items.length}
                    total={favTracks.total}
                    loading={moreLoading}
                    onClick={() => void loadMoreFavorites("tracks")}
                  />
                )}
              </section>
            )}
            {favAlbums && favAlbums.total > 0 && (
              <section>
                <div className="library-section-head">
                  <h2>收藏的专辑</h2>
                  <span>{favAlbums.total} 张</span>
                </div>
                <div className="album-grid">
                  {favAlbums.items.map((album) => (
                    <AlbumCard
                      key={album.id}
                      album={album}
                      base={boot.base}
                      player={player}
                      onFavoriteChange={(next) => {
                        if (next) return;
                        setFavAlbums((prev) =>
                          prev
                            ? {
                                ...prev,
                                total: Math.max(0, prev.total - 1),
                                items: prev.items.filter((x) => x.id !== album.id)
                              }
                            : prev
                        );
                      }}
                    />
                  ))}
                </div>
                {favAlbums.items.length < favAlbums.total && (
                  <LoadMore
                    shown={favAlbums.items.length}
                    total={favAlbums.total}
                    loading={moreLoading}
                    onClick={() => void loadMoreFavorites("albums")}
                  />
                )}
              </section>
            )}
            {favPlaylists && favPlaylists.total > 0 && (
              <section>
                <div className="library-section-head">
                  <h2>收藏的播放列表</h2>
                  <span>{favPlaylists.total} 个</span>
                </div>
                <div className="album-grid">
                  {favPlaylists.items.map((playlist) => (
                    <PlaylistCard
                      key={playlist.id}
                      playlist={playlist}
                      base={boot.base}
                      player={player}
                      onFavoriteChange={(next) => {
                        if (next) return;
                        setFavPlaylists((prev) =>
                          prev
                            ? {
                                ...prev,
                                total: Math.max(0, prev.total - 1),
                                items: prev.items.filter((x) => x.id !== playlist.id)
                              }
                            : prev
                        );
                      }}
                    />
                  ))}
                </div>
                {favPlaylists.items.length < favPlaylists.total && (
                  <LoadMore
                    shown={favPlaylists.items.length}
                    total={favPlaylists.total}
                    loading={moreLoading}
                    onClick={() => void loadMoreFavorites("playlists")}
                  />
                )}
              </section>
            )}
          </div>
        )
      ) : null}
      {createOpen && (
        <PlaylistDialog
          trackIds={[]}
          onClose={() => setCreateOpen(false)}
          onDone={() => {
            invalidatePlaylistCache();
            setPlaylists(null);
            setAttempt((n) => n + 1);
          }}
        />
      )}
    </section>
  );
}

function AlbumDetail({
  boot,
  albumId,
  player,
  refreshNonce
}: {
  boot: JellyfinBoot;
  albumId: string;
  player: PlayerApi;
  refreshNonce: number;
}) {
  const [detail, setDetail] = useState<JfAlbumDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [moreAlbums, setMoreAlbums] = useState<JfAlbum[]>([]);
  const [brokenCover, setBrokenCover] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setBrokenCover(false);
    api
      .jellyfinAlbum(albumId)
      .then((d) => {
        if (!cancelled) setDetail(d);
      })
      .catch((e) => {
        if (!cancelled) setError(errText(e));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [albumId, refreshNonce, attempt]);

  useEffect(() => {
    let cancelled = false;
    const a = detail?.album;
    if (!a?.artist?.trim()) {
      setMoreAlbums([]);
      return;
    }
    const artist = a.artist.trim().toLowerCase();
    (async () => {
      try {
        const found = await api.jellyfinSearch(a.artist.trim());
        if (cancelled) return;
        const match = found.artists.find((x) => x.name.trim().toLowerCase() === artist);
        if (!match) {
          setMoreAlbums([]);
          return;
        }
        const detail = await api.jellyfinArtist(match.id);
        if (cancelled) return;
        setMoreAlbums(detail.albums.filter((x) => x.id !== a.id).slice(0, 6));
      } catch {
        if (!cancelled) setMoreAlbums([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [detail?.album?.id, detail?.album?.artist]);

  const album = detail?.album ?? null;
  const tracks = detail?.tracks ?? [];
  const totalMs = tracks.reduce((sum, t) => sum + (t.durationMs || 0), 0);
  const cover = !brokenCover && album?.imageTag ? jfCover(album.id, album.imageTag, 600) : "";

  return (
    <>
      {loading && !detail ? (
        <DetailSkeleton />
      ) : error ? (
        <div className="empty-state empty-state-error">
          读取专辑失败：{error}
          <div className="mt-4 flex justify-center">
            <GlassButton size="md" onClick={() => setAttempt((n) => n + 1)}>
              重试
            </GlassButton>
          </div>
        </div>
      ) : album ? (
        <>
          <div className="jf-detail-hero">
            {cover ? <img className="jf-detail-bg" src={cover} alt="" aria-hidden /> : null}
            <div className="jf-detail-head">
              {cover ? (
                <img
                  className="jf-detail-art"
                  src={cover}
                  alt={`${album.name} 封面`}
                  style={{ viewTransitionName: "shared-cover" }}
                  onError={() => setBrokenCover(true)}
                />
              ) : (
                <div className="jf-detail-art" aria-hidden style={{ viewTransitionName: "shared-cover" }}>
                  ♪
                </div>
              )}
              <div className="min-w-0">
                <div className="label">专辑</div>
                <h2 className="item-title break-words">{album.name}</h2>
                <div className="item-artist">{album.artist || "未知艺人"}</div>
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {album.year ? <span className="chip">{album.year}</span> : null}
                  {album.trackCount ? <span className="chip">{album.trackCount} 首</span> : null}
                  {(album.genres || []).slice(0, 3).map((g) => (
                    <span key={g} className="chip">
                      {g}
                    </span>
                  ))}
                </div>
                <div className="mt-5 flex flex-wrap items-center gap-2">
                  <GlassButton
                    size="lg"
                    material="tinted"
                    className="h-12 gap-2 accent-solid px-5 text-white"
                    disabled={tracks.length === 0}
                    onClick={() => playTracks(tracks, 0, player)}
                  >
                    播放全部
                  </GlassButton>
                   <GlassButton
                     size="lg"
                     className="h-12 gap-2 px-4 text-[var(--fg)]"
                     disabled={tracks.length === 0}
                     onClick={() => playTracks(tracks, 0, player, true)}
                   >
                     随机播放
                   </GlassButton>
                   <GlassButton
                     size="lg"
                     className="h-12 gap-2 px-4 text-[var(--fg)]"
                     disabled={tracks.length === 0}
                     onClick={() => setPickerOpen(true)}
                   >
                     加入播放列表
                   </GlassButton>
                   <FavoriteButton
                     id={album.id}
                    favorite={album.favorite}
                    title={album.name}
                    className="jf-hero-fav"
                    onChanged={(next) =>
                      setDetail((prev) => (prev ? { ...prev, album: { ...prev.album, favorite: next } } : prev))
                    }
                  />
                </div>
              </div>
            </div>
          </div>

          <section className="item-tracks">
            <div className="item-section-head">
              <h2 className="text-[15px] font-semibold">曲目</h2>
              <span className="text-[12px] text-[var(--muted)]">
                {tracks.length} 首{totalMs > 0 ? ` · ${fmtDuration(totalMs)}` : ""}
              </span>
            </div>
            {tracks.length === 0 ? (
              <JfEmpty title="这张专辑没有曲目" description="Jellyfin 中可能只有专辑信息，还没有关联音频文件。" />
            ) : (
              <div className="jf-tracklist">
                {tracks.map((track, i) => (
                  <TrackRow
                    key={track.id}
                    track={track}
                    index={i}
                    player={player}
                    fallbackTag={album.imageTag}
                    sub={track.artist && track.artist !== album.artist ? track.artist : undefined}
                    onPlay={() => playTracks(tracks, i, player)}
                  />
                ))}
              </div>
            )}
          </section>

          {moreAlbums.length > 0 ? (
            <section className="jf-more">
              <div className="item-section-head">
                <h2 className="text-[15px] font-semibold">更多来自 {album.artist}</h2>
                <span className="text-[12px] text-[var(--muted)]">{moreAlbums.length} 张专辑</span>
              </div>
              <div className="album-grid jf-more-grid">
                {moreAlbums.map((a) => (
                  <AlbumCard key={a.id} album={a} base={boot.base} player={player} />
                ))}
              </div>
            </section>
          ) : null}
        </>
       ) : (
         <JfEmpty title="找不到这张专辑" description="它可能已在 Jellyfin 中被删除，返回本地音乐重新选择。" />
       )}
      {pickerOpen && (
        <PlaylistDialog
          trackIds={tracks.map((t) => t.id)}
          label={album?.name}
          onClose={() => setPickerOpen(false)}
          onDone={() => invalidatePlaylistCache()}
        />
      )}
     </>
   );
 }

function PlaylistDetail({
  playlistId,
  player,
  refreshNonce
}: {
  playlistId: string;
  player: PlayerApi;
  refreshNonce: number;
}) {
  const [detail, setDetail] = useState<JfPlaylistDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [brokenCover, setBrokenCover] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setBrokenCover(false);
    api
      .jellyfinPlaylist(playlistId)
      .then((d) => {
        if (!cancelled) setDetail(d);
      })
      .catch((e) => {
        if (!cancelled) setError(errText(e));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [playlistId, refreshNonce, attempt]);

  const playlist = detail?.playlist ?? null;
  const tracks = detail?.tracks ?? [];
  const totalMs = tracks.reduce((sum, t) => sum + (t.durationMs || 0), 0);
  const cover = !brokenCover && playlist?.imageTag ? jfCover(playlist.id, playlist.imageTag, 600) : "";

  return (
    <>
      {loading && !detail ? (
        <DetailSkeleton />
      ) : error ? (
        <div className="empty-state empty-state-error">
          读取播放列表失败：{error}
          <div className="mt-4 flex justify-center">
            <GlassButton size="md" onClick={() => setAttempt((n) => n + 1)}>
              重试
            </GlassButton>
          </div>
        </div>
      ) : playlist ? (
        <>
          <div className="jf-detail-hero">
            {cover ? <img className="jf-detail-bg" src={cover} alt="" aria-hidden /> : null}
            <div className="jf-detail-head">
              {cover ? (
                <img
                  className="jf-detail-art"
                  src={cover}
                  alt={`${playlist.name} 封面`}
                  style={{ viewTransitionName: "shared-cover" }}
                  onError={() => setBrokenCover(true)}
                />
              ) : (
                <div className="jf-detail-art" aria-hidden style={{ viewTransitionName: "shared-cover" }}>
                  ♪
                </div>
              )}
              <div className="min-w-0">
                <div className="label">播放列表</div>
                <h2 className="item-title break-words">{playlist.name}</h2>
                <div className="item-artist">Jellyfin 播放列表</div>
                {playlist.overview ? (
                  <p
                    className="mt-3 max-w-3xl text-[12.5px] leading-6 text-[var(--muted)]"
                    style={{
                      display: "-webkit-box",
                      WebkitLineClamp: 3,
                      WebkitBoxOrient: "vertical",
                      overflow: "hidden"
                    }}
                  >
                    {playlist.overview}
                  </p>
                ) : null}
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {playlist.trackCount ? <span className="chip">{playlist.trackCount} 首</span> : null}
                  {totalMs > 0 ? <span className="chip">{fmtDuration(totalMs)}</span> : null}
                </div>
                <div className="mt-5 flex flex-wrap items-center gap-2">
                  <GlassButton
                    size="lg"
                    material="tinted"
                    className="h-12 gap-2 accent-solid px-5 text-white"
                    disabled={tracks.length === 0}
                    onClick={() => playTracks(tracks, 0, player)}
                  >
                    播放全部
                  </GlassButton>
                  <GlassButton
                    size="lg"
                    className="h-12 gap-2 px-4 text-[var(--fg)]"
                    disabled={tracks.length === 0}
                    onClick={() => playTracks(tracks, 0, player, true)}
                  >
                    随机播放
                  </GlassButton>
                  <FavoriteButton
                    id={playlist.id}
                    favorite={playlist.favorite}
                    title={playlist.name}
                    className="jf-hero-fav"
                    onChanged={(next) =>
                      setDetail((prev) => (prev ? { ...prev, playlist: { ...prev.playlist, favorite: next } } : prev))
                    }
                  />
                </div>
              </div>
            </div>
          </div>

          <section className="item-tracks">
            <div className="item-section-head">
              <h2 className="text-[15px] font-semibold">曲目</h2>
              <span className="text-[12px] text-[var(--muted)]">
                {tracks.length} 首{totalMs > 0 ? ` · ${fmtDuration(totalMs)}` : ""}
              </span>
            </div>
             {tracks.length === 0 ? (
               <JfEmpty title="这个播放列表没有曲目" description="点歌曲或专辑上的「加入播放列表」，把曲目加进来。" />
             ) : (
               <div className="jf-tracklist">
                 {tracks.map((track, i) => (
                   <TrackRow
                     key={track.id}
                     track={track}
                     index={i}
                     player={player}
                     fallbackTag={playlist.imageTag}
                     sub={[track.artist, track.album].filter(Boolean).join(" · ")}
                     onPlay={() => playTracks(tracks, i, player)}
                     onAddedToPlaylist={(pid) => {
                       if (pid === playlistId) setAttempt((n) => n + 1);
                     }}
                   />
                 ))}
               </div>
             )}
          </section>
        </>
      ) : (
        <JfEmpty title="找不到这个播放列表" description="它可能已在 Jellyfin 中被删除，返回本地音乐重新选择。" />
      )}
    </>
  );
}

function ArtistDetail({
  boot,
  artistId,
  player,
  refreshNonce
}: {
  boot: JellyfinBoot;
  artistId: string;
  player: PlayerApi;
  refreshNonce: number;
}) {
  const [detail, setDetail] = useState<JfArtistDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [brokenCover, setBrokenCover] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    api
      .jellyfinArtist(artistId)
      .then((d) => {
        if (!cancelled) setDetail(d);
      })
      .catch((e) => {
        if (!cancelled) setError(errText(e));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [artistId, refreshNonce, attempt]);

  useEffect(() => {
    setBrokenCover(false);
  }, [artistId]);

  const artist = detail?.artist ?? null;
  const albums = detail?.albums ?? [];
  const topTracks = detail?.topTracks ?? [];
  const cover = !brokenCover && artist?.imageTag ? jfCover(artist.id, artist.imageTag, 600) : "";

  return (
    <>
      {loading && !detail ? (
        <DetailSkeleton artist />
      ) : error ? (
        <div className="empty-state empty-state-error">
          读取艺人失败：{error}
          <div className="mt-4 flex justify-center">
            <GlassButton size="md" onClick={() => setAttempt((n) => n + 1)}>
              重试
            </GlassButton>
          </div>
        </div>
      ) : artist ? (
        <>
          <div className="jf-detail-hero jf-artist-hero">
            {cover ? <img className="jf-detail-bg" src={cover} alt="" aria-hidden /> : null}
            <div className="jf-detail-head">
              <div className="jf-artist-portrait-wrap">
                {cover ? (
                  <img
                    className="jf-detail-art"
                    src={cover}
                    alt={`${artist.name} 头像`}
                    onError={() => setBrokenCover(true)}
                  />
                ) : (
                  <div className="jf-detail-art jf-artist-fallback" aria-hidden>
                    {(artist.name || "♪").slice(0, 1).toUpperCase()}
                  </div>
                )}
              </div>
              <div className="min-w-0">
                <div className="label">艺人</div>
                <h2 className="item-title break-words">{artist.name}</h2>
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {artist.albumCount !== null ? <span className="chip">{artist.albumCount} 张专辑</span> : null}
                  {artist.songCount !== null ? <span className="chip">{artist.songCount} 首歌曲</span> : null}
                </div>
                {artist.overview ? <p className="jf-artist-bio">{artist.overview}</p> : null}
                <div className="mt-5 flex flex-wrap items-center gap-2">
                  <GlassButton
                    size="lg"
                    material="tinted"
                    className="h-12 gap-2 accent-solid px-5 text-white"
                    disabled={topTracks.length === 0}
                    onClick={() => playTracks(topTracks, 0, player)}
                  >
                    播放热门曲目
                  </GlassButton>
                  <GlassButton
                    size="lg"
                    className="h-12 gap-2 px-4 text-[var(--fg)]"
                    disabled={topTracks.length === 0}
                    onClick={() => playTracks(topTracks, 0, player, true)}
                  >
                    随机播放
                  </GlassButton>
                </div>
              </div>
            </div>
          </div>

          <section className="item-tracks">
            <div className="item-section-head">
              <h2 className="text-[15px] font-semibold">专辑</h2>
              <span className="text-[12px] text-[var(--muted)]">{albums.length} 张</span>
            </div>
            {albums.length === 0 ? (
              <JfEmpty title="这位艺人还没有专辑" description="添加包含该艺人的专辑后，这里会自动出现。" />
            ) : (
              <div className="album-grid">
                {albums.map((album) => (
                  <AlbumCard key={album.id} album={album} base={boot.base} player={player} />
                ))}
              </div>
            )}
          </section>

          <section className="item-tracks">
            <div className="item-section-head">
              <h2 className="text-[15px] font-semibold">热门曲目</h2>
              <span className="text-[12px] text-[var(--muted)]">{topTracks.length} 首</span>
            </div>
            {topTracks.length === 0 ? (
              <JfEmpty title="暂时没有热门曲目" description="Jellyfin 还没有足够播放记录来生成热门列表。" />
            ) : (
              <div className="jf-tracklist">
                {topTracks.map((track, i) => (
                  <TrackRow
                    key={track.id}
                    track={track}
                    index={i}
                    player={player}
                    sub={track.album || undefined}
                    onPlay={() => playTracks(topTracks, i, player)}
                  />
                ))}
              </div>
            )}
          </section>
        </>
      ) : (
        <JfEmpty title="找不到这位艺人" description="可能已在 Jellyfin 中被删除，返回本地音乐重新选择。" />
      )}
    </>
  );
}

function SearchView({
  query,
  busy,
  error,
  results,
  onRetry,
  boot,
  player
}: {
  query: string;
  busy: boolean;
  error: string | null;
  results: JfSearch | null;
  onRetry: () => void;
  boot: JellyfinBoot;
  player: PlayerApi;
}) {
  const albums = results?.albums ?? [];
  const artists = results?.artists ?? [];
  const tracks = results?.tracks ?? [];
  const total = albums.length + artists.length + tracks.length;

  return (
    <section>
      <div className="home-section-head">
        <h2>搜索结果</h2>
        <span className="home-section-note">
          {busy ? "正在搜索…" : results ? `${total} 项 · ${query}` : query}
        </span>
      </div>
      {error ? (
        <div className="empty-state empty-state-error">
          搜索失败：{error}
          <div className="mt-4 flex justify-center">
            <GlassButton size="md" onClick={onRetry}>
              重试
            </GlassButton>
          </div>
        </div>
      ) : busy && !results ? (
        <TrackSkeleton rows={4} />
      ) : results ? (
        total === 0 ? (
          <JfEmpty title="没有找到匹配的内容" description={`换个关键词再试，当前搜索「${query}」。`} />
        ) : (
          <div className="flex flex-col gap-9">
            {albums.length > 0 && (
              <div>
                <div className="library-section-head">
                  <h2>专辑</h2>
                  <span>{albums.length} 张</span>
                </div>
                <div className="album-grid">
                  {albums.map((album) => (
                    <AlbumCard key={album.id} album={album} base={boot.base} player={player} />
                  ))}
                </div>
              </div>
            )}
            {artists.length > 0 && (
              <div>
                <div className="library-section-head">
                  <h2>艺人</h2>
                  <span>{artists.length} 位</span>
                </div>
                <div className="jf-artist-grid">
                  {artists.map((artist) => (
                    <ArtistCard key={artist.id} artist={artist} base={boot.base} />
                  ))}
                </div>
              </div>
            )}
            {tracks.length > 0 && (
              <div>
                <div className="library-section-head">
                  <h2>歌曲</h2>
                  <span>{tracks.length} 首</span>
                </div>
                <div className="jf-tracklist">
                  {tracks.map((track, i) => (
                    <TrackRow
                      key={track.id}
                      track={track}
                      index={i}
                      player={player}
                      sub={[track.artist, track.album].filter(Boolean).join(" · ")}
                      onPlay={() => playTracks(tracks, i, player)}
                    />
                  ))}
                </div>
              </div>
            )}
          </div>
        )
      ) : null}
    </section>
  );
}

function JfEmpty({ title, description }: { title: string; description?: string }) {
  return (
    <div className="jf-empty" role="status">
      <span className="jf-empty-icon" aria-hidden>
        ♪
      </span>
      <h3>{title}</h3>
      {description ? <p>{description}</p> : null}
    </div>
  );
}

function AlbumSpotlight({
  album,
  base,
  player,
  onFavoriteChange
}: {
  album: JfAlbum;
  base: string;
  player: PlayerApi;
  onFavoriteChange?: (next: boolean) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [broken, setBroken] = useState(false);
  const art = !broken && album.imageTag ? jfCover(album.id, album.imageTag, 600) : "";
  const href = `${base}/jellyfin?album=${encodeURIComponent(album.id)}`;
  const meta = [album.artist, album.year, album.trackCount ? `${album.trackCount} 首` : null].filter(Boolean).join(" · ");

  async function play() {
    if (busy) return;
    setBusy(true);
    try {
      const detail = await api.jellyfinAlbum(album.id);
      if (!detail.tracks.length) {
        toast("这张专辑没有可播放的曲目");
        return;
      }
      playTracks(detail.tracks, 0, player);
    } catch (err) {
      toast.error("无法播放专辑", { description: errText(err) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="jf-spotlight" aria-label="精选专辑">
      {art && <img className="jf-spotlight-backdrop" src={art} alt="" aria-hidden onError={() => setBroken(true)} />}
      <div className="jf-spotlight-shade" aria-hidden />
      <div className="jf-spotlight-content">
        {art ? (
          <img className="jf-spotlight-art" src={art} alt={`${album.name} 封面`} onError={() => setBroken(true)} />
        ) : (
          <div className="jf-spotlight-art jf-cover-fallback" aria-hidden>
            ♪
          </div>
        )}
        <div className="jf-spotlight-copy">
          <p className="jf-spotlight-kicker">精选专辑</p>
          <button type="button" className="jf-spotlight-title" onClick={() => go(href)}>
            {album.name}
          </button>
          {meta ? <p className="jf-spotlight-meta">{meta}</p> : null}
        </div>
        <div className="jf-spotlight-actions">
          <GlassButton
            size="md"
            material="tinted"
            className="h-11 accent-solid px-4 text-white"
            disabled={busy}
            onClick={() => void play()}
          >
            {busy ? "读取中…" : "播放专辑"}
          </GlassButton>
          <GlassButton size="md" className="h-11 px-4" onClick={() => go(href)}>
            查看专辑
          </GlassButton>
          <FavoriteButton
            id={album.id}
            favorite={album.favorite}
            title={album.name}
            className="jf-spotlight-fav"
            onChanged={onFavoriteChange}
          />
        </div>
      </div>
    </section>
  );
}

function AlbumCard({
  album,
  base,
  player,
  onFavoriteChange
}: {
  album: JfAlbum;
  base: string;
  player: PlayerApi;
  onFavoriteChange?: (next: boolean) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [broken, setBroken] = useState(false);
  const cover = !broken && album.imageTag ? jfCover(album.id, album.imageTag, 400) : "";
  const href = `${base}/jellyfin?album=${encodeURIComponent(album.id)}`;

  async function play(e: MouseEvent) {
    e.stopPropagation();
    if (busy) return;
    setBusy(true);
    try {
      const detail = await api.jellyfinAlbum(album.id);
      if (!detail.tracks.length) {
        toast("这张专辑没有可播放的曲目");
        return;
      }
      playTracks(detail.tracks, 0, player);
    } catch (err) {
      toast.error("无法播放专辑", { description: errText(err) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <article className="album-card group">
      <div
        className={"album-art cursor-pointer" + (cover ? "" : " no-art")}
        role="link"
        tabIndex={0}
        aria-label={`打开专辑 ${album.name}`}
        onClick={(e) => {
          e.currentTarget.style.viewTransitionName = "shared-cover";
          go(href);
        }}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget) return;
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            e.currentTarget.style.viewTransitionName = "shared-cover";
            go(href);
          }
        }}
      >
        {cover ? (
          <img src={cover} alt={`${album.name} 封面`} loading="lazy" onError={() => setBroken(true)} />
        ) : (
          <span className="album-art-fallback" aria-hidden>
            ♪
          </span>
        )}
        <button
          type="button"
          className="shelf-play"
          onClick={(e) => void play(e)}
          aria-label={`播放专辑 ${album.name}`}
          aria-busy={busy}
          title="播放专辑"
        >
          {busy ? "…" : "▶"}
        </button>
        <FavoriteButton
          id={album.id}
          favorite={album.favorite}
          title={album.name}
          className="jf-card-fav"
          onChanged={onFavoriteChange}
        />
      </div>
      <div className="album-info cursor-pointer" onClick={() => go(href)}>
        <h2 className="album-title" title={album.name}>
          {album.name}
        </h2>
        <div className="album-artist" title={album.artist}>
          {album.artist || "未知艺人"}
        </div>
        <div className="album-facts">
          {album.year ? <span className="chip">{album.year}</span> : null}
          {album.trackCount ? <span className="chip">{album.trackCount} 首</span> : null}
        </div>
      </div>
    </article>
  );
}

function PlaylistCard({
  playlist,
  base,
  player,
  onFavoriteChange
}: {
  playlist: JfPlaylist;
  base: string;
  player: PlayerApi;
  onFavoriteChange?: (next: boolean) => void;
}) {
  const [broken, setBroken] = useState(false);
  const [busy, setBusy] = useState(false);
  const cover = !broken && playlist.imageTag ? jfCover(playlist.id, playlist.imageTag, 400) : "";
  const href = `${base}/jellyfin?playlist=${encodeURIComponent(playlist.id)}`;

  async function play(e: MouseEvent) {
    e.stopPropagation();
    if (busy) return;
    setBusy(true);
    try {
      const detail = await api.jellyfinPlaylist(playlist.id);
      if (!detail.tracks.length) {
        toast("这个播放列表没有可播放的曲目");
        return;
      }
      playTracks(detail.tracks, 0, player);
    } catch (err) {
      toast.error("无法播放播放列表", { description: errText(err) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <article className="album-card group">
      <div
        className={"album-art cursor-pointer" + (cover ? "" : " no-art")}
        role="link"
        tabIndex={0}
        aria-label={`打开播放列表 ${playlist.name}`}
        onClick={(e) => {
          e.currentTarget.style.viewTransitionName = "shared-cover";
          go(href);
        }}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget) return;
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            e.currentTarget.style.viewTransitionName = "shared-cover";
            go(href);
          }
        }}
      >
        {cover ? (
          <img src={cover} alt={`${playlist.name} 封面`} loading="lazy" onError={() => setBroken(true)} />
        ) : (
          <span className="album-art-fallback" aria-hidden>
            ♪
          </span>
        )}
        <button
          type="button"
          className="shelf-play"
          onClick={(e) => void play(e)}
          aria-label={`播放播放列表 ${playlist.name}`}
          aria-busy={busy}
          title="播放播放列表"
        >
          {busy ? "…" : "▶"}
        </button>
        <FavoriteButton
          id={playlist.id}
          favorite={playlist.favorite}
          title={playlist.name}
          className="jf-card-fav"
          onChanged={onFavoriteChange}
        />
      </div>
      <div className="album-info cursor-pointer" onClick={() => go(href)}>
        <h2 className="album-title" title={playlist.name}>
          {playlist.name}
        </h2>
        <div className="album-artist">Jellyfin 播放列表</div>
        <div className="album-facts">
          {playlist.trackCount ? <span className="chip">{playlist.trackCount} 首</span> : null}
        </div>
      </div>
    </article>
  );
}

function ArtistCard({ artist, base }: { artist: JfArtist; base: string }) {
  const [broken, setBroken] = useState(false);
  const cover = !broken && artist.imageTag ? jfCover(artist.id, artist.imageTag, 300) : "";
  const href = `${base}/jellyfin?artist=${encodeURIComponent(artist.id)}`;
  const facts = [
    artist.albumCount !== null ? `${artist.albumCount} 张专辑` : null,
    artist.songCount !== null ? `${artist.songCount} 首歌曲` : null
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <article className="jf-artist-card">
      <div
        className="jf-artist-art cursor-pointer"
        role="link"
        tabIndex={0}
        aria-label={`打开艺人 ${artist.name}`}
        onClick={() => go(href)}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget) return;
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            go(href);
          }
        }}
      >
        {cover ? (
          <img src={cover} alt={`${artist.name} 头像`} loading="lazy" decoding="async" onError={() => setBroken(true)} />
        ) : (
          <span className="jf-artist-initial" aria-hidden>
            {(artist.name || "♪").slice(0, 1).toUpperCase()}
          </span>
        )}
      </div>
      <div className="w-full min-w-0 cursor-pointer" onClick={() => go(href)}>
        <div className="album-title" title={artist.name}>
          {artist.name}
        </div>
        <div className="album-artist">{facts || "—"}</div>
      </div>
    </article>
  );
}

function PlaylistPlusIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M4 6h10M4 12h10M4 18h7" />
      <path d="M17 13v6M14 16h6" />
    </svg>
  );
}

function PlaylistDialog({
  trackIds,
  label,
  onClose,
  onDone
}: {
  trackIds: string[];
  label?: string;
  onClose: () => void;
  onDone?: (playlistId: string) => void;
}) {
  const hasTracks = trackIds.length > 0;
  const [playlists, setPlaylists] = useState<JfPlaylist[] | null>(hasTracks ? null : []);
  const [loading, setLoading] = useState(hasTracks);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    if (!hasTracks) return;
    let cancelled = false;
    api
      .jellyfinPlaylists({ offset: 0, limit: 100, sort: "name", refresh: true })
      .then((page) => {
        if (!cancelled) setPlaylists(page.items);
      })
      .catch((e) => {
        if (!cancelled) {
          setError(errText(e));
          setPlaylists([]);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [hasTracks]);

  async function addTo(playlist: JfPlaylist) {
    if (busyId || creating) return;
    setBusyId(playlist.id);
    try {
      await api.jellyfinPlaylistAdd(playlist.id, trackIds);
      toast.success(`已加入「${playlist.name}」`, {
        description: hasTracks ? `${trackIds.length} 首曲目` : undefined
      });
      invalidatePlaylistCache();
      onDone?.(playlist.id);
      onClose();
    } catch (e) {
      toast.error("加入播放列表失败", { description: errText(e) });
    } finally {
      setBusyId(null);
    }
  }

  async function create() {
    const trimmed = name.trim();
    if (!trimmed || creating || busyId) return;
    setCreating(true);
    try {
      const created = await api.jellyfinPlaylistCreate(trimmed, trackIds);
      toast.success(hasTracks ? `已新建「${created.name}」并加入` : `已新建「${created.name}」`, {
        description: hasTracks ? `${trackIds.length} 首曲目` : "可以从歌曲或专辑里继续加入曲目"
      });
      invalidatePlaylistCache();
      onDone?.(created.id);
      onClose();
    } catch (e) {
      toast.error("新建播放列表失败", { description: errText(e) });
    } finally {
      setCreating(false);
    }
  }

  return (
    <GlassDialog open onOpenChange={(next: boolean) => !next && onClose()}>
      <GlassDialogContent
        tint={0.78}
        blur={14}
        dim={0.5}
        optics={{
          tintColor: "#0a0908",
          dark: { tint: 0.78, tintColor: "#0a0908", borderColor: "#ffffff", borderAlpha: 0.16 }
        }}
        className="playlist-dialog !w-[min(92vw,440px)] !p-0"
      >
        <div className="playlist-dialog-body">
          <div>
            <div className="playlist-dialog-eyebrow">{hasTracks ? "ADD TO PLAYLIST" : "NEW PLAYLIST"}</div>
            <GlassDialogTitle className="playlist-dialog-title">{hasTracks ? "加入播放列表" : "新建播放列表"}</GlassDialogTitle>
            <GlassDialogDescription className="playlist-dialog-desc">
              {hasTracks
                ? `${label ? `「${label}」` : `${trackIds.length} 首曲目`} · 选择已有播放列表，或新建一个`
                : "给新播放列表起个名字，稍后可以把歌曲或整张专辑加进来。"}
            </GlassDialogDescription>
          </div>

          {hasTracks && (
            <div className="playlist-dialog-list" role="list">
              {loading ? (
                <div className="playlist-dialog-empty">读取播放列表…</div>
              ) : error ? (
                <div className="playlist-dialog-empty">{error}</div>
              ) : playlists && playlists.length > 0 ? (
                playlists.map((playlist) => (
                  <button
                    key={playlist.id}
                    type="button"
                    className="playlist-pick-row"
                    disabled={Boolean(busyId) || creating}
                    onClick={() => void addTo(playlist)}
                  >
                    <span className="playlist-pick-icon" aria-hidden>
                      ♪
                    </span>
                    <span className="min-w-0 flex-1 text-left">
                      <span className="playlist-pick-name">{playlist.name}</span>
                      <span className="playlist-pick-meta">
                        {playlist.trackCount !== null ? `${playlist.trackCount} 首` : "播放列表"}
                        {playlist.favorite ? " · 已收藏" : ""}
                      </span>
                    </span>
                    <span className="playlist-pick-action">{busyId === playlist.id ? "加入中…" : "加入"}</span>
                  </button>
                ))
              ) : (
                <div className="playlist-dialog-empty">还没有播放列表，在下面新建一个。</div>
              )}
            </div>
          )}

          <form
            className="playlist-create"
            onSubmit={(e) => {
              e.preventDefault();
              void create();
            }}
          >
            <div className="playlist-create-label">{hasTracks ? "或者新建播放列表" : "播放列表名称"}</div>
            <div className="playlist-create-row">
              <GlassInput
                className="!w-full min-w-0 flex-1 text-[var(--fg)]"
                blur={8}
                optics={{
                  tintColor: "#0a0908",
                  dark: { tint: 0.6, tintColor: "#0a0908", borderColor: "#ffffff", borderAlpha: 0.16 }
                }}
                value={name}
                onValueChange={setName}
                placeholder="例如：夜跑歌单"
                aria-label="新播放列表名称"
                maxLength={120}
                autoFocus={!hasTracks}
                clearLabel="清除名称"
              />
              <GlassButton
                type="submit"
                size="sm"
                material="tinted"
                className="h-10 shrink-0 accent-solid px-4 text-white"
                disabled={!name.trim() || creating || Boolean(busyId)}
              >
                {creating ? "创建中…" : hasTracks ? "新建并加入" : "新建"}
              </GlassButton>
            </div>
          </form>

          <div className="playlist-dialog-foot">
            <GlassButton size="sm" className="h-9 px-4" onClick={onClose}>
              关闭
            </GlassButton>
          </div>
        </div>
      </GlassDialogContent>
    </GlassDialog>
  );
}

function TrackRow({
  track,
  index,
  player,
  sub,
  fallbackTag,
  onPlay,
  onFavoriteChange,
  onAddedToPlaylist
}: {
  track: JfTrack;
  index: number;
  player: PlayerApi;
  sub?: string;
  fallbackTag?: string | null;
  onPlay: () => void;
  onFavoriteChange?: (next: boolean) => void;
  onAddedToPlaylist?: (playlistId: string) => void;
}) {
  const key = "jf:" + track.id;
  const active = player.current?.key === key;
  const playing = active && player.playing;
  const [brokenArt, setBrokenArt] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const tag = track.imageTag || fallbackTag || null;
  const art = !brokenArt && tag ? jfCover(track.albumId || track.id, tag, 100) : "";
  const no = track.indexNumber ?? index + 1;

  function activate() {
    if (active) player.toggle();
    else onPlay();
  }

  return (
    <>
      <div className={"jf-track" + (active ? " is-active" : "") + (playing ? " is-playing" : "")} onClick={activate}>
        <span className="jf-track-no">
          {playing ? (
            <span className="jf-bars" aria-label="正在播放">
              <i />
              <i />
              <i />
            </span>
          ) : (
            no
          )}
        </span>
        <span className="jf-track-art">
          {art ? (
            <img src={art} alt="" loading="lazy" decoding="async" onError={() => setBrokenArt(true)} />
          ) : (
            <span aria-hidden>♪</span>
          )}
        </span>
        <span className="min-w-0">
          <span className="jf-track-name block" title={track.name}>
            {track.name}
          </span>
          {sub ? (
            <span className="jf-track-sub block" title={sub}>
              {sub}
            </span>
          ) : null}
        </span>
        <span className="jf-track-dur">{fmtDuration(track.durationMs)}</span>
        <button
          type="button"
          className="jf-track-add"
          aria-label={`加入播放列表：${track.name}`}
          title="加入播放列表"
          onClick={(e) => {
            e.stopPropagation();
            setPickerOpen(true);
          }}
        >
          <PlaylistPlusIcon />
        </button>
        <FavoriteButton
          id={track.id}
          favorite={track.favorite}
          title={track.name}
          className="jf-track-fav"
          onChanged={onFavoriteChange}
        />
        <button
          type="button"
          className="jf-track-play"
          aria-label={`${playing ? "暂停" : "播放"} ${track.name}`}
          onClick={(e) => {
            e.stopPropagation();
            activate();
          }}
        >
          {playing ? "⏸" : "▶"}
        </button>
      </div>
      {pickerOpen && (
        <PlaylistDialog
          trackIds={[track.id]}
          label={track.name}
          onClose={() => setPickerOpen(false)}
          onDone={onAddedToPlaylist}
        />
      )}
    </>
  );
}

function LoadMore({
  shown,
  total,
  loading,
  onClick
}: {
  shown: number;
  total: number;
  loading: boolean;
  onClick: () => void;
}) {
  return (
    <div className="mt-6 flex justify-center">
      <GlassButton size="md" onClick={onClick} disabled={loading}>
        {loading ? "加载中…" : `加载更多（${shown}/${total}）`}
      </GlassButton>
    </div>
  );
}

function AlbumSkeleton() {
  return (
    <div className="album-grid" aria-hidden>
      {Array.from({ length: 12 }, (_, i) => (
        <div key={i}>
          <span className="skeleton-art" />
          <span className="skeleton-line" />
          <span className="skeleton-line short" />
        </div>
      ))}
    </div>
  );
}

function ArtistSkeleton() {
  return (
    <div className="jf-artist-grid" aria-hidden>
      {Array.from({ length: 12 }, (_, i) => (
        <div key={i} className="jf-artist-card">
          <span className="skeleton-art jf-skeleton-round" />
          <span className="skeleton-line" />
          <span className="skeleton-line short" />
        </div>
      ))}
    </div>
  );
}

function TrackSkeleton({ rows = 8 }: { rows?: number }) {
  return (
    <div className="jf-tracklist" aria-hidden>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="jf-track jf-track-skeleton">
          <span className="skeleton-line" />
          <span className="skeleton-art jf-skeleton-thumb" />
          <span className="min-w-0">
            <span className="skeleton-line" />
            <span className="skeleton-line short" />
          </span>
          <span className="skeleton-line short" />
          <span />
        </div>
      ))}
    </div>
  );
}

function DetailSkeleton({ artist = false }: { artist?: boolean }) {
  return (
    <div className="jf-detail-hero jf-detail-skeleton" aria-hidden>
      <div className="jf-detail-head">
        <span className={"skeleton-art" + (artist ? " jf-skeleton-round" : "")} />
        <div className="min-w-0">
          <span className="skeleton-line short" />
          <span className="skeleton-line jf-skeleton-title" />
          <span className="skeleton-line short" />
          <span className="skeleton-line" />
        </div>
      </div>
    </div>
  );
}
