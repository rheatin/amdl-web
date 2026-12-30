# amdl-web

A self-hosted Apple Music web workspace: **log in from a browser → discover / preview → download lossless audio → play your library in the browser**, deployed with Docker.
The Jellyfin local music library is an **optional integration**; without it, this is a pure download site.

This repository provides the web UI, job orchestration and Docker builds. FairPlay decryption and media acquisition use the open-source components credited below.

![amdl-web Discover page](docs/screenshots/discover.webp)

[中文说明 →](README.md)

---

## ✨ Features

### Discover, search and preview

- **Discover home**: daily spotlight, latest albums / singles, For You, more Apple shelves and popular charts.
- **Latest releases + library affinity**: newest items sorted by release date; For You reranks with downloaded-artist affinity + freshness, excludes owned items, caps one entry per album and two per artist.
- **Inline search**: no separate search page; results stream as NDJSON, with a storefront switcher.
- **Sticky storefront choice**: a storefront selected on Discover is remembered per browser; opening an album, visiting another page and returning, or reloading keeps it. “Default” clears the override, and saving a new default storefront in Settings also clears it.
- **Real quality**: Apple's `audioTraits` decide which of ALAC / Dolby Atmos / AAC / MV are available; real bit depth / sample rate / bitrate are fetched from the master playlist only when a download panel opens.
- **Preview and radio**: 30-second previews in search, charts and detail pages; Apple stations are server-ordered track queues (not live streams) and can be prepared as full-length FLAC.
- **Listening DNA**: statistics, recent plays and mixes based on local listening history and your library.

### Downloads, jobs and library

- **Web job queue**: paste an Apple Music link or search a title; SSE live logs, progress bar, inspector, retry / cancel / clear.
- **Capability-driven codec choices**: not hardcoded; albums and playlists take the union of track capabilities.
- **Per-job metadata region**: rewrite the link to another storefront for native titles; missing records fall back with a notice; optional auto-match requires matching artist + duration (±1 s).
- **Lyrics**: enabled by default (embedded tag + sidecar `.lrc`), per-job overrides for timing granularity, content and format.
- **Partial downloads are not lost**: on failure, files actually written are recovered by mtime, marked `partial`, permission-normalized and offered for retry.
- **MV**: high-resolution MV tiers that require PlayReady are supported by paired engine + wrapper versions.
- **Library**: browse by album, preview, download individual tracks to your computer, or stream an album zip.
- **Local-only jobs**: temporary output under `data/direct/<jobId>`, deleted as soon as the browser finishes downloading; never added to the library; undownloaded dirs expire after 2 hours.

### Player and lyrics

- **Full-screen Listening Room**: dark and light paper themes, cover stage (tilt highlight / reflection), ambient light, bottom progress and queue panel.
- **Library playback**: browsers cannot play ALAC; the server transcodes to equivalent FLAC and caches it (`PLAYCACHE_GB`, default 8 GB LRU), then supports Range seeking.
- **Lyrics**: large highlighted current line, progressively dimmed neighbours; supports Jellyfin and library-local lyrics, plus inline panel / fullscreen modes; word-synced lyrics follow audio at 60fps.
- **Multiple lyric sources**: built-in Jellyfin native, library-local lyrics (embedded tags / sidecar `.lrc` or `.ttml`), Apple Music (TTML word-synced), NetEase Cloud Music (YRC word-synced / LRC line-synced) and LRCLIB (line-synced / plain text). Auto mode prefers word-synced lyrics, then Jellyfin / local lyrics, then other line-synced sources; downloaded tracks played from the Library page use the same panel and source picker.
- **Per-song source picker**: click the source badge in the lyrics header to switch between Jellyfin / local lyrics / Apple Music / NetEase / LRCLIB / custom sources; the choice is stored in the browser, and you can switch back to “Auto (word-synced first)”.
- **Custom lyric sources**: Settings → Lyric sources toggles built-in providers and adds up to 12 HTTP sources (URL placeholders `{title}` `{artist}` `{album}` `{duration}` `{id}`; responses can be LRC / TTML / plain text / JSON), stored in `DATA_DIR/lyric-sources.json` (default host path `./data/web/lyric-sources.json`). `LYRICS_THIRD_PARTY` must stay enabled; when `false`, only Jellyfin / library-local lyrics are used.
- **Immersive lyrics**: fullscreen lyrics and player top controls auto-hide when idle and return on mouse move, lyric scroll or keyboard focus; toggle and delay (2 / 3 / 5 / 8 s) are in Settings → Playback & lyrics.
- **30-second MV previews**: MV charts/cards on Discover, MV search results and MV detail pages play Apple's 30-second H.264 preview; full MVs are still downloaded as jobs.

