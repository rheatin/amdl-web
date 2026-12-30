# 设计说明

记录 amdl-web 的架构边界、关键机制与「构建能过、运行才炸」的坑，便于维护和二次开发。
不包含任何部署环境的私有信息。

## 1. 边界与拓扑

```
浏览器（React SPA + Liquid Glass）
   │ HTTP / SSE / NDJSON
   ▼
amdl-web 容器（Node + Express 外壳 + React 资源）
   ├─ apple-music-dl（子进程；目录、m3u8、分片下载、标签与封面）
   ├─ ffmpeg（播放转码 / 封面缩略图）
   │
   │ HTTP :12340
   ▼
wrapper-lite（Apple 账号会话 + /m3u8 /key /lyrics /license /webplayback）
   │
   ├─ 可选 HTTP：Jellyfin（外部服务，不在 compose 中）
   ▼
MUSIC_DIR（音乐库） + DATA_DIR（状态、缓存、临时目录）
```

- **必需服务只有两个**：`wrapper-lite` 是唯一解密后端；`amdl-web` 是前端 + 队列 + ripper，引擎以子进程运行，因此不需要挂载 `docker.sock`，也不需要给前端容器特权。
- **前端不做解密**：账号、链接解析、目录能力、任务队列、进度、音乐库、推荐、播放缓存与 UI 都在 `amdl-web`。
- **Jellyfin 是可选的第三方连接**：不是本栈服务。仅当 `JELLYFIN_URL` 与 `JELLYFIN_API_KEY` 都非空时启用；不配置时不发任何 Jellyfin 请求，导航和命令中心隐藏「本地音乐」，直接访问 `/jellyfin` 只显示配置说明。
- **音频下载产物**由引擎写到宿主挂载的 `MUSIC_DIR`；前端自有状态、缓存与临时文件全部位于 `DATA_DIR`（容器内 `/data`）。

## 2. 前端渲染层

页面是 React 19 + Vite + Tailwind v4 单页应用，Express 只负责数据和 HTML 外壳：

```
GET /… ─ Express 计算 boot 数据 ─► views/next.ejs（<div id="root"> + window.__BOOT__）
                                           │
                                           ▼
                                 React SPA（web/app）
                                 ├─ 渲染 boot + 实时接口
                                 ├─ Liquid Glass 组件（WebGL2 / CSS 回退）
                                 └─ 软导航 + View Transition
```

- **数据仍由服务端首屏注入**：boot 是 JSON 快照，避免客户端首屏再发一轮请求；任务进度、搜索结果等实时数据走 SSE / NDJSON / JSON。
- **boot 保持小体积**：任务列表不塞整份 `Job.log`，只给 `progress` 与摘要；完整日志由 `/api/jobs/:id/events` 的 `hello` 或任务页接口读取。
- **页面组件**：`login` / `discover` / `jobs` / `jobConfig` / `library` / `jellyfin` / `item` / `settings` / `notFound`，入口见 `web/app/src/main.tsx`。
- **软导航**：站内链接通过 `web/app/src/nav.tsx` 拉取目标页面 HTML，解析 boot JSON 并替换 React 树，不整页刷新、不打断播放器；失败回退整页跳转。存在 `startViewTransition` 时使用共享封面转场。
- **`views/` 只剩 `next.ejs`**；旧 EJS 页面与旧前端脚本已删除。
- **页面路由别名**：主路径（`/`、`/jobs`、`/library`、`/settings`、`/item`、`/jellyfin`、`/jobs/:id/config`）与兼容别名 `/next/*` 共用同一个外壳；`/search?q=` 302 到发现页并展开内联搜索。
- **内联搜索**：发现页搜索框消费 `/api/search/stream`（NDJSON，先出结果先显示），并把 `q` 写回 URL 以便刷新/分享恢复。

## 3. 配置分层

只有三处，各管一摊：

