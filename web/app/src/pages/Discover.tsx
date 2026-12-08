import { useCallback, useEffect, useRef, useState } from "react";
import { api, artUrl, type ChartSection, type Shelf, type ShelfItem } from "../api";
import type { Boot } from "../boot";
import { readCache, writeCache } from "../cache";
import { GlassButton } from "../components/liquid-glass/glass-button";
import { toast } from "../shell/Toaster";
import { Nav } from "../shell/Nav";
import { Panel } from "../shell/Panel";
import { Toaster } from "../shell/Toaster";
import { SearchForm, SearchResults, useCatalogSearch } from "../search/SearchKit";
import { usePlayer } from "../player/Player";
import { go } from "../nav";

type DiscoverBoot = Extract<Boot, { path: "discover" }>;
const CHART_LABEL: Record<string, string> = { song: "歌曲", album: "专辑", playlist: "播放列表", "music-video": "MV" };

/** 客户端缓存多久算新鲜。服务端还有更长的 TTL，这里只决定「要不要发请求」。 */
const DISCOVER_TTL = 15 * 60_000;
const CHARTS_TTL = 30 * 60_000;

type CachedDiscover = { shelves: Shelf[]; note?: string; cachedAt?: number };
type CachedCharts = { sections: ChartSection[]; note?: string; cachedAt?: number };

/** `at` 是这份数据**从上游取到**的时间，用于页面上的「几点更新」；新鲜度看 sessionStorage 的写入时间。 */
type Snapshot = { shelves: Shelf[]; sections: ChartSection[]; note: string; at: number };

function cachedSnapshot(): Snapshot | null {
  const d = readCache<CachedDiscover>("discover");
  const c = readCache<CachedCharts>("charts");
  if (!d && !c) return null;
  return {
    shelves: d?.value.shelves ?? [],
    sections: c?.value.sections ?? [],
    note: d?.value.note || c?.value.note || "",
    at: Math.max(d?.value.cachedAt ?? 0, c?.value.cachedAt ?? 0)
  };
}

