/**
 * 进程内 TTL 缓存 —— 只给「编辑维护、按天/小时才变」的目录数据用。
 *
 * 为什么需要：发现页每次挂载都打 `/api/discover` + `/api/charts`，而 Apple 的
 * 榜单几天才动一次、个性化货架每天刷新。每次导航都重新抓一遍纯属浪费，
 * 用户看到的却是「点进发现就要等」。
 *
 * 设计刻意很小：
 *   · 只有成功结果入缓存，失败不污染（下次还会重试）；
 *   · 并发请求合并（两个标签同时打开只打一次上游）；
 *   · 上游失败时**返回旧值**并标记 stale —— 有旧数据总比整页报错好；
 *   · `force` 用于界面上的「刷新」按钮，绕过新鲜度检查。
 */
export type CacheEntry = { at: number; value: unknown };
export type CacheSnapshot = Record<string, CacheEntry>;

const entries = new Map<string, CacheEntry>();
const inflight = new Map<string, Promise<unknown>>();
let persist: ((snapshot: CacheSnapshot) => void) | null = null;

/** 进程重启后把上次成功取到的目录数据装回来；TTL 仍按原来的 at 判断。 */
export function hydrate(data: CacheSnapshot): void {
    for (const [key, entry] of Object.entries(data || {})) {
        if (!entry || typeof entry.at !== "number" || !("value" in entry)) continue;
        entries.set(key, { at: entry.at, value: entry.value });
    }
}

export function snapshot(): CacheSnapshot {
    return Object.fromEntries(entries.entries());
}

/** 注册持久化回调；写失败不能影响请求，回调内部自行处理错误。 */
export function setPersist(fn: ((snapshot: CacheSnapshot) => void) | null): void {
    persist = fn;
}

function save(): void {
    if (persist) persist(snapshot());
}

export type CachedResult<T> = {
    value: T;
    /** 这份数据是什么时候从上游取到的（ms） */
    at: number;
    /** true = 直接用了缓存，没有请求上游 */
    hit: boolean;
    /** true = 上游这次失败了，返回的是更早的旧值 */
    stale: boolean;
};

/** 读缓存但不触发请求：给「首屏能直接带上就带上」的 boot 注入用。 */
export function peek<T>(key: string): { value: T; at: number } | null {
    const e = entries.get(key);
    return e ? { value: e.value as T, at: e.at } : null;
}

/** 配置/地区/语言变了以后清空，避免继续用旧商店的数据。 */
export function clearCache(): void {
    entries.clear();
    inflight.clear();
    save();
}

export async function cached<T>(
    key: string,
    ttlMs: number,
    load: () => Promise<T>,
    force = false
): Promise<CachedResult<T>> {
    const now = Date.now();
    const entry = entries.get(key);

    if (!force && entry && now - entry.at < ttlMs) {
        return { value: entry.value as T, at: entry.at, hit: true, stale: false };
    }

    /* 同一份数据正在取：搭车，不重复请求。force 时另起一趟，保证「刷新」真的刷新。 */
    const running = inflight.get(key);
    if (!force && running) {
        try {
            const value = (await running) as T;
            const at = entries.get(key)?.at ?? Date.now();
            return { value, at, hit: false, stale: false };
        } catch (err) {
            if (entry) return { value: entry.value as T, at: entry.at, hit: true, stale: true };
            throw err;
        }
    }

    const task = load()
        .then((value) => {
            entries.set(key, { at: Date.now(), value });
            save();
            return value;
        })
        .finally(() => {
            if (inflight.get(key) === task) inflight.delete(key);
        });
    inflight.set(key, task);

    try {
        const value = (await task) as T;
        return { value, at: entries.get(key)?.at ?? Date.now(), hit: false, stale: false };
    } catch (err) {
        if (entry) return { value: entry.value as T, at: entry.at, hit: true, stale: true };
        throw err;
    }
}
