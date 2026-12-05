import ejs from "ejs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

let failures = 0;
const check = (name, cond) => {
    console.log(`${cond ? "PASS" : "FAIL"}  ${name}`);
    if (!cond) failures++;
};

/*
 * 两条守卫：
 *
 * 1) CSS 注释里若出现注释结束符（斜杠紧跟星号），注释会提前闭合，其后的内容
 *    （包括整个 :root 令牌块）会被浏览器当成非法 CSS 丢弃 —— 页面上没有任何报错，
 *    只是所有颜色/圆角/间距全部失效，退化成无样式的裸 HTML。
 *    这里曾因为在注释里写"动效令牌前缀"的通配写法而踩过，从截图上很难立刻归因，
 *    所以直接在测试里挡住。
 *
 * 2) 封面卡的三处渲染契约（都在客户端被 JS 依赖，坏了都是静默失败）：
 *    a. 流式骨架：data-fill-id / data-fill-state 必须是**字面量**属性
 *       （EJS 会把拼出来的引号转义成实体，search.js 就定位不到了）
 *    b. 下载按钮的 data-meta：必须是能被 JSON.parse 的合法 JSON
 *    c. 封面 URL：模板必须被展开成真实尺寸，不能残留字面量 {w}
 */
const css = fs.readFileSync(new URL("../public/app.css", import.meta.url), "utf8");
check("app.css 注释能正常闭合（正文里没有提前终止符）", !/\*\//.test(css.replace(/\/\*[\s\S]*?\*\//g, "")));

const rootBlock = (css.match(/:root\s*\{[\s\S]*?\n\}/) || [""])[0];
check("app.css 仍有 :root 令牌块", rootBlock.length > 0);
for (const t of ["--radius-lg", "--space-5", "--space-6", "--text-base", "--accent"]) {
    check(`令牌 ${t} 已定义`, rootBlock.includes(`${t}:`));
}

// 带上 filename / root，否则模板里的相对 include 找不到文件。
// 注意必须用 fileURLToPath：URL.pathname 在 Windows 上是 `/C:/...`，
// EJS 拿它拼路径就会多出一个前导斜杠，然后报"找不到文件"。
const { fileURLToPath } = await import("node:url");
const viewsDir = fileURLToPath(new URL("../views/", import.meta.url));
const tplPath = fileURLToPath(new URL("partials/result-item.ejs", new URL("../views/", import.meta.url)));
const tpl = fs.readFileSync(tplPath, "utf8");

/*
 * art() 由服务端通过 app.locals 注入（见 src/index.ts 里 ART_TEMPLATE_RE 的注释：
 * EJS 的 include 不会把 helper 带出去，所以"抽成 partial 共享"根本行不通）。
 * 这里从已构建的服务里取同一个函数传进去 —— 测的是线上那份实现，
 * 而不是测试里另抄一份（另抄一份就等于允许它悄悄漂移）。
 */

// 导入 dist/index.js 会真的初始化服务：先把它需要的环境摆好，
// 否则它会去读真实的 DATA_DIR。
process.env.AMDL_NO_LISTEN = "1";
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "amdl-web-card-"));
process.env.ADMIN_USER = "";
process.env.ADMIN_PASSWORD = "";
const { app } = await import("../dist/index.js");
const render = (r, formatsFill = false, ceilings = {}) =>
    ejs.render(tpl, { r, region: "jp", formatsFill, ceilings, art: app.locals.art, artSet: app.locals.artSet },
        { filename: tplPath, root: viewsDir });


/* 1. 骨架属性 */
const album = {
    id: "1440833098", type: "album", name: "我的电台 FM S.H.E", artistName: "S.H.E", albumName: "",
    artwork: "https://art.invalid/{w}x{h}.jpg", url: "https://music.apple.com/cn/album/x/1440833098", trackCount: 11
};
const skel = await render(album, true);
check("骨架卡带字面量 data-fill-id", skel.includes('data-fill-id="1440833098"'));
check("骨架卡带 data-fill-state", skel.includes('data-fill-state="pending"'));
check("骨架卡有 sk-chip 占位", skel.includes("sk-chip"));
check("骨架卡没有 &#34; 之类的转义残留", !skel.includes("&#34;"));

