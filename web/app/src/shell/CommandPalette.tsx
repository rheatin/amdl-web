import { useEffect, useState } from "react";
import { api } from "../api";
import { GlassButton } from "../components/liquid-glass/glass-button";
import { GlassDialog, GlassDialogContent } from "../components/liquid-glass/glass-dialog";
import { GlassSearch, type GlassSearchLayer } from "../components/liquid-glass/glass-search";
import { go, useNav } from "../nav";

const pageIcon = (
  <svg viewBox="0 0 24 24" className="h-4 w-4 fill-none stroke-current stroke-2" aria-hidden>
    <path d="M5 4h10l5 5v11H5z" strokeLinejoin="round" />
    <path d="M14 4v6h6" />
  </svg>
);
const accountIcon = (
  <svg viewBox="0 0 24 24" className="h-4 w-4 fill-none stroke-current stroke-2" aria-hidden>
    <circle cx="12" cy="8" r="3.5" />
    <path d="M4.5 20a7.5 7.5 0 0 1 15 0" strokeLinecap="round" />
  </svg>
);

/** 全站命令面板：Ctrl/Cmd+K 或导航栏按钮打开。 */
export function CommandPalette({ base, full = false }: { base: string; full?: boolean }) {
  const { boot } = useNav();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const layers: GlassSearchLayer[] = [
    {
      value: "pages",
      label: "页面",
      icon: pageIcon,
      items: [
        { value: "/", label: "发现", description: "搜索、个性化推荐与榜单" },
        ...(boot.features?.jellyfin !== false
          ? [{ value: "/jellyfin", label: "本地音乐", description: "Jellyfin 本地曲库与播放" }]
          : []),
        { value: "/jobs", label: "任务", description: "下载队列与实时控制台" },
        { value: "/library", label: "音乐库", description: "已下载的专辑与曲目" },
        { value: "/settings", label: "配置", description: "引擎配置、2FA 与运行信息" }
      ]
    },
    {
      value: "account",
      label: "账号",
      icon: accountIcon,
      items: [{ value: "logout", label: "退出登录", description: "清除本机会话" }]
    }
  ];

  async function act(item: { value: string }, layer: GlassSearchLayer) {
    setOpen(false);
    if (layer.value === "account") {
      try {
        await api.logout();
      } finally {
        window.location.assign(base + "/login");
      }
      return;
    }
    go(base + item.value);
  }

  return (
    <>
      <GlassButton
        size="sm"
        className={
          full
            ? "!h-10 !w-full !justify-start !px-3 gap-2 text-[12px]"
            : "h-8 w-8 justify-center rounded-full !px-0"
        }
        aria-label="打开命令面板（Ctrl+K）"
        title="命令面板 · Ctrl+K"
        onClick={() => setOpen(true)}
      >
        <svg viewBox="0 0 24 24" className={full ? "h-3.5 w-3.5" : "h-4 w-4"} fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
          <circle cx="11" cy="11" r="6.5" />
          <path d="m16 16 4 4" strokeLinecap="round" />
        </svg>
        {full && <span className="flex-1 text-left">命令面板</span>}
        {full && <span className="rounded border border-white/10 px-1.5 py-0.5 font-mono text-[10px] text-[var(--dim)]">Ctrl K</span>}
      </GlassButton>
      <GlassDialog open={open} onOpenChange={setOpen}>
        <GlassDialogContent tint={0.72} blur={12} dim={0.45}>
          <div className="w-[min(88vw,420px)] p-4">
            <GlassSearch
              label="命令面板"
              placeholder="跳转页面，或输入 退出"
              layers={layers}
              onAction={act}
              arrive
            />
          </div>
        </GlassDialogContent>
      </GlassDialog>
    </>
  );
}
