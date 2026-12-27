import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, artUrl } from "../api";
import type { Ceilings, Format, Option, SearchItem } from "../types";
import { GlassButton } from "../components/liquid-glass/glass-button";
import { GlassSelect } from "../components/liquid-glass/glass-select";
import { GlassInput } from "../components/liquid-glass/glass-input";
import { GlassTabs } from "../components/liquid-glass/glass-tabs";
import { toast } from "../shell/Toaster";
import { usePlayer } from "../player/Player";
import { openMvPreview } from "../player/MvPreview";
import { go } from "../nav";
import { bestByCodec } from "../quality";

/**
 * 搜索的共享实现：发现页的内联搜索使用这份流式逻辑。
 */
export type SearchScope = {
  base: string;
  /** 未显式选商店时，结果与下载用哪个地区 */
  region: string;
  regionName: string;
  regions: Option[];
  ceilings: Ceilings;
};

export type SearchCat = "all" | "song" | "album" | "artist" | "music-video";
export type SearchState = "idle" | "streaming" | "done" | "error";

const CAT_LABEL: Record<string, string> = { song: "单曲", album: "专辑", artist: "艺人", "music-video": "MV" };
const FORMAT_MEMO_TTL = 10 * 60_000;
const formatMemo = new Map<string, { formats: Format[]; at: number }>();

function memoizedFormats(id: string): Format[] | undefined {
  const hit = formatMemo.get(id);
  if (!hit) return undefined;
  if (Date.now() - hit.at > FORMAT_MEMO_TTL) {
    formatMemo.delete(id);
    return undefined;
  }
  return hit.formats;
}

function rememberFormats(id: string, formats: Format[]): void {
  if (formats.length > 0) formatMemo.set(id, { formats, at: Date.now() });
}

