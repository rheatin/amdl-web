# amdl-web

自托管的 Apple Music 下载站点：**浏览器里登录 → 粘贴链接 → 下载无损音乐**，以 Docker 部署。

本仓库提供 Web 界面与 Docker 编排；解密与下载复用下面「致谢」中列出的开源组件。

[English README →](README.en.md)

---

## ✨ 特性

- **Web 登录 → 填链接 → 下载**：无需命令行；任务有实时日志（SSE）、进度与结果记录。
- **编码按曲目真实能力生成**：解析链接后查询 Apple 目录 API 的 `audioTraits`，只列出该曲目
  真正支持的无损 / Dolby Atmos / AAC（专辑与播放列表取全部曲目的能力合集），而不是写死的选项。
- **不需要 Widevine CDM**：走 FairPlay 路线，只需一个 `wrapper-lite` 服务。
- **不挂 `docker.sock`**，前端容器**非特权**：ripper 与前端同容器，通过子进程调用。
- **歌词默认开启**：写进音频标签，并另存一份 `.lrc`；逐行或逐字 / 翻译或罗马音 / `lrc` 或 `ttml` 可按任务临时改。
- **失败一首不算白下**：引擎只有在全部成功时才打印落盘清单，所以任务失败时前端会按 mtime
  把这次真正写出的文件找回来 —— 状态记为 `partial`（部分完成）、权限照样统一、并给一个重试按钮。
- **下载后统一文件权限**（默认 `666`），便于以其它 uid 运行的媒体服务器读取。
- **元数据地区可按任务覆盖**：选「日本 jp」即把链接改写成日区，文件名与标签拿到日文原名；
  目标区没有这条记录时**自动回退**并在预览里说明；可选「自动找等价记录」（要求艺人+时长一致，有下错风险）。
- **榜单 / 推荐 / 搜索结果里可以试听**：电台卡点击直接进直播流（不再跳 Apple Music 网页）；
  目录给的 30 秒片段**不加密**
  （实测直接 GET 就返回普通 MP4，头 12 字节是 `ftyp`/`M4A `），
  所以浏览器**直连 Apple CDN** 播放 —— 不碰 wrapper、不下整首、流量不过 NAS。
- **详情页直接选格式**：专辑/播放列表/单曲页查询目录能力，列出 ALAC / Dolby Atmos / AAC，
  每个按钮带位深/采样率或码率；不用回搜索页才能换格式。
- **触屏也能直接下载**：搜索结果封面在手机上有一个常驻下载键，点开就是格式面板
  （桌面端仍是悬停/键盘聚焦展开）。
- **最新发行 + 音乐库亲和**：发现页按发行日期列出最新专辑/单曲，并用已下载音乐的
  艺人频次 + 发行新鲜度重排「为你精选」；已入库内容不重复推荐，同艺人最多两条。
- **音乐库可直接下载到本机**：单曲按原始文件保存，整张专辑由服务端流式打包成 zip
  （音频不再 deflate，避免 NAS 做无用的压缩）；下载落在**浏览器所在电脑**的下载目录。
- **仅下载到本机**：搜索/详情/任务页可勾选“仅下载到本机”，引擎写到 `data/direct/<任务>`，
  浏览器取走后立即删除；不进入音乐库。若一直不下载，临时目录 2 小时后自动清理。
  这是**临时落盘**而不是零写盘 —— 解密仍必须在 NAS 上完成。
- **网页里直接播放音乐库**：底部常驻播放条（桌面居中浮在内容区、手机贴底）、整张专辑作为队列、可拖动进度条；
  支持系统媒体控制（锁屏 / 耳机键 / 媒体面板）的播放、暂停、上下曲与进度跳转。
  引擎落盘的是 ALAC，而 Chrome / Firefox **放不了 ALAC** —— 所以首次播放时服务端把
  它转成**等价的 FLAC**（两者都是无损，只是熵编码不同，不损失任何信息；实测约 1 秒），
  缓存后再次播放是瞬时的。缓存上限由 `PLAYCACHE_GB` 控制，超了按最近最少使用淘汰。
- **本地音乐（Jellyfin）**：设置 `JELLYFIN_URL` 与 `JELLYFIN_API_KEY` 后，导航出现「本地音乐」，
  可直接浏览/搜索 Jellyfin 的专辑、艺人、歌曲，播放全部与随机播放；播放器升级为全屏
  Now Playing，带封面环境光、可拖动进度、队列面板与同步歌词。ALAC/APE/DSD 等浏览器
  不支持的格式由服务端按需转成 FLAC 缓存后再支持拖动。
