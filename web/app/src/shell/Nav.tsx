import { useEffect, useState } from "react";
import type { QueueState } from "../types";
import { api, type RuntimeStatus } from "../api";
import {
  GlassDropdownMenu,
  GlassDropdownMenuContent,
  GlassDropdownMenuItem,
  GlassDropdownMenuTrigger
} from "../components/liquid-glass/glass-dropdown-menu";
import { CommandPalette } from "./CommandPalette";
import { Brand } from "./Brand";
import { ThemeToggle, useTheme } from "./ThemeToggle";
import { useNav } from "../nav";

type NavProps = {
  base: string;
  user: string;
  current: string;
  queue?: QueueState;
};

const ITEMS = [
  { key: "discover", label: "发现", icon: "M12 3a9 9 0 1 0 9 9 9 9 0 0 0-9-9Zm3.5 5.5-2 5-5 2 2-5Z" },
  { key: "jellyfin", label: "本地音乐", icon: "M9 18V5l10 2v11M9 18a3 3 0 1 1-3-3 3 3 0 0 1 3 3Zm10 0a3 3 0 1 1-3-3 3 3 0 0 1 3 3ZM6 9h3" },
  { key: "jobs", label: "任务", icon: "M12 3v12m-5-5 5 5 5-5M4 20h16" },
  { key: "library", label: "音乐库", icon: "M9 18V5l10 2v11M9 18a3 3 0 1 1-3-3 3 3 0 0 1 3 3Zm10 0a3 3 0 1 1-3-3 3 3 0 0 1 3 3Z" },
  { key: "settings", label: "配置", icon: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm7-3a7 7 0 0 0-.1-1l2-1.6-2-3.4-2.3.9a7 7 0 0 0-1.7-1L14.5 3h-4l-.4 2.9a7 7 0 0 0-1.7 1L6.1 6l-2 3.4L6.1 11a7 7 0 0 0 0 2l-2 1.6 2 3.4 2.3-.9a7 7 0 0 0 1.7 1l.4 2.9h4l.4-2.9a7 7 0 0 0 1.7-1l2.3.9 2-3.4-2-1.6a7 7 0 0 0 .1-1Z" }
];

const HREF: Record<string, string> = {
  discover: "",
  jellyfin: "/jellyfin",
  jobs: "/jobs",
  library: "/library",
  settings: "/settings"
};

function shortAge(sec: number | null): string {
  if (sec === null) return "—";
  if (sec < 90) return "刚刚";
  if (sec < 3600) return `${Math.floor(sec / 60)}m`;
  if (sec < 86_400) return `${Math.floor(sec / 3600)}h`;
  return `${Math.floor(sec / 86_400)}d`;
}

function healthLine(s: RuntimeStatus | null): string {
  if (!s) return "检查运行状态…";
  switch (s.state) {
    case "ok":
      return `服务正常 · ${s.wrapper.regions.join("/") || "—"} · token ${shortAge(s.wrapper.tokenAgeSec)}`;
    case "twofa": return "需要 Apple 验证码";
    case "unreachable": return "解密后端不可达";
    case "error": return "解密后端异常";
    case "degraded": return s.tokenStale ? "服务可用 · token 较旧" : "服务可用 · 最近有鉴权失败";
    default: return "检查运行状态…";
  }
}

/**
 * 左侧常驻导航；<900px 变成顶部栏 + 抽屉。
 *
 * 参考 am-hook / Apple Music 的信息架构：导航不占内容的第一行，
 * 桌面内容从固定列开始；手机只保留一个 56px 的顶栏，完整导航收进抽屉。
 */
export function Nav({ base, user, current, queue }: NavProps) {
  const { boot } = useNav();
  const items = boot.features?.jellyfin === false ? ITEMS.filter((it) => it.key !== "jellyfin") : ITEMS;
  const [open, setOpen] = useState(false);
  const [health, setHealth] = useState<RuntimeStatus | null>(null);
  const { theme, toggle: toggleTheme } = useTheme();
  const q = queue || { pending: 0, running: 0 };
  const initial = (user || "账").slice(0, 1).toUpperCase();

  useEffect(() => {
    let alive = true;
    const load = () => {
      api.status()
        .then((next) => { if (alive) setHealth(next); })
        .catch(() => undefined);
    };
    load();
    const id = window.setInterval(load, 60_000);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = previous;
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const close = () => setOpen(false);

  return (
    <>
      <header className="mobile-topbar">
        <button
          type="button"
          className="mobile-menu-button"
          aria-label={open ? "关闭导航" : "打开导航"}
          aria-expanded={open}
          aria-controls="app-sidebar"
          onClick={() => setOpen((v) => !v)}
        >
          {open ? (
            <svg viewBox="0 0 24 24" className="h-5 w-5 fill-none stroke-current stroke-2" aria-hidden>
              <path d="m6 6 12 12M18 6 6 18" strokeLinecap="round" />
            </svg>
          ) : (
            <svg viewBox="0 0 24 24" className="h-5 w-5 fill-none stroke-current stroke-2" aria-hidden>
              <path d="M4 7h16M4 12h16M4 17h16" strokeLinecap="round" />
            </svg>
          )}
        </button>
        <Brand href={base || "/"} />
        <a
          className="mobile-queue"
          href={(base + "/jobs") || "/jobs"}
          aria-label={`下载队列：进行中 ${q.running}，等待 ${q.pending}`}
        >
          <span className={"mobile-queue-dot" + (q.running ? " is-live" : "")} />
          <span className="font-mono">{q.running}/{q.pending}</span>
        </a>
        <ThemeToggle className="mobile-theme-toggle" />
      </header>

      {open && <button type="button" className="nav-scrim" aria-label="关闭导航" onClick={close} />}

      <aside id="app-sidebar" className={"app-sidebar" + (open ? " is-open" : "")} aria-label="主导航">
        <div className="sidebar-head">
          <Brand href={base || "/"} />
          <div className="sidebar-head-actions">
            <ThemeToggle />
            <button type="button" className="sidebar-close" aria-label="关闭导航" onClick={close}>
              <svg viewBox="0 0 24 24" className="h-4 w-4 fill-none stroke-current stroke-2" aria-hidden>
                <path d="m6 6 12 12M18 6 6 18" strokeLinecap="round" />
              </svg>
            </button>
          </div>
        </div>

        <nav className="side-nav">
          <div className="side-kicker">浏览</div>
          {items.map((it) => {
            const active = it.key === current;
            return (
              <a
                key={it.key}
                href={(base + HREF[it.key]) || "/"}
                className={"side-link" + (active ? " is-active" : "")}
                aria-current={active ? "page" : undefined}
                onClick={close}
              >
                <svg viewBox="0 0 24 24" className="side-icon" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                  <path d={it.icon} />
                </svg>
                <span className="side-label">{it.label}</span>
                {it.key === "jobs" && (q.running > 0 || q.pending > 0) ? (
                  <span className="side-badge">{q.running + q.pending}</span>
                ) : null}
              </a>
            );
          })}
        </nav>

        <div className="sidebar-bottom">
          <a
            className="side-queue"
            href={(base + "/jobs") || "/jobs"}
            aria-label={`下载队列：进行中 ${q.running}，等待 ${q.pending}`}
            onClick={close}
          >
            <span className={"side-queue-dot" + (q.running ? " is-live" : "")} />
            <span className="min-w-0 flex-1">
              <span className="side-queue-title">下载队列</span>
              <span className="side-queue-sub">{q.running} 进行中 · {q.pending} 等待</span>
            </span>
            <span className="side-queue-arrow" aria-hidden>→</span>
          </a>

          <a
            className={`side-runtime ${health?.state ?? "unknown"}`}
            href={`${base}/settings#tfa`}
            title={health?.detail ?? health?.label ?? "正在检查运行状态"}
            onClick={close}
          >
            <span className="side-health-dot" aria-hidden />
            <span className="side-runtime-text">{healthLine(health)}</span>
          </a>

          <CommandPalette base={base} full />

          <GlassDropdownMenu>
            <GlassDropdownMenuTrigger className="side-user-trigger">
              <span className="side-avatar">{initial}</span>
              <span className="max-w-[9rem] truncate text-left text-[12px]">{user || "账户"}</span>
              <svg viewBox="0 0 24 24" className="ml-auto h-3.5 w-3.5 fill-none stroke-current stroke-2 text-[var(--dim)]" aria-hidden>
                <path d="m6 9 6 6 6-6" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </GlassDropdownMenuTrigger>
            <GlassDropdownMenuContent align="start">
              <GlassDropdownMenuItem onSelect={toggleTheme}>
                {theme === "dark" ? "切换到浅色模式" : "切换到深色模式"}
              </GlassDropdownMenuItem>
              <GlassDropdownMenuItem
                destructive
                onSelect={async () => {
                  try {
                    await api.logout();
                  } finally {
                    window.location.assign(base + "/login");
                  }
                }}
              >
                退出登录
              </GlassDropdownMenuItem>
            </GlassDropdownMenuContent>
          </GlassDropdownMenu>
        </div>
      </aside>
    </>
  );
}
