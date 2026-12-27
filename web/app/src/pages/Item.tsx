import { useEffect, useState } from "react";
import type { Boot } from "../boot";
import { api, artUrl, fmtDuration } from "../api";
import type { Format, ItemTrack } from "../types";
import { GlassButton } from "../components/liquid-glass/glass-button";
import { toast } from "../shell/Toaster";
import { go } from "../nav";
import { Nav } from "../shell/Nav";
import { Toaster } from "../shell/Toaster";
import { usePlayer } from "../player/Player";
import { openMvPreview } from "../player/MvPreview";
import { bestByCodec } from "../quality";

type ItemBoot = Extract<Boot, { path: "item" }>;
const KIND_LABEL: Record<string, string> = { album: "专辑", playlist: "播放列表", song: "单曲", artist: "艺人", "music-video": "音乐视频" };

export function Item({ boot }: { boot: ItemBoot }) {
  const d = boot.detail;
  const player = usePlayer();
  const [allBusy, setAllBusy] = useState(false);
  const [direct, setDirect] = useState(false);
  const [formats, setFormats] = useState<Format[] | undefined>();
  const [formatsLoading, setFormatsLoading] = useState(false);

  /* 详情页也从目录拿一次整张的能力：这样 ALAC / Atmos / AAC 都能在这里选，
     而不是逼用户回搜索页才能换格式。读取期间只显示默认的 ALAC。 */
  useEffect(() => {
    if (!d?.url || d.kind === "artist" || d.kind === "music-video") return;
    let alive = true;
    setFormatsLoading(true);
    api.codecs(d.url, boot.region)
      .then((j) => {
        if (alive) setFormats(j.formats);
      })
      .catch(() => {
        /* 音质是附加信息，取不到不影响下载 */
      })
      .finally(() => {
        if (alive) setFormatsLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [d?.url, d?.kind, boot.region]);

  async function download(body: Record<string, unknown>, label: string) {
    try {
      const { job } = await api.createJob(direct ? { ...body, direct: true } : body);
      toast.success(direct ? `已加入临时下载 #${job.id}` : `已加入队列 #${job.id}`, {
        description: direct ? `${label} · 下载后自动删除 NAS 临时文件` : label
      });
      window.setTimeout(() => go(`${boot.base}/jobs?job=${job.id}`), 400);
    } catch (e) {
      toast.error("加入队列失败", { description: (e as Error).message });
    }
  }

  async function downloadAll(codec: "mv" | "alac" | "atmos" | "aac"): Promise<void> {
    if (!d || allBusy) return;
    setAllBusy(true);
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
    if (direct) body.direct = true;
    try {
      const { job } = await api.createJob(body);
      toast.success(direct ? `已加入临时下载 #${job.id}` : `已加入队列 #${job.id}`, {
        description: direct ? `${d.name} · 下载后自动删除 NAS 临时文件` : d.name
      });
      window.setTimeout(() => go(`${boot.base}/jobs?job=${job.id}`), 800);
    } catch (e) {
      toast.error("加入队列失败", { description: (e as Error).message });
    } finally {
      setAllBusy(false);
    }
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
    if (player.current?.key === t.id) {
      player.toggle();
      return;
    }
    player.play(
      [{ key: t.id, preview: true, url: t.previewUrl, song: t.name, artist: t.artistName, album: d?.name, artwork: artUrl(d?.artwork, 160) }],
      0
    );
  }

  const best = bestByCodec(formats);
  const choices =
    d?.kind === "music-video"
      ? [{ codec: "mv" as const, label: "下载 MV", aria: "下载音乐视频", spec: "" }]
      : [
          {
            codec: "alac" as const,
            label:
              d?.kind === "album" ? "下载整张 · ALAC" : d?.kind === "playlist" ? "下载播放列表 · ALAC" : "下载 · ALAC",
            aria: d?.kind === "album" ? "下载整张专辑" : d?.kind === "playlist" ? "下载播放列表" : "下载这首歌",
            spec: best.alac?.short || ""
          },
          ...(best.atmos ? [{ codec: "atmos" as const, label: "Atmos", aria: "下载 Dolby Atmos", spec: best.atmos.short || "" }] : []),
          ...(best.aac
            ? [{
                codec: "aac" as const,
                label: best.aac.codec === "he-aac" ? "HE-AAC" : "AAC",
                aria: "下载 AAC",
                spec: best.aac.short || ""
              }]
            : [])
        ];

  return (
    <div className="shell">
      <Nav base={boot.base} user={boot.user || ""} current="discover" />
      <main className="page item-page">
        {d?.artwork && (
          <div
            className="item-ambient"
            aria-hidden
            style={{
              backgroundImage: `linear-gradient(180deg, rgba(10, 9, 8, 0.28), rgba(10, 9, 8, 0.92) 80%), url("${artUrl(d.artwork, 600)}")`
            }}
          />
        )}
        <button
          type="button"
          onClick={() => go(boot.base || "/")}
          className="item-back"
        >
          <svg viewBox="0 0 24 24" className="h-4 w-4 fill-none stroke-current stroke-2" aria-hidden>
            <path d="M19 12H5m6-6-6 6 6 6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          返回发现
        </button>
        {boot.error ? (
          <div className="empty-state empty-state-error">取不到这条记录：{boot.error}</div>
        ) : !d ? (
          <div className="empty-state">这条记录不存在，或者当前商店没有它。</div>
        ) : (
          <>
            <div className="item-hero">
                {d.artwork ? (
                  <img
                    src={artUrl(d.artwork, 600)}
                    alt={`${d.name} 封面`}
                    className="item-art"
                    style={{ viewTransitionName: "shared-cover" }}
                  />
                ) : (
                  <div className="item-art no-art" style={{ viewTransitionName: "shared-cover" }}>♪</div>
                )}
                <div className="min-w-0">
                  <div className="label">{KIND_LABEL[d.kind] || d.kind}</div>
                  <h1 className="item-title">{d.name}</h1>
                  <div className="item-artist">{d.artistName}</div>
                  <div className="item-chips">
                    {d.releaseDate?.slice(0, 4) && <span className="chip">{d.releaseDate.slice(0, 4)}</span>}
                    {!!d.trackCount && <span className="chip">{d.trackCount} 首</span>}
                    {(d.genreNames || []).slice(0, 2).map((g) => <span key={g} className="chip">{g}</span>)}
                    <span className="chip">{boot.regionName}</span>
                    {boot.libraryCount > 0 && (
                      <a className="chip ok item-source" href={`${boot.base}/library`} title="打开音乐库">
                        已在音乐库{boot.libraryCount > 1 ? ` · ${boot.libraryCount} 首` : ""}
                      </a>
                    )}
                    {d.url && (
                      <a className="chip item-source" href={d.url} target="_blank" rel="noreferrer">
                        在 Apple Music 打开 ↗
                      </a>
                    )}
                  </div>
                  {d.description && <p className="item-description">{d.description}</p>}
                  {(d.kind === "album" || d.kind === "playlist" || d.kind === "song" || d.kind === "music-video") && d.url && (
                    <div className="item-actions">
                      {d.kind === "music-video" && d.previewUrl && (
                        <GlassButton
                          size="lg"
                          className="h-12 gap-2 px-5 text-[var(--fg)]"
                          onClick={() =>
                            openMvPreview({
                              id: d.id,
                              title: d.name,
                              artist: d.artistName,
                              artwork: d.artwork,
                              url: d.previewUrl as string
                            })
                          }
                        >
                          <svg viewBox="0 0 24 24" className="h-4 w-4 fill-current" aria-hidden>
                            <path d="M8 5.5v13a1 1 0 0 0 1.5.87l10-6.5a1 1 0 0 0 0-1.74l-10-6.5A1 1 0 0 0 8 5.5Z" />
                          </svg>
                          <span>试看 30 秒 MV</span>
                        </GlassButton>
                      )}
                      {choices.map((q, i) => (
                        <GlassButton
                          key={q.codec}
                          size="lg"
                          material={i === 0 ? "tinted" : "clear"}
                          className={
                            "h-12 gap-2 " +
                            (i === 0 ? "accent-solid px-5 text-white" : "px-4 text-[var(--fg)]")
                          }
                          onClick={() => void downloadAll(q.codec)}
                          disabled={allBusy}
                          aria-label={`${q.aria}${q.spec ? `，${q.spec}` : ""}`}
                        >
                          {i === 0 && (
                            <svg viewBox="0 0 24 24" className="h-4 w-4 fill-none stroke-current stroke-2" aria-hidden>
                              <path d="M12 4v11m0 0 4-4m-4 4-4-4M5 20h14" strokeLinecap="round" strokeLinejoin="round" />
                            </svg>
                          )}
                          <span>{allBusy && i === 0 ? "加入中…" : q.label}</span>
                          {q.spec && <span className="text-[11px] font-normal opacity-75">{q.spec}</span>}
                        </GlassButton>
                      ))}
                      {formatsLoading && (
                        <span className="item-format-loading" role="status">
                          <span className="item-format-dot" aria-hidden />
                          正在读取更多音质…
                        </span>
                      )}
                      <label className="dl-direct item-direct">
                        <input type="checkbox" checked={direct} onChange={(e) => setDirect(e.target.checked)} />
                        <span>仅下载到本机</span>
                      </label>
                    </div>
                  )}
                </div>
            </div>

            {(d.tracks.length > 0 || d.kind === "album" || d.kind === "playlist") && (
            <section className="item-tracks">
              <div className="item-section-head">
                <h2>曲目</h2>
                <span className="item-section-note">
                  {d.tracks.length} 首{d.tracks.length > 0 ? ` · ${fmtDuration(d.tracks.reduce((a, t) => a + (t.durationMs || 0), 0))}` : ""}
                </span>
              </div>
              {d.tracks.length === 0 && (d.kind === "album" || d.kind === "playlist") ? (
                <p className="text-[13px] text-[var(--muted)]">目录没有返回这张的曲目列表（可能是版权限制或地区差异）。</p>
              ) : (
                <ul className="tracklist">
                  {d.tracks.map((t, i) => (
                    <li key={t.id} className={player.current?.key === t.id ? "is-current" : undefined}>
                      <span className="tr-no">{t.trackNo || String(i + 1).padStart(2, "0")}</span>
                      <span className="tr-main">
                        <span className="tr-name-row">
                          <span className="tr-name">{t.name}</span>
                          {t.hasTimeSyncedLyrics ? <span className="chip tr-lyric">逐字歌词</span> : t.hasLyrics ? <span className="chip tr-lyric">歌词</span> : null}
                        </span>
                        {t.artistName && t.artistName !== d.artistName ? <span className="tr-sub">{t.artistName}</span> : null}
                      </span>
                      <span className="tr-dur">{fmtDuration(t.durationMs)}</span>
                      <span className="track-actions">
                        {t.previewUrl && (
                          <button
                            type="button"
                            className="track-action"
                            onClick={() => preview(t)}
                            aria-label={`${player.current?.key === t.id && player.playing ? "暂停" : "试听"} ${t.name}`}
                          >
                            <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden>
                              {player.current?.key === t.id && player.playing
                                ? <><rect x="6" y="5" width="4" height="14" rx="1" /><rect x="14" y="5" width="4" height="14" rx="1" /></>
                                : <path d="M8 5.5v13a1 1 0 0 0 1.5.87l10-6.5a1 1 0 0 0 0-1.74l-10-6.5A1 1 0 0 0 8 5.5Z" />}
                            </svg>
                            {player.current?.key === t.id && player.playing ? "暂停" : "试听"}
                          </button>
                        )}
                        {t.url && (
                          <button type="button" className="track-action" onClick={() => downloadTrack(t)} aria-label={`下载 ${t.name}`}>
                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
                              <path d="M12 4v11m0 0 4-4m-4 4-4-4M5 20h14" strokeLinecap="round" strokeLinejoin="round" />
                            </svg>
                            下载
                          </button>
                        )}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
            )}

          </>
        )}
        <Toaster />
      </main>
    </div>
  );
}
