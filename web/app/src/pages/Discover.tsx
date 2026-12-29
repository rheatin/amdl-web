import { useCallback, useEffect, useRef, useState } from "react";
import { api, artUrl, coverUrl, type ChartSection, type ListeningMix, type ListeningPayload, type ListeningTrack, type RecommendationsPayload, type Shelf, type ShelfItem } from "../api";
import type { Boot } from "../boot";
import { readCache, writeCache } from "../cache";
import { GlassButton } from "../components/liquid-glass/glass-button";
import {
  GlassDropdownMenu,
  GlassDropdownMenuContent,
  GlassDropdownMenuItem,
  GlassDropdownMenuTrigger
} from "../components/liquid-glass/glass-dropdown-menu";
import { toast } from "../shell/Toaster";
import { Nav } from "../shell/Nav";
import { Toaster } from "../shell/Toaster";
import { SearchForm, SearchResults, useCatalogSearch } from "../search/SearchKit";
import { usePlayer } from "../player/Player";
import { openMvPreview } from "../player/MvPreview";
import { go } from "../nav";

type DiscoverBoot = Extract<Boot, { path: "discover" }>;
const CHART_LABEL: Record<string, string> = { song: "歌曲", album: "专辑", playlist: "播放列表", "music-video": "MV", artist: "艺人" };

/** 客户端缓存多久算新鲜。服务端还有更长的 TTL，这里只决定「要不要发请求」。 */
const DISCOVER_TTL = 15 * 60_000;
const CHARTS_TTL = 30 * 60_000;

type CachedDiscover = { shelves: Shelf[]; note?: string; cachedAt?: number };
type CachedCharts = { sections: ChartSection[]; note?: string; cachedAt?: number };
type CachedRecommendations = {
  latestAlbums: ShelfItem[];
  latestSongs: ShelfItem[];
  forYou: ShelfItem[];
  libraryCount?: number;
  cachedAt?: number;
};

/** `at` 是这份数据**从上游取到**的时间，用于页面上的「几点更新」；新鲜度看 sessionStorage 的写入时间。 */
type Snapshot = {
  shelves: Shelf[];
  sections: ChartSection[];
  recs: CachedRecommendations;
  note: string;
  at: number;
};

function cachedSnapshot(region: string): Snapshot | null {
  const d = readCache<CachedDiscover>(`discover:${region}`);
  const c = readCache<CachedCharts>(`charts:${region}`);
  const r = readCache<CachedRecommendations>(`recommendations:${region}`);
  if (!d && !c && !r) return null;
  return {
    shelves: d?.value.shelves ?? [],
    sections: c?.value.sections ?? [],
    recs: r?.value ?? { latestAlbums: [], latestSongs: [], forYou: [] },
    note: d?.value.note || c?.value.note || "",
    at: Math.max(d?.value.cachedAt ?? 0, c?.value.cachedAt ?? 0, r?.value.cachedAt ?? 0)
  };
}

