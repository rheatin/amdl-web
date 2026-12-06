/*
 * CSS 一致性杠杆。
 *
 * 目标不是"符合某种风格指南"，而是找出**真实的粗糙来源**：
 *   1. var(--x) 指向不存在的 token —— 浏览器静默丢弃整条声明，
 *      表现为"某处颜色/间距没生效"，肉眼极难定位。
 *   2. 绕过字号标度的硬编码 px —— 同一个界面出现 9/10/11/13/15px，
 *      正是"看起来没收敛"的直接原因。
 *   3. 同一选择器被定义多次且属性冲突 —— 后写的赢，但读者会以为先写的生效。
 *   4. :root 之外硬编码颜色 —— 换配色时漏掉的地方。
 *
 * 用法：node test/css-lint.mjs [file...]
 * 默认检查 app.css 与 design.css（存在时）。token 定义跨文件合并：
 * 主题层引用基础层的 token 是正常结构，不是未定义。
 */
import fs from "node:fs";

import { fileURLToPath } from "node:url";
const here = (name) => fileURLToPath(new URL("../public/" + name, import.meta.url));
const args = process.argv.slice(2);
const files = args.length
    ? args
    : ["app.css", "design.css"].map(here).filter((f) => fs.existsSync(f));

const strip = (css) => css.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "));

/* 所有文件里定义过的自定义属性（跨文件合并） */
const defined = new Set();
for (const file of files) {
    for (const m of strip(fs.readFileSync(file, "utf8")).matchAll(/(--[a-z0-9-]+)\s*:/gi)) defined.add(m[1]);
}

/* 只抹掉 @media 的外壳，保留内部规则（规则按选择器归并时用） */
function blankMedia(text) {
    let out = text;
    const open = /@media[^{]*\{/g;
    let m;
    while ((m = open.exec(out))) {
        let depth = 0;
        let i = m.index + m[0].length - 1;
        for (; i < out.length; i++) {
            if (out[i] === "{") depth++;
            else if (out[i] === "}") {
                depth--;
                if (depth === 0) break;
            }
        }
        const inner = out.slice(m.index, i + 1);
        out = out.slice(0, m.index) + inner.replace(/[^\n]/g, " ") + out.slice(i + 1);
        open.lastIndex = m.index;
    }
    return out;
}

let failed = 0;
const p = (t) => console.log(t);

for (const file of files) {
    const css = fs.readFileSync(file, "utf8");
    const stripped = strip(css);
    const lineOf = (idx) => stripped.slice(0, idx).split("\n").length;

    /* ---------- 1. 未定义的引用 ---------- */
    const badRefs = [];
    for (const m of stripped.matchAll(/var\(\s*(--[a-z0-9-]+)/gi)) {
        if (!defined.has(m[1])) badRefs.push({ token: m[1], line: lineOf(m.index) });
    }
    const badRefsUniq = [...new Map(badRefs.map((b) => [b.token, b])).values()];

    /* ---------- 2. 硬编码字号 ---------- */
    const rawFonts = [];
    for (const m of stripped.matchAll(/font-size:\s*([0-9.]+px)/gi)) {
        rawFonts.push({ size: m[1], line: lineOf(m.index) });
    }

    /* ---------- 3. 同一选择器重复定义 ---------- */
    const flat = blankMedia(stripped);
    const ruleRe = /([^{}]+)\{([^{}]*)\}/g;
    const bySel = new Map();
    let rm;
    while ((rm = ruleRe.exec(flat))) {
        const lead = rm[1].search(/\S/);
        if (lead === -1) continue;
        const sel = rm[1].trim().replace(/\s+/g, " ");
        if (!sel || sel.startsWith("@") || sel.includes("%")) continue;
        /* keyframes 里的 from/to 是独立作用域，不是同一选择器 */
        if (sel === "to" || sel === "from") continue;
        const props = rm[2].split(";").map((x) => x.split(":")[0].trim()).filter(Boolean);
        /*
         * 行号从选择器的第一个非空白字符算起。注释被抹成空白后，匹配起点可能
         * 落在它前面很多行，按 rm.index 算会把真实位置报早十几行。
         */
        const line = lineOf(rm.index + lead);
        if (!bySel.has(sel)) bySel.set(sel, []);
        bySel.get(sel).push({ props, line });
    }
    /*
     * 后置覆盖层是刻意的架构：第 11 节（交互）与第 12 节（布局）必须压过前面
     * 各页面的零散规则，否则要回去改几十处旧规则。这些重复不是漂移，是设计。
     * 覆盖层起点之后的重复单独计数，不当作问题列出。
     */
    const overrideMarker = css.indexOf("12. 安静的画布");
    const overrideLine = overrideMarker === -1 ? Infinity : lineOf(overrideMarker);
    const dupes = [];
    let overrideDupes = 0;
    for (const [sel, defs] of bySel) {
        if (defs.length < 2) continue;
        const seen = new Map();
        for (const d of defs) {
            for (const prop of d.props) {
                if (seen.has(prop)) {
                    if (d.line >= overrideLine) overrideDupes++;
                    else dupes.push({ sel, prop, first: seen.get(prop), later: d.line });
                } else {
                    seen.set(prop, d.line);
                }
            }
        }
    }

    /* ---------- 4. :root 之外的颜色字面量 ---------- */
    const rootAt = stripped.indexOf(":root");
    const rootEnd = rootAt === -1 ? -1 : stripped.indexOf("}", rootAt);
    const rawColors = [];
    for (const m of stripped.matchAll(/#[0-9a-f]{3,8}\b|rgba?\([^)]*\)/gi)) {
        if (m.index < rootEnd) continue;
        rawColors.push({ value: m[0], line: lineOf(m.index) });
    }

    /* ---------- 报告 ---------- */
    const rel = file.replace(/^.*[\\/]public[\\/]/, "");
    p(`\n=== ${rel} ===`);
    p(`token 定义 ${defined.size} 个（跨文件），引用未定义 ${badRefsUniq.length} 个`);
    for (const b of badRefsUniq) p(`  未定义: var(${b.token})  @line ${b.line}`);

    p(`\n硬编码字号 ${rawFonts.length} 处（应全部走 --text-*）`);
    const bySize = {};
    for (const f of rawFonts) (bySize[f.size] ??= []).push(f.line);
    for (const [size, ls] of Object.entries(bySize).sort((a, b) => parseFloat(a[0]) - parseFloat(b[0])))
        p(`  ${size.padEnd(5)} × ${String(ls.length).padStart(2)}  @${ls.join(", ")}`);

    p(`\n重复定义且属性冲突 ${dupes.length} 处（另有 ${overrideDupes} 处属于后置覆盖层，预期）`);
    for (const d of dupes.slice(0, 15)) p(`  ${d.sel}  { ${d.prop} }  @${d.first} → @${d.later}`);

    p(`\n:root 之外的颜色字面量 ${rawColors.length} 处`);
    const byColor = {};
    for (const c of rawColors) (byColor[c.value] ??= []).push(c.line);
    for (const [value, ls] of Object.entries(byColor).sort((a, b) => b[1].length - a[1].length).slice(0, 12))
        p(`  ${value.padEnd(28)} × ${String(ls.length).padStart(2)}  @${ls.slice(0, 6).join(", ")}${ls.length > 6 ? "…" : ""}`);

    failed += badRefsUniq.length;
}

p("");
process.exit(failed ? 1 : 0);
