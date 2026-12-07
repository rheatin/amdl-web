/**
 * amdl-web — 目录数据 TTL 缓存
 *
 * 发现页的榜单/推荐都走这层缓存；它坏掉的表现是「进一次发现页就打一次 Apple」
 * 或「刷新按钮没反应」。这里把四条语义钉死：新鲜命中、并发合并、force 绕过、
 * 上游失败回落到旧值。
 */
import assert from "node:assert/strict";

const DIST = new URL("../dist/", import.meta.url);
const { cached, peek, clearCache } = await import(new URL("ttlcache.js", DIST).href);

let failed = 0;
const check = async (name, fn) => {
    try { await fn(); console.log(`PASS  ${name}`); }
    catch (e) { failed++; console.log(`FAIL  ${name}\n      ${e.message}`); }
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

await check("新鲜期内不重复请求上游", async () => {
    clearCache();
    let calls = 0;
    const load = async () => { calls++; return { n: calls }; };
    const a = await cached("k", 60_000, load);
    const b = await cached("k", 60_000, load);
    assert.equal(calls, 1);
    assert.equal(a.hit, false);
    assert.equal(b.hit, true);
    assert.deepEqual(b.value, { n: 1 });
});

await check("过期后重新请求", async () => {
    clearCache();
    let calls = 0;
    const load = async () => { calls++; return calls; };
    await cached("k", 10, load);
    await sleep(25);
    const r = await cached("k", 10, load);
    assert.equal(calls, 2);
    assert.equal(r.value, 2);
    assert.equal(r.hit, false);
});

await check("并发请求合并成一次上游调用", async () => {
    clearCache();
    let calls = 0;
    const load = async () => { calls++; await sleep(30); return "v"; };
    const [a, b, c] = await Promise.all([
        cached("k", 60_000, load),
        cached("k", 60_000, load),
        cached("k", 60_000, load)
    ]);
    assert.equal(calls, 1);
    assert.equal(a.value, "v");
    assert.equal(b.value, "v");
    assert.equal(c.value, "v");
});

await check("force 绕过新鲜度", async () => {
    clearCache();
    let calls = 0;
    const load = async () => { calls++; return calls; };
    await cached("k", 60_000, load);
    const forced = await cached("k", 60_000, load, true);
    assert.equal(calls, 2);
    assert.equal(forced.value, 2);
});

await check("上游失败时返回旧值并标记 stale", async () => {
    clearCache();
    let first = true;
    const load = async () => {
        if (first) { first = false; return "old"; }
        throw new Error("upstream down");
    };
    await cached("k", 10, load);
    await sleep(25);
    const r = await cached("k", 10, load);
    assert.equal(r.value, "old");
    assert.equal(r.stale, true);
    assert.equal(r.hit, true);
});

await check("没有旧值时失败照常抛出", async () => {
    clearCache();
    await assert.rejects(() => cached("k", 10, async () => { throw new Error("boom"); }), /boom/);
});

await check("peek 只读，不触发请求", async () => {
    clearCache();
    assert.equal(peek("k"), null);
    let calls = 0;
    await cached("k", 60_000, async () => { calls++; return 1; });
    assert.equal(peek("k")?.value, 1);
    assert.equal(calls, 1);
});

await check("clearCache 之后重新请求", async () => {
    clearCache();
    let calls = 0;
    const load = async () => { calls++; return calls; };
    await cached("k", 60_000, load);
    clearCache();
    const r = await cached("k", 60_000, load);
    assert.equal(calls, 2);
    assert.equal(r.value, 2);
});

if (failed) {
    console.error(`\n${failed} 个用例失败`);
    process.exit(1);
}
console.log("\n全部通过");
