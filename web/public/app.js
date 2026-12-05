/*
 * amdl-web 前端脚本 —— 共享层：请求封装、提示、操作委托。
 *
 * 本文件在**每个页面**都加载，所以只放真正跨页面的东西；
 * 工作台自己的逻辑（页签筛选、选中联动、进度条推进）见 workbench.js。
 */

/* ---- 请求封装 -------------------------------------------------------- */

async function postJson(url, body) {
    const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body || {})
    });
    let data = null;
    try {
        data = await res.json();
    } catch {
        /* 空响应体 */
    }
    if (!res.ok) throw new Error((data && data.error) || `HTTP ${res.status}`);
    return data;
}

/**
 * GET 版：和 postJson 一样，非 2xx 抛错并带上服务端的 error 文案。
 * 走同一条封装是为了错误处理只有一处 —— 少写一层 try/catch 就少一处静默失败。
 */
async function getJson(url) {
    const res = await fetch(url, { headers: { accept: "application/json" } });
    let data = null;
    try {
        data = await res.json();
    } catch {
        /* 空响应体 */
    }
    if (!res.ok) throw new Error((data && data.error) || `HTTP ${res.status}`);
    return data;
}

async function delJson(url) {
    const res = await fetch(url, { method: "DELETE" });
    let data = null;
    try {
        data = await res.json();
    } catch {
        /* 空响应体 */
    }
    if (!res.ok) throw new Error((data && data.error) || `HTTP ${res.status}`);
    return data;
}

/**
 * 把按钮切到"正在忙"。
 *
 * 同时设置 disabled 与 aria-busy：前者阻止重复点击，后者驱动 CSS 的转圈
 * 与无障碍播报（屏幕阅读器会念"忙碌"）。
 *
 * @returns 复原函数，调用即恢复原状
 */
function busy(btn) {
    if (!btn) return () => {};
    btn.disabled = true;
    btn.setAttribute("aria-busy", "true");
    return () => {
        btn.disabled = false;
        btn.removeAttribute("aria-busy");
    };
}

/* ---- 提示 ------------------------------------------------------------ */

/**
 * 提示条。kind 决定配色：成功与失败必须一眼能分开。
 * 落点优先级：浮层 toast → 页面内的消息区（工作台/搜索页各有一个）。
 */
function toast(msg, kind) {
    const el =
        document.getElementById("toast") ||
        document.getElementById("enqueue-msg") ||
        document.getElementById("search-msg");
    if (!el) return;
    el.textContent = msg;
    if (el.classList.contains("toast")) {
        el.classList.add("show");
        el.classList.toggle("ok", kind === "ok");
        el.classList.toggle("err", kind === "err");
        clearTimeout(toast._t);
        toast._t = setTimeout(() => el.classList.remove("show"), 5000);
    } else {
        // 页面内的消息区：用 warn/err/ok 三个类着色，不占用浮层
        el.classList.remove("ok", "warn", "err");
        if (kind) el.classList.add(kind);
        setTimeout(() => {
            if (el.textContent === msg) {
                el.textContent = "";
                el.classList.remove("ok", "warn", "err");
            }
        }, 6000);
    }
}

/**
 * 工作台/任务页的整页刷新只做一次。
 * 「取消」的回调与 SSE 的终态事件都会想刷新页面（把服务端渲染的行换成终态行），
 * 两边各刷一次会白闪一下，甚至把提示冲掉。
 */
let pageReloading = false;
function reloadJobsPage(delay) {
    if (pageReloading) return;
    pageReloading = true;
    setTimeout(() => location.reload(), delay || 0);
}

/* ---- 队列行的操作（取消 / 重试 / 删除 / 清空）------------------------ */

/*
 * 用事件委托而不是逐行绑定：队列行会被 SSE 刷新整块替换，
 * 逐个绑定的话每次刷新后按钮就失效了。
 * 同时要在行上 stopPropagation —— 点操作按钮不应该顺便切换选中。
 */
