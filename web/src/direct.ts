/**
 * 「仅下载到本机」的临时文件生命周期。
 *
 * 引擎只能在服务端解密并写文件，所以这个模式仍然会短暂落盘；区别是：
 *   · 写在 data/direct/<jobId>，不写进音乐库；
 *   · 浏览器下载响应结束后立刻删除；
 *   · 用户一直不下载时，按 TTL 清理，避免变成永久垃圾。
 *
 * 这里不负责启动引擎（queue.ts 负责），只负责目录与清理。
 */
import fs from "node:fs";
import path from "node:path";
import { config } from "./config.js";
import { store } from "./store.js";

/** 未下载的临时文件保留时长。 */
export const DIRECT_TTL_MS = 2 * 3600_000;

/** 正在被浏览器读取的任务；TTL 清理不能删它们。 */
const activeDownloads = new Set<number>();

export function beginDirectDownload(jobId: number): void {
    activeDownloads.add(jobId);
}

export function endDirectDownload(jobId: number): void {
    activeDownloads.delete(jobId);
}

export function directJobDir(jobId: number): string {
    return path.join(config.dataDir, "direct", String(jobId));
}

/** 下载前准备一个空目录；同一个任务重跑时先把旧文件清掉。 */
export function prepareDirectDir(jobId: number): string {
    const dir = directJobDir(jobId);
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
    return dir;
}

/** 这个路径是否确实在该任务的临时目录里（下载接口的最后一道边界）。 */
export function isDirectJobPath(jobId: number, file: string): boolean {
    const root = path.resolve(directJobDir(jobId)) + path.sep;
    return path.resolve(file).startsWith(root);
}

/**
 * 删除一个任务的临时文件，并把任务标记为已清理。
 *
 * 先删目录再落库：即使 rm 因为权限失败，任务页也至少会显示「已清理」，
 * 而不是让用户反复点一个已经不存在的下载链接。删除本身是幂等的。
 */
export function cleanupDirectJob(jobId: number): void {
    try {
        fs.rmSync(directJobDir(jobId), { recursive: true, force: true });
    } catch {
        /* 见上：清理失败不阻塞任务状态 */
    }
    const job = store.job(jobId);
    if (!job) return;
    store.updateJob(jobId, { directCleaned: true });
    store.flush();
}

/** 删除一组任务的临时目录（清空已结束任务时用）。 */
export function cleanupDirectJobs(jobIds: number[]): void {
    for (const id of jobIds) cleanupDirectJob(id);
}

/**
 * 清掉过了保留期、且还没有被下载走的临时文件。
 *
 * 只处理已经结束的任务：运行中的目录正被引擎写，不能动。
 */
/** 清掉没有对应任务记录的残留目录（进程崩溃/旧版本留下的）。 */
export function cleanupOrphanDirectDirs(): number {
    const root = path.join(config.dataDir, "direct");
    let removed = 0;
    let entries: fs.Dirent[];
    try {
        entries = fs.readdirSync(root, { withFileTypes: true });
    } catch {
        return 0;
    }
    const known = new Set(
        store.jobs()
            .filter((j) => j.direct && !j.directCleaned)
            .map((j) => String(j.id))
    );
    for (const entry of entries) {
        if (!entry.isDirectory() || known.has(entry.name)) continue;
        fs.rmSync(path.join(root, entry.name), { recursive: true, force: true });
        removed += 1;
    }
    return removed;
}

export function cleanupExpiredDirectJobs(now = Date.now()): number {
    let removed = 0;
    for (const job of store.jobs()) {
        if (!job.direct || job.directCleaned) continue;
        if (activeDownloads.has(job.id)) continue;
        if (!job.finishedAt || now - job.finishedAt < DIRECT_TTL_MS) continue;
        cleanupDirectJob(job.id);
        removed += 1;
    }
    return removed;
}