/* 艺人/MV 不该有音质骨架 */
const artist = { id: "160847", type: "artist", name: "S.H.E", artistName: "S.H.E", artwork: "https://a/{w}x{h}{f}", url: "" };
check("艺人卡没有音质骨架", !(await render(artist, true)).includes("data-fill-id"));
const mv = { id: "1553273901", type: "music-video", name: "安静了", artistName: "S.H.E", artwork: "https://a/{w}x{h}{f}", url: "u", durationMs: 260000 };
check("MV 卡没有音质骨架", !(await render(mv, true)).includes("data-fill-id"));

/* 2. data-meta 必须是合法 JSON —— 标题里带引号/反斜杠/撇号最容易破 */
const nasty = {
    id: "1", type: "song", name: 'He said "hi" \\ ok', artistName: "O'Hara", albumName: "a'b",
    artwork: "https://a/{w}x{h}{f}", url: "https://music.apple.com/cn/song/x/1", durationMs: 213000
};
const nastyHtml = await render(nasty);

/*
 * 封面模板的**三种实测形状**都要能展开。
 *
 * 这是真实踩到的：cn 店给 `{w}x{h}{f}`，而另一个记录给的是 `{w}x{h}bb.jpg`。
 * 只认前一种时，后者会被拼成 `…/{w}x{h}bb.jpg/160x160bb.jpg` —— 浏览器 404，
 * 而 <img> 加载失败不产生任何控制台报错，界面上只是"封面偶尔不显示"，极难归因。
 * 因此这里逐个形状断言，且断言**展开后不含任何占位符**。
 */
const TEMPLATE_SHAPES = [
    "https://is1-ssl.mzstatic.com/image/thumb/Music126/v4/aa/bb/xx.rgb.jpg/{w}x{h}{f}",
    "https://is1-ssl.mzstatic.com/image/thumb/Music126/v4/cc/dd/JAY.jpg/{w}x{h}bb.jpg",
    "https://is1-ssl.mzstatic.com/image/thumb/Music126/v4/ee/ff/yy.jpg/{w}x{h}.jpg",
    /*
     * 播放列表与 MV 的尾巴**不是** `bb`，而是 `SC.DN01.jpg` / `mv.jpg`。
     * 只吃掉 bb/dd/cc 会拼出 `…/200x200bb.jpgSC.DN01.jpg`，mzstatic 返回 400，
     * 而卡片上只是张空图、控制台什么都没有 —— 这是实际在 NAS 上看到的现象。
     */
    "https://is1-ssl.mzstatic.com/image/thumb/Features/v4/aa/bb/x.png/{w}x{h}SC.DN01.jpg?l=zh-Hans",
    "https://is1-ssl.mzstatic.com/image/thumb/Video1/v4/cc/dd/x.sca1.jpg/{w}x{h}mv.jpg"
];
for (const tpl of TEMPLATE_SHAPES) {
    const out = (await render({ ...nasty, artwork: tpl })).match(/<img src="([^"]+)"/)[1];
    /*
     * 断言的是"占位符被换掉了、尺寸对了、裁切串没被吃坏"，而不是固定等于 bb.jpg。
     *
     * 早先这里写死 `/200x200bb\.jpg/`，那是把**旧算法**（吃掉整段尾巴换成 bb.jpg）
     * 当成了规格。但个性化歌单的封面在 /gen/ 下（形如 `{w}x{h}AM.PDCXS19.jpg`
     * 且带 signature 参数），换成 bb.jpg 会 404 —— 所以算法改成"只替换占位符、
     * 尾巴原样保留"。写死 bb.jpg 的断言会把这个修复判成回归。
     */
    check(
        `模板可展开且无残留占位符（${tpl.slice(-14)}）`,
        out.includes("/200x200") && !out.includes("{")
    );
    /* 查询串必须保留：播放列表模板带 ?l=（目录语言参数） */
    if (tpl.includes("?")) {
        check(`查询串保留（${tpl.slice(-14)}）`, out.includes("?"), out);
    }
}

