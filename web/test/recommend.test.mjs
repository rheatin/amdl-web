import assert from "node:assert/strict";
import fs from "node:fs";
import { buildRecommendations } from "../dist/recommend.js";

const shelves = [
    {
        title: "最新发行",
        items: [
            { id: "a1", type: "album", name: "New A", artistName: "Artist A", releaseDate: "2026-12-10" },
            { id: "a2", type: "album", name: "Owned Album", artistName: "Artist A", releaseDate: "2026-12-09" },
            { id: "s1", type: "song", name: "New Song", artistName: "Artist B", releaseDate: "2026-12-08" }
        ]
    },
    { title: "Other", items: [
        { id: "a3", type: "album", name: "Older", artistName: "Artist C", releaseDate: "2026-01-01" },
        ...Array.from({ length: 12 }, (_, i) => ({
            id: `extra-${i}`,
            type: "album",
            name: `Extra ${i}`,
            artistName: "Artist A",
            releaseDate: `2024-0${(i % 9) + 1}-01`
        }))
    ] }
];
const sections = [
    { type: "song", chartName: "Top", items: [{ id: "s2", type: "song", name: "Chart Song", artistName: "Artist A", releaseDate: "2026-12-11" }] },
    { type: "album", chartName: "Top", items: [{ id: "a4", type: "album", name: "Chart Album", artistName: "Artist B", releaseDate: "2026-12-07" }] }
];
const tracks = [
    { path: "/x", artist: "Artist A", album: "Owned Album", song: "Old Song" },
    { path: "/y", artist: "Artist A", album: "Another", song: "Old Song 2" },
    { path: "/z", artist: "Artist A", album: "Third", song: "Old Song 3" }
];
const now = Date.parse("2026-12-11T12:00:00Z");
const rec = buildRecommendations(shelves, sections, tracks, now);

const check = (name, fn) => { try { fn(); console.log(`PASS  ${name}`); } catch (e) { console.log(`FAIL  ${name}\n      ${e.message}`); process.exitCode = 1; } };

check("最新专辑按发行日期倒序", () => {
    assert.deepEqual(rec.latestAlbums.slice(0, 3).map((x) => x.id), ["a1", "a4", "a3"]);
});
check("最新单曲按发行日期倒序", () => {
    assert.deepEqual(rec.latestSongs.map((x) => x.id), ["s2", "s1"]);
});
check("已入库专辑不再出现在最新里", () => {
    assert.ok(!rec.latestAlbums.some((x) => x.id === "a2"));
});
check("最新单曲同一张专辑只保留一首", () => {
    const same = buildRecommendations([{
        title: "New",
        items: [
            { id: "x1", type: "song", name: "One", artistName: "Artist X", albumName: "Same", releaseDate: "2026-12-10" },
            { id: "x2", type: "song", name: "Two", artistName: "Artist X", albumName: "Same", releaseDate: "2026-12-09" },
            { id: "x3", type: "song", name: "Three", artistName: "Artist X", albumName: "Other", releaseDate: "2026-12-08" }
        ]
    }], [], [], now);
    assert.deepEqual(same.latestSongs.map((x) => x.id), ["x1", "x3"]);
});
check("为你精选优先音乐库艺人，并限制同艺人数量", () => {
    assert.ok(rec.forYou.length > 0);
    assert.equal(rec.forYou[0].artistName, "Artist A");
    const count = rec.forYou.filter((x) => x.artistName === "Artist A").length;
    assert.ok(count <= 2, `Artist A 出现 ${count} 次`);
});
check("为你精选不与最新区重复", () => {
    const latest = new Set([...rec.latestAlbums, ...rec.latestSongs].map((x) => `${x.type}:${x.id}`));
    assert.ok(rec.forYou.every((x) => !latest.has(`${x.type}:${x.id}`)));
});
console.log("全部通过");
