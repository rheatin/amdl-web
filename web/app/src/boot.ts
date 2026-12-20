import type { Ceilings, Field, ItemDetail, JobOptions, JobRow, Option, QueueState, Runtime, Track } from "./types";

type Base = { base: string; user?: string; features?: { jellyfin: boolean } };

export type Boot = Base &
  (
    | { path: "login"; firstRun: boolean; error: string | null }
    | {
        path: "discover";
        q?: string;
        region?: string;
        storefront: string;
        regionLabel: string;
        regions: Option[];
        ceilings: Ceilings;
      }
    | {
        path: "jobs";
        jobs: JobRow[];
        selectedId: number | null;
        queue: QueueState;
        opts: JobOptions;
        ceilings: Ceilings;
        defaultRegionName: string;
        regions: Option[];
        concurrency: number;
      }
    | {
        path: "jobConfig";
        job: { id: number; codec: string; createdAt: number; meta: { title?: string } | null; status: string };
        file: string;
        text: string;
        ceilings: Ceilings;
      }
    | { path: "library"; tracks: Track[]; musicDir: string }
    | {
      path: "jellyfin";
      configured: boolean;
      albumId?: string;
      artistId?: string;
      playlistId?: string;
    }
    | {
        path: "item";
        detail: ItemDetail | null;
        error: string | null;
        kind: string;
        id: string;
        region: string;
        regionName: string;
        ceilings: Ceilings;
        libraryCount: number;
      }
    | {
        path: "settings";
        fields: Field[];
        secrets: { key: string; set: boolean }[];
        engineFile: string;
        engineText: string | null;
        engineKeys: string[];
        ceilings: Ceilings;
        storefront: string;
        language: string;
        queue: QueueState;
        runtime: Runtime;
      }
    | { path: "notFound"; message: string; backHref: string; backLabel: string }
  );

declare global {
  interface Window {
    __BOOT__: Boot;
  }
}

export function readBoot(): Boot {
  return window.__BOOT__;
}