/*
 * 三份实现必须逐字一致：视图（art.ejs）、后端 artworkAt，以及它们在本卡片里的产物。
 * 之所以要比对：result-item.ejs 只能自己 include art.ejs（EJS 的 include 只单向可见），
 * 后端流式接口又必须给出同样大小的图 —— 规则漂移的表现是"某处封面变空白"，无任何报错。
 */
const serverArt = (await import("../dist/ampmusic.js")).artworkAt;
for (const tpl of TEMPLATE_SHAPES) {
    const fromItem = (await render({ ...nasty, artwork: tpl })).match(/<img src="([^"]+)"/)[1];
    check(
        `视图渲染与服务端 artworkAt 一致（${tpl.slice(-14)}）`,
        fromItem === serverArt(tpl, 200)
    );
}
const m = nastyHtml.match(/data-meta='([^']*)'/);
check("下载按钮带 data-meta", Boolean(m));
if (m) {
    try {
        /* 浏览器读属性时已经把 HTML 实体解码回原字符，测试里要手动做同一步，
           否则会把正确的实体编码误判成 bug。 */
        const parsed = JSON.parse(
            m[1].replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&")
        );
        check("data-meta 是合法 JSON", parsed.title === nasty.name && parsed.artistName === "O'Hara");
        check("data-meta 保留了时长", parsed.durationMs === 213000);
    } catch (e) {
        check(`data-meta 可解析（${e.message}）`, false);
    }
}

/*
 * 老任务（没有 meta）的显示降级。
 *
 * JobMeta 是后加的字段，历史任务记录里没有标题/艺人/封面。
 * 早先的降级是把整条 URL 当标题，于是整页变成一堆 %E5%BB%BA 编码的链接。
 * 这里断言降级结果不含百分号编码、也不把裸 URL 铺在标题位上。
 */
const LEGACY_URL = "https://music.apple.com/cn/album/%E5%91%A8%E6%9D%B0%E4%BC%A6-muliebritty/677907037";
const rowTplPath = fileURLToPath(new URL("partials/task-row.ejs", new URL("../views/", import.meta.url)));
const legacyRow = await ejs.render(
    fs.readFileSync(rowTplPath, "utf8"),
    {
        j: {
            id: 101, status: "done", codec: "alac", url: LEGACY_URL,
            createdAt: Date.now() - 86400000, error: null, tracks: [], options: {}, region: null,
            progress: { done: 1, total: 1, currentPct: 0, pct: 100, title: "", spec: "", rate: "", elapsed: "", finished: true }
        },
        progress: { done: 1, total: 1, currentPct: 0, pct: 100, title: "", spec: "", rate: "", elapsed: "", finished: true },
        selected: null,
        statusText: { done: "完成" },
        art: app.locals.art,
        linkLabel: app.locals.linkLabel
    },
    { filename: rowTplPath, root: viewsDir }
);
const legacyTitle = (legacyRow.match(/<span class="qrow-title"[^>]*>([^<]*)</) || [])[1] || "";
check("老任务标题不含百分号编码", !/%E[0-9A-Fa-f]{2}/.test(legacyTitle), `实际："${legacyTitle}"`);
check("老任务标题不是裸 URL", !legacyTitle.startsWith("http"), `实际："${legacyTitle}"`);
check("老任务仍给出可读的名字", /周杰伦|677907037/.test(legacyTitle), `实际："${legacyTitle}"`);
const realTpl = "https://is1-ssl.mzstatic.com/image/thumb/Music126/v4/aa/bb/x.rgb.jpg/{w}x{h}{f}";
check(
    "mzstatic 真实模板可展开",
    (await render({ ...nasty, artwork: realTpl })).includes("200x200bb.jpg")
);

