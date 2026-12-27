import { createContext, useCallback, useContext, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { api, artUrl, fmtClock, playUrl } from "../api";
import { GlassButton } from "../components/liquid-glass/glass-button";
import { toast } from "../shell/Toaster";
import type { Playable, SearchItem } from "../types";
import { applyRootAccent, useArtworkAccent } from "../theme";
import { NowPlaying } from "./NowPlaying";

export type RepeatMode = "off" | "all" | "one";

export type PlayerApi = {
  queue: Playable[];
  current: Playable | null;
  currentIndex: number;
  playing: boolean;
  buffering: boolean;
  time: number;
  duration: number;
  volume: number;
  radioId: string | null;
  expanded: boolean;
  setExpanded: (v: boolean) => void;
  repeat: RepeatMode;
  setRepeat: (v: RepeatMode) => void;
  shuffle: boolean;
  setShuffle: (v: boolean) => void;
  play: (list: Playable[], at?: number) => boolean;
  jumpTo: (index: number) => void;
  toggle: () => void;
  next: () => Promise<void>;
  prev: () => void;
  seek: (t: number) => void;
  setVolume: (v: number) => void;
  startRadio: (id: string, name: string) => Promise<void>;
  getTime: () => number;
};

const Ctx = createContext<PlayerApi | null>(null);

export function usePlayer(): PlayerApi {
  const v = useContext(Ctx);
  if (!v) throw new Error("usePlayer outside provider");
  return v;
}

function PlayIcon({ playing }: { playing: boolean }) {
  return playing ? (
    <svg viewBox="0 0 24 24" className="h-4 w-4 fill-current"><rect x="6" y="5" width="4" height="14" rx="1" /><rect x="14" y="5" width="4" height="14" rx="1" /></svg>
  ) : (
    <svg viewBox="0 0 24 24" className="h-4 w-4 fill-current"><path d="M8 5.5v13a1 1 0 0 0 1.5.87l10-6.5a1 1 0 0 0 0-1.74l-10-6.5A1 1 0 0 0 8 5.5Z" /></svg>
  );
}

export function PlayerProvider({ children }: { children: ReactNode }) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [queue, setQueue] = useState<Playable[]>([]);
  const [index, setIndex] = useState(-1);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolumeState] = useState(0.9);
  const [radioId, setRadioId] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [repeat, setRepeat] = useState<RepeatMode>("off");
  const [shuffle, setShuffle] = useState(false);
  const [buffering, setBuffering] = useState(false);
  const queueRef = useRef<Playable[]>([]);
  const indexRef = useRef(-1);
  const radioRef = useRef<string | null>(null);
  const repeatRef = useRef<RepeatMode>("off");
  const shuffleRef = useRef(false);
  const pending = useRef<SearchItem[]>([]);
  const pendingFor = useRef<string | null>(null);
  const current = index >= 0 ? queue[index] || null : null;
  const accentSrc = current?.artwork ? artUrl(current.artwork, 96) : "";
  const accent = useArtworkAccent(accentSrc);
  const [themeTick, setThemeTick] = useState(0);

  useEffect(() => {
    const onTheme = () => setThemeTick((v) => v + 1);
    window.addEventListener("amdl-theme", onTheme);
    return () => window.removeEventListener("amdl-theme", onTheme);
  }, []);

  useEffect(() => {
    applyRootAccent(accent);
  }, [accent, themeTick]);

  useEffect(() => {
    queueRef.current = queue;
  }, [queue]);
  useEffect(() => {
    indexRef.current = index;
  }, [index]);
  useEffect(() => {
    radioRef.current = radioId;
  }, [radioId]);
  useEffect(() => {
    repeatRef.current = repeat;
  }, [repeat]);
  useEffect(() => {
    shuffleRef.current = shuffle;
  }, [shuffle]);

  const loadAt = useCallback((list: Playable[], at: number): boolean => {
    const item = list[at];
    if (!item) return false;
    const audio = audioRef.current;
    if (!audio) return false;
    const src = item.path ? playUrl(item.path) : item.url;
    if (!src) return false;
    queueRef.current = list;
    indexRef.current = at;
    setQueue(list);
    setIndex(at);
    audio.src = src;
    setTime(0);
    setDuration(0);
    setBuffering(true);
    audio.play().then(
      () => {
        setPlaying(true);
        void api
          .recordPlay({
            key: item.key,
            song: item.song,
            artist: item.artist,
            album: item.album,
            artwork: item.artwork,
            path: item.path,
            source: item.source ?? (item.path ? "library" : item.jellyfinId ? "jellyfin" : "apple"),
            trackId: item.trackId,
            jellyfinId: item.jellyfinId
          })
          .catch(() => {});
      },
      (e: Error) => {
        if (e.name !== "NotAllowedError") toast.error("无法播放", { description: e.message });
        setPlaying(false);
      }
    );
    return true;
  }, []);

  const play = useCallback(
    (list: Playable[], at = 0) => {
      if (!list.length) return false;
      setRadioId(null);
      radioRef.current = null;
      return loadAt(list, at);
    },
    [loadAt]
  );

  const jumpTo = useCallback(
    (at: number) => {
      if (at < 0 || at >= queueRef.current.length) return;
      loadAt(queueRef.current, at);
    },
    [loadAt]
  );

  const toPlayable = useCallback(async (t: SearchItem): Promise<Playable | null> => {
    try {
      const j = await api.prepareRadio(t.id, t.url || "");
      if (j.path) return { key: t.id, path: j.path, song: t.name, artist: t.artistName, album: t.albumName, trackId: t.id, artwork: t.artwork };
    } catch {
      /* fall back to the 30 s preview */
    }
    if (t.previewUrl)
      return { key: t.id, preview: true, url: t.previewUrl, song: t.name, artist: t.artistName, album: t.albumName, trackId: t.id, artwork: t.artwork };
    return null;
  }, []);

  const radioPrepareOne = useCallback(
    async (id: string): Promise<Playable | null> => {
      if (pendingFor.current !== id) {
        pending.current = [];
        pendingFor.current = id;
      }
      if (pending.current.length === 0) {
        try {
          const last = queueRef.current[queueRef.current.length - 1];
          const data = await api.stationNext(id, last?.trackId);
          const seen = new Set(queueRef.current.map((q) => q.trackId).filter(Boolean));
          for (const t of data.tracks || []) {
            if (t.id && !seen.has(t.id) && !pending.current.some((p) => p.id === t.id)) pending.current.push(t);
          }
        } catch (e) {
          toast.error("电台取不到曲目", { description: (e as Error).message });
          return null;
        }
      }
      const t = pending.current.shift();
      if (!t) return null;
      return toPlayable(t);
    },
    [toPlayable]
  );

  const advance = useCallback(async (auto: boolean) => {
    const q = queueRef.current;
    const i = indexRef.current;
    const audio = audioRef.current;
    if (auto && repeatRef.current === "one" && audio) {
      audio.currentTime = 0;
      void audio.play();
      return;
    }
    const rid = radioRef.current;
    if (rid) {
      if (i + 1 < q.length) {
        loadAt(q, i + 1);
        return;
      }
      const item = await radioPrepareOne(rid);
      if (!item) {
        toast("这个电台暂时没有更多曲目");
        setPlaying(false);
        return;
      }
      const list = [...q, item];
      loadAt(list, list.length - 1);
      return;
    }
    if (shuffleRef.current && q.length > 1) {
      let nextIndex = i;
      while (nextIndex === i) nextIndex = Math.floor(Math.random() * q.length);
      loadAt(q, nextIndex);
      return;
    }
    if (i + 1 < q.length) {
      loadAt(q, i + 1);
      return;
    }
    if (repeatRef.current === "all" && q.length > 0) {
      loadAt(q, 0);
      return;
    }
    setPlaying(false);
  }, [loadAt, radioPrepareOne]);

  const next = useCallback(() => advance(false), [advance]);

  const prev = useCallback(() => {
    const audio = audioRef.current;
    if (!audio) return;
    if (audio.currentTime >= 4 || indexRef.current <= 0) {
      audio.currentTime = 0;
      return;
    }
    loadAt(queueRef.current, indexRef.current - 1);
  }, [loadAt]);

  const startRadio = useCallback(
    async (id: string, name: string) => {
      pending.current = [];
      pendingFor.current = null;
      setRadioId(id);
      radioRef.current = id;
      setQueue([]);
      setIndex(-1);
      queueRef.current = [];
      toast("正在准备电台", { description: `${name} · 第一首要下载解密，通常 20–50 秒` });
      const item = await radioPrepareOne(id);
      if (!item) {
        toast.error("这个电台暂时取不到曲目", { description: name });
        setRadioId(null);
        return;
      }
      loadAt([item], 0);
    },
    [loadAt, radioPrepareOne]
  );

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.volume = volume;
  }, [volume]);

  /* 系统媒体控制（锁屏 / 耳机键 / 媒体面板）：不依赖页面在前台 */
  useEffect(() => {
    const ms = typeof navigator !== "undefined" ? navigator.mediaSession : undefined;
    if (!ms) return;
    const audio = audioRef.current;
    const clear = () => {
      for (const action of ["play", "pause", "previoustrack", "nexttrack", "seekbackward", "seekforward", "seekto"] as const) {
        try {
          ms.setActionHandler(action, null);
        } catch {
          /* 某些浏览器不支持其中某个 action */
        }
      }
    };
    if (!current) {
      ms.metadata = null;
      ms.playbackState = "none";
      clear();
      return;
    }
    if (typeof MediaMetadata !== "undefined") {
      ms.metadata = new MediaMetadata({
        title: current.song || "未知曲目",
        artist: current.artist || "",
        album: current.album || "",
        artwork: current.artwork
          ? [
              { src: artUrl(current.artwork, 96), sizes: "96x96" },
              { src: artUrl(current.artwork, 256), sizes: "256x256" },
              { src: artUrl(current.artwork, 512), sizes: "512x512" }
            ]
          : []
      });
    }
    ms.playbackState = playing ? "playing" : "paused";
    const set = (action: MediaSessionAction, handler: MediaSessionActionHandler | null) => {
      try {
        ms.setActionHandler(action, handler);
      } catch {
        /* ignore unsupported actions */
      }
    };
    set("play", () => void audio?.play());
    set("pause", () => audio?.pause());
    set("previoustrack", () => prev());
    set("nexttrack", () => void next());
    set("seekbackward", (d) => {
      if (audio) audio.currentTime = Math.max(0, audio.currentTime - (d.seekOffset || 10));
    });
    set("seekforward", (d) => {
      if (audio) audio.currentTime = Math.min(audio.duration || Infinity, audio.currentTime + (d.seekOffset || 10));
    });
    set("seekto", (d) => {
      if (audio && d.seekTime != null) audio.currentTime = Math.min(audio.duration || Infinity, Math.max(0, d.seekTime));
    });
    return clear;
  }, [current, playing, next, prev]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    const onTime = () => setTime(audio.currentTime || 0);
    const onMeta = () => setDuration(Number.isFinite(audio.duration) ? audio.duration : 0);
    const onPlay = () => { setPlaying(true); setBuffering(false); };
    const onPause = () => setPlaying(false);
    const onWaiting = () => setBuffering(true);
    const onCanPlay = () => setBuffering(false);
    const onEnded = () => {
      const cur = queueRef.current[indexRef.current];
      if (!radioRef.current && cur?.preview) {
        setPlaying(false);
        return;
      }
      void advance(true);
    };
    const onError = () => {
      setPlaying(false);
      setBuffering(false);
      toast.error("这首歌无法播放");
    };
    audio.addEventListener("timeupdate", onTime);
    audio.addEventListener("seeked", onTime);
    audio.addEventListener("loadedmetadata", onMeta);
    audio.addEventListener("play", onPlay);
    audio.addEventListener("pause", onPause);
    audio.addEventListener("waiting", onWaiting);
    audio.addEventListener("canplay", onCanPlay);
    audio.addEventListener("ended", onEnded);
    audio.addEventListener("error", onError);
    return () => {
      audio.removeEventListener("timeupdate", onTime);
      audio.removeEventListener("seeked", onTime);
      audio.removeEventListener("loadedmetadata", onMeta);
      audio.removeEventListener("play", onPlay);
      audio.removeEventListener("pause", onPause);
      audio.removeEventListener("waiting", onWaiting);
      audio.removeEventListener("canplay", onCanPlay);
      audio.removeEventListener("ended", onEnded);
      audio.removeEventListener("error", onError);
    };
  }, [advance]);

  const toggle = useCallback(() => {
    const audio = audioRef.current;
    if (!audio || !audio.src) return;
    if (audio.paused) void audio.play();
    else audio.pause();
  }, []);

  const seek = useCallback((t: number) => {
    const audio = audioRef.current;
    if (!audio) return;
    const max = Number.isFinite(audio.duration) ? audio.duration : null;
    audio.currentTime = Math.max(0, max === null ? t : Math.min(max, t));
  }, []);

  const apiValue: PlayerApi = {
    queue,
    current,
    currentIndex: index,
    playing,
    buffering,
    time,
    duration,
    volume,
    radioId,
    expanded,
    setExpanded,
    repeat,
    setRepeat,
    shuffle,
    setShuffle,
    play,
    jumpTo,
    toggle,
    next,
    prev,
    seek,
    setVolume: setVolumeState,
    startRadio,
    getTime: () => audioRef.current?.currentTime ?? 0
  };

  return (
    <Ctx.Provider value={apiValue}>
      {children}
      <audio ref={audioRef} preload="metadata" />
      <PlayerBar />
      <NowPlaying player={apiValue} />
    </Ctx.Provider>
  );
}

