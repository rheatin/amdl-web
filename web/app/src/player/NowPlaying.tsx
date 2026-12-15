import { useEffect, useMemo, useRef, useState } from "react";
import { api, artUrl, fmtClock } from "../api";
import type { JfLyrics } from "../types";
import type { PlayerApi } from "./Player";
import {
  GlassDropdownMenu,
  GlassDropdownMenuContent,
  GlassDropdownMenuItem,
  GlassDropdownMenuTrigger
} from "../components/liquid-glass/glass-dropdown-menu";

function Icon({ path, className = "h-5 w-5" }: { path: string; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={path} />
    </svg>
  );
}

function PlayGlyph({ playing, buffering }: { playing: boolean; buffering: boolean }) {
  if (buffering) {
    return (
      <span className="np-spinner" aria-label="正在加载">
        <span />
      </span>
    );
  }
  return playing ? (
    <svg viewBox="0 0 24 24" className="h-6 w-6 fill-current" aria-hidden><rect x="6" y="5" width="4" height="14" rx="1" /><rect x="14" y="5" width="4" height="14" rx="1" /></svg>
  ) : (
    <svg viewBox="0 0 24 24" className="ml-0.5 h-6 w-6 fill-current" aria-hidden><path d="M8 5.5v13a1 1 0 0 0 1.5.87l10-6.5a1 1 0 0 0 0-1.74l-10-6.5A1 1 0 0 0 8 5.5Z" /></svg>
  );
}

type Panel = "none" | "queue" | "lyrics";
type Preset = "aurora" | "midnight" | "sunset" | "film";
const PRESET_KEY = "amdl.npPreset";
const PRESETS: { id: Preset; label: string; desc: string }[] = [
  { id: "aurora", label: "极光", desc: "冷色流光，封面氛围最强" },
  { id: "midnight", label: "夜幕", desc: "深蓝黑场，歌词更突出" },
  { id: "sunset", label: "落日", desc: "暖色余晖，适合慢歌" },
  { id: "film", label: "胶片", desc: "低饱和颗粒感，复古质感" }
];

