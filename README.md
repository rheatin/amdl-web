# amdl-web

自托管的 Apple Music 网页工作台：**浏览器登录 → 发现/试听 → 下载无损音乐 → 在网页里播放音乐库**，以 Docker 部署。
Jellyfin 本地音乐库是**可选接入**，不配置时就是一个纯粹的下载站点。

本仓库提供 Web 界面、任务编排与 Docker 构建；FairPlay 解密与 Apple 媒体获取复用下方「致谢」中的开源组件。

![amdl-web 发现页](docs/screenshots/discover.webp)

[English README →](README.en.md)

---

## ✨ 功能

### 发现、搜索与试听

- **发现首页**：今日焦点主视觉、最新专辑 / 最新单曲、为你精选、更多 Apple 货架、热门榜单。
- **最新发行 + 音乐库亲和**：按发行日期排序最新内容；「为你精选」按已下载音乐的艺人亲和度 + 发行新鲜度重排，排除已入库内容，同艺人最多两条，同一专辑不刷屏。
- **内联搜索**：不跳独立页面；搜索框流式返回结果（NDJSON），支持多商店切换。
- **商店选择会记住**：发现页切换地区后按浏览器保存，进入专辑、切到其它页面再返回或刷新都不会跳回默认地区；选「默认」清除覆盖，配置页保存新店铺地区时也会清除。
- **真实音质**：目录 `audioTraits` 决定 ALAC / Dolby Atmos / AAC / MV 是否可用；展开详情或下载面板时再取 master playlist 的位深 / 采样率 / 码率。
- **试听与电台**：搜索结果、榜单和详情支持 30 秒片段；电台是 Apple 排好的曲目队列而非直播流，可准备整首 FLAC 连续播放。
- **听歌 DNA**：基于本地播放记录和音乐库生成统计、最近播放与混音。

### 下载、队列与音乐库

- **Web 任务队列**：输入 Apple Music 链接或歌名，实时 SSE 日志、进度条、检视器，支持重试 / 取消 / 清理。
- **按曲目真实能力下载**：不是写死的格式选项；专辑与播放列表取全部曲目的能力合集。
- **元数据地区覆盖**：按任务把链接重写到指定商店取原生标题；目标区缺失时回退并提示，可选「自动匹配等价记录」（艺人 + 时长一致才替换）。
- **歌词**：默认写入音频标签并另存 `.lrc`，可按任务覆盖歌词粒度 / 提取内容 / 格式。
- **失败不白下**：任务失败时按 mtime 找回已落盘文件，记为 `partial` 并统一权限。
- **MV**：资源需要 PlayReady 的清晰度由引擎与 wrapper 配套支持。
- **音乐库**：按专辑分组浏览、试听、单曲下载到本机、整张专辑流式 zip 下载。
- **仅下载到本机**：临时写到 `data/direct/<jobId>`，浏览器取走后立即删除，不进入音乐库；未下载 2 小时后清理。

### 播放器与歌词

- **全屏 Listening Room**：暖黑 / 浅色纸质双主题、封面舞台（倾斜高光 / 倒影）、环境光、底部进度与队列面板。
- **曲库播放**：ALAC 浏览器普遍不支持，首次播放服务端转成等价的 FLAC 并缓存（`PLAYCACHE_GB`，默认 8 GB LRU），之后支持 Range 拖动。
- **歌词**：当前行大字号高亮、邻近行渐暗景深；支持 Jellyfin 与音乐库本地歌词，以及歌词面板 / 全屏模式；逐字歌词按 60fps 跟音频推进。
- **多个歌词来源**：默认内置 Jellyfin 原生、音乐库本地歌词（音频内嵌标签 / 同目录 `.lrc` / `.ttml`）、Apple Music（TTML，支持逐字）、网易云音乐（YRC 逐字 / LRC 逐行）、LRCLIB（逐行 / 纯文本）；自动模式优先逐字，其次 Jellyfin / 本地歌词，再轮到其它逐行来源。音乐库页面播放的已下载曲目同样支持歌词面板与来源切换。
- **界面内切换来源**：歌词面板的来源角标可点击，按当前歌曲手动选择 Jellyfin / 本地歌词 / Apple Music / 网易云音乐 / LRCLIB 或自定义来源；选择会保存在当前浏览器，也可切回「自动（逐字优先）」。
- **自定义歌词源**：在「配置 → 歌词来源」可开关内置来源，并手动添加最多 12 个 HTTP 歌词源（URL 模板支持 `{title}` `{artist}` `{album}` `{duration}` `{id}`，响应支持 LRC / TTML / 纯文本 / JSON），保存在 `DATA_DIR/lyric-sources.json`（默认宿主 `./data/web/lyric-sources.json`）。仍需服务端 `LYRICS_THIRD_PARTY` 开启；设为 `false` 时仅使用 Jellyfin / 音乐库本地歌词。
- **沉浸歌词**：全屏歌词与播放器顶部按钮会在空闲后自动隐藏，移动鼠标、滚动歌词或键盘聚焦时重新出现；自动隐藏开关与延迟（2 / 3 / 5 / 8 秒）可在「配置 → 播放与歌词」调整。
- **MV 30 秒预告**：发现页 MV 榜单/卡片、搜索 MV 结果与 MV 详情页可直接播放 Apple 提供的 30 秒 H.264 预告；完整 MV 仍通过任务下载。

