import { EventEmitter } from "node:events";
import fs from "node:fs";
import { config } from "./config.js";
import { cleanupDirectJob, prepareDirectDir } from "./direct.js";
import { applyFileModes } from "./filemode.js";
import { discoverLandedTracks } from "./landed.js";
import { KEYS } from "./engineconf.js";
import { createProgressTracker, withPct, type Progress } from "./progress.js";
import { rip } from "./ripper.js";
import { store, type Job, type JobStatus, type Track } from "./store.js";

export type JobEvent =
    | { type: "log"; line: string; at: number }
    /**
     * 实时进度。引擎**没有**进度接口，只能从它逐行打印的文本里解析
     * （见 progress.ts），所以这个事件是 log 流的副产品。
     * 单独广播而不是让前端自己解析：进度规则要只有一份实现，且
     * 存量任务的进度要能靠 job.log 回填（见 progressFromLog）。
     */
    | { type: "progress"; progress: Progress; at: number }
    | { type: "status"; status: JobStatus; error?: string; tracks?: number; at: number };

const bus = new EventEmitter();
bus.setMaxListeners(0);

export function subscribe(jobId: number, listener: (ev: JobEvent) => void): () => void {
    const channel = `job:${jobId}`;
    bus.on(channel, listener);
    return () => bus.off(channel, listener);
}

function emit(jobId: number, ev: JobEvent): void {
    bus.emit(`job:${jobId}`, ev);
}

/**
 * 引擎的 `--json` 清单只有路径，不带文件大小；落盘后补一次 stat。
 * 这样任务检视器能显示体积，音乐库也能按专辑汇总大小，而不是一直显示「—」。
 */
function withFileSizes(tracks: Track[]): Track[] {
    return tracks.map((track) => {
        if (!track.path) return track;
        try {
            const stat = fs.statSync(track.path);
            return stat.isFile() ? { ...track, size: stat.size } : track;
        } catch {
            return track;
        }
    });
}

const pending: number[] = [];
let running = 0;

/**
 * 正在跑的引擎进程，按任务 id 索引 —— 取消要能真的把它杀掉（见 cancelJob / ripper.rip）。
 */
const controllers = new Map<number, AbortController>();

export function enqueue(job: Job): void {
    pending.push(job.id);
    pump();
}

/**
 * 取消一个任务。两种情形都算「取消成功」：
 *   * 还在排队 —— 从队列里摘掉，引擎根本不会启动；
 *   * 正在运行 —— abort 掉 kill 信号，ripper 会 SIGKILL 引擎，execute() 收尾时按 cancelled 落库。
 *
 * 返回 false 表示这个任务已经结束了（终态），没什么可取消的。
 */
export function cancelJob(id: number): boolean {
    const job = store.job(id);
    if (!job) return false;
    if (job.status !== "queued" && job.status !== "running") return false;

    const i = pending.indexOf(id);
    if (i >= 0) pending.splice(i, 1);

    // 先落库再 abort：这样页面立刻能看到「已取消」，而不用等引擎进程真的死掉
    const wasRunning = job.status === "running";
    store.updateJob(id, {
        status: "cancelled",
        finishedAt: Date.now(),
        error: wasRunning ? "已取消（引擎已终止，已下载的文件保留）" : "已取消（还没开始跑）",
        ...(job.direct ? { directCleaned: true } : {})
    });
    store.flush();
    emit(id, { type: "status", status: "cancelled", error: "已取消", at: Date.now() });

    /*
     * 运行中的 direct 任务不在这里删目录：引擎还在写文件，先 abort，
     * 由 execute() 在子进程真正退出后统一清理。排队中的没有进程，可以直接删。
     */
    controllers.get(id)?.abort();
    if (job.direct && !wasRunning) cleanupDirectJob(id);
    return true;
}

/** 队列里还有没有这个 id（排队中或运行中）。 */
export function isActive(id: number): boolean {
    const job = store.job(id);
    return Boolean(job && (job.status === "running" || job.status === "queued")) || pending.includes(id);
}

function pump(): void {
    while (running < config.concurrency && pending.length > 0) {
        const id = pending.shift();
        if (id === undefined) return;
        running += 1;
        void execute(id).finally(() => {
            running -= 1;
            pump();
        });
    }
}