- **网页内提交 Apple 2FA 验证码**，无需登录 NAS 改文件。
- **前端是 React SPA**：Vite + React 19 + Tailwind v4，控件使用 Liquid Glass 组件包（真实 WebGL2 玻璃）；
  Express 只渲染一个带 `window.__BOOT__` 的外壳，页面数据仍由服务端注入，交互走现有 JSON / SSE / NDJSON 接口。
- **左侧常驻导航**：桌面 248px 侧栏（队列、命令面板、账户固定在底部），手机 56px 顶栏 + 抽屉；
  内容不再被顶部 tab 占掉整行，导航与正文各自独立。
- **专辑页氛围背景**：封面经模糊取色铺在 hero 后方，封面 / 标题 / 曲目表不再套卡片；
  曲目行改为全宽分隔线，播放与下载放在行尾，手机与桌面保持同一套层级。
- **导航命令面板**：`Ctrl/Cmd+K` 搜索并跳转页面；设置里的开关/滑杆、任务行的操作组、
  删除的滑动确认、完整配置的弹窗也都是同一套组件。
- **组件覆盖**：导航 tab 用 GlassButtonGroup，所有文本输入用 GlassInput，筛选排序用 GlassMenu，
  任务进度用 3px 细线轨道；内容区不再默认套 GlassCard，玻璃只留给输入、浮层和播放条。
- **发现页内联搜索**：搜索框从右侧展开，结果就地替换货架，收起即回到发现——不再跳页再返回。
- **发现 / 榜单编辑密度**：推荐货架与榜单不再套玻璃卡片；桌面 6 列布局、手机横向滑动，
  歌曲榜是 4 列紧凑排名行，专辑 / 歌单 / MV 用带名次的海报网格；货架超过 6 项时按「全部」原位展开。
- **滚动条自动隐藏**：页面、侧栏和横向货架默认没有常驻白条；滚动 / 惯性滚动期间才浮出细滚动条。
- **任务页 / 音乐库 / 配置页**：任务创建区、队列和检视器改为发丝线分隔的平面结构；
  音乐库去掉网格外卡片；配置页按区块分组，改动后在底部出现浮动保存条（无改动时不占屏幕）。
- **软导航**：顶部 tab 与站内链接走软跳转（取 HTML 里的 boot JSON 重新渲染），播放器不断、
  滚动位置可控；异常一律回落到整页跳转。
- **目录缓存**：服务端对榜单（6 小时）与个性化推荐（2 小时）做进程内 TTL 缓存并合并并发请求；
  浏览器端再缓存 15/30 分钟，因此反复进出发现页不再重复请求 Apple，手动「刷新」按钮强制绕过。

## 🏗 架构

```
浏览器（登录 / 解析链接 / 任务实时日志 / 音乐库）
   │ HTTP + SSE
   ▼
amdl-web 容器 ── 前端（Node + Express 外壳 + React SPA）
   │  spawn 子进程（每个任务一份私有 config.yaml）
   ▼
apple-music-dl ── ripper（Go；内含 Temari 完成 FairPlay 解密）
   │ HTTP :12340
   ▼
wrapper-lite ── 解密后端（Apple Music 账号会话 + /m3u8 /key /lyrics /license）
   │
   ▼
音乐目录（ALAC / Atmos / AAC）
```

仍然只起两个服务：`wrapper-lite`（唯一的「后端服务」）与 `amdl-web`（前端 + ripper）。
更多设计细节见 [`docs/DESIGN.md`](docs/DESIGN.md)。

## 📁 目录结构

```
.
├── docker-compose.yml        # 部署栈（wrapper-lite + amdl-web）
├── Dockerfile.web            # 合并镜像：Go 编译 ripper + Node 构建前端 + slim 运行时
├── Dockerfile.amdl           # wrapper-lite 的构建补丁（见「构建相关改动」）
├── .env.example              # 配置与私密信息集中在此（复制为 .env）
├── config.example.yaml       # 引擎配置模板（exit-on-error / 落盘目录 / 歌词项）
├── web/                      # 前端源码
│   ├── src/                  #   Express 服务、认证、Apple 目录客户端、ripper 适配器、队列
│   ├── app/                  #   React SPA（Vite + Tailwind + Liquid Glass 组件包）
│   ├── views/                #   唯一模板 next.ejs（React 外壳）
│   ├── public/app/           #   SPA 构建产物（vite build 生成，不入库）
│   └── test/                 #   单元测试（含页面 boot 契约）
├── smoke-wrapper.sh          # 无凭据冒烟测试（验证启动链路与 /status）
├── verify-stack.sh           # 部署验证脚本
└── docs/
    ├── DESIGN.md             # 设计说明与「构建能过、运行才炸」的坑
    └── DEPENDENCIES.md       # 依赖清单、当前版本、检查与升级步骤
```