![amdl-web 播放器与逐字歌词](docs/screenshots/player.webp)

- **音量**：播放器进度行右侧喇叭按钮向上展开垂直音量滑杆；折叠播放条保留紧凑音量控制。
- **Jellyfin 播放**：不支持的编码（ALAC / APE / DSD 等）按需经 Jellyfin 转 FLAC 缓存，再支持 Range 拖动。

### 本地音乐（Jellyfin，可选）

- Jellyfin 是**外部服务**，不在本项目 compose 里；只有同时设置 `JELLYFIN_URL` 和 `JELLYFIN_API_KEY` 时才启用。
- 未配置时：导航与命令中心不出现「本地音乐」入口，直接访问 `/jellyfin` 只显示配置提示；下载功能完全不受影响。
- 启用后支持：专辑 / 艺人 / 歌曲 / 播放列表浏览、随机换一批（未播放优先）、混合搜索、专辑与艺人详情、同艺人更多专辑、播放列表新建 / 详情 / 整单播放 / 随机播放、单曲或整张专辑加入播放列表、收藏歌曲 / 专辑 / 播放列表并同步回 Jellyfin、收藏/取消收藏、播放全部、随机播放全部。
- API key 只留在服务端；`JELLYFIN_USER_ID` 留空时自动使用 Jellyfin 的第一个管理员用户。

### 界面与交互

- **React SPA**：Vite + React 19 + Tailwind v4 + Liquid Glass 组件（WebGL2，失败时 CSS 毛玻璃回退）。
- **统一视觉**：暖黑 / 浅色纸质双主题、带纤维与颗粒肌理的纸面背景、无球形光晕的纸面卡片与 Liquid Glass 控件、悬浮侧栏、移动端适配；主题切换入口在侧栏底部（命令中心旁）、登录页与账户菜单，偏好保存在浏览器本地。
- **软导航**：站内跳转不整页刷新，播放继续；支持共享封面 View Transition，异常回退整页跳转。
- **命令中心**：`Ctrl/Cmd+K`，快速前往页面，并支持动作 / 页面 / 本地音乐 / Apple 目录分层搜索。
- **细节**：骨架屏、键盘焦点环、减少动效支持、滚动条自动显隐、封面悬停反馈、移动端底部详情抽屉。

### 部署与运维

- **两个必需服务**：`wrapper-lite`（FairPlay 解密）+ `amdl-web`（前端 + 引擎子进程）；前端容器无需 `docker.sock`。
- **GHCR 镜像发布**：tag 触发发布；每周一自动拉取上游 wrapper / engine 刷新 `latest`；普通 push 只跑轻量 CI。
- **网页提交 Apple 2FA 验证码**，无需登录 NAS 改文件。
- **运行状态**：侧栏与 `/api/status` 展示 wrapper 可达性、2FA 待处理、token 缓存年龄、队列与近期鉴权失败。
- **网页配置**：「配置」页带分区跳转与未保存提示，可修改白名单下载设置并原地写回 `config.yaml`，立即生效；也可管理歌词来源与播放偏好。

## 🏗 架构

