import { useCallback, useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import { flushSync } from "react-dom";
import { api, artUrl, fmtClock } from "../api";
import type { JfLyrics, LyricSourcesPayload } from "../types";
import type { PlayerApi } from "./Player";
import { usePlayerPrefs } from "./prefs";
import { FavoriteButton, favoriteOf } from "../shell/FavoriteButton";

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
type LyricSize = "sm" | "md" | "lg";
const LYRIC_SIZE_KEY = "amdl.npLyricSize";
const LYRIC_SOURCE_KEY = "amdl.lyrics.source";
const LYRIC_SIZES: LyricSize[] = ["sm", "md", "lg"];

function ListeningRoomStage({ playing }: { playing: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const playingRef = useRef(playing);
  playingRef.current = playing;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let w = 1, h = 1, dpr = 1, raf = 0, last = 0, t = 0, styleAt = 0;
    let accent = "#e6cfaa", accentText = "#f4e5cb";
    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      dpr = Math.min(2, window.devicePixelRatio || 1);
      w = Math.max(1, rect.width);
      h = Math.max(1, rect.height);
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    const draw = (now: number) => {
      if (!last) last = now;
      const dt = Math.min(50, now - last);
      last = now;
      t += dt * (playingRef.current ? 1 : 0.18);
      if (!styleAt || now - styleAt > 500) {
        const rootStyle = getComputedStyle(document.documentElement);
        accent = rootStyle.getPropertyValue("--accent").trim() || "#e6cfaa";
        accentText = rootStyle.getPropertyValue("--accent-text").trim() || "#f4e5cb";
        styleAt = now;
      }
      ctx.clearRect(0, 0, w, h);
      ctx.globalCompositeOperation = "lighter";
      for (let i = 0; i < 5; i += 1) {
        const a = t * 0.00008 * (i + 1) + i * 1.7;
        const x = w * (0.5 + 0.34 * Math.sin(a));
        const y = h * (0.5 + 0.3 * Math.cos(a * 0.8 + i));
        const radius = Math.max(w, h) * (0.18 + 0.06 * Math.sin(t * 0.00012 + i));
        const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
        gradient.addColorStop(0, i % 2 ? accentText : accent);
        gradient.addColorStop(1, "rgba(0,0,0,0)");
        ctx.globalAlpha = 0.055 + (playingRef.current ? 0.05 : 0.015);
        ctx.fillStyle = gradient;
        ctx.beginPath();
        ctx.arc(x, y, radius, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 0.32;
      ctx.fillStyle = accentText;
      for (let i = 0; i < 28; i += 1) {
        const px = w * (0.5 + 0.46 * Math.sin(t * 0.00009 * (1 + (i % 3)) + i * 2.3));
        const py = h * (0.5 + 0.42 * Math.cos(t * 0.00007 * (1 + (i % 4)) + i * 1.7));
        const size = 0.8 + (i % 3) * 0.6;
        ctx.beginPath();
        ctx.arc(px, py, size, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = "source-over";
      if (!reduce) raf = requestAnimationFrame(draw);
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    if (reduce) draw(0);
    else raf = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(raf);
      observer.disconnect();
    };
  }, []);

  return <canvas ref={canvasRef} className="np-room-canvas" aria-hidden />;
}


export function NowPlaying({ player }: { player: PlayerApi }) {
  const p = player;
  const cur = p.current;
  const isLibraryTrack = cur?.source === "library" && Boolean(cur.path);
  const [prefs] = usePlayerPrefs();
  const [panel, setPanel] = useState<Panel>("none");
  const [lyrics, setLyrics] = useState<JfLyrics | null>(null);
  const [lyricsLoading, setLyricsLoading] = useState(false);
  const [lyricsFull, setLyricsFull] = useState(false);
  const [chromeHidden, setChromeHidden] = useState(false);
  const [volOpen, setVolOpen] = useState(false);
  const [sourceMenuOpen, setSourceMenuOpen] = useState(false);
  const [providers, setProviders] = useState<LyricSourcesPayload | null>(null);
  const [lyricSource, setLyricSource] = useState<string>(() => {
    try {
      return window.localStorage.getItem(LYRIC_SOURCE_KEY) || "auto";
    } catch {
      return "auto";
    }
  });
  const [mounted, setMounted] = useState(p.expanded);
  const [shown, setShown] = useState(false);
  const [lyricSize, setLyricSize] = useState<LyricSize>(() => {
    try {
      const saved = window.localStorage.getItem(LYRIC_SIZE_KEY);
      return LYRIC_SIZES.includes(saved as LyricSize) ? (saved as LyricSize) : "md";
    } catch {
      return "md";
    }
  });
  const activeRef = useRef<HTMLButtonElement | null>(null);
  const manualScrollUntilRef = useRef(0);
  const lyricsRootRef = useRef<HTMLDivElement | null>(null);
  const lyricsRef = useRef<JfLyrics | null>(null);
  lyricsRef.current = lyrics;
  const lastActiveLineRef = useRef(-1);
  const [activeLine, setActiveLine] = useState(-1);
  const pRef = useRef(p);
  pRef.current = p;
  const lastVolumeRef = useRef(0.8);
  const volOpenRef = useRef(volOpen);
  volOpenRef.current = volOpen;
  const volRef = useRef<HTMLDivElement>(null);
  const sourceMenuOpenRef = useRef(sourceMenuOpen);
  sourceMenuOpenRef.current = sourceMenuOpen;
  const sourceRef = useRef<HTMLDivElement>(null);
  const chromeTimerRef = useRef<number | null>(null);
  const panelRef = useRef(panel);
  panelRef.current = panel;
  const lyricsFullRef = useRef(lyricsFull);
  lyricsFullRef.current = lyricsFull;
  const artRef = useRef<HTMLButtonElement>(null);
  const infoRef = useRef<HTMLDivElement>(null);
  const chromeDelay = prefs.autoHideChrome ? prefs.chromeHideDelayMs : 0;
  const scheduleChromeHide = useCallback((delay = chromeDelay) => {
    if (chromeTimerRef.current !== null) {
      window.clearTimeout(chromeTimerRef.current);
      chromeTimerRef.current = null;
    }
    if (delay <= 0) return;
    chromeTimerRef.current = window.setTimeout(() => {
      chromeTimerRef.current = null;
      /* 歌词来源菜单打开时保持顶部栏可见；关闭菜单会重新计时。 */
      if (sourceMenuOpenRef.current) return;
      setChromeHidden(true);
    }, delay);
  }, [chromeDelay]);
  const showChrome = useCallback((delay = chromeDelay) => {
    setChromeHidden(false);
    scheduleChromeHide(delay);
  }, [chromeDelay, scheduleChromeHide]);
  const holdChrome = (held: boolean) => {
    if (held) showChrome();
    else scheduleChromeHide();
  };
  const chromeActivity = () => {
    showChrome();
  };
  const runLayoutChange = (apply: () => void, after?: () => void) => {
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const beforeArt = artRef.current?.getBoundingClientRect();
    const beforeInfo = infoRef.current?.getBoundingClientRect();
    const mainEl = document.querySelector<HTMLElement>(".np-main");
    /* React controls className on .np-main; a data attribute survives re-renders during the FLIP. */
    mainEl?.setAttribute("data-flipping", "1");
    flushSync(apply);
    window.setTimeout(() => mainEl?.removeAttribute("data-flipping"), reduce ? 0 : 520);
    if (reduce) return;
    const flip = (el: HTMLElement | null, before: DOMRect | undefined, scale: boolean) => {
      if (!el || !before || before.width < 1 || before.height < 1) return;
      const afterRect = el.getBoundingClientRect();
      if (afterRect.width < 1 || afterRect.height < 1) return;
      const dx = before.left - afterRect.left;
      const dy = before.top - afterRect.top;
      const sx = scale ? before.width / afterRect.width : 1;
      const sy = scale ? before.height / afterRect.height : 1;
      if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5 && Math.abs(sx - 1) < 0.01 && Math.abs(sy - 1) < 0.01) return;
      const from = `translate3d(${dx.toFixed(2)}px, ${dy.toFixed(2)}px, 0) scale(${sx.toFixed(4)}, ${sy.toFixed(4)})`;
      el.animate(
        [{ transform: from }, { transform: "translate3d(0, 0, 0) scale(1, 1)" }],
        { duration: 480, easing: "cubic-bezier(0.22, 1, 0.36, 1)" }
      );
    };
    flip(artRef.current, beforeArt, true);
    flip(infoRef.current, beforeInfo, false);
    after?.();
  };
  const changePanel = (next: Panel | ((prev: Panel) => Panel)) => {
    const resolved = typeof next === "function" ? next(panelRef.current) : next;
    if (resolved === panelRef.current) return;
    runLayoutChange(() => setPanel(resolved), () => {
      if (resolved === "lyrics" && !lyricsFullRef.current) {
        const inline = document.querySelector<HTMLElement>(".np-lyrics-inline");
        /* 等左侧封面/信息先完成大半段 FLIP,再让歌词面板淡入,避免面板抢位把过程裁断。 */
        inline?.animate(
          [{ opacity: 0, transform: "translateY(14px)" }, { opacity: 1, transform: "translateY(0)" }],
          { duration: 340, delay: 240, easing: "cubic-bezier(0.22, 1, 0.36, 1)", fill: "backwards" }
        );
      }
      if (resolved === "none" && window.matchMedia("(max-width: 860px)").matches) {
        const left = document.querySelector<HTMLElement>(".np-left");
        left?.animate(
          [{ opacity: 0, transform: "translateY(14px)" }, { opacity: 1, transform: "translateY(0)" }],
          { duration: 300, easing: "cubic-bezier(0.22, 1, 0.36, 1)" }
        );
      }
    });
  };
  const changeLyricsFull = (next: boolean | ((prev: boolean) => boolean)) => {
    const resolved = typeof next === "function" ? next(lyricsFullRef.current) : next;
    runLayoutChange(() => setLyricsFull(resolved));
  };

  const art = cur?.artwork ? artUrl(cur.artwork, 900) : "";
  const duration = p.duration || (cur?.durationMs ? cur.durationMs / 1000 : 0);
  const sourceLabel = cur?.source === "jellyfin" ? "本地音乐 · Jellyfin" : cur?.preview ? "Apple Music 试听" : cur?.source === "library" ? "音乐库" : "正在播放";
  const progressPct = duration > 0 ? Math.max(0, Math.min(100, (p.time / duration) * 100)) : 0;
  const volumePct = Math.max(0, Math.min(100, p.volume * 100));

  useEffect(() => {
    try {
      window.localStorage.setItem(LYRIC_SIZE_KEY, lyricSize);
    } catch {
      /* 忽略无存储环境 */
    }
  }, [lyricSize]);

  useEffect(() => {
    if (p.volume > 0.01) lastVolumeRef.current = p.volume;
  }, [p.volume]);

  useEffect(() => {
    if (!volOpen) return;
    const onDown = (e: PointerEvent) => {
      if (volRef.current && !volRef.current.contains(e.target as Node)) setVolOpen(false);
    };
    window.addEventListener("pointerdown", onDown, true);
    return () => window.removeEventListener("pointerdown", onDown, true);
  }, [volOpen]);

  useEffect(() => {
    if (!sourceMenuOpen) return;
    const onDown = (e: PointerEvent) => {
      if (sourceRef.current && !sourceRef.current.contains(e.target as Node)) {
        setSourceMenuOpen(false);
        showChrome();
      }
    };
    window.addEventListener("pointerdown", onDown, true);
    return () => window.removeEventListener("pointerdown", onDown, true);
  }, [sourceMenuOpen, showChrome]);

  useEffect(() => {
    setVolOpen(false);
    setSourceMenuOpen(false);
  }, [panel, p.expanded]);

  useEffect(() => {
    if (!p.expanded) return;
    let alive = true;
    api.lyricSources()
      .then((data) => { if (alive) setProviders(data); })
      .catch(() => { /* 取不到来源列表时保留内置兜底选项 */ });
    return () => { alive = false; };
  }, [p.expanded]);

  useEffect(() => {
    if (!p.expanded) return;
    showChrome();
    return () => {
      if (chromeTimerRef.current !== null) {
        window.clearTimeout(chromeTimerRef.current);
        chromeTimerRef.current = null;
      }
    };
  }, [p.expanded, panel, lyricsFull, prefs.autoHideChrome, prefs.chromeHideDelayMs, showChrome]);

  useEffect(() => {
    if (!p.expanded) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      showChrome();
      if (e.key === "Escape") {
        if (sourceMenuOpenRef.current) {
          setSourceMenuOpen(false);
          showChrome();
          return;
        }
        if (volOpenRef.current) {
          setVolOpen(false);
          return;
        }
        if (lyricsFull) changeLyricsFull(false);
        else if (panelRef.current === "lyrics") changePanel("none");
        else pRef.current.setExpanded(false);
        return;
      }
      const editing = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || Boolean(target?.isContentEditable);
      if (editing) return;
      const curPlayer = pRef.current;
      if (e.key === " ") {
        if (tag === "BUTTON" || tag === "A") return;
        e.preventDefault();
        curPlayer.toggle();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        curPlayer.seek(Math.max(0, curPlayer.time - 5));
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        curPlayer.seek(curPlayer.time + 5);
      } else if (e.key.toLowerCase() === "l") {
        changePanel((v) => (v === "lyrics" ? "none" : "lyrics"));
      } else if (e.key.toLowerCase() === "q") {
        changePanel((v) => (v === "queue" ? "none" : "queue"));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = previous;
      window.removeEventListener("keydown", onKey);
    };
  }, [p.expanded, p.setExpanded, p.toggle, lyricsFull, showChrome]);

  useEffect(() => {
    if (panel !== "lyrics") setLyricsFull(false);
  }, [panel]);

  useEffect(() => {
    if (!p.expanded) {
      setLyrics(null);
      setLyricsLoading(false);
      return;
    }
    const request = cur?.jellyfinId
      ? api.jellyfinLyrics(cur.jellyfinId, prefs.thirdPartyLyrics, lyricSource)
      : isLibraryTrack && cur?.path
        ? api.libraryLyrics(cur.path, prefs.thirdPartyLyrics, lyricSource)
        : null;
    if (!request) {
      setLyrics(null);
      setLyricsLoading(false);
      return;
    }
    let alive = true;
    setLyrics(null);
    setLyricsLoading(true);
    request
      .then((data) => { if (alive) setLyrics(data); })
      .catch(() => { if (alive) setLyrics({ synced: false, lines: [] }); })
      .finally(() => { if (alive) setLyricsLoading(false); });
    return () => { alive = false; };
  }, [p.expanded, cur?.jellyfinId, cur?.path, isLibraryTrack, prefs.thirdPartyLyrics, lyricSource]);

  const syncLyricsAt = useCallback((t: number) => {
    const lyr = lyricsRef.current;
    if (!lyr?.synced || lyr.lines.length === 0) {
      if (lastActiveLineRef.current !== -1) {
        lastActiveLineRef.current = -1;
        setActiveLine(-1);
      }
      return;
    }
    let idx = -1;
    for (let i = 0; i < lyr.lines.length; i++) {
      const start = lyr.lines[i]?.start;
      if (start === null || start === undefined) continue;
      if (start <= t + 0.05) idx = i;
      else break;
    }
    if (idx !== lastActiveLineRef.current) {
      lastActiveLineRef.current = idx;
      setActiveLine(idx);
    }
    if (idx < 0) return;
    const root = lyricsRootRef.current;
    if (!root) return;
    const spans = root.querySelectorAll<HTMLElement>(`[data-lyric-line="${idx}"] .np-syl`);
    for (const span of spans) {
      const start = Number(span.dataset.start);
      const end = Number(span.dataset.end);
      if (!Number.isFinite(start) || !Number.isFinite(end)) continue;
      const sung = t >= end;
      const singing = !sung && t >= start;
      span.classList.toggle("is-sung", sung);
      span.classList.toggle("is-singing", singing);
      if (singing && end > start) {
        const pct = Math.max(0, Math.min(100, ((t - start) / (end - start)) * 100));
        span.style.setProperty("--np-syl-p", `${pct.toFixed(2)}%`);
      } else if (span.style.getPropertyValue("--np-syl-p")) {
        span.style.removeProperty("--np-syl-p");
      }
    }
  }, []);

  useEffect(() => {
    if (!p.expanded || panel !== "lyrics" || !lyrics?.synced) return;
    syncLyricsAt(pRef.current.getTime());
    if (!p.playing) return;
    let raf = 0;
    const loop = () => {
      syncLyricsAt(pRef.current.getTime());
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [p.expanded, panel, p.playing, lyrics, lyricsFull, syncLyricsAt]);

  useEffect(() => {
    if (!p.expanded || panel !== "lyrics" || !lyrics?.synced) {
      if (lastActiveLineRef.current !== -1) {
        lastActiveLineRef.current = -1;
        setActiveLine(-1);
      }
      return;
    }
    if (p.playing) return;
    syncLyricsAt(p.time);
  }, [p.time, p.playing, p.expanded, panel, lyrics, lyricsFull, syncLyricsAt]);

  useEffect(() => {
    if (panel !== "lyrics" || activeLine < 0 || !activeRef.current) return;
    if (Date.now() < manualScrollUntilRef.current) return;
    activeRef.current.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [activeLine, panel, lyricsFull]);

  const hasTrack = Boolean(cur);
  useEffect(() => {
    if (p.expanded && hasTrack) {
      setMounted(true);
      let raf2 = 0;
      const raf1 = requestAnimationFrame(() => {
        raf2 = requestAnimationFrame(() => setShown(true));
      });
      return () => {
        cancelAnimationFrame(raf1);
        cancelAnimationFrame(raf2);
      };
    }
    setShown(false);
    const reduce = typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const timer = window.setTimeout(() => setMounted(false), reduce ? 0 : 480);
    return () => window.clearTimeout(timer);
  }, [p.expanded, hasTrack]);

  if (!mounted || !cur) return null;

  const fullLyrics = panel === "lyrics" && lyricsFull;
  const inlineLyrics = panel === "lyrics" && !lyricsFull;
  const showPanel = panel === "queue" || fullLyrics;
  const localLyricLabel = isLibraryTrack ? "本地歌词" : "Jellyfin 原生";
  const localLyricHint = isLibraryTrack ? "内嵌 / .lrc" : "逐行 / 原生";
  const sourceOptions: { id: string; label: string; hint: string; enabled: boolean }[] = [
    { id: "auto", label: "自动（逐字优先）", hint: isLibraryTrack ? "逐字 → 本地 → 其他" : "逐字 → Jellyfin → 其他", enabled: true }
  ];
  if (providers) {
    const tp = prefs.thirdPartyLyrics && providers.serverEnabled;
    for (const b of providers.builtin) {
      sourceOptions.push({
        id: b.id,
        label: b.id === "jellyfin" ? localLyricLabel : b.label,
        hint: b.id === "jellyfin" ? localLyricHint : b.wordCapable ? "逐字优先" : "逐行 / 纯文本",
        enabled: b.id === "jellyfin" ? true : tp && b.enabled
      });
    }
    for (const c of providers.custom) {
      sourceOptions.push({
        id: `custom:${c.id}`,
        label: c.name,
        hint: "自定义",
        enabled: tp && c.enabled
      });
    }
  } else {
    const tp = prefs.thirdPartyLyrics;
    sourceOptions.push(
      { id: "jellyfin", label: localLyricLabel, hint: localLyricHint, enabled: true },
      { id: "apple", label: "Apple Music", hint: "逐字优先", enabled: tp },
      { id: "netease", label: "网易云音乐", hint: "逐字优先", enabled: tp },
      { id: "lrclib", label: "LRCLIB", hint: "逐行 / 纯文本", enabled: tp }
    );
  }
  const activeSource = sourceOptions.find((o) => o.id === lyricSource);
  const pickerKind = lyricsLoading
    ? "读取歌词…"
    : lyrics && lyrics.lines.length > 0
      ? (lyrics.wordSynced ? "逐字" : lyrics.synced ? "逐行" : "纯文本")
      : "无歌词";
  const pickerSource = lyricSource !== "auto"
    ? (lyricsLoading ? activeSource?.label || "" : lyrics?.sourceLabel || activeSource?.label || "")
    : (lyricsLoading ? "" : lyrics?.sourceLabel || "");
  const pickerText = pickerSource ? `${pickerKind} · ${pickerSource}` : pickerKind;
  function chooseLyricSource(next: string) {
    setLyricSource(next);
    try {
      window.localStorage.setItem(LYRIC_SOURCE_KEY, next);
    } catch {
      /* 忽略无存储环境 */
    }
    setSourceMenuOpen(false);
    showChrome();
  }
  const sourcePicker = (
    <div className={"np-source-picker" + (sourceMenuOpen ? " is-open" : "")} ref={sourceRef}>
      <button
        type="button"
        className="np-panel-badge np-source-btn"
        aria-haspopup="menu"
        aria-expanded={sourceMenuOpen}
        title="切换歌词来源"
        onClick={() => {
          setSourceMenuOpen((v) => !v);
          showChrome();
        }}
      >
        <span>{pickerText}</span>
        <svg viewBox="0 0 24 24" className="h-3 w-3 fill-none stroke-current stroke-2" aria-hidden>
          <path d="m6 9 6 6 6-6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {sourceMenuOpen && (
        <div className="np-source-menu" role="menu" aria-label="歌词来源">
          <div className="np-source-menu-head">歌词来源</div>
          {sourceOptions.map((o) => (
            <button
              key={o.id}
              type="button"
              role="menuitemradio"
              aria-checked={lyricSource === o.id}
              disabled={!o.enabled && lyricSource !== o.id}
              className={"np-source-item" + (lyricSource === o.id ? " is-active" : "") + (!o.enabled && lyricSource !== o.id ? " is-disabled" : "")}
              onClick={() => {
                if (!o.enabled && lyricSource !== o.id) return;
                chooseLyricSource(o.id);
              }}
            >
              <span className="np-source-item-main">
                <span className="np-source-item-label">{o.label}</span>
                <span className="np-source-item-hint">{o.hint}</span>
              </span>
              {lyricSource === o.id && (
                <svg viewBox="0 0 24 24" className="h-3.5 w-3.5 shrink-0 fill-none stroke-current stroke-2" aria-hidden>
                  <path d="M20 6 9 17l-5-5" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              )}
            </button>
          ))}
          {!prefs.thirdPartyLyrics && <p className="np-source-note">第三方歌词已在设置中关闭</p>}
          {providers && !providers.serverEnabled && <p className="np-source-note">服务端 LYRICS_THIRD_PARTY=false</p>}
        </div>
      )}
    </div>
  );
  const chromeHoldProps = {
    onPointerEnter: () => holdChrome(true),
    onPointerLeave: () => holdChrome(false),
    onFocusCapture: () => holdChrome(true),
    onBlurCapture: () => holdChrome(false)
  };
  const lyricsView = (
    <div
      ref={lyricsRootRef}
      className="np-lyrics"
      onWheel={() => { manualScrollUntilRef.current = Date.now() + 6000; showChrome(); }}
      onTouchMove={() => { manualScrollUntilRef.current = Date.now() + 6000; showChrome(); }}
    >
      {lyricsLoading ? (
        <div className="np-lyrics-skeleton" aria-label="正在读取歌词">
          {Array.from({ length: 7 }).map((_, i) => (
            <span key={i} style={{ width: `${58 + ((i * 17) % 34)}%` }} />
          ))}
        </div>
      ) : !cur.jellyfinId && !isLibraryTrack ? (
        <div className="np-empty">歌词面板目前支持音乐库与本地音乐（Jellyfin）曲目。</div>
      ) : !lyrics || lyrics.lines.length === 0 ? (
        <div className="np-empty">
          {lyricSource !== "auto"
            ? `“${lyrics?.sourceLabel || activeSource?.label || lyricSource}”没有返回歌词，换个来源试试。`
            : "这首歌暂时没有歌词。"}
        </div>
      ) : (
        lyrics.lines.map((line, i) => {
          const canSeek = lyrics.synced && line.start !== null && line.start !== undefined;
          const distance = activeLine >= 0 ? Math.abs(i - activeLine) : 99;
          const focus = activeLine < 0 ? 0.55 : Math.max(0.16, 1 - distance / 8);
          const dim = activeLine < 0 ? 0.62 : i === activeLine ? 1 : Math.max(0.34, 0.78 - Math.max(0, distance - 1) * 0.075);
          const words = lyrics.wordSynced && line.syllables && line.syllables.length > 1 ? line.syllables : null;
          return (
            <button
              type="button"
              key={`${i}-${line.start ?? "x"}`}
              ref={i === activeLine ? activeRef : undefined}
              disabled={!canSeek}
              aria-current={i === activeLine ? "true" : undefined}
              onClick={() => { if (canSeek) p.seek(line.start as number); }}
              data-lyric-line={i}
              className={"np-lyric-line" + (i === activeLine ? " is-active" : "") + (words ? " has-words-line" : "") + (activeLine >= 0 && i < activeLine ? " is-past" : "") + (activeLine >= 0 && i > activeLine && i - activeLine <= 2 ? " is-near" : "") + (!lyrics.synced ? " is-static" : "")}
              style={{ "--np-focus": focus.toFixed(3), "--np-dim": dim.toFixed(3) } as CSSProperties}
            >
              <span className={"np-lyric-text" + (words ? " has-words" : "")}>
                {words ? words.map((syllable, si) => {
                  const next = words[si + 1];
                  const end = syllable.end ?? next?.start ?? line.end ?? syllable.start + 0.6;
                  return (
                    <span
                      key={si}
                      className="np-syl"
                      data-start={syllable.start}
                      data-end={end}
                    >
                      {syllable.text}
                    </span>
                  );
                }) : line.text}
              </span>
            </button>
          );
        })
      )}
    </div>
  );
  const tiltArt = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (e.pointerType === "touch" || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const el = e.currentTarget;
    const r = el.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width - 0.5;
    const y = (e.clientY - r.top) / r.height - 0.5;
    el.style.setProperty("--tilt-x", `${(-y * 5).toFixed(2)}deg`);
    el.style.setProperty("--tilt-y", `${(x * 6).toFixed(2)}deg`);
    el.style.setProperty("--sheen-x", `${((x + 0.5) * 100).toFixed(1)}%`);
    el.style.setProperty("--sheen-y", `${((y + 0.5) * 100).toFixed(1)}%`);
  };
  const resetTilt = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const el = e.currentTarget;
    el.style.removeProperty("--tilt-x");
    el.style.removeProperty("--tilt-y");
    el.style.removeProperty("--sheen-x");
    el.style.removeProperty("--sheen-y");
  };
  return (
    <div
      className={"np" + (p.playing ? " is-playing" : "") + (shown ? " is-open" : "") + (inlineLyrics ? " is-lyrics" : "") + (fullLyrics ? " is-lyrics-full" : "") + (panel === "queue" ? " is-queue" : "") + (chromeHidden ? " chrome-hidden" : "")}
      role="dialog"
      aria-modal="true"
      aria-label="正在播放"
      data-lyrics-size={lyricSize}
      onPointerMove={chromeActivity}
      onPointerDown={chromeActivity}
      onTouchStart={chromeActivity}
      onFocusCapture={chromeActivity}
    >
      <header className="np-top" {...chromeHoldProps}>
        <div className="np-source">
          <span className={"np-source-dot" + (p.playing ? " is-playing" : "")} />
          <span className="np-source-label">{sourceLabel}</span>
        </div>
        <div className="np-top-actions">
          <button type="button" className={"np-pill" + (panel === "queue" ? " is-active" : "")} title="播放队列 (Q)" aria-keyshortcuts="Q" onClick={() => changePanel(panel === "queue" ? "none" : "queue")}>
            <Icon path="M4 6h16M4 12h16M4 18h10" className="h-4 w-4" />
            队列 {p.queue.length > 1 ? `· ${p.queue.length}` : ""}
          </button>
          <button type="button" className={"np-pill" + (panel === "lyrics" ? " is-active" : "")} title="歌词 (L)" aria-keyshortcuts="L" onClick={() => changePanel(panel === "lyrics" ? "none" : "lyrics")}>
            <Icon path="M4 6h16M4 12h10M4 18h7" className="h-4 w-4" />
            歌词
          </button>
          <button type="button" className="np-close" aria-label="收起播放器" onClick={() => p.setExpanded(false)}>
            <Icon path="M6 9l6 6 6-6" />
          </button>
        </div>
      </header>

      <div className={"np-main" + (inlineLyrics ? " has-lyrics" : "")}>
        <div className="np-left">
        <div className="np-art-wrap">
          <button
            ref={artRef}
            type="button"
            className="np-art"
            aria-label={p.playing ? "暂停" : "播放"}
            onClick={p.toggle}
            onPointerMove={tiltArt}
            onPointerLeave={resetTilt}
          >
            {art ? <img src={art} alt="" /> : <span>♪</span>}
          </button>
          <div className="np-art-glow" style={art ? { backgroundImage: `url("${art}")` } : undefined} />
          <div className="np-art-reflection" aria-hidden style={art ? { backgroundImage: `url("${art}")` } : undefined} />
        </div>

        <div ref={infoRef} className="np-info">
          <div className="np-eyebrow">{cur.album ? cur.album : "正在播放"}</div>
          <div className="np-title-row">
            <h2 className="np-title">{cur.song || "未知曲目"}</h2>
            {cur.jellyfinId ? (
              <FavoriteButton
                key={cur.jellyfinId}
                id={cur.jellyfinId}
                favorite={favoriteOf(cur.jellyfinId, cur.favorite === true)}
                title={cur.song}
                className="np-fav"
              />
            ) : null}
          </div>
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
              style={{ "--np-fill": `${progressPct}%` } as CSSProperties}
            />
            <span className="np-time np-time-duration">{fmtClock(duration)}</span>
            <div className={"np-volume" + (volOpen ? " is-open" : "") + (p.volume <= 0.001 ? " is-muted" : "")} ref={volRef}>
              <button
                type="button"
                className="np-vol-btn"
                aria-label={p.volume <= 0.001 ? "音量（已静音）" : `音量 ${Math.round(volumePct)}%`}
                aria-haspopup="dialog"
                aria-expanded={volOpen}
                title="音量"
                onClick={() => setVolOpen((v) => !v)}
              >
                <Icon path={p.volume <= 0.001 ? "M11 5 6 9H3v6h3l5 4V5Zm5 4 5 6m0-6-5 6" : "M11 5 6 9H3v6h3l5 4V5Zm4.5 3.5a5 5 0 0 1 0 7M18 5a9 9 0 0 1 0 14"} className="h-4 w-4" />
              </button>
              {volOpen && (
                <div className="np-vol-pop" role="dialog" aria-label="音量">
                  <button
                    type="button"
                    className="np-vol-value"
                    title={p.volume <= 0.001 ? "取消静音" : "静音"}
                    aria-label={p.volume <= 0.001 ? "取消静音" : "静音"}
                    onClick={() => {
                      if (p.volume <= 0.001) p.setVolume(lastVolumeRef.current || 0.8);
                      else p.setVolume(0);
                    }}
                  >
                    {Math.round(volumePct)}%
                  </button>
                  <div className="np-vol-slider">
                    <input
                      type="range"
                      className="np-range"
                      min={0}
                      max={1}
                      step={0.01}
                      value={p.volume}
                      onChange={(e) => p.setVolume(Number(e.target.value))}
                      aria-label="音量"
                      style={{ "--np-fill": `${volumePct}%` } as CSSProperties}
                    />
                  </div>
                </div>
              )}
            </div>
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

          <div className="np-footer">
            <div className="np-hint">Esc 收起 · 空格播放 · ←/→ 快进 5 秒 · L 歌词 · Q 队列</div>
          </div>
        </div>
        </div>

        {inlineLyrics ? (
          <section className="np-lyrics-inline" aria-label="歌词">
            <div className="np-lyrics-inline-head" {...chromeHoldProps}>
              <button type="button" className="np-lyrics-back" aria-label="返回播放界面" onClick={() => changePanel("none")}>
                <Icon path="M15 18l-6-6 6-6" className="h-4 w-4" />
                播放
              </button>
              <div className="np-panel-title">
                <span>歌词</span>
                {sourcePicker}
              </div>
              <div className="np-panel-actions">
                <button
                  type="button"
                  className="np-size-btn"
                  aria-label="缩小歌词"
                  onClick={() => setLyricSize((v) => (v === "lg" ? "md" : "sm"))}
                >
                  A-
                </button>
                <button
                  type="button"
                  className="np-size-btn"
                  aria-label="放大歌词"
                  onClick={() => setLyricSize((v) => (v === "sm" ? "md" : "lg"))}
                >
                  A+
                </button>
                <button
                  type="button"
                  className="np-icon-btn"
                  aria-label="全屏歌词"
                  title="全屏歌词"
                  onClick={() => changeLyricsFull(true)}
                >
                  <Icon path="M3 9V3h6M21 9V3h-6M3 15v6h6M21 15v6h-6" className="h-4 w-4" />
                </button>
                <button type="button" className="np-panel-close" aria-label="关闭歌词" onClick={() => changePanel("none")}>
                  <Icon path="M6 6l12 12M18 6 6 18" className="h-4 w-4" />
                </button>
              </div>
            </div>
            {lyricsView}
          </section>
        ) : null}
      </div>

      {showPanel ? (
        <aside className={"np-panel" + (panel === "lyrics" ? " np-panel-lyrics" : "") + (fullLyrics ? " is-full" : "")} aria-label={panel === "queue" ? "播放队列" : "歌词"}>
          {fullLyrics ? <ListeningRoomStage playing={p.playing} /> : null}
          <div className="np-panel-head" {...(fullLyrics ? chromeHoldProps : {})}>
            <div className="np-panel-title">
              <span>{panel === "queue" ? "播放队列" : "歌词"}</span>
              {panel === "lyrics" ? sourcePicker : null}
            </div>
            <div className="np-panel-actions">
              {panel === "lyrics" ? (
                <>
                  <button
                    type="button"
                    className="np-size-btn"
                    aria-label="缩小歌词"
                    onClick={() => setLyricSize((v) => (v === "lg" ? "md" : "sm"))}
                  >
                    A-
                  </button>
                  <button
                    type="button"
                    className="np-size-btn"
                    aria-label="放大歌词"
                    onClick={() => setLyricSize((v) => (v === "sm" ? "md" : "lg"))}
                  >
                    A+
                  </button>
                  <button
                    type="button"
                    className="np-icon-btn"
                    aria-label={lyricsFull ? "退出全屏歌词" : "全屏歌词"}
                    aria-pressed={lyricsFull}
                    title={lyricsFull ? "退出全屏歌词 (Esc)" : "全屏歌词"}
                    onClick={() => changeLyricsFull((v) => !v)}
                  >
                    <Icon path={lyricsFull ? "M9 3H3v6M15 3h6v6M9 21H3v-6M15 21h6v-6" : "M3 9V3h6M21 9V3h-6M3 15v6h6M21 15v6h-6"} className="h-4 w-4" />
                  </button>
                </>
              ) : null}
              <button type="button" className="np-panel-close" aria-label="关闭面板" onClick={() => { setPanel("none"); setLyricsFull(false); }}>
                <Icon path="M6 6l12 12M18 6 6 18" className="h-4 w-4" />
              </button>
            </div>
          </div>
          {fullLyrics ? (
            <div className="np-room-side">
              <div className="np-room-cover-wrap">
                {art ? <img className="np-room-cover" src={art} alt="" /> : <div className="np-room-cover np-room-cover-fallback">♪</div>}
                <span className="np-room-cover-glow" aria-hidden />
              </div>
              <div className="np-room-meta">
                <div className="np-room-kicker">Listening Room</div>
                <div className="np-room-song">{cur?.song || "未知曲目"}</div>
                <div className="np-room-artist">{cur?.artist || "未知艺人"}</div>
              </div>
            </div>
          ) : null}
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
            lyricsView
          )}
          {fullLyrics ? (
            <div className="np-fullbar">
              <div className="np-fullbar-track">
                <span className="np-fullbar-art">{art ? <img src={art} alt="" /> : "♪"}</span>
                <span className="np-fullbar-meta">
                  <span className="np-fullbar-title">{cur.song || "未知曲目"}</span>
                  <span className="np-fullbar-artist">{cur.artist || "未知艺人"}</span>
                </span>
              </div>
              <div className="np-fullbar-controls">
                <button type="button" className="np-fullbar-btn" aria-label="上一首" onClick={p.prev}>
                  <Icon path="M6 5v14M18 6v12a1 1 0 0 1-1.6.8l-7-6a1 1 0 0 1 0-1.6l7-6A1 1 0 0 1 18 6Z" />
                </button>
                <button type="button" className="np-fullbar-play" aria-label={p.playing ? "暂停" : "播放"} onClick={p.toggle}>
                  <PlayGlyph playing={p.playing} buffering={p.buffering} />
                </button>
                <button type="button" className="np-fullbar-btn" aria-label="下一首" onClick={() => void p.next()}>
                  <Icon path="M18 5v14M6 6v12a1 1 0 0 0 1.6.8l7-6a1 1 0 0 0 0-1.6l-7-6A1 1 0 0 0 6 6Z" />
                </button>
              </div>
              <div className="np-fullbar-progress">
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
                  style={{ "--np-fill": `${progressPct}%` } as CSSProperties}
                />
                <span className="np-time">{fmtClock(duration)}</span>
              </div>
            </div>
          ) : null}
        </aside>
      ) : null}
    </div>
  );
}