## 🧑‍💻 前端开发

页面由 `web/app` 的 React 应用渲染，`web/src` 只提供外壳与 API。

```bash
# 构建 SPA 到 web/public/app（Docker 构建也会做这一步）
cd web/app
npm ci
npm run typecheck
npm run build

# 服务端
cd ../..
cd web && npm run build && npm start
```

Liquid Glass 组件包需要 WebGL2；浏览器不支持时会自动退回 CSS 毛玻璃。
新增页面时，服务端在 boot 里注入数据，组件只用 `getJson` / `post` / `EventSource` 与现有接口通信。

## 🚀 发布与 CI

- **push / PR 到 main**：只跑 `.github/workflows/ci.yml`，执行服务端 typecheck + 测试、
  SPA typecheck + 构建；不会构建或推送镜像。
- **发布 tag**：`git tag -a v2026.12.11 -m "..." && git push origin v2026.12.11`
  触发 `publish.yml`，发布 `latest`、版本号、`sha-*` 与 `date-*` 镜像。
- **每周一 04:00 UTC**：`publish.yml` 重新拉取 wrapper / engine，刷新 `latest`。
- **手动发布**：在 Actions 里运行 `publish`，可指定上游 `wrapper_ref` / `engine_ref`。
- 仓库与镜像为公开时，标准 GitHub-hosted runner 与公开 GHCR 包不占私有额度；
  发布节奏按 tag 控制是为了减少无意义的镜像重建和 tag 堆积。

## 🚀 快速开始

前置：Docker + Compose v2，`linux/amd64` 环境。

```bash
git clone <this repo> amdl-web && cd amdl-web
cp .env.example .env                 # 填 Apple 账号、音乐目录等
cp config.example.yaml config.yaml   # 可选：调整引擎默认行为

# 1) 使用 GHCR 上已经构建好的镜像（推荐）
cp docker-compose.ghcr.yml docker-compose.override.yml
docker compose pull

# 2) 起栈
docker compose up -d
# 打开 http://<host>:2000 → 首次访问创建管理员账号
```

> `docker-compose.override.yml` 会被 Compose 自动加载，之后所有 `docker compose`
> 命令都会使用 GHCR 镜像；不需要再本地构建。若网络访问 GHCR 需要认证，先执行
> `docker login ghcr.io`。

### 本地构建（开发或需要改代码时）

```bash
# 不要加载上面的 override，或先删掉 docker-compose.override.yml
git clone -b lite https://github.com/WorldObservationLog/wrapper.git wrapper-lite
git clone https://github.com/zhaarey/apple-music-downloader.git engine
docker compose build
sh smoke-wrapper.sh
docker compose up -d
```

### 接入 Apple 账号

账号登录由 **wrapper-lite** 负责（本节只涉及「解密权限」）。两种方式：

```ini
# .env —— 首次登录用，成功后会话会缓存进 data/wrapper/，可以再留空
USERNAME=your-apple-id@example.com
PASSWORD=your-apple-password
```

```bash
docker compose up -d wrapper-lite
docker compose logs -f wrapper-lite
```

- 需要 **Apple Music 付费订阅**。
- 登录成功后会话缓存在 `data/wrapper/`，**之后可把密码清空**。
- 若 Apple 要求 **2FA**：容器日志会提示，到网页「配置」页提交 6 位验证码即可
  （网页写入 `data/wrapper/2fa.txt`，wrapper-lite 轮询读取）。
- Apple 的 **媒体 token**（`media-user-token` / `authorization-token`）属于「下载相关」，
  写在 `config.yaml` 里，见下一节。

## ⚙️ 配置分层

只有三个地方，各管一摊，互不重叠：

| 放什么 | 放哪里 | 怎么改 |
| **下载相关**：音质、歌词、封面、命名模板、转码、地区/语言、Apple 凭据 | `config.yaml`（引擎配置） | 网页「配置 → 下载设置」直接改（音质/歌词/地区/语言），**写完立即生效**；其余键（凭据、命名、转码、落盘路径）仍需编辑文件 |
| **只影响一次**：本次任务的歌词覆盖、**元数据地区** | 网页「新建下载」里的「本次任务临时覆盖」/「元数据地区」 | 直接勾选，不落盘 |