```
浏览器（React SPA + Liquid Glass）
   │ HTTP / SSE / NDJSON
   ▼
amdl-web 容器（Node + Express 外壳 + React 资源）
   ├─ spawn 子进程：apple-music-dl（Go；FairPlay 下载 + 元数据 / 标签）
   ├─ ffmpeg（ALAC / Jellyfin 不兼容格式 → FLAC 缓存）
   │
   │ HTTP :12340
   ▼
wrapper-lite（Apple Music 账号会话 + /m3u8 /key /lyrics /license /webplayback）
   │
   ├─ 可选 HTTP：Jellyfin（外部媒体服务器，非本栈服务）
   ▼
MUSIC_DIR（ALAC / Atmos / AAC） + DATA_DIR（状态 / 缓存 / 临时文件）
```

- **只起两个必需服务**：`wrapper-lite` 与 `amdl-web`。
- **前端做业务编排，不做解密**：链接解析、目录能力、队列、SSE、音乐库、推荐与 UI 都在 `amdl-web`。
- **ripper 与前端同容器**：每个任务生成私有 `jobcfg/<id>/config.yaml`，以该目录为 cwd 启动引擎。
- **Jellyfin 可选**：只通过 `JELLYFIN_URL` 连接外部 Jellyfin；不配置时不创建任何 Jellyfin 请求。

更多设计决策与运行期坑见 [`docs/DESIGN.md`](docs/DESIGN.md)。

## 📁 目录结构

```
.
├── docker-compose.yml        # 部署栈（wrapper-lite + amdl-web）
├── docker-compose.ghcr.yml   # 覆盖为 GHCR 镜像（pull_policy: always）
├── wrapper-entrypoint.sh     # 修正上游账号库路径检查，避免重启重复 2FA
├── Dockerfile.web            # 合并镜像：Go 编译引擎 + Node 构建 SPA + slim 运行时
├── Dockerfile.amdl           # wrapper-lite 构建补丁（vendor 依赖 + 构建参数）
├── scripts/fetch-upstream.sh # 拉取 wrapper / engine / Dobby / cJSON 并生成 deps.lock
├── .env.example              # 部署配置模板（复制为 .env）
├── config.example.yaml       # 引擎配置模板（嵌套键：general / media / paths / metadata / convert）
├── web/                      # 前端源码
│   ├── src/                  #   Express 外壳、认证、Apple 目录、队列、推荐、播放缓存、Jellyfin 适配
│   ├── app/                  #   React SPA（Vite + Tailwind + Liquid Glass 组件）
│   ├── views/next.ejs        #   唯一 HTML 外壳（React 挂载点 + boot JSON）
│   ├── public/               #   favicon 与 SPA 构建产物（public/app）
│   └── test/                 #   服务端单元 / 集成测试
├── docs/
│   ├── DESIGN.md             # 架构、边界、机制与运行坑
│   ├── DEPENDENCIES.md       # 依赖清单、版本检查与升级流程
│   └── screenshots/          # README 界面截图（discover.webp / player.webp）
├── smoke-wrapper.sh          # wrapper 冒烟测试
└── verify-stack.sh           # 部署验证脚本
```

## 🚀 快速开始

前置：Docker + Compose v2，`linux/amd64` 主机。

```bash
git clone <this repo> amdl-web && cd amdl-web
cp .env.example .env                 # 填 Apple 账号、音乐目录等；Jellyfin 可留空
cp config.example.yaml config.yaml   # 可选：调整引擎默认行为

# 使用 GHCR 已构建镜像（推荐）
cp docker-compose.ghcr.yml docker-compose.override.yml
docker compose pull

docker compose up -d
# 打开 http://<host>:2000 → 首次访问创建管理员账号
```

> `docker-compose.override.yml` 会被 Compose 自动加载，之后 `docker compose` 命令都使用 GHCR 镜像。
> 若网络需要认证，先执行 `docker login ghcr.io`。

### 本地构建（开发或改代码）

```bash
# 不使用上面 ghcr override，或先移除 docker-compose.override.yml
sh scripts/fetch-upstream.sh        # 拉取 wrapper-lite/ 与 engine/，写入 deps.lock
docker compose build
sh smoke-wrapper.sh
docker compose up -d
```

`scripts/fetch-upstream.sh` 支持 `WRAPPER_REF` / `ENGINE_REF` 指定分支、tag 或 commit；默认跟随 `wrapper@lite` 与 `engine@main`。

### 接入 Apple 账号

账号登录由 **wrapper-lite** 负责（仅首次登录需要）：

```ini
# .env
USERNAME=your-apple-id@example.com
PASSWORD=your-apple-password
```

