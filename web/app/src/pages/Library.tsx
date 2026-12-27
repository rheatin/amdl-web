import { useMemo, useState } from "react";
import type { Boot } from "../boot";
import { coverUrl, fmtBytes, fmtDuration } from "../api";
import type { Track } from "../types";
import { GlassButton } from "../components/liquid-glass/glass-button";
import { GlassInput } from "../components/liquid-glass/glass-input";
import {
  GlassMenu,
  GlassMenuContent,
  GlassMenuRadioGroup,
  GlassMenuRadioItem,
  GlassMenuTrigger
} from "../components/liquid-glass/glass-menu";
import { Nav } from "../shell/Nav";
import { Toaster } from "../shell/Toaster";
import { usePlayer, type PlayerApi } from "../player/Player";

type LibraryBoot = Extract<Boot, { path: "library" }>;

type Group = {
  key: string;
  artist: string;
  album: string;
  rawArtist: string;
  rawAlbum: string;
  artwork: string;
  tracks: Track[];
  bytes: number;
  latest: number;
  jobIds: number[];
};

function groupTracks(tracks: Track[]): Group[] {
  const map = new Map<string, Group>();
  for (const t of tracks) {
    const rawArtist = t.artist || "";
    const rawAlbum = t.album || "";
    const artist = rawArtist || "未知艺人";
    const album = rawAlbum || "未知专辑";
    const key = `${rawArtist}\u0000${rawAlbum}`;
    let g = map.get(key);
    if (!g) {
      g = { key, artist, album, rawArtist, rawAlbum, artwork: "", tracks: [], bytes: 0, latest: 0, jobIds: [] };
      map.set(key, g);
    }
    g.tracks.push(t);
    g.bytes += t.size || 0;
    g.latest = Math.max(g.latest, t.at || 0);
    if (!g.artwork && t.artwork) g.artwork = t.artwork;
    if (t.jobId && !g.jobIds.includes(t.jobId)) g.jobIds.push(t.jobId);
  }
  return [...map.values()].sort((a, b) => b.latest - a.latest);
}

function trackDownloadHref(t: Track): string {
  return `/api/library/track?${new URLSearchParams({ path: t.path }).toString()}`;
}

function albumDownloadHref(group: Group): string {
  return `/api/library/album?${new URLSearchParams({ artist: group.rawArtist, album: group.rawAlbum }).toString()}`;
}

function albumHref(base: string, group: Group): string {
  return `${base}/library?${new URLSearchParams({ artist: group.rawArtist, album: group.rawAlbum }).toString()}`;
}

type Sort = "recent" | "album" | "artist";

