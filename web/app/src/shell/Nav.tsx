import { GlassButton } from "../components/liquid-glass/glass-button";
import { api } from "../api";
import { Brand } from "./Brand";

type NavProps = {
  base: string;
  user: string;
  current: string;
  hrefs: Record<string, string>;
};

const ITEMS = [
  { key: "discover", label: "发现", icon: "M12 3a9 9 0 1 0 9 9 9 9 0 0 0-9-9Zm3.5 5.5-2 5-5 2 2-5Z" },
  { key: "jobs", label: "任务", icon: "M12 3v12m-5-5 5 5 5-5M4 20h16" },
  { key: "library", label: "音乐库", icon: "M9 18V5l10 2v11M9 18a3 3 0 1 1-3-3 3 3 0 0 1 3 3Zm10 0a3 3 0 1 1-3-3 3 3 0 0 1 3 3Z" },
  { key: "settings", label: "配置", icon: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm7-3a7 7 0 0 0-.1-1l2-1.6-2-3.4-2.3.9a7 7 0 0 0-1.7-1L14.5 3h-4l-.4 2.9a7 7 0 0 0-1.7 1L6.1 6l-2 3.4L6.1 11a7 7 0 0 0 0 2l-2 1.6 2 3.4 2.3-.9a7 7 0 0 0 1.7 1l.4 2.9h4l.4-2.9a7 7 0 0 0 1.7-1l2.3.9 2-3.4-2-1.6a7 7 0 0 0 .1-1Z" }
];

export function Nav({ base, user, current, hrefs }: NavProps) {
  return (
    <header className="sticky top-0 z-30 border-b border-white/[0.07] bg-[#0b0e16]/60 backdrop-blur-2xl backdrop-saturate-150">
      <div className="mx-auto flex min-h-[60px] w-full max-w-[1560px] items-center gap-8 px-8">
        <Brand />
        <nav className="flex items-center gap-6">
          {ITEMS.map((it) => {
            const active = it.key === current;
            return (
              <a
                key={it.key}
                href={hrefs[it.key] || base + "/" + it.key}
                className={
                  "relative flex h-[60px] items-center gap-2 text-[14px] transition-colors " +
                  (active ? "text-[var(--fg)]" : "text-[var(--muted)] hover:text-[var(--fg)]")
                }
                aria-current={active ? "page" : undefined}
              >
                <svg viewBox="0 0 24 24" className="h-[18px] w-[18px] fill-none stroke-current stroke-[1.8]" strokeLinecap="round" strokeLinejoin="round">
                  <path d={it.icon} />
                </svg>
                <span>{it.label}</span>
                {active && (
                  <span className="absolute inset-x-0 bottom-0 h-0.5 rounded-t bg-[var(--accent)] shadow-[0_0_12px_var(--accent)]" />
                )}
              </a>
            );
          })}
        </nav>
        <div className="ml-auto flex items-center gap-4">
          <span className="hidden items-center gap-2 text-[11px] tracking-[0.08em] text-[var(--dim)] sm:flex">
            QUEUE <b className="font-mono text-[var(--fg)]">0 / 0</b>
          </span>
          <GlassButton
            size="sm"
            onClick={async () => {
              await api.logout();
              window.location.assign(base + "/login");
            }}
          >
            退出
          </GlassButton>
        </div>
      </div>
    </header>
  );
}
