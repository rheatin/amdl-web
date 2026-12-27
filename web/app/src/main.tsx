import { createRoot } from "react-dom/client";
import "./index.css";
import { readBoot, type Boot } from "./boot";
import { NavProvider, pageTitle } from "./nav";
import { Discover } from "./pages/Discover";
import { Login } from "./pages/Login";
import { Jobs } from "./pages/Jobs";
import { Library } from "./pages/Library";
import { Jellyfin } from "./pages/Jellyfin";
import { Item } from "./pages/Item";
import { Settings } from "./pages/Settings";
import { JobConfig } from "./pages/JobConfig";
import { NotFound } from "./pages/NotFound";
import { PlayerProvider } from "./player/Player";
import { MvPreviewHost } from "./player/MvPreview";

const boot = readBoot();
document.title = pageTitle(boot);

/*
 * 滚动条只在滚动时显现：给实际滚动容器挂一个短暂存在的 is-scrolling，
 * 空闲时 thumb 透明，滚动 / 惯性滚动期间才浮出来。页面与货架共用。
 */
const scrollTimers = new WeakMap<Element, number>();
document.addEventListener(
  "scroll",
  (event) => {
    const target = event.target;
    const el = target instanceof HTMLElement ? target : document.documentElement;
    el.classList.add("is-scrolling");
    const previous = scrollTimers.get(el);
    if (previous) window.clearTimeout(previous);
    scrollTimers.set(
      el,
      window.setTimeout(() => {
        el.classList.remove("is-scrolling");
        scrollTimers.delete(el);
      }, 900)
    );
  },
  { capture: true, passive: true }
);

/*
 * 每个页面组件直接作为 NavProvider 的孩子，而不是再包一层同一个 `Page` 函数再 switch。
 * 后者会让 React 始终在同一个 Page fiber 下替换子节点，实测在 Jobs/Settings 这种
 * 顶层组件多的页面切到发现页时会触发 DOM removeChild/insertBefore 冲突。
 */
function renderPage(b: Boot) {
  const key = `${window.location.pathname}${window.location.search}`;
  switch (b.path) {
    case "login":
      return <Login key={key} boot={b} />;
    case "discover":
      return <Discover key={key} boot={b} />;
    case "jobs":
      return <Jobs key={key} boot={b} />;
    case "library":
      return <Library key={key} boot={b} />;
    case "jellyfin":
      return <Jellyfin key={key} boot={b} />;
    case "item":
      return <Item key={key} boot={b} />;
    case "settings":
      return <Settings key={key} boot={b} />;
    case "jobConfig":
      return <JobConfig key={key} boot={b} />;
    case "notFound":
      return <NotFound key={key} boot={b} />;
  }
}

createRoot(document.getElementById("root")!).render(
  boot.path === "login" ? (
    renderPage(boot)
  ) : (
    <PlayerProvider>
      <NavProvider initial={boot} render={renderPage} />
      <MvPreviewHost />
    </PlayerProvider>
  )
);
