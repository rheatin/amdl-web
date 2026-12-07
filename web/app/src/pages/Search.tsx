import type { Boot } from "../boot";
import { Nav } from "../shell/Nav";
import { Toaster } from "../shell/Toaster";
import { Panel } from "../shell/Panel";
import { SearchForm, SearchResults, useCatalogSearch } from "../search/SearchKit";

type SearchBoot = Extract<Boot, { path: "search" }>;

export function Search({ boot }: { boot: SearchBoot }) {
  const scope = {
    base: boot.base,
    region: boot.region,
    regionName: boot.regionName,
    regions: boot.regions,
    ceilings: boot.ceilings
  };
  const search = useCatalogSearch(scope, { q: boot.q, region: boot.region, syncUrl: true });

  return (
    <div className="shell">
      <Nav base={boot.base} user={boot.user || ""} current="search" />
      <main className="page">
        <header className="mb-8">
          <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
            <div>
              <h1 className="text-[34px] font-semibold tracking-[-0.03em]">搜索</h1>
              <p className="mt-1 text-[13px] text-[var(--muted)]">
                搜索范围 <b className="text-[var(--fg)]">{search.regionName}</b>
                {search.state === "done" && search.total > 0 ? ` · ${search.total} 条结果` : ""}
              </p>
            </div>
            <a href={boot.base || "/"} className="text-[13px] text-[var(--muted)] hover:text-[var(--fg)]">← 返回发现</a>
          </div>
          <SearchForm
            search={search}
            regions={boot.regions}
            autoFocus
            onSubmit={() => void search.run(search.q, search.region)}
          />
        </header>

        {search.state === "idle" && (
          <Panel className="p-10 text-center text-[14px] text-[var(--muted)]">
            输入关键词，或者粘贴一个 Apple Music 链接到任务页。
          </Panel>
        )}

        <SearchResults search={search} scope={scope} />
        <Toaster />
      </main>
    </div>
  );
}