![amdl-web player and word-synced lyrics](docs/screenshots/player.webp)

- **Volume**: the speaker button beside the player progress row opens a vertical volume slider upward; the collapsed player bar keeps a compact volume control.
- **Jellyfin playback**: unsupported codecs (ALAC / APE / DSD etc.) are transcoded by Jellyfin to a local FLAC cache on demand, with Range support.

### Local music (Jellyfin, optional)

- Jellyfin is an **external service**, not part of this compose stack; it is enabled only when both `JELLYFIN_URL` and `JELLYFIN_API_KEY` are set.
- When unconfigured: navigation and the command center omit “Local Music”; visiting `/jellyfin` directly only shows setup guidance; downloads are unaffected.
- When enabled: albums / artists / tracks / playlists browsing, random reroll (unplayed first), mixed search, album and artist details, more albums by the same artist, playlist create / detail / play-all / shuffle, add a track or a whole album to a playlist, favourite tracks / albums / playlists synced back to Jellyfin, favourite toggle, play all, shuffle all.
- The API key stays server-side; `JELLYFIN_USER_ID` defaults to Jellyfin's first administrator user.

### Interface and interaction

- **React SPA**: Vite + React 19 + Tailwind v4 + Liquid Glass components (WebGL2 with CSS frosted fallback).
- **Unified visual language**: dark and light paper themes with a tactile fiber-and-grain paper background, flat paper cards (no spherical glow blobs) and Liquid Glass controls, floating sidebar, mobile layouts; the theme toggle lives beside the command center at the bottom of the sidebar, on the login page and in the account menu, persisted locally.
- **Soft navigation**: in-app links do not reload the page and playback continues; shared-cover View Transitions; errors fall back to a full page load.
- **Command center**: `Ctrl/Cmd+K` for quick page navigation plus layered action / page / local music / Apple catalog search.
- **Details**: skeletons, keyboard focus rings, reduced-motion support, auto-hiding scrollbars, cover hover feedback, mobile inspector drawer.

### Deployment and operations

- **Two required services**: `wrapper-lite` (FairPlay decryption) + `amdl-web` (frontend + engine subprocess); the frontend container needs no `docker.sock`.
- **GHCR publishing**: tags publish images; weekly schedule refreshes upstream wrapper / engine `latest`; regular pushes only run lightweight CI.
- **Apple 2FA code submission from the web UI** — no SSH editing needed.
- **Runtime status**: sidebar and `/api/status` show wrapper reachability, pending 2FA, token cache age, queue and recent auth failures.
- **Web configuration**: Settings page has section jumps and an unsaved-changes bar; whitelisted download settings are written back to `config.yaml` in place and take effect immediately; lyric sources and playback preferences are also managed there.

## 🏗 Architecture

```
Browser (React SPA + Liquid Glass)
   │ HTTP / SSE / NDJSON
   ▼
amdl-web container (Node + Express shell + React assets)
   ├─ spawns: apple-music-dl (Go; FairPlay download + metadata / tags)
   ├─ ffmpeg (ALAC / incompatible formats → FLAC cache)
   │
   │ HTTP :12340
   ▼
wrapper-lite (Apple Music account session + /m3u8 /key /lyrics /license /webplayback)
   │
   ├─ optional HTTP: Jellyfin (external media server, not a service in this stack)
   ▼
MUSIC_DIR (ALAC / Atmos / AAC) + DATA_DIR (state / caches / temp files)
```

- **Only two required services**: `wrapper-lite` and `amdl-web`.
- **The frontend orchestrates; it never decrypts**: link parsing, catalog capabilities, queue, SSE, library, recommendations and UI all live in `amdl-web`.
- **Ripper runs in the same container**: each job gets a private `jobcfg/<id>/config.yaml` and starts the engine with that directory as cwd.
- **Jellyfin is optional**: it connects to an external Jellyfin via `JELLYFIN_URL`; no Jellyfin request is made when unconfigured.

See [`docs/DESIGN.md`](docs/DESIGN.md) for decisions and runtime pitfalls.

## 📁 Layout

