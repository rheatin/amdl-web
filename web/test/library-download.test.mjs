/**
 * 音乐库「下载到本机」端到端测试。
 *
 * 这条路由的安全边界和 /api/play 一样重要：客户端只传 path，服务端必须只在
 * store 登记过的曲目里精确匹配；专辑则只按 store 里的 artist/album 精确匹配。
 * 同时验证单曲流、专辑 zip 和浏览器下载头。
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

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "amdl-download-"));
const music = path.join(tmp, "music");
fs.mkdirSync(path.join(music, "Tester", "Album"), { recursive: true });
process.env.DATA_DIR = tmp;
process.env.PORT = "0";
process.env.ADMIN_USER = "";
process.env.ADMIN_PASSWORD = "";
process.env.LITE_SERVER = "http://wrapper.invalid:12340";
process.env.MUSIC_DIR = music;
process.env.AMDL_NO_LISTEN = "1";

const one = path.join(music, "Tester", "Album", "01. One.m4a");
const two = path.join(music, "Tester", "Album", "02. Two.m4a");
const outside = path.join(tmp, "outside.m4a");
fs.writeFileSync(one, "AUDIO-ONE");
fs.writeFileSync(two, "AUDIO-TWO");
fs.writeFileSync(outside, "NOT-IN-LIBRARY");

const { app } = await import(new URL("index.js", DIST).href);
const { store } = await import(new URL("store.js", DIST).href);
const { issueSession, hashPassword } = await import(new URL("auth.js", DIST).href);

let cookieHeader = "";
const { hash, salt } = hashPassword("library-download-test");
const user = store.addUser("download-tester", hash, salt);
issueSession({ cookie: (_name, value) => (cookieHeader = `amdl_session=${value}`) }, user);

const job = store.addJob(user.id, "https://music.apple.com/cn/album/1", "alac");
store.updateJob(job.id, {
    status: "done",
    finishedAt: Date.now(),
    tracks: [
        { path: one, artist: "Tester", album: "Album", song: "One", size: 9, durationMs: 1000 },
        { path: two, artist: "Tester", album: "Album", song: "Two", size: 9, durationMs: 1000 }
    ]
});

const server = app.listen(0);
const port = await new Promise((resolve, reject) => {
    server.once("listening", () => resolve(server.address().port));
    server.once("error", reject);
});
const base = `http://127.0.0.1:${port}`;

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
const get = (p, withCookie = true) => fetch(base + p, { headers: withCookie ? { cookie: cookieHeader } : {} });

try {
    await check("单曲下载：200、原始字节、浏览器附件头", async () => {
        const res = await get(`/api/library/track?path=${encodeURIComponent(one)}`);
        assert.equal(res.status, 200);
        assert.equal(res.headers.get("content-type"), "audio/mp4");
        assert.match(res.headers.get("content-disposition") ?? "", /^attachment;/);
        assert.match(res.headers.get("content-disposition") ?? "", /filename\*=UTF-8''/);
        const body = Buffer.from(await res.arrayBuffer());
        assert.equal(body.toString("utf8"), "AUDIO-ONE");
    });

    await check("单曲下载：不在音乐库里的路径一律 404", async () => {
        const res = await get(`/api/library/track?path=${encodeURIComponent(outside)}`);
        assert.equal(res.status, 404);
    });

    await check("单曲下载：未登录 401", async () => {
        const res = await get(`/api/library/track?path=${encodeURIComponent(one)}`, false);
        assert.equal(res.status, 401);
    });

    await check("专辑 zip：200、application/zip、包含两首", async () => {
        const q = new URLSearchParams({ artist: "Tester", album: "Album" });
        const res = await get(`/api/library/album?${q}`);
        assert.equal(res.status, 200);
        assert.equal(res.headers.get("content-type"), "application/zip");
        assert.match(res.headers.get("content-disposition") ?? "", /filename\*=UTF-8''/);
        const body = Buffer.from(await res.arrayBuffer());
        assert.ok(body.length > 4);
        assert.equal(body.subarray(0, 2).toString("binary"), "PK");
        assert.ok(body.includes(Buffer.from("01. One.m4a")), "zip 应包含第一首");
        assert.ok(body.includes(Buffer.from("02. Two.m4a")), "zip 应包含第二首");
    });

    await check("专辑 zip：不存在的专辑 404", async () => {
        const q = new URLSearchParams({ artist: "Nobody", album: "None" });
        const res = await get(`/api/library/album?${q}`);
        assert.equal(res.status, 404);
    });

    await check("专辑 zip：未登录 401", async () => {
        const q = new URLSearchParams({ artist: "Tester", album: "Album" });
        const res = await get(`/api/library/album?${q}`, false);
        assert.equal(res.status, 401);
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
