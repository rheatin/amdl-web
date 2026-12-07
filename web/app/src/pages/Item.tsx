import { useState } from "react";
import { GlassActionButton } from "../components/liquid-glass/glass-action-button";
import type { Boot } from "../boot";
import { api, artUrl, fmtDuration } from "../api";
import type { ItemTrack } from "../types";
import { GlassButton } from "../components/liquid-glass/glass-button";
import { toast } from "../shell/Toaster";
import { go } from "../nav";
import { Nav } from "../shell/Nav";
import { Toaster } from "../shell/Toaster";
import { usePlayer } from "../player/Player";
import { Panel } from "../shell/Panel";

type ItemBoot = Extract<Boot, { path: "item" }>;
const KIND_LABEL: Record<string, string> = { album: "专辑", playlist: "播放列表", song: "单曲", artist: "艺人", "music-video": "音乐视频" };

export function Item({ boot }: { boot: ItemBoot }) {
  const d = boot.detail;
  const player = usePlayer();

  async function download(body: Record<string, unknown>, label: string) {
    try {
      const { job } = await api.createJob(body);
      toast.success(`已加入队列 #${job.id}`, { description: label });
      window.setTimeout(() => go(`${boot.base}/jobs?job=${job.id}`), 400);
    } catch (e) {
      toast.error("加入队列失败", { description: (e as Error).message });
    }
  }

  async function downloadAll(): Promise<void> {
    if (!d) return;
    const codec = d.kind === "music-video" ? "mv" : "alac";
    const body: Record<string, unknown> = {
      url: d.url,
      codec,
      meta: {
        title: d.name,
        artistName: d.artistName,
        albumName: d.kind === "album" ? d.name : "",
        artwork: d.artwork,
        expectedTracks: d.trackCount
      }
    };
    if (boot.region) body.region = boot.region;
    const { job } = await api.createJob(body);
    toast.success(`已加入队列 #${job.id}`, { description: d.name });
    window.setTimeout(() => go(`${boot.base}/jobs?job=${job.id}`), 800);
  }

  function downloadTrack(t: ItemTrack) {
    if (!d) return;
    void download(
      {
        url: t.url,
        codec: "alac",
        ...(boot.region ? { region: boot.region } : {}),
        meta: {
          title: t.name,
          artistName: t.artistName,
          albumName: d.kind === "album" ? d.name : t.albumName || "",
          artwork: d.artwork,
          durationMs: t.durationMs
        }
      },
      t.name
    );
  }

  function preview(t: ItemTrack) {
    if (!t.previewUrl) return;
    player.play(
      [{ key: t.id, preview: true, url: t.previewUrl, song: t.name, artist: t.artistName, album: d?.name, artwork: artUrl(d?.artwork, 160) }],
      0
    );
  }

  return (
    <div className="shell">
      <Nav base={boot.base} user={boot.user || ""} current="discover" />
      <main className="page">
        {boot.error ? (
          <Panel className="p-8 text-[14px] text-red-300">取不到这条记录：{boot.error}</Panel>
        ) : !d ? (
          <Panel className="p-8 text-[14px] text-[var(--muted)]">这条记录不存在，或者当前商店没有它。</Panel>
        ) : (
          <>
            <Panel className="mb-7 overflow-hidden">
              <div className="item-hero">
                {d.artwork ? <img src={artUrl(d.artwork, 600)} alt={`${d.name} 封面`} className="item-art" /> : <div className="item-art no-art">♪</div>}
                <div className="min-w-0">
                  <div className="label">{KIND_LABEL[d.kind] || d.kind}</div>
                  <h1 className="item-title">{d.name}</h1>
                  <div className="item-artist">{d.artistName}</div>
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {d.releaseDate?.slice(0, 4) && <span className="chip">{d.releaseDate.slice(0, 4)}</span>}
                    {!!d.trackCount && <span className="chip">{d.trackCount} 首</span>}
                    {(d.genreNames || []).slice(0, 2).map((g) => <span key={g} className="chip">{g}</span>)}
                    <span className="chip">{boot.regionName}</span>
                  </div>
                  {d.description && <p className="mt-4 max-w-3xl text-[13px] leading-6 text-[var(--muted)]">{d.description}</p>}
                  {(d.kind === "album" || d.kind === "playlist" || d.kind === "song" || d.kind === "music-video") && d.url && (
                    <GlassActionButton
                      size="lg"
                      material="tinted"
                      className="mt-5 bg-sky-500 text-white"
                      pendingLabel="加入中"
                      successLabel="已加入"
                      onAction={downloadAll}
                      onActionError={(e) => toast.error("加入队列失败", { description: (e as Error).message })}
                    >
                      下载
                    </GlassActionButton>
                  )}
                </div>
              </div>
            </Panel>

            {(d.tracks.length > 0 || d.kind === "album" || d.kind === "playlist") && (
            <Panel className="mb-7 p-5 sm:p-6">
              <div className="mb-4 flex items-center justify-between">
                <h2 className="text-[15px] font-semibold">曲目</h2>
                <span className="text-[12px] text-[var(--muted)]">
                  {d.tracks.length} 首{d.tracks.length > 0 ? ` · ${fmtDuration(d.tracks.reduce((a, t) => a + (t.durationMs || 0), 0))}` : ""}
                </span>
              </div>
              {d.tracks.length === 0 && (d.kind === "album" || d.kind === "playlist") ? (
                <p className="text-[13px] text-[var(--muted)]">目录没有返回这张的曲目列表（可能是版权限制或地区差异）。</p>
              ) : (
                <ul className="tracklist">
                  {d.tracks.map((t, i) => (
                    <li key={t.id}>
                      <span className="tr-no">{t.trackNo || String(i + 1).padStart(2, "0")}</span>
                      <span className="tr-main">
                        <span className="tr-name">{t.name}</span>
                        <span className="tr-sub">
                          {t.artistName !== d.artistName ? t.artistName : ""}
                          {t.hasTimeSyncedLyrics ? <span className="chip ml-2">逐字歌词</span> : t.hasLyrics ? <span className="chip ml-2">歌词</span> : null}
                        </span>
                      </span>
                      <span className="tr-dur">{fmtDuration(t.durationMs)}</span>
                      <span className="flex items-center gap-1">
                        {t.previewUrl && (
                          <GlassButton size="sm" className="h-8 px-3 text-[12px]" onClick={() => preview(t)}>
                            试听
                          </GlassButton>
                        )}
                        {t.url && (
                          <GlassButton size="sm" className="h-8 px-3 text-[12px]" onClick={() => downloadTrack(t)}>
                            下载
                          </GlassButton>
                        )}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
            )}

            <div className="flex flex-wrap items-center gap-3">
              <GlassButton size="sm" onClick={() => go(boot.base || "/")}>← 返回发现</GlassButton>
              {d.url && (
                <GlassButton size="sm" asChild>
                  <a href={d.url} target="_blank" rel="noreferrer">在 Apple Music 打开</a>
                </GlassButton>
              )}
            </div>
          </>
        )}
        <Toaster />
      </main>
    </div>
  );
}