```
.
├── docker-compose.yml        # stack (wrapper-lite + amdl-web)
├── docker-compose.ghcr.yml   # GHCR image override (pull_policy: always)
├── wrapper-entrypoint.sh     # fixes upstream account DB path check; avoids repeat 2FA
├── Dockerfile.web            # combined image: Go engine + Node SPA build + slim runtime
├── Dockerfile.amdl           # wrapper-lite build patch (vendored deps + build args)
├── scripts/fetch-upstream.sh # fetches wrapper / engine / Dobby / cJSON and writes deps.lock
├── .env.example              # deployment config template (copy to .env)
├── config.example.yaml       # engine config template (nested general / media / paths / metadata / convert)
├── web/                      # frontend source
│   ├── src/                  #   Express shell, auth, Apple catalog, queue, recommendations, play cache, Jellyfin adapter
│   ├── app/                  #   React SPA (Vite + Tailwind + Liquid Glass)
│   ├── views/next.ejs        #   only HTML shell (React mount + boot JSON)
│   ├── public/               #   favicon and SPA build output (public/app)
│   └── test/                 #   server unit / integration tests
├── docs/
│   ├── DESIGN.md             # architecture, boundaries, mechanisms and runtime pitfalls
│   ├── DEPENDENCIES.md       # dependency inventory, checks and upgrade flow
│   └── screenshots/          # README screenshots (discover.webp / player.webp)
├── smoke-wrapper.sh          # wrapper smoke test
└── verify-stack.sh           # deployment verification script
```

## 🚀 Quick start

Requirements: Docker + Compose v2 on a `linux/amd64` host.

```bash
git clone <this repo> amdl-web && cd amdl-web
cp .env.example .env                 # Apple account, music directory, etc.; Jellyfin optional
cp config.example.yaml config.yaml   # optional: tune engine defaults

# use images published to GHCR (recommended)
cp docker-compose.ghcr.yml docker-compose.override.yml
docker compose pull

docker compose up -d
# open http://<host>:2000 → create the admin account on first visit
```

> Compose loads `docker-compose.override.yml` automatically, so later `docker compose` commands use GHCR images.
> If your network requires GHCR auth, run `docker login ghcr.io` first.

### Local build (development or local changes)

```bash
# do not use the GHCR override above, or remove docker-compose.override.yml first
sh scripts/fetch-upstream.sh        # fetch wrapper-lite/ and engine/, write deps.lock
docker compose build
sh smoke-wrapper.sh
docker compose up -d
```

`scripts/fetch-upstream.sh` accepts `WRAPPER_REF` / `ENGINE_REF` as branch, tag or commit; defaults are `wrapper@lite` and `engine@main`.

### Connecting your Apple account

Account login is handled by **wrapper-lite** (first login only):

```ini
# .env
USERNAME=your-apple-id@example.com
PASSWORD=your-apple-password
```

```bash
docker compose up -d wrapper-lite
docker compose logs -f wrapper-lite
```

- An **active Apple Music subscription** is required.
- After a successful login, the session is cached under `data/wrapper/`, and the password can be cleared.
- If Apple asks for **2FA**, submit the 6-digit code on the web UI's **Settings** page (written to `data/wrapper/2fa.txt`, polled by wrapper-lite).
- **Media tokens** (`media-user-token` / `authorization-token`) are download semantics and live in `config.yaml`.
- `wrapper-entrypoint.sh` fixes upstream's account database path check: the DB lives at `rootfs/data/mpl_db/kvs.sqlitedb`; the old check re-ran login on every restart and could trigger 2FA again.

### Connecting Jellyfin (optional)

No extra compose service is needed — connect your existing Jellyfin:

```ini
# .env
JELLYFIN_URL=http://192.168.1.30:8096
JELLYFIN_API_KEY=your-jellyfin-api-key
JELLYFIN_USER_ID=            # optional; defaults to the first admin user
```

- Create the API key in Jellyfin Dashboard → API Keys. It is used server-side only and never sent to the browser.
- When `JELLYFIN_URL` / `JELLYFIN_API_KEY` are empty, “Local Music” is hidden from navigation and command search; direct `/jellyfin` access only shows setup guidance.
- Restart the `amdl-web` container after changing these values.

## ⚙️ Configuration layers

| What | Where | How to change |
|---|---|---|
| **Deployment / host**: port, bind, paths, permissions, timezone, concurrency, admin, session, egress proxy, play cache, **optional Jellyfin** | `.env` | edit and run `docker compose up -d` |
| **Download semantics**: quality, lyrics, artwork, naming, conversion, storefront/language, Apple credentials | `config.yaml` (engine config) | Settings → Download whitelist writes back **in place** (effective immediately); credentials, naming and paths stay in the file |
| **Per-job overrides**: lyrics flags, metadata region, auto-match, local-only download | web UI (new download / search panel) | not persisted; applies to that job only |