| 内容 | 位置 | 生效方式 |
|---|---|---|
| 部署/宿主机：端口、路径、权限、并发、时区、代理、管理员、会话、播放缓存、Jellyfin 连接 | `.env`（`web/src/config.ts`） | 修改后 `docker compose up -d` |
| 下载语义：音质、歌词、命名、转码、地区/语言、Apple 凭据 | 引擎 `config.yaml`（`web/src/engineconf.ts`） | 网页「配置 → 下载设置」白名单字段原地写回，立即生效；其余直接改文件 |
| 单次任务：歌词覆盖、元数据地区、自动匹配、仅下载到本机 | 新建下载 / 搜索面板 | 只随该任务生成私有配置，不落全局 |

- **和上游键名解耦**：`engineconf.ts` 把每个标量解析为点分路径，读取走候选表（新旧嵌套结构都认）；写回使用当前首选项。
- **原地写**：`config.yaml` 是单文件 bind mount，`sed -i` 或 rename 换 inode 会让容器继续看旧文件；因此用 `fs.writeFileSync` 同路径覆盖。写入前备份到 `data/web/config.yaml.bak`（`/engine` 目录可能不可写）。
- **网页只写白名单**：凭据与落盘路径不提供网页入口，避免误配导致音乐库空白或泄露凭据；API key 等敏感字段在展示时打码。
- **Jellyfin 不进入 config.yaml**：它是部署/宿主机连接信息，只从 `.env` 读取；未配置时由 `jellyfinConfigured()` 统一判定。

## 4. 下载流水线

### 4.1 任务、配置与引擎

- `queue.ts` 维护串行队列（`JOB_CONCURRENCY` 默认 1，避免 Apple IP 限流与 wrapper 并发压力）与运行中进程的 AbortController。
- 引擎从**进程工作目录**读取 `config.yaml`。每个任务由 `ripper.ts` 基于基础配置生成 `data/web/jobcfg/<id>/config.yaml`，按任务覆盖歌词等键，然后以该目录为 cwd 启动。
- 只有显式给出的任务选项才写入覆盖，不写内置默认值，避免任务级默认覆盖用户 `config.yaml`。

### 4.2 编码与音质

- 目录 `audioTraits` 决定 ALAC / Dolby Atmos / AAC / MV 是否存在；专辑与播放列表取全部曲目 traits 的并集。
- `audioTraits` 没有数字。位深 / 采样率 / 码率在打开下载面板或详情页时按需查询 master playlist；优先 wrapper（引擎实际使用），目录 `enhancedHls` 仅在 wrapper 不可用时兜底，且可能低一档。
- `format-cache.json`（6 小时 TTL，最多 500 条）把规格持久化；专辑详情最多探前 6 首，配合客户端缓存与磁盘缓存把重复进入缩短到毫秒级。

### 4.3 地区计划与自动匹配

- 引擎只从 URL 取地区，因此任务级元数据地区实现为改写链接中的 storefront。
- `resolveRegionPlan()` 产生三态：目标区有记录 / 404 缺失 / 查询异常失败；后两者都回退但提示不同，且在建任务前就展示。
- 自动匹配默认关闭：只有艺人一致且时长 ±1 秒才替换；只对单曲生效。任务记录保存实际执行 URL 与计划，重试直接克隆，不再重新探测。

### 4.4 结果落盘与失败找回

- 引擎只有在全部成功时才输出完整清单；失败时 `landed.ts` 按 mtime 从落盘目录找回这次真正写出的文件，使任务成为 `partial` 而不是 `failed`。
- `filemode.ts` 按 `FILE_MODE`（默认 `666`）统一音频与同目录封面/歌词权限；`keep` 保留 `0600`。
- `progress.ts` 从引擎输出解析 `Track x of y` / 曲目 / 规格 / `Decrypting... %` / 收尾汇总。要点：引擎用 `\r` 原地刷新，必须按 `\r` 取最后一段；不能只数 `Decrypted` 行；有错误时不能显示满条。
- SSE 事件为 `hello` / `log` / `progress` / `status`；终态包括 `done` / `partial` / `failed` / `cancelled`，`hello` 必须对齐当前状态，避免终态事件早于连接导致徽章卡住。