```bash
docker compose up -d wrapper-lite
docker compose logs -f wrapper-lite
```

- 需要 **Apple Music 付费订阅**。
- 登录成功后会话缓存在 `data/wrapper/`，之后可清空密码。
- 若 Apple 要求 **2FA**：到网页「配置」页提交 6 位验证码（写入 `data/wrapper/2fa.txt`，wrapper-lite 轮询读取）。
- **媒体 token**（`media-user-token` / `authorization-token`）属于下载语义，写在 `config.yaml`。
- `wrapper-entrypoint.sh` 修正上游 entrypoint 的账号数据库路径检查：账号库在 `rootfs/data/mpl_db/kvs.sqlitedb`，旧检查会让每次重启重新登录并可能再次触发 2FA。

### 接入 Jellyfin（可选）

不需要在 compose 里新增任何服务；它连接你已有的 Jellyfin：

```ini
# .env
JELLYFIN_URL=http://192.168.1.30:8096
JELLYFIN_API_KEY=your-jellyfin-api-key
JELLYFIN_USER_ID=            # 可选，留空使用第一个管理员用户
```

- API key 在 Jellyfin 控制台 → 管理 → API 密钥中创建，只在服务端使用，不会下发给浏览器。
- 未设置 `JELLYFIN_URL` / `JELLYFIN_API_KEY` 时，导航不会显示「本地音乐」，所有 Jellyfin 功能处于隐藏状态。
- 修改后重启 `amdl-web` 容器即可生效。

## ⚙️ 配置分层

| 放什么 | 放哪里 | 怎么改 |
|---|---|---|
| **部署/宿主机**：端口、绑定、路径、权限、时区、并发、管理员、会话、出网代理、播放缓存、**可选 Jellyfin** | `.env` | 修改后 `docker compose up -d` |
| **下载语义**：音质、歌词、封面、命名、转码、地区/语言、Apple 凭据 | `config.yaml`（引擎配置） | 网页「配置 → 下载设置」可改白名单字段并**原地写回**（立即生效）；凭据、命名、路径仍在文件里改 |
| **单次任务覆盖**：歌词覆盖、元数据地区、自动匹配、仅下载到本机 | 网页「新建下载」/ 搜索浮层 | 不落盘，只作用于这一单 |

- 网页写回 `config.yaml` 前会备份到 `DATA_DIR/config.yaml.bak`（默认宿主 `./data/web/config.yaml.bak`）；绑定挂载是原地写，inode 不变，所以不必重启。
- `config.yaml` 的键以 `config.example.yaml` 为准；代码通过 `web/src/engineconf.ts` 的候选路径兼容上游嵌套结构变化。

### 元数据地区

引擎只从 URL 取地区。因此「本次任务用日区元数据」实现为改写链接中的地区段：

| 情况 | 行为 |
|---|---|
| 目标区有记录 | 按目标区执行，文件名/标签用当地语言 |
| 目标区没有（404） | 回退原地区，并在预览与任务页说明 |
| 探测失败（网络/token） | 同样回退，但提示「无法确认」 |

- 播放列表与艺人链接不做地区预检，直接按目标区执行。
- 勾选「自动匹配等价记录」时，只有艺人一致且时长 ±1 秒才替换；否则回退。仅对单曲链接生效。
- 目录查询的 `language` 会覆盖标题语言；想要日文原名时不要把 `language` 固定为 `en-US`。
- 发现页右上角可切换商店（默认 / 中国 / 日本 / 美国 / 英国 / 韩国 / 香港 / 台湾 / 新加坡 / 德国 / 法国 / 加拿大 / 澳大利亚），搜索结果与详情链接会带上所选商店；选择会按浏览器记忆（`amdl_region` cookie），选「默认」回落到 `config.yaml`，在配置页保存新的默认店铺地区会清除浏览器覆盖。

### `.env` 键

