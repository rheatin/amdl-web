import { createToaster, GlassToaster } from "../components/liquid-glass/glass-toast";

/**
 * 一个页面一个 toaster 队列。组件包里的全局 `toast` 在 Vite 分包后可能拿到
 * 另一份 core 实例（WeakMap 不共享），直接调用会抛 "Expected a toaster"。
 * 因此这里显式创建队列，并把它同时交给 GlassToaster 与页面里的 toast 调用。
 */
export const toaster = createToaster();
export const toast = toaster;

export function Toaster() {
  return <GlassToaster toaster={toaster} side="bottom" align="center" />;
}