export function Discover({ boot }: { boot: DiscoverBoot }) {
  const [snap, setSnap] = useState<Snapshot | null>(() => cachedSnapshot(boot.storefront));
  const [loaded, setLoaded] = useState(() => snap !== null);
  const [busy, setBusy] = useState(false);
  const [searchOpen, setSearchOpen] = useState(() => Boolean(boot.q));
  const [allShelves, setAllShelves] = useState(false);
  const [listening, setListening] = useState<ListeningPayload | null>(() => readCache<ListeningPayload>("listening")?.value ?? null);
  const mounted = useRef(true);
  const player = usePlayer();

  const scope = {
    base: boot.base,
    region: boot.storefront,
    regionName: boot.regionLabel,
    regions: boot.regions,
    ceilings: boot.ceilings
  };
  const search = useCatalogSearch(scope, { q: boot.q, region: boot.region });
  const searching = search.state !== "idle";

  const load = useCallback(async (force = false) => {
    const region = boot.storefront;
    const d = readCache<CachedDiscover>(`discover:${region}`);
    const c = readCache<CachedCharts>(`charts:${region}`);
    const r = readCache<CachedRecommendations>(`recommendations:${region}`);
    const now = Date.now();
    /* 新鲜度按「本地写入时间」算，而不是上游取数时间 —— 否则服务端缓存命中时会
       每进一次页面都再请求一次（因为上游时间一直很旧）。 */
    const fresh = !force && d && c && r && now - d.at < DISCOVER_TTL && now - c.at < CHARTS_TTL;
    if (fresh) {
      setLoaded(true);
      return;
    }
    setBusy(true);
    try {
      const [dr, cr, rr, lr] = await Promise.allSettled([
        api.discover(force, region),
        api.charts(force, region),
        api.recommendations(force, region),
        api.listening(force)
      ]);
      if (!mounted.current) return;
      const shelves = dr.status === "fulfilled" ? dr.value.shelves || [] : [];
      const sections = cr.status === "fulfilled" ? cr.value.sections || [] : [];
      const rrValue = rr.status === "fulfilled" ? rr.value : null;
      const hasRecData = (value: RecommendationsPayload | null | undefined) =>
        Boolean(value && (value.latestAlbums?.length || value.latestSongs?.length || value.forYou?.length));
      const recs: RecommendationsPayload = hasRecData(rrValue)
        ? rrValue!
        : r?.value ?? { latestAlbums: [], latestSongs: [], forYou: [] };
      const note =
        (dr.status === "fulfilled" ? dr.value.reason || dr.value.note : "") ||
        (cr.status === "fulfilled" ? cr.value.note : "") ||
        "";

      if (dr.status === "fulfilled") {
        writeCache(`discover:${region}`, { shelves, note: dr.value.reason || dr.value.note || "", cachedAt: dr.value.cachedAt });
      }
      if (cr.status === "fulfilled") {
        writeCache(`charts:${region}`, { sections, note: cr.value.note || "", cachedAt: cr.value.cachedAt });
      }
      if (hasRecData(rrValue)) {
        writeCache(`recommendations:${region}`, { ...rrValue!, cachedAt: rrValue!.cachedAt });
      }
      if (lr.status === "fulfilled") {
        setListening(lr.value);
        writeCache("listening", lr.value);
      }

      if (dr.status === "rejected" && !shelves.length) toast.error("获取推荐失败", { description: String(dr.reason) });
      if (cr.status === "rejected" && !sections.length) toast.error("获取榜单失败", { description: String(cr.reason) });

      setSnap((prev) => {
        /* 全部失败且已有旧数据：保留旧数据，不要把页面清空 */
        if (!shelves.length && !sections.length && !recs.latestAlbums.length && !recs.latestSongs.length && prev) return prev;
        return {
          shelves,
          sections,
          recs: {
            latestAlbums: recs.latestAlbums || [],
            latestSongs: recs.latestSongs || [],
            forYou: recs.forYou || []
          },
          note,
          at:
            Math.max(
              dr.status === "fulfilled" ? dr.value.cachedAt ?? 0 : 0,
              cr.status === "fulfilled" ? cr.value.cachedAt ?? 0 : 0,
              rrValue?.cachedAt ?? 0
            ) || Date.now()
        };
      });
      setLoaded(true);
    } finally {
      if (mounted.current) setBusy(false);
    }
  }, [boot.storefront]);

  useEffect(() => {
    mounted.current = true;
    void load(false);
    return () => {
      mounted.current = false;
    };
  }, [load]);

  const shelves = snap?.shelves ?? [];
  const sections = snap?.sections ?? [];
  const recs = snap?.recs ?? { latestAlbums: [], latestSongs: [], forYou: [] };
  const hasRecs = Boolean(recs.latestAlbums.length || recs.latestSongs.length || recs.forYou.length);
  /* 首页主角：优先为你精选里第一条可打开的条目，其次最新发行。 */
  const spotlight = recs.forYou.find((item) => item.url && ITEM_KINDS.has(item.type || "")) ||
    recs.latestAlbums.find((item) => item.url && ITEM_KINDS.has(item.type || "")) ||
    recs.latestSongs.find((item) => item.url && ITEM_KINDS.has(item.type || "")) || null;
  const spotlightKey = spotlight ? `${spotlight.type}:${spotlight.id}` : "";
  const latestAlbums = spotlightKey
    ? recs.latestAlbums.filter((item) => `${item.type}:${item.id}` !== spotlightKey)
    : recs.latestAlbums;
  const latestSongs = spotlightKey
    ? recs.latestSongs.filter((item) => `${item.type}:${item.id}` !== spotlightKey)
    : recs.latestSongs;
  const forYou = spotlightKey
    ? recs.forYou.filter((item) => `${item.type}:${item.id}` !== spotlightKey)
    : recs.forYou;
  const spotlightSource = spotlight
    ? recs.forYou.some((item) => `${item.type}:${item.id}` === spotlightKey)
      ? "为你精选"
      : recs.latestAlbums.some((item) => `${item.type}:${item.id}` === spotlightKey)
        ? "最新发行"
        : "近期热门"
    : "";
  const spotlightCurrent = spotlight ? player.current?.key === spotlight.id : false;
  const spotlightPlaying = spotlightCurrent && player.playing;
  /* 首页已经展示过的条目不再出现在「更多推荐」里；跨货架也去重，
     否则 Apple 的几个货架经常把同一张专辑重复推给用户。 */
  const shown = new Set(
    [...recs.latestAlbums, ...recs.latestSongs, ...recs.forYou].map((item) => `${item.type}:${item.id}`)
  );
  const personalShelves = shelves
    .filter((shelf) => !/最新|新发行/.test(shelf.title))
    .map((shelf) => {
      const items = shelf.items.filter((item) => {
        const key = `${item.type}:${item.id}`;
        if (shown.has(key)) return false;
        shown.add(key);
        return true;
      });
      return { ...shelf, items };
    })
    .filter((shelf) => shelf.items.length > 0);
  /* 「更多推荐」默认只展示前三个货架，避免首页被十几排 Apple 货架拉得过长。 */
  const visibleShelves = allShelves ? personalShelves : personalShelves.slice(0, 3);
  const note = snap?.note ?? "";
  const updated = snap?.at ? new Date(snap.at).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" }) : "";

  function openSearch() {
    setSearchOpen(true);
  }

  /** 内联搜索也写回 URL，刷新/分享后仍能回到同一组结果。 */
  function runSearch() {
    const params = new URLSearchParams();
    if (search.q.trim()) params.set("q", search.q.trim());
    if (search.region) params.set("region", search.region);
    const query = params.toString();
    window.history.replaceState(null, "", `${boot.base || ""}/${query ? `?${query}` : ""}`);
    void search.run(search.q, search.region);
  }

  function closeSearch() {
    setSearchOpen(false);
    search.reset();
    const u = new URL(window.location.href);
    u.searchParams.delete("q");
    u.searchParams.delete("region");
    window.history.replaceState(null, "", u);
  }

  function openSpotlight(el?: HTMLElement) {
    if (!spotlight || !spotlight.url) return;
    if (el) el.style.viewTransitionName = "shared-cover";
    const kind = spotlight.type || "song";
    go(`${boot.base}/item?kind=${encodeURIComponent(kind)}&id=${encodeURIComponent(spotlight.id)}${boot.region ? `&region=${encodeURIComponent(boot.region)}` : ""}`);
  }

  function toggleSpotlight() {
    if (!spotlight?.previewUrl) return;
    if (spotlight.type === "music-video") {
      openMvPreview({
        id: spotlight.id,
        title: spotlight.name,
        artist: spotlight.artistName,
        artwork: spotlight.artwork,
        url: spotlight.previewUrl
      });
      return;
    }
    if (spotlightCurrent) {
      player.toggle();
      return;
    }
    player.play(
      [{
        key: spotlight.id,
        preview: true,
        url: spotlight.previewUrl,
        song: spotlight.name,
        artist: spotlight.artistName,
        artwork: artUrl(spotlight.artwork, 160)
      }],
      0
    );
  }

  return (
    <div className="shell">
      <Nav base={boot.base} user={boot.user || ""} current="discover" />
      <main className="page">
        <section className="mb-10 flex flex-col gap-4 sm:flex-row sm:items-end">
          <div className="min-w-0 shrink-0">
            <h1 className="text-[34px] font-semibold tracking-[-0.03em]">发现</h1>
            <div className="mt-1 text-[13px] text-[var(--muted)]">
              每日更新{updated ? ` · 更新于 ${updated}` : ""}
            </div>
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
                onSubmit={runSearch}
                onCancel={closeSearch}
              />
            ) : (
              <div className="flex items-center gap-2 sm:justify-end">
                {!searchOpen && (
                  <RegionMenu
                    base={boot.base}
                    region={boot.region}
                    storefront={boot.storefront}
                    regionLabel={boot.regionLabel}
                    regions={boot.regions}
                  />
                )}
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
                  className="h-11 accent-solid px-6 text-white"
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

        {!searching && spotlight && (
          <section className="discover-spotlight" aria-label="今日焦点">
            <div className="spotlight-copy">
              <div className="spotlight-eyebrow"><span />DAILY SPOTLIGHT <em>·</em> 今日焦点</div>
              <h2 title={spotlight.name}>{spotlight.name}</h2>
              <p className="spotlight-artist">{spotlight.artistName || "未知艺人"}</p>
              <div className="spotlight-tags">
                <span>{CHART_LABEL[spotlight.type || "song"] || "推荐"}</span>
                {spotlight.releaseDate && <span>{spotlight.releaseDate.slice(0, 10)}</span>}
                {spotlightSource && <span>{spotlightSource}</span>}
              </div>
              <div className="spotlight-actions">
                <GlassButton
                  size="md"
                  material="tinted"
                  className="spotlight-cta accent-solid h-12 px-6"
                  onClick={() => openSpotlight()}
                >
                  打开{CHART_LABEL[spotlight.type || "song"] || "详情"}
                  <svg viewBox="0 0 24 24" className="ml-2 h-4 w-4 fill-none stroke-current stroke-2" aria-hidden>
                    <path d="M5 12h14m-6-6 6 6-6 6" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </GlassButton>
                {spotlight.previewUrl && (
                  <GlassButton size="md" className="spotlight-preview h-12 px-5" onClick={toggleSpotlight}>
                    {spotlight.type === "music-video" ? "试看 30 秒 MV" : spotlightPlaying ? "暂停试听" : "试听 30 秒"}
                  </GlassButton>
                )}
              </div>
            </div>
            <div className="spotlight-visual">
              <span className="spotlight-disc" aria-hidden />
              <button
                type="button"
                className="spotlight-cover"
                aria-label={`打开 ${spotlight.name}`}
                onClick={(e) => openSpotlight(e.currentTarget)}
              >
                {artUrl(spotlight.artwork, 640) ? (
                  <img src={artUrl(spotlight.artwork, 640)} alt="" decoding="async" />
                ) : (
                  <span className="spotlight-fallback" aria-hidden>♪</span>
                )}
                <span className="spotlight-shine" aria-hidden />
                <span className="spotlight-open-hint" aria-hidden>
                  打开{CHART_LABEL[spotlight.type || "song"] || "详情"}
                  <svg viewBox="0 0 24 24" className="ml-1 h-3 w-3 fill-none stroke-current stroke-2">
                    <path d="M7 17 17 7m-7 0h7v7" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </span>
              </button>
            </div>
          </section>
        )}

        {!searching && (latestAlbums.length > 0 || latestSongs.length > 0) && (
          <section className="discover-section">
            <div className="home-section-head">
              <h2>最新发行</h2>
              <span className="home-section-note">按发行日期</span>
            </div>
            <div className="media-sections">
              {latestAlbums.length > 0 && (
                <ShelfSection shelf={{ title: "最新专辑", items: latestAlbums }} base={boot.base} region={boot.storefront} showDate />
              )}
              {latestSongs.length > 0 && (
                <ShelfSection shelf={{ title: "最新单曲", items: latestSongs }} base={boot.base} region={boot.storefront} showDate />
              )}
            </div>
          </section>
        )}

        {!searching && forYou.length > 0 && (
          <section className="discover-section">
            <div className="home-section-head">
              <h2>为你精选</h2>
              <span className="home-section-note">
                {recs.libraryCount === 0 ? "下载几首后推荐会更贴近你" : "结合你的音乐库"}
              </span>
            </div>
            <div className="media-sections">
              <ShelfSection
                shelf={{ title: recs.libraryCount === 0 ? "近期值得一听" : "根据你已下载的音乐", items: forYou }}
                base={boot.base}
                region={boot.storefront}
              />
            </div>
          </section>
        )}

        {!searching && listening && (listening.mixes.length > 0 || listening.stats.topArtists.length > 0) && (
          <section className="discover-section listening-section">
            <div className="home-section-head">
              <h2>Listening DNA</h2>
              <span className="home-section-note">
                {listening.stats.totalPlays > 0
                  ? `${listening.stats.totalPlays} 次播放 · ${listening.stats.uniqueTracks} 首`
                  : "播放几首后开始学习你的偏好"}
              </span>
            </div>
            {listening.stats.topArtists.length > 0 && (
              <div className="dna-tags" aria-label="常听艺人">
                {listening.stats.topArtists.slice(0, 5).map((a) => (
                  <span className="dna-tag" key={a.name}>
                    {a.name}<b>{a.count}</b>
                  </span>
                ))}
              </div>
            )}
            {listening.mixes.length > 0 ? (
              <div className="dna-mixes">
                {listening.mixes.map((mix) => <DnaMixCard key={mix.id} mix={mix} />)}
              </div>
            ) : (
              <p className="empty-copy">播放几首音乐后，这里会生成你的每日混音。</p>
            )}
          </section>
        )}

        {!searching && personalShelves.length > 0 && (
          <section className="discover-section">
            <div className="home-section-head">
              <h2>更多推荐</h2>
              {personalShelves.length > 3 ? (
                <button type="button" className="media-more" aria-expanded={allShelves} onClick={() => setAllShelves((v) => !v)}>
                  {allShelves ? "收起" : `展开全部 ${personalShelves.length}`}
                  <svg viewBox="0 0 24 24" className={"h-3 w-3 fill-none stroke-current stroke-2" + (allShelves ? " rotate-180" : "")} aria-hidden>
                    <path d="m6 9 6 6 6-6" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </button>
              ) : (
                <span className="home-section-note">{personalShelves.length} 个 Apple 货架</span>
              )}
            </div>
            <div className="media-sections">
              {visibleShelves.map((shelf) => <ShelfSection key={shelf.title} shelf={shelf} base={boot.base} region={boot.storefront} />)}
            </div>
          </section>
        )}

        {(!loaded || (busy && !hasRecs)) && !searching && (
          <section className="discover-section" aria-busy="true">
            <div className="home-section-head">
              <h2>正在读取今日推荐</h2>
              <span className="home-section-note">Apple Music</span>
            </div>
            <div className="media-grid discover-skeleton" aria-hidden>
              {Array.from({ length: 6 }, (_, i) => (
                <div className="skeleton-card" key={i}>
                  <span className="skeleton-art" />
                  <span className="skeleton-line" />
                  <span className="skeleton-line short" />
                </div>
              ))}
            </div>
          </section>
        )}

        {!searching && (
          <section className="discover-section">
            <div className="home-section-head">
              <h2>热门榜单</h2>
              {note && <span className="home-section-note">{note}</span>}
            </div>
            {!loaded ? (
              <p className="empty-copy">正在读取…</p>
            ) : sections.length === 0 ? (
              <p className="empty-copy">榜单暂时取不到。</p>
            ) : (
              <div className="media-sections">
                {sections.map((sec) => (
                  <section className="media-section" key={sec.type}>
                    <div className="media-head">
                      <h3>{CHART_LABEL[sec.type] || sec.type} · {sec.chartName}</h3>
                      <span className="media-count">{sec.items.length} 项</span>
                    </div>
                    {sec.type === "song" ? (
                      <SongGrid items={sec.items} base={boot.base} region={boot.storefront} />
                    ) : (
                      <div className="media-grid chart-grid">
                        {sec.items.map((it, i) => <Card key={it.id} item={it} base={boot.base} region={boot.storefront} rank={i + 1} />)}
                      </div>
                    )}
                  </section>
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


function RegionMenu({
  base,
  region,
  storefront,
  regionLabel,
  regions
}: {
  base: string;
  region?: string;
  storefront: string;
  regionLabel: string;
  regions: { value: string; label: string }[];
}) {
  const options = regions.some((r) => r.value === storefront)
    ? regions
    : [{ value: storefront, label: regionLabel }, ...regions];
  const active = region || (options.some((r) => r.value === storefront) ? storefront : "");
  function switchRegion(value: string) {
    /* 服务端 bootDiscover 会读这个 cookie；只写在 URL 里的话，点进专辑再回发现就丢了。 */
    document.cookie = value
      ? `amdl_region=${encodeURIComponent(value)}; path=/; max-age=31536000; samesite=lax`
      : "amdl_region=; path=/; max-age=0; samesite=lax";
    go(value ? `${base}/?region=${encodeURIComponent(value)}` : `${base}/`);
  }
  return (
    <GlassDropdownMenu>
      <GlassDropdownMenuTrigger className="region-trigger-glass" aria-label={`切换商店，当前 ${regionLabel}`}>
        {regionLabel}
        <svg viewBox="0 0 24 24" className="h-3 w-3 fill-none stroke-current stroke-2" aria-hidden>
          <path d="m6 9 6 6 6-6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </GlassDropdownMenuTrigger>
      <GlassDropdownMenuContent align="end" className="region-menu">
        {options.map((r) => (
          <GlassDropdownMenuItem
            key={r.value || "default"}
            className={"region-item" + (r.value === active ? " is-current" : "")}
            onSelect={() => switchRegion(r.value)}
          >
            {r.label}
          </GlassDropdownMenuItem>
        ))}
      </GlassDropdownMenuContent>
    </GlassDropdownMenu>
  );
}

function ShelfSection({ shelf, base, region, showDate = false }: { shelf: Shelf; base: string; region: string; showDate?: boolean }) {
  const [expanded, setExpanded] = useState(false);
  const more = shelf.items.length > 6;
  return (
    <section className="media-section">
      <div className="media-head">
        <h3>{shelf.title}</h3>
        {more && (
          <button
            type="button"
            className="media-more"
            aria-expanded={expanded}
            onClick={() => setExpanded((v) => !v)}
          >
            {expanded ? "收起" : `全部 ${shelf.items.length}`}
            <svg viewBox="0 0 24 24" className={"h-3 w-3 fill-none stroke-current stroke-2" + (expanded ? " rotate-180" : "")} aria-hidden>
              <path d="m6 9 6 6 6-6" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
        )}
      </div>
      <div className={"shelf-scroll" + (shelf.items.length > 2 ? " has-overflow" : "")}>
        <div className={"media-grid shelf-grid" + (expanded ? " is-expanded" : "")}>
          {shelf.items.map((it) => <Card key={it.id} item={it} base={base} region={region} showDate={showDate} />)}
        </div>
      </div>
    </section>
  );
}

function SongGrid({ items, base, region }: { items: ShelfItem[]; base: string; region: string }) {
  return (
    <div className="chart-songs">
      {items.map((it, i) => <SongRow key={it.id} item={it} base={base} region={region} rank={i + 1} />)}
    </div>
  );
}

function SongRow({ item, base, region, rank }: { item: ShelfItem; base: string; region: string; rank: number }) {
  const player = usePlayer();
  const art = artUrl(item.artwork, 96);
  const current = player.current?.key === item.id;
  const playing = current && player.playing;

  function open() {
    go(`${base}/item?kind=song&id=${encodeURIComponent(item.id)}${region ? `&region=${encodeURIComponent(region)}` : ""}`);
  }

  function toggle(e: React.MouseEvent) {
    e.stopPropagation();
    if (!item.previewUrl) return;
    if (current) {
      player.toggle();
      return;
    }
    player.play(
      [{ key: item.id, preview: true, url: item.previewUrl, song: item.name, artist: item.artistName, artwork: artUrl(item.artwork, 160) }],
      0
    );
  }

  return (
    <article
      className="chart-song"
      role="link"
      tabIndex={0}
      aria-label={`${item.name} · ${item.artistName || "未知艺人"}`}
      onClick={open}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          open();
        }
      }}
    >
      <span className="chart-song-rank">{rank}</span>
      <div className="chart-song-art">
        {art ? <img src={art} alt="" loading="lazy" decoding="async" /> : <span aria-hidden>♪</span>}
        {item.previewUrl && (
          <button
            type="button"
            className="chart-song-play"
            aria-label={`${playing ? "暂停" : "试听"} ${item.name}`}
            onClick={toggle}
          >
            {playing ? "⏸" : "▶"}
          </button>
        )}
      </div>
      <div className="min-w-0 flex-1">
        <div className="chart-song-title" title={item.name}>{item.name}</div>
        <div className="chart-song-artist" title={item.artistName}>{item.artistName || "—"}</div>
      </div>
    </article>
  );
}

function DnaMixCard({ mix }: { mix: ListeningMix }) {
  const player = usePlayer();
  const tracks = mix.tracks.map((t: ListeningTrack) => ({
    key: t.key,
    path: t.path,
    song: t.song,
    artist: t.artist,
    album: t.album,
    artwork: coverUrl(t.artwork, 300),
    source: "library" as const
  }));

  function playAt(at: number) {
    if (tracks.length) player.play(tracks, at);
  }

  return (
    <article className="dna-mix">
      <div className="dna-mix-head">
        <div className="min-w-0">
          <h3>{mix.title}</h3>
          <p>{mix.subtitle}</p>
        </div>
        <button type="button" className="dna-play" aria-label={`播放 ${mix.title}`} onClick={() => playAt(0)}>
          <svg viewBox="0 0 24 24" className="h-4 w-4 fill-current" aria-hidden>
            <path d="M8 5.5v13a1 1 0 0 0 1.5.87l10-6.5a1 1 0 0 0 0-1.74l-10-6.5A1 1 0 0 0 8 5.5Z" />
          </svg>
        </button>
      </div>
      <ol className="dna-tracks">
        {mix.tracks.slice(0, 5).map((t, i) => {
          const active = player.current?.path === t.path || player.current?.key === t.key;
          const playing = active && player.playing;
          return (
            <li key={t.key}>
              <button
                type="button"
                className={"dna-track" + (active ? " is-active" : "")}
                onClick={() => (active ? player.toggle() : playAt(i))}
              >
                <span className="dna-track-no">{i + 1}</span>
                <span className="min-w-0 flex-1">
                  <span className="dna-track-name">{t.song}</span>
                  <span className="dna-track-artist">{t.artist}</span>
                </span>
                <span className="dna-track-state" aria-hidden>{playing ? "⏸" : "▶"}</span>
              </button>
            </li>
          );
        })}
      </ol>
      {mix.tracks.length > 5 && <div className="dna-more">还有 {mix.tracks.length - 5} 首</div>}
    </article>
  );
}

const ITEM_KINDS = new Set(["album", "playlist", "song", "music-video", "artist"]);

function Card({ item, base, region, rank, showDate = false }: { item: ShelfItem; base: string; region: string; rank?: number; showDate?: boolean }) {
  const player = usePlayer();
  const art = artUrl(item.artwork, 400);
  const isStation = !ITEM_KINDS.has(item.type || "");
  const currentStation = isStation && player.radioId === item.id;
  const currentTrack = player.current?.key === item.id;
  const playing = (currentStation || currentTrack) && player.playing;

  function open(el?: HTMLElement) {
    /* 电台卡不是一条可打开的记录：点整张卡就进直播流，不再跳 Apple Music 网页 */
    if (isStation) {
      if (currentStation) player.toggle();
      else void player.startRadio(item.id, item.name);
      return;
    }
    if (!item.url) return;
    if (el) el.style.viewTransitionName = "shared-cover";
    const kind = item.type || "song";
    go(`${base}/item?kind=${encodeURIComponent(kind)}&id=${encodeURIComponent(item.id)}${region ? `&region=${encodeURIComponent(region)}` : ""}`);
  }

  function togglePreview(e: React.MouseEvent) {
    e.stopPropagation();
    if (isStation) {
      if (currentStation) player.toggle();
      else void player.startRadio(item.id, item.name);
      return;
    }
    if (!item.previewUrl) return;
    if (item.type === "music-video") {
      openMvPreview({
        id: item.id,
        title: item.name,
        artist: item.artistName,
        artwork: item.artwork,
        url: item.previewUrl
      });
      return;
    }
    if (currentTrack) {
      player.toggle();
      return;
    }
    player.play([{ key: item.id, preview: true, url: item.previewUrl, song: item.name, artist: item.artistName, artwork: artUrl(item.artwork, 160) }], 0);
  }

  return (
    <article className="shelf-card group">
      <div
        className="shelf-art"
        onClick={(e) => open(e.currentTarget)}
        role="link"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget) return;
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            open(e.currentTarget);
          }
        }}
      >
        {rank !== undefined && <span className="chart-rank-badge" aria-label={`第 ${rank} 名`}>{rank}</span>}
        {art ? <img src={art} alt={`${item.name} 封面`} loading="lazy" /> : <span className="shelf-art-fallback" aria-hidden>♪</span>}
        {(item.previewUrl || isStation) && (
          <button
            type="button"
            className="shelf-play"
            aria-label={
              isStation
                ? playing ? "暂停电台" : "连续播放这个电台"
                : item.type === "music-video"
                  ? "播放 30 秒 MV 预告"
                  : playing ? "暂停试听" : "试听 30 秒"
            }
            title={item.type === "music-video" ? "播放 30 秒 MV 预告" : undefined}
            onClick={togglePreview}
          >
            {item.type !== "music-video" && playing ? "⏸" : "▶"}
          </button>
        )}
      </div>
      <div className="shelf-title" title={item.name}>{item.name}</div>
      <div className="shelf-sub" title={item.artistName}>
        {item.artistName || "—"}
        {showDate && item.releaseDate ? <span className="shelf-date"> · {item.releaseDate.slice(0, 10)}</span> : null}
      </div>
    </article>
  );
}