### 4.5 仅下载到本机

- 任务 `direct=true` 时，引擎所有保存目录通过覆盖项指向 `data/web/direct/<id>/`，不进入音乐库（`store.allTracks()` 跳过 direct 任务）。
- 浏览器通过 `GET /api/jobs/:id/direct` 取文件；只允许该任务目录内的路径。响应结束或中断后删除目录并标记 `directCleaned`。
- 未下载的临时目录在任务结束 2 小时后由定时清理；启动时清理无任务记录的孤儿目录，正在下载的任务不会被 TTL 删除。
- 这是**短暂写盘**而非零写盘：解密必须在服务器完成。

## 5. 发现、推荐与播放

### 5.1 目录缓存与推荐

- 目录客户端（`ampmusic.ts`）匿名抓取 music.apple.com 的 JWT，按 WebPlayKid 优先逐个试候选，401/403 自动切换。
- 榜单与个性化货架走 `ttlcache.ts`：进程内 TTL、合并并发、失败回退旧值并标记 stale、`force` 绕过缓存；快照持久化到 `ttl-cache.json`，启动后恢复并后台预热，避免冷启动空白。
- `recommend.ts` 为纯函数：
  - **最新专辑 / 最新单曲**按 `releaseDate` 倒序；单曲同专辑只留首曲，同艺人最多 2 条。
  - **为你精选**评分 `0.50 * freshness + 0.35 * libraryAffinity + 0.15 * hotness`：freshness 一年内线性衰减，affinity 来自已下载曲库艺人频次；排除已入库专辑/歌曲，同专辑最多 1 条，同艺人最多 2 条。
  - Apple 个性化货架需要 `media-user-token`；没有 token 时仍可用公开榜单生成最新/精选。
- `listening.ts` 把播放事件存到 `listening.json`（最多 400 条）并生成今日混音与统计，前端用其做听歌 DNA / 最近播放。

### 5.2 试听、电台与播放缓存

- 搜索/榜单的 30 秒片段由 Apple CDN 直接给浏览器，不经过 wrapper。
- Apple 电台（含个性化电台）`playParams` 是排好的曲目队列而非直播流；`/api/station/next/:id` 每次取 2 首并前移游标。整首播放通过 `/api/radio/prepare`：引擎下载解密到临时目录 → 转 FLAC 进 `playcache/` → 清临时目录，不写音乐库。
- 音乐库播放 `GET /api/play?path=`：只接受 store 登记过的文件路径。ALAC 在 Chrome/Firefox 不支持，由 `playcache.ts` 用 ffmpeg 转等价 FLAC（先写 `.part` 再 rename），按 `PLAYCACHE_GB` 与 atime LRU 淘汰；之后 `express` 的 Range / 206 免费获得进度拖动。`PLAYCACHE_GB` 非法或 ≤0 时回退默认 8 GB。
- 音乐库到本机：`/api/library/track` 发原始文件；`/api/library/album` 用 yazl 流式打包，音频用 store 模式不压缩，响应结束后释放。

### 5.3 Jellyfin（可选）

