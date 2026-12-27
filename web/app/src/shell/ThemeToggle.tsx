import { useEffect, useState } from "react";

export type ColorTheme = "dark" | "light";

const STORAGE_KEY = "amdl-theme";

function currentTheme(): ColorTheme {
  if (typeof document === "undefined") return "dark";
  return document.documentElement.classList.contains("dark") ? "dark" : "light";
}

function applyTheme(theme: ColorTheme): void {
  const root = document.documentElement;
  root.classList.toggle("dark", theme === "dark");
  root.dataset.theme = theme;
  root.style.colorScheme = theme;
  const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (meta) meta.content = theme === "dark" ? "#171512" : "#f0e8d9";
  try {
    localStorage.setItem(STORAGE_KEY, theme);
  } catch {
    /* private mode / storage blocked: the class on <html> still switches */
  }
  window.dispatchEvent(new CustomEvent<ColorTheme>("amdl-theme", { detail: theme }));
}

export function useTheme() {
  const [theme, setThemeState] = useState<ColorTheme>(() => currentTheme());

  useEffect(() => {
    const onChange = (event: Event) => {
      const detail = (event as CustomEvent<ColorTheme>).detail;
      setThemeState(detail === "light" || detail === "dark" ? detail : currentTheme());
    };
    window.addEventListener("amdl-theme", onChange);
    return () => window.removeEventListener("amdl-theme", onChange);
  }, []);

  const setTheme = (next: ColorTheme) => {
    applyTheme(next);
    setThemeState(next);
  };

  return {
    theme,
    setTheme,
    toggle: () => setTheme(theme === "dark" ? "light" : "dark")
  };
}

export function ThemeToggle({ className = "" }: { className?: string }) {
  const { theme, toggle } = useTheme();
  const label = theme === "dark" ? "切换到浅色模式" : "切换到深色模式";
  return (
    <button type="button" className={`theme-toggle ${className}`} onClick={toggle} aria-label={label} title={label}>
      {theme === "dark" ? (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <circle cx="12" cy="12" r="4" />
          <path d="M12 2.5v2.2M12 19.3v2.2M4.6 4.6l1.6 1.6M17.8 17.8l1.6 1.6M2.5 12h2.2M19.3 12h2.2M4.6 19.4l1.6-1.6M17.8 6.2l1.6-1.6" />
        </svg>
      ) : (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M20.2 14.4A8.4 8.4 0 0 1 9.6 3.8 8.4 8.4 0 1 0 20.2 14.4Z" />
        </svg>
      )}
    </button>
  );
}