export function useCatalogSearch(
  scope: SearchScope,
  initial?: { q?: string; region?: string }
) {
  const [q, setQ] = useState(initial?.q ?? "");
  const [region, setRegion] = useState(initial?.region ?? "");
  const [items, setItems] = useState<SearchItem[]>([]);
  const [state, setState] = useState<SearchState>(initial?.q ? "streaming" : "idle");
  const [error, setError] = useState("");
  const [cat, setCat] = useState<SearchCat>("all");
  const [regionName, setRegionName] = useState(scope.regionName);
  const [total, setTotal] = useState(0);
  const abortRef = useRef<AbortController | null>(null);
  const realFormats = useRef(new Map<string, Format[]>());
  const asked = useRef(new Set<string>());
  const [, bump] = useState(0);

  const run = useCallback(
    async (keyword: string, store: string) => {
      const word = keyword.trim();
      if (!word) return;
      abortRef.current?.abort();
      const ac = new AbortController();
      abortRef.current = ac;
      setItems([]);
      setTotal(0);
      setError("");
      setCat("all");
      setState("streaming");
      realFormats.current.clear();
      asked.current.clear();
      const params = new URLSearchParams({ q: word });
      if (store) params.set("region", store);
      try {
        const res = await fetch(`/api/search/stream?${params}`, { credentials: "same-origin", signal: ac.signal });
        if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
        const reader = res.body.getReader();
        const dec = new TextDecoder();
        let buf = "";
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          let nl: number;
          while ((nl = buf.indexOf("\n")) >= 0) {
            const line = buf.slice(0, nl).trim();
            buf = buf.slice(nl + 1);
            if (!line || line.startsWith(":")) continue;
            let ev: any;
            try {
              ev = JSON.parse(line);
            } catch {
              continue;
            }
            if (ev.type === "meta" || ev.t === "meta") setRegionName(ev.regionName || scope.regionName);
            else if (ev.type === "total") setTotal(ev.total || 0);
            else if (ev.type === "item" && ev.item) setItems((prev) => [...prev, ev.item]);
            else if (ev.type === "done") setState("done");
            else if (ev.type === "error") {
              setError(ev.message || "搜索失败");
              setState("error");
            }
          }
        }
        setState((s) => (s === "error" ? s : "done"));
      } catch (e) {
        if ((e as Error).name === "AbortError") return;
        setError((e as Error).message);
        setState("error");
      }
    },
    [scope.regionName]
  );

  useEffect(() => {
    if (initial?.q) void run(initial.q, initial.region ?? "");
    return () => abortRef.current?.abort();
    // 只在挂载时跑一次：后续搜索由用户提交触发
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const reset = useCallback(() => {
    abortRef.current?.abort();
    setItems([]);
    setTotal(0);
    setError("");
    setCat("all");
    setState("idle");
    realFormats.current.clear();
    asked.current.clear();
  }, []);

  const counts = useMemo(() => {
    const c: Record<string, number> = { all: items.length };
    for (const it of items) c[it.type] = (c[it.type] || 0) + 1;
    return c;
  }, [items]);

  const tabs = useMemo(() => {
    /* 数量在手机上会挤掉最后一个分类（MV 被裁切），所以计数由结果区显示；
       这里保留计数供桌面端用，渲染时在小屏隐藏。 */
    const out: { value: SearchCat; label: string; count: number }[] = [{ value: "all", label: "全部", count: counts.all || 0 }];
    for (const t of ["song", "album", "artist", "music-video"] as const) {
      out.push({ value: t, label: CAT_LABEL[t], count: counts[t] || 0 });
    }
    return out;
  }, [counts]);

  const visible = cat === "all" ? items : items.filter((i) => i.type === cat);

  const hydrate = useCallback(async (item: SearchItem) => {
    if (item.type !== "song" || asked.current.has(item.id) || realFormats.current.has(item.id)) return;
    const memo = memoizedFormats(item.id);
    if (memo) {
      realFormats.current.set(item.id, memo);
      bump((v) => v + 1);
      return;
    }
    asked.current.add(item.id);
    try {
      const j = await api.format(item.id, item.enhancedHls);
      if (j.formats?.length) {
        realFormats.current.set(item.id, j.formats);
        rememberFormats(item.id, j.formats);
        bump((v) => v + 1);
      }
    } catch {
      /* specs stay from traits */
    }
  }, []);

  const formatsOf = useCallback(
    (item: SearchItem): Format[] | undefined => realFormats.current.get(item.id) || memoizedFormats(item.id) || item.formats,
    []
  );

  return {
    q,
    setQ,
    region,
    setRegion,
    items,
    state,
    error,
    cat,
    setCat,
    regionName,
    total,
    run,
    reset,
    tabs,
    visible,
    hydrate,
    formatsOf
  };
}

export type CatalogSearch = ReturnType<typeof useCatalogSearch>;

const SEARCH_OPTICS = { refraction: 0 };

/** 关键词 + 商店 + 提交。`compact` 去掉标签，用于发现页的横向内联条。 */
export function SearchForm({
  search,
  regions,
  onSubmit,
  onCancel,
  autoFocus = false,
  compact = false,
  className = ""
}: {
  search: CatalogSearch;
  regions: Option[];
  onSubmit: () => void;
  onCancel?: () => void;
  autoFocus?: boolean;
  compact?: boolean;
  className?: string;
}) {
  const field = (
    <label className="min-w-0 flex-1">
      {!compact && <span className="mb-2 block text-[12px] text-[var(--muted)]">关键词</span>}
      <GlassInput
        size="lg"
        className="w-full bg-white/[0.04]"
        value={search.q}
        onValueChange={search.setQ}
        autoFocus={autoFocus}
        autoComplete="off"
        placeholder="歌名 / 艺人 / 专辑…"
        aria-label="搜索关键词"
        optics={SEARCH_OPTICS}
        onKeyDown={(e) => {
          if (e.key !== "Enter") return;
          e.preventDefault();
          onSubmit();
        }}
      />
    </label>
  );
  const store = (
    <GlassSelect
      label={compact ? "" : "商店"}
      size="lg"
      value={search.region || "__default"}
      onValueChange={(v) => search.setRegion(!v || v === "__default" ? "" : v)}
      options={regions.map((o) => ({ value: o.value || "__default", label: o.value ? o.label : "默认" }))}
      className={compact ? "min-w-0 flex-1 sm:w-40 sm:flex-none" : "w-full sm:w-52"}
    />
  );
  const submit = (
    <GlassButton type="submit" material="tinted" className="h-10 shrink-0 gap-2 accent-solid px-5 text-white">
      {search.state === "streaming" ? (
        <svg viewBox="0 0 24 24" className="h-4 w-4 animate-spin fill-none stroke-current stroke-2" aria-hidden>
          <path d="M20 12a8 8 0 1 1-2.3-5.6M20 4v5h-5" strokeLinecap="round" />
        </svg>
      ) : (
        <svg viewBox="0 0 24 24" className="h-4 w-4 fill-none stroke-current stroke-2" aria-hidden>
          <circle cx="11" cy="11" r="6.5" />
          <path d="m16 16 4 4" strokeLinecap="round" />
        </svg>
      )}
      <span>{search.state === "streaming" ? "搜索中…" : "搜索"}</span>
    </GlassButton>
  );
  const cancel = onCancel ? (
    <GlassButton
      size="md"
      className="h-10 shrink-0 gap-2 !px-3 sm:!px-4"
      onClick={onCancel}
      aria-label="返回发现"
      title="返回发现"
    >
      <svg viewBox="0 0 24 24" className="h-4 w-4 fill-none stroke-current stroke-2" aria-hidden>
        <path d="M19 12H5m6-6-6 6 6 6" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <span className="hidden text-[12px] sm:inline">返回发现</span>
    </GlassButton>
  ) : null;

  if (compact) {
    return (
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onSubmit();
        }}
        className={`flex min-w-0 flex-col gap-3 sm:flex-row sm:items-end ${className}`}
      >
        {field}
        <div className="flex min-w-0 items-end gap-2">
          {store}
          {submit}
          {cancel}
        </div>
      </form>
    );
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit();
      }}
      className={`flex min-w-0 flex-col items-stretch gap-3 sm:flex-row sm:items-end ${className}`}
    >
      {field}
      {store}
      {submit}
      {cancel}
    </form>
  );
}

