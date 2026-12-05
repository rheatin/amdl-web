/**
 * Apple 封面模板展开 —— **唯一**的服务端实现。
 *
 * ## 为什么单独一个文件
 *
 * 同一条规则以前抄了两份（ampmusic.ts 与 index.ts），靠一条单测逐字比对来防漂移。
 * 漂移的代价很隐蔽：某处封面变成空图，而 `<img>` 加载失败**不产生任何报错**。
 * 现在两份合一，只剩浏览器那份还需要手抄（见 public/catalog-ui.js）。
 *
 * ## 规则
 *
 * 模板形如 `.../{w}x{h}{crop}.{ext}`，`{w}` / `{h}` 是尺寸占位。实测遇到的尾巴：
 *
 *   `{f}`           → Apple 的"格式"占位，换成 bb.jpg
 *   `bb.jpg`        → 标准裁切
 *   `.jpg`          → 只有扩展名
 *   `SC.DN01.jpg`   → 播放列表的裁切
 *   `mv.jpg`        → MV
 *   `AM.PDCXS19.jpg`→ **个性化歌单**（`/gen/` 路径下），带颜色参数与签名
 *
 * 早先的做法是「从 `{w}` 起吃掉整段尾巴，换成 `200x200bb.jpg`」。对前五种都有效，
 * 但对 `/gen/` 那种**会 404**：该路径下的 URL 带 `signature`/`vkey` 参数，
 * 服务端只认原样的裁切串（实测 `200x200bb.jpg` → 404，`200x200AM.PDCXS19.jpg` → 200）。
 *
 * 所以现在**只替换占位符本身**，尾巴原样保留。查询串也自然不受影响。
 */
export function artworkAt(template: string, size: number, format: "jpg" | "webp" = "jpg"): string {
    if (!template) return "";
    if (!template.includes("{w}")) return template;

    let url = template.replace("{w}", String(size)).replace("{h}", String(size));

    /* `{f}` 是"格式"占位，补成标准裁切 */
    url = url.replace("{f}", `bb.${format}`);

    /*
     * 模板到 `{h}` 就结束（`.../{w}x{h}`）时，展开后是 `.../200x200`，
     * 还缺裁切与扩展名 —— 补上默认值。
     * 用 lookahead 限定「紧跟 ? 或字符串末尾」，避免误伤 `200x200bb.jpg` 这类已完整的。
     */
    url = url.replace(/(\d+x\d+)(?=\?|$)/, `$1bb.${format}`);

    return url;
}

/**
 * 同一条封面的多倍率候选串，给 `<img srcset>` 用。
 *
 * ## 为什么需要它
 *
 * 卡片的显示宽度由布局决定（约 178 CSS px），而图源一直是固定一档 200px。
 * 在 2x 屏上，178 CSS px 要占 356 个设备像素，却只有 200 个图源像素可用
 * —— 每个设备像素分到 0.56 个图源像素，**必然发虚**。实测发现页 179 张图里
 * 有 120 张属于这种情况。
 *
 * ## 为什么不是"直接把尺寸调大"
 *
 * 调大对 1x 屏是纯浪费：同样 178px 的卡片会去下 600px 的图（约 140KB vs 21KB）。
 * 用 `x` 描述符让**浏览器**按屏幕密度自己挑：
 *   1x → 200px（与改动前完全一致，没有回归）
 *   2x → 400px（清晰）
 *   3x → 600px（高分屏也够）
 *
 * 用 `x` 而不是 `w` 描述符，就不必再写 `sizes` —— 后者一旦与实际布局不符，
 * 浏览器会选错档，反而比没有 srcset 更糊。
 */
export function artworkSrcset(template: string, base: number, scales: number[] = [1, 2, 3]): string {
    if (!template || !template.includes("{w}")) return "";
    return scales
        .map((s) => `${artworkAt(template, base * s)} ${s}x`)
        .join(", ");
}
