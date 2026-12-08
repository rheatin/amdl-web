/** 任务进度：细轨道 + 彩色填充。列表行不需要每行再开一块 WebGL 玻璃。 */
export function GlassProgress({ pct, state }: { pct: number; state: "run" | "ok" | "bad" | "idle" }) {
  return (
    <div className="progress-track" aria-hidden>
      <span className={`progress-fill ${state}`} style={{ width: `${Math.max(2, pct)}%` }} />
    </div>
  );
}