/** 分类 tabs + 状态 + 结果墙。 */
export function SearchResults({ search, scope }: { search: CatalogSearch; scope: SearchScope }) {
  const player = usePlayer();
  const region = search.region || scope.region;

  if (search.state === "idle") return null;

  if (search.state === "error") {
    return <div className="empty-state empty-state-error">搜索失败：{search.error}</div>;
  }

  return (
    <>
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div className="max-w-full overflow-x-auto pb-1">
          <GlassTabs<SearchCat>
            aria-label="结果分类"
            value={search.cat}
            onValueChange={search.setCat}
            size="sm"
            options={search.tabs.map((t) => ({
              value: t.value,
              label: (
                <>
                  {t.label}
                  <span className="hidden sm:inline"> {t.count}</span>
                </>
              )
            }))}
          />
        </div>
        <span className="text-[12px] text-[var(--dim)]">
          {search.state === "streaming" ? "正在流式载入…" : `${search.total} 条结果`}
        </span>
      </div>

      {search.visible.length === 0 && (
        <div className="empty-state">
          {search.state === "streaming" ? "正在搜索…" : "没有结果。换个关键词，或者换一个商店再试。"}
        </div>
      )}

      {search.visible.length > 0 && (
        <div className="cover-wall">
          {search.visible.map((item) => (
            <ResultCard
              key={item.id}
              item={item}
              base={scope.base}
              region={region}
              ceilings={scope.ceilings}
              formats={search.formatsOf(item)}
              player={player}
              onHover={() => void search.hydrate(item)}
            />
          ))}
        </div>
      )}
    </>
  );
}

