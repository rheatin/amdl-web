/**
 * 浏览器端的短期缓存（sessionStorage）。
 *
 * 只用于「编辑维护 / 每天才变」的目录数据（发现页的推荐与榜单）。
 * 目的很直接：从发现页点进专辑再返回时，不该再等一轮 Apple 请求，
 * 也不该让每次导航都重新加载整页。
 *
 * 语义：
 *   · 新鲜（< ttl）→ 直接用，不发请求；
 *   · 过期但有旧值 → 先渲染旧值，再后台刷新；
 *   · 手动刷新 → 忽略新鲜度，强制请求。
 */
type Stored<T> = { at: number; value: T };

function key(name: string): string {
  return `amdl.cache.${name}`;
}

export function readCache<T>(name: string): Stored<T> | null {
  try {
    const raw = sessionStorage.getItem(key(name));
    if (!raw) return null;
    const v = JSON.parse(raw) as Stored<T>;
    return v && typeof v.at === "number" ? v : null;
  } catch {
    return null;
  }
}

export function writeCache<T>(name: string, value: T, at = Date.now()): void {
  try {
    sessionStorage.setItem(key(name), JSON.stringify({ at, value }));
  } catch {
    /* 配额满 / 隐私模式：缓存只是优化，失败不影响功能 */
  }
}

export function clearCache(name: string): void {
  try {
    sessionStorage.removeItem(key(name));
  } catch {
    /* ignore */
  }
}
