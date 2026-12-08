import type { Format } from "./types";

export type QualityBucket = "alac" | "atmos" | "aac";

/** 一个 Format 归到用户能选的三档之一；看不懂的编码不进下载菜单。 */
export function qualityBucket(f: Format): QualityBucket | null {
  if (f.atmos) return "atmos";
  if (f.codec === "alac") return "alac";
  if (f.codec === "aac" || f.codec === "he-aac") return "aac";
  return null;
}

/** 每档取第一条：清单已按优先级排好，后面的同档是更低码率/采样率。 */
export function bestByCodec(formats?: Format[]): Partial<Record<QualityBucket, Format>> {
  const out: Partial<Record<QualityBucket, Format>> = {};
  for (const f of formats || []) {
    const key = qualityBucket(f);
    if (key && !out[key]) out[key] = f;
  }
  return out;
}
