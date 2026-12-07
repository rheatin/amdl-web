import type { Boot } from "../boot";
import { Nav } from "../shell/Nav";
import { GlassButton } from "../components/liquid-glass/glass-button";
import { go } from "../nav";

type JobConfigBoot = Extract<Boot, { path: "jobConfig" }>;

export function JobConfig({ boot }: { boot: JobConfigBoot }) {
  const c = boot.ceilings;
  const caps = [
    c.alacMaxHz ? `ALAC 采样率 ≤ ${c.alacMaxHz} Hz` : "",
    c.atmosMaxKbps ? `Atmos ≤ ${c.atmosMaxKbps} kbps` : "",
    c.mvMax ? `MV ≤ ${c.mvMax}p` : ""
  ].filter(Boolean);
  return (
    <div className="shell">
      <Nav base={boot.base} user={boot.user || ""} current="jobs" />
      <main className="page">
        <header className="mb-6">
          <h1 className="text-[34px] font-semibold tracking-[-0.03em]">任务 #{boot.job.id} 的引擎配置</h1>
          <p className="mt-2 text-[13px] text-[var(--muted)]">
            {boot.job.meta?.title ? `${boot.job.meta.title} · ` : ""}
            {boot.job.codec.toUpperCase()} · 创建于 {new Date(boot.job.createdAt).toLocaleString()}
          </p>
          <p className="mt-1 font-mono text-[12px] text-[var(--dim)]">{boot.file}</p>
          <GlassButton size="sm" className="mt-4" onClick={() => go(`${boot.base}/jobs?job=${boot.job.id}`)}>
            ← 回到任务
          </GlassButton>
        </header>
        {caps.length > 0 && (
          <p className="mb-3 text-[12px] text-[var(--muted)]">当前引擎上限：{caps.join(" · ")}</p>
        )}
        <pre className="console max-h-[70vh]">{boot.text}</pre>
      </main>
    </div>
  );
}