export function PlayerBar() {
  const p = usePlayer();
  const sub = [p.current?.artist, p.current?.album].filter(Boolean).join(" · ");
  const art = p.current?.artwork ? artUrl(p.current.artwork, 120) : "";
  const lastVolumeRef = useRef(0.8);
  useEffect(() => {
    if (p.volume > 0.01) lastVolumeRef.current = p.volume;
  }, [p.volume]);
  return (
    <div className={"player " + (p.current ? "is-on" : "")} aria-hidden={!p.current}>
      <div className="player-shell">
        <div className="player-card">
          <button type="button" className="player-art player-art-btn" aria-label="展开播放器" onClick={() => p.setExpanded(true)}>
            {art ? <img src={art} alt="" /> : <span>♪</span>}
          </button>
          <span className={"player-bars" + (p.playing ? "" : " is-paused")} aria-hidden>
            <i /><i /><i />
          </span>
          <button type="button" className="min-w-0 flex-1 text-left" aria-label="展开播放器" onClick={() => p.setExpanded(true)}>
            <span className="block truncate text-[13px] font-medium text-[var(--fg)]">{p.current?.song || "未知曲目"}</span>
            <span className="block truncate text-[11px] text-[var(--muted)]">{sub || "—"}</span>
          </button>
          <div className="flex items-center gap-2">
            <GlassButton size="sm" className="hidden h-8 w-8 justify-center rounded-full !px-0 sm:inline-flex" aria-label="上一首" onClick={p.prev}>
              <svg viewBox="0 0 24 24" className="h-4 w-4 fill-current"><path d="M7 5h2v14H7zM19 5.5v13a1 1 0 0 1-1.6.8l-8-6.5a1 1 0 0 1 0-1.6l8-6.5a1 1 0 0 1 1.6.8Z" /></svg>
            </GlassButton>
            <GlassButton size="sm" material="tinted" className="player-play h-9 w-9 justify-center rounded-full !px-0" aria-label={p.playing ? "暂停" : "播放"} onClick={p.toggle}>
              <PlayIcon playing={p.playing} />
            </GlassButton>
            <GlassButton size="sm" className="hidden h-8 w-8 justify-center rounded-full !px-0 sm:inline-flex" aria-label="下一首" onClick={() => void p.next()}>
              <svg viewBox="0 0 24 24" className="h-4 w-4 fill-current"><path d="M15 5h2v14h-2zM5 5.5v13a1 1 0 0 0 1.6.8l8-6.5a1 1 0 0 0 0-1.6l-8-6.5a1 1 0 0 0-1.6.8Z" /></svg>
            </GlassButton>
          </div>
          <div className="hidden min-w-0 flex-1 items-center gap-3 md:flex">
            <span className="w-10 text-right font-mono text-[11px] text-[var(--muted)]">{fmtClock(p.time)}</span>
            <input
              type="range"
              className="seek"
              min={0}
              max={p.duration || 1}
              step={0.5}
              value={Math.min(p.time, p.duration || 0)}
              onChange={(e) => p.seek(Number(e.target.value))}
              aria-label="播放进度"
            />
            <span className="w-10 font-mono text-[11px] text-[var(--muted)]">{fmtClock(p.duration)}</span>
          </div>
          <div className={"player-volume hidden items-center gap-2 lg:flex" + (p.volume <= 0.001 ? " is-muted" : "")}>
            <button
              type="button"
              className="player-vol-btn"
              aria-label={p.volume <= 0.001 ? "取消静音" : "静音"}
              onClick={() => {
                if (p.volume <= 0.001) p.setVolume(lastVolumeRef.current || 0.8);
                else p.setVolume(0);
              }}
            >
              <svg viewBox="0 0 24 24" className="h-4 w-4 fill-none stroke-current stroke-2" aria-hidden>
                <path d={p.volume <= 0.001 ? "M11 5 6 9H3v6h3l5 4V5Zm5 4 5 6m0-6-5 6" : "M11 5 6 9H3v6h3l5 4V5Zm4.5 3.5a5 5 0 0 1 0 7M18 5a9 9 0 0 1 0 14"} strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>
            <input
              type="range"
              className="vol"
              min={0}
              max={1}
              step={0.01}
              value={p.volume}
              onChange={(e) => p.setVolume(Number(e.target.value))}
              aria-label="音量"
              style={{ "--vol-fill": `${Math.round(p.volume * 100)}%` } as CSSProperties}
            />
            <span className="player-vol-value" aria-hidden="true">{Math.round(p.volume * 100)}%</span>
          </div>
          <button
            type="button"
            className="player-expand"
            aria-label="展开播放器"
            onClick={() => p.setExpanded(true)}
          >
            <svg viewBox="0 0 24 24" className="h-4 w-4 fill-none stroke-current stroke-2" aria-hidden>
              <path d="M7 14l5-5 5 5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
          <input
            type="range"
            className="player-mobile-seek md:hidden"
            min={0}
            max={p.duration || 1}
            step={0.5}
            value={Math.min(p.time, p.duration || 0)}
            onChange={(e) => p.seek(Number(e.target.value))}
            aria-label="播放进度"
          />
        </div>
      </div>
    </div>
  );
}
