# 设计说明

本文件记录本项目的关键设计决策与若干「构建能过、运行才炸」的坑，便于后续维护与二次开发。
（不包含任何部署环境的私有信息。）

## 1. 分层与边界

```
浏览器 ── HTTP/SSE ──► amdl-web（Web 前端）
                          │  spawn 子进程
                          ▼
                    apple-music-dl（ripper：目录 / m3u8 / 分片下载 / 调用 Temari 解密）
                          │  HTTP
                          ▼
                    wrapper-lite（解密后端：账号会话 + /m3u8 /key /lyrics /license）
```

- **只起两个服务**：`wrapper-lite` 是唯一的「后端服务」，`amdl-web` 是前端 + ripper。
- **前端不做解密**：只负责账号、链接解析、任务队列、进度与音乐库。
- **ripper 与前端同容器**：因此 **不需要挂载 `docker.sock`**，前端容器也**不需要特权**。

## 1.2 进度从哪来

引擎**没有进度接口**，汇总行（`Completed: 11/12`）只在**全部跑完之后**打印一次。
在那之前界面能显示的只有"进行中"三个字。

所以 `web/src/progress.ts` 从引擎的实时输出里解析进度，识别这几种行
（格式取自真实任务日志，单测的 fixture 就是那些日志）：

```
Track 7 of 12: songs                          ← 第几首 / 共几首
04 晴天                                        ← 曲目标题
24-bit / 96000 Hz                             ← 该曲规格
Decrypting...  62%  (18.2/34 MB, 2.9 MB/s)   ← 曲内进度 + 体积/速度
Decrypting... 100%  (34/34 MB, 2.9 MB/s) [10s]
Decrypted                                      ← 该曲完成
=======  [✔ ] Completed: 12/12 | Warnings: 0 | Errors: 0 =======
```

三个必须记下来的坑：

1. **行里有 `\r`**：引擎用回车原地刷新进度条，一行里串着多次刷新。
   直接去掉 `\r` 会把它们首尾相连，于是第一个匹配胜出、进度永远停在 0%。
   正确做法是按 `\r` 切片**只取最后一段**。
2. **`Decrypted` 不是可靠的完成信号**：实测**成功**的 12 首任务日志里一条都没有
   （引擎只在部分代码路径上打它）。只靠数它，进度条永远停在 91%。
   终点信号必须用收尾汇总行。
3. **失败的任务不该显示满条**：`Errors>0` 时按实际完成数显示，
   否则一个"11/12、1 首失败"的任务会显示满条，用户检查时会发现少了一首 —— 界面在骗人。

进度经 SSE 的 `progress` 事件实时广播（节流：读数变化且间隔 ≥200ms 才发），
前端**只改那一行的宽度与数字，不重新拉列表** —— 重新拉会换掉整块 DOM，
正在 hover 的行会闪、滚动位置会跳、选中高亮会丢。

已结束的任务没有实时事件，所以 `/api/jobs` 用 `job.log` 回填一次
（`progressFromLog`），于是"刚刷新页面进度条就空了"不存在。

## 1.1 前端渲染层（2026-12）

页面不再由 EJS 拼装，而是：

```
GET /… ── Express 计算这一页的数据 ──► next.ejs（只含 <div id=root> + window.__BOOT__）
                                              │
                                              ▼
                                    React SPA（web/app）
                                    ├─ 渲染 boot 数据
                                    ├─ 交互：现有 JSON / SSE / NDJSON 接口
                                    └─ Liquid Glass 组件（WebGL2，失败时 CSS 回退）
```

- **数据仍由服务端给**：boot 只是一个 JSON 快照，避免客户端首屏再发一轮请求；
  任务进度、搜索结果等实时内容仍走 SSE / NDJSON。
- **boot 必须可 JSON 序列化**：不要把 `Job.log` 整份塞进任务列表（体积会随任务数线性膨胀）。
  列表只给 `progress` 与 `tracksCount`，检视器的完整日志由 SSE 的 `hello` 提供。
