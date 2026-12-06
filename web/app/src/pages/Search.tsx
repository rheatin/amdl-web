import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Boot } from "../boot";
import { api, artUrl } from "../api";
import type { Format, SearchItem } from "../types";
import { GlassButton } from "../components/liquid-glass/glass-button";
import { GlassSelect } from "../components/liquid-glass/glass-select";
import { GlassInput } from "../components/liquid-glass/glass-input";
import { GlassTabs } from "../components/liquid-glass/glass-tabs";
import { toast } from "../shell/Toaster";
import { Nav } from "../shell/Nav";
import { Toaster } from "../shell/Toaster";
import { usePlayer } from "../player/Player";
import { Panel } from "../shell/Panel";

type SearchBoot = Extract<Boot, { path: "search" }>;
type Cat = "all" | "song" | "album" | "artist" | "music-video";
type State = "idle" | "streaming" | "done" | "error";

const CAT_LABEL: Record<string, string> = { song: "单曲", album: "专辑", artist: "艺人", "music-video": "MV" };

function bucketOf(f: Format): "alac" | "atmos" | "aac" | null {
  if (f.atmos) return "atmos";
  if (f.codec === "alac") return "alac";
  if (f.codec === "aac" || f.codec === "he-aac") return "aac";
  return null;
}

function bestByCodec(formats: Format[] | undefined): Record<string, Format> {
  const out: Record<string, Format> = {};
  for (const f of formats || []) {
    const key = bucketOf(f);
    if (key && !out[key]) out[key] = f;
  }
  return out;
}

