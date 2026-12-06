import { GlassBadge } from "../components/liquid-glass/glass-badge";
import {
  GlassDropdownMenu,
  GlassDropdownMenuContent,
  GlassDropdownMenuItem,
  GlassDropdownMenuSeparator,
  GlassDropdownMenuTrigger
} from "../components/liquid-glass/glass-dropdown-menu";
import { CommandPalette } from "./CommandPalette";
import { api } from "../api";
import { Brand } from "./Brand";
import type { QueueState } from "../types";

type NavProps = {
  base: string;
  user: string;
  current: string;
  queue?: QueueState;
};

const ITEMS = [
  { key: "discover", label: "发现", icon: "M12 3a9 9 0 1 0 9 9 9 9 0 0 0-9-9Zm3.5 5.5-2 5-5 2 2-5Z" },
  { key: "jobs", label: "任务", icon: "M12 3v12m-5-5 5 5 5-5M4 20h16" },
  { key: "library", label: "音乐库", icon: "M9 18V5l10 2v11M9 18a3 3 0 1 1-3-3 3 3 0 0 1 3 3Zm10 0a3 3 0 1 1-3-3 3 3 0 0 1 3 3Z" },
  { key: "settings", label: "配置", icon: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm7-3a7 7 0 0 0-.1-1l2-1.6-2-3.4-2.3.9a7 7 0 0 0-1.7-1L14.5 3h-4l-.4 2.9a7 7 0 0 0-1.7 1L6.1 6l-2 3.4L6.1 11a7 7 0 0 0 0 2l-2 1.6 2 3.4 2.3-.9a7 7 0 0 0 1.7 1l.4 2.9h4l.4-2.9a7 7 0 0 0 1.7-1l2.3.9 2-3.4-2-1.6a7 7 0 0 0 .1-1Z" }
];

const HREF: Record<string, string> = {
  discover: "",
  jobs: "/jobs",
  library: "/library",
  settings: "/settings"
};

export function Nav({ base, user, current, queue }: NavProps) {
  const q = queue || { pending: 0, running: 0 };
  return (
    <header className="sticky top-0 z-30 border-b border-white/[0.07] bg-[#0b0e16]/60 backdrop-blur-2xl backdrop-saturate-150">
      <div className="mx-auto flex min-h-[60px] w-full max-w-[1560px] items-center gap-6 px-5 sm:px-8">
        <Brand href={base || "/"} />
        <nav className="flex items-center gap-1 sm:gap-4">
          {ITEMS.map((it) => {
            const active = it.key === current;
            return (
              <a
                key={it.key}
                href={(base + HREF[it.key]) || "/"}
                className={
                  "relative flex h-[60px] items-center gap-2 rounded-lg px-2 text-[13px] transition-colors sm:px-1 sm:text-[14px] " +
                  (active ? "text-[var(--fg)]" : "text-[var(--muted)] hover:text-[var(--fg)]")
                }
                aria-current={active ? "page" : undefined}
              >
                <svg viewBox="0 0 24 24" className="h-[18px] w-[18px] fill-none stroke-current stroke-[1.8]" strokeLinecap="round" strokeLinejoin="round">
                  <path d={it.icon} />
                </svg>
                <span className="hidden sm:inline">{it.label}</span>
                {active && <span className="absolute inset-x-1 bottom-0 h-0.5 rounded-t bg-[var(--accent)] shadow-[0_0_12px_var(--accent)]" />}
              </a>
            );
          })}
        </nav>
        <div className="ml-auto flex items-center gap-3">
          <CommandPalette base={base} />
          <a href={(base + "/jobs") || "/jobs"} className="hidden items-center gap-2 text-[10px] tracking-[0.12em] text-[var(--dim)] sm:flex" title="进行中 / 等待">
            QUEUE
            <GlassBadge speed={0.15} className="min-w-[3.4rem] justify-center text-[10px]">{`${q.running} / ${q.pending}`}</GlassBadge>
          </a>
          <GlassDropdownMenu>
            <GlassDropdownMenuTrigger className="h-8 px-4 text-[12px]">{user || "账户"}</GlassDropdownMenuTrigger>
            <GlassDropdownMenuContent align="end">
              <GlassDropdownMenuItem onSelect={() => window.location.assign((base + "/settings") || "/settings")}>配置</GlassDropdownMenuItem>
              <GlassDropdownMenuSeparator />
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
      </div>
    </header>
  );
}
