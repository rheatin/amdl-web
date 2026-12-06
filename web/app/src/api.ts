export type ShelfItem = {
  id: string;
  type: string;
  name: string;
  artistName?: string;
  artwork?: string;
  url?: string;
  previewUrl?: string;
};

export type Shelf = { title: string; items: ShelfItem[]; nextUpdate?: string };

export type ChartSection = {
  type: string;
  chartName: string;
  items: ShelfItem[];
};

const ART_SIZE = 400;

export function artUrl(tpl: string | undefined, size = ART_SIZE): string {
  if (!tpl) return "";
  if (!tpl.includes("{w}")) return tpl;
  return tpl
    .replace("{w}", String(size))
    .replace("{h}", String(size))
    .replace("{f}", "bb.jpg")
    .replace(/(\d+x\d+)(?=\?|$)/, "$1bb.jpg");
}

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { credentials: "same-origin" });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `HTTP ${res.status}`);
  return (await res.json()) as T;
}

export const api = {
  discover: () => getJson<{ shelves: Shelf[]; nextUpdate?: string; reason?: string }>("/api/discover"),
  charts: () => getJson<{ sections: ChartSection[] }>("/api/charts"),
  login: (username: string, password: string) => post("/api/login", { username, password }),
  setup: (username: string, password: string) => post("/api/setup", { username, password }),
  logout: () => post("/api/logout", {})
};

async function post(url: string, body: unknown): Promise<unknown> {
  const res = await fetch(url, {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body)
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string }).error || `HTTP ${res.status}`);
  return data;
}
