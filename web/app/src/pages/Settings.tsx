import { useEffect, useMemo, useState } from "react";
import type { Boot } from "../boot";
import { api } from "../api";
import { clearCache } from "../cache";
import type { Field, LyricSourcesPayload } from "../types";
import { GlassButton } from "../components/liquid-glass/glass-button";
import { GlassDialog, GlassDialogContent, GlassDialogDescription, GlassDialogTitle } from "../components/liquid-glass/glass-dialog";
import { GlassSelect } from "../components/liquid-glass/glass-select";
import { GlassInput } from "../components/liquid-glass/glass-input";
import { Switch } from "../components/liquid-glass/controls/Switch";
import { RangeSlider } from "../components/liquid-glass/controls/RangeSlider";
import { usePlayer } from "../player/Player";
import { CHROME_DELAY_OPTIONS, usePlayerPrefs } from "../player/prefs";
import { toast } from "../shell/Toaster";
import { Nav } from "../shell/Nav";
import { Toaster } from "../shell/Toaster";

type SettingsBoot = Extract<Boot, { path: "settings" }>;

const GROUPS: { title: string; names: string[] }[] = [
  { title: "音质上限", names: ["alacMax", "atmosMax", "aacType"] },
  { title: "MV", names: ["mvMax", "mvAudioType"] },
  { title: "歌词", names: ["lyricsEmbed", "lyricsSaveFile", "lyricsType", "lyricsExtra", "lyricsFormat"] },
  { title: "地区与语言", names: ["storefront", "language"] }
];

const META: Record<string, { label: string; unit?: string; hint?: string }> = {
  alacMax: { label: "ALAC 采样率上限", unit: "Hz" },
  atmosMax: { label: "Atmos 码率上限", unit: "kbps" },
  aacType: { label: "AAC 流配置" },
  mvMax: { label: "MV 纵向分辨率上限", unit: "p" },
  mvAudioType: { label: "MV 音轨" },
  lyricsEmbed: { label: "把歌词写进标签" },
  lyricsSaveFile: { label: "另存 .lrc 文件" },
  lyricsType: { label: "歌词粒度" },
  lyricsExtra: { label: "附加内容" },
  lyricsFormat: { label: "歌词格式" },
  storefront: { label: "店铺地区", hint: "两位小写字母，如 cn / jp" },
  language: { label: "元数据语言", hint: "如 zh-Hans-CN / en-US" }
};

const LYRIC_SOURCE_DESC: Record<string, string> = {
  jellyfin: "Jellyfin 自带歌词，不访问外网；通常是逐行或纯文本。",
  apple: "通过 wrapper-lite 获取 Apple Music TTML，支持逐字歌词。",
  netease: "网易云音乐公开接口，支持 YRC 逐字与 LRC 逐行歌词。",
  lrclib: "开源歌词库，逐行 LRC 与纯文本兜底。"
};
const LYRIC_FORMAT_LABEL: Record<string, string> = {
  auto: "自动识别",
  lrc: "LRC",
  ttml: "TTML",
  text: "纯文本"
};

const OPTION: Record<string, Record<string, string>> = {
  aacType: { "aac-lc": "AAC-LC", aac: "AAC", "aac-binaural": "AAC 双声道", "aac-downmix": "AAC 下混" },
  mvAudioType: { atmos: "Atmos", ac3: "AC3", aac: "AAC" },
  lyricsEmbed: { true: "开", false: "关" },
  lyricsSaveFile: { true: "开", false: "关" },
  lyricsType: { lyrics: "逐行", "syllable-lyrics": "逐字" },
  lyricsExtra: { "": "无", translation: "翻译", pronunciation: "罗马音" },
  lyricsFormat: { lrc: "LRC", ttml: "TTML" }
};

function valuesOf(fields: Field[]): Record<string, string> {
  return Object.fromEntries(fields.map((f) => [f.name, f.value]));
}