export function NowPlaying({ player }: { player: PlayerApi }) {
  const p = player;
  const cur = p.current;
  const [panel, setPanel] = useState<Panel>("none");
  const [lyrics, setLyrics] = useState<JfLyrics | null>(null);
  const [lyricsLoading, setLyricsLoading] = useState(false);
  const [preset, setPreset] = useState<Preset>(() => {
    try {
      const saved = window.localStorage.getItem(PRESET_KEY);
      return PRESETS.some((item) => item.id === saved) ? (saved as Preset) : "aurora";
    } catch {
      return "aurora";
    }
  });
  const activeRef = useRef<HTMLButtonElement | null>(null);
  const presetLabel = PRESETS.find((item) => item.id === preset)?.label || "极光";

  const art = cur?.artwork ? artUrl(cur.artwork, 900) : "";
  const duration = p.duration || (cur?.durationMs ? cur.durationMs / 1000 : 0);
  const sourceLabel = cur?.source === "jellyfin" ? "本地音乐 · Jellyfin" : cur?.preview ? "Apple Music 试听" : cur?.source === "library" ? "音乐库" : "正在播放";

  useEffect(() => {
    try {
      window.localStorage.setItem(PRESET_KEY, preset);
    } catch {
      /* 忽略无存储环境 */
    }
  }, [preset]);

  useEffect(() => {
    if (!p.expanded) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (e.key === "Escape") p.setExpanded(false);
      if (tag === "INPUT" || tag === "BUTTON") return;
      if (e.key === " ") {
        e.preventDefault();
        p.toggle();
      } else if (e.key.toLowerCase() === "l") {
        setPanel((v) => (v === "lyrics" ? "none" : "lyrics"));
      } else if (e.key.toLowerCase() === "q") {
        setPanel((v) => (v === "queue" ? "none" : "queue"));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = previous;
      window.removeEventListener("keydown", onKey);
    };
  }, [p.expanded, p.setExpanded, p.toggle]);

  useEffect(() => {
    if (!p.expanded || !cur?.jellyfinId) {
      setLyrics(null);
      setLyricsLoading(false);
      return;
    }
    let alive = true;
    setLyrics(null);
    setLyricsLoading(true);
    api.jellyfinLyrics(cur.jellyfinId)
      .then((data) => { if (alive) setLyrics(data); })
      .catch(() => { if (alive) setLyrics({ synced: false, lines: [] }); })
      .finally(() => { if (alive) setLyricsLoading(false); });
    return () => { alive = false; };
  }, [p.expanded, cur?.jellyfinId]);

  const activeLine = useMemo(() => {
    if (!lyrics?.synced) return -1;
    let found = -1;
    for (let i = 0; i < lyrics.lines.length; i++) {
      const start = lyrics.lines[i]?.start;
      if (start !== null && start !== undefined && start <= p.time + 0.25) found = i;
      else if (start !== null && start !== undefined && start > p.time + 0.25) break;
    }
    return found;
  }, [lyrics, p.time]);

  useEffect(() => {
    if (panel !== "lyrics" || activeLine < 0 || !activeRef.current) return;
    activeRef.current.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [activeLine, panel]);

  if (!p.expanded || !cur) return null;

  return (
    <div className="np" role="dialog" aria-modal="true" aria-label="正在播放" data-np-preset={preset}>
      <div className="np-bg" style={art ? { backgroundImage: `url("${art}")` } : undefined} />
      <div className="np-scrim" />

      <header className="np-top">
        <div className="np-source">
          <span className="np-source-dot" />
          {sourceLabel}
        </div>
        <div className="np-top-actions">
          <GlassDropdownMenu>
            <GlassDropdownMenuTrigger className="np-pill np-preset-trigger" aria-label="播放器预设">
              <Icon path="M12 3a9 9 0 1 0 9 9 9 9 0 0 0-9-9Zm0 4a1 1 0 1 1 0 2 1 1 0 0 1 0-2Zm-3 3a1 1 0 1 1 0 2 1 1 0 0 1 0-2Zm6 0a1 1 0 1 1 0 2 1 1 0 0 1 0-2Zm-3 3a1 1 0 1 1 0 2 1 1 0 0 1 0-2Z" className="h-4 w-4" />
              <span className="np-preset-text">预设 · {presetLabel}</span>
            </GlassDropdownMenuTrigger>
            <GlassDropdownMenuContent align="end">
              {PRESETS.map((item) => (
                <GlassDropdownMenuItem key={item.id} onSelect={() => setPreset(item.id)}>
                  {item.id === preset ? "✓ " : ""}{item.label} · {item.desc}
                </GlassDropdownMenuItem>
              ))}
            </GlassDropdownMenuContent>
          </GlassDropdownMenu>
          <button type="button" className={"np-pill" + (panel === "queue" ? " is-active" : "")} onClick={() => setPanel(panel === "queue" ? "none" : "queue")}>
            <Icon path="M4 6h16M4 12h16M4 18h10" className="h-4 w-4" />
            队列 {p.queue.length > 1 ? `· ${p.queue.length}` : ""}
          </button>
          <button type="button" className={"np-pill" + (panel === "lyrics" ? " is-active" : "")} onClick={() => setPanel(panel === "lyrics" ? "none" : "lyrics")}>
            <Icon path="M4 6h16M4 12h10M4 18h7" className="h-4 w-4" />
            歌词
          </button>
          <button type="button" className="np-close" aria-label="收起播放器" onClick={() => p.setExpanded(false)}>
            <Icon path="M6 9l6 6 6-6" />
          </button>
        </div>
      </header>

      <div className="np-main">
        <div className="np-art-wrap">
          <div className="np-art">
            {art ? <img src={art} alt="" /> : <span>♪</span>}
          </div>
          <div className="np-art-glow" style={art ? { backgroundImage: `url("${art}")` } : undefined} />
        </div>

        <div className="np-info">
          <div className="np-eyebrow">{cur.album ? cur.album : "正在播放"}</div>
          <h2 className="np-title">{cur.song || "未知曲目"}</h2>
          <div className="np-sub">{cur.artist || "未知艺人"}</div>

          <div className="np-progress">
            <span className="np-time">{fmtClock(p.time)}</span>
            <input
              type="range"
              className="np-range"
              min={0}
              max={duration || 1}
              step={0.5}
              value={Math.min(p.time, duration || 0)}
              onChange={(e) => p.seek(Number(e.target.value))}
              aria-label="播放进度"
            />
            <span className="np-time">{fmtClock(duration)}</span>
          </div>

          <div className="np-controls">
            <button
              type="button"
              className={"np-ctl" + (p.shuffle ? " is-active" : "")}
              aria-label={p.shuffle ? "关闭随机播放" : "随机播放"}
              aria-pressed={p.shuffle}
              onClick={() => p.setShuffle(!p.shuffle)}
            >
              <Icon path="M16 3h5v5M4 20l17-17M21 16v5h-5M15 15l6 6M4 4l5 5" />
            </button>
            <button type="button" className="np-ctl" aria-label="上一首" onClick={p.prev}>
              <Icon path="M6 5v14M18 6v12a1 1 0 0 1-1.6.8l-7-6a1 1 0 0 1 0-1.6l7-6A1 1 0 0 1 18 6Z" className="h-6 w-6" />
            </button>
            <button type="button" className="np-play" aria-label={p.playing ? "暂停" : "播放"} onClick={p.toggle}>
              <PlayGlyph playing={p.playing} buffering={p.buffering} />
            </button>
            <button type="button" className="np-ctl" aria-label="下一首" onClick={() => void p.next()}>
              <Icon path="M18 5v14M6 6v12a1 1 0 0 0 1.6.8l7-6a1 1 0 0 0 0-1.6l-7-6A1 1 0 0 0 6 6Z" className="h-6 w-6" />
            </button>
            <button
              type="button"
              className={"np-ctl" + (p.repeat !== "off" ? " is-active" : "")}
              aria-label={p.repeat === "one" ? "单曲循环" : p.repeat === "all" ? "列表循环" : "不循环"}
              aria-pressed={p.repeat !== "off"}
              onClick={() => p.setRepeat(p.repeat === "off" ? "all" : p.repeat === "all" ? "one" : "off")}
            >
              <Icon path={p.repeat === "one" ? "M17 2l4 4-4 4M3 11V9a4 4 0 0 1 4-4h14M7 22l-4-4 4-4M21 13v2a4 4 0 0 1-4 4H3" : "M17 2l4 4-4 4M3 11V9a4 4 0 0 1 4-4h14M7 22l-4-4 4-4M21 13v2a4 4 0 0 1-4 4H3"} />
              {p.repeat === "one" ? <span className="np-ctl-badge">1</span> : null}
            </button>
          </div>

          <div className="np-volume">
            <Icon path="M11 5 6 9H3v6h3l5 4V5Zm4.5 3.5a5 5 0 0 1 0 7M18 5a9 9 0 0 1 0 14" className="h-4 w-4" />
            <input
              type="range"
              className="np-range"
              min={0}
              max={1}
              step={0.01}
              value={p.volume}
              onChange={(e) => p.setVolume(Number(e.target.value))}
              aria-label="音量"
            />
          </div>

          <div className="np-hint">Esc 收起 · 空格播放/暂停 · L 歌词 · Q 队列</div>
        </div>
      </div>

      {panel !== "none" ? (
        <aside className={"np-panel" + (panel === "lyrics" ? " np-panel-lyrics" : "")} aria-label={panel === "queue" ? "播放队列" : "歌词"}>
          <div className="np-panel-head">
            <span>{panel === "queue" ? "播放队列" : "歌词"}</span>
            <button type="button" className="np-panel-close" aria-label="关闭面板" onClick={() => setPanel("none")}>
              <Icon path="M6 6l12 12M18 6 6 18" className="h-4 w-4" />
            </button>
          </div>
          {panel === "queue" ? (
            <div className="np-queue">
              {p.queue.map((item, i) => {
                const active = item.key === cur.key;
                const itemArt = item.artwork ? artUrl(item.artwork, 120) : "";
                return (
                  <button
                    type="button"
                    key={`${item.key}-${i}`}
                    className={"np-queue-item" + (active ? " is-active" : "")}
                    onClick={() => p.jumpTo(i)}
                  >
                    <span className="np-queue-no">{String(i + 1).padStart(2, "0")}</span>
                    <span className="np-queue-art">{itemArt ? <img src={itemArt} alt="" /> : "♪"}</span>
                    <span className="min-w-0 flex-1 text-left">
                      <span className="np-queue-name">{item.song || "未知曲目"}</span>
                      <span className="np-queue-artist">{item.artist || "未知艺人"}</span>
                    </span>
                    {active ? <span className="np-queue-live">播放中</span> : null}
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="np-lyrics">
              {lyricsLoading ? (
                <div className="np-empty">正在读取歌词…</div>
              ) : !cur.jellyfinId ? (
                <div className="np-empty">歌词面板目前支持本地音乐（Jellyfin）曲目。</div>
              ) : !lyrics || lyrics.lines.length === 0 ? (
                <div className="np-empty">这首歌暂时没有歌词。</div>
              ) : (
                lyrics.lines.map((line, i) => {
                  const canSeek = lyrics.synced && line.start !== null && line.start !== undefined;
                  return (
                    <button
                      type="button"
                      key={`${i}-${line.start ?? "x"}`}
                      ref={i === activeLine ? activeRef : undefined}
                      disabled={!canSeek}
                      aria-current={i === activeLine ? "true" : undefined}
                      onClick={() => { if (canSeek) p.seek(line.start as number); }}
                      className={"np-lyric-line" + (i === activeLine ? " is-active" : "") + (!lyrics.synced ? " is-static" : "")}
                    >
                      {line.text}
                    </button>
                  );
                })
              )}
            </div>
          )}
        </aside>
      ) : null}
    </div>
  );
}
