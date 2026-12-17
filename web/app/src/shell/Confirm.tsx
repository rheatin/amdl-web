import { useRef, useState, type ReactNode } from "react";
import { GlassButton } from "../components/liquid-glass/glass-button";
import { GlassDialog, GlassDialogContent, GlassDialogDescription, GlassDialogTitle } from "../components/liquid-glass/glass-dialog";
import { GlassSlideToConfirm } from "../components/liquid-glass/glass-slide-to-confirm";

type ConfirmOptions = { title: string; body?: ReactNode; confirmLabel?: string; destructive?: boolean };
type Pending = ConfirmOptions & { resolve: (ok: boolean) => void };

export function useConfirm() {
  const [pending, setPending] = useState<Pending | null>(null);
  const ref = useRef<((ok: boolean) => void) | null>(null);

  const confirm = (options: ConfirmOptions): Promise<boolean> =>
    new Promise((resolve) => {
      ref.current = resolve;
      setPending({ ...options, resolve });
    });

  const close = (ok: boolean) => {
    ref.current?.(ok);
    ref.current = null;
    setPending(null);
  };

  /*
   * 只有真要确认时才挂载对话框。关闭状态下常驻一个 Dialog 会在软导航切页时
   * 和导航栏里的命令面板 Dialog 同时卸载，触发 React 的 removeChild 冲突。
   */
  const node = pending === null ? null : (
    <GlassDialog open onOpenChange={(open: boolean) => !open && close(false)}>
      <GlassDialogContent>
        <div className="flex flex-col gap-5 p-6">
          <GlassDialogTitle className="text-lg font-semibold">{pending?.title}</GlassDialogTitle>
          {pending?.body && <GlassDialogDescription className="text-sm text-[var(--muted)]">{pending.body}</GlassDialogDescription>}
          {pending?.destructive ? (
            <div className="flex flex-col gap-3">
              <GlassSlideToConfirm
                size="md"
                className="w-full"
                fillClassName="bg-red-600 text-white"
                onConfirm={() => close(true)}
                pendingLabel="确认中"
                successLabel="已确认"
                hint
              >
                {`滑动${pending.confirmLabel || "确认"}：${pending.title}`}
              </GlassSlideToConfirm>
              <div className="flex justify-end">
                <GlassButton size="sm" onClick={() => close(false)}>取消</GlassButton>
              </div>
            </div>
          ) : (
            <div className="flex justify-end gap-2">
              <GlassButton size="sm" onClick={() => close(false)}>取消</GlassButton>
              <GlassButton size="sm" material="tinted" className="accent-solid text-white" onClick={() => close(true)}>
                {pending?.confirmLabel || "确定"}
              </GlassButton>
            </div>
          )}
        </div>
      </GlassDialogContent>
    </GlassDialog>
  );

  return { confirm, node };
}