export function Discover({ boot }: { boot: DiscoverBoot }) {
  const [snap, setSnap] = useState<Snapshot | null>(() => cachedSnapshot());
  const [loaded, setLoaded] = useState(() => snap !== null);
  const [busy, setBusy] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const mounted = useRef(true);
  const player = usePlayer();

  const scope = {
    base: boot.base,
    region: boot.storefront,
    regionName: boot.regionLabel,
    regions: boot.regions,
    ceilings: boot.ceilings
  };
  const search = useCatalogSearch(scope, { syncUrl: false });
  const searching = search.state !== "idle";

  const load = useCallback(async (force = false) => {
    const d = readCache<CachedDiscover>("discover");
    const c = readCache<CachedCharts>("charts");
    const now = Date.now();
    /* 新鲜度按「本地写入时间」算，而不是上游取数时间 —— 否则服务端缓存命中时会
       每进一次页面都再请求一次（因为上游时间一直很旧）。 */
    const fresh = !force && d && c && now - d.at < DISCOVER_TTL && now - c.at < CHARTS_TTL;
    if (fresh) {
      setLoaded(true);
      return;
    }
    setBusy(true);
    try {
      const [dr, cr] = await Promise.allSettled([api.discover(force), api.charts(force)]);
      if (!mounted.current) return;
      const shelves = dr.status === "fulfilled" ? dr.value.shelves || [] : [];
      const sections = cr.status === "fulfilled" ? cr.value.sections || [] : [];
      const note =
        (dr.status === "fulfilled" ? dr.value.reason || dr.value.note : "") ||
        (cr.status === "fulfilled" ? cr.value.note : "") ||
        "";

      if (dr.status === "fulfilled") {
        writeCache("discover", { shelves, note: dr.value.reason || dr.value.note || "", cachedAt: dr.value.cachedAt });
      }
      if (cr.status === "fulfilled") {
        writeCache("charts", { sections, note: cr.value.note || "", cachedAt: cr.value.cachedAt });
      }

      if (dr.status === "rejected" && !shelves.length) toast.error("获取推荐失败", { description: String(dr.reason) });
      if (cr.status === "rejected" && !sections.length) toast.error("获取榜单失败", { description: String(cr.reason) });

      setSnap((prev) => {
        /* 全部失败且已有旧数据：保留旧数据，不要把页面清空 */
        if (!shelves.length && !sections.length && prev) return prev;
        return {
          shelves,
          sections,
          note,
          at:
            Math.max(
              dr.status === "fulfilled" ? dr.value.cachedAt ?? 0 : 0,
              cr.status === "fulfilled" ? cr.value.cachedAt ?? 0 : 0
            ) || Date.now()
        };
      });
      setLoaded(true);
    } finally {
      if (mounted.current) setBusy(false);
    }
  }, []);

  useEffect(() => {
    mounted.current = true;
    void load(false);
    return () => {
      mounted.current = false;
    };
  }, [load]);

  const shelves = snap?.shelves ?? [];
  const sections = snap?.sections ?? [];
  const note = snap?.note ?? "";
  const updated = snap?.at ? new Date(snap.at).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" }) : "";

  function openSearch() {
    setSearchOpen(true);
  }

  function closeSearch() {
    setSearchOpen(false);
    search.reset();
  }

  return (
    <div className="shell">
      <Nav base={boot.base} user={boot.user || ""} current="discover" />
      <main className="page">
        <section className="mb-10 flex flex-col gap-4 sm:flex-row sm:items-end">
          <div className="min-w-0 shrink-0">
            <h1 className="text-[34px] font-semibold tracking-[-0.03em]">发现</h1>
            <p className="mt-1 text-[13px] text-[var(--muted)]">
              每日更新 · {boot.regionLabel}
              {updated ? ` · ${updated} 更新` : ""}
            </p>
          </div>

          {/* 搜索从右侧向左展开：不跳页，收起即回到发现 */}
          <div className={`min-w-0 ${searchOpen ? "search-reveal w-full flex-1" : "sm:ml-auto"}`}>
            {searchOpen ? (
              <SearchForm
                search={search}
                regions={boot.regions}
                autoFocus
                compact
                className="min-w-0 flex-1"
                onSubmit={() => void search.run(search.q, search.region)}
                onCancel={closeSearch}
              />
            ) : (
              <div className="flex items-center gap-2 sm:justify-end">
                <GlassButton
                  size="md"
                  className="h-11 px-4"
                  onClick={() => void load(true)}
                  disabled={busy}
                  aria-label="刷新推荐与榜单"
                  title="刷新推荐与榜单"
                >
                  <svg viewBox="0 0 24 24" className={`h-4 w-4 fill-none stroke-current stroke-2 ${busy ? "animate-spin" : ""}`} aria-hidden>
                    <path d="M20 12a8 8 0 1 1-2.3-5.6M20 4v5h-5" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                  <span className="ml-1.5 hidden text-[12px] sm:inline">刷新</span>
                </GlassButton>
                <GlassButton
                  size="md"
                  material="tinted"
                  className="h-11 bg-sky-500 px-6 text-white"
                  onClick={openSearch}
                  aria-label="展开搜索"
                >
                  <svg viewBox="0 0 24 24" className="h-4 w-4 fill-none stroke-current stroke-2" aria-hidden>
                    <circle cx="11" cy="11" r="6.5" />
                    <path d="m16 16 4 4" strokeLinecap="round" />
                  </svg>
                  <span className="ml-1.5">搜索</span>
                </GlassButton>
              </div>
            )}
          </div>
        </section>

        {searching ? (
          <section className="mb-12">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-xl font-semibold tracking-tight">搜索结果</h2>
            </div>
            <SearchResults search={search} scope={scope} />
          </section>
        ) : null}

        {!searching && shelves.length > 0 && (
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

        {!searching && (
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
        )}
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
  const currentStation = isStation && player.radioId === item.id;
  const currentTrack = player.current?.key === item.id;
  const playing = (currentStation || currentTrack) && player.playing;

  function open() {
    /* 电台卡不是一条可打开的记录：点整张卡就进直播流，不再跳 Apple Music 网页 */
    if (isStation) {
      if (currentStation) player.toggle();
      else void player.startRadio(item.id, item.name);
      return;
    }
    if (!item.url) return;
    const kind = item.type || "song";
    go(`${base}/item?kind=${encodeURIComponent(kind)}&id=${encodeURIComponent(item.id)}`);
  }

  function togglePreview(e: React.MouseEvent) {
    e.stopPropagation();
    if (isStation) {
      if (currentStation) player.toggle();
      else void player.startRadio(item.id, item.name);
      return;
    }
    if (!item.previewUrl) return;
    if (currentTrack) {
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
