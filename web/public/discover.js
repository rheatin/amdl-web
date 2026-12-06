/*
 * 发现页：渲染「为你推荐」的个性化货架。
 *
 * ## 与 charts.js 的分工
 *
 *   /api/discover → 按账号个性化，Apple **每天**刷新（每个货架带 nextUpdateDate）
 *   /api/charts   → 编辑维护，所有人一样，好几天才动一次
 *
 * 所以顺序是：个性化在前，榜单在后。没有 media-user-token 时个性化整块不出现，
 * 页面只剩榜单 —— 而不是空着或报错。
 *
 * ## 转义
 *
 * 曲名/歌单名来自 Apple 目录，是外部输入。所有插值都过 catalog-ui.js 的
 * escHtml/escAttr/WbArt/previewBtn（与 charts.js 共用同一份实现）。
 */

/*
 * 卡片分两种容器，这不是审美问题而是 HTML 规定：
 *   · 有站内详情页的（专辑/歌单/单曲/MV）用 <article> + data-item-*，跳转交给
 *     app.js 的事件委托 —— 只有这样才允许在里面放「试听」<button>；
 *     <button> 套进 <a> 是非法嵌套，而且一次点击会同时触发播放和跳转。
 *   · 只能外部的（电台：站内没有播放能力）才用 <a target="_blank">，
 *     它们本来也没有 previewUrl，不需要放按钮。
 */
const ITEM_KIND = {
    album: "album",
    playlist: "playlist",
    song: "song",
    "music-video": "music-video",
    station: ""
};

function shelfCard(it, region) {
    const kind = ITEM_KIND[it.type] ?? "";
    const art = WbArt(it.artwork, 200);
    const artBlock =
        '<div class="chart-art' + (art ? "" : " no-art") + '">' +
        (art ? '<img src="' + escAttr(art) + '" srcset="' + escAttr(WbArtSet(it.artwork, 200)) + '" alt="" loading="lazy" decoding="async" width="200" height="200">' : "") +
        "</div>";
    const meta =
        '<div class="chart-meta">' +
        '<div class="chart-title ellipsis" title="' + escAttr(it.name) + '">' + escHtml(it.name) + "</div>" +
        '<div class="chart-sub ellipsis">' + escHtml(it.artistName) + "</div>" +
        "</div>";

    if (!kind) {
        /*
         * 电台卡。
         *
         * 实测 CN 区每个 station 的 playParams 都是 {format:"tracks", hasDrm:false}
         * —— 它是"服务端排好的一串曲目"，不是需要解 DRM 的直播流，
         * 所以这里点 ▶ 是去取 next-tracks 连续播（见 player.js 的 radio）。
         *
         * 仍然是 <article> 而不是 <a>：里面要放按钮。
         * "在 Apple Music 打开"的去处保留在标题上，两种用法都不丢。
         */
        const open = /^https?:\/\//i.test(it.url || "")
            ? '<a class="chart-ext" href="' + escAttr(it.url) + '" target="_blank" rel="noreferrer" title="在 Apple Music 打开">' + escHtml(it.name) + "</a>"
            : '<div class="chart-title ellipsis">' + escHtml(it.name) + "</div>";
        return '<article class="chart-card" data-station-id="' + escAttr(it.id) + '">' +
            '<div class="chart-art' + (art ? "" : " no-art") + '">' +
            (art ? '<img src="' + escAttr(art) + '" srcset="' + escAttr(WbArtSet(it.artwork, 200)) + '" alt="" loading="lazy" decoding="async" width="200" height="200">' : "") +
            '<button class="pv" data-radio-id="' + escAttr(it.id) +
            '" data-radio-name="' + escAttr(it.name) +
            '" title="连续播放这个电台" aria-label="播放 ' + escAttr(it.name) + '">▶</button>' +
            "</div>" +
            '<div class="chart-meta">' +
            '<div class="chart-title ellipsis">' + open + "</div>" +
            '<div class="chart-sub ellipsis">' + escHtml(it.artistName) + "</div>" +
            "</div>" +
            "</article>";
    }

    let href = "/item?kind=" + encodeURIComponent(kind) + "&id=" + encodeURIComponent(it.id);
    if (region) href += "&region=" + encodeURIComponent(region);

    return '<article class="chart-card" data-item-kind="' + escAttr(kind) +
        '" data-item-id="' + escAttr(it.id) + '" data-region="' + escAttr(region) + '">' +
        '<div class="chart-art' + (art ? "" : " no-art") + '">' +
        (art ? '<img src="' + escAttr(art) + '" srcset="' + escAttr(WbArtSet(it.artwork, 200)) + '" alt="" loading="lazy" decoding="async" width="200" height="200">' : "") +
        previewBtn(it) +
        "</div>" + meta + "</article>";
}

(function () {
    const wrap = document.getElementById("shelves");
    const body = document.getElementById("shelves-body");
    const state = document.getElementById("shelves-state");
    const note = document.getElementById("shelves-note");
    if (!wrap || !body) return;

    (async () => {
        let data;
        try {
            const res = await fetch("/api/discover");
            data = await res.json();
        } catch {
            if (state) state.hidden = true;
            return;
        }

        const shelves = data.shelves ?? [];
        if (shelves.length === 0) {
            /*
             * 没有个性化内容时**整块隐藏**：首页只剩榜单也很好。
             * 但如果是"没配 token"这种可修复的情况，给一行说明 ——
             * 否则用户会以为这个功能不存在。
             */
            if (state) state.hidden = true;
            if (note && data.reason) {
                note.textContent = data.reason;
                note.hidden = false;
            }
            return;
        }

        const region = wrap.getAttribute("data-region") || "";
        body.innerHTML = shelves
            .map((s) => {
                const cards = s.items.map((it) => shelfCard(it, region)).join("");
                return '<div class="chart-row">' +
                    '<h3 class="chart-row-title">' + escHtml(s.title) + "</h3>" +
                    '<div class="chart-strip">' + cards + "</div>" +
                    "</div>";
            })
            .join("");

        /* 刷新时间：让"每天会变"这件事对用户可见。
           精确到秒的下次时间对用户没有意义，放在 title 里给想查的人看。 */
        if (state) {
            const at = data.nextUpdate ? new Date(data.nextUpdate) : null;
            state.textContent = "每日更新";
            if (at && !Number.isNaN(at.getTime())) state.title = "下次刷新：" + at.toLocaleString();
        }
        wrap.hidden = false;
    })();
})();
