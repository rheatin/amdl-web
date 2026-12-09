/**
 * 临时下载（仅本机）端到端测试。
 *
 * 重点不是引擎本身，而是「任务结束后文件在哪、下载后是否删掉、会不会混进音乐库」：
 * 这些边界如果错了，NAS 上就会留下本不该留下的副本。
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

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "amdl-direct-"));
process.env.DATA_DIR = tmp;
process.env.PORT = "0";
process.env.ADMIN_USER = "";
process.env.ADMIN_PASSWORD = "";
process.env.LITE_SERVER = "http://wrapper.invalid:12340";
process.env.MUSIC_DIR = path.join(tmp, "music");
process.env.AMDL_NO_LISTEN = "1";

const { app } = await import(new URL("index.js", DIST).href);
const { store } = await import(new URL("store.js", DIST).href);
const { issueSession, hashPassword } = await import(new URL("auth.js", DIST).href);
const { directJobDir, prepareDirectDir, cleanupExpiredDirectJobs, DIRECT_TTL_MS } = await import(new URL("direct.js", DIST).href);

let cookieHeader = "";
const { hash, salt } = hashPassword("direct-download-test");
const user = store.addUser("direct-tester", hash, salt);
issueSession({ cookie: (_name, value) => (cookieHeader = `amdl_session=${value}`) }, user);

const server = app.listen(0);
const port = await new Promise((resolve, reject) => {
    server.once("listening", () => resolve(server.address().port));
    server.once("error", reject);
});
const base = `http://127.0.0.1:${port}`;
const get = (p, withCookie = true) => fetch(base + p, { headers: withCookie ? { cookie: cookieHeader } : {} });

let failed = 0;
const check = async (name, fn) => {
    try { await fn(); console.log(`PASS  ${name}`); }
    catch (err) { failed += 1; console.log(`FAIL  ${name}\n      ${err.message}`); }
};

try {
    const direct = store.addJob(user.id, "https://music.apple.com/cn/album/1", "alac", {}, undefined, { title: "Direct Album", albumName: "Direct Album", artistName: "Tester" }, true);
    const dir = prepareDirectDir(direct.id);
    fs.mkdirSync(path.join(dir, "Tester", "Direct Album"), { recursive: true });
    const one = path.join(dir, "Tester", "Direct Album", "01. One.m4a");
    const two = path.join(dir, "Tester", "Direct Album", "02. Two.m4a");
    fs.writeFileSync(one, "DIRECT-ONE");
    fs.writeFileSync(two, "DIRECT-TWO");
    store.updateJob(direct.id, {
        status: "done",
        finishedAt: Date.now(),
        tracks: [
            { path: one, artist: "Tester", album: "Direct Album", song: "One", size: 10 },
            { path: two, artist: "Tester", album: "Direct Album", song: "Two", size: 10 }
        ]
    });

    await check("临时任务不进入音乐库", async () => {
        const html = await (await get("/library")).text();
        const m = html.match(/window\.__BOOT__ = ([\s\S]*?);<\/script>/);
        assert.ok(m, "应有 boot 数据");
        const boot = JSON.parse(m[1]);
        assert.equal(boot.tracks.length, 0, "direct 任务的曲目不应出现在音乐库");
    });

    await check("临时下载未登录 401", async () => {
        const res = await get(`/api/jobs/${direct.id}/direct`, false);
        assert.equal(res.status, 401);
    });

    await check("临时下载返回 zip，并在响应后删除目录", async () => {
        const res = await get(`/api/jobs/${direct.id}/direct`);
        assert.equal(res.status, 200);
        assert.equal(res.headers.get("content-type"), "application/zip");
        assert.match(res.headers.get("content-disposition") ?? "", /attachment;/);
        const body = Buffer.from(await res.arrayBuffer());
        assert.ok(body.subarray(0, 2).toString("binary") === "PK");
        assert.ok(body.includes(Buffer.from("01. One.m4a")));
        assert.ok(body.includes(Buffer.from("02. Two.m4a")));
        assert.equal(fs.existsSync(dir), false, "下载完成后临时目录应被删除");
        assert.equal(store.job(direct.id)?.directCleaned, true);
    });

    await check("已清理的临时任务再下载返回 410", async () => {
        const res = await get(`/api/jobs/${direct.id}/direct`);
        assert.equal(res.status, 410);
    });

    await check("普通任务不能走临时下载接口", async () => {
        const normal = store.addJob(user.id, "https://music.apple.com/cn/album/2", "alac");
        const res = await get(`/api/jobs/${normal.id}/direct`);
        assert.equal(res.status, 404);
    });

    await check("TTL 到期会清理未下载的临时文件", async () => {
        const old = store.addJob(user.id, "https://music.apple.com/cn/album/3", "alac", {}, undefined, undefined, true);
        const oldDir = prepareDirectDir(old.id);
        fs.writeFileSync(path.join(oldDir, "old.m4a"), "OLD");
        store.updateJob(old.id, { status: "done", finishedAt: Date.now() - DIRECT_TTL_MS - 1, tracks: [{ path: path.join(oldDir, "old.m4a"), artist: "", album: "", song: "Old" }] });
        assert.equal(cleanupExpiredDirectJobs(), 1);
        assert.equal(fs.existsSync(oldDir), false);
        assert.equal(store.job(old.id)?.directCleaned, true);
    });
} finally {
    server.close();
    fs.rmSync(tmp, { recursive: true, force: true });
}

if (failed > 0) {
    console.log(`\n${failed} 项失败`);
    process.exit(1);
}
console.log("\n全部通过");