document.addEventListener("click", async (ev) => {
    const t = ev.target instanceof Element ? ev.target : null;
    if (!t) return;

    const cancel = t.closest("[data-cancel]");
    if (cancel) {
        ev.stopPropagation();
        const id = cancel.getAttribute("data-cancel");
        const done = busy(cancel);
        try {
            await postJson(`/api/jobs/${id}/cancel`, {});
            toast(`任务 #${id} 已取消`, "ok");
            reloadJobsPage(500);
        } catch (err) {
            done();
            toast(`取消失败：${err.message}`, "err");
        }
        return;
    }

    const retry = t.closest("[data-retry]");
    if (retry) {
        ev.stopPropagation();
        const id = retry.getAttribute("data-retry");
        const done = busy(retry);
        try {
            const { job } = await postJson(`/api/jobs/${id}/retry`);
            toast(`已重试为任务 #${job.id}`, "ok");
            setTimeout(() => { location.href = `/jobs?job=${job.id}`; }, 600);
        } catch (err) {
            done();
            toast(`重试失败：${err.message}`, "err");
        }
        return;
    }

    const del = t.closest("[data-del]");
    if (del) {
        ev.stopPropagation();
        const id = del.getAttribute("data-del");
        if (!confirm(`删除任务 #${id} 的记录？\n\n只删记录，已经下载的文件不会动。`)) return;
        const done = busy(del);
        try {
            await delJson(`/api/jobs/${id}`);
            toast(`任务 #${id} 的记录已删除`, "ok");
            reloadJobsPage(300);
        } catch (err) {
            done();
            toast(`删除失败：${err.message}`, "err");
        }
        return;
    }

    const clear = t.closest("[data-clear-finished]");
    if (clear) {
        ev.stopPropagation();
        if (!confirm("清空所有已结束的任务记录？\n\n只删记录，已经下载的文件不会动。")) return;
        try {
            const data = await postJson("/api/jobs/clear-finished", {});
            toast(`已清空 ${data && typeof data.removed === "number" ? data.removed : ""} 条记录`, "ok");
            reloadJobsPage(300);
        } catch (err) {
            toast(`清空失败：${err.message}`, "err");
        }
    }
});

/* ---- 搜索结果：一键下载（带着当前搜索的商店一起建任务）---- */

/*
 * 用**事件委托**而不是给每个按钮绑定：
 * 搜索结果是流式逐条插进 DOM 的（见 search.js），页面加载那一刻按钮还不存在，
 * 逐个绑定必然漏掉全部结果。
 *
 * 事件挂在 document 上、只处理 button.dl，所以不会和工作台队列行的
 * [data-cancel] / [data-retry] / [data-del] 冲突 —— 那些按钮不带 .dl 类。
 */
document.addEventListener("click", async (ev) => {
    const t = ev.target instanceof Element ? ev.target : null;
    const btn = t ? t.closest("button.dl") : null;
    if (!btn || btn.disabled) return;

    const url = btn.getAttribute("data-url");
    if (!url) return;
    const codec = btn.getAttribute("data-codec") || "alac";
    const region = (btn.getAttribute("data-region") || "").trim();

    /*
     * 忙碌态交给 busy()：它管 disabled + aria-busy，转圈与文字隐藏都在 CSS 里。
     * 不要在这里再改 textContent —— 那会让按钮宽度随文案变化而跳动。
     */
    const done = busy(btn);
    try {
        const body = { url, codec };
        /*
         * 结果链接本来就带该商店的地区段，服务端会判定「与链接一致」——
         * 带 region 只是把用户的意图一并记录下来（含自动匹配的判定依据）。
         */
        if (region) body.region = region;
        /*
         * 卡片上的标题/艺人/封面/时长/曲目数一并交给服务端存进任务记录。
         * 不带的话任务列表里只有一条裸 URL（历史任务就是这样）。
 */
        const metaRaw = btn.getAttribute("data-meta");
        if (metaRaw) {
            try {
                body.meta = JSON.parse(metaRaw);
            } catch {
                /* 元数据只是展示用，解析失败不该挡住建任务 */
            }
        }

        const { job } = await postJson("/api/jobs", body);
        toast(`已加入队列：#${job.id}`, "ok");
        // 跳到工作台并选中这条：用户能立刻看到它开始跑
        setTimeout(() => { location.href = `/?job=${job.id}`; }, 600);
    } catch (err) {
        done();
        toast(`加入失败：${err.message}`, "err");
    }
});