- **每条页面路由都渲染同一个外壳**：`/`、`/search`、`/jobs`、`/library`、`/settings`、`/item`、
  `/jobs/:id/config`。`/next/*` 是同一套页面的别名，便于灰度对照。
- **`views/` 只剩 `next.ejs`**：旧页面、旧客户端脚本与只服务它们的测试已删除；
  搜索流式接口现在只产出 JSON NDJSON（`/api/search/stream`）。
- **部署参数没有变成网页开关**：端口、路径、并发仍在 `.env`；网页只写 `config.yaml` 白名单字段。

## 2. 关键机制

### 2.1 按任务覆盖引擎配置

引擎用 `os.ReadFile("config.yaml")` 从**进程工作目录**读配置。因此每个任务：

1. 读取基础配置（`config.yaml`，不存在则回落到 `config.example.yaml`）；
2. 按任务选项逐行覆盖若干键（`embed-lrc` / `save-lrc-file` / `lrc-type` / `lrc-extra` / `lrc-format` / `lite-server`）；
3. 写入 `<DATA_DIR>/jobcfg/<jobId>/config.yaml`，**以该目录为 cwd** 启动引擎。

覆盖方式刻意保持朴素（按 `^key:` 替换字符串，不引入 YAML 依赖），保证未知键不丢失。

### 2.2 编码能力来自 Apple，而不是硬编码

`GET /api/codecs?url=` 会解析链接（单曲 / 专辑 / 播放列表），再查 Apple 目录 API 的
`attributes.audioTraits`：

| trait | 界面选项 |
|---|---|
| `lossless` / `hi-res-lossless` | ALAC 无损 |
| `atmos` / `spatial` | Dolby Atmos |
| （始终） | AAC 有损 |

专辑 / 播放列表取**所有曲目 traits 的合集**。目录 API 是分店铺的（`/cn/` 的曲目查 `/us/` 会 404），
因此优先使用链接自带的地区。

### 2.3 开发者 token 的获取与容错

Apple 网页播放器的开发者 token（JWT）内嵌在 `music.apple.com` 的 JS bundle 中。实现细节：

- 请求 `music.apple.com` **必须跟随 302**（Node 的 `fetch` 默认跟随）；
- bundle 里通常有**多个** JWT，且**并非都可用**（实测其中一个返回 401）；
- 因此不信任任何单个候选：把候选列表按「WebPlayKid 优先」排序后**逐个尝试**，
  遇 401/403 自动换下一个，命中后缓存。

### 2.4 下载后统一文件权限

引擎流式写入时用的是 `0600`，媒体服务器（jellyfin / navidrome）常以别的 uid 运行会读不到。
任务成功后按 `FILE_MODE`（默认 `666`）调整音频文件与同目录的封面 / 歌词文件。

### 2.5 SSE 与「状态回填」

任务页用 SSE 推送 `hello` / `log` / `status`。**页面可能在任务运行中渲染，而终态事件在
SSE 连接建立之前就已发出** —— 若 `hello` 只回放日志而不同步状态，徽章会永远停在运行中。
因此 `hello` 必须用其中的任务状态对齐界面（列表徽章同理）。
终态有三个（`done` / `partial` / `failed`）—— 客户端收尾判断必须三个都算，漏掉 `partial`
会导致「部分完成」的任务控制台永不收尾。

### 2.6 任务级「元数据地区」覆盖

**为什么是改 URL 而不是加配置键**：引擎的地区**只从 URL 取**
（`storefront, id := checkUrl(urlRaw, …)`），`config.yaml` 里的 `storefront` 只影响引擎自己的
搜索命令。所以「这一单用日区元数据」只能落成**改写链接的地区段**（`region.ts` + `urlinfo.swapRegion`）。

**探测三态**（沿用 amp-api 的既有约定：404 → `null`，其它异常 → 抛错）：
目标区有 → 用改写后的 URL；404 → 回退到原链接；抛错 → 也回退。第二与第三种**必须分开提示**，
否则一次网络抖动会被说成「日区没上架」——而这会直接改变用户对「要不要换记录」的判断。

