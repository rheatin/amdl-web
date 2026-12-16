import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "amdl-listening-"));
process.env.DATA_DIR = dir;
const { recordListening, buildListening } = await import("../dist/listening.js");

let failed = 0;
const check = (name, fn) => {
    try { fn(); console.log(`PASS  ${name}`); }
    catch (e) { failed++; console.log(`FAIL  ${name}\n      ${e.message}`); }
};

const tracks = [
    { path: "/music/a1.m4a", artist: "Artist A", album: "Album A", song: "A1", jobId: 1, at: 1 },
    { path: "/music/a2.m4a", artist: "Artist A", album: "Album A", song: "A2", jobId: 1, at: 2 },
    { path: "/music/b1.m4a", artist: "Artist B", album: "Album B", song: "B1", jobId: 2, at: 3 },
    { path: "/music/b2.m4a", artist: "Artist B", album: "Album B", song: "B2", jobId: 2, at: 4 }
];

check("空历史也能给出今日混音与最近入库", () => {
    const data = buildListening(tracks, Date.parse("2026-12-16T12:00:00Z"));
    assert.equal(data.stats.totalPlays, 0);
    assert.equal(data.mixes.length, 2);
    assert.equal(data.mixes[0].title, "今日混音");
    assert.equal(data.mixes[1].title, "最近入库");
    assert.ok(data.mixes.every((mix) => mix.tracks.length > 0));
});

check("播放记录进入统计与继续聆听", () => {
    recordListening({ key: "lib:/music/b1.m4a", path: "/music/b1.m4a", song: "B1", artist: "Artist B" });
    recordListening({ key: "lib:/music/b1.m4a", path: "/music/b1.m4a", song: "B1", artist: "Artist B" });
    const data = buildListening(tracks, Date.parse("2026-12-16T12:00:00Z"));
    assert.equal(data.stats.totalPlays, 2);
    assert.equal(data.stats.topArtists[0].name, "Artist B");
    assert.ok(data.mixes.some((mix) => mix.id === "continue"));
    const familiar = data.mixes.find((mix) => mix.id === "familiar");
    assert.ok(familiar);
    assert.ok(familiar.tracks.some((track) => track.artist === "Artist B"));
});

check("非法输入不会写入", () => {
    recordListening({ song: "no key" });
    const data = buildListening(tracks, Date.parse("2026-12-16T12:00:00Z"));
    assert.equal(data.stats.totalPlays, 2);
});

fs.rmSync(dir, { recursive: true, force: true });
console.log(failed ? `${failed} failed` : "全部通过");
process.exitCode = failed ? 1 : 0;
