import { useEffect, useState } from "react";
import { api } from "../api";
import { toast } from "./Toaster";

const overrides = new Map<string, boolean>();

/** 当前 SPA 会话里的最新收藏状态；跨列表面板和播放器共享，避免重挂载后显示旧值。 */
export function favoriteOf(id: string, fallback: boolean): boolean {
  return overrides.has(id) ? (overrides.get(id) as boolean) : fallback;
}

export function FavoriteButton({
  id,
  favorite,
  title,
  className = "",
  onChanged
}: {
  id: string;
  favorite: boolean;
  title?: string;
  className?: string;
  onChanged?: (next: boolean) => void;
}) {
  const [on, setOn] = useState(() => favoriteOf(id, favorite));
  const [busy, setBusy] = useState(false);
  useEffect(() => setOn(favoriteOf(id, favorite)), [id, favorite]);

  async function toggle() {
    if (busy) return;
    setBusy(true);
    const next = !on;
    try {
      await api.jellyfinSetFavorite(id, next);
      overrides.set(id, next);
      setOn(next);
      onChanged?.(next);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      toast.error(next ? "收藏失败" : "取消收藏失败", { description: message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <button
      type="button"
      className={"jf-fav-btn" + (on ? " is-on" : "") + (className ? " " + className : "")}
      aria-label={on ? `取消收藏${title ? " " + title : ""}` : `收藏${title ? " " + title : ""}`}
      aria-pressed={on}
      title={on ? "取消收藏" : "收藏"}
      disabled={busy}
      onClick={(e) => {
        e.stopPropagation();
        void toggle();
      }}
    >
      <svg
        viewBox="0 0 24 24"
        fill={on ? "currentColor" : "none"}
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden
      >
        <path d="M12 20.5s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7.1a4.3 4.3 0 0 1 7.5 3.2c0 5.6-7.5 10.2-7.5 10.2Z" />
      </svg>
    </button>
  );
}