/* 4. 引擎封顶低于 Apple 能力时要标 capped 并给出说明 */
const capped = await render({ ...nasty, formats: [{ codec: "alac", detail: "24-bit/96 kHz", hiRes: true, lossless: true, atmos: false, sampleRate: 96000, label: "l" }] }, false, { alacMaxHz: 48000 });
check("超封顶时芯片带 capped 类", /q-chip[^"]*\bcapped\b/.test(capped));
check("超封顶时给出文字说明", capped.includes("alac-max"));
const withinCeiling = await render({ ...nasty, formats: [{ codec: "alac", detail: "24-bit/48 kHz", hiRes: false, lossless: true, atmos: false, sampleRate: 48000, label: "l" }] }, false, { alacMaxHz: 96000 });
check("未超封顶时不带 capped 类", !/\bq-chip[^"]*\bcapped\b/.test(withinCeiling));


/*
 * 忙碌态的回归护栏。
 *
 * 这几条都对应**已经踩过**的坑，不是假想的：
 *   a. 转圈用绝对定位叠在按钮中间。如果换成作为 flex 项插进去，
 *      按钮会被撑高，按下的一瞬间整行往下跳。
 *   b. aria-busy 不只用在按钮上 —— 搜索结果的骨架容器也带它，
 *      转圈规则必须限定在控件上，否则骨架条会被隐掉。
 *   c. 父级 color 被设成 transparent 来藏文字，转圈的边框不能再取
 *      currentColor，否则圈跟着透明，看起来像没反应。
 *   d. busy() 会设 disabled，而 disabled 会把按钮压暗 —— 必须显式恢复，
 *      否则"正在处理"看起来和"不可用"一样。
 */
check("忙碌转圈是绝对定位（不参与 flex 布局，不会撑高按钮）",
    /:is\(button, a, \[role="button"\]\)\[aria-busy="true"\]::before\s*\{[^}]*position:\s*absolute/.test(css));

check("忙碌转圈不取 currentColor（父级文字已透明）",
    /:is\(button, a, \[role="button"\]\)\[aria-busy="true"\]::before\s*\{[^}]*border:\s*2px solid var\(--fg\)/.test(css));

check("忙碌样式只作用于控件，不作用于容器",
    !/^\[aria-busy="true"\]::before/m.test(css));

check("忙碌按钮不被 disabled 压暗",
    /button\[aria-busy="true"\]:disabled/.test(css));

const appjs = fs.readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
check("app.js 有统一的 busy() 入口", /function busy\(btn\)/.test(appjs));
check("busy() 同时设 disabled 与 aria-busy",
    /function busy\(btn\)[\s\S]{0,300}disabled = true[\s\S]{0,300}aria-busy/.test(appjs));
check("下载按钮走 busy() 而不是改写 textContent",
    /const done = busy\(btn\);/.test(appjs) && !/btn\.textContent = "加入中…"/.test(appjs));

/*
 * 样式一致性守卫。
 *
 * 这几条对应的是**已经实际发生**的粗糙来源，不是风格洁癖：
 *   a. `var(--muted)` 从未定义 —— 浏览器静默丢弃整条声明，10 处"次要文字"
 *      于是全部退回正文色，层级消失。页面上没有任何报错。
 *   b. 字号绕过标度写死（9/10/11/15px）—— 同一界面出现多种字号，
 *      正是"看起来没收敛"的直接来源。
 *   c. 字体声明了 "Inter" 却从未 @font-face —— 全站渲染的是系统回退字体，
 *      设计按 Inter 的字宽调，实际字形却是别的。
 */
const definedTokens = new Set([...css.matchAll(/(--[a-z0-9-]+)\s*:/gi)].map((m) => m[1]));
const usedTokens = new Set([...css.matchAll(/var\(\s*(--[a-z0-9-]+)/gi)].map((m) => m[1]));
const undefinedTokens = [...usedTokens].filter((t) => !definedTokens.has(t));
check("app.css 里没有引用未定义的 token", undefinedTokens.length === 0, `未定义: ${undefinedTokens.join(", ")}`);

const hardcodedFonts = [...css.matchAll(/font-size:\s*[0-9.]+px/gi)].map((m) => m[0]);
check("字号全部走 --text-* 标度", hardcodedFonts.length === 0, `硬编码: ${hardcodedFonts.join(", ")}`);

check("Inter 有对应的 @font-face", /@font-face\s*\{[^}]*font-family:\s*"Inter"/.test(css));
check("JetBrains Mono 有对应的 @font-face", /@font-face\s*\{[^}]*font-family:\s*"JetBrains Mono"/.test(css));
check("字体用 swap 不阻塞首屏", /font-display:\s*swap/.test(css));

const fontsDir = new URL("../public/fonts/", import.meta.url);
for (const f of ["inter-latin.woff2", "jetbrains-mono-latin.woff2"]) {
    check(`自托管字体存在：${f}`, fs.existsSync(new URL(f, fontsDir)));
}

/*
 * 下载面板：规格与可点性。
 *
 * 这几条对应的是用户实际报的四个问题：
 *   1. 三个编码全写「未标注」—— traits 没有位深/采样率，占位必须能表达"待补齐"
 *   2. 播放按钮被面板盖住点不到 —— 模板上要能定位到它，CSS 另有守卫
 *   3. 面板行被 .dl 的 column 排成两行 —— 每个编码占 50px，盖掉 91% 封面
 *   4. 规格串太长会被截成 `24-bit…` —— 必须用 short
 */
const panel = await render({ ...album, type: "song", url: "https://music.apple.com/cn/song/x/1",
    enhancedHls: "https://aod.example/x.m3u8" }, false, {});
check("卡片带 data-hls（面板取真实规格时的兜底）", panel.includes('data-hls="https://aod.example/x.m3u8"'));
check("卡片带 data-specs 初始标记", panel.includes('data-specs="0"'));
check("每个规格位带 data-spec（客户端按它回填）", panel.includes('data-spec="alac"'));
check("不再出现「未标注」这种无信息占位", !panel.includes("未标注"));
check("单曲未取到规格时写「读取中」，而不是编一个数字", panel.includes("读取中"));
check("面板编码用短名（ALAC/Atmos/AAC），把宽度留给规格", panel.includes(">ALAC<") && !panel.includes(">ALAC 无损<"));

/*
 * 下载面板与播放按钮的结构性守卫。
 *
 * 这三条都是**已经发生过**的回归，而且都不会报错、只是"看起来不对"：
 *   a. `.dl` 的基础规则是 column，面板行不显式写 row 就会竖排成两行，
 *      每个编码 50px，三个把 165px 的封面盖掉 91%。
 *   b. 全局 `button { min-height: 36px }` 会把 30px 的播放按钮撑成 30x36 椭圆，
 *      border-radius: 50% 于是画成胶囊。
 *   c. 播放按钮与面板同层（都 z-index: 2）时被压住，elementFromPoint 命中的是
 *      下载行 —— 点了没反应，用户报的正是这个。
 */
const panelRule = (css.match(/\.art-panel \.dl\s*\{([\s\S]*?)\n\}/) || ["", ""])[1];
check("面板行显式横向排布（否则继承 .dl 的 column，竖成两行）",
    /flex-direction:\s*row/.test(panelRule));
check("播放按钮清掉全局 min-height（否则 30x36 是椭圆）",
    minHeightCleared(css));
check("播放按钮层级高于下载面板",
    pvZIndex(css) > panelZIndex(css));

function pvBlock(css) {
    return (css.match(/\.chart-art \.pv,\s*\n\.cover-art \.pv\s*\{([\s\S]*?)\n\}/) || ["", ""])[1];
}
function minHeightCleared(css) {
    return /min-height:\s*0/.test(pvBlock(css));
}
function pvZIndex(css) {
    const m = pvBlock(css).match(/z-index:\s*(\d+)/);
    return m ? Number(m[1]) : 0;
}
function panelZIndex(css) {
    const m = (css.match(/\.art-panel \{([\s\S]*?)\n\}/) || ["", ""])[1].match(/z-index:\s*(\d+)/);
    return m ? Number(m[1]) : 0;
}

console.log(failures === 0 ? "\n全部通过" : `\n${failures} 项失败`);
process.exit(failures === 0 ? 0 : 1);
