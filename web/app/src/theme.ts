import { useEffect, useState } from "react";

export type ArtAccent = { base: string; soft: string; line: string; glow: string; text: string };

/**
 * 从封面提取一个稳定的强调色。只读取 32×32 的缩略图；跨域图片读取失败时返回 null，
 * 由调用方回退到默认青色。封面变化时重算，避免每一帧都碰 canvas。
 */
export function useArtworkAccent(src: string): ArtAccent | null {
  const [accent, setAccent] = useState<ArtAccent | null>(null);
  useEffect(() => {
    if (!src) {
      setAccent(null);
      return;
    }
    let alive = true;
    const img = new Image();
    img.decoding = "async";
    img.onload = () => {
      if (!alive) return;
      try {
        const canvas = document.createElement("canvas");
        canvas.width = 32;
        canvas.height = 32;
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        if (!ctx) return;
        ctx.drawImage(img, 0, 0, 32, 32);
        const px = ctx.getImageData(0, 0, 32, 32).data;
        let r = 0, g = 0, b = 0, weightSum = 0, satSum = 0, count = 0;
        for (let i = 0; i < px.length; i += 4) {
          const R = px[i], G = px[i + 1], B = px[i + 2];
          const max = Math.max(R, G, B), min = Math.min(R, G, B);
          const sat = max > 0 ? (max - min) / max : 0;
          const lum = (R + G + B) / 3;
          const weight = (0.15 + sat * sat) * (lum > 30 && lum < 235 ? 1 : 0.08);
          r += R * weight; g += G * weight; b += B * weight; weightSum += weight;
          satSum += sat; count += 1;
        }
        if (weightSum === 0 || satSum / count < 0.08) {
          setAccent(null);
          return;
        }
        r /= weightSum; g /= weightSum; b /= weightSum;
        const max = Math.max(r, g, b) || 1;
        const scale = 218 / max;
        const R = Math.min(255, Math.round(r * scale));
        const G = Math.min(255, Math.round(g * scale));
        const B = Math.min(255, Math.round(b * scale));
        const TR = Math.round(R * 0.5 + 127.5);
        const TG = Math.round(G * 0.5 + 127.5);
        const TB = Math.round(B * 0.5 + 127.5);
        setAccent({
          base: `rgb(${R} ${G} ${B})`,
          soft: `rgba(${R}, ${G}, ${B}, 0.16)`,
          line: `rgba(${R}, ${G}, ${B}, 0.46)`,
          glow: `rgba(${R}, ${G}, ${B}, 0.15)`,
          text: `rgb(${TR} ${TG} ${TB})`
        });
      } catch {
        if (alive) setAccent(null);
      }
    };
    img.onerror = () => { if (alive) setAccent(null); };
    img.src = src;
    return () => { alive = false; };
  }, [src]);
  return accent;
}

const ROOT_KEYS = [
  "--accent",
  "--accent-soft",
  "--accent-line",
  "--accent-glow",
  "--accent-text",
  "--np-accent",
  "--np-accent-soft",
  "--np-accent-line",
  "--np-accent-glow",
  "--np-accent-text"
] as const;

function rgbParts(value: string): [number, number, number] | null {
  const m = value.match(/\d+(?:\.\d+)?/g);
  if (!m || m.length < 3) return null;
  return [Number(m[0]), Number(m[1]), Number(m[2])];
}

/** 浅色纸面上的封面色需要压暗，否则浅色强调色在白纸上对比不足。 */
function paperAccent(accent: ArtAccent): ArtAccent {
  const parts = rgbParts(accent.base);
  if (!parts) return accent;
  const max = Math.max(parts[0], parts[1], parts[2]) || 1;
  const ink = parts.map((v) => Math.round((v / max) * 132 + 18));
  const text = ink.map((v) => Math.round(v * 0.7 + 28));
  return {
    base: `rgb(${ink[0]} ${ink[1]} ${ink[2]})`,
    soft: `rgba(${ink[0]}, ${ink[1]}, ${ink[2]}, 0.12)`,
    line: `rgba(${ink[0]}, ${ink[1]}, ${ink[2]}, 0.38)`,
    glow: `rgba(${ink[0]}, ${ink[1]}, ${ink[2]}, 0.10)`,
    text: `rgb(${text[0]} ${text[1]} ${text[2]})`
  };
}

/** 把封面色写入根节点，导航、玻璃卡片与播放器共享同一组材质 token。 */
export function applyRootAccent(accent: ArtAccent | null): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  if (!accent) {
    for (const key of ROOT_KEYS) root.style.removeProperty(key);
    return;
  }
  const tuned = root.classList.contains("dark") ? accent : paperAccent(accent);
  root.style.setProperty("--accent", tuned.base);
  root.style.setProperty("--accent-soft", tuned.soft);
  root.style.setProperty("--accent-line", tuned.line);
  root.style.setProperty("--accent-glow", tuned.glow);
  root.style.setProperty("--accent-text", tuned.text);
  root.style.setProperty("--np-accent", tuned.base);
  root.style.setProperty("--np-accent-soft", tuned.soft);
  root.style.setProperty("--np-accent-line", tuned.line);
  root.style.setProperty("--np-accent-glow", tuned.glow);
  root.style.setProperty("--np-accent-text", tuned.text);
}
