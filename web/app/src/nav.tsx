import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import type { Boot } from "./boot";

/**
 * 轻量软导航：点顶部 tab / 页内链接时不再整页刷新。
 *
 * 服务端页面本质上只是「HTML 外壳 + 一份 boot JSON」，所以不需要路由库：
 * 取目标页 HTML，抠出 `window.__BOOT__`，交给 React 重新渲染即可。
 * 好处很直接：播放器不断、滚动位置可控、发现页的已加载数据不丢。
 *
 * 任何异常都回落到 `window.location.assign`，保证功能不依赖这套优化。
 */
type NavApi = {
  boot: Boot;
  navigate: (href: string, opts?: { replace?: boolean }) => void;
};

const Ctx = createContext<NavApi | null>(null);

const TITLES: Record<string, string> = {
  login: "登录",
  discover: "发现",
  jobs: "任务",
  library: "音乐库",
  jellyfin: "本地音乐",
  settings: "配置",
  item: "专辑详情",
  jobConfig: "任务配置",
  notFound: "未找到"
};

export function pageTitle(boot: Boot): string {
  return `${TITLES[boot.path] ?? "amdl-web"} · amdl-web`;
}

/*
 * 给「不在 React 事件里的跳转」用的入口（下载成功去任务页、打开专辑详情）。
 * 有软导航就软跳，没有（登录页/异常）就整页跳，功能不依赖优化是否生效。
 */
let navImpl: ((href: string) => void) | null = null;

type ViewTransitionDocument = Document & {
  startViewTransition?: (update: () => void) => { finished?: Promise<void> };
};

/** 有 View Transitions 时让页面切换共享元素连续；不支持或用户要求减少动效时直接更新。 */
function withViewTransition(update: () => void): void {
  const reduce =
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const doc = document as ViewTransitionDocument;
  if (reduce || typeof doc.startViewTransition !== "function") {
    update();
    return;
  }
  try {
    doc.startViewTransition(() => {
      flushSync(update);
    });
  } catch {
    update();
  }
}
export function go(href: string): void {
  if (navImpl) navImpl(href);
  else window.location.assign(href);
}

export function useNav(): NavApi {
  const v = useContext(Ctx);
  if (!v) throw new Error("useNav outside provider");
  return v;
}

/** 从服务端 HTML 里取回 boot JSON。 */
function bootFromHtml(html: string): Boot | null {
  const m = html.match(/window\.__BOOT__ = ([\s\S]*?);<\/script>/);
  if (!m) return null;
  try {
    return JSON.parse(m[1]) as Boot;
  } catch {
    return null;
  }
}

export function NavProvider({
  initial,
  children,
  render
}: {
  initial: Boot;
  children?: ReactNode;
  render: (boot: Boot) => ReactNode;
}) {
  const [boot, setBoot] = useState(initial);
  const [pending, setPending] = useState(false);
  const seq = useRef(0);

  const navigate = useCallback(
    (href: string, opts?: { replace?: boolean }) => {
      const target = new URL(href, window.location.href);
      if (target.origin !== window.location.origin) {
        window.location.assign(target.href);
        return;
      }
      /* 同一页只改 query 时也重新取，因为 boot 随 query 变（搜索词、选中任务） */
      const mine = ++seq.current;
      setPending(true);
      fetch(target.href, { credentials: "same-origin", cache: "no-store", headers: { accept: "text/html" } })
        .then((r) => {
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          return r.text();
        })
        .then((html) => {
          if (mine !== seq.current) return;
          const next = bootFromHtml(html);
          if (!next) throw new Error("boot missing");
          withViewTransition(() => {
            if (opts?.replace) window.history.replaceState(null, "", target.href);
            else window.history.pushState(null, "", target.href);
            window.__BOOT__ = next;
            document.title = pageTitle(next);
            setBoot(next);
            window.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior });
          });
        })
        .catch(() => {
          if (mine === seq.current) window.location.assign(target.href);
        })
        .finally(() => {
          if (mine === seq.current) setPending(false);
        });
    },
    []
  );

  useEffect(() => {
    document.title = pageTitle(boot);
  }, [boot]);

  useEffect(() => {
    navImpl = (href) => navigate(href);
    return () => {
      if (navImpl) navImpl = null;
    };
  }, [navigate]);

  /* 全局拦截同源 <a>：所有既有链接自动获得软导航，无需逐个改。 */
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a || a.target || a.hasAttribute("download")) return;
      const href = a.getAttribute("href") || "";
      if (!href || href.startsWith("#") || href.startsWith("mailto:") || href.startsWith("javascript:")) return;
      const url = new URL(href, window.location.href);
      if (url.origin !== window.location.origin) return;
      e.preventDefault();
      navigate(url.href);
    };
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, [navigate]);

  useEffect(() => {
    const onPop = () => {
      const target = new URL(window.location.href);
      fetch(target.href, { credentials: "same-origin", cache: "no-store", headers: { accept: "text/html" } })
        .then((r) => (r.ok ? r.text() : Promise.reject(new Error(String(r.status)))))
        .then((html) => {
          const next = bootFromHtml(html);
          if (!next) throw new Error("boot missing");
          window.__BOOT__ = next;
          setBoot(next);
        })
        .catch(() => window.location.reload());
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  /* 软导航期间给一个细进度条，避免「点了没反应」 */
  return (
    <Ctx.Provider value={{ boot, navigate }}>
      <div
        aria-hidden
        className={`pointer-events-none fixed inset-x-0 top-0 z-[60] h-[2px] origin-left bg-[#e6cfaa] transition-opacity duration-200 ${pending ? "opacity-100" : "opacity-0"}`}
        style={{ boxShadow: "0 0 12px #e6cfaa" }}
      />
      {render(boot)}
      {children}
    </Ctx.Provider>
  );
}
