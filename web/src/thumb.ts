import { spawn } from "node:child_process";
import fs from "node:fs";

/**
 * 把封面缩到指定宽度，返回 JPEG 字节。
 *
 * ## 为什么用 ffmpeg 而不是 sharp
 *
 * 容器里**已经有** ffmpeg（Dockerfile 第 61 行装的静态包，给 ripper 转码用）。
 * 引入 sharp 等于为一张缩略图再加一个原生模块（十几 MB，还要匹配 libc 版本），
 * 而这张图只是一次性缩放。用已有的二进制是最小改动。
 *
 * ## 为什么不落盘缓存
 *
 * 封面是只读产物，缓存文件会带来失效与清理问题（用户删了专辑，缓存还在）。
 * 400px 的缩放约几十毫秒，而省下的传输是 4MB → 40KB 量级，
 * 每次重算完全划算。需要更快时再加 Cache-Control，浏览器侧已经缓存了。
 */
export function thumbCover(
    file: string,
    width: number,
    cb: (err: Error | null, buf?: Buffer, mime?: string) => void
): void {
    /* 只处理 JPEG：ffmpeg 对 png 也能做，但封面统一是 jpg，限定范围少一类出错可能 */
    if (!/\.jpe?g$/i.test(file)) {
        cb(new Error("unsupported format"));
        return;
    }
    let done = false;
    const finish = (err: Error | null, buf?: Buffer) => {
        if (done) return;
        done = true;
        cb(err, buf, "image/jpeg");
    };

    const child = spawn(
        "ffmpeg",
        [
            "-v", "error",
            "-i", file,
            /* 只缩不放：原图比目标还小时保持原尺寸，避免把小图糊成大的 */
            "-vf", `scale='min(${width},iw)':-2:flags=lanczos`,
            "-frames:v", "1",
            "-f", "image2pipe",
            "-vcodec", "mjpeg",
            "-q:v", "4",
            "pipe:1"
        ],
        { stdio: ["ignore", "pipe", "pipe"] }
    );

    const chunks: Buffer[] = [];
    let stderr = "";
    child.stdout.on("data", (c: Buffer) => chunks.push(c));
    child.stderr.on("data", (c: Buffer) => {
        if (stderr.length < 2000) stderr += c.toString();
    });
    child.on("error", (err) => finish(err));
    child.on("close", (code) => {
        if (code === 0 && chunks.length > 0) {
            finish(null, Buffer.concat(chunks));
        } else {
            finish(new Error(`ffmpeg exited ${code}: ${stderr.slice(0, 200)}`));
        }
    });

    /* 兜底：ffmpeg 卡住时不要一直占着请求 */
    const timer = setTimeout(() => {
        if (!done) {
            child.kill("SIGKILL");
            finish(new Error("ffmpeg timeout"));
        }
    }, 5000);
    timer.unref?.();
    child.on("close", () => clearTimeout(timer));
}
