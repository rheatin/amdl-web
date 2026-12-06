import { useEffect, useState } from "react";
import { api, artUrl, type ChartSection, type Shelf, type ShelfItem } from "../api";
import type { Boot } from "../boot";
import { GlassButton } from "../components/liquid-glass/glass-button";
import { toast } from "../shell/Toaster";
import { Nav } from "../shell/Nav";
import { Panel } from "../shell/Panel";
import { Toaster } from "../shell/Toaster";
import { usePlayer } from "../player/Player";

type DiscoverBoot = Extract<Boot, { path: "discover" }>;
const CHART_LABEL: Record<string, string> = { song: "歌曲", album: "专辑", playlist: "播放列表", "music-video": "MV" };

export function Discover({ boot }: { boot: DiscoverBoot }) {
  const [shelves, setShelves] = useState<Shelf[]>([]);
  const [sections, setSections] = useState<ChartSection[]>([]);
  const [note, setNote] = useState("");
  const [loaded, setLoaded] = useState(false);
  const player = usePlayer();

  useEffect(() => {
    let alive = true;
    Promise.allSettled([api.discover(), api.charts()]).then(([d, c]) => {
      if (!alive) return;
      if (d.status === "fulfilled") {
        setShelves(d.value.shelves || []);
        if (d.value.reason) setNote(d.value.reason);
      } else toast.error("获取推荐失败", { description: String(d.reason) });
      if (c.status === "fulfilled") {
        setSections(c.value.sections || []);
        if (c.value.note) setNote(c.value.note);
      } else toast.error("获取榜单失败", { description: String(c.reason) });
      setLoaded(true);
    });
    return () => {
      alive = false;
    };
  }, []);

  return (
    <div className="shell">
      <Nav base={boot.base} user={boot.user || ""} current="discover" />
      <main className="page">
        <section className="mb-10 flex items-end justify-between gap-4">
          <div>
            <h1 className="text-[34px] font-semibold tracking-[-0.03em]">发现</h1>
            <p className="mt-1 text-[13px] text-[var(--muted)]">每日更新 · {boot.regionLabel}</p>
          </div>
          <GlassButton size="md" material="tinted" className="bg-sky-500 px-6 text-white" onClick={() => window.location.assign(`${boot.base}/search`)}>搜索</GlassButton>
        </section>

        {shelves.length > 0 && (
          <section className="mb-12">
            <h2 className="mb-4 text-xl font-semibold tracking-tight">为你推荐</h2>
            <div className="flex flex-col gap-8">
              {shelves.map((shelf) => (
                <div key={shelf.title}>
                  <h3 className="mb-3 text-[14px] font-medium text-[var(--muted)]">{shelf.title}</h3>
                  <Panel className="p-3">
                    <div className="shelf">
                      {shelf.items.map((it) => <Card key={it.id} item={it} base={boot.base} />)}
                    </div>
                  </Panel>
                </div>
              ))}
            </div>
          </section>
        )}

        <section>
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-xl font-semibold tracking-tight">热门榜单</h2>
            {note && <span className="text-[12px] text-[var(--dim)]">{note}</span>}
          </div>
          {!loaded ? (
            <p className="text-[13px] text-[var(--muted)]">正在读取…</p>
          ) : sections.length === 0 ? (
            <p className="text-[13px] text-[var(--muted)]">榜单暂时取不到。</p>
          ) : (
            <div className="flex flex-col gap-8">
              {sections.map((sec) => (
                <div key={sec.type}>
                  <h3 className="mb-3 text-[14px] font-medium text-[var(--muted)]">{CHART_LABEL[sec.type] || sec.type} · {sec.chartName}</h3>
                  <Panel className="p-3">
                    <div className="shelf">
                      {sec.items.map((it) => <Card key={it.id} item={it} base={boot.base} />)}
                    </div>
                  </Panel>
                </div>
              ))}
            </div>
          )}
        </section>
        <Toaster />
      </main>
    </div>
  );
}

const ITEM_KINDS = new Set(["album", "playlist", "song", "music-video", "artist"]);

function Card({ item, base }: { item: ShelfItem; base: string }) {
  const player = usePlayer();
  const art = artUrl(item.artwork, 400);
  const isStation = !ITEM_KINDS.has(item.type || "");
  const playing = isStation ? player.radioId === item.id && player.playing : player.current?.key === item.id && player.playing;

  function open() {
    if (isStation) {
      if (item.url) window.open(item.url, "_blank", "noopener,noreferrer");
      return;
    }
    if (!item.url) return;
    const kind = item.type || "song";
    window.location.assign(`${base}/item?kind=${encodeURIComponent(kind)}&id=${encodeURIComponent(item.id)}`);
  }

  function togglePreview(e: React.MouseEvent) {
    e.stopPropagation();
    if (isStation) {
      if (playing) player.toggle();
      else void player.startRadio(item.id, item.name);
      return;
    }
    if (!item.previewUrl) return;
    if (playing) {
      player.toggle();
      return;
    }
    player.play([{ key: item.id, preview: true, url: item.previewUrl, song: item.name, artist: item.artistName, artwork: artUrl(item.artwork, 160) }], 0);
  }

  return (
    <article className="shelf-card group">
      <div className="shelf-art" onClick={open} role="link" tabIndex={0} onKeyDown={(e) => e.key === "Enter" && open()}>
        {art ? <img src={art} alt={`${item.name} 封面`} loading="lazy" /> : <span className="grid h-full place-items-center text-2xl text-[var(--dim)]">♪</span>}
        {(item.previewUrl || isStation) && (
          <div className="shelf-play absolute right-2 top-2 opacity-0 transition group-hover:opacity-100 group-focus-within:opacity-100">
            <GlassButton
              size="sm"
              className="h-8 w-8 justify-center rounded-full !px-0"
              aria-label={isStation ? (playing ? "暂停电台" : "连续播放这个电台") : playing ? "暂停试听" : "试听 30 秒"}
              onClick={togglePreview}
            >
              {playing ? "⏸" : "▶"}
            </GlassButton>
          </div>
        )}
      </div>
      <div className="shelf-title" title={item.name}>{item.name}</div>
      <div className="shelf-sub" title={item.artistName}>{item.artistName || "—"}</div>
    </article>
  );
}