- Before writing `config.yaml`, the web layer backs it up to `DATA_DIR/config.yaml.bak` (default host path `./data/web/config.yaml.bak`). In-place writes preserve the bind-mount inode, so no restart is needed.
- Keys follow `config.example.yaml`; `web/src/engineconf.ts` supports candidate paths for upstream nested config changes.

### Metadata region

The engine takes the region from the URL only. “Use Japanese metadata for this job” therefore rewrites the link's region segment:

| Case | Behaviour |
|---|---|
| Target region has the record | runs against that region (localized filename / tags) |
| Target region lacks it (404) | falls back to the original region with an explanation on preview and job page |
| Probe failed (network/token) | also falls back, but says “could not confirm” |

- Playlists and artist links are not pre-checked and run against the target region directly.
- Auto-match uses another record only when the artist matches and duration is within ±1 s; otherwise it falls back. Single-song links only.
- Catalog `language` overrides title language; avoid fixing `language` to `en-US` if you want native Japanese titles.
- Discover has a storefront switcher (default / China / Japan / US / UK / Korea / Hong Kong / Taiwan / Singapore / Germany / France / Canada / Australia); item links and jobs carry the selected region. The choice is remembered per browser via the `amdl_region` cookie; choosing “Default” falls back to `config.yaml`, and saving a new default storefront in Settings clears the browser override.

### `.env` keys

| Key | Default | Description |
|---|---|---|
| `USERNAME` / `PASSWORD` | — | Apple ID (first wrapper-lite login only) |
| `ADMIN_USER` / `ADMIN_PASSWORD` | empty | Site admin; leave empty to create from `/login` |
| `SESSION_SECRET` / `SESSION_DAYS` | auto / `30` | Session signing secret and lifetime |
| `MUSIC_DIR` | `./music` | Host music output directory |
| `WEB_BIND` / `WEB_PORT` | `0.0.0.0` / `2000` | Web listener |
| `TRUST_PROXY` | `false` | Set `true` behind a reverse proxy to trust `X-Forwarded-*` |
| `TZ` | `UTC` | Timezone |
| `PUID` / `PGID` | `1000` / `100` | Expected host ownership (compose `user:` is 1000:100; self-check only) |
| `FILE_MODE` | `666` | Permission applied after download; `keep` keeps engine default `600` |
| `JOB_CONCURRENCY` / `JOB_TIMEOUT_SEC` / `JOB_LOG_LINES` | `1` / `7200` / `2000` | Job concurrency, timeout and log line limit |
| `HTTP_PROXY` / `HTTPS_PROXY` / `NO_PROXY` | empty | Egress proxy (engine media + catalog requests) |
| `PLAYCACHE_GB` | `8` | Browser playback FLAC cache limit (GB, LRU eviction) |
| `STOREFRONT` / `LANGUAGE` | `us` / `en-US` | **Fallback only** — `config.yaml` wins when set |
| `JELLYFIN_URL` / `JELLYFIN_API_KEY` | empty | **Optional**; enables Local Music when both set; API key stays server-side |
| `JELLYFIN_USER_ID` | empty | Optional; defaults to Jellyfin's first administrator |
| `LYRICS_THIRD_PARTY` | `true` | Third-party lyrics (Apple Music word-synced + NetEase + LRCLIB + custom sources); set to `false` to use only Jellyfin / library-local lyrics |

### `config.yaml` keys

See [`config.example.yaml`](config.example.yaml) (50+ keys: `alac-max`, `lrc-type`, `convert-*`, `tag-*`, `save-animated-artwork`, `proxy`, …). Treat it as the engine's config; new upstream keys work without frontend changes.

## 🔌 HTTP API

Except `/healthz`, `/favicon.ico`, static assets and login/setup endpoints, pages and `/api/*` require a session.

