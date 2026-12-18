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
import { usePlayer } from "../player/Player";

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

type Sort = "recent" | "album" | "artist";

export function Library({ boot }: { boot: LibraryBoot }) {
  const [sort, setSort] = useState<Sort>("recent");
  const groups = useMemo(() => {
    const list = groupTracks(boot.tracks);
    if (sort === "album") return list.sort((a, b) => a.album.localeCompare(b.album, "zh"));
    if (sort === "artist") return list.sort((a, b) => a.artist.localeCompare(b.artist, "zh"));
    return list;
  }, [boot.tracks, sort]);
  const [filter, setFilter] = useState("");
  const player = usePlayer();
  const artists = new Set(boot.tracks.map((t) => (t.artist || "").trim()).filter(Boolean)).size;
  const totalBytes = boot.tracks.reduce((sum, t) => sum + (t.size || 0), 0);

  const visible = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return groups;
    return groups.filter((g) => g.album.toLowerCase().includes(q) || g.artist.toLowerCase().includes(q) || g.tracks.some((t) => t.song.toLowerCase().includes(q)));
  }, [groups, filter]);

  function playGroup(group: Group, at = 0) {
    player.play(
      group.tracks.map((t) => ({
        key: t.path,
        path: t.path,
        song: t.song,
        artist: t.artist,
        album: t.album,
        artwork: coverUrl(t.artwork || group.artwork, 300)
      })),
      at
    );
  }

  return (
    <div className="shell">
      <Nav base={boot.base} user={boot.user || ""} current="library" />
      <main className="page">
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
              <GlassMenuTrigger className="library-sort-trigger h-11 shrink-0 px-4 text-[12px]">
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
              <AlbumCard key={g.key} group={g} base={boot.base} onPlay={(at) => playGroup(g, at)} player={player} />
            ))}
          </div>
        )}
        <Toaster />
      </main>
    </div>
  );
}

function AlbumCard({ group, base, onPlay, player }: { group: Group; base: string; onPlay: (at: number) => void; player: ReturnType<typeof usePlayer> }) {
  const [open, setOpen] = useState(false);
  const [broken, setBroken] = useState(false);
  const cover = !broken && group.artwork ? coverUrl(group.artwork, 500) : "";
  return (
    <article className="album-card group">
      <div
        className={"album-art" + (open ? " is-open" : "") + (cover ? "" : " no-art")}
        onClick={() => setOpen((v) => !v)}
        role="button"
        tabIndex={0}
        aria-expanded={open}
        aria-label={`${open ? "收起" : "展开"} ${group.album} 的曲目`}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget) return;
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            setOpen((v) => !v);
          }
        }}
      >
        {cover ? (
          <img src={cover} alt={`${group.album} 封面`} loading="lazy" onError={() => setBroken(true)} />
        ) : (
          <span className="album-art-fallback" aria-hidden>♪</span>
        )}
        {group.tracks.length > 1 && <span className="album-count">{group.tracks.length}</span>}
        <div className="album-panel">
          <ul>
            {group.tracks.map((t, i) => {
              const active = player.current?.path === t.path;
              return (
                <li key={t.path}>
                  <button
                    className={"play-track" + (active && player.playing ? " is-playing" : "")}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (active) player.toggle();
                      else onPlay(i);
                    }}
                    aria-label={`${active && player.playing ? "暂停" : "播放"} ${t.song}`}
                  >
                    {active && player.playing ? "⏸" : "▶"}
                  </button>
                  <span className="ellipsis">{t.song}</span>
                  <span className="num">{fmtDuration(t.durationMs)}</span>
                  <a
                    className="track-dl"
                    href={trackDownloadHref(t)}
                    onClick={(e) => e.stopPropagation()}
                    aria-label={`下载 ${t.song} 到本机`}
                    title="下载到本机"
                  >↓</a>
                </li>
              );
            })}
          </ul>
        </div>
      </div>
      <div className="album-info">
        <h2 className="album-title" title={group.album}>{group.album}</h2>
        <div className="album-artist" title={group.artist}>{group.artist}</div>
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
