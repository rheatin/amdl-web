export type Boot = {
  path: "login" | "discover";
  base: string;
  user?: string;
  storefront?: string;
  regionLabel?: string;
  firstRun?: boolean;
  error?: string | null;
  hrefs?: Record<string, string>;
};

declare global {
  interface Window {
    __BOOT__: Boot;
  }
}

export function readBoot(): Boot {
  return window.__BOOT__;
}
