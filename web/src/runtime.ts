import fs from "node:fs";
import path from "node:path";
import { config } from "./config.js";
import { store } from "./store.js";

/**
 * 运行状态：前端只需要知道「现在能不能下载」以及「为什么不能」。
 *
 * wrapper-lite 的 /status 只回 code/msg/regions，不会直接说 token 过期；
 * 所以这里综合四件事：
 *   1. /status 是否可达、返回是否 SUCCESS
 *   2. wrapper 是否在等 2FA（2fa.txt 是否还在）
 *   3. token 缓存多久没更新了
 *   4. 最近 24 小时有没有任务因 401/403/鉴权失败
 *
 * 结果缓存 5 秒：侧栏和配置页可能同时轮询，不该因此打两次 wrapper。
 */
export type RuntimeState = "ok" | "twofa" | "unreachable" | "error" | "degraded" | "unknown";

export type RuntimeStatus = {
    state: RuntimeState;
    label: string;
    detail: string;
    checkedAt: number;
    cached: boolean;
    wrapper: {
        url: string;
        reachable: boolean;
        code: number | null;
        msg: string;
        regions: string[];
        latencyMs: number | null;
        tokenAgeSec: number | null;
        twofaPending: boolean;
    };
    queue: { running: number; pending: number };
    jobs: number;
    authWarning: string | null;
    tokenStale: boolean;
};

const CACHE_MS = 5_000;
const AUTH_ERROR = /(401|403|unauthorized|forbidden|token|auth|login|license)/i;

let cache: { at: number; value: RuntimeStatus } | null = null;
let inflight: Promise<RuntimeStatus> | null = null;

function ageOf(file: string): number | null {
    try {
        return Math.max(0, Math.round((Date.now() - fs.statSync(file).mtimeMs) / 1000));
    } catch {
        return null;
    }
}

function recentAuthWarning(): string | null {
    const cutoff = Date.now() - 24 * 3600_000;
    /* 新任务在数组末尾；从后往前找，避免把很早以前的失败一直挂在界面上。 */
    for (const job of [...store.jobs()].reverse()) {
        if (job.createdAt < cutoff) break;
        if (job.status !== "failed" && job.status !== "partial") continue;
        const error = (job.error || "").trim();
        if (error && AUTH_ERROR.test(error)) return `任务 #${job.id}：${error.slice(0, 180)}`;
    }
    return null;
}

async function probe(): Promise<RuntimeStatus> {
    const checkedAt = Date.now();
    const wrapperUrl = config.liteServer.replace(/\/+$/, "") + "/status";
    const twofaPath = path.join(config.wrapperDataDir, "2fa.txt");
    const tokenPath = path.join(config.wrapperDataDir, "token_cache.json");
    const twofaPending = fs.existsSync(twofaPath);
    const tokenAgeSec = ageOf(tokenPath);
    const tokenStale = tokenAgeSec !== null && tokenAgeSec > 6 * 3600;
    const authWarning = recentAuthWarning();

    let reachable = false;
    let code: number | null = null;
    let msg = "";
    let regions: string[] = [];
    let latencyMs: number | null = null;
    let failure = "";

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2500);
    const started = Date.now();
    try {
        const res = await fetch(wrapperUrl, {
            signal: controller.signal,
            headers: { accept: "application/json" }
        });
        latencyMs = Date.now() - started;
        reachable = true;
        if (!res.ok) {
            failure = `HTTP ${res.status}`;
        } else {
            const body = (await res.json().catch(() => null)) as unknown;
            const obj = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
            code = typeof obj["code"] === "number" ? obj["code"] : null;
            msg = typeof obj["msg"] === "string" ? obj["msg"] : "";
            const data = obj["data"] && typeof obj["data"] === "object" ? (obj["data"] as Record<string, unknown>) : {};
            regions = Array.isArray(data["regions"])
                ? data["regions"].filter((x): x is string => typeof x === "string").slice(0, 8)
                : [];
            if (code !== 0) failure = msg || `wrapper code ${code}`;
            else if (msg && msg.toUpperCase() !== "SUCCESS") failure = msg;
        }
    } catch (err) {
        failure = err instanceof Error ? err.message : String(err);
    } finally {
        clearTimeout(timer);
    }

    let state: RuntimeState;
    if (twofaPending) state = "twofa";
    else if (!reachable) state = "unreachable";
    else if (failure) state = /2fa|verify|verification|login/i.test(failure) ? "twofa" : "error";
    else if (authWarning || tokenStale) state = "degraded";
    else state = "ok";

    const regionText = regions.length ? ` · 区域 ${regions.join(" / ")}` : "";
    const latencyText = latencyMs === null ? "" : ` · ${latencyMs} ms`;
    const labels: Record<RuntimeState, [string, string]> = {
        ok: ["服务正常", `wrapper-lite ${msg || "SUCCESS"}${regionText}${latencyText}`],
        twofa: ["需要 Apple 验证码", "wrapper-lite 正在等待 2FA，请在下方表单提交验证码。"],
        unreachable: ["解密后端不可达", `无法连接 ${config.liteServer}${failure ? `：${failure}` : ""}`],
        error: ["解密后端异常", failure || "wrapper-lite 返回了异常状态。"],
        degraded: [
            authWarning ? "服务可用，但最近有鉴权失败" : "服务可用，token 缓存较旧",
            authWarning || (tokenAgeSec !== null ? `token 缓存已 ${Math.floor(tokenAgeSec / 3600)} 小时未更新；如果下载或播放失败，请提交新的 2FA 验证码。` : "请检查 wrapper-lite 会话。")
        ],
        unknown: ["正在检查服务状态", "尚未取得 wrapper-lite 的状态。"]
    };
    const [label, detail] = labels[state];

    return {
        state,
        label,
        detail,
        checkedAt,
        cached: false,
        wrapper: {
            url: config.liteServer,
            reachable,
            code,
            msg,
            regions,
            latencyMs,
            tokenAgeSec,
            twofaPending
        },
        queue: { running: 0, pending: 0 },
        jobs: store.jobs().length,
        authWarning,
        tokenStale
    };
}

/** 取得运行状态；refresh=true 时绕过 5 秒缓存。 */
export async function getRuntimeStatus(refresh = false): Promise<RuntimeStatus> {
    if (!refresh && cache && Date.now() - cache.at < CACHE_MS) {
        return { ...cache.value, cached: true };
    }
    if (inflight) return inflight;
    const p = probe().then((value) => {
        /* queueDepth 由调用方补，避免 runtime 反向依赖队列模块。 */
        cache = { at: Date.now(), value };
        return value;
    });
    inflight = p;
    p.finally(() => {
        if (inflight === p) inflight = null;
    }).catch(() => undefined);
    return p;
}