| 键 | 默认 | 说明 |
|---|---|---|
| `USERNAME` / `PASSWORD` | — | Apple ID（仅 wrapper-lite 首次登录需要） |
| `ADMIN_USER` / `ADMIN_PASSWORD` | 空 | 站点管理员；留空则首次打开 `/login` 创建 |
| `SESSION_SECRET` / `SESSION_DAYS` | 自动 / `30` | 会话签名密钥与有效期 |
| `MUSIC_DIR` | `./music` | 音乐落盘目录（宿主路径） |
| `WEB_BIND` / `WEB_PORT` | `0.0.0.0` / `2000` | 网页监听 |
| `TRUST_PROXY` | `false` | 反向代理后置 `true` 才信任 `X-Forwarded-*` |
| `TZ` | `UTC` | 时区 |
| `PUID` / `PGID` | `1000` / `100` | 期望宿主属主（compose `user:` 固定 1000:100，仅自检显示） |
| `FILE_MODE` | `666` | 下载后文件权限；`keep` 保留引擎默认 `600` |
| `JOB_CONCURRENCY` / `JOB_TIMEOUT_SEC` / `JOB_LOG_LINES` | `1` / `7200` / `2000` | 任务并发、超时与日志保留行数 |
| `HTTP_PROXY` / `HTTPS_PROXY` / `NO_PROXY` | 空 | 出网代理（引擎媒体下载与目录查询） |
| `PLAYCACHE_GB` | `8` | 网页播放 FLAC 缓存上限（GB，按最近最少使用淘汰） |
| `STOREFRONT` / `LANGUAGE` | `us` / `en-US` | **仅兜底**，`config.yaml` 有值时以那里为准 |
| `JELLYFIN_URL` / `JELLYFIN_API_KEY` | 空 | **可选**；设置后启用「本地音乐」；API key 只在服务端 |
| `JELLYFIN_USER_ID` | 空 | 可选；留空使用 Jellyfin 第一个管理员用户 |
| `LYRICS_THIRD_PARTY` | `true` | 第三方歌词（Apple Music 逐字 + 网易云音乐 + LRCLIB + 自定义源）；设为 `false` 只用 Jellyfin / 音乐库本地歌词 |

### `config.yaml` 键

见仓库根 [`config.example.yaml`](config.example.yaml)（50+ 键，含 `alac-max`、`lrc-type`、`convert-*`、`tag-*`、`save-animated-artwork`、`proxy`…）。把它当作引擎配置而不是本项目配置，上游新增键无需改前端代码。

## 🔌 HTTP API

除 `/healthz`、`/favicon.ico`、静态资源与登录/初始化接口外，页面与 `/api/*` 都需要登录会话。

| 分类 | 路由与说明 |
|---|---|
| 基础 | `GET /healthz`（免登录）；`POST /api/setup`、`/api/login`、`/api/logout`；`GET /api/status` 运行状态 |
| 发现 | `GET /api/search?q=&region=`、`GET /api/search/stream`（NDJSON 流式）；`GET /api/charts`、`/api/discover`、`/api/recommendations`、`/api/listening`；`POST /api/listening/play` |
| 目录/音质 | `GET /api/codecs?url=&region=&autoMatch=1`（能力 + 地区计划）；`GET /api/format?id=&hls=`（位深/采样率/码率）；`POST /api/apple/2fa` |
| 电台/试听 | `GET /api/station/next/:id`（每批 2 首，调用即前移）；`POST /api/radio/prepare`（准备整首 FLAC） |
| 任务 | `GET/POST /api/jobs`；`GET /api/jobs/:id/events`（SSE）；`POST /api/jobs/:id/retry`、`/cancel`；`DELETE /api/jobs/:id`；`POST /api/jobs/clear-finished`；`GET /api/jobs/:id/direct` |
| 音乐库/播放 | `GET /api/play?path=`（FLAC 缓存 + Range）；`GET /api/library/track?path=`；`GET /api/library/lyrics?path=`（本地 `.lrc`/`.ttml` / 内嵌标签 + 第三方回退）；`GET /api/library/album?artist=&album=`（流式 zip）；`GET /api/cover?path=&w=` |
| 配置 | `GET /api/config`、`POST /api/config`（白名单 + 原地写回 `config.yaml`）；`GET/POST /api/lyrics/sources`（歌词来源开关与自定义源） |
| 本地音乐（可选） | `GET /api/jellyfin/status`；`/api/jellyfin/albums`、`/artists`、`/tracks`、`/playlists`（支持 `offset/limit/q/sort/seed/favorite/refresh`）；`/api/jellyfin/album/:id`、`/artist/:id`、`/playlist/:id`、`/search`、`/lyrics/:id`、`/image/:id`；`GET /api/jellyfin/stream/:id`（同源代理，支持 Range 或转 FLAC 缓存）；`POST /api/jellyfin/favorite`；`POST /api/jellyfin/playlists`（新建，可带 `trackIds`）；`POST /api/jellyfin/playlist/:id/items`（加入曲目） |