export function Library({ boot }: { boot: LibraryBoot }) {
  const [sort, setSort] = useState<Sort>("recent");
  const rawGroups = useMemo(() => groupTracks(boot.tracks), [boot.tracks]);
  const groups = useMemo(() => {
    const list = [...rawGroups];
    if (sort === "album") return list.sort((a, b) => a.album.localeCompare(b.album, "zh"));
    if (sort === "artist") return list.sort((a, b) => a.artist.localeCompare(b.artist, "zh"));
    return list;
  }, [rawGroups, sort]);
  const [filter, setFilter] = useState("");
  const artists = new Set(boot.tracks.map((t) => (t.artist || "").trim()).filter(Boolean)).size;
  const totalBytes = boot.tracks.reduce((sum, t) => sum + (t.size || 0), 0);
  const params = new URLSearchParams(window.location.search);
  const detailAlbum = params.get("album");
  const detailArtist = params.get("artist");
  const isDetail = detailAlbum !== null && detailArtist !== null;
  const detailGroup = isDetail
    ? rawGroups.find((g) => g.rawAlbum === detailAlbum && g.rawArtist === detailArtist) ?? null
    : null;

  const visible = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return groups;
    return groups.filter((g) => g.album.toLowerCase().includes(q) || g.artist.toLowerCase().includes(q) || g.tracks.some((t) => t.song.toLowerCase().includes(q)));
  }, [groups, filter]);

  return (
    <div className="shell">
      <Nav base={boot.base} user={boot.user || ""} current="library" />
      <main className="page">
        {isDetail ? (
          detailGroup ? (
            <LocalAlbumDetail boot={boot} group={detailGroup} />
          ) : (
            <div className="empty-state empty-state-error">
              音乐库里没有找到这张专辑。
              <div className="mt-4 flex justify-center">
                <a className="jf-detail-back" href={`${boot.base}/library`}>返回音乐库</a>
              </div>
            </div>
          )
        ) : (
          <>
        <header className="library-hero">
          <div className="library-hero-top">
            <div className="min-w-0">
              <div className="library-hero-eyebrow">LOCAL COLLECTION</div>
              <h1>音乐库</h1>
              <p className="library-hero-sub">已下载的音乐，随时试听或带回本机。</p>
              <p className="library-hero-path" title={`音乐库目录：${boot.musicDir}`}>
                <svg viewBox="0 0 24 24" className="h-3.5 w-3.5 fill-none stroke-current stroke-[1.8]" aria-hidden>
                  <path d="M3.5 7.5A2 2 0 0 1 5.5 5.5h4.1l2 2h6.9a2 2 0 0 1 2 2v7.5a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2Z" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                <span>{boot.musicDir}</span>
              </p>
            </div>
            <dl className="library-hero-stats" aria-label="音乐库统计">
              <div><dt>曲目</dt><dd>{boot.tracks.length}</dd></div>
              <div><dt>专辑</dt><dd>{groups.length}</dd></div>
              <div><dt>艺人</dt><dd>{artists}</dd></div>
              <div><dt>容量</dt><dd>{totalBytes > 0 ? fmtBytes(totalBytes) : "0 MB"}</dd></div>
            </dl>
          </div>
          <div className="library-hero-tools">
            <div className="library-hero-search">
              <GlassInput size="lg" className="w-full" value={filter} onValueChange={setFilter} placeholder="筛选歌名 / 艺人 / 专辑…" />
            </div>
            <GlassMenu>
              <GlassMenuTrigger className="library-sort-trigger h-10 shrink-0 px-4 text-[12px]">
                排序<span className="hidden sm:inline"> · {sort === "recent" ? "最近" : sort === "album" ? "专辑" : "艺人"}</span>
              </GlassMenuTrigger>
              <GlassMenuContent align="end">
                <GlassMenuRadioGroup value={sort} onValueChange={(v) => setSort(v as Sort)}>
                  <GlassMenuRadioItem value="recent">最近添加</GlassMenuRadioItem>
                  <GlassMenuRadioItem value="album">按专辑名</GlassMenuRadioItem>
                  <GlassMenuRadioItem value="artist">按艺人</GlassMenuRadioItem>
                </GlassMenuRadioGroup>
              </GlassMenuContent>
            </GlassMenu>
          </div>
        </header>


        <div className="library-section-head">
          <h2>全部专辑</h2>
          <span>{visible.length} 张</span>
        </div>

        {visible.length === 0 ? (
          <div className="empty-state">
            {groups.length === 0 ? "音乐库还是空的。下载完成的专辑会自动出现在这里。" : "没有匹配的专辑。"}
          </div>
        ) : (
          <div className="album-grid">
            {visible.map((g) => (
              <AlbumCard key={g.key} group={g} base={boot.base} />
            ))}
          </div>
        )}
          </>
        )}
        <Toaster />
      </main>
    </div>
  );
}

function AlbumCard({ group, base }: { group: Group; base: string }) {
  const [broken, setBroken] = useState(false);
  const cover = !broken && group.artwork ? coverUrl(group.artwork, 500) : "";
  const href = albumHref(base, group);
  return (
    <article className="album-card group">
      <a
        className={"album-art" + (cover ? "" : " no-art")}
        href={href}
        aria-label={`打开专辑 ${group.album}`}
      >
        {cover ? (
          <img src={cover} alt={`${group.album} 封面`} loading="lazy" onError={() => setBroken(true)} />
        ) : (
          <span className="album-art-fallback" aria-hidden>♪</span>
        )}
        {group.tracks.length > 1 && <span className="album-count">{group.tracks.length}</span>}
      </a>
      <div className="album-info">
        <h2 className="album-title" title={group.album}>
          <a href={href}>{group.album}</a>
        </h2>
        <div className="album-artist" title={group.artist}>
          <a href={href}>{group.artist}</a>
        </div>
        <div className="album-facts">
          {group.bytes > 0 && <span className="chip">{fmtBytes(group.bytes)}</span>}
          <a className="chip album-download" href={albumDownloadHref(group)} title="下载整张专辑到本机">
            ↓ 下载专辑
          </a>
          {group.jobIds.length > 0 && (
            <a className="chip album-job" href={`${base}/jobs?job=${group.jobIds[0]}`} title={`任务 #${group.jobIds[0]}`}>#{group.jobIds[0]}</a>
          )}
        </div>
      </div>
    </article>
  );
}