export function Settings({ boot }: { boot: SettingsBoot }) {
  const player = usePlayer();
  const [prefs, setPrefs] = usePlayerPrefs();
  const [fields, setFields] = useState<Field[]>(boot.fields);
  const [values, setValues] = useState<Record<string, string>>(() => valuesOf(boot.fields));
  const [message, setMessage] = useState("");
  const [code, setCode] = useState("");
  const [tfa, setTfa] = useState("");
  const [fileOpen, setFileOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [lyricSources, setLyricSources] = useState<LyricSourcesPayload | null>(null);
  const [lyricBusy, setLyricBusy] = useState(false);
  const [srcName, setSrcName] = useState("");
  const [srcUrl, setSrcUrl] = useState("");
  const [srcFormat, setSrcFormat] = useState("auto");
  const [srcNote, setSrcNote] = useState("");
  const dirty = useMemo(() => fields.filter((f) => values[f.name] !== f.value), [fields, values]);
  const byName = useMemo(() => new Map(fields.map((f) => [f.name, f])), [fields]);

  useEffect(() => {
    let alive = true;
    api.lyricSources()
      .then((data) => { if (alive) setLyricSources(data); })
      .catch((err) => { if (alive) setSrcNote((err as Error).message || "读取歌词来源失败"); });
    return () => { alive = false; };
  }, []);

  async function updateLyricSources(body: Parameters<typeof api.saveLyricSources>[0]): Promise<boolean> {
    setLyricBusy(true);
    setSrcNote("");
    try {
      const next = await api.saveLyricSources(body);
      setLyricSources(next);
      toast.success("歌词来源已更新");
      return true;
    } catch (err) {
      setSrcNote((err as Error).message || "更新歌词来源失败");
      toast.error("更新歌词来源失败", { description: (err as Error).message });
      return false;
    } finally {
      setLyricBusy(false);
    }
  }

  async function addLyricSource(e: React.FormEvent) {
    e.preventDefault();
    if (!srcName.trim() || !srcUrl.trim()) {
      setSrcNote("请填写来源名称和 URL 模板");
      return;
    }
    const ok = await updateLyricSources({
      add: { name: srcName.trim(), urlTemplate: srcUrl.trim(), format: srcFormat }
    });
    if (ok) {
      setSrcName("");
      setSrcUrl("");
      setSrcFormat("auto");
    }
  }

  async function save(): Promise<void> {
    if (dirty.length === 0) {
      setMessage("没有变化");
      return;
    }
    setMessage("");
    setSaving(true);
    const payload = Object.fromEntries(dirty.map((f) => [f.name, values[f.name] ?? ""]));
    try {
      const res = await api.saveConfig(payload);
      setFields(res.fields);
      setValues(valuesOf(res.fields));
      /* 地区/语言/凭据变了：清掉发现页的浏览器缓存，下次进入重新取 */
      clearCache("discover");
      clearCache("charts");
      setMessage(res.written.length ? `已写入 ${res.written.length} 项，立即生效（备份 config.yaml.bak）` : "写入完成，但值没有变化");
      toast.success("已保存");
    } catch (err) {
      setMessage((err as Error).message);
      toast.error("保存失败", { description: (err as Error).message });
    } finally {
      setSaving(false);
    }
  }

  function revert() {
    setValues(valuesOf(fields));
    setMessage("已放弃修改");
  }

  async function submit2fa(e: React.FormEvent) {
    e.preventDefault();
    const clean = code.replace(/\s+/g, "");
    if (!/^\d{4,8}$/.test(clean)) {
      setTfa("验证码应是 4–8 位数字");
      return;
    }
    try {
      await api.submit2fa(clean);
      setTfa("已提交。Apple 那边验证通过后，wrapper-lite 会自行续上会话。");
      setCode("");
    } catch (err) {
      setTfa((err as Error).message || "提交失败");
    }
  }

  async function copyText() {
    const text = boot.engineText || "";
    try {
      await navigator.clipboard.writeText(text);
      toast.success("已复制到剪贴板");
    } catch {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.readOnly = true;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(ta);
      if (ok) toast.success("已复制到剪贴板");
      else toast.error("复制失败，请在展开的文件里手动选择");
    }
  }

  const rt = boot.runtime;

  const renderField = (f: Field) => (
    <FieldControl
      key={f.name}
      field={f}
      value={values[f.name] ?? ""}
      onChange={(v) => setValues((prev) => ({ ...prev, [f.name]: v }))}
      dirty={values[f.name] !== f.value}
      className={f.name === "aacType" ? "col-span-2 lg:col-span-1" : ""}
    />
  );

  return (
    <div className="shell">
      <Nav base={boot.base} user={boot.user || ""} current="settings" queue={boot.queue} />
      <main className="page">
        <header className="settings-hero">
          <div className="settings-hero-top">
            <div className="min-w-0">
              <div className="settings-hero-eyebrow">STUDIO SETTINGS</div>
              <h1>配置</h1>
              <p>
                音质、歌词与地区写进 <code>config.yaml</code>，保存后立即生效；端口、路径、并发等部署参数只在 <code>.env</code>，改完需要重建容器。
              </p>
            </div>
            <span className={"settings-sync" + (dirty.length ? " is-dirty" : "")}>
              <i aria-hidden />
              {dirty.length ? `${dirty.length} 项待保存` : "已同步到 config.yaml"}
            </span>
          </div>
          <nav className="settings-jump" aria-label="配置分区">
            <a href="#settings-download">下载设置</a>
            <a href="#settings-runtime">运行信息</a>
            <a href="#settings-play">播放</a>
            <a href="#settings-lyrics">歌词来源</a>
            <a href="#tfa">Apple 2FA</a>
            <a href="#settings-engine">引擎配置</a>
          </nav>
        </header>

        <section className="settings-section" id="settings-download">
          <div className="settings-section-head">
            <div>
              <h2>下载设置</h2>
              <p>只写入白名单字段；部署参数（端口、路径、并发）在 .env，见下方运行信息。</p>
            </div>
            <span className="font-mono text-[11px] text-[var(--dim)]">{boot.engineFile}</span>
          </div>
          {fields.length === 0 ? (
            <p className="text-[13px] text-[var(--muted)]">读不到 <code>{boot.engineFile}</code>，无法编辑。</p>
          ) : (
            <>
              {GROUPS.map((g) => {
                const list = g.names.map((n) => byName.get(n)).filter(Boolean) as Field[];
                if (!list.length) return null;
                const bools = list.filter((f) => f.bool);
                const rest = list.filter((f) => !f.bool);
                const note = g.title === "MV"
                  ? "源不支持所选分辨率时自动降级。"
                  : g.title === "地区与语言"
                    ? "只影响元数据与商店，不改动已下载文件。"
                    : null;
                return (
                  <div key={g.title} className="settings-group">
                    <h3 className="text-[12px] font-semibold tracking-[0.06em] text-[var(--muted)]">{g.title}</h3>
                    {g.title === "歌词" ? (
                      <>
                        <div className="grid grid-cols-2 gap-x-4 gap-y-3 lg:grid-cols-3">
                          {bools.map(renderField)}
                          <p className="hidden self-end pb-3 text-[11px] leading-5 text-[var(--dim)] lg:block">
                            歌词写入音频标签；需要独立文件时再开「另存 .lrc」。
                          </p>
                        </div>
                        <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3 lg:grid-cols-3">
                          {rest.map(renderField)}
                        </div>
                      </>
                    ) : (
                      <div className="grid grid-cols-2 gap-x-4 gap-y-3 lg:grid-cols-3">
                        {list.map(renderField)}
                        {note && <p className="hidden self-end pb-3 text-[11px] leading-5 text-[var(--dim)] lg:block">{note}</p>}
                      </div>
                    )}
                  </div>
                );
              })}
            </>
          )}
        </section>

        <div className="settings-columns">
          <section className="settings-section" id="settings-runtime">
            <div className="settings-section-head"><h2>运行信息</h2></div>
            <dl className="kv">
              <Row k="wrapper-lite 后端" v={rt.liteServer} note="LITE_SERVER" />
              <Row k="ripper 可执行" v={rt.engineBin} note="ENGINE_BIN" />
              <Row k="ripper 工作目录" v={rt.engineDir} note="ENGINE_DIR" />
              <Row k="音乐目录" v={rt.musicDir} note="MUSIC_DIR" />
              <Row k="状态目录" v={rt.dataDir} note="DATA_DIR" />
              <Row k="wrapper 数据目录" v={rt.wrapperDataDir} note="WRAPPER_DATA_DIR（2FA 验证码写在这里）" />
              <Row k="进程属主 / 属组" v={`${rt.puid}:${rt.pgid}`} note="PUID/PGID" />
              <Row k="任务并发" v={String(rt.concurrency)} note="JOB_CONCURRENCY" />
              <Row k="单任务超时 / 日志行数" v={`${rt.jobTimeoutSec} 秒 / ${rt.logLines} 行`} note="JOB_TIMEOUT_SEC / JOB_LOG_LINES" />
              <Row k="下载后文件权限" v={rt.fileMode === "keep" ? "keep —— 保持引擎默认（600）" : rt.fileMode} note="FILE_MODE" />
              <Row k="会话有效期" v={`${rt.sessionDays} 天`} note="SESSION_DAYS" />
              <Row k="信任反向代理" v={rt.trustProxy ? "是" : "否"} note="TRUST_PROXY" />
              <Row k="出网代理" v={rt.proxy || "直连（未设置）"} note="HTTP_PROXY / HTTPS_PROXY" />
              <Row k="时区" v={rt.tz || "（未设置 TZ，容器默认 UTC）"} note="TZ" />
              <Row k="第三方歌词" v={rt.lyricsThirdParty ? "服务端允许（Apple / 网易云 / LRCLIB / 自定义）" : "服务端已关闭（仅 Jellyfin 原生）"} note="LYRICS_THIRD_PARTY" />
              <Row k="队列" v={`进行中 ${boot.queue.running} · 等待 ${boot.queue.pending}`} />
            </dl>
          </section>

          <div className="settings-stack">
            <section className="settings-section" id="settings-play">
              <div className="settings-section-head"><h2>播放与歌词</h2></div>
              <div className="max-w-xs">
                <RangeSlider value={player.volume} onChange={player.setVolume} min={0} max={1} step={0.01} size="sm" label="音量" color="#e6cfaa" />
              </div>
              <div className="pref-list">
                <div className="pref-row">
                  <div className="pref-copy">
                    <div className="pref-title">第三方歌词</div>
                    <p className="pref-desc">Apple Music / 网易云逐字优先，LRCLIB 兜底；关闭后只用 Jellyfin 原生歌词。</p>
                    {!rt.lyricsThirdParty && (
                      <p className="pref-warn">服务端 LYRICS_THIRD_PARTY=false，当前仅使用 Jellyfin 原生歌词。</p>
                    )}
                  </div>
                  <Switch
                    label=""
                    checked={rt.lyricsThirdParty && prefs.thirdPartyLyrics}
                    onChange={(v) => setPrefs({ thirdPartyLyrics: v })}
                    size="sm"
                    color="#e6cfaa"
                    disabled={!rt.lyricsThirdParty}
                  />
                </div>
                <div className="pref-row">
                  <div className="pref-copy">
                    <div className="pref-title">控件自动隐藏</div>
                    <p className="pref-desc">全屏歌词与播放器顶部按钮空闲后淡出，移动鼠标、滚动或聚焦时恢复。</p>
                  </div>
                  <Switch
                    label=""
                    checked={prefs.autoHideChrome}
                    onChange={(v) => setPrefs({ autoHideChrome: v })}
                    size="sm"
                    color="#e6cfaa"
                  />
                </div>
                <div className="pref-row">
                  <div className="pref-copy">
                    <div className="pref-title">隐藏延迟</div>
                    <p className="pref-desc">停止操作多久后隐藏歌词与顶部控件。</p>
                  </div>
                  <div className="w-32 shrink-0">
                    <GlassSelect
                      label=""
                      size="sm"
                      value={String(prefs.chromeHideDelayMs)}
                      onValueChange={(v) => {
                        if (v) setPrefs({ chromeHideDelayMs: Number(v) });
                      }}
                      options={CHROME_DELAY_OPTIONS}
                      disabled={!prefs.autoHideChrome}
                      className="w-full"
                    />
                  </div>
                </div>
              </div>
              <p className="mt-4 text-[12px] leading-6 text-[var(--muted)]">
                以上播放偏好保存在当前浏览器，修改后立即生效；音量仅保留本次会话。音质、地区与语言以上方「下载设置」为准。
              </p>
            </section>

            <section className="settings-section" id="tfa">
              <div className="settings-section-head"><h2>提交 Apple 2FA 验证码</h2></div>
              <p className="mb-3 text-[12px] leading-5 text-[var(--muted)]">
                wrapper-lite 需要重新验证 Apple 账号时，在这里填入手机上收到的验证码即可，无需登录 NAS 改文件。
              </p>
              <form onSubmit={submit2fa} className="flex flex-wrap items-end gap-2.5">
                <label className="w-full sm:w-52">
                  <span className="mb-1.5 block text-[12px] font-medium text-[var(--muted)]">验证码</span>
                  <GlassInput size="md" className="w-full" value={code} onValueChange={setCode} inputMode="numeric" autoComplete="one-time-code" placeholder="6 位验证码" />
                </label>
                <GlassButton type="submit" size="lg" material="tinted" className="h-9 accent-solid px-4 text-white">提交</GlassButton>
                {tfa && <span className="text-[12px] text-[var(--muted)]">{tfa}</span>}
              </form>
            </section>
          </div>
        </div>

        <section className="settings-section" id="settings-lyrics">
          <div className="settings-section-head">
            <div>
              <h2>歌词来源</h2>
              <p>自动模式优先选择逐字歌词，其次逐行歌词。内置来源可开关，也可以手动添加自定义 HTTP 歌词源；保存后立即生效。</p>
            </div>
            <span className="font-mono text-[11px] text-[var(--dim)]">lyric-sources.json</span>
          </div>
          {!lyricSources ? (
            <p className="mt-3 text-[12px] text-[var(--muted)]">{srcNote || "正在读取歌词来源…"}</p>
          ) : (
            <>
              {!lyricSources.serverEnabled && (
                <p className="pref-warn mb-2">服务端 LYRICS_THIRD_PARTY=false：当前只会使用 Jellyfin 原生歌词。</p>
              )}
              <div className="pref-list lyric-source-builtins">
                {lyricSources.builtin.map((p) => (
                  <div className="pref-row" key={p.id}>
                    <div className="pref-copy">
                      <div className="pref-title">{p.label}</div>
                      <p className="pref-desc">{LYRIC_SOURCE_DESC[p.id] || (p.wordCapable ? "支持逐字歌词" : "逐行 / 纯文本")}</p>
                    </div>
                    <Switch
                      label=""
                      checked={p.id === "jellyfin" ? true : p.enabled}
                      onChange={(v) => void updateLyricSources({ builtin: { [p.id]: v } })}
                      size="sm"
                      color="#e6cfaa"
                      disabled={Boolean(p.locked) || lyricBusy}
                    />
                  </div>
                ))}
              </div>

              <div className="lyric-source-custom-head">
                <h3>自定义来源</h3>
                <span>{lyricSources.custom.length} / 12</span>
              </div>
              <p className="lyric-source-hint">
                URL 模板支持 <code>{"{title}"}</code> <code>{"{artist}"}</code> <code>{"{album}"}</code> <code>{"{duration}"}</code> <code>{"{id}"}</code>，值会自动 URL 编码；响应可以是 LRC、TTML、纯文本，或包含 lyrics / lrc / syncedLyrics / ttml / lines 的 JSON。
              </p>
              {lyricSources.custom.length === 0 ? (
                <p className="empty-copy">还没有自定义来源。</p>
              ) : (
                <div className="lyric-source-list">
                  {lyricSources.custom.map((c) => (
                    <div className="lyric-source-row" key={c.id}>
                      <div className="lyric-source-meta">
                        <div className="lyric-source-top">
                          <span className="lyric-source-name">{c.name}</span>
                          <span className="chip">{LYRIC_FORMAT_LABEL[c.format] || c.format}</span>
                        </div>
                        <span className="lyric-source-url" title={c.urlTemplate}>{c.urlTemplate}</span>
                      </div>
                      <div className="lyric-source-actions">
                        <Switch
                          label=""
                          checked={c.enabled}
                          onChange={(v) => void updateLyricSources({ update: { id: c.id, enabled: v } })}
                          size="sm"
                          color="#e6cfaa"
                          disabled={lyricBusy}
                        />
                        <GlassButton
                          size="sm"
                          onClick={() => void updateLyricSources({ remove: c.id })}
                          disabled={lyricBusy}
                          aria-label={`删除歌词来源 ${c.name}`}
                        >
                          删除
                        </GlassButton>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <form className="lyric-source-add" onSubmit={(e) => void addLyricSource(e)}>
                <label className="lyric-source-field">
                  <span>名称</span>
                  <GlassInput size="md" className="w-full" value={srcName} onValueChange={setSrcName} placeholder="例如：我的歌词 API" />
                </label>
                <label className="lyric-source-field lyric-source-field-url">
                  <span>URL 模板</span>
                  <GlassInput size="md" className="w-full" value={srcUrl} onValueChange={setSrcUrl} placeholder="https://example.com/lyric?title={title}&artist={artist}" />
                </label>
                <label className="lyric-source-field lyric-source-field-format">
                  <span>响应格式</span>
                  <GlassSelect
                    label=""
                    size="md"
                    value={srcFormat}
                    onValueChange={(v) => setSrcFormat(v || "auto")}
                    options={[
                      { value: "auto", label: "自动识别" },
                      { value: "lrc", label: "LRC" },
                      { value: "ttml", label: "TTML" },
                      { value: "text", label: "纯文本" }
                    ]}
                    className="w-full"
                  />
                </label>
                <GlassButton
                  type="submit"
                  size="md"
                  material="tinted"
                  className="h-9 accent-solid self-end px-4 text-white"
                  disabled={lyricBusy}
                >
                  {lyricBusy ? "保存中…" : "添加来源"}
                </GlassButton>
              </form>
              {srcNote && <p className="lyric-source-note" role="status">{srcNote}</p>}
            </>
          )}
        </section>

        <section className="settings-section" id="settings-engine">
          <div className="settings-section-head">
            <h2>引擎配置 config.yaml</h2>
            {boot.engineText !== null && (
              <GlassButton size="sm" onClick={() => setFileOpen(true)}>查看完整文件</GlassButton>
            )}
          </div>
          {boot.engineText === null ? (
            <p className="mt-3 text-[13px] leading-6 text-[var(--muted)]">
              读不到 <code>{boot.engineFile}</code>。如果这个路径在宿主上是一个目录，说明单文件 bind mount 在文件不存在时被创建成了目录——先 <code>cp config.example.yaml config.yaml</code>，再重启容器。
            </p>
          ) : (
            <p className="mt-3 text-[12px] leading-6 text-[var(--muted)]">
              凭据在展示时打码 · {boot.engineKeys.length} 个键 · {boot.engineText.split("\n").length} 行。写入只发生在白名单字段上。
            </p>
          )}
          {fileOpen && <GlassDialog open onOpenChange={setFileOpen}>
            <GlassDialogContent>
              <div className="flex max-h-[78vh] flex-col gap-3 p-6">
                <GlassDialogTitle className="text-lg font-semibold">引擎配置 config.yaml</GlassDialogTitle>
                <GlassDialogDescription className="break-all font-mono text-[11px] text-[var(--muted)]">{boot.engineFile}</GlassDialogDescription>
                <div className="flex flex-wrap items-center gap-2">
                  <GlassButton size="sm" onClick={() => void copyText()}>复制全文</GlassButton>
                  {boot.secrets.map((s) => (
                    <span key={s.key} className={"chip " + (s.set ? "ok" : "bad")}>{s.key} · {s.set ? "已配置" : "未配置"}</span>
                  ))}
                </div>
                <pre className="console max-h-[52vh] overflow-auto">{boot.engineText}</pre>
                <p className="text-[12px] leading-6 text-[var(--muted)]">凭据、落盘路径与代理不可通过网页修改。</p>
              </div>
            </GlassDialogContent>
          </GlassDialog>}
        </section>


        {dirty.length > 0 && (
          <div className="settings-savebar">
            <span className="settings-savebar-note" aria-live="polite">{message || `${dirty.length} 项未保存`}</span>
            <GlassButton size="md" onClick={revert}>放弃</GlassButton>
            <GlassButton
              size="md"
              material="tinted"
              className="accent-solid text-white"
              onClick={() => void save()}
              disabled={saving}
            >
              {saving ? "保存中…" : "保存"}
            </GlassButton>
          </div>
        )}

        <footer className="settings-footer">
          <a href="https://github.com/WorldObservationLog/wrapper" target="_blank" rel="noreferrer" className="hover:text-[var(--fg)]">wrapper-lite</a>
          <a href="https://github.com/zhaarey/apple-music-downloader" target="_blank" rel="noreferrer" className="hover:text-[var(--fg)]">apple-music-dl</a>
          <a href="/healthz" target="_blank" className="hover:text-[var(--fg)]">/healthz</a>
        </footer>
        <Toaster />
      </main>
    </div>
  );
}

function Row({ k, v, note }: { k: string; v: string; note?: string }) {
  return (
    <>
      <dt>{k}</dt>
      <dd>
        <code>{v}</code>
        {note && <span className="note">{note}</span>}
      </dd>
    </>
  );
}

function FieldControl({ field, value, onChange, dirty, className = "" }: { field: Field; value: string; onChange: (v: string) => void; dirty: boolean; className?: string }) {
  const meta = META[field.name] || { label: field.name };
  const rootClass = (dirty ? "field is-dirty" : "field") + (className ? " " + className : "");
  if (field.bool) {
    return (
      <div className={rootClass}>
        <Switch
          label={meta.label}
          checked={value === "true"}
          onChange={(v) => onChange(v ? "true" : "false")}
          size="sm"
          color="#e6cfaa"
        />
        {dirty && <span className="field-dirty">未保存</span>}
      </div>
    );
  }
  if (field.allowed.length > 0) {
    const raw = field.allowed;
    const hasEmpty = raw.includes("");
    const options = raw.map((v) => ({ value: v === "" ? "__none" : v, label: OPTION[field.name]?.[v] ?? (v || "无") }));
    const shown = hasEmpty && value === "" ? "__none" : value;
    return (
      <div className={rootClass}>
        <span className="mb-1.5 block text-[12px] font-medium text-[var(--muted)]">{meta.label}</span>
        <GlassSelect
          label=""
          size="md"
          value={shown || undefined}
          placeholder="未设置 · 默认"
          onValueChange={(v) => onChange(!v || v === "__none" ? "" : v)}
          options={options}
          className="w-full"
        />
        {dirty && <span className="field-dirty">未保存</span>}
      </div>
    );
  }
  return (
    <label className={rootClass}>
      <span className="mb-1.5 block text-[12px] font-medium text-[var(--muted)]">{meta.label}{meta.unit ? `（${meta.unit}）` : ""}</span>
      <GlassInput
        size="md"
        className="w-full"
        value={value}
        onValueChange={onChange}
        inputMode={field.numeric ? "numeric" : undefined}
        clearable={false}
        placeholder={meta.hint || "未设置 · 默认"}
      />
      {dirty && <span className="field-dirty">未保存</span>}
    </label>
  );
}
