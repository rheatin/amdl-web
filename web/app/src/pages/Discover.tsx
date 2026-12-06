import { useEffect, useRef, useState } from "react";
import { api, artUrl, type ChartSection, type Shelf, type ShelfItem } from "../api";
import type { Boot } from "../boot";
import { GlassButton } from "../components/liquid-glass/glass-button";
import { Nav } from "../shell/Nav";
import { Toaster } from "../shell/Toaster";
import { toast } from "../components/liquid-glass/glass-toast";

const CHART_LABEL: Record<string, string> = {
  song: "歌曲",
  album: "专辑",
  playlist: "播放列表",
  "music-video": "MV"
};

export function Discover({ boot }: { boot: Boot }) {
  const [shelves, setShelves] = useState<Shelf[]>([]);
  const [sections, setSections] = useState<ChartSection[]>([]);
  const [playingId, setPlayingId] = useState<string | null>(null);
  const audio = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    let alive = true;
    Promise.allSettled([api.discover(), api.charts()]).then(([d, c]) => {
      if (!alive) return;
      if (d.status === "fulfilled") setShelves(d.value.shelves || []);
      else toast.error("获取推荐失败", { description: String(d.reason) });
      if (c.status === "fulfilled") setSections(c.value.sections || []);
    });
    return () => {
      alive = false;
    };
  }, []);

  function togglePlay(item: ShelfItem) {
    if (!item.previewUrl) return;
    if (!audio.current) audio.current = new Audio();
    if (playingId === item.id) {
      audio.current.pause();
      setPlayingId(null);
      return;
    }
    audio.current.src = item.previewUrl;
    audio.current.onended = () => setPlayingId(null);
    void audio.current.play();
    setPlayingId(item.id);
  }

  return (
    <div className="shell">
      <Nav base={boot.base} user={boot.user || ""} current="discover" hrefs={boot.hrefs || {}} />
      <main className="page">
        <section className="mb-10 flex items-center justify-between gap-4">
          <h1 className="text-[34px] font-semibold tracking-[-0.03em]">发现</h1>
          <GlassButton size="md" onClick={() => window.location.assign(boot.hrefs?.search || "/search")}>
            搜索
          </GlassButton>
        </section>

        <section className="mb-12">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-xl font-semibold tracking-tight">为你推荐</h2>
            <span className="text-[12px] text-[var(--dim)]">每日更新</span>
          </div>
          {shelves.length === 0 ? (
            <p className="text-[13px] text-[var(--muted)]">正在读取推荐…</p>
          ) : (
            <div className="flex flex-col gap-8">
              {shelves.map((shelf) => (
                <div key={shelf.title}>
                  <h3 className="mb-3 text-[15px] font-medium text-[var(--muted)]">{shelf.title}</h3>
                  <div className="-mx-2 flex gap-4 overflow-x-auto px-2 pb-2 [scrollbar-width:thin]">
                    {shelf.items.map((it) => (
                      <Card key={it.id} item={it} playing={playingId === it.id} onPlay={() => togglePlay(it)} />
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        <section>
          <h2 className="mb-4 text-xl font-semibold tracking-tight">热门榜单</h2>
          {sections.length === 0 ? (
            <p className="text-[13px] text-[var(--muted)]">正在读取榜单…</p>
          ) : (
            <div className="flex flex-col gap-8">
              {sections.map((sec) => (
                <div key={sec.type}>
                  <h3 className="mb-3 text-[15px] font-medium text-[var(--muted)]">
                    {CHART_LABEL[sec.type] || sec.type} · {sec.chartName}
                  </h3>
                  <div className="-mx-2 flex gap-4 overflow-x-auto px-2 pb-2 [scrollbar-width:thin]">
                    {sec.items.map((it) => (
                      <Card key={it.id} item={it} playing={playingId === it.id} onPlay={() => togglePlay(it)} />
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </main>
      <Toaster />
    </div>
  );
}

function Card({ item, playing, onPlay }: { item: ShelfItem; playing: boolean; onPlay: () => void }) {
  const art = artUrl(item.artwork);
  return (
    <article className="group w-[170px] flex-none">
      <div className="relative aspect-square overflow-hidden rounded-xl border border-white/[0.07] bg-white/[0.03]">
        {art ? (
          <img src={art} alt="" loading="lazy" className="h-full w-full object-cover" />
        ) : (
          <span className="grid h-full w-full place-items-center text-2xl text-[var(--dim)]">♪</span>
        )}
        {item.previewUrl && (
          <div className="absolute right-2 top-2 opacity-0 transition group-hover:opacity-100">
            <GlassButton
              size="sm"
              className="h-8 w-8 justify-center rounded-full !px-0"
              aria-label={playing ? "暂停试听" : "试听 30 秒"}
              onClick={onPlay}
            >
              {playing ? "Ⅱ" : "▶"}
            </GlassButton>
          </div>
        )}
      </div>
      <div className="mt-2 truncate text-[13px] font-semibold">{item.name}</div>
      <div className="truncate text-[12px] text-[var(--muted)]">{item.artistName}</div>
    </article>
  );
}
