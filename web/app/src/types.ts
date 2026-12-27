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
  previewUrl?: string;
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
  lyricsThirdParty: boolean;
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
  jellyfinId?: string;
  favorite?: boolean;
  source?: "apple" | "jellyfin" | "library";
  durationMs?: number | null;
};

export type JfStatus = {
  configured: boolean;
  reachable: boolean;
  serverName?: string;
  version?: string;
  userName?: string;
  error?: string;
};

export type JfAlbum = {
  id: string;
  name: string;
  artist: string;
  year: number | null;
  trackCount: number | null;
  imageTag: string | null;
  genres: string[];
  favorite: boolean;
};

export type JfArtist = {
  id: string;
  name: string;
  imageTag: string | null;
  albumCount: number | null;
  songCount: number | null;
  overview: string;
};

export type JfTrack = {
  id: string;
  name: string;
  artist: string;
  album: string;
  albumId: string | null;
  indexNumber: number | null;
  discNumber: number | null;
  durationMs: number | null;
  imageTag: string | null;
  container: string | null;
  codec: string | null;
  favorite: boolean;
};

export type JfPlaylist = {
  id: string;
  name: string;
  trackCount: number | null;
  imageTag: string | null;
  overview: string;
  favorite: boolean;
};

export type JfPage<T> = { items: T[]; total: number; offset: number; limit: number };
export type JfAlbumDetail = { album: JfAlbum; tracks: JfTrack[] };
export type JfArtistDetail = { artist: JfArtist; albums: JfAlbum[]; topTracks: JfTrack[] };
export type JfPlaylistDetail = { playlist: JfPlaylist; tracks: JfTrack[] };
export type JfSearch = { albums: JfAlbum[]; artists: JfArtist[]; tracks: JfTrack[] };
export type LyricSyllable = { text: string; start: number; end: number | null };
export type LyricLine = {
  text: string;
  start: number | null;
  end?: number | null;
  syllables?: LyricSyllable[];
};
export type JfLyrics = {
  synced: boolean;
  wordSynced?: boolean;
  source?: string;
  sourceLabel?: string;
  lines: LyricLine[];
};

export type LyricProviderInfo = {
  id: string;
  label: string;
  builtin: boolean;
  wordCapable: boolean;
  enabled: boolean;
  locked?: boolean;
};

export type CustomLyricSource = {
  id: string;
  name: string;
  urlTemplate: string;
  format: "auto" | "lrc" | "ttml" | "text";
  enabled: boolean;
};

export type LyricSourcesPayload = {
  serverEnabled: boolean;
  builtin: LyricProviderInfo[];
  custom: CustomLyricSource[];
};

export type QueueState = { pending: number; running: number };
