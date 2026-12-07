import { useMemo, useState } from "react";
import type { Boot } from "../boot";
import { api } from "../api";
import { clearCache } from "../cache";
import type { Field } from "../types";
import { GlassButton } from "../components/liquid-glass/glass-button";
import { GlassDialog, GlassDialogContent, GlassDialogDescription, GlassDialogTitle } from "../components/liquid-glass/glass-dialog";
import { GlassActionButton } from "../components/liquid-glass/glass-action-button";
import { GlassSelect } from "../components/liquid-glass/glass-select";
import { GlassInput } from "../components/liquid-glass/glass-input";
import { Switch } from "../components/liquid-glass/controls/Switch";
import { RangeSlider } from "../components/liquid-glass/controls/RangeSlider";
import { usePlayer } from "../player/Player";
import { toast } from "../shell/Toaster";
import { Nav } from "../shell/Nav";
import { Toaster } from "../shell/Toaster";
import { Panel } from "../shell/Panel";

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
  const [fields, setFields] = useState<Field[]>(boot.fields);
  const [values, setValues] = useState<Record<string, string>>(() => valuesOf(boot.fields));
  const [message, setMessage] = useState("");
  const [code, setCode] = useState("");
  const [tfa, setTfa] = useState("");
  const [fileOpen, setFileOpen] = useState(false);

  const dirty = useMemo(() => fields.filter((f) => values[f.name] !== f.value), [fields, values]);
  const byName = useMemo(() => new Map(fields.map((f) => [f.name, f])), [fields]);

  async function save(): Promise<void> {
    if (dirty.length === 0) {
      setMessage("没有变化");
      return;
    }
    setMessage("");
    const payload = Object.fromEntries(dirty.map((f) => [f.name, values[f.name] ?? ""]));
    const res = await api.saveConfig(payload);
    setFields(res.fields);
    setValues(valuesOf(res.fields));
    /* 地区/语言/凭据变了：清掉发现页的浏览器缓存，下次进入重新取 */
    clearCache("discover");
    clearCache("charts");
    setMessage(res.written.length ? `已写入 ${res.written.length} 项，立即生效（备份 config.yaml.bak）` : "写入完成，但值没有变化");
    toast.success("已保存");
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
  const c = boot.ceilings;

  return (
    <div className="shell">
      <Nav base={boot.base} user={boot.user || ""} current="settings" queue={boot.queue} />
      <main className="page">
        <header className="mb-7">
          <h1 className="text-[34px] font-semibold tracking-[-0.03em]">配置</h1>
          <p className="mt-1 max-w-3xl text-[13px] leading-6 text-[var(--muted)]">
            音质、歌词与地区写进 <code>config.yaml</code>，保存后立即生效；端口、路径、并发等部署参数只在 <code>.env</code>，改完需要重建容器。
          </p>
        </header>

        <Panel className="mb-6 p-5 sm:p-6">
          <div className="mb-5 flex items-center justify-between">
            <h2 className="text-[16px] font-semibold">下载设置</h2>
            <span className="font-mono text-[11px] text-[var(--dim)]">{boot.engineFile}</span>
          </div>
          {fields.length === 0 ? (
            <p className="text-[13px] text-[var(--muted)]">读不到 <code>{boot.engineFile}</code>，无法编辑。</p>
          ) : (
            <>
              {GROUPS.map((g) => {
                const list = g.names.map((n) => byName.get(n)).filter(Boolean) as Field[];
                if (!list.length) return null;
                return (
                  <div key={g.title} className="mb-6 border-t border-white/[0.06] pt-5 first:border-t-0 first:pt-0">
                    <h3 className="mb-3 text-[12px] font-semibold tracking-[0.08em] text-[var(--muted)]">{g.title}</h3>
                    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                      {list.map((f) => (
                        <FieldControl
                          key={f.name}
                          field={f}
                          value={values[f.name] ?? ""}
                          onChange={(v) => setValues((prev) => ({ ...prev, [f.name]: v }))}
                          dirty={values[f.name] !== f.value}
                        />
                      ))}
                    </div>
                  </div>
                );
              })}
              <div className="flex flex-wrap items-center gap-3">
                <GlassActionButton
                  material="tinted"
                  className="bg-sky-500 text-white"
                  pendingLabel="保存中"
                  successLabel="已保存"
                  errorLabel="保存失败"
                  resetAfter={1800}
                  onAction={save}
                  onActionError={(e) => {
                    setMessage((e as Error).message);
                    toast.error("保存失败", { description: (e as Error).message });
                  }}
                >
                  保存
                </GlassActionButton>
                <GlassButton onClick={revert} disabled={dirty.length === 0}>放弃修改</GlassButton>
                {dirty.length > 0 && <span className="text-[12px] text-[var(--muted)]">{dirty.length} 项未保存</span>}
                {message && <span className="text-[12px] text-[var(--muted)]">{message}</span>}
              </div>
            </>
          )}
        </Panel>

        <div className="grid gap-6 lg:grid-cols-2">
          <Panel className="p-5 sm:p-6">
            <h2 className="mb-4 text-[16px] font-semibold">运行信息</h2>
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
              <Row k="队列" v={`进行中 ${boot.queue.running} · 等待 ${boot.queue.pending}`} />
            </dl>
          </Panel>

          <Panel className="p-5 sm:p-6">
            <h2 className="mb-4 text-[16px] font-semibold">音质与画质上限</h2>
            <dl className="kv">
              <Row k="ALAC 采样率上限" v={c.alacMaxHz ? `${c.alacMaxHz} Hz` : "未设置（引擎用自身默认值）"} note="alac-max" />
              <Row k="Dolby Atmos 码率上限" v={c.atmosMaxKbps ? `${c.atmosMaxKbps} kbps` : "未设置"} note="atmos-max" />
              <Row k="MV 分辨率 / 音轨" v={c.mvMax ? `${c.mvMax}p${c.mvAudioType ? ` · 音轨 ${c.mvAudioType}` : ""}` : "未设置"} note="mv-max / mv-audio-type" />
              <Row k="AAC 流配置" v={c.aacType || "未设置"} note="aac-type" />
            </dl>
            <p className="mt-4 text-[12px] leading-6 text-[var(--muted)]">
              界面报的是 Apple 的能力，落盘的是引擎上限。两者不一致时，下载面板会标出 ⚠。单位不可换算（Hz / kbps），这里不做猜测。
            </p>

            <h3 className="mt-6 mb-3 text-[16px] font-semibold">播放音量（本次会话）</h3>
            <div className="max-w-xs">
              <RangeSlider value={player.volume} onChange={player.setVolume} min={0} max={1} step={0.01} size="sm" label="音量" />
            </div>

            <h2 className="mt-6 mb-3 text-[16px] font-semibold">地区与语言</h2>
            <dl className="kv">
              <Row k="店铺地区" v={boot.storefront} note="storefront" />
              <Row k="元数据语言" v={boot.language} note="language" />
            </dl>
          </Panel>
        </div>

        <Panel className="mt-6 p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-[16px] font-semibold">引擎配置 config.yaml</h2>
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
        </Panel>

        <Panel className="mt-6 p-5 sm:p-6">
          <h2 className="mb-2 text-[16px] font-semibold">提交 Apple 2FA 验证码</h2>
          <p className="mb-4 text-[12px] leading-6 text-[var(--muted)]">
            wrapper-lite 需要重新验证 Apple 账号时，在这里填入手机上收到的验证码即可，无需登录 NAS 改文件。
          </p>
          <form onSubmit={submit2fa} className="flex flex-wrap items-end gap-3">
            <label className="w-full sm:w-52">
              <span className="mb-2 block text-[12px] text-[var(--muted)]">验证码</span>
              <GlassInput size="lg" className="w-full" value={code} onValueChange={setCode} inputMode="numeric" autoComplete="one-time-code" placeholder="6 位验证码" />
            </label>
            <GlassButton type="submit" material="tinted" className="h-11 bg-sky-500 px-5 text-white">提交</GlassButton>
            {tfa && <span className="text-[12px] text-[var(--muted)]">{tfa}</span>}
          </form>
        </Panel>

        <footer className="mt-8 flex flex-wrap gap-5 text-[12px] text-[var(--muted)]">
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

function FieldControl({ field, value, onChange, dirty }: { field: Field; value: string; onChange: (v: string) => void; dirty: boolean }) {
  const meta = META[field.name] || { label: field.name };
  if (field.bool) {
    return (
      <div className={dirty ? "field is-dirty" : "field"}>
        <Switch
          label={meta.label}
          checked={value === "true"}
          onChange={(v) => onChange(v ? "true" : "false")}
          size="sm"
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
      <div className={dirty ? "field is-dirty" : "field"}>
        <GlassSelect label={meta.label} value={shown} onValueChange={(v) => onChange(!v || v === "__none" ? "" : v)} options={options} className="w-full" />
        {dirty && <span className="field-dirty">未保存</span>}
      </div>
    );
  }
  return (
    <label className={dirty ? "field is-dirty" : "field"}>
      <span className="mb-2 block text-[12px] text-[var(--muted)]">{meta.label}{meta.unit ? `（${meta.unit}）` : ""}</span>
      <GlassInput
        size="lg"
        className="w-full"
        value={value}
        onValueChange={onChange}
        inputMode={field.numeric ? "numeric" : undefined}
        placeholder={meta.hint || "未设置（引擎用默认值）"}
      />
      {dirty && <span className="field-dirty">未保存</span>}
    </label>
  );
}
