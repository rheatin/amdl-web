import type { Boot } from "../boot";
import { Nav } from "../shell/Nav";
import { Panel } from "../shell/Panel";
import { GlassButton } from "../components/liquid-glass/glass-button";

type NotFoundBoot = Extract<Boot, { path: "notFound" }>;

export function NotFound({ boot }: { boot: NotFoundBoot }) {
  return (
    <div className="shell">
      <Nav base={boot.base} user={boot.user || ""} current="" />
      <main className="page">
        <Panel className="mx-auto mt-20 max-w-xl p-10 text-center">
          <h1 className="text-2xl font-semibold">404</h1>
          <p className="mt-3 text-[14px] text-[var(--muted)]">{boot.message}</p>
          <GlassButton asChild material="tinted" className="mt-6 bg-sky-500 text-white">
            <a href={boot.backHref}>{boot.backLabel}</a>
          </GlassButton>
        </Panel>
      </main>
    </div>
  );
}