async function execute(jobId: number): Promise<void> {
    const job = store.job(jobId);
    if (!job) return;

    const controller = new AbortController();
    controllers.set(jobId, controller);

    const startedAt = Date.now();
    store.updateJob(jobId, { status: "running", startedAt, error: undefined, tracks: [], log: [] });
    emit(jobId, { type: "status", status: "running", at: Date.now() });

    /*
     * 进度解析器挂在 say 上：引擎的每一行输出都过一次解析器，
     * 于是进度条能随下载实时前进，而不需要引擎提供任何进度接口。
     *
     * 广播做了节流：引擎刷新进度条时每秒能推十几行（而且常是同一首的 8%、17%、26%），
     * 逐行广播会把 SSE 通道刷爆。所以只在**读数真的变了**时才发，
     * 且两次之间至少隔 200ms —— 视觉上无差别，事件量降一个数量级。
     */
    const tracker = createProgressTracker();
    let lastPct = -1;
    let lastSentAt = 0;
    const say = (line: string): void => {
        store.appendLog(jobId, line);
        emit(jobId, { type: "log", line, at: Date.now() });

        const p = withPct(tracker.feed(line));
        const now = Date.now();
        if (p.pct !== lastPct && now - lastSentAt >= 200) {
            lastPct = p.pct;
            lastSentAt = now;
            emit(jobId, { type: "progress", progress: p, at: now });
        }
    };

    /*
     * 仅下载到本机：把引擎的落盘目录整体改到 data/direct/<id>。
     * 仍然是服务端写文件，但浏览器取走后立即删除，且不会进入音乐库。
     */
    let directDir: string | undefined;
    if (job.direct) {
        try {
            directDir = prepareDirectDir(jobId);
            say("[amdl-web] 仅下载到本机：临时文件将在浏览器取走后删除");
        } catch (err) {
            const error = `无法创建临时下载目录：${err instanceof Error ? err.message : String(err)}`;
            store.updateJob(jobId, { status: "failed", finishedAt: Date.now(), error, directCleaned: true });
            store.flush();
            emit(jobId, { type: "status", status: "failed", error, at: Date.now() });
            controllers.delete(jobId);
            return;
        }
    }
    const result = await rip(job, say, controller.signal, directDir ? {
        dir: directDir,
        extraOverrides: KEYS.saveFolders.map((key) => [key, directDir] as [string, string])
    } : undefined);
    controllers.delete(jobId);

    if (result.summary) {
        const s = result.summary;
        say(`[amdl-web] 引擎汇总：完成 ${s.completed}/${s.total} · 警告 ${s.warnings} · 错误 ${s.errors}`);
    }

    /**
     * 有曲目失败时引擎不打印 `--json` 汇总，落盘清单得自己找回来（见 landed.ts）。
     * 这一步同时决定了任务状态：确实写出了文件 = 「部分完成」，而不是「失败」。
     */
    const tracks = withFileSizes(
        result.tracks.length > 0
            ? result.tracks
            : discoverLandedTracks(startedAt, directDir ? [directDir] : undefined)
    );
    if (!result.ok && result.tracks.length === 0 && tracks.length > 0) {
        say(`[amdl-web] 引擎未给出落盘清单，按 mtime 找回 ${tracks.length} 个文件`);
    }

    // 引擎产出的是 0600；按 FILE_MODE 统一权限，否则媒体服务器（别的 uid）读不到。
    // 成功与部分成功都要修：只补下载失败曲目的场景，权限尤其容易被漏掉。
    // 临时下载不经过媒体服务器，改权限没有意义，也少碰一次文件系统。
    const fixed = directDir ? 0 : applyFileModes(tracks);
    if (fixed > 0 && config.fileMode !== null) {
        say(`[amdl-web] 已把 ${fixed} 个文件权限设为 ${config.fileMode.toString(8)}`);
    }

    /**
     * 取消过就别再按引擎的退出码判状态了：SIGKILL 出来的是非 0 码，
     * 直接走下面的分支会把用户主动取消写成「失败」，任务页与重试按钮都会说谎。
     * 已经落盘的曲目照样记上（取消不等于回滚）。
     */
    if (controller.signal.aborted) {
        if (directDir) cleanupDirectJob(jobId);
        store.updateJob(jobId, {
            status: "cancelled",
            finishedAt: Date.now(),
            error: directDir ? "已取消（临时文件已清理）" : `已取消 · ${tracks.length} 首已落盘（文件保留）`,
            tracks,
            ...(directDir ? { directCleaned: true } : {})
        });
        store.flush();
        emit(jobId, { type: "status", status: "cancelled", error: "已取消", tracks: tracks.length, at: Date.now() });
        return;
    }

    // 有文件落盘就算「部分完成」，哪怕引擎是崩溃退出、连汇总行都没有
    const status: JobStatus = result.ok ? "done" : tracks.length > 0 ? "partial" : "failed";
    const error = result.ok
        ? undefined
        : tracks.length > 0
            ? `部分完成：${tracks.length} 首已落盘${result.summary ? `（${result.summary.completed}/${result.summary.total}）` : ""}`
            : (result.error ?? "unknown error");

    const noDirectFiles = Boolean(directDir) && tracks.length === 0;
    if (noDirectFiles) cleanupDirectJob(jobId);
    store.updateJob(jobId, {
        status,
        finishedAt: Date.now(),
        error,
        tracks,
        ...(directDir ? { directCleaned: noDirectFiles } : {}),
        // 汇总落库（而不是只打一行日志）：任务页要能直接显示「完成 6/7 · 1 个错误」，
        // 不该要求用户去翻控制台。只在引擎真打印了这行时才写 ——
        // 崩溃退出没有汇总，写一个全 0 的假汇总比没有更误导。
        ...(result.summary ? { summary: result.summary } : {})
    });
    store.flush();
    emit(jobId, { type: "status", status, error, tracks: tracks.length, at: Date.now() });
}

/** Jobs left "running"/"queued" by a restart are marked failed at boot. */
export function reconcileOnBoot(): void {
    for (const job of store.jobs()) {
        if (job.status === "running" || job.status === "queued") {
            store.updateJob(job.id, {
                status: "failed",
                finishedAt: Date.now(),
                error: "interrupted by restart",
                ...(job.direct ? { directCleaned: true } : {})
            });
            if (job.direct) cleanupDirectJob(job.id);
        }
    }
    store.flush();
}

export function queueDepth(): { pending: number; running: number } {
    return { pending: pending.length, running };
}