/* ---- 卡片 → 详情页 ---------------------------------------------------- */

/*
 * 点封面卡或榜单卡进入详情页。
 *
 * 用事件委托（卡片是流式插入的）。以下三种情况不跳转：
 *   · 点的是按钮（下载、取消……）—— 那些有自己的处理
 *   · 点的是链接（任务编号）
 *   · 点的是 .why（说明气泡）
 *
 * `data-item-kind` / `data-item-id` 由模板写在卡片上；只有"有详情页意义"的
 * 类型（专辑/播放列表/单曲/MV）才会带，艺人卡暂不带（没有艺人详情页）。
 */
document.addEventListener("click", (ev) => {
    const t = ev.target instanceof Element ? ev.target : null;
    if (!t) return;
    if (t.closest("button, a, .why")) return;
    const card = t.closest("[data-item-id]");
    if (!card) return;
    const kind = card.getAttribute("data-item-kind") || "album";
    const id = card.getAttribute("data-item-id");
    if (!id) return;
    const region = card.getAttribute("data-region") || "";
    location.href = `/item?kind=${encodeURIComponent(kind)}&id=${encodeURIComponent(id)}${region ? `&region=${encodeURIComponent(region)}` : ""}`;
});

/* ---- 登录页首次运行：创建管理员 -------------------------------------- */

const setupForm = document.getElementById("setup-form");
if (setupForm) {
    setupForm.addEventListener("submit", async (ev) => {
        ev.preventDefault();
        const username = setupForm.elements.username.value.trim();
        const password = setupForm.elements.password.value;
        const btn = setupForm.querySelector("button");
        btn.disabled = true;
        try {
            await postJson("/api/setup", { username, password });
            location.href = "/";
        } catch (err) {
            toast(`创建失败：${err.message}`, "err");
            btn.disabled = false;
        }
    });
}

/* ---- 下载面板的真实音质 --------------------------------------------- */

/*
 * 搜索结果只带目录的 audioTraits —— 它能准确判断"有没有 Hi-Res / Atmos"，
 * 但**不带位深与采样率**，所以面板上每个编码都写着「未标注」。
 * 精确数字只写在 master playlist 里，必须按需去取。
 *
 * 取数时机是**面板展开时**，不是页面加载时：26 条结果逐条问 wrapper 要 24 秒，
 * 那正是搜索曾经慢到不可用的原因。用户真正要比较规格时，才为那张卡付一次代价。
 * 服务端 formatsFromCatalog 自带 10 分钟缓存，来回悬停同一张卡不会反复打 wrapper。
 *
 * 为什么用 pointerover 委托而不是给每张卡绑定：卡片是流式逐条插进 DOM 的，
 * 绑定那一刻后到的卡片还不存在（试过，晚到的卡永远没有规格）。
 */
/*
 * 把一条变体归到面板上的哪个按钮。
 * **必须与 views/partials/result-item.ejs 里 byCodec 的归类一致** ——
 * 那边决定渲染哪些按钮，这边决定回填哪一行；两处不一致会出现"按钮在、数字不填"。
 */
const SPEC_KEY = (f) =>
    f.atmos ? "atmos" : f.codec === "alac" ? "alac" : f.codec === "aac" || f.codec === "he-aac" ? "aac" : null;