**通知提前到决策点**：`GET /api/codecs` 与建任务共用同一个 `resolveRegionPlan()`，
于是「会不会回退」在**点下载之前**就显示出来；建任务后原因随任务一起存下来，任务页与列表可见。

**确定性**：任务记录里存**实际执行**的 URL 与整份地区计划，重试直接克隆、**不再探测** ——
目录会随时间变化，重试不该漂到别的地区或别的记录。

**自动匹配（默认关）**：目标区没有时，先按「艺人 + 完整曲名」搜，搜不到再放宽到「艺人 + 首词」
「仅艺人」（实测完整罗马音标题在日区**零结果**，缩短才能命中），候选**必须**通过
「艺人名一致（去空白、忽略大小写）+ 时长 ±1s」才采用；否则一律回退。
理由是同名不同版本（翻唱/现场/TV size）在搜索结果里就可能混进来 —— 实测撞见过 1 分 01 秒的同名翻唱，
而标题因语言不同不可直接比较，因此宁可回退也不猜。整张专辑/播放列表不做替换（会改变任务规模）。

**已验证的坑**：目录查询的 `language` 会覆盖标题语言（日区 + `l=en-US` → 英文/罗马音标题），
所以「地区对了但标题还是罗马音」时先查 `language`，不要怀疑地区没生效。

### 2.7 音质明细有两条路径

列表页与下载面板对「音质」的需求不一样，混用一条路径会牺牲其中一边。

| 场合 | 数据源 | 代价 | 能说出什么 |
|---|---|---|---|
| 搜索列表（常驻芯片） | 目录自带 `audioTraits` | 零请求 | 有没有无损、Hi-Res、Atmos |
| 下载面板（每个编码的规格） | master playlist | 每首约 1 秒（wrapper），缓存 10 分钟 | 位深、采样率、码率 |

`audioTraits` **没有数字**。早先把它的明细直接渲染成规格，于是三个编码全写「未标注」，
用户无法比较 24-bit/96 kHz 与 16/44.1。反过来，列表逐条去问 master playlist，
实测 26 条要 24 秒，那正是搜索曾经慢到不可用的原因。

所以列表只用 traits，面板展开时才调 `GET /api/format?id=&hls=` 补真实数字。
两个约束必须一起满足：

- **防抖 180ms + 并发上限 2**。鼠标扫过一排卡片会依次进入每一张，
  不加闸门时一次扫视就能占满 wrapper 的并发，把真正的下载任务挤慢。
  实测扫过 6 张卡只发出 1 个请求。
- **短格式**。卡片只有 165 CSS px，`24-bit/44.1 kHz · 2ch` 会被省略成 `24-bit…`，
  等于没给。面板用 `24/44.1k`、`263 kbps`，完整说法放进按钮 `title`。

wrapper 优先，目录 `enhancedHls` 兜底。两者可能是不同的清单文件，实测同一首歌
wrapper 给出 96 kHz / 24-bit，目录只给 48 kHz / 24-bit。兜底只用于 wrapper 不可用时，
数字可能偏低一档。

**wrapper 不保证每首都能给出清单**。实测同一账号下，曲目 `1578238903` 能返回完整规格，
而 `1721450037` 在 `region=cn` 与 `region=jp` 两种搜索下都是空数组（wrapper 的 `/m3u8`
返回 `code 404`，耗时约 0.9 秒）。会话本身绑定在账号店面（`data/wrapper/STOREFRONT_ID`
是 `143465-2,31`，即 CN），但失败并不严格按地区划分，具体原因尚未定位到单一条件。

对界面的影响是：这些曲目每次取规格先付约 1 秒的失败成本，之后用目录清单顶替，
而目录清单可能比实际能下的低一档。

可行的改法有两种。取数前先比较卡片地区与账号店面，跨店时直接走目录清单、不问 wrapper，
代价是接受可能偏低一档的数字。或者把 `.env` 的 `STOREFRONT` 改成与账号一致的 `cn`，
减少跨店取数。两种都需要先弄清失败的判定条件，否则只是把 1 秒换成另一种不确定性。