| Area | Routes |
|---|---|
| Basics | `GET /healthz` (public); `POST /api/setup`, `/api/login`, `/api/logout`; `GET /api/status` runtime status |
| Discover | `GET /api/search?q=&region=`, `GET /api/search/stream` (NDJSON streaming); `GET /api/charts`, `/api/discover`, `/api/recommendations`, `/api/listening`; `POST /api/listening/play` |
| Catalog / quality | `GET /api/codecs?url=&region=&autoMatch=1`; `GET /api/format?id=&hls=`; `POST /api/apple/2fa` |
| Radio / preview | `GET /api/station/next/:id`; `POST /api/radio/prepare` (full-length FLAC) |
| Jobs | `GET/POST /api/jobs`; `GET /api/jobs/:id/events` (SSE); `POST /api/jobs/:id/retry`, `/cancel`; `DELETE /api/jobs/:id`; `POST /api/jobs/clear-finished`; `GET /api/jobs/:id/direct` |
| Library / playback | `GET /api/play?path=` (FLAC cache + Range); `GET /api/library/track?path=`; `GET /api/library/lyrics?path=` (local `.lrc`/`.ttml` / embedded tags + third-party fallback); `GET /api/library/album?artist=&album=` (streamed zip); `GET /api/cover?path=&w=` |
| Config | `GET /api/config`, `POST /api/config` (whitelist, in-place write to `config.yaml`); `GET/POST /api/lyrics/sources` (provider toggles and custom sources) |
| Local music (optional) | `GET /api/jellyfin/status`; `/api/jellyfin/albums`, `/artists`, `/tracks`, `/playlists` (`offset/limit/q/sort/seed/favorite/refresh`); `/album/:id`, `/artist/:id`, `/playlist/:id`, `/search`, `/lyrics/:id`, `/image/:id`; `GET /api/jellyfin/stream/:id` (Range or FLAC cache); `POST /api/jellyfin/favorite`; `POST /api/jellyfin/playlists` (create, optional `trackIds`); `POST /api/jellyfin/playlist/:id/items` (add tracks) |

## 🧭 Pages

| Path | Content |
|---|---|
| `/` | **Discover**: spotlight, latest releases, For You, more shelves, charts, inline search |
| `/jellyfin` | **Local Music** (optional): featured album, albums/artists/tracks/playlists/favorites tabs, detail, player and lyrics |
| `/jobs` | **Jobs**: new download card, queue, inspector (mobile bottom drawer) |
| `/jobs/:id/config` | Generated per-job engine config viewer |
| `/library` | **Library**: collection header, search/sort, album grouping, playback and local download |
| `/settings` | **Settings**: section jumps, download settings, runtime, playback & lyrics, lyric sources, 2FA, engine config |
| `/item?kind=&id=&region=` | Apple album / song / artist / playlist deep link |
| `/search?q=` | Legacy link, 302 to Discover with inline search opened |
| `/next/*` | Same SPA under compatibility aliases (`base` differs in boot) |

## 🧪 Development and tests

```bash
# server
cd web
npm ci
npm run typecheck
npm test              # server build + 13 test groups; playback tests need ffmpeg
npm run app:typecheck
npm run app:build     # outputs to web/public/app

# SPA development
cd web/app
npm ci
npm run dev
```

## 🚀 CI and releases

- **push / PR to `main`**: only `.github/workflows/ci.yml` runs (Node 22, web + web/app install, ffmpeg, server typecheck + tests, SPA typecheck + build); no images published.
- **tag `v*`**: `publish.yml` fetches upstream wrapper / engine, builds and pushes both images to GHCR:
  - `ghcr.io/rheatin/amdl-web:latest`, `v*`, `sha-*`, `date-*`
  - `ghcr.io/rheatin/amdl-web-wrapper-lite:latest`, `v*`, `sha-*`, `date-*`
  > Every tag release rebuilds both images. Even if upstream wrapper has no new commit, the wrapper image digest changes because the OCI revision label changes. Check the image label `io.amdl.upstream.wrapper.sha` to confirm whether the wrapper code actually changed.
- **Weekly Monday 04:00 UTC**: re-fetch upstream wrapper / engine and refresh `latest`.
- **Manual dispatch**: choose `wrapper_ref` / `engine_ref`.
- Dependabot checks `web/`, `web/app/`, Docker base images and GitHub Actions weekly; merging a PR only triggers CI.

## 🗄 Data and caches

All paths below live under container `/data` (host directory is set by compose volume / `DATA_DIR`):