- **启用条件**：`jellyfin.ts` 的 `configured()` 要求 `JELLYFIN_URL` 与 `JELLYFIN_API_KEY` 都存在；`renderNext` 注入 `features.jellyfin`，`Nav` 与 `CommandPalette` 据此隐藏入口。未配置时 `bootJellyfin` 只返回 `configured:false`，页面渲染 SetupCard。
- **适配层**：把 Jellyfin Items 映射成 `JfAlbum/JfArtist/JfTrack`（含 `favorite`、`overview`、技术元数据）；目录查询有内存 TTL 与在飞合并；用户 id 可由 `JELLYFIN_USER_ID` 指定，否则取第一个管理员。
- **音频代理**：`/api/jellyfin/stream/:id` 同源代理。浏览器直接支持的编码（flac/mp3/aac/pcm/vorbis/opus）带 Range 透传；ALAC/APE/DSD 等先让 Jellyfin 转 FLAC 落到 `data/web/jellyfin-cache/<id>.flac` 再发送。API key 只在服务端使用。
- **播放列表**：`jellyfinPlaylists()` 查询 Jellyfin `Playlist` 类型，`jellyfinPlaylist(id)` 通过 `/Playlists/{id}/Items` 取曲目并保留列表顺序；`jellyfinCreatePlaylist(name, trackIds)` 调 `POST /Playlists`，`jellyfinAddToPlaylist(id, trackIds)` 调 `POST /Playlists/{id}/Items`，成功后清掉播放列表相关缓存；前端提供播放列表 Tab、新建播放列表、卡片、详情页（播放全部 / 随机播放 / 收藏）、单曲 / 整张专辑「加入播放列表」弹窗（选择已有列表或直接新建并加入）。
- **收藏**：`POST /api/jellyfin/favorite` 调 Jellyfin 的 FavoriteItems 接口，并更新内存缓存中的 `favorite`；列表页支持 `favorite=1` 过滤，界面有独立收藏 Tab（歌曲 / 专辑 / 播放列表）。
- **前端**：`Jellyfin.tsx` 承载首页英雄卡、专辑/艺人/歌曲/播放列表/收藏 Tab、随机未播放优先、详情页、收藏同步、播放全部 / 随机播放全部、同艺人更多专辑；详情页使用紧凑返回栏而不是重复首页头图；不支持的页面/曲目在加载失败时有回退占位与空状态。
- **测试**：`web/test/jellyfin.test.mjs` 在无真实 Jellyfin 时 stub 上游响应；真实连接由环境变量控制，不影响 CI。

### 5.4 歌词与商店偏好

- **统一歌词解析**：`web/src/lyrics.ts` 的 `resolveLyricsWithProviders()` 同时服务 Jellyfin 与音乐库曲目。自动模式按「逐字 → Jellyfin / 本地歌词 → 其它逐行 → 纯文本」排序；显式选择来源时只取该来源，未命中返回空结果让界面提示换源。来源包括 Jellyfin 原生、音乐库本地歌词、Apple Music TTML、网易云音乐 YRC/LRC、LRCLIB 与自定义 HTTP 源；候选匹配会校验标题、艺人与时长，艺人完全不匹配的同名歌曲直接拒绝。
- **音乐库本地歌词**：`locallyrics.ts` 先读取与音频同名的 `.lrc` / `.ttml` 侧车文件，再用 `ffprobe -show_entries format_tags:stream_tags` 读取内嵌 `lyrics` 标签（只读标签，不解码）；路径必须先通过 `store.allTracks()` 校验。接口为 `GET /api/library/lyrics?path=`，自动模式回退到第三方来源，播放器来源选择器显示「本地歌词」。
- **自定义歌词源**：配置保存在 `DATA_DIR/lyric-sources.json`；支持开关内置来源、最多 12 个自定义 HTTP 源（URL 占位符 `{title}` `{artist}` `{album}` `{duration}` `{id}`，响应支持 LRC / TTML / 纯文本 / JSON）。保存后清空歌词缓存并立即生效；`LYRICS_THIRD_PARTY=false` 时仅保留 Jellyfin / 本地歌词。
- **逐字同步**：播放器在播放期间用 `requestAnimationFrame` 读取 `audio.currentTime`，直接更新当前行的 `.np-syl` 进度与已唱/演唱中 class，不依赖约 4Hz 的 `timeupdate` 状态；暂停、seek 与点击歌词时通过 `seeked` / `getTime()` 立即同步。
- **商店选择记忆**：发现页切换地区写入浏览器 cookie `amdl_region`（一年有效）。服务端解析顺序为显式 `?region=` → cookie → `config.yaml` 的 `storefront`；`bootDiscover`、`/item` 与 `/search` 重定向共用这一规则。选择「默认」清除 cookie；在配置页保存新的默认 `storefront` 时服务端同时清除 cookie，避免旧覆盖压过新默认。

## 6. 构建、发布与部署