## 🧭 页面

| 路径 | 内容 |
|---|---|
| `/` | **发现**：今日焦点、最新发行、为你精选、更多货架、热门榜单、内联搜索 |
| `/jellyfin` | **本地音乐**（可选）：精选专辑、专辑/艺人/歌曲/播放列表/收藏 Tab、详情、播放器与歌词 |
| `/jobs` | **任务**：新建下载、队列、检视器（手机端为底部抽屉） |
| `/jobs/:id/config` | 单任务生成的引擎配置查看 |
| `/library` | **音乐库**：馆藏页头、搜索/排序、专辑分组、播放与下载到本机 |
| `/settings` | **配置**：分区跳转、下载设置、运行信息、播放与歌词、歌词来源、2FA、引擎配置 |
| `/item?kind=&id=&region=` | Apple 专辑 / 单曲 / 艺人 / 播放列表深链页 |
| `/search?q=` | 旧链接，302 重定向到发现页并展开内联搜索 |
| `/next/*` | 同一 SPA 的兼容别名（boot 的 `base` 不同） |

## 🧪 开发与测试

```bash
# 服务端
cd web
npm ci
npm run typecheck
npm test              # 构建 + 13 组测试；播放相关测试需要 ffmpeg
npm run app:typecheck
npm run app:build     # 输出到 web/public/app

# SPA 开发
cd web/app
npm ci
npm run dev
```

- `web/src` 提供 Express 外壳、API、队列、缓存与适配器；`web/app` 提供 React SPA。
- 服务端在页面请求时把当前数据以 `window.__BOOT__` 注入；页面交互走 JSON / SSE / NDJSON 接口。
- 测试不依赖线上 Apple / Jellyfin：使用夹具与局部 stub；真实 Jellyfin 集成由可选环境变量开启。

## 🚀 发布与 CI

- **push / PR 到 `main`**：只跑 `.github/workflows/ci.yml`（Node 22、安装 web 与 web/app 依赖、安装 ffmpeg、服务端 typecheck + `npm test`、SPA typecheck + build），不发布镜像。
- **发布 tag `v*`**：`publish.yml` 拉取上游 wrapper / engine，构建并推送两个镜像到 GHCR：
  - `ghcr.io/rheatin/amdl-web:latest`、`v*`、`sha-*`、`date-*`
  - `ghcr.io/rheatin/amdl-web-wrapper-lite:latest`、`v*`、`sha-*`、`date-*`
  > 每次 tag 发布都会同时重建两个镜像；即使上游 wrapper 没有新提交，wrapper 镜像的 digest 也会因 OCI revision label 变化而更新。是否真的有代码变化以镜像 label `io.amdl.upstream.wrapper.sha` 为准。
- **每周一 04:00 UTC**：重新拉取上游 wrapper / engine 刷新 `latest`。
- **手动 dispatch**：可指定 `wrapper_ref` / `engine_ref`。
- Dependabot 每周检查 `web/`、`web/app/`、Docker 基础镜像与 GitHub Actions；合并 PR 只触发 CI。

## 🗄 数据与缓存

以下路径都位于容器内 `/data`（宿主演宿主目录由 `DATA_DIR` 或 compose 卷决定）：

| 路径 | 内容 |
|---|---|
| `amdl-web.json` | 本地账号、任务记录与结果（原子写） |
| `session.secret` | 会话签名密钥（未设置 `SESSION_SECRET` 时自动生成） |
| `jobcfg/<id>/config.yaml` | 每个任务私有的引擎配置（基于 `config.yaml` + 任务覆盖） |
| `direct/<id>/` | 仅下载到本机的临时文件；下载响应结束或 TTL 2 小时后删除 |
| `playcache/` | 音乐库播放的 FLAC 转码缓存（`PLAYCACHE_GB` LRU） |
| `jellyfin-cache/` | Jellyfin 不兼容编码转 FLAC 的缓存 |
| `format-cache.json` | 音质明细缓存（6 小时 TTL，最多 500 条） |
| `ttl-cache.json` | 榜单 / 个性化货架 TTL 缓存的磁盘快照（重启后恢复，按 TTL 刷新） |
| `listening.json` | 本地播放历史（听歌 DNA 与最近播放） |
| `lyric-sources.json` | 内置歌词来源开关与自定义歌词源 |
| `config.yaml.bak` | 网页写回 `config.yaml` 前的备份 |
| `wrapper` 卷（`data/wrapper`） | Apple 账号会话、token 缓存、`2fa.txt` |