网页的「配置 → 下载设置」写回的就是 `config.yaml` 本身（绑定挂载，容器内外同一个文件），
所以不存在第二份配置，也**不需要重启容器**——写入是原地改，inode 不变。
每次写入前自动备份到 `data/web/config.yaml.bak`。
凭据（`media-user-token` / `authorization-token`）与落盘路径**不提供网页入口**：前者属于账号侧，
后者写错会让音乐库整页变空且当场没有任何报错。

页面底部仍会**只读**地展示打码后的 `config.yaml` 全文与 `.env` 实际生效值 —— 随时可以核对。

### 元数据地区（把罗马音标题换成日文原名）

**问题**：同一首歌，Apple 给不同店面配的元数据不同 —— 大陆区常见英文/罗马音
（`Hanabira`、`Kawakiwoameku`），日区是原名（`はなびら`、`カワキヲアメク`）。
引擎的**文件名与内嵌标签直接取自「你查询的那个店面」**，所以想要日文原名就得让引擎按日区取数。

**怎么做**：引擎的地区**只从 URL 取**（`checkUrl`），`config.yaml` 里的 `storefront` 只影响引擎自己的搜索。
因此「本次任务用日区元数据」在实现上就是**改写链接里的地区段**：网页新建下载时选「元数据地区 = 日本 jp」，
服务端把 `music.apple.com/cn/…` 改成 `music.apple.com/jp/…` 再交给引擎（音频是同一条记录，只是元数据换了写法）。

三种结果，**在点下载之前**就会显示：

| 情况 | 行为 |
|---|---|
| 目标区有这条记录 | 按目标区执行（文件名/标签是日文原名） |
| 目标区没有（目录 404） | **回退**到链接原本的地区，并在预览与任务页注明原因 |
| 查询失败（网络/token） | 同样回退，但提示写「无法确认」而不是「没有」——两者含义不同，不混为一谈 |

播放列表与艺人链接**不做预检**（拿不到「整条记录」的概念），按目标区直接跑，失败会在任务里报错。

**发现页的内联搜索也能选商店**（与概览页共用同一个选择器）：搜「Hanabira」时把商店切到日区，出来的就是
「はなびら」那一条记录，点结果里的下载按钮会带着该商店一起建任务；搜索框旁写明本次搜索范围，
不指定时用 `config.yaml` 的 `storefront`。想要日文原名时，**先在发现页搜到那条记录**，
比贴 CN 链接再指望自动匹配更可靠。

勾选「目标区没有时自动找等价记录」后，会先在目标区搜一次：**只有艺人名与时长都一致（±1 秒）**
才改用搜到的另一条记录（例如 EGOIST《Departures》在日区是 2020 再版，id 不同、标题才是日文原名）；
任何一项对不上**一律回退，绝不替换**。搜索词从「艺人 + 完整曲名」逐步放宽到「艺人 + 曲名首词」「仅艺人」，
因为实测完整罗马音标题在日区**一条都搜不到**，缩短后反而能命中。

> ⚠️ 风险：同名不同版本很多（翻唱、现场版、TV size、钢琴版）。艺人+时长是目前最可靠的两个信号，
> 但仍不能保证 100% 正确 —— 换用后请到任务页核对落盘的曲目名与时长，确认无误再删旧版本。
> **不勾选则只回退、绝不替换。** 自动匹配只对单曲链接生效（整张专辑换记录会改变任务规模）。

> 另一个已验证的坑：目录查询的 `language` 会覆盖标题语言 —— 日区 + `language: en-US`
> 拿到的仍是英文/罗马音标题。想稳定拿日文原名，别把 `language`/`LANGUAGE` 设成 `en-US`。

### `.env` 键