function LocalAlbumDetail({ boot, group }: { boot: LibraryBoot; group: Group }) {
  const player = usePlayer();
  const [broken, setBroken] = useState(false);
  const cover = !broken && group.artwork ? coverUrl(group.artwork, 600) : "";
  const tracks = group.tracks;
  const totalMs = tracks.reduce((sum, t) => sum + (t.durationMs || 0), 0);

  function playAt(at = 0, shuffle = false) {
    const list = tracks.map((t) => ({
      key: t.path,
      path: t.path,
      song: t.song,
      artist: t.artist,
      album: t.album,
      artwork: coverUrl(t.artwork || group.artwork, 300),
      source: "library" as const,
      durationMs: t.durationMs ?? null
    }));
    if (shuffle) {
      for (let i = list.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [list[i], list[j]] = [list[j], list[i]];
      }
      player.play(list, 0);
    } else {
      player.play(list, at);
    }
  }

  return (
    <>
      <header className="jf-detail-bar">
        <div className="jf-detail-bar-left">
          <a className="jf-detail-back" href={`${boot.base}/library`}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
              <path d="M15 5l-7 7 7 7" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            音乐库
          </a>
          <span className="jf-detail-bar-kicker">LOCAL ALBUM</span>
        </div>
      </header>

      <div className="jf-detail-hero">
        <div className="jf-detail-head">
          {cover ? (
            <img
              className="jf-detail-art"
              src={cover}
              alt={`${group.album} 封面`}
              onError={() => setBroken(true)}
            />
          ) : (
            <div className="jf-detail-art no-art" aria-hidden>♪</div>
          )}
          <div className="min-w-0">
            <div className="label">本地专辑</div>
            <h2 className="item-title break-words">{group.album}</h2>
            <div className="item-artist">{group.artist}</div>
            <div className="mt-3 flex flex-wrap gap-1.5">
              <span className="chip">{tracks.length} 首</span>
              {totalMs > 0 ? <span className="chip">{fmtDuration(totalMs)}</span> : null}
              {group.bytes > 0 ? <span className="chip">{fmtBytes(group.bytes)}</span> : null}
              {group.jobIds.length > 0 ? (
                <a className="chip album-job" href={`${boot.base}/jobs?job=${group.jobIds[0]}`} title={`任务 #${group.jobIds[0]}`}>
                  #{group.jobIds[0]}
                </a>
              ) : null}
            </div>
            <div className="mt-5 flex flex-wrap items-center gap-2">
              <GlassButton
                size="lg"
                material="tinted"
                className="h-12 gap-2 accent-solid px-5 text-white"
                disabled={tracks.length === 0}
                onClick={() => playAt(0)}
              >
                播放全部
              </GlassButton>
              <GlassButton
                size="lg"
                className="h-12 gap-2 px-4 text-[var(--fg)]"
                disabled={tracks.length === 0}
                onClick={() => playAt(0, true)}
              >
                随机播放
              </GlassButton>
              <a className="jf-local-download" href={albumDownloadHref(group)} title="下载整张专辑到本机">
                ↓ 下载专辑
              </a>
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
          <div className="empty-state">这张专辑没有曲目。</div>
        ) : (
          <div className="jf-tracklist">
            {tracks.map((track, i) => (
              <LocalTrackRow
                key={track.path}
                track={track}
                index={i}
                group={group}
                player={player}
                onPlay={() => playAt(i)}
              />
            ))}
          </div>
        )}
      </section>
    </>
  );
}

function LocalTrackRow({
  track,
  index,
  group,
  player,
  onPlay
}: {
  track: Track;
  index: number;
  group: Group;
  player: PlayerApi;
  onPlay: () => void;
}) {
  const [brokenArt, setBrokenArt] = useState(false);
  const active = player.current?.path === track.path;
  const playing = active && player.playing;
  const art = !brokenArt && (track.artwork || group.artwork) ? coverUrl(track.artwork || group.artwork, 96) : "";
  return (
    <div
      className={"jf-track local-track" + (active ? " is-active" : "") + (playing ? " is-playing" : "")}
      onClick={() => {
        if (active) player.toggle();
        else onPlay();
      }}
    >
      <span className="jf-track-no">
        {playing ? (
          <span className="jf-bars" aria-label="正在播放"><i /><i /><i /></span>
        ) : (
          index + 1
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
        <span className="jf-track-name block" title={track.song}>{track.song}</span>
        {track.artist && track.artist !== group.artist ? (
          <span className="jf-track-sub block" title={track.artist}>{track.artist}</span>
        ) : null}
      </span>
      <span className="jf-track-dur">{fmtDuration(track.durationMs)}</span>
      <a
        className="jf-track-add"
        href={trackDownloadHref(track)}
        onClick={(e) => e.stopPropagation()}
        aria-label={`下载 ${track.song} 到本机`}
        title="下载到本机"
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
          <path d="M12 4v11m0 0 4-4m-4 4-4-4M5 19h14" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </a>
      <button
        type="button"
        className="jf-track-play"
        aria-label={`${playing ? "暂停" : "播放"} ${track.song}`}
        onClick={(e) => {
          e.stopPropagation();
          if (active) player.toggle();
          else onPlay();
        }}
      >
        {playing ? "⏸" : "▶"}
      </button>
    </div>
  );
}
