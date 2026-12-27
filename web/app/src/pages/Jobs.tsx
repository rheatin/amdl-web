import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Boot } from "../boot";
import { api, artUrl, fmtDuration } from "../api";
import type { Job, JobOptions, JobRow, JobStatus, JobSummary, Progress } from "../types";
import { GlassButton } from "../components/liquid-glass/glass-button";
import { GlassSelect } from "../components/liquid-glass/glass-select";
import { GlassInput } from "../components/liquid-glass/glass-input";
import { GlassTabs } from "../components/liquid-glass/glass-tabs";
import { GlassPopover, GlassPopoverClose, GlassPopoverContent, GlassPopoverDescription, GlassPopoverTitle, GlassPopoverTrigger } from "../components/liquid-glass/glass-popover";
import { toast } from "../shell/Toaster";
import { go } from "../nav";
import { Nav } from "../shell/Nav";
import { Toaster } from "../shell/Toaster";
import { useConfirm } from "../shell/Confirm";
import { GlassProgress } from "../shell/Progress";

type JobsBoot = Extract<Boot, { path: "jobs" }>;
type Tab = "all" | "active" | "done";
type Row = JobRow;

const STATUS_TEXT: Record<JobStatus, string> = {
  queued: "等待",
  running: "进行中",
  done: "完成",
  partial: "部分完成",
  failed: "失败",
  cancelled: "已取消"
};
const INSPECT_TEXT: Record<JobStatus, string> = { ...STATUS_TEXT, running: "实时" };
const ACTIVE: JobStatus[] = ["queued", "running"];
const REGION_TEXT: Record<string, string> = {
  none: "没有地区覆盖",
  same_region: "与链接一致",
  ok: "已改写为目标区",
  matched: "找到等价记录",
  not_in_target: "目标区没有这条记录",
  unprobed: "未探测",
  probe_failed: "探测失败",
  rewrite_failed: "改写失败"
};

/** 任务页选项胶囊:比原生小方框更清晰的选中态。 */
function JobOptionChip({ checked, onChange, label, compact = false }: { checked: boolean; onChange: (v: boolean) => void; label: string; compact?: boolean }) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      className={`job-option-chip${checked ? " is-on" : ""}${compact ? " job-option-chip--compact" : ""}`}
      onClick={() => onChange(!checked)}
    >
      <span className="job-option-mark" aria-hidden>
        {checked && (
          <svg viewBox="0 0 12 12" fill="none" stroke="currentColor">
            <path d="M2.2 6.2 4.9 8.9 9.8 3.3" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        )}
      </span>
      <span>{label}</span>
    </button>
  );
}

function rowOf(j: Job): Row {
  const { tracks, log, ...rest } = j;
  void log;
  return { ...rest, tracksCount: tracks.length };
}
function linkLabel(url: string): string {
  try {
    const u = new URL(url);
    const p = u.pathname.split("/").filter(Boolean);
    return [decodeURIComponent(p[1] || ""), decodeURIComponent(p[2] || "")].filter(Boolean).join(" · ") || url;
  } catch {
    return url;
  }
}
function barState(r: Row): "run" | "ok" | "bad" | "idle" {
  if (ACTIVE.includes(r.status)) return "run";
  if (r.status === "done") return "ok";
  if (r.status === "partial" || r.status === "failed") return "bad";
  return "idle";
}
function pctOf(r: Row): number {
  const expected = r.meta?.expectedTracks || r.progress?.total || 1;
  const landed = r.tracksCount;
  if (ACTIVE.includes(r.status)) return r.progress?.pct ?? 0;
  if (r.status === "done") return 100;
  const landedPct = Math.round((landed / expected) * 100);
  const summaryPct = r.summary ? Math.round((r.summary.completed / Math.max(1, r.summary.total)) * 100) : 0;
  return Math.min(100, Math.max(landedPct, summaryPct));
}

