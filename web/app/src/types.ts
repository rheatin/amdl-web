export type JobStatus = "queued" | "running" | "done" | "partial" | "failed" | "cancelled";

export type Progress = {
  done: number;
  total: number;
  currentPct: number;
  title: string;
  spec: string;
  rate: string;
  elapsed: number;
  finished: boolean;
  warnings?: number;
  errors?: number;
  pct: number;
};

export type Track = {
  path: string;
  artist: string;
  album: string;
  song: string;
  size?: number | null;
  durationMs?: number | null;
  artwork?: string;
  jobId?: number;
  at?: number;
};

export type JobMeta = {
  title?: string;
  artistName?: string;
  albumName?: string;
  artwork?: string;
  durationMs?: number;
  expectedTracks?: number;
};

export type RegionPlan = {
  originalUrl: string;
  effectiveUrl: string;
  requested: string;
  effective: string;
  changed: boolean;
  fallback: boolean;
  reason: string;
  note?: string;
};

export type JobOptions = {
  embedLrc?: boolean;
  saveLrcFile?: boolean;
  lrcType?: string;
  lrcExtra?: string;
  lrcFormat?: string;
};

export type JobSummary = { completed: number; total: number; warnings: number; errors: number };

export type Job = {
  id: number;
  url: string;
  codec: string;
  options: JobOptions;
  region?: RegionPlan;
  meta?: JobMeta;
  summary?: JobSummary;
  direct?: boolean;
  directCleaned?: boolean;
  status: JobStatus;
  createdAt: number;
  startedAt?: number;
  finishedAt?: number;
  error?: string;
  tracks: Track[];
  log?: string[];
  progress?: Progress;
};

export type JobRow = Omit<Job, "tracks" | "log"> & { tracksCount: number };

export type Format = {
  codec: string;
  kind: string;
  bitDepth: number | null;
  sampleRate: number | null;
  channels: number | null;
  bitrateKbps: number | null;
  lossless: boolean;
  hiRes: boolean;
  atmos: boolean;
  detail: string;
  short: string;
  label: string;
};

export type SearchItem = {
  id: string;
  type: "song" | "album" | "artist" | "music-video" | string;
  name: string;
  artistName: string;
  albumName?: string;
  artwork?: string;
  url?: string;
  trackCount?: number;
  durationMs?: number;
  releaseDate?: string;
  previewUrl?: string;
  enhancedHls?: string;
  formats?: Format[];
};

export type ItemTrack = {
  id: string;
  name: string;
  artistName: string;
  albumName?: string;
  durationMs?: number;
  trackNo?: string;
  url: string;
  hasLyrics?: boolean;
  hasTimeSyncedLyrics?: boolean;
  previewUrl?: string;
};

export type ItemDetail = {
  kind: string;
  id: string;
  name: string;
  artistName: string;
  artwork: string;
  url: string;
  releaseDate?: string;
  trackCount?: number;
  genreNames?: string[];
  description?: string;
  tracks: ItemTrack[];
};

export type Field = {
  name: string;
  value: string;
  path: string;
  allowed: string[];
  numeric: boolean;
  bool: boolean;
};

export type Ceilings = {
  alacMaxHz?: number;
  atmosMaxKbps?: number;
  mvMax?: number;
  mvAudioType?: string;
  aacType?: string;
};

export type Runtime = {
  port: number;
  dataDir: string;
  musicDir: string;
  engineDir: string;
  engineBin: string;
  liteServer: string;
  wrapperDataDir: string;
  concurrency: number;
  jobTimeoutSec: number;
  logLines: number;
  fileMode: string;
  sessionDays: number;
  trustProxy: boolean;
  proxy: string;
  tz: string;
  puid: number;
  pgid: number;
};

export type Option = { value: string; label: string };

export type Playable = {
  key: string;
  path?: string;
  preview?: boolean;
  url?: string;
  song?: string;
  artist?: string;
  album?: string;
  artwork?: string;
  trackId?: string;
};

export type QueueState = { pending: number; running: number };