## 🧱 构建相关改动（相对上游）

- **`wrapper-entrypoint.sh`**：修正上游 entrypoint 检查账号数据库路径错误的问题；保留旧路径 fallback，并把容器 DNS 复制进 Android 层 rootfs。
- **`Dockerfile.amdl`**：vendor cJSON / Dobby 到 `wrapper-lite/deps/` 并用 `-DFETCHCONTENT_SOURCE_DIR_*` 注入；`BUILD_JOBS` 限制并发。
- **`Dockerfile.web`**：合并镜像并在构建期自检引擎可执行、引擎能否启动、系统 CA 是否存在；上游 FairPlay 已改为纯 Go，不再搬运旧 cdylib。
- **`scripts/fetch-upstream.sh`**：统一拉取上游 tarball、解析 ref 为 commit、生成 `deps.lock`；镜像 label 记录上游版本。

## ⚠️ 已知限制

- `wrapper-lite` 的 rootless 启动器需要在容器内挂载 procfs，部分内核不允许，默认使用 `privileged: true`；若内核支持可改用上游 `wrapper-lite-qemu`。
- Apple 按 IP 限流，不建议提高 `JOB_CONCURRENCY`（默认 1）。
- 地区改写只影响元数据，不代表账号有该区曲目的授权。
- 自动匹配不是万无一失（艺人 + 时长 ±1 秒），请核对任务结果。
- ALAC 在 Chrome / Firefox 无法直接播放，首次播放需要服务端转 FLAC（无损但需要短暂等待）；FLAC 缓存占用 `PLAYCACHE_GB`。
- Jellyfin 转码缓存 `jellyfin-cache/` 目前没有自动 LRU 清理，可按需手动清理该目录。
- 仅验证 `linux/amd64`。
- 任务状态保存于 JSON 文件，适合个人/小规模使用；数据量很大时可换 SQLite。

## 🙏 致谢

| 项目 | 角色 | 许可证 |
|---|---|---|
| [WorldObservationLog/wrapper](https://github.com/WorldObservationLog/wrapper)（`lite` 分支） | 解密后端：账号会话、`/m3u8`、`/key`、`/lyrics`、`/license`、`/webplayback` | MIT |
| [WorldObservationLog/Temari](https://github.com/WorldObservationLog/Temari) | FairPlay Streaming 解密库 | MIT |
| [zhaarey/apple-music-downloader](https://github.com/zhaarey/apple-music-downloader) | ripper 引擎：目录与元数据、m3u8、分片下载、标签与封面 | 上游未声明许可证 |
| [WorldObservationLog/AppleMusicDecrypt](https://github.com/WorldObservationLog/AppleMusicDecrypt) | 配置与用法参考 | AGPL-3.0 |
| [glomatico/gamdl](https://github.com/glomatico/gamdl) | 生态灵感来源 | MIT |
| [mwader/static-ffmpeg](https://hub.docker.com/r/mwader/static-ffmpeg) | 静态 ffmpeg / ffprobe | 见镜像说明 |
| [Liquid Glass](https://github.com/bilalgursen/liquid-glass) / `@ui-sdk/react` | SPA 玻璃组件 | 见组件包说明 |
| [node](https://hub.docker.com/_/node) · [golang](https://hub.docker.com/_/golang) | 构建与运行时基础镜像 | 各自许可证 |

## 📜 许可证

- 本仓库自有代码（`web/`、`Dockerfile.*`、脚本、文档）：**MIT**，见 [`LICENSE`](LICENSE)。
- `WorldObservationLog/wrapper`、`Temari` 为 **MIT**；`AppleMusicDecrypt` 为 **AGPL-3.0**。
- `zhaarey/apple-music-downloader` **未声明许可证**：本项目仅作为本地构建依赖使用，不随仓库或镜像分发。
- 上游源码（`wrapper-lite/`、`engine/`）不在本仓库中，请按 `scripts/fetch-upstream.sh` 获取。

## ⚖️ 合规声明

使用本项目需要 Apple Music **付费订阅**。绕过 DRM 在多数司法辖区受 DMCA §1201 / EUCD 第 6 条等约束，请**仅用于个人自用归档**，不要公开暴露服务，也不要再分发下载内容。
