import { useEffect, useRef, useState } from "react";
import { artUrl } from "../api";
import { usePlayer } from "./Player";

/**
 * Apple Music 音乐视频的 30 秒预告。
 *
 * 发现页/MV 榜单/搜索结果/详情页都通过 `openMvPreview` 打开同一个视频弹层；
 * 预览地址是 Apple 目录返回的 progressive H.264 `.m4v`，无需 wrapper 解密。
 */
export type MvPreviewPayload = {
  id?: string;
  title: string;
  artist?: string;
  artwork?: string;
  url: string;
};

const EVENT = "amdl:mv-preview";

export function openMvPreview(payload: MvPreviewPayload): void {
  if (!payload.url || typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<MvPreviewPayload>(EVENT, { detail: payload }));
}

export function MvPreviewHost() {
  const player = usePlayer();
  const playerRef = useRef(player);
  playerRef.current = player;
  const videoRef = useRef<HTMLVideoElement>(null);
  const [item, setItem] = useState<MvPreviewPayload | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const onOpen = (event: Event) => {
      const payload = (event as CustomEvent<MvPreviewPayload>).detail;
      if (!payload?.url) return;
      setFailed(false);
      setItem(payload);
    };
    window.addEventListener(EVENT, onOpen);
    return () => window.removeEventListener(EVENT, onOpen);
  }, []);

  useEffect(() => {
    if (!item) return;
    /* 避免 MV 预告和正在播放的音乐叠音。 */
    if (playerRef.current.playing) playerRef.current.toggle();
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setItem(null);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      document.body.style.overflow = previous;
      window.removeEventListener("keydown", onKey, true);
      const video = videoRef.current;
      if (video) {
        video.pause();
        video.removeAttribute("src");
        video.load();
      }
    };
  }, [item]);

  if (!item) return null;

  const poster = item.artwork ? artUrl(item.artwork, 800) : "";

  return (
    <div
      className="mv-modal"
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) setItem(null);
      }}
    >
      <div className="mv-sheet" role="dialog" aria-modal="true" aria-label={`${item.title} 30 秒 MV 预告`}>
        <header className="mv-head">
          <div className="mv-copy">
            <div className="mv-kicker">MV 预告 · 30 秒</div>
            <h2 title={item.title}>{item.title}</h2>
            <p>{item.artist || "未知艺人"}</p>
          </div>
          <button type="button" className="mv-close" aria-label="关闭 MV 预告" onClick={() => setItem(null)}>
            <svg viewBox="0 0 24 24" className="h-5 w-5 fill-none stroke-current stroke-2" aria-hidden>
              <path d="M6 6l12 12M18 6 6 18" strokeLinecap="round" />
            </svg>
          </button>
        </header>
        <div className="mv-stage">
          {failed ? (
            <div className="mv-error">这个 MV 预告暂时无法播放。</div>
          ) : (
            <video
              ref={videoRef}
              className="mv-video"
              src={item.url}
              poster={poster || undefined}
              controls
              autoPlay
              playsInline
              preload="metadata"
              onError={() => setFailed(true)}
            >
              当前浏览器无法播放这个视频。
            </video>
          )}
        </div>
        <footer className="mv-foot">Apple Music 提供的 30 秒预览 · 完整 MV 可在详情页下载</footer>
      </div>
    </div>
  );
}
