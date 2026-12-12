/**
 * amdl-web — 搜索单趟协议测试（traits 驱动）
 *
 * 搜索现在从 12 条结果降到几乎瞬时：音质档位由目录自带 `audioTraits` 直接生成，
 * 不再调用 wrapper-lite 测采样率/位深（那是解析预览的事）。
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

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "amdl-search-"));
process.env.DATA_DIR = tmp;
process.env.PORT = "0";
process.env.ADMIN_USER = "admin";
process.env.ADMIN_PASSWORD = "testpass1234";
process.env.LITE_SERVER = "http://127.0.0.1:99999"; // 故意设不通
process.env.SEARCH_STOREFRONT = "us";
process.env.SEARCH_LANGUAGE = "en-US";
process.env.AMDL_NO_LISTEN = "1";

const { app } = await import(new URL("index.js", DIST).href);
const { hashPassword, issueSession } = await import(new URL("auth.js", DIST).href);
const { store } = await import(new URL("store.js", DIST).href);

let cookieHeader = "";
const { hash, salt } = hashPassword(process.env.ADMIN_PASSWORD);
const user = store.addUser(process.env.ADMIN_USER, hash, salt);
issueSession({ cookie: (_n, v) => { cookieHeader = `amdl_session=${v}`; } }, user);

const server = app.listen(0);
const port = await new Promise((resolve) => server.once("listening", () => resolve(server.address().port)));
const base = `http://127.0.0.1:${port}`;

let failed = 0;
const check = async (name, fn) => {
    try { await fn(); console.log(`PASS  ${name}`); }
    catch (e) { failed++; console.log(`FAIL  ${name}\n      ${e.message}`); }
};

/* ---- 单趟搜索（JSON NDJSON） ---- */
{
    const t0 = Date.now();
    const r = await fetch(`${base}/api/search/stream?q=%E5%91%A8%E6%9D%B0%E4%BC%A6`, { headers: { cookie: cookieHeader } });
    const ms = Date.now() - t0;
    const raw = await r.text();
    const events = raw
        .split("\n")
        .filter((line) => line.trim() && !line.startsWith(":"))
        .map((line) => JSON.parse(line));
    const meta = events.find((e) => e.type === "meta");
    const items = events.filter((e) => e.type === "item").map((e) => e.item);
    const errors = events.filter((e) => e.type === "error");

    check("流式搜索不阻塞（<15s）", () => {
        assert.ok(ms < 15000, `耗时 ${ms}ms，应该 <15s`);
    });

    check("先发 meta/total，再逐条 item，最后 done", () => {
        assert.equal(events[0]?.type, "meta");
        assert.ok(events.some((e) => e.type === "total"));
        assert.ok(items.length > 0, "应有结果");
        assert.equal(events[events.length - 1]?.type, "done");
        assert.equal(meta.region, "", "未传 region 时应跟随默认商店");
        assert.ok(meta.regionName, "应给出本次搜索的商店名");
    });

    check("每条结果带目录 traits 生成的 formats（零 wrapper 请求）", () => {
        for (const item of items) {
            assert.ok(Array.isArray(item.formats), `${item.id} 应有 formats`);
        }
        const song = items.find((i) => i.type === "song");
        assert.ok(song, "应至少有一条单曲");
        assert.ok(song.formats.length > 0, "单曲应至少有一档编码");
        assert.ok(song.formats.every((f) => typeof f.label === "string"), "format 应带展示字段");
    });

    check("不应问 wrapper（wrapper 不可达也不报错）", () => {
        // LITE_SERVER 指向 99999（不存在），搜索只查目录 + traits，不该产生 error 事件
        assert.deepEqual(errors, []);
    });
}

/* ---- 页面外壳 ---- */
{
    const legacy = await fetch(`${base}/search?q=test&region=jp`, {
        headers: { cookie: cookieHeader },
        redirect: "manual"
    });
    check("旧搜索页 302 到发现页，并带上关键词与商店", () => {
        assert.equal(legacy.status, 302);
        const location = legacy.headers.get("location") || "";
        assert.match(location, /^\/\?q=test&region=jp$/);
    });

    const r = await fetch(`${base}/search?q=test`, { headers: { cookie: cookieHeader } });
    const html = await r.text();
    check("页面路由返回 React 外壳（带 boot 与构建产物）", () => {
        assert.ok(html.includes("__BOOT__"), "应有 boot 数据");
        assert.ok(html.includes("/app/app.js"), "应加载前端构建产物");
        assert.ok(!html.includes('class="wall"'), "不再渲染旧 EJS 结果列表");
    });
}

server.close();
fs.rmSync(tmp, { recursive: true, force: true });
if (failed > 0) { console.log(`\n${failed} 项失败`); process.exit(1); }
console.log("\n全部通过");
