/**
 * Jellyfin 本地音乐接入测试。
 *
 * 用一个假的 Jellyfin HTTP 服务验证：
 *   · 目录查询映射（专辑 / 艺人 / 歌曲 / 搜索 / 详情）
 *   · 歌词与封面代理
 *   · 浏览器可直接播放的 FLAC 走 Range 透传
 *   · ALAC / APE / DSD 等先转 FLAC 缓存，第二次请求支持 Range
 *   · Jellyfin API key 只在服务端使用
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

const DIST = new URL("../dist/", import.meta.url);
if (!fs.existsSync(new URL("index.js", DIST))) {
    console.error("找不到 dist/index.js —— 先跑 npm run build");
    process.exit(2);
}

let transcodeCalls = 0;
let authOk = true;
const flacBytes = Buffer.from("FLAC-DIRECT-DATA-0123456789");
const transcodeBytes = Buffer.from("TRANSCODED-FLAC-DATA-0123456789");

const favoriteIds = new Set(["t2"]);
const withFav = (item) => ({ ...item, UserData: { ...(item.UserData || {}), IsFavorite: favoriteIds.has(item.Id) } });
const album = {
    Id: "a1",
    Type: "MusicAlbum",
    Name: "Test Album",
    AlbumArtist: "Tester",
    ProductionYear: 2026,
    ChildCount: 2,
    ImageTags: { Primary: "tag-a1" },
    Genres: ["Pop"]
};
const playlist = {
    Id: "p1",
    Type: "Playlist",
    Name: "Test Playlist",
    ChildCount: 2,
    Overview: "A playlist used by tests",
    ImageTags: { Primary: "tag-p1" }
};
const playlists = [playlist];
let nextPlaylistId = 2;
const trackFlac = {
    Id: "t1",
    Type: "Audio",
    Name: "Flac Song",
    Album: "Test Album",
    AlbumId: "a1",
    Artists: ["Tester"],
    IndexNumber: 1,
    RunTimeTicks: 2000000000,
    Container: "flac",
    UserData: { PlayCount: 3, Played: true, LastPlayedDate: new Date().toISOString() },
    MediaSources: [{ Container: "flac", MediaStreams: [{ Type: "Audio", Codec: "flac" }] }]
};
const trackApe = {
    Id: "t2",
    Type: "Audio",
    Name: "Ape Song",
    Album: "Test Album",
    AlbumId: "a1",
    Artists: ["Tester"],
    IndexNumber: 2,
    RunTimeTicks: 3000000000,
    Container: "ape",
    UserData: { PlayCount: 0, Played: false },
    MediaSources: [{ Container: "ape", MediaStreams: [{ Type: "Audio", Codec: "ape" }] }]
};
const playlistTracks = new Map([
    ["p1", [trackFlac, trackApe]]
]);

function json(res, body, status = 200) {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
}

const jf = http.createServer((req, res) => {
    const url = new URL(req.url || "/", "http://127.0.0.1");
    const auth = req.headers.authorization || "";
    if (!auth.includes('MediaBrowser Token="jf-test-key"')) authOk = false;
    const p = url.pathname;
    if (p === "/System/Info/Public") return json(res, { ServerName: "Test Jellyfin", Version: "12.4.0" });
    if (p === "/Users") return json(res, { Items: [{ Id: "u1", Name: "tester", Policy: { IsAdministrator: true } }] });
    const fav = /^\/Users\/u1\/FavoriteItems\/([^/]+)$/.exec(p);
    if (fav) {
        if (req.method === "POST") favoriteIds.add(fav[1]);
        else if (req.method === "DELETE") favoriteIds.delete(fav[1]);
        return json(res, {});
    }
    if (req.method === "POST" && p === "/Playlists") {
        let raw = "";
        req.on("data", (chunk) => (raw += chunk));
        req.on("end", () => {
            const body = JSON.parse(raw || "{}");
            const id = `p${nextPlaylistId++}`;
            const created = {
                Id: id,
                Type: "Playlist",
                Name: body.Name,
                ChildCount: (body.Ids || []).length,
                Overview: "",
                ImageTags: {}
            };
            const byId = new Map([
                ["t1", trackFlac],
                ["t2", trackApe]
            ]);
            playlistTracks.set(
                id,
                (body.Ids || []).map((trackId) => byId.get(trackId)).filter(Boolean)
            );
            playlists.push(created);
            json(res, { Id: id });
        });
        return;
    }
    const addItems = /^\/Playlists\/([^/]+)\/Items$/.exec(p);
    if (req.method === "POST" && addItems) {
        const id = addItems[1];
        const ids = (url.searchParams.get("ids") || "").split(",").filter(Boolean);
        const byId = new Map([
            ["t1", trackFlac],
            ["t2", trackApe]
        ]);
        const list = playlistTracks.get(id) || [];
        for (const trackId of ids) {
            const track = byId.get(trackId);
            if (track) list.push(track);
        }
        playlistTracks.set(id, list);
        const target = playlists.find((x) => x.Id === id);
        if (target) target.ChildCount = list.length;
        res.writeHead(204);
        return res.end();
    }
    if (p === "/Users/u1/Items") {
        const type = url.searchParams.get("IncludeItemTypes") || "";
        const parent = url.searchParams.get("ParentId");
        const onlyFav = url.searchParams.get("Filters") === "IsFavorite";
        if (parent === "a1") return json(res, { TotalRecordCount: 2, Items: [withFav(trackFlac), withFav(trackApe)] });
        if (type === "MusicAlbum") {
            const items = onlyFav ? [] : [withFav(album)];
            return json(res, { TotalRecordCount: items.length, Items: items });
        }
        if (type === "Playlist") {
            const items = playlists.map(withFav).filter((x) => !onlyFav || favoriteIds.has(x.Id));
            return json(res, { TotalRecordCount: items.length, Items: items });
        }
        if (type === "MusicArtist") return json(res, { TotalRecordCount: 1, Items: [{ Id: "ar1", Name: "Tester", ChildCount: 1, RecursiveItemCount: 2 }] });
        if (type === "Audio") {
            const items = [trackFlac, trackApe].filter((x) => !onlyFav || favoriteIds.has(x.Id)).map(withFav);
            return json(res, { TotalRecordCount: items.length, Items: items });
        }
        return json(res, { TotalRecordCount: 3, Items: [withFav(album), { Id: "ar1", Type: "MusicArtist", Name: "Tester" }, withFav(trackFlac)] });
    }
    const playlistItems = /^\/Playlists\/([^/]+)\/Items$/.exec(p);
    if (playlistItems && req.method === "GET") {
        const items = (playlistTracks.get(playlistItems[1]) || []).map(withFav);
        return json(res, { TotalRecordCount: items.length, Items: items });
    }
    if (p === "/Users/u1/Items/a1") return json(res, album);
    const itemPlaylist = playlists.find((x) => p === `/Users/u1/Items/${x.Id}`);
    if (itemPlaylist) return json(res, withFav(itemPlaylist));
    if (p === "/Users/u1/Items/ar1") return json(res, { Id: "ar1", Name: "Tester", ChildCount: 1, RecursiveItemCount: 2 });
    if (p === "/Users/u1/Items/t1") return json(res, trackFlac);
    if (p === "/Users/u1/Items/t2") return json(res, trackApe);
    if (p === "/Audio/t1/Lyrics") {
        return json(res, { Lyrics: [{ Text: "Hello", Start: 0 }, { Text: "World", Start: 10000000 }] });
    }
    if (p === "/Items/a1/Images/Primary") {
        res.writeHead(200, { "content-type": "image/png" });
        return res.end(Buffer.from("PNGDATA"));
    }
    if (p === "/Items/t1/Download") {
        const range = req.headers.range;
        if (range) {
            const m = /bytes=(\d+)-(\d*)/.exec(String(range));
            const start = Number(m?.[1] || 0);
            const end = m?.[2] ? Number(m[2]) : flacBytes.length - 1;
            res.writeHead(206, {
                "content-type": "audio/flac",
                "accept-ranges": "bytes",
                "content-range": `bytes ${start}-${end}/${flacBytes.length}`,
                "content-length": String(end - start + 1)
            });
            return res.end(flacBytes.subarray(start, end + 1));
        }
        res.writeHead(200, { "content-type": "audio/flac", "content-length": String(flacBytes.length) });
        return res.end(flacBytes);
    }
    if (p === "/Audio/t2/universal") {
        transcodeCalls += 1;
        res.writeHead(200, { "content-type": "audio/flac", "content-length": String(transcodeBytes.length) });
        return res.end(transcodeBytes);
    }
    json(res, { error: "not found" }, 404);
});

await new Promise((resolve) => jf.listen(0, "127.0.0.1", resolve));
const jfPort = jf.address().port;

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "amdl-jellyfin-"));
process.env.DATA_DIR = tmp;
process.env.PORT = "0";
process.env.ADMIN_USER = "";
process.env.ADMIN_PASSWORD = "";
process.env.LITE_SERVER = "http://wrapper.invalid:12340";
process.env.LYRICS_THIRD_PARTY = "0";
process.env.AMDL_NO_LISTEN = "1";
process.env.JELLYFIN_URL = `http://127.0.0.1:${jfPort}`;
process.env.JELLYFIN_API_KEY = "jf-test-key";

const { app } = await import(new URL("index.js", DIST).href);
const { store } = await import(new URL("store.js", DIST).href);
const { issueSession, hashPassword } = await import(new URL("auth.js", DIST).href);

let cookieHeader = "";
const { hash, salt } = hashPassword("jellyfin-test");
const user = store.addUser("jellyfin-tester", hash, salt);
issueSession({ cookie: (_name, value) => (cookieHeader = `amdl_session=${value}`) }, user);

const server = app.listen(0);
const port = await new Promise((resolve) => server.once("listening", () => resolve(server.address().port)));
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
const get = (p, opts = {}) => {
    const { headers, ...rest } = opts;
    return fetch(base + p, { ...rest, headers: { cookie: cookieHeader, ...(headers || {}) } });
};

try {
    await check("status 报告已配置且可达", async () => {
        const r = await get("/api/jellyfin/status");
        assert.equal(r.status, 200);
        const j = await r.json();
        assert.equal(j.configured, true);
        assert.equal(j.reachable, true);
        assert.equal(j.serverName, "Test Jellyfin");
        assert.equal(j.userName, "tester");
    });

    await check("专辑列表映射字段", async () => {
        const j = await (await get("/api/jellyfin/albums?limit=10")).json();
        assert.equal(j.total, 1);
        assert.equal(j.items[0].name, "Test Album");
        assert.equal(j.items[0].artist, "Tester");
        assert.equal(j.items[0].imageTag, "tag-a1");
    });

    await check("随机专辑列表支持 seed", async () => {
        const j = await (await get("/api/jellyfin/albums?limit=10&sort=random&seed=test-a")).json();
        assert.equal(j.total, 1);
        assert.equal(j.items[0].id, "a1");
    });

    await check("收藏列表与 Jellyfin 收藏同步", async () => {
        const before = await (await get("/api/jellyfin/tracks?favorite=1&limit=10")).json();
        assert.equal(before.total, 1);
        assert.equal(before.items[0].id, "t2");
        assert.equal(before.items[0].favorite, true);
        const add = await get("/api/jellyfin/favorite", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ id: "t1", favorite: true })
        });
        assert.equal(add.status, 200);
        assert.equal((await add.json()).favorite, true);
        const after = await (await get("/api/jellyfin/tracks?favorite=1&limit=10")).json();
        assert.equal(after.total, 2);
        assert.ok(after.items.some((x) => x.id === "t1" && x.favorite === true));
        await get("/api/jellyfin/favorite", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ id: "t1", favorite: false })
        });
        const removed = await (await get("/api/jellyfin/tracks?favorite=1&limit=10")).json();
        assert.equal(removed.total, 1);
    });

    await check("随机歌曲优先未播放，并在同 seed 下稳定分页", async () => {
        const first = await (await get("/api/jellyfin/tracks?limit=1&offset=0&sort=random&seed=stable")).json();
        const second = await (await get("/api/jellyfin/tracks?limit=1&offset=1&sort=random&seed=stable")).json();
        const again = await (await get("/api/jellyfin/tracks?limit=1&offset=0&sort=random&seed=stable")).json();
        assert.equal(first.total, 2);
        assert.equal(first.items[0].id, "t2", "未播放的 t2 应排在第一页");
        assert.equal(second.items[0].id, "t1");
        assert.equal(again.items[0].id, "t2");
    });

    await check("专辑详情返回曲目与容器信息", async () => {
        const j = await (await get("/api/jellyfin/album/a1")).json();
        assert.equal(j.album.name, "Test Album");
        assert.equal(j.tracks.length, 2);
        assert.equal(j.tracks[0].codec, "flac");
        assert.equal(j.tracks[1].codec, "ape");
    });

    await check("播放列表列表与详情映射", async () => {
        const list = await (await get("/api/jellyfin/playlists?limit=10")).json();
        assert.equal(list.total, 1);
        assert.equal(list.items[0].id, "p1");
        assert.equal(list.items[0].name, "Test Playlist");
        assert.equal(list.items[0].trackCount, 2);
        assert.equal(list.items[0].overview, "A playlist used by tests");
        assert.equal(list.items[0].favorite, false);
        const detail = await (await get("/api/jellyfin/playlist/p1")).json();
        assert.equal(detail.playlist.name, "Test Playlist");
        assert.equal(detail.tracks.length, 2);
        assert.equal(detail.tracks[0].id, "t1");
    });

    await check("播放列表收藏同步到 Jellyfin", async () => {
        const add = await get("/api/jellyfin/favorite", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ id: "p1", favorite: true })
        });
        assert.equal(add.status, 200);
        const fav = await (await get("/api/jellyfin/playlists?favorite=1&limit=10")).json();
        assert.equal(fav.total, 1);
        assert.equal(fav.items[0].id, "p1");
        assert.equal(fav.items[0].favorite, true);
        const detail = await (await get("/api/jellyfin/playlist/p1")).json();
        assert.equal(detail.playlist.favorite, true);
        await get("/api/jellyfin/favorite", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ id: "p1", favorite: false })
        });
        const after = await (await get("/api/jellyfin/playlists?favorite=1&limit=10")).json();
        assert.equal(after.total, 0);
    });

    await check("新建播放列表并加入曲目", async () => {
        const create = await get("/api/jellyfin/playlists", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ name: "Road Trip", trackIds: ["t1"] })
        });
        assert.equal(create.status, 200);
        const created = await create.json();
        assert.ok(created.id);
        assert.equal(created.name, "Road Trip");
        assert.equal(created.trackCount, 1);
        const first = await (await get(`/api/jellyfin/playlist/${created.id}`)).json();
        assert.deepEqual(first.tracks.map((x) => x.id), ["t1"]);
        const add = await get(`/api/jellyfin/playlist/${created.id}/items`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ trackIds: ["t2"] })
        });
        assert.equal(add.status, 200);
        assert.equal((await add.json()).added, 1);
        const detail = await (await get(`/api/jellyfin/playlist/${created.id}`)).json();
        assert.equal(detail.playlist.trackCount, 2);
        assert.deepEqual(detail.tracks.map((x) => x.id), ["t1", "t2"]);
        const list = await (await get("/api/jellyfin/playlists?limit=10")).json();
        assert.equal(list.total, 2);
        assert.ok(list.items.some((x) => x.id === created.id && x.trackCount === 2));
    });

    await check("搜索返回混合结果", async () => {
        const j = await (await get("/api/jellyfin/search?q=test")).json();
        assert.equal(j.albums[0].id, "a1");
        assert.equal(j.artists[0].name, "Tester");
        assert.equal(j.tracks[0].id, "t1");
    });

    await check("歌词换算成秒", async () => {
        const j = await (await get("/api/jellyfin/lyrics/t1")).json();
        assert.equal(j.synced, true);
        assert.deepEqual(j.lines, [{ text: "Hello", start: 0 }, { text: "World", start: 1 }]);
    });

    await check("封面代理返回图片字节", async () => {
        const r = await get("/api/jellyfin/image/a1?w=200");
        assert.equal(r.status, 200);
        assert.equal(r.headers.get("content-type"), "image/png");
        assert.equal(Buffer.from(await r.arrayBuffer()).toString(), "PNGDATA");
    });

    await check("FLAC 直接 Range 透传", async () => {
        const r = await get("/api/jellyfin/stream/t1", { headers: { range: "bytes=0-3" } });
        assert.equal(r.status, 206);
        assert.equal(r.headers.get("content-range"), `bytes 0-3/${flacBytes.length}`);
        assert.equal(Buffer.from(await r.arrayBuffer()).toString(), "FLAC");
    });

    await check("APE 先转 FLAC 并缓存，后续支持 Range", async () => {
        const first = await get("/api/jellyfin/stream/t2");
        assert.equal(first.status, 200);
        assert.equal(first.headers.get("content-type"), "audio/flac");
        assert.equal(Buffer.from(await first.arrayBuffer()).toString(), transcodeBytes.toString());
        const cached = path.join(tmp, "jellyfin-cache", "t2.flac");
        assert.ok(fs.existsSync(cached), "应落盘转码缓存");
        const second = await get("/api/jellyfin/stream/t2", { headers: { range: "bytes=0-3" } });
        assert.equal(second.status, 206);
        assert.equal(Buffer.from(await second.arrayBuffer()).toString(), "TRAN");
        assert.equal(transcodeCalls, 1, "第二次应命中缓存，不再请求 Jellyfin 转码");
    });

    await check("Jellyfin API key 只在服务端使用", () => {
        assert.equal(authOk, true);
    });

    await check("页面路由带 Jellyfin boot", async () => {
        const r = await get("/jellyfin");
        assert.equal(r.status, 200);
        const html = await r.text();
        assert.match(html, /"path":"jellyfin"/);
        assert.match(html, /"configured":true/);
        assert.match(html, /"features":\{"jellyfin":true\}/);
        const playlistRoute = await get("/jellyfin?playlist=p1");
        assert.match(await playlistRoute.text(), /"playlistId":"p1"/);
    });
} finally {
    server.close();
    jf.close();
    fs.rmSync(tmp, { recursive: true, force: true });
}

if (failed > 0) {
    console.log(`\n${failed} 项失败`);
    process.exit(1);
}
console.log("\n全部通过");