| Path | Contents |
|---|---|
| `amdl-web.json` | Local users, job records and results (atomic writes) |
| `session.secret` | Session signing secret (generated when `SESSION_SECRET` is unset) |
| `jobcfg/<id>/config.yaml` | Private engine config per job (base `config.yaml` + job overrides) |
| `direct/<id>/` | Local-only temporary files; deleted after browser download or 2h TTL |
| `playcache/` | Library FLAC playback cache (`PLAYCACHE_GB` LRU) |
| `jellyfin-cache/` | FLAC cache for Jellyfin codecs browsers cannot play |
| `format-cache.json` | Quality detail cache (6h TTL, max 500 entries) |
| `ttl-cache.json` | Disk snapshot of charts / personalized shelf TTL cache (restored on restart; refreshed by TTL) |
| `listening.json` | Local listening history (Listening DNA and recent plays) |
| `lyric-sources.json` | Built-in lyric provider toggles and custom lyric sources |
| `config.yaml.bak` | Backup before a Settings write-back |
| wrapper volume (`data/wrapper`) | Apple session, token cache, `2fa.txt` |

## 🧱 Build changes relative to upstream

- **`wrapper-entrypoint.sh`**: fixes upstream's account DB path check; keeps a legacy path fallback and copies container DNS into the Android rootfs.
- **`Dockerfile.amdl`**: vendors cJSON / Dobby under `wrapper-lite/deps/` and injects via `-DFETCHCONTENT_SOURCE_DIR_*`; `BUILD_JOBS` limits parallelism.
- **`Dockerfile.web`**: combined image with build-time self-checks for engine exec/start and system CA; upstream FairPlay is pure Go now, so the old cdylib copy is gone.
- **`scripts/fetch-upstream.sh`**: unified upstream tarball fetch, ref-to-commit resolution and `deps.lock`; image labels record upstream versions.

## ⚠️ Known limitations

- `wrapper-lite`'s rootless launcher mounts procfs inside the container; some kernels refuse it, so `privileged: true` is the default. Upstream `wrapper-lite-qemu` avoids that on supported kernels.
- Apple rate-limits by IP; do not raise `JOB_CONCURRENCY` (default 1).
- Region rewriting only affects metadata, not account entitlements.
- Auto-match is not infallible (artist + duration ±1 s); verify landed tracks on the job page.
- ALAC cannot play directly in Chrome / Firefox; first play transcodes to FLAC (lossless, short wait) and occupies `PLAYCACHE_GB`.
- Jellyfin transcode cache `jellyfin-cache/` has no automatic LRU yet; clean it manually if needed.
- Only verified on `linux/amd64`.
- Job state is stored in a JSON file; suitable for personal/small use, swap to SQLite for very large volumes.

## 🙏 Credits

| Project | Role here | License |
|---|---|---|
| [WorldObservationLog/wrapper](https://github.com/WorldObservationLog/wrapper) (`lite` branch) | Decryption backend: account session, `/m3u8`, `/key`, `/lyrics`, `/license`, `/webplayback` | MIT |
| [WorldObservationLog/Temari](https://github.com/WorldObservationLog/Temari) | FairPlay Streaming decryption library | MIT |
| [zhaarey/apple-music-downloader](https://github.com/zhaarey/apple-music-downloader) | Ripper engine: catalog/metadata, m3u8, segments, tags and artwork | No license declared upstream |
| [WorldObservationLog/AppleMusicDecrypt](https://github.com/WorldObservationLog/AppleMusicDecrypt) | Configuration and usage reference | AGPL-3.0 |
| [glomatico/gamdl](https://github.com/glomatico/gamdl) | Ecosystem inspiration | MIT |
| [mwader/static-ffmpeg](https://hub.docker.com/r/mwader/static-ffmpeg) | Static ffmpeg / ffprobe | See image notes |
| [Liquid Glass](https://github.com/bilalgursen/liquid-glass) / `@ui-sdk/react` | SPA glass components | See package notes |
| [node](https://hub.docker.com/_/node) · [golang](https://hub.docker.com/_/golang) | Build and runtime base images | Their respective licenses |

## 📜 License

- This repository's own code (`web/`, `Dockerfile.*`, scripts, docs): **MIT**, see [`LICENSE`](LICENSE).
- `WorldObservationLog/wrapper` and `Temari` are **MIT**; `AppleMusicDecrypt` is **AGPL-3.0**.
- `zhaarey/apple-music-downloader` **declares no license**: used only as a locally built dependency and not redistributed in this repository or image.
- Upstream sources (`wrapper-lite/`, `engine/`) are not part of this repository — fetch them with `scripts/fetch-upstream.sh`.

## ⚖️ Legal notice

Using this project requires a **paid Apple Music subscription**. Circumventing DRM is restricted under DMCA §1201 / EUCD Art. 6 and similar laws in many jurisdictions. Use it **for personal archiving only**; do not expose the service publicly or redistribute downloaded content.