- 构建上下文由根目录 `Dockerfile.web` 组成：Go 镜像编译引擎（glibc，不选 alpine），Node 构建服务端与 SPA，slim 运行时带 Go CA 与静态 ffmpeg 9.1。
- 构建期自检：引擎 `ldd` 无缺失、可启动、无 CA/panic 错误。
- `Dockerfile.amdl`：vendor cJSON / Dobby，经 `-DFETCHCONTENT_SOURCE_DIR_*` 注入；`BUILD_JOBS` 限并发。
- `scripts/fetch-upstream.sh` 统一解析 wrapper / engine / Dobby 的 commit 并写入 `deps.lock`，镜像 label 记录上游版本；脚本在解包后会把仓库根的 `Dockerfile.amdl` 复制进 `wrapper-lite/`。
- `wrapper-entrypoint.sh` 修复上游 entrypoint 的账号库路径判断（真实库为 `rootfs/data/mpl_db/kvs.sqlitedb`），避免每次重建触发登录/2FA；同时把容器 DNS 写入 Android rootfs。`docker-compose.yml` 挂载此文件（本地构建与 GHCR 共用）。
- `docker-compose.ghcr.yml` 只覆盖镜像与 pull_policy，不复制整份 compose；GHCR 镜像由 tag / 每周 / 手动 `publish.yml` 发布。
- **wrapper 镜像更新判定**：`publish.yml` 每次 tag / 每周 / 手动发布都会同时重建 `amdl-web-wrapper-lite`。即使上游 `lite` 分支没有新提交，镜像 digest 也会因 OCI `org.opencontainers.image.revision` label 变化而更新；判断 wrapper 代码是否变化应看 `io.amdl.upstream.wrapper.sha`（与上游 commit 对比），而不是只看 digest 或“容器已更新”。
- CI：`ci.yml` 在 Node 22 上安装 web 与 web/app 依赖、安装 ffmpeg，运行服务端 typecheck + 13 组测试、SPA typecheck + Vite build；普通 push 不发布镜像。

## 7. 数据与状态

| 路径（DATA_DIR 下） | 内容 |
|---|---|
| `amdl-web.json` | 用户（scrypt hash）、任务、结果、设置状态；原子写 |
| `session.secret` | 会话签名密钥 |
| `jobcfg/<id>/config.yaml` | 每个任务的私有引擎配置 |
| `direct/<id>/` | 仅下载到本机临时文件（TTL 2 小时） |
| `playcache/` | 音乐库播放 FLAC 缓存（LRU） |
| `jellyfin-cache/` | Jellyfin 音频转 FLAC 缓存 |
| `format-cache.json` | 音质规格缓存（6h / 500 条） |
| `ttl-cache.json` | 榜单/推荐 TTL 快照 |
| `listening.json` | 播放历史（最多 400 条） |
| `lyric-sources.json` | 内置歌词来源开关与自定义歌词源 |
| `config.yaml.bak` | 配置写回前备份 |
| `wrapper-data`（`data/wrapper`） | Apple 会话、token cache、`2fa.txt` |

## 8. 前端设计系统

