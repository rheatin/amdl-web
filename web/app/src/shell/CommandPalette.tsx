import { useEffect, useState } from "react";
import { api } from "../api";
import { GlassButton } from "../components/liquid-glass/glass-button";
import { GlassDialog, GlassDialogContent } from "../components/liquid-glass/glass-dialog";
import { GlassSearch, type GlassSearchItem, type GlassSearchLayer } from "../components/liquid-glass/glass-search";
import { go, useNav } from "../nav";
import { usePlayer } from "../player/Player";

const pageIcon = (
  <svg viewBox="0 0 24 24" className="h-4 w-4 fill-none stroke-current stroke-2" aria-hidden>
    <path d="M5 4h10l5 5v11H5z" strokeLinejoin="round" />
    <path d="M14 4v6h6" />
  </svg>
);
const actionIcon = (
  <svg viewBox="0 0 24 24" className="h-4 w-4 fill-none stroke-current stroke-2" aria-hidden>
    <path d="M13 2 4 14h7l-1 8 9-12h-7l1-8Z" strokeLinejoin="round" />
  </svg>
);
const musicIcon = (
  <svg viewBox="0 0 24 24" className="h-4 w-4 fill-none stroke-current stroke-2" aria-hidden>
    <path d="M9 18V5l10 2v11M9 18a3 3 0 1 1-3-3 3 3 0 0 1 3 3Zm10 0a3 3 0 1 1-3-3 3 3 0 0 1 3 3Z" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);
const catalogIcon = (
  <svg viewBox="0 0 24 24" className="h-4 w-4 fill-none stroke-current stroke-2" aria-hidden>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 7v10M7 12h10" strokeLinecap="round" />
  </svg>
);
const accountIcon = (
  <svg viewBox="0 0 24 24" className="h-4 w-4 fill-none stroke-current stroke-2" aria-hidden>
    <circle cx="12" cy="8" r="3.5" />
    <path d="M4.5 20a7.5 7.5 0 0 1 15 0" strokeLinecap="round" />
  </svg>
);

const CATALOG_KIND: Record<string, string> = {
  song: "单曲",
  album: "专辑",
  artist: "艺人",
  playlist: "播放列表",
  "music-video": "MV"
};

