import { GlassLayer } from "../components/liquid-glass/glass-layer";

/** 任务进度：玻璃轨道 + 彩色填充。轨道用组件包的 GlassLayer，避免再写一层材质。 */
export function GlassProgress({ pct, state }: { pct: number; state: "run" | "ok" | "bad" | "idle" }) {
  return (
    <div data-glass-host="" className="progress-track">
      <GlassLayer material="clear" tint={0.18} blur={0} swell={false} />
      <span className={`progress-fill ${state}`} style={{ width: `${Math.max(2, pct)}%` }} />
    </div>
  );
}