- **主题**：暖黑 + 香槟金与浅色纸质双主题，支持在侧栏底部、登录页与账户菜单切换；页面背景为带纤维与颗粒肌理的纸面，卡片为无球形光晕的纸面 / 玻璃材质；侧栏为悬浮玻璃面板，主按钮为香槟金实心胶囊。
- **组件**：`web/app/src/components/liquid-glass/` 是 Liquid Glass 组件包副本；使用 GlassButton、GlassActionButton、GlassInput、GlassSelect、GlassDialog、GlassPopover、GlassDropdownMenu、GlassSearch、GlassSwitch、GlassSlider、GlassTabs/ButtonGroup 等。WebGL2 不可用时回退 CSS 毛玻璃。
- **页面层**：悬浮侧栏 + 主内容最大宽 1560px；发现、本地音乐、音乐库、配置、任务、专辑页使用暖黑玻璃页头/英雄卡；空状态与错误状态统一为玻璃卡片。
- **交互**：`Ctrl/Cmd+K` 命令中心（快速前往 + GlassSearch 分层搜索）；共享封面 View Transition；移动端底部详情抽屉；滚动条自动显隐；`prefers-reduced-motion` 关闭动画。
- **字体层级**：中文 `Noto Sans SC Variable`、拉丁 `Inter Variable`、等宽用于代码/时间；字重收敛为 400/500/600/700。页面与英雄标题 700，分区/卡片标题与按钮 600，侧栏导航、选择器与输入 500，正文 400。Liquid Glass 按钮固定 `sm 12px / md 13px / lg 14px / xl 15px`，输入框桌面 `12/13/14px`（移动端保持 16px 防 iOS 缩放），菜单/选择器/弹层正文 13px，弹窗标题 17px，对话主标题 25px；可读微标签下限 10px（仅图标徽章 9.5px）。
- **截图**：README 的 `docs/screenshots/discover.webp` 与 `docs/screenshots/player.webp` 为当前界面（暖黑主题）的 1600×1000 截图；界面改版后请同步更新。
- **状态与无障碍**：保留 `aria-*` / 键盘焦点环；主要图标按钮有 `aria-label`；Toast 用 Toaster；不依赖外部字体网络（Inter Variable + Noto Sans SC Variable 自托管，中文不再回退到 Windows 微软雅黑）。
- **Tailwind v4 层顺序**：基础 reset（`button/input/select { font: inherit }`、`a { ... }`）必须放进 `@layer base`；无层 CSS 会压过 `@layer utilities`，曾导致所有 GlassButton 的 `text-*`/`font-*` 失效并回落成 16px/400。

## 9. 运行期坑与约定

| 现象 | 原因 | 处理 |
|---|---|---|
| 重启 wrapper 后仍要 2FA | 上游 entrypoint 检查错误账号库路径（`data/data/.../kvs.sqlitedb`） | `wrapper-entrypoint.sh` 先查 `rootfs/data/mpl_db/kvs.sqlitedb`，旧路径兜底；compose 挂载 |
| 网页提交 2FA 写不进 `data/wrapper/` | 上游 entrypoint 会 `chown -R root:root` 目录 | 预置 `2fa.txt` 并 `chmod 666`（chown 不改模式位） |
| 改了挂载的 `config.yaml` 容器里没变 | `sed -i` / rename 换 inode，单文件 bind mount 锁定启动 inode | 原地 `writeFileSync`；网页写回走这条路 |
| 网页写配置 `.bak` EACCES | `/engine` 属于 root，只挂了单文件 | 备份写 `DATA_DIR/config.yaml.bak`（默认宿主 `./data/web/config.yaml.bak`） |
| 浏览器放不了 `.m4a` 库文件 | 引擎落盘是 ALAC，Chrome/Firefox 不支持 | `/api/play` 首次转 FLAC 缓存，Range 播放 |
| Jellyfin 播 ALAC/APE 卡住或不能拖动 | 浏览器不支持，Jellyfin 直通无法 Range | `/api/jellyfin/stream` 对不支持编码转 FLAC 缓存后再发 |
| 封面缩略图/转码失败 | ffmpeg 版本或参数问题 | 构建使用静态 ffmpeg；失败时回退原图，不破坏页面 |
| 无头浏览器点击没播 | `element.click()` 不算用户手势，被自动播放策略拒绝 | 自动化中用 CDP 真实 mousePressed/mouseReleased |
| 电台整首取不到 | `/v1/me/stations/next-tracks/<id>` 必须 POST 且需要 media-user-token | 见 `/api/station/next/:id` |
| rootless wrapper 起不来 | 需要在容器内挂 procfs，部分内核不允许（`cap_add: SYS_ADMIN` 也无效） | 默认 `privileged: true`；或改用 `wrapper-lite-qemu` |
| `git clone` 失败但 `curl` 正常 | 受限网络重置 git TLS | 用 `scripts/fetch-upstream.sh` 的 tarball 路径 |
