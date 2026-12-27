import { useEffect, useState } from "react";

/**
 * 浏览器端的播放/歌词偏好。
 *
 * 放在 localStorage，设置页修改后立即生效，无需重启容器；跨标签页通过
 * storage 事件同步。与服务器端开关（如 LYRICS_THIRD_PARTY）叠加生效。
 */
export type PlayerPrefs = {
  /** 是否允许 Jellyfin 歌词请求走第三方兜底（Apple Music / LRCLIB）。 */
  thirdPartyLyrics: boolean;
  /** 全屏歌词与播放器顶部控件空闲后自动隐藏。 */
  autoHideChrome: boolean;
  /** 自动隐藏延迟（毫秒）。 */
  chromeHideDelayMs: number;
};

export const DEFAULT_PLAYER_PREFS: PlayerPrefs = {
  thirdPartyLyrics: true,
  autoHideChrome: true,
  chromeHideDelayMs: 3000
};

export const CHROME_DELAY_OPTIONS = [
  { value: "2000", label: "2 秒" },
  { value: "3000", label: "3 秒" },
  { value: "5000", label: "5 秒" },
  { value: "8000", label: "8 秒" }
];

const KEY = "amdl-player-prefs";
const EVENT = "amdl-player-prefs-change";

function normalize(raw: unknown): PlayerPrefs {
  const obj = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const delay = Number(obj.chromeHideDelayMs);
  return {
    thirdPartyLyrics: typeof obj.thirdPartyLyrics === "boolean" ? obj.thirdPartyLyrics : DEFAULT_PLAYER_PREFS.thirdPartyLyrics,
    autoHideChrome: typeof obj.autoHideChrome === "boolean" ? obj.autoHideChrome : DEFAULT_PLAYER_PREFS.autoHideChrome,
    chromeHideDelayMs: Number.isFinite(delay) && delay >= 1000 && delay <= 15000 ? Math.round(delay) : DEFAULT_PLAYER_PREFS.chromeHideDelayMs
  };
}

export function readPlayerPrefs(): PlayerPrefs {
  if (typeof window === "undefined") return DEFAULT_PLAYER_PREFS;
  try {
    const raw = window.localStorage.getItem(KEY);
    return normalize(raw ? JSON.parse(raw) : null);
  } catch {
    return DEFAULT_PLAYER_PREFS;
  }
}

export function writePlayerPrefs(patch: Partial<PlayerPrefs>): PlayerPrefs {
  const next = normalize({ ...readPlayerPrefs(), ...patch });
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(KEY, JSON.stringify(next));
    } catch {
      /* 隐私模式禁用 localStorage 时仍返回新值供本次渲染使用 */
    }
    window.dispatchEvent(new CustomEvent(EVENT));
  }
  return next;
}

export function usePlayerPrefs(): [PlayerPrefs, (patch: Partial<PlayerPrefs>) => void] {
  const [prefs, setPrefs] = useState<PlayerPrefs>(readPlayerPrefs);
  useEffect(() => {
    const sync = () => setPrefs(readPlayerPrefs());
    window.addEventListener(EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);
  const update = (patch: Partial<PlayerPrefs>) => {
    setPrefs(writePlayerPrefs(patch));
  };
  return [prefs, update];
}