async function fillCardSpecs(card) {
    if (!card || (card.dataset.specs !== "0" && card.dataset.specs !== "queued")) return;
    /* 专辑/艺人的"音质"是逐曲不同的，单条记录给不出一个诚实的数字 —— 跳过 */
    if (card.dataset.type !== "song") {
        card.dataset.specs = "skip";
        return;
    }
    card.dataset.specs = "1";
    const id = card.dataset.id || "";
    const hls = card.dataset.hls || "";
    if (!/^\d+$/.test(id)) return;

    try {
        const data = await getJson(
            `/api/format?id=${encodeURIComponent(id)}&hls=${encodeURIComponent(hls)}`
        );
        const byCodec = {};
        for (const f of data.formats || []) {
            const key = SPEC_KEY(f);
            if (key && !byCodec[key]) byCodec[key] = f;
        }
        for (const btn of card.querySelectorAll(".dl[data-codec]")) {
            const key = btn.dataset.codec;
            if (key === "mv") continue;
            const spec = btn.querySelector("[data-spec]");
            if (!spec) continue;
            const f = byCodec[key];
            /*
             * 用 short 而不是 detail：面板一行只有约 140px，`24-bit/44.1 kHz · 2ch`
             * 会被 ellipsis 截成 `24-bit…` —— 等于没给。short 是 `24/44.1k`。
             */
            const text = f ? f.short || f.detail : "";
            if (text && text !== "未标注") spec.textContent = text;
            else if (!f) spec.textContent = "—";
            if (f && f.label) btn.title = f.label;
        }
    } catch {
        /* 音质是附加信息，取不到不该炸页面；把占位换成"—"，别留一个假的"读取中" */
        for (const spec of card.querySelectorAll("[data-spec]")) {
            if (spec.textContent === "读取中") spec.textContent = "—";
        }
    }
}

/*
 * 防抖 + 并发闸门。
 *
 * 直接把 pointerover 接上去有个实际问题：鼠标从一排 26 张卡片上扫过时，
 * 每进入一张就发一次请求，而每张在 wrapper 上要花约 1 秒 ——
 * 一次扫视就能把 wrapper 的并发占满，把真正要下载的任务挤慢。
 *
 * 两道闸：
 *   · 悬停满 180ms 才真的去取（比面板 140ms 的展开延迟略长：
 *     面板已经露出来了，说明用户确实停在这张卡上）
 *   · 同时在飞的请求最多 2 个
 */
const SPEC_MAX_INFLIGHT = 2;
let specInflight = 0;
const specQueue = [];
const specTimers = new WeakMap();

function pumpSpecs() {
    while (specInflight < SPEC_MAX_INFLIGHT && specQueue.length > 0) {
        const card = specQueue.shift();
        specInflight++;
        fillCardSpecs(card).finally(() => {
            specInflight--;
            pumpSpecs();
        });
    }
}

function scheduleSpecs(card) {
    if (!card || card.dataset.specs !== "0" || specTimers.has(card)) return;
    const timer = setTimeout(() => {
        specTimers.delete(card);
        if (card.dataset.specs !== "0") return;
        /* 先占位，避免同一张卡在排队期间被重复排入 */
        card.dataset.specs = "queued";
        specQueue.push(card);
        pumpSpecs();
    }, 180);
    specTimers.set(card, timer);
}

function cancelSpecs(card) {
    const timer = specTimers.get(card);
    if (timer) {
        clearTimeout(timer);
        specTimers.delete(card);
    }
}

document.addEventListener(
    "pointerover",
    (ev) => {
        const t = ev.target instanceof Element ? ev.target : null;
        const card = t ? t.closest(".cover-card") : null;
        if (card) scheduleSpecs(card);
    },
    { passive: true }
);

document.addEventListener(
    "pointerout",
    (ev) => {
        const t = ev.target instanceof Element ? ev.target : null;
        const card = t ? t.closest(".cover-card") : null;
        /* 只在指针真的离开这张卡时取消（子元素之间移动不算） */
        if (card && !card.contains(ev.relatedTarget)) cancelSpecs(card);
    },
    { passive: true }
);

/* 键盘 Tab 到卡片内按钮时同样要补齐（触屏走 .open，点击由下方委托处理） */
document.addEventListener("focusin", (ev) => {
    const t = ev.target instanceof Element ? ev.target : null;
    const card = t ? t.closest(".cover-card") : null;
    if (card) void fillCardSpecs(card);
});

/* 触屏没有 hover：点开面板（.open）时补一次 */
document.addEventListener("click", (ev) => {
    const t = ev.target instanceof Element ? ev.target : null;
    const card = t ? t.closest(".cover-card") : null;
    if (card) void fillCardSpecs(card);
});
