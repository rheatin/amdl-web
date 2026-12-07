import { GlassButtonGroup, GlassButtonGroupItem } from "../components/liquid-glass/glass-button-group";
import { go } from "../nav";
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
    <header className="sticky top-0 z-30 overflow-x-clip border-b border-white/[0.07] bg-[#0b0e16]/60 backdrop-blur-2xl backdrop-saturate-150">
      <div className="mx-auto flex min-h-[60px] w-full max-w-[1560px] items-center gap-3 px-4 sm:gap-6 sm:px-8">
        <Brand href={base || "/"} />
        <GlassButtonGroup aria-label="主导航" size="sm" material="tinted" className="bg-white/[0.04]">
          {ITEMS.map((it) => {
            const active = it.key === current || (current === "search" && it.key === "discover");
            return (
              <GlassButtonGroupItem
                key={it.key}
                asChild
                className={active ? "relative bg-[#2ee6ff]/15 text-white" : "relative text-[var(--muted)]"}
              >
                <a href={(base + HREF[it.key]) || "/"} aria-current={active ? "page" : undefined}>
                  <svg viewBox="0 0 24 24" className="h-[16px] w-[16px] fill-none stroke-current stroke-[1.8]" strokeLinecap="round" strokeLinejoin="round">
                    <path d={it.icon} />
                  </svg>
                  <span className="hidden sm:inline">{it.label}</span>
                  {active && <span className="absolute inset-x-2 bottom-0.5 h-0.5 rounded-full bg-[#2ee6ff] shadow-[0_0_10px_#2ee6ff]" />}
                </a>
              </GlassButtonGroupItem>
            );
          })}
        </GlassButtonGroup>
        <div className="ml-auto flex items-center gap-3">
          <CommandPalette base={base} />
          <a href={(base + "/jobs") || "/jobs"} className="hidden items-center gap-2 text-[10px] tracking-[0.12em] text-[var(--dim)] sm:flex" title="进行中 / 等待">
            QUEUE
            <span className="inline-flex h-6 min-w-[2.75rem] items-center justify-center rounded-full border border-white/10 bg-white/[0.06] px-2 font-mono text-[10px] tracking-normal text-[var(--fg)]" aria-label={`进行中 ${q.running}，等待 ${q.pending}`}>
              {q.running}/{q.pending}
            </span>
          </a>
          <GlassDropdownMenu>
            <GlassDropdownMenuTrigger className="h-8 px-4 text-[12px]">{user || "账户"}</GlassDropdownMenuTrigger>
            <GlassDropdownMenuContent align="end">
              <GlassDropdownMenuItem onSelect={() => go((base + "/settings") || "/settings")}>配置</GlassDropdownMenuItem>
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