## 3. 构建期自检（把「运行才暴露」的错误提前）

`Dockerfile.web` 在构建阶段就验证三件事，失败即中断构建：

1. **引擎二进制能否 `execve`**：在 musl 基础镜像（alpine）里编译、却放进 glibc 运行时（Debian）
   会产生带 `PT_INTERP` 的二进制，运行时 `execve` 直接失败，而 Node 的 `spawn` 只报
   `ENOENT` —— 极难从现象看出原因。故编译器统一用 glibc 镜像，并做 `ldd` 检查。
2. **Temari 自带 cdylib 是否可解析**：Temari 的 Go 绑定用 `runtime.Caller(0)` 定位
   `<module>/lib/<platform>/libtemari.so`，而那是**编译期的模块缓存路径**；精简运行时里不存在。
   因此构建时用 `go list -m -f '{{.Dir}}'` 取模块目录，并把 `lib/` 还原到**同一路径**。
3. **系统 CA 证书是否存在**：Go 用系统 CA 库，而 `node:*-slim` 不带 `ca-certificates`；
   Node 自带 CA，所以现象是「前端 fetch 正常、引擎报 `x509: certificate signed by unknown authority`」。

## 4. 环境相关的坑

| 现象 | 原因 | 处理 |
|---|---|---|
| `git clone` 失败但 `curl` 正常 | 部分网络环境下 git 的 TLS 被重置 | 用 `codeload` 拉 tarball（见 README） |
| CMake `FetchContent` 拉不到依赖 | 其内部走 `git clone` | 依赖 vendor 到 `deps/` + `-DFETCHCONTENT_SOURCE_DIR_*` |
| 改了挂载的 `config.yaml` 但容器里没变 | ① `sed -i` / `rename` 会换 inode，而 bind mount 锁定启动时的 inode；② 单文件 bind mount 不跟随路径替换 | 原地覆盖（`fs.writeFileSync` 同一路径），**不要** `sed -i`。网页写回走的就是这条路，因此无需重启 |
| 网页写配置报 `EROFS` / `EACCES` | compose 里该文件挂载带 `:ro` | 去掉 `:ro`；容器用户（`user:`）需对该文件有写权限 |
| 备份文件建不出来（`.bak` 报 `EACCES`） | `/engine` 目录属于 root，只把单文件挂了进去 | 备份写到 `/data`（可写卷），见 `writeEngineConfigTo` |
| 浏览器放不了库里的 `.m4a` | 引擎落盘的是 **ALAC**；实测 Chrome `MSE audio/mp4; codecs="alac"` → false（Firefox 同样不支持，只有 Safari 系可以） | 播放时转成 **FLAC**（同为无损，仅换熵编码，实测 5 分钟曲目 1.1 秒），缓存到 `data/web/playcache/`。见 `src/playcache.ts` |
| 播放条把进度条挤成一条线 | 全局有 `input:not([type="radio"]) { width: 100% }`（权重 0,1,1），单个类名（0,1,0）压不住 | 音量条写成 `.player .player-volume`（0,2,0），进度条显式 `width: auto` |
| `<details>` 里的表单不跟着涨宽 | Chrome 134+ 把 `<details>` 中除 `<summary>` 外的内容包进 `::details-content`，写在子元素上的 `flex:1` 落在包装层**内部**，对包装层自己的宽度毫无作用 | 给 `.xxx[open]::details-content` 也写 `display:flex; flex:1; min-width:0`；不支持该伪元素的内核整条忽略，那边子元素的 flex:1 本来就生效 |
| 无头浏览器里"点了没播" | `element.click()` **不算用户手势**，被自动播放策略拦下（NotAllowedError） | 用 CDP `Input.dispatchMouseEvent` 派发真实 mousePressed/mouseReleased 才算数 |
| 电台取不到曲目 | `/v1/me/stations/next-tracks/<id>` 必须 **POST**（GET 返回 405），且要 media-user-token | 见 README「电台不是直播流」 |
| 网页提交 2FA 写不进 `data/wrapper/` | 上游 entrypoint 会 `chown -R root:root` 该目录 | 预置 `2fa.txt` 并 `chmod 666`（`chown` 不改模式位） |
| rootless 启动器起不来 | 它需要在容器内挂载 procfs，部分内核不允许（`cap_add: SYS_ADMIN` 亦无效） | 使用 `privileged: true`（与上游 README 一致），或改用上游的 `wrapper-lite-qemu` |

