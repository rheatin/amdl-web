import type { Boot } from "../boot";
import { Nav } from "../shell/Nav";
import { Panel } from "../shell/Panel";

type NotFoundBoot = Extract<Boot, { path: "notFound" }>;

export function NotFound({ boot }: { boot: NotFoundBoot }) {
  return (
    <div className="shell">
      <Nav base={boot.base} user={boot.user || ""} current="" />
      <main className="page">
        <Panel className="mx-auto mt-20 max-w-xl p-10 text-center">
          <h1 className="text-2xl font-semibold">404</h1>
          <p className="mt-3 text-[14px] text-[var(--muted)]">{boot.message}</p>
          <a href={boot.backHref} className="mt-6 inline-block text-[13px] text-[var(--accent)]">{boot.backLabel}</a>
        </Panel>
      </main>
    </div>
  );
}
