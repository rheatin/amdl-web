/**
 * amdl-web — 任务管理（取消 / 删除 / 清空已结束）端到端测试
 *
 * 为什么要有这个测试：这几条路径全是**破坏性**的（删记录、杀进程），
 * 而它们最容易错的地方恰恰是「谁还能被删」——活任务必须挡住，不然
 * execute() 收尾时会把记录又写回来一半。这里就把边界逐条钉死。
 *
 * 运行：npm run build && node test/job-manage.test.mjs
 *
 * 刻意**不入队**：本文件只碰队列的簿记（pending / status），
 * 一 spawn 引擎就得依赖真实二进制，测试就没法在任意机器上跑了。
 * 因此「运行中」的任务直接由 store 造出来 —— 取消路径关心的正是
 * 「状态是 running 时该发生什么」，而不是引擎真的在不在。
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const DIST = new URL("../dist/", import.meta.url);
if (!fs.existsSync(new URL("index.js", DIST))) {
    console.error("找不到 dist/index.js —— 先跑 npm run build");
    process.exit(2);
}

/* --------------------------------------------------------------- 环境与依赖就位 */

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "amdl-web-jobs-"));
process.env.DATA_DIR = tmp;
process.env.PORT = "0";
process.env.ADMIN_USER = "";
process.env.ADMIN_PASSWORD = "";
process.env.LITE_SERVER = "http://wrapper.invalid:12340";
process.env.MUSIC_DIR = path.join(tmp, "music");
/* 由测试自己 listen：见 src/index.ts 末尾的说明 */
process.env.AMDL_NO_LISTEN = "1";
fs.mkdirSync(process.env.MUSIC_DIR, { recursive: true });

const { app } = await import(new URL("index.js", DIST).href);
const { store } = await import(new URL("store.js", DIST).href);
const { queueDepth } = await import(new URL("queue.js", DIST).href);
const { issueSession, hashPassword } = await import(new URL("auth.js", DIST).href);

let cookieHeader = "";
const { hash, salt } = hashPassword("job-manage-test");
const user = store.addUser("job-tester", hash, salt);
issueSession({ cookie: (_name, value) => (cookieHeader = `amdl_session=${value}`) }, user);

const server = app.listen(0);
const port = await new Promise((resolve, reject) => {
    server.once("listening", () => resolve(server.address().port));
    server.once("error", reject);
});
const base = `http://127.0.0.1:${port}`;

/** 页面不再服务端渲染任务行，但把同一份数据以 boot JSON 注入；断言这份数据。 */
const bootOf = (html) => {
    const m = html.match(/window\.__BOOT__ = ([\s\S]*?);<\/script>/);
    assert.ok(m, "页面应有 boot 数据");
    return JSON.parse(m[1]);
};

const call = (method, p, body) =>
    fetch(base + p, {
        method,
        headers: {
            cookie: cookieHeader,
            ...(body === undefined ? {} : { "content-type": "application/json" })
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) })
    });

let failed = 0;
const check = async (name, fn) => {
    try {
        await fn();
        console.log(`PASS  ${name}`);
    } catch (err) {
        failed += 1;
        console.log(`FAIL  ${name}\n      ${err.message}`);
    }
};