export function Search({ boot }: { boot: SearchBoot }) {
  const [q, setQ] = useState(boot.q);
  const [region, setRegion] = useState(boot.region);
  const [items, setItems] = useState<SearchItem[]>([]);
  const [state, setState] = useState<State>(boot.q ? "streaming" : "idle");
  const [error, setError] = useState("");
  const [cat, setCat] = useState<Cat>("all");
  const [regionName, setRegionName] = useState(boot.regionName);
  const [total, setTotal] = useState(0);
  const abortRef = useRef<AbortController | null>(null);
  const realFormats = useRef(new Map<string, Format[]>());
  const asked = useRef(new Set<string>());
  const [, bump] = useState(0);
  const player = usePlayer();

  const run = useCallback(async (keyword: string, store: string) => {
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
    const params = new URLSearchParams({ q: keyword });
    if (store) params.set("region", store);
    window.history.replaceState(null, "", `${boot.base}/search?${params}`);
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
          if (ev.type === "meta" || ev.t === "meta") setRegionName(ev.regionName || boot.regionName);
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
  }, [boot.base, boot.regionName]);

  useEffect(() => {
    if (boot.q) void run(boot.q, boot.region);
    return () => abortRef.current?.abort();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const keyword = q.trim();
    if (!keyword) return;
    void run(keyword, region);
  }

  const counts = useMemo(() => {
    const c: Record<string, number> = { all: items.length };
    for (const it of items) c[it.type] = (c[it.type] || 0) + 1;
    return c;
  }, [items]);

  const tabs = useMemo(() => {
    const out: { value: Cat; label: string }[] = [{ value: "all", label: `全部 ${counts.all || ""}`.trim() }];
    for (const t of ["song", "album", "artist", "music-video"] as const) {
      out.push({ value: t, label: `${CAT_LABEL[t]} ${counts[t] || 0}` });
    }
    return out;
  }, [counts]);

  const visible = cat === "all" ? items : items.filter((i) => i.type === cat);

  async function hydrate(item: SearchItem) {
    if (item.type !== "song" || asked.current.has(item.id) || realFormats.current.has(item.id)) return;
    asked.current.add(item.id);
    try {
      const j = await api.format(item.id, item.enhancedHls);
      if (j.formats?.length) {
        realFormats.current.set(item.id, j.formats);
        bump((v) => v + 1);
      }
    } catch {
      /* specs stay from traits */
    }
  }

  function formatsOf(item: SearchItem): Format[] | undefined {
    return realFormats.current.get(item.id) || item.formats;
  }

  return (
    <div className="shell">
      <Nav base={boot.base} user={boot.user || ""} current="search" />
      <main className="page">
        <header className="mb-8">
          <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
            <div>
              <h1 className="text-[34px] font-semibold tracking-[-0.03em]">搜索</h1>
              <p className="mt-1 text-[13px] text-[var(--muted)]">
                搜索范围 <b className="text-[var(--fg)]">{regionName}</b>
                {state === "done" && total > 0 ? ` · ${total} 条结果` : ""}
              </p>
            </div>
            <a href={boot.base || "/"} className="text-[13px] text-[var(--muted)] hover:text-[var(--fg)]">← 返回发现</a>
          </div>
          <form onSubmit={submit} className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <label className="min-w-0 flex-1">
              <span className="mb-2 block text-[12px] text-[var(--muted)]">关键词</span>
              <GlassInput
                size="lg"
                className="w-full"
                value={q}
                onValueChange={setQ}
                autoFocus
                autoComplete="off"
                placeholder="歌名 / 艺人 / 专辑…"
                onKeyDown={(e) => {
                  if (e.key !== "Enter") return;
                  e.preventDefault();
                  const keyword = q.trim();
                  if (keyword) void run(keyword, region);
                }}
              />
            </label>
            <GlassSelect
              label="商店"
              value={region || "__default"}
              onValueChange={(v) => setRegion(!v || v === "__default" ? "" : v)}
              options={boot.regions.map((o) => ({ value: o.value || "__default", label: o.value ? o.label : "默认" }))}
              className="w-full sm:w-52"
            />
            <GlassButton type="submit" material="tinted" className="h-12 bg-sky-500 px-6 text-white">
              {state === "streaming" ? "搜索中…" : "搜索"}
            </GlassButton>
          </form>
        </header>

        {state === "idle" && <Panel className="p-10 text-center text-[14px] text-[var(--muted)]">输入关键词，或者粘贴一个 Apple Music 链接到任务页。</Panel>}
        {state === "error" && <Panel className="border-red-500/30 p-6 text-[14px] text-red-300">搜索失败：{error}</Panel>}

        {state !== "idle" && state !== "error" && (
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
            <div className="max-w-full overflow-x-auto pb-1"><GlassTabs<Cat> aria-label="结果分类" value={cat} onValueChange={setCat} options={tabs} size="sm" /></div>
            {state === "streaming" && <span className="text-[12px] text-[var(--dim)]">正在流式载入…</span>}
          </div>
        )}

        {state !== "idle" && state !== "error" && visible.length === 0 && (
          <Panel className="p-10 text-center text-[14px] text-[var(--muted)]">
            {state === "streaming" ? "正在搜索…" : "没有结果。换个关键词，或者换一个商店再试。"}
          </Panel>
        )}

        <Panel className="p-4">
          <div className="cover-wall">
            {visible.map((item) => (
              <ResultCard key={item.id} item={item} boot={boot} formats={formatsOf(item)} player={player} onHover={() => void hydrate(item)} />
            ))}
          </div>
        </Panel>
        <Toaster />
      </main>
    </div>
  );
}

function ResultCard({
  item,
  boot,
  formats,
  player,
  onHover
}: {
  item: SearchItem;
  boot: SearchBoot;
  formats?: Format[];
  player: ReturnType<typeof usePlayer>;
  onHover: () => void;
}) {
  const byCodec = bestByCodec(formats);
  const art = artUrl(item.artwork, 500);
  const isMV = item.type === "music-video";
  const canDownload = !!item.url && (item.type === "song" || item.type === "album" || isMV);
  const capped = !!(byCodec.alac && boot.ceilings.alacMaxHz && byCodec.alac.sampleRate && byCodec.alac.sampleRate > boot.ceilings.alacMaxHz);
  const playingThis = player.current?.key === item.id && player.playing;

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
      if (boot.region) body.region = boot.region;
      const { job } = await api.createJob(body);
      toast.success(`已加入队列 #${job.id}`, { description: item.name });
      window.setTimeout(() => window.location.assign(`${boot.base}/jobs?job=${job.id}`), 350);
    } catch (e) {
      toast.error("加入队列失败", { description: (e as Error).message });
    }
  }

  function preview() {
    if (!item.previewUrl) return;
    if (playingThis) {
      player.toggle();
      return;
    }
    player.play([{ key: item.id, preview: true, url: item.previewUrl, song: item.name, artist: item.artistName, album: item.albumName, artwork: artUrl(item.artwork, 160) }], 0);
  }

  function openItem() {
    window.location.assign(`${boot.base}/item?kind=${encodeURIComponent(item.type)}&id=${encodeURIComponent(item.id)}${boot.region ? `&region=${boot.region}` : ""}`);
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
      <div className={"card-art" + (art ? "" : " no-art")} onClick={openItem} role="link" tabIndex={0} onKeyDown={(e) => e.key === "Enter" && openItem()}>
        {art ? <img src={art} alt={`${item.name} 封面`} loading="lazy" decoding="async" /> : <span className="grid h-full place-items-center text-2xl text-[var(--dim)]">♪</span>}
        {item.previewUrl && (
          <button className="pv" onClick={(e) => { e.stopPropagation(); preview(); }} title="试听 30 秒" aria-label={`试听 ${item.name}`}>
            {playingThis ? "⏸" : "▶"}
          </button>
        )}
        {canDownload && (
          <div className="art-panel" onClick={(e) => e.stopPropagation()}>
            <div className="art-panel-in">
              {isMV ? (
                <button className="dl-row" onClick={() => void download("mv")}>
                  <span>下载音乐视频</span>
                  {boot.ceilings.mvMax ? <em>{boot.ceilings.mvMax}p</em> : null}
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
              {boot.ceilings.mvMax ? <span className="chip">{boot.ceilings.mvMax}p</span> : null}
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