| 键 | 默认 | 说明 |
|---|---|---|
| `USERNAME` / `PASSWORD` | — | Apple ID（仅 wrapper-lite 首次登录需要） |
| `ADMIN_USER` / `ADMIN_PASSWORD` | 空 | 站点管理员；留空则首次打开网页时创建 |
| `SESSION_SECRET` / `SESSION_DAYS` | 自动生成 / `30` | 会话签名密钥与有效期 |
| `MUSIC_DIR` | `./music` | 音乐落盘目录（宿主绝对路径） |
| `WEB_BIND` / `WEB_PORT` | `0.0.0.0` / `2000` | 网页监听 |
| `TRUST_PROXY` | `false` | 反向代理后置 `true` 才信任 `X-Forwarded-*` |
| `TZ` | `UTC` | 时区（日志时间与文件 mtime） |
| `PUID` / `PGID` | `1000` / `100` | 期望的宿主属主（需与 compose 的 `user:` 一致；仅用于自检提示） |
| `FILE_MODE` | `666` | 下载后统一文件权限；`keep` 表示沿用引擎默认 `600` |
| `JOB_CONCURRENCY` | `1` | 并发任务数（Apple 会按 IP 限流，建议保持 1） |
| `JOB_TIMEOUT_SEC` / `JOB_LOG_LINES` | `7200` / `2000` | 单任务超时与日志保留行数 |
| `HTTP_PROXY` / `HTTPS_PROXY` / `NO_PROXY` | 空 | 出网代理（引擎下载媒体流走系统代理） |
| `STOREFRONT` / `LANGUAGE` | `us` / `en-US` | **仅兜底**：`config.yaml` 里写了就以那里为准 |
| `JELLYFIN_URL` / `JELLYFIN_API_KEY` | 空 | 本地音乐接入；填了才会出现「本地音乐」。API key 只在服务端使用 |
| `JELLYFIN_USER_ID` | 空 | 可选；留空自动使用 Jellyfin 第一个管理员用户 |

### `config.yaml` 键

见仓库根的 `config.example.yaml`（逐项注释，含 50 余个键：`alac-max`、`lrc-type`、
`convert-*`、`tag-*`、`save-animated-artwork`、`proxy`…）。把 `config.yaml` 当作
「引擎的配置文件」而不是「本项目的配置文件」，上游新增的键都能直接用，无需改代码。