export function Jobs({ boot }: { boot: JobsBoot }) {
  const [rows, setRows] = useState<Row[]>(boot.jobs);
  const [selectedId, setSelectedId] = useState<number | null>(boot.selectedId);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [detail, setDetail] = useState<Job | null>(null);
  const [lines, setLines] = useState<string[]>([]);
  const [tab, setTab] = useState<Tab>("all");
  const [url, setUrl] = useState("");
  const [region, setRegion] = useState("");
  const [autoMatch, setAutoMatch] = useState(false);
  const [override, setOverride] = useState(false);
  const [direct, setDirect] = useState(false);
  const [opts, setOpts] = useState<JobOptions>(boot.opts);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState("");
  const consoleRef = useRef<HTMLPreElement | null>(null);
  const { confirm, node: confirmNode } = useConfirm();

  const selectedRow = rows.find((r) => r.id === selectedId) || null;
  const activeCount = rows.filter((r) => ACTIVE.includes(r.status)).length;

  const refresh = useCallback(async () => {
    try {
      const data = await api.jobs();
      setRows(data.jobs.map(rowOf).reverse());
    } catch {
      /* transient */
    }
  }, []);

  useEffect(() => {
    if (activeCount === 0) return;
    const t = window.setInterval(() => void refresh(), 3000);
    return () => window.clearInterval(t);
  }, [activeCount, refresh]);

  useEffect(() => {
    if (selectedId === null) return;
    setDetail(null);
    setLines([]);
    const es = new EventSource(`/api/jobs/${selectedId}/events`);
    es.onmessage = (e) => {
      let ev: any;
      try {
        ev = JSON.parse(e.data);
      } catch {
        return;
      }
      if (ev.type === "hello" && ev.job) {
        setDetail(ev.job as Job);
        setLines((ev.job.log as string[]) || []);
        setRows((prev) => patchRow(prev, ev.job));
      } else if (ev.type === "log" && typeof ev.line === "string") {
        setLines((prev) => {
          const next = prev.length >= 4000 ? prev.slice(prev.length - 3999) : prev.slice();
          next.push(ev.line);
          return next;
        });
      } else if (ev.type === "progress" && ev.progress) {
        setRows((prev) =>
          prev.map((r) => (r.id === selectedId ? { ...r, progress: ev.progress as Progress, status: "running" } : r))
        );
      } else if (ev.type === "status") {
        setRows((prev) =>
          prev.map((r) =>
            r.id === selectedId
              ? { ...r, status: ev.status as JobStatus, error: ev.error ?? r.error, tracksCount: typeof ev.tracks === "number" ? ev.tracks : r.tracksCount }
              : r
          )
        );
        setDetail((d) => (d && d.id === selectedId ? { ...d, status: ev.status as JobStatus, error: ev.error ?? d.error } : d));
      }
    };
    return () => es.close();
  }, [selectedId]);

  useEffect(() => {
    const el = consoleRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lines]);

  /* 手机上的检视器是底部抽屉；打开时锁滚动，并允许 Esc 关闭。 */
  useEffect(() => {
    if (!inspectorOpen || !window.matchMedia("(max-width: 1080px)").matches) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === "Escape") setInspectorOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = previous;
      window.removeEventListener("keydown", onKey);
    };
  }, [inspectorOpen]);

  function select(id: number) {
    if (id === selectedId) {
      setInspectorOpen(true);
      return;
    }
    setSelectedId(id);
    setInspectorOpen(true);
    const u = new URL(window.location.href);
    u.searchParams.set("job", String(id));
    window.history.replaceState(null, "", u);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const raw = url.trim();
    if (!raw) return;
    const isUrl = /^https?:\/\/(music|classical)\.apple\.com\//i.test(raw);
    if (!isUrl) {
      const params = new URLSearchParams({ q: raw });
      if (region) params.set("region", region);
      go(`${boot.base}/search?${params}`);
      return;
    }
    setBusy(true);
    setFormError("");
    try {
      const body: Record<string, unknown> = { url: raw, codec: "alac" };
      if (region) body.region = region;
      if (autoMatch) body.autoMatch = true;
      if (override) body.options = opts;
      if (direct) body.direct = true;
      const { job } = await api.createJob(body);
      toast.success(direct ? `已加入临时下载：#${job.id}` : `已加入队列：#${job.id}`, {
        description: direct ? `${job.meta?.title || ""} · 下载后自动删除 NAS 临时文件` : job.meta?.title || ""
      });
      window.setTimeout(() => go(`${boot.base}/jobs?job=${job.id}`), 450);
    } catch (err) {
      setFormError((err as Error).message);
      setBusy(false);
    }
  }

  async function cancel(id: number) {
    try {
      const { job } = await api.cancelJob(id);
      setRows((prev) => patchRow(prev, job));
      toast(`任务 #${id} 已取消`);
    } catch (e) {
      toast.error("取消失败", { description: (e as Error).message });
    }
  }
  async function retry(id: number) {
    try {
      const { job } = await api.retryJob(id);
      toast.success(`已重试为任务 #${job.id}`);
      window.setTimeout(() => go(`${boot.base}/jobs?job=${job.id}`), 500);
    } catch (e) {
      toast.error("重试失败", { description: (e as Error).message });
    }
  }
  async function remove(id: number) {
    const ok = await confirm({
      title: `删除任务 #${id} 的记录？`,
      body: "只删任务记录，已经下载的文件不会动。",
      confirmLabel: "删除",
      destructive: true
    });
    if (!ok) return;
    try {
      await api.deleteJob(id);
      setRows((prev) => prev.filter((r) => r.id !== id));
      if (selectedId === id) {
        setSelectedId(null);
        setInspectorOpen(false);
      }
      toast(`任务 #${id} 的记录已删除`);
    } catch (e) {
      toast.error("删除失败", { description: (e as Error).message });
    }
  }
  async function clearFinished() {
    const n = rows.length - activeCount;
    const ok = await confirm({
      title: "清空所有已结束的任务记录？",
      body: `将移除 ${n} 条记录，已经下载的文件不会动。`,
      confirmLabel: "清空",
      destructive: true
    });
    if (!ok) return;
    try {
      const { removed } = await api.clearFinished();
      setRows((prev) => prev.filter((r) => ACTIVE.includes(r.status)));
      setSelectedId(null);
      setInspectorOpen(false);
      toast(`已清空 ${removed} 条记录`);
    } catch (e) {
      toast.error("清空失败", { description: (e as Error).message });
    }
  }

  const visible = useMemo(() => {
    if (tab === "active") return rows.filter((r) => ACTIVE.includes(r.status));
    if (tab === "done") return rows.filter((r) => !ACTIVE.includes(r.status));
    return rows;
  }, [rows, tab]);

  const tabs = [
    { value: "all" as Tab, label: `全部 ${rows.length}` },
    { value: "active" as Tab, label: `进行中 ${activeCount}` },
    { value: "done" as Tab, label: `已结束 ${rows.length - activeCount}` }
  ];

  const expected = detail?.meta?.expectedTracks || detail?.progress?.total || selectedRow?.meta?.expectedTracks || selectedRow?.progress?.total || 1;
  const landed = detail?.tracks.length ?? selectedRow?.tracksCount ?? 0;
  const size = (detail?.tracks || []).reduce((a, t) => a + (t.size || 0), 0);
  const runningCount = rows.filter((r) => r.status === "running").length;
  const queuedCount = rows.filter((r) => r.status === "queued").length;

  return (
    <div className="shell">
      <Nav
        base={boot.base}
        user={boot.user || ""}
        current="jobs"
        queue={{ running: rows.filter((r) => r.status === "running").length, pending: rows.filter((r) => r.status === "queued").length }}
      />
      <main className="page">
        <header className="jobs-head">
          <div>
            <div className="jobs-head-eyebrow">DOWNLOAD STUDIO</div>
            <h1>任务</h1>
            <p>粘贴链接直接下载；输入歌名则去搜索。</p>
          </div>
          <span className={"jobs-head-state" + (activeCount ? " is-busy" : "")}>
            <i aria-hidden />
            {activeCount
              ? [runningCount ? `${runningCount} 进行中` : "", queuedCount ? `${queuedCount} 等待` : ""].filter(Boolean).join(" · ")
              : "队列空闲"}
          </span>
        </header>

        <section className="task-composer">
          <div className="task-composer-head">
            <div>
              <span className="task-composer-kicker">NEW DOWNLOAD</span>
              <h2>新建下载</h2>
            </div>
            <span className="task-composer-note">ALAC · Dolby Atmos · AAC · MV</span>
          </div>
          <form onSubmit={submit} className="flex flex-col gap-3">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
              <div className="min-w-0 flex-1">
                <GlassInput
                  size="lg"
                  className="w-full"
                  value={url}
                  onValueChange={setUrl}
                  placeholder="粘贴 music.apple.com 链接，或输入歌名 / 艺人 / 专辑…"
                  autoComplete="off"
                  onKeyDown={(e) => {
                    if (e.key !== "Enter") return;
                    e.preventDefault();
                    (e.currentTarget as HTMLInputElement).form?.requestSubmit();
                  }}
                />
              </div>
              <GlassSelect
                label=""
                size="lg"
                value={region || "__default"}
                onValueChange={(v) => setRegion(!v || v === "__default" ? "" : v)}
                options={boot.regions.map((o) => ({ value: o.value || "__default", label: o.value ? o.label : "跟随链接" }))}
                className="w-full sm:w-48"
              />
              <GlassButton type="submit" material="tinted" className="h-10 accent-solid px-6 text-white" disabled={busy}>
                {busy ? "解析中…" : /^https?:\/\/(music|classical)\.apple\.com\//i.test(url.trim()) ? "加入队列" : "搜索"}
              </GlassButton>
            </div>
            <div className="job-options">
              <div className="job-option-line">
                <JobOptionChip label="目标区没有时自动找等价记录（有下错风险）" checked={autoMatch} onChange={setAutoMatch} />
                <GlassPopover from="top">
                  <GlassPopoverTrigger className="!h-7 !w-7 shrink-0 !px-0 text-[11px]" aria-label="自动匹配说明" title="自动匹配说明">?</GlassPopoverTrigger>
                  <GlassPopoverContent>
                    <div className="w-64 p-4">
                      <GlassPopoverTitle className="text-sm font-semibold">自动匹配</GlassPopoverTitle>
                      <GlassPopoverDescription className="mt-2 text-[12px] leading-5 text-[var(--muted)]">
                        目标商店没有这条记录时，按「艺人相同 + 时长 ±1 秒」在目标区找等价记录。可能找不到（于是回退），也可能匹配到同名翻唱，下载前请核对任务里的匹配信息。
                      </GlassPopoverDescription>
                      <GlassPopoverClose className="mt-3 text-[12px]">知道了</GlassPopoverClose>
                    </div>
                  </GlassPopoverContent>
                </GlassPopover>
              </div>
              <JobOptionChip label="覆盖歌词选项" checked={override} onChange={setOverride} />
              <JobOptionChip label="仅下载到本机（下载后删除临时文件）" checked={direct} onChange={setDirect} />
            </div>
            {override && (
              <div className="grid gap-3 border-t border-white/[0.07] pt-4 sm:grid-cols-2 lg:grid-cols-3">
                <div className="flex flex-wrap items-center gap-2 text-[12px] text-[var(--muted)]">
                  <JobOptionChip compact label="写入歌词标签" checked={!!opts.embedLrc} onChange={(v) => setOpts({ ...opts, embedLrc: v })} />
                  <JobOptionChip compact label="另存 .lrc" checked={!!opts.saveLrcFile} onChange={(v) => setOpts({ ...opts, saveLrcFile: v })} />
                </div>
                <GlassSelect label="歌词粒度" value={opts.lrcType || "lyrics"} onValueChange={(v) => setOpts({ ...opts, lrcType: v || "lyrics" })} options={[{ value: "lyrics", label: "逐行" }, { value: "syllable-lyrics", label: "逐字" }]} />
                <GlassSelect label="附加内容" value={opts.lrcExtra || ""} onValueChange={(v) => setOpts({ ...opts, lrcExtra: v || "" })} options={[{ value: "", label: "无" }, { value: "translation", label: "翻译" }, { value: "pronunciation", label: "罗马音" }]} />
                <GlassSelect label="歌词格式" value={opts.lrcFormat || "lrc"} onValueChange={(v) => setOpts({ ...opts, lrcFormat: v || "lrc" })} options={[{ value: "lrc", label: "LRC" }, { value: "ttml", label: "TTML" }]} />
              </div>
            )}
            {formError && <p className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-[12px] text-red-300">{formError}</p>}
          </form>
        </section>

        <div className="bench">
          <section className="min-w-0">
            <div className="queue-head">
              <GlassTabs<Tab> aria-label="任务筛选" value={tab} onValueChange={setTab} options={tabs} size="sm" />
              {rows.length - activeCount > 0 && (
                <GlassButton size="sm" onClick={() => void clearFinished()}>
                  清空已结束（{rows.length - activeCount}）
                </GlassButton>
              )}
            </div>
            {visible.length === 0 ? (
              <div className="empty-state">队列是空的。把上面的链接或歌名加进来。</div>
            ) : (
              <ul className="job-list" role="listbox" aria-label="下载队列">
                  {visible.map((r) => (
                    <JobRowView key={r.id} row={r} selected={r.id === selectedId} onSelect={() => select(r.id)} onCancel={() => void cancel(r.id)} onRetry={() => void retry(r.id)} onDelete={() => void remove(r.id)} />
                  ))}
              </ul>
            )}
          </section>

          <button
            type="button"
            className={"inspector-backdrop" + (inspectorOpen ? " is-open" : "")}
            onClick={() => setInspectorOpen(false)}
            aria-label="关闭任务详情"
            tabIndex={inspectorOpen ? 0 : -1}
          />
          <aside className={"inspector" + (inspectorOpen ? " is-mobile-open" : "")}>
            <div className="inspector-body">
              <div className="inspector-head">
                <div>
                  <div className="inspector-kicker">INSPECTOR</div>
                  <h2>检视器</h2>
                </div>
                <div className="inspector-head-right">
                  {selectedRow && (
                    <span className={"inspector-state" + (
                      selectedRow.status === "done" ? " is-ok"
                        : selectedRow.status === "failed" ? " is-bad"
                          : selectedRow.status === "partial" ? " is-warn"
                            : ACTIVE.includes(selectedRow.status) ? " is-run" : ""
                    )}>{INSPECT_TEXT[selectedRow.status]}</span>
                  )}
                  <button
                    type="button"
                    className="inspector-close"
                    onClick={() => setInspectorOpen(false)}
                    aria-label="关闭任务详情"
                  >×</button>
                </div>
              </div>
              {!selectedRow ? (
                <p className="text-[13px] leading-6 text-[var(--muted)]">从左侧队列选一条，这里显示它的详情。</p>
              ) : (
                <>
                  <div className="inspector-track">
                    {artUrl(selectedRow.meta?.artwork, 200) ? (
                      <img src={artUrl(selectedRow.meta?.artwork, 200)} alt="" className="inspector-cover" />
                    ) : (
                      <div className="inspector-cover grid place-items-center text-2xl text-[var(--dim)]">♪</div>
                    )}
                    <div className="min-w-0">
                      <div className="inspector-track-title truncate">{selectedRow.meta?.title || linkLabel(selectedRow.url)}</div>
                      <div className="truncate text-[12px] text-[var(--muted)]">{selectedRow.meta?.artistName || `#${selectedRow.id}`}</div>
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        <span className="chip">{selectedRow.codec.toUpperCase()}</span>
                        {selectedRow.meta?.durationMs ? <span className="chip">{fmtDuration(selectedRow.meta.durationMs)}</span> : null}
                        {selectedRow.progress?.spec && ACTIVE.includes(selectedRow.status) ? <span className="chip">{selectedRow.progress.spec}</span> : null}
                      </div>
                    </div>
                  </div>

                  <dl className="inspector-stats">
                    <div><dt>已落盘</dt><dd>{landed} / {expected}</dd></div>
                    <div><dt>体积</dt><dd>{size ? `${(size / 1048576).toFixed(1)} MB` : "—"}</dd></div>
                    <div><dt>警告</dt><dd className={(detail?.summary?.warnings || 0) > 0 ? "text-amber-300" : ""}>{detail?.summary?.warnings ?? "—"}</dd></div>
                    <div><dt>错误</dt><dd className={(detail?.summary?.errors || 0) > 0 ? "text-red-300" : ""}>{detail?.summary?.errors ?? "—"}</dd></div>
                  </dl>

                  {selectedRow.error && <p className={"mt-3 text-[12px] " + (selectedRow.status === "partial" || selectedRow.status === "cancelled" ? "text-amber-300" : "text-red-300")}>{selectedRow.error}</p>}

                  {selectedRow.direct && (
                    <div className="direct-ready">
                      {selectedRow.directCleaned ? (
                        <p>临时文件已清理（下载完成或超时）。</p>
                      ) : selectedRow.status === "done" || selectedRow.status === "partial" ? (
                        <>
                          <a
                            className="direct-ready-link"
                            href={`/api/jobs/${selectedRow.id}/direct`}
                            onClick={() => window.setTimeout(() => void refresh(), 1500)}
                          >↓ 下载到本机</a>
                          <p>浏览器下载完成后，NAS 上的临时文件会自动删除。</p>
                        </>
                      ) : (
                        <p>仅下载到本机：完成后这里会出现下载按钮。</p>
                      )}
                    </div>
                  )}

                  <details className="inspector-disclosure">
                    <summary>元数据地区与选项</summary>
                    <div className="space-y-2 text-[12px] text-[var(--muted)]">
                      {selectedRow.region ? (
                        <>
                          <div>
                            {selectedRow.region.requested || "跟随链接"} → {selectedRow.region.effective || "—"}
                            <span className="ml-2 rounded-full bg-white/[0.06] px-2 py-0.5 text-[11px]">{REGION_TEXT[selectedRow.region.reason] || selectedRow.region.reason}</span>
                          </div>
                          {selectedRow.region.note && <div>{selectedRow.region.note}</div>}
                        </>
                      ) : (
                        <div>无地区覆盖（按链接自带商店）。</div>
                      )}
                      <div>本次覆盖：{Object.keys(selectedRow.options || {}).join(" · ") || "无（按 config.yaml）"}</div>
                      <a className="inline-block text-[var(--accent)]" href={`${boot.base}/jobs/${selectedRow.id}/config`}>查看本任务的 config.yaml</a>
                    </div>
                  </details>

                  <h3 className="mt-5 mb-2 text-[13px] font-medium">引擎输出</h3>
                  <pre ref={consoleRef} className="console">{lines.length ? lines.join("\n") : "（还没有输出）"}</pre>
                </>
              )}
            </div>
          </aside>
        </div>
        <Toaster />
      </main>
      {confirmNode}
    </div>
  );
}

function patchRow(rows: Row[], job: Job): Row[] {
  const r = rowOf(job);
  return rows.map((x) => (x.id === r.id ? { ...x, ...r, progress: job.progress ?? x.progress } : x));
}

function JobRowView({ row, selected, onSelect, onCancel, onRetry, onDelete }: {
  row: Row;
  selected: boolean;
  onSelect: () => void;
  onCancel: () => void;
  onRetry: () => void;
  onDelete: () => void;
}) {
  const active = ACTIVE.includes(row.status);
  const expected = row.meta?.expectedTracks || row.progress?.total || 1;
  const landed = row.tracksCount;
  const pct = pctOf(row);
  const bs = barState(row);
  const art = artUrl(row.meta?.artwork, 160);
  const title = row.meta?.title || linkLabel(row.url);
  const warnings = row.summary?.warnings || 0;
  const errors = row.summary?.errors || 0;
  return (
    <li className={"job-row" + (selected ? " is-selected" : "")} role="option" aria-selected={selected} tabIndex={0} onClick={onSelect} onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onSelect();
        }
      }}>
      <div className="job-art">
        {art ? <img src={art} alt="" /> : <span>♪</span>}
        {row.status === "done" && <i className="job-tick">✓</i>}
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="job-title truncate text-[13px] font-medium" title={row.url}>{title}</span>
          <span className={"tag " + (row.status === "done" ? "ok" : row.status === "partial" ? "hires" : row.status === "failed" ? "bad" : "")}>{STATUS_TEXT[row.status]}</span>
          <span className="chip hidden sm:inline">{row.codec.toUpperCase()}</span>
          {row.direct && <span className="chip">仅本机</span>}
        </div>
        <div className="truncate text-[11px] text-[var(--muted)]">
          {row.meta ? [row.meta.artistName, row.meta.albumName].filter(Boolean).join(" · ") || `#${row.id}` : `#${row.id} · ${new Date(row.createdAt).toLocaleDateString()}`}
        </div>
        {!(bs === "bad" && landed === 0) && <GlassProgress pct={pct} state={bs} />}
        <div className="mt-1 flex items-center justify-between text-[11px]">
          <span className={active ? "text-[var(--accent)]" : bs === "bad" ? "text-red-300" : "text-[var(--muted)]"}>
            {active ? `${Math.round(pct)}%` : `${landed} / ${expected}`}
            {active && row.progress?.title ? ` · ${row.progress.title}` : ""}
            {!active && warnings ? ` · 警告 ${warnings}` : ""}
            {!active && errors ? ` · 错误 ${errors}` : ""}
          </span>
          <span className="job-actions">
            {active && row.progress?.rate ? <span className="text-[var(--dim)]">{row.progress.rate}</span> : null}
            {active ? (
              <button type="button" className="job-action" onClick={(e) => { e.stopPropagation(); onCancel(); }}>取消</button>
            ) : (
              <>
                <button type="button" className="job-action" onClick={(e) => { e.stopPropagation(); onRetry(); }}>重试</button>
                <button type="button" className="job-action job-action-danger" aria-label={`删除任务记录 ${row.id}`} onClick={(e) => { e.stopPropagation(); onDelete(); }}>删除</button>
              </>
            )}
          </span>
        </div>
      </div>
    </li>
  );
}
