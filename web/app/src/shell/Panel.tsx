import { GlassCard, type GlassCardProps } from "../components/liquid-glass/glass-card";

/**
 * 内容面板统一走 GlassCard。旧代码里的 `panel` 类会被剥掉，
 * 避免 CSS 背景与玻璃叠成两层。
 */
export function Panel({ className = "", children, tint = 0.38, ...rest }: GlassCardProps) {
  const clean = className.replace(/\bpanel\b\s*/g, "").trim();
  return (
    <GlassCard tint={tint} className={`relative ${clean}`} {...rest}>
      {children}
    </GlassCard>
  );
}
