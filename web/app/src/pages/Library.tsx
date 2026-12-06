import { useMemo, useState } from "react";
import type { Boot } from "../boot";
import { coverUrl, fmtBytes, fmtDuration } from "../api";
import type { Track } from "../types";
import { GlassButton } from "../components/liquid-glass/glass-button";
import { Nav } from "../shell/Nav";
import { Toaster } from "../shell/Toaster";
import { usePlayer } from "../player/Player";
import { Panel } from "../shell/Panel";

type LibraryBoot = Extract<Boot, { path: "library" }>;

type Group = {
  key: string;
  artist: string;
  album: string;
  artwork: string;
  tracks: Track[];
  bytes: number;
  latest: number;
  jobIds: number[];
};

function groupTracks(tracks: Track[]): Group[] {
  const map = new Map<string, Group>();
  for (const t of tracks) {
    const artist = t.artist || "未知艺人";
    const album = t.album || "未知专辑";
    const key = `${artist}\u0000${album}`;
    let g = map.get(key);
    if (!g) {
      g = { key, artist, album, artwork: "", tracks: [], bytes: 0, latest: 0, jobIds: [] };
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

export function Library({ boot }: { boot: LibraryBoot }) {
  const groups = useMemo(() => groupTracks(boot.tracks), [boot.tracks]);
  const [filter, setFilter] = useState("");
  const player = usePlayer();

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
        <header className="mb-7">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <h1 className="text-[34px] font-semibold tracking-[-0.03em]">音乐库</h1>
              <p className="mt-1 text-[13px] text-[var(--muted)]">
                {boot.tracks.length} 首 · {groups.length} 张专辑
                <span className="ml-3 font-mono text-[11px] text-[var(--dim)]">{boot.musicDir}</span>
              </p>
            </div>
            <label className="w-full sm:w-72">
              <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="筛选歌名 / 艺人 / 专辑…" className="glass-input h-11 w-full" />
            </label>
          </div>
        </header>

        {visible.length === 0 ? (
          <Panel className="p-10 text-center text-[14px] text-[var(--muted)]">
            {groups.length === 0 ? "音乐库还是空的。下载完成的专辑会自动出现在这里。" : "没有匹配的专辑。"}
          </Panel>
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
  const cover = coverUrl(group.artwork, 500);
  const [open, setOpen] = useState(false);
  return (
    <article className="album-card group">
      <div className={"album-art" + (open ? " is-open" : "")} onClick={() => setOpen((v) => !v)}>
        {cover ? <img src={cover} alt={`${group.album} 封面`} loading="lazy" /> : <span className="grid h-full place-items-center text-3xl text-[var(--dim)]">♪</span>}
        {group.tracks.length > 1 && <span className="album-count">{group.tracks.length}</span>}
        <div className="album-panel">
          <ul>
            {group.tracks.map((t, i) => {
              const active = player.current?.path === t.path;
              return (
                <li key={t.path}>
                  <button className={"play-track" + (active && player.playing ? " is-playing" : "")} onClick={(e) => { e.stopPropagation(); onPlay(i); }} aria-label={`播放 ${t.song}`}>
                    {active && player.playing ? "⏸" : "▶"}
                  </button>
                  <span className="ellipsis">{t.song}</span>
                  <span className="num">{fmtDuration(t.durationMs)}</span>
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
          {group.jobIds.length > 0 && (
            <a className="chip" href={`${base}/jobs?job=${group.jobIds[0]}`}>#{group.jobIds[0]}</a>
          )}
        </div>
      </div>
    </article>
  );
}