## 🔌 HTTP API

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/healthz` | 健康检查（免登录） |
| GET | `/api/status` | 运行状态：wrapper-lite、2FA、token 缓存、队列与任务数（需登录） |
| POST | `/api/setup` | 首次运行创建管理员 |
| POST | `/api/login` · `/api/logout` | 会话 |
| GET | `/api/codecs?url=&region=&autoMatch=1` | 解析链接并返回**真实可用编码** + 地区计划（会不会回退 / 有没有自动匹配） |
| GET | `/api/search?q=&region=` | Apple Music 目录搜索（`region` 指定商店，缺省用 `config.yaml` 的 `storefront`） |
| GET | `/api/charts` | 热门榜单（按商店） |
| GET | `/api/format?id=&hls=` | 单曲的真实位深 / 采样率 / 码率。搜索列表只带 `audioTraits`（无数字），卡片展开下载面板时按需调用 |
| GET | `/api/jobs` · POST `/api/jobs` | 任务列表 / 创建（`options` 里的键=本次临时覆盖；`region` / `autoMatch` = 元数据地区） |
| POST | `/api/jobs/:id/retry` | 重试：克隆原任务（引擎会跳过已下载的曲目，只补失败的几首） |
| GET | `/api/jobs/:id/events` | SSE：`hello` / `log` / `status` |
| POST | `/api/jobs/:id/cancel` | 取消排队中或运行中的任务 |
| DELETE | `/api/jobs/:id` | 删除已结束任务的记录（不动已下载的文件） |
| POST | `/api/jobs/clear-finished` | 清空所有已结束任务 |
| GET | `/api/jellyfin/status` | 本地音乐状态（Jellyfin 可达性、用户、版本） |
| GET | `/api/jellyfin/albums` · `/artists` · `/tracks` | Jellyfin 目录分页（`offset` / `limit` / `q` / `sort`） |
| GET | `/api/jellyfin/album/:id` · `/artist/:id` · `/search` | 专辑/艺人详情与混合搜索 |
| GET | `/api/jellyfin/stream/:id` · `/lyrics/:id` · `/image/:id` | 同源音频代理（支持 Range，不支持的编码自动转 FLAC 缓存）、歌词与封面 |
| GET | `/api/config` | 只读配置快照（凭据打码） |
| POST | `/api/config` | 写回 `config.yaml`（白名单 + 取值校验 + 原地写，写完立即生效） |
| GET | `/api/discover` | 「为你推荐」：按账号个性化的货架，Apple 每日刷新（需 `media-user-token`） |
| GET | `/api/station/next/:id` | 电台接下来要播的曲目（每次 2 首，调用即前移） |
| POST | `/api/radio/prepare` | 把一首电台曲目准备成可整首播放的 FLAC（下载解密 + 转码 + 清临时文件） |
| GET | `/api/play?path=` | 播放库内文件：首次边转 FLAC 边发，之后支持 Range（可拖进度条） |
| GET | `/api/library/track?path=` | 把库内单曲按原始文件下载到浏览器所在电脑（只认 store 登记过的路径） |
| GET | `/api/library/album?artist=&album=` | 把同一张专辑流式打包成 zip；音频用 store 模式，不再压缩 |
| GET | `/api/jobs/:id/direct` | 下载“仅下载到本机”任务的临时文件；响应结束后删除 `data/direct/<id>` |
| GET | `/api/cover?path=&w=` | 音乐库封面。只暴露封面文件本身，路径必须落在落盘目录下；`w` 指定缩略宽度 |
| POST | `/api/apple/2fa` | 提交 Apple 2FA 验证码 |

## 🧭 页面

| 路径 | 内容 |
|---|---|
| `/` | **发现**：「为你推荐」（按账号个性化，Apple 每日刷新）+ 热门榜单；搜索收在可展开的按钮里 |
| `/jobs` | **任务**：输入链接/关键词 → 排队 → 进度 → 检视器 |
| `/search?q=` | 旧链接，302 到发现页并展开内联搜索 |
| `/item?kind=&id=` | 专辑 / 播放列表详情（深链，不占导航位） |
| `/library` | 音乐库（按专辑分组，每首可播放） |
| `/settings` | 配置 |

> 首页与任务页是分开的：队列一长会把榜单挤到折叠线以下，而没有任务时首屏又空着 ——
> 两种状态各占半屏，谁都不好。拆开之后各自都能占满。

### 「为你推荐」需要 `media-user-token`

发现页顶部那 12 个货架（专属推荐歌单 / 最近播放 / 专属电台推荐 / 最新发行…）来自
`/v1/me/recommendations`，**按账号个性化、每天刷新**（每个货架带 `nextUpdateDate`）。
它需要 `config.yaml` 里的 `media-user-token`；没配时这一块整块不出现，页面只剩榜单。

两个 token 缺一不可，且**开发者 token 必须是现抓的**：实测用 `config.yaml` 里的
`authorization-token` 配 `media-user-token` 会 401，必须用从 music.apple.com
bundle 抓到的那个（`src/ampmusic.ts` 的 `tokenCandidates`）。

电台整首播放：点 ▶ 连续播整首（下载 → 解密 → FLAC 缓存 → 清临时目录），第一首要等 20–50 秒。

### 电台不是直播流

实测 CN 区**每一个** station 的 `playParams` 都是 `{format:"tracks", hasDrm:false}`，
`isLive` 一律 false —— 包括用户自己的个性化电台（`ra.u-*`）与编辑电台
（贝多芬电台、硬摇滚电台…）。也就是说 Apple 在这里给的「电台」本质是
**服务端排好的一串曲目**，不是需要解 DRM 的直播流。

所以电台播放不碰 Widevine / FairPlay：`POST /v1/me/stations/next-tracks/<id>`
（必须 POST，GET 是 405）每次给 **2 首**，且每次调用都往前推
（实测连调三次拿到六首不同的）。界面在剩不到 3 首时再要一批，于是连续播。
带 `{"trackId":"<id>"}` 可以从某首歌点起。

卡片标题仍是外链，想去官网看照样能去。
若哪天遇到 `format:"stream"` 的台，这条路径取不到流，需要另做 DRM 处理。

## 🧱 构建相关改动（相对上游）

- **`Dockerfile.amdl`**：wrapper-lite 的 CMake 用 `FetchContent`（内部 `git clone`）拉取
  cJSON / Dobby。为在 git 受限环境下可构建，依赖被 vendor 到 `wrapper-lite/deps/` 并通过
  `-DFETCHCONTENT_SOURCE_DIR_*` 注入；同时把 `-j$(nproc)` 收敛为 `-j${BUILD_JOBS}`。
- **`Dockerfile.web`** 内置**构建期自检**，把「只有点下载时才暴露」的错误提前到构建阶段：
  引擎二进制能否 `execve`（musl/glibc 不匹配）、引擎能否正常启动、
  系统 CA 证书是否存在（Go 用系统 CA，而 `node:*-slim` 不带）。

  > 历史：旧版引擎的 FairPlay 解密依赖 Temari 的 **CGO cdylib**（`libtemari.so`），
  > 靠 `runtime.Caller(0)` 定位「与自己同目录」的它，而那是**编译期**的 module 缓存路径，
  > 所以当时必须把模块目录名与 cdylib 一起带进运行时镜像再还原。
  > **上游已换成纯 Go 移植**（`internal/temari/rounds_gen.go`），这段搬运已删除。
- 引擎配置**按任务覆盖**：引擎从进程 cwd 读 `config.yaml`，故每个任务生成私有配置目录。

详细原因与更多坑（含 bind mount 的 inode 陷阱、entrypoint 的 `chown` 影响等）见
[`docs/DESIGN.md`](docs/DESIGN.md)。

### 引擎配置：与上游键名解耦

`config.yaml` 用的是**上游的嵌套结构**（`general` / `media` / `paths` / `metadata` / `convert`）。
上游在 2025 年把配置从扁平结构改成了嵌套结构，例如：

| 旧（扁平） | 新（嵌套） |
|---|---|
| `lite-server` | `general.lite-server` |
| `alac-save-folder` | `paths.alac` |
| `embed-lrc` | `metadata.lyrics.embed` |
| `mv-max` | `media.mv.max` |

**本服务的代码里不写死任何一种键名**：`web/src/engineconf.ts` 把每个标量解析成**点分路径**，
读取一律走候选路径表（`KEYS` + `pickString` / `pickBool`），新路径在前、旧路径在后。

于是上游再改键名时，**只需往 `KEYS` 里加一项候选路径**，调用点（落盘扫描、歌词预填、
地区读取、任务级覆盖）都不用动。反之，写死旧键名会让 UI **静默失效**：
落盘目录读不到 → 音乐库整页变空，歌词控件预填值全错。

### 音乐视频（MV）

MV 的取数与音频走**不同的 DRM 通道**，两者都要满足：

* **引擎侧**：上游按 master playlist 的 `ALLOWED-CPC` 判定该档位用哪套 DRM。
  实测 1440p / 2160p 档为 `com.microsoft.playready:SL3000`（FairPlay 只到 Baseline/AppleBaseline），
  所以 `mv-max: 2160` **必须**配一个会走 PlayReady 的引擎 —— 否则会报
  `license acquisition failed`（`errorCode -42585`）。
* **wrapper 侧**：`POST /license` 需要支持 `drm-type`（`wv`=Widevine 默认，`pr`=PlayReady），
  它决定请求里的 `key-system`（`com.microsoft.playready` / `com.widevine.alpha`）。
  旧版 wrapper-lite 没有这个参数，两种 DRM 都会失败。

两者是**配套**的：只升一边仍然下不动 MV。

### 上游源码获取（git 不可用时）

部分受限网络会重置 TLS（`git` 失败但 `curl` 正常），此时改用 tarball：

```bash
mkdir -p wrapper-lite engine wrapper-lite/deps/cjson wrapper-lite/deps/dobby
curl -sL https://codeload.github.com/WorldObservationLog/wrapper/tar.gz/refs/heads/lite \
  | tar xz --strip-components=1 -C wrapper-lite