try {
    /* ------------------------------------------------- 造四个不同状态的任务 */
    const queued = store.addJob(user.id, "https://music.apple.com/cn/album/1", "alac");
    const running = store.addJob(user.id, "https://music.apple.com/cn/album/2", "alac");
    store.updateJob(running.id, { status: "running", startedAt: Date.now() });
    const done = store.addJob(user.id, "https://music.apple.com/cn/album/3", "alac");
    store.updateJob(done.id, { status: "done", finishedAt: Date.now() });
    const failedJob = store.addJob(user.id, "https://music.apple.com/cn/album/4", "alac");
    store.updateJob(failedJob.id, { status: "failed", finishedAt: Date.now(), error: "boom" });

    assert.equal(queueDepth().pending, 0, "测试期间不应该有任务真的排队");
    assert.equal(queueDepth().running, 0, "测试期间不应该有任务真的在跑");

    /* ------------------------------------------------------------ 1. 取消 */
    await check("取消排队中的任务 → 200 且状态变 cancelled", async () => {
        const res = await call("POST", `/api/jobs/${queued.id}/cancel`);
        const body = await res.json();
        assert.equal(res.status, 200);
        assert.equal(body.job.status, "cancelled");
        assert.match(body.job.error, /还没开始跑/);
    });

    await check("取消运行中的任务 → 200 且状态变 cancelled", async () => {
        const res = await call("POST", `/api/jobs/${running.id}/cancel`);
        const body = await res.json();
        assert.equal(res.status, 200);
        assert.equal(body.job.status, "cancelled");
        assert.match(body.job.error, /引擎已终止/);
    });

    await check("取消已结束的任务 → 409（没什么可取消的）", async () => {
        const res = await call("POST", `/api/jobs/${done.id}/cancel`);
        assert.equal(res.status, 409);
    });

    await check("取消不存在的任务 → 404", async () => {
        const res = await call("POST", "/api/jobs/9999/cancel");
        assert.equal(res.status, 404);
    });

    /* ------------------------------------------- 2. 页面上的按钮按状态分岔 */
    /*
     * 任务界面在工作台（GET /jobs）。
     *
     * 首页（GET /）改成了发现页（榜单 + 折叠搜索），队列不再与榜单同屏 ——
     * 所以这些"按钮在哪"的断言必须指向 /jobs，指向 / 只会拿到一张榜单。
     */
    await check("队列：状态与进度都随 boot 下发", async () => {
        const boot = bootOf(await (await call("GET", "/jobs")).text());
        assert.equal(boot.path, "jobs");
        const byId = new Map(boot.jobs.map((j) => [j.id, j]));
        assert.equal(byId.get(queued.id)?.status, "cancelled", "已取消的任务状态要一致");
        assert.equal(byId.get(running.id)?.status, "cancelled");
        assert.ok(byId.get(done.id), "已结束的任务应仍在列表里");
        assert.ok(typeof byId.get(done.id)?.progress?.pct === "number", "每条任务要带 progress");
    });

    await check("队列：新排队的任务在 boot 里且没有 tracks", async () => {
        const fresh = store.addJob(user.id, "https://music.apple.com/cn/album/5", "alac");
        const boot = bootOf(await (await call("GET", "/jobs")).text());
        const row = boot.jobs.find((j) => j.id === fresh.id);
        assert.ok(row, "新任务应出现在 boot 的 jobs 里");
        assert.equal(row.status, "queued");
        assert.equal(row.tracksCount, 0);
    });

    await check("检视器：?job= 落到指定任务", async () => {
        const boot = bootOf(await (await call("GET", `/jobs?job=${failedJob.id}`)).text());
        assert.equal(boot.selectedId, failedJob.id);
    });

    await check("队列：每行都带状态与落盘数", async () => {
        const boot = bootOf(await (await call("GET", "/jobs")).text());
        const row = boot.jobs.find((j) => j.id === done.id);
        assert.ok(row, "已结束的任务应在列表里");
        assert.equal(row.status, done.status);
        assert.ok(typeof row.tracksCount === "number");
        assert.ok(row.progress, "任务行要有进度数据");
    });

    /* -------------------------------------------------------------- 3. 删除 */
    const cfgDir = path.join(tmp, "jobcfg", String(done.id));
    fs.mkdirSync(cfgDir, { recursive: true });
    fs.writeFileSync(path.join(cfgDir, "config.yaml"), "lite-server: http://x\n");

    await check("删除已结束的任务 → 200 且记录真的没了", async () => {
        const res = await call("DELETE", `/api/jobs/${done.id}`);
        assert.equal(res.status, 200);
        assert.equal(store.job(done.id), undefined, "记录应该从 store 里消失，而不是被标成 failed");
    });

    await check("删任务会顺手清掉它的私有 config 目录", () => {
        assert.equal(fs.existsSync(cfgDir), false);
    });

    await check("删掉已取消的任务 → 200", async () => {
        const res = await call("DELETE", `/api/jobs/${queued.id}`);
        assert.equal(res.status, 200);
    });

    await check("删活任务被挡住（不该出现「删了又回来」）", async () => {
        const fresh = store.addJob(user.id, "https://music.apple.com/cn/album/6", "alac");
        const res = await call("DELETE", `/api/jobs/${fresh.id}`);
        assert.equal(res.status, 409);
        assert.notEqual(store.job(fresh.id), undefined, "被拒绝的删除不能动记录");
    });

    await check("删除不存在的任务 → 404", async () => {
        const res = await call("DELETE", "/api/jobs/9999");
        assert.equal(res.status, 404);
    });

    // 专供跳转断言用的活任务：前面的删除用例会把终态任务真删掉，
    // 拿一个已不存在的 id 去断言"跳到那一条"当然失败（而跳到 "/" 反而是正确行为）。
    const redirectJob = store.addJob(user.id, "https://music.apple.com/cn/album/77", "alac");

    /*
     * 首页与任务页的分工。
     *
     * 曾经 / 是工作台、/jobs 302 跳到它。现在反过来：/ 是发现页（榜单），
     * /jobs 是工作台本体。这两条断言锁住这个分工 —— 它决定了
     * "队列的按钮在哪一页"，写错就是整页空白。
     */
    await check("首页是发现页（boot.path=discover），不再是队列", async () => {
        const res = await fetch(base + "/", { headers: { cookie: cookieHeader }, redirect: "manual" });
        assert.equal(res.status, 200);
        const boot = bootOf(await res.text());
        assert.equal(boot.path, "discover");
        assert.equal(boot.jobs, undefined);
    });

    await check("/jobs 是任务页且 ?job= 落到那一条", async () => {
        const res = await fetch(base + `/jobs?job=${redirectJob.id}`, { headers: { cookie: cookieHeader }, redirect: "manual" });
        assert.equal(res.status, 200, "/jobs 应直接渲染，而不是重定向");
        const boot = bootOf(await res.text());
        assert.equal(boot.path, "jobs");
        assert.equal(boot.selectedId, redirectJob.id);
        assert.ok(boot.jobs.some((j) => j.id === redirectJob.id));
    });

    /* -------------------------------------------------- 4. 清空已结束 */
    await check("清空已结束：终态全清、活任务留下", async () => {
        const before = store.jobs().length;
        const res = await call("POST", "/api/jobs/clear-finished", {});
        const body = await res.json();
        const left = store.jobs();
        assert.equal(res.status, 200);
        assert.equal(body.removed, before - left.length);
        assert.ok(body.removed >= 2, `至少该清掉 cancelled/failed 那几条，实际 ${body.removed}`);
        for (const j of left) {
            assert.ok(j.status === "queued" || j.status === "running", `活任务不该被清掉：#${j.id} ${j.status}`);
        }
    });

    await check("清空后 boot 里只剩活任务", async () => {
        const boot = bootOf(await (await call("GET", "/jobs")).text());
        assert.ok(boot.jobs.every((j) => j.status === "queued" || j.status === "running"));
    });
} finally {
    server.close();
    fs.rmSync(tmp, { recursive: true, force: true });
    console.log(failed === 0 ? "\n全部通过" : `\n${failed} 项失败`);
    process.exit(failed === 0 ? 0 : 1);
}