## 5. 前端设计系统

页面是 React 19 + Vite + Tailwind v4；Express 只渲染 `views/next.ejs` 并注入 boot 数据。

- **组件**：`web/app/src/components/liquid-glass/` 是官方 Liquid Glass 组件的原样副本，
  由 WebGL2 绘制；浏览器不支持 WebGL2 时组件自带 CSS 毛玻璃回退。
- **当前使用**：GlassButton、GlassActionButton、GlassCard、GlassTabs、GlassSelect、
  GlassInput、Checkbox、Switch、RangeSlider、GlassButtonGroup、GlassAccordion、GlassDialog、
  GlassSlideToConfirm、GlassPopover、GlassDropdownMenu、GlassMenu、GlassSearch、GlassBadge、GlassToaster。
- **导航 tab**：GlassButtonGroup + `GlassButtonGroupItem asChild` 包 `<a>`；当前页有青色底与下划线。
- **列表与进度**：组件包没有 List / Progress 组件。任务队列、搜索结果墙、音乐库专辑网格、
  发现货架各用**一块** GlassCard 包住；行与封面卡本身保持普通元素，不逐行叠玻璃
  （一页少量玻璃，避免几十个 canvas）。进度条用 `GlassLayer` 画玻璃轨道 + 彩色填充。
  官方 layout 建议面板用普通元素，这里为统一视觉做了折中。
- **导航命令面板**：`Ctrl/Cmd+K` 打开 GlassDialog + GlassSearch，按页面/账号分两层；
  用户菜单用 GlassDropdownMenu；队列计数用 GlassBadge。
- **GlassActionButton**：用在详情页「下载」与设置页「保存」。此前中文标签被裁成首字，
  根因不是组件度量，而是 `index.css` 里未分层的 `* { box-sizing: border-box }` 覆盖了
  Tailwind utilities 层的 `.box-content`，标签盒把 16px 内边距算进文字宽度。删掉那条全局规则后
  组件原样工作（组件包源码未改）。
- **仍未使用 GlassSweep**：它需要同文档的 view transition，而本站导航是整页加载，
  硬接会在扫过中途丢页。内容卡片统一 GlassCard，列表行与封面卡片不套第二层玻璃。
- **字体**：Inter Variable 由 `@fontsource-variable/inter` 自托管，不发外部请求；
  等宽走系统 `ui-monospace`。整站固定 `class="dark"`，让组件包的 `dark:` 变体走 class
  而不是系统偏好。
- **动效**：按压、悬停、焦点环、弹出与手风琴的时序都在组件包里；减少动效由组件的
  `motion-reduce` 处理。页面自身只保留列表/面板的轻量过渡。
- **尺寸**：内容最大宽 1560px；封面网格按可用宽度自适应；移动端导航只留图标，
  专辑卡点击展开曲目，曲目行在窄屏改成两段式。

## 6. 数据与状态## 6. 数据与状态

- 前端状态：`data/web/amdl-web.json`（账号、任务、结果）+ `session.secret`（会话签名密钥），均为原子写。
- 每个任务的引擎配置：`data/web/jobcfg/<id>/config.yaml`。
- wrapper 的账号会话与 token 缓存：`data/wrapper/`（**含解密所需凭据，注意保护**）。
- 下载落盘：由 `.env` 的 `MUSIC_DIR` 决定，容器内固定为 `/downloads`。