curl -sL https://codeload.github.com/DaveGamble/cJSON/tar.gz/refs/tags/v1.7.19 \
  | tar xz -C wrapper-lite/deps/cjson --strip-components=1
curl -sL https://codeload.github.com/BepInEx/Dobby/tar.gz/refs/heads/master \
  | tar xz -C wrapper-lite/deps/dobby --strip-components=1
curl -sL https://codeload.github.com/zhaarey/apple-music-downloader/tar.gz/refs/heads/main \
  | tar xz --strip-components=1 -C engine
```

> wrapper 的 tarball 有约 49MB（内含预编译的 Android rootfs，解包后 116MB+）。
> 在 `/tmp` 是小分区的机器上要解到大盘，否则会 `No space left on device`。
> 若只想升级 `lite/` 源码而不想重下 rootfs，至少要连 CA 包和两个启动文件一起解：
> `tar xzf wrapper.tar.gz -C wrapper --strip-components=1 '*/lite/*' '*/CMakeLists.txt' '*/rootfs/system/etc/security/cacert.pem' '*/entrypoint.sh' '*/wrapper-lite-rootless.c'`。
> 漏掉 `cacert.pem` 时，新版 wrapper 会在 TLS 校验阶段失败，日志里只有一个连接错误。

## 📦 依赖与版本

所有外部依赖的当前版本、检查命令与升级步骤都在
[`docs/DEPENDENCIES.md`](docs/DEPENDENCIES.md)。

截至 2026-12-06 的落后情况：

| 依赖 | 当前 | 上游 |
|---|---|---|
| wrapper-lite（`lite` 分支） | 20 个文件不同，另缺 CA 包 | 2026-12-05 |
| apple-music-dl | 0.1.0 | 0.1.4 |
| EJS | 3.1.10 | 7.0.2（大版本） |
| TypeScript | 5.9.3 | 7.0.2（大版本） |

wrapper 的两处差异值得优先处理：上游新增了把容器 DNS 复制进 Android 层的逻辑（本地没有），
以及 token 读取改成「文件优先，JSON 缓存只补缺」。项目文档里的 2FA 流程会写 token 文件，
旧逻辑下过期缓存可能覆盖手写值。

## ⚠️ 已知限制

- `wrapper-lite` 的 rootless 启动器需要在容器内挂载 procfs，**部分内核不允许**
  （实测某 QNAP 内核上 `cap_add: SYS_ADMIN` 与「fork 进新 PID namespace」两种绕法均无效），
  因此默认使用 `privileged: true`（与上游 README 的做法一致）。若你的环境支持，
  可改用上游的 `wrapper-lite-qemu`，无需特权。
- 引擎写出的文件默认 `600`，本项目下载后统一为 `FILE_MODE`；若媒体服务器以别的 uid 运行，
  保持 `666` 或把其 `PUID` 设为文件属主。
- Apple 会按 IP 限流，**不建议**提高 `JOB_CONCURRENCY`。
- **地区改写只管元数据，不管权限**：能下什么由**账号所在店面**的授权决定，
  贴外区链接不会凭空解锁该区独占曲目（版权上架与否是另一回事）。
- **自动匹配不是万无一失**：靠 Apple 搜索 + 「艺人 + 时长 ±1s」判断，可能找不到（于是回退），
  理论上也可能匹配到同名翻唱；任务页会列出匹配到的记录名与时长差，请自行核对。
- **地区选项对播放列表/艺人不做预检**：会按目标区直接跑，失败表现为任务报错。
- 任务状态存于 JSON 文件（原子写）；数据量大时可平滑替换为 SQLite。
- 仅在 `linux/amd64` 上验证过（上游二进制与 ffmpeg 静态包的原因）。

## 🙏 致谢

本项目站在这些开源项目的肩膀上，特此致谢：

| 项目 | 在本项目中的角色 | 许可证 |
|---|---|---|
| [**WorldObservationLog/wrapper**](https://github.com/WorldObservationLog/wrapper)（`lite` 分支） | **解密后端**：Apple Music 账号会话，提供 `/m3u8`、`/key`、`/lyrics`、`/license`、`/webplayback` | MIT |
| [**WorldObservationLog/Temari**](https://github.com/WorldObservationLog/Temari) | **FairPlay Streaming 解密库**（由 ripper 通过 Go 绑定调用） | MIT |
| [**zhaarey/apple-music-downloader**](https://github.com/zhaarey/apple-music-downloader) | **ripper 引擎**：目录与元数据、m3u8、分片下载、标签与封面写入 | 上游未声明许可证 |
| [WorldObservationLog/AppleMusicDecrypt](https://github.com/WorldObservationLog/AppleMusicDecrypt) | 配置与用法参考（其 v2 走 wrapper-manager） | AGPL-3.0 |
| [glomatico/gamdl](https://github.com/glomatico/gamdl) | 生态中的经典实现，本栈上游的灵感来源之一 | MIT |
| [mwader/static-ffmpeg](https://hub.docker.com/r/mwader/static-ffmpeg) | 运行时静态 ffmpeg（转码 / 动画封面） | 见其镜像说明（含 GPL 组件） |
| [node](https://hub.docker.com/_/node) · [golang](https://hub.docker.com/_/golang) | 构建与运行时基础镜像 | 各自许可证 |

也感谢 [WorldObservationLog](https://github.com/WorldObservationLog) 与
[zhaarey](https://github.com/zhaarey) 的维护者。

## 📜 许可证

- 本仓库包含的代码（`web/`、`Dockerfile.*`、脚本、文档）：**MIT**，见 [`LICENSE`](LICENSE)。
- `WorldObservationLog/wrapper`、`Temari` 为 **MIT**；`AppleMusicDecrypt` 为 **AGPL-3.0**。
- `zhaarey/apple-music-downloader` **未声明许可证**：本项目只把它作为**本地构建的依赖**使用，
  不随镜像或仓库分发；如需再分发请先获得其作者许可。
- 上游源码（`wrapper-lite/`、`engine/`）**不在本仓库中**，请按上文步骤自行获取。

## ⚖️ 合规声明

使用本项目需要 Apple Music **付费订阅**。绕过 DRM 在多数司法辖区受 DMCA §1201 / EUCD 第 6 条
等约束，请**仅用于个人自用归档**，不要公开暴露服务，也不要再分发下载内容。
