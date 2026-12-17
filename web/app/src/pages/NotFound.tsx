import type { Boot } from "../boot";
import { Nav } from "../shell/Nav";
import { GlassButton } from "../components/liquid-glass/glass-button";

type NotFoundBoot = Extract<Boot, { path: "notFound" }>;

export function NotFound({ boot }: { boot: NotFoundBoot }) {
  return (
    <div className="shell">
      <Nav base={boot.base} user={boot.user || ""} current="" />
      <main className="page">
        <div className="notfound">
          <div className="notfound-card">
            <h1 className="notfound-code">404</h1>
            <p>{boot.message}</p>
            <GlassButton asChild material="tinted" className="mt-6 accent-solid text-white">
              <a href={boot.backHref}>{boot.backLabel}</a>
            </GlassButton>
          </div>
        </div>
      </main>
    </div>
  );
}