function ResultCard({
  item,
  base,
  region,
  ceilings,
  formats,
  player,
  onHover
}: {
  item: SearchItem;
  base: string;
  region: string;
  ceilings: Ceilings;
  formats?: Format[];
  player: ReturnType<typeof usePlayer>;
  onHover: () => void;
}) {
  const [panelOpen, setPanelOpen] = useState(false);
  const [direct, setDirect] = useState(false);
  const byCodec = bestByCodec(formats);
  const art = artUrl(item.artwork, 500);
  const isMV = item.type === "music-video";
  const canDownload = !!item.url && (item.type === "song" || item.type === "album" || isMV);
  const capped = !!(byCodec.alac && ceilings.alacMaxHz && byCodec.alac.sampleRate && byCodec.alac.sampleRate > ceilings.alacMaxHz);
  const currentThis = player.current?.key === item.id;
  const playingThis = currentThis && player.playing;

  const meta = () => {
    const m: Record<string, unknown> = {
      title: item.name,
      artistName: item.artistName,
      albumName: item.type === "album" ? item.name : item.albumName,
      artwork: item.artwork,
      durationMs: item.durationMs
    };
    if (item.type === "album") m.expectedTracks = item.trackCount;
    return m;
  };

  async function download(codec: string) {
    if (!item.url) return;
    try {
      const body: Record<string, unknown> = { url: item.url, codec, meta: meta() };
      if (region) body.region = region;
      if (direct) body.direct = true;
      const { job } = await api.createJob(body);
      toast.success(direct ? `已加入临时下载 #${job.id}` : `已加入队列 #${job.id}`, {
        description: direct ? `${item.name} · 下载后自动删除 NAS 临时文件` : item.name
      });
      window.setTimeout(() => go(`${base}/jobs?job=${job.id}`), 350);
    } catch (e) {
      toast.error("加入队列失败", { description: (e as Error).message });
    }
  }

  function preview() {
    if (!item.previewUrl) return;
    if (isMV) {
      openMvPreview({
        id: item.id,
        title: item.name,
        artist: item.artistName,
        artwork: item.artwork,
        url: item.previewUrl
      });
      return;
    }
    if (currentThis) {
      player.toggle();
      return;
    }
    player.play(
      [{ key: item.id, preview: true, url: item.previewUrl, song: item.name, artist: item.artistName, album: item.albumName, artwork: artUrl(item.artwork, 160) }],
      0
    );
  }

  function openItem() {
    go(`${base}/item?kind=${encodeURIComponent(item.type)}&id=${encodeURIComponent(item.id)}${region ? `&region=${region}` : ""}`);
  }

  const sub =
    item.type === "song" && item.albumName
      ? `${item.artistName || "—"} · ${item.albumName}`
      : item.type === "album"
        ? `${item.artistName || "—"} · 专辑${item.trackCount ? ` ${item.trackCount} 首` : ""}`
        : item.type === "artist"
          ? `${item.artistName || item.name} · 艺人`
          : isMV
            ? `${item.artistName || "—"} · 音乐视频`
            : item.artistName || "—";

  return (
    <article className="cover-card group" data-type={item.type} onMouseEnter={onHover} onFocus={onHover}>
      <div
        className={"card-art" + (art ? "" : " no-art") + (panelOpen ? " is-open" : "")}
        onClick={openItem}
        role="link"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget) return;
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            openItem();
          }
        }}
      >
        {art ? <img src={art} alt={`${item.name} 封面`} loading="lazy" decoding="async" /> : <span className="grid h-full place-items-center text-2xl text-[var(--dim)]">♪</span>}
        {canDownload && (
          <button
            type="button"
            className="dl-btn"
            aria-label={panelOpen ? `收起 ${item.name} 的下载选项` : `下载 ${item.name}`}
            aria-expanded={panelOpen}
            title={panelOpen ? "收起下载选项" : "下载选项"}
            onClick={(e) => {
              e.stopPropagation();
              onHover();
              setPanelOpen((v) => !v);
            }}
          >
            <svg viewBox="0 0 24 24" className="h-4 w-4 fill-none stroke-current stroke-2" aria-hidden>
              <path d="M12 4v11m0 0 4-4m-4 4-4-4M5 20h14" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
        )}
        {item.previewUrl && (
          <button
            className="pv"
            onClick={(e) => { e.stopPropagation(); preview(); }}
            title={isMV ? "试看 30 秒 MV 预告" : "试听 30 秒"}
            aria-label={`${isMV ? "试看" : "试听"} ${item.name}`}
          >
            {!isMV && playingThis ? "⏸" : "▶"}
          </button>
        )}
        {canDownload && (
          <div className="art-panel" onClick={(e) => e.stopPropagation()}>
            <div className="art-panel-in">
              {isMV ? (
                <button className="dl-row" onClick={() => void download("mv")}>
                  <span>下载音乐视频</span>
                  {ceilings.mvMax ? <em>{ceilings.mvMax}p</em> : null}
                </button>
              ) : (
                <>
                  {byCodec.alac || (!byCodec.atmos && !byCodec.aac) ? (
                    <button className="dl-row" onClick={() => void download("alac")}>
                      <span>ALAC</span>
                      <em>{byCodec.alac ? specOf(byCodec.alac, item.type) : specOf(null, item.type)}{capped ? " ⚠" : ""}</em>
                    </button>
                  ) : null}
                  {byCodec.atmos && (
                    <button className="dl-row" onClick={() => void download("atmos")}>
                      <span>Atmos</span>
                      <em>{specOf(byCodec.atmos, item.type)}</em>
                    </button>
                  )}
                  {byCodec.aac && (
                    <button className="dl-row" onClick={() => void download("aac")}>
                      <span>{byCodec.aac.codec === "he-aac" ? "HE-AAC" : "AAC"}</span>
                      <em>{specOf(byCodec.aac, item.type)}</em>
                    </button>
                  )}
                </>
              )}
              <label className="dl-direct" onClick={(e) => e.stopPropagation()}>
                <input type="checkbox" checked={direct} onChange={(e) => setDirect(e.target.checked)} />
                <span>仅下载到本机</span>
              </label>
            </div>
          </div>
        )}
      </div>
      <div className="cover-meta">
        <div className="cover-title" title={item.name}>{item.name}</div>
        <div className="cover-sub" title={sub}>{sub}</div>
        <div className="cover-chips">
          {isMV ? (
            <>
              <span className="chip atmos">MV</span>
              {ceilings.mvMax ? <span className="chip">{ceilings.mvMax}p</span> : null}
            </>
          ) : formats && formats.length > 0 ? (
            <>
              {byCodec.alac && <span className={"chip " + (byCodec.alac.hiRes ? "hires" : "ok")}>{byCodec.alac.hiRes ? "Hi-Res Lossless" : "Lossless"}{capped ? " ⚠" : ""}</span>}
              {byCodec.atmos && <span className="chip atmos">Dolby Atmos</span>}
              {byCodec.aac && <span className="chip">AAC</span>}
            </>
          ) : (item.type === "song" || item.type === "album") ? (
            <span className="chip">音质未取到</span>
          ) : null}
        </div>
      </div>
    </article>
  );
}

function specOf(f: Format | null, type: string): string {
  const d = f && (f.short || f.detail);
  if (d && d !== "未标注") return d;
  return type === "album" ? "逐曲不同" : "读取中";
}