/** 全站命令中心：Ctrl/Cmd+K 打开，支持页面、播放动作、本地音乐与 Apple 目录搜索。 */
export function CommandPalette({ base, full = false }: { base: string; full?: boolean }) {
  const { boot } = useNav();
  const player = usePlayer();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");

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

  useEffect(() => {
    if (!open) setQuery("");
  }, [open]);

  const hasTrack = Boolean(player.current);
  const actions: GlassSearchItem[] = [
    {
      value: "play-pause",
      label: player.playing ? "暂停播放" : "播放 / 继续",
      description: player.current ? `${player.current.song || "当前曲目"} · ${player.current.artist || ""}` : "当前没有播放曲目",
      disabled: !hasTrack
    },
    { value: "next", label: "下一首", description: "跳到队列下一首", disabled: !hasTrack },
    { value: "prev", label: "上一首", description: "回到上一首 / 开头", disabled: !hasTrack },
    { value: "open-player", label: "打开播放器", description: "展开全屏播放器与歌词", disabled: !hasTrack },
    { value: "shuffle", label: player.shuffle ? "关闭随机播放" : "开启随机播放", description: "切换队列随机模式" },
    {
      value: "repeat",
      label: player.repeat === "off" ? "开启列表循环" : player.repeat === "all" ? "切换为单曲循环" : "关闭循环",
      description: "切换播放循环模式"
    },
    { value: "logout", label: "退出登录", description: "清除本机会话" }
  ];

  const layers: GlassSearchLayer[] = [
    {
      value: "actions",
      label: "动作",
      icon: actionIcon,
      items: actions
    },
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
    ...(boot.features?.jellyfin !== false
      ? [
          {
            value: "jellyfin",
            label: "本地音乐",
            icon: musicIcon,
            search: async (query: string): Promise<GlassSearchItem[]> => {
              const q = query.trim();
              if (!q) return [];
              try {
                const res = await api.jellyfinSearch(q);
                const items: GlassSearchItem[] = [];
                for (const album of res.albums.slice(0, 6)) {
                  items.push({
                    value: `/jellyfin?album=${encodeURIComponent(album.id)}`,
                    label: album.name,
                    description: `专辑 · ${album.artist || "未知艺人"}`,
                    keywords: [album.artist || ""]
                  });
                }
                for (const artist of res.artists.slice(0, 4)) {
                  items.push({
                    value: `/jellyfin?artist=${encodeURIComponent(artist.id)}`,
                    label: artist.name,
                    description: "艺人"
                  });
                }
                for (const track of res.tracks.slice(0, 6)) {
                  items.push({
                    value: track.albumId
                      ? `/jellyfin?album=${encodeURIComponent(track.albumId)}`
                      : "/jellyfin",
                    label: track.name,
                    description: `歌曲 · ${track.artist || "未知艺人"}${track.album ? ` · ${track.album}` : ""}`,
                    keywords: [track.artist || "", track.album || ""]
                  });
                }
                return items;
              } catch {
                return [];
              }
            }
          } satisfies GlassSearchLayer
        ]
      : []),
    {
      value: "catalog",
      label: "Apple 目录",
      icon: catalogIcon,
      search: async (query: string): Promise<GlassSearchItem[]> => {
        const q = query.trim();
        if (!q) return [];
        try {
          const res = await api.searchCatalog(q);
          return res.results.slice(0, 10).map((item) => ({
            value: `/item?kind=${encodeURIComponent(item.type)}&id=${encodeURIComponent(item.id)}`,
            label: item.name,
            description: `${CATALOG_KIND[item.type] || item.type} · ${item.artistName || "未知艺人"}${item.albumName ? ` · ${item.albumName}` : ""}`,
            keywords: [item.artistName || "", item.albumName || ""]
          }));
        } catch {
          return [];
        }
      }
    },
    {
      value: "account",
      label: "账号",
      icon: accountIcon,
      items: [{ value: "logout", label: "退出登录", description: "清除本机会话" }]
    }
  ];

  async function act(item: GlassSearchItem, layer: GlassSearchLayer) {
    setOpen(false);
    if (layer.value === "actions") {
      switch (item.value) {
        case "play-pause":
          player.toggle();
          return;
        case "next":
          void player.next();
          return;
        case "prev":
          player.prev();
          return;
        case "open-player":
          player.setExpanded(true);
          return;
        case "shuffle":
          player.setShuffle(!player.shuffle);
          return;
        case "repeat":
          player.setRepeat(player.repeat === "off" ? "all" : player.repeat === "all" ? "one" : "off");
          return;
        case "logout":
          try {
            await api.logout();
          } finally {
            window.location.assign(base + "/login");
          }
          return;
      }
      return;
    }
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

  const quickPages = layers.find((layer) => layer.value === "pages")?.items ?? [];

  return (
    <>
      <GlassButton
        size="sm"
        className={
          full
            ? "!h-10 !min-w-0 flex-1 !justify-start !px-3 gap-2 !text-[12px]"
            : "h-8 w-8 justify-center rounded-full !px-0"
        }
        aria-label="打开命令中心（Ctrl+K）"
        title="命令中心 · Ctrl+K"
        onClick={() => setOpen(true)}
      >
        <svg viewBox="0 0 24 24" className={full ? "h-3.5 w-3.5" : "h-4 w-4"} fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
          <circle cx="11" cy="11" r="6.5" />
          <path d="m16 16 4 4" strokeLinecap="round" />
        </svg>
        {full && <span className="flex-1 text-left">命令中心</span>}
        {full && <span className="rounded border border-white/10 px-1.5 py-0.5 font-mono text-[10px] text-[var(--dim)]">Ctrl K</span>}
      </GlassButton>
      <GlassDialog open={open} onOpenChange={setOpen}>
        <GlassDialogContent tint={0.72} blur={12} dim={0.5} className="command-dialog !w-[min(94vw,640px)] !p-0">
          <div className="command-panel">
            <div className="command-head">
              <div>
                <div className="command-eyebrow">COMMAND CENTER</div>
                <h2>命令中心</h2>
              </div>
              <span className="command-kbd" aria-hidden>ESC</span>
            </div>
            <div className="command-search">
              <GlassSearch
                label="命令中心"
                placeholder="搜索页面、动作、本地音乐、Apple Music…"
                layers={layers}
                onAction={act}
                onQueryChange={setQuery}
                limit={40}
                className="!w-full"
                arrive
              />
            </div>
            {query.trim() === "" && quickPages.length > 0 && (
              <div className="command-quick">
                <span className="command-quick-label">快速前往</span>
                <div className="command-quick-grid">
                  {quickPages.map((item) => (
                    <button
                      key={item.value}
                      type="button"
                      className="command-quick-link"
                      onClick={() => {
                        setOpen(false);
                        go(base + item.value);
                      }}
                    >
                      {pageIcon}
                      <span>{item.label}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
            <div className="command-foot" aria-hidden>
              <span><kbd>↑</kbd><kbd>↓</kbd> 选择</span>
              <span><kbd>Enter</kbd> 打开</span>
              <span><kbd>Esc</kbd> 关闭</span>
            </div>
          </div>
        </GlassDialogContent>
      </GlassDialog>
    </>
  );
}
