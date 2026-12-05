# 依赖与升级

本文件是一份**查表用**的清单：每个外部依赖固定在哪、当前是什么版本、怎么检查有没有新版、
升级时要注意什么。

版本数据取自 2026-12-06。第 4 节的命令可以随时重跑，得到当天的事实。

## 1. 清单

| 依赖 | 固定位置 | 当前 | 升级方式 |
|---|---|---|---|
| wrapper-lite（上游 `lite` 分支） | `wrapper-lite/`（不入库，按 README 拉取） | 与上游 HEAD 有 20 个文件不同 | 重新拉 tarball，见第 3 节 |
| apple-music-dl（ripper 引擎） | `engine/`（不入库） | `VERSION` = 0.1.0 | 重新拉 tarball，见第 3 节 |
| Express | `web/package.json` | 5.2.1 | `npm update express` |
| EJS | `web/package.json` | 3.1.10 | 大版本需评估，见第 5 节 |
| TypeScript | `web/package.json` | 5.9.3 | 大版本需评估，见第 5 节 |
| `@types/node` | `web/package.json` | 24.13.4 | 跟随 Node 主版本 |
| `@types/express` | `web/package.json` | 5.0.6 | 跟随 Express 主版本 |
| Go 工具链 | `Dockerfile.web` 的 `ARG GOVERSION` | 1.25.5 | 改 ARG 后重建 |
| Node 运行时 | `Dockerfile.web` | `node:24-bookworm`，当前解析到 24.23.0 | 标签跟随 24.x，无需改 |
| Debian 构建/运行镜像 | `Dockerfile.amdl` | `13.2` | 改成新的点版本后重建 |
| ffmpeg 静态包 | `Dockerfile.web` | `mwader/static-ffmpeg:7.1` | 大版本需评估，见第 5 节 |
| Android NDK | `Dockerfile.amdl` 的 `NDK_VERSION` | 23 | 不建议单独改，见第 6 节 |
| cJSON | `Dockerfile.amdl` 注释 + `wrapper-lite/deps/cjson` | v1.7.19 | 换 tarball 后重建 |
| Dobby | 同上，`deps/dobby` | `master`，未固定提交 | 拉取时固定到某个 commit，见第 6 节 |

## 2. 当前落后情况

### wrapper-lite

上游 `lite` 分支最新提交是 2026-12-05（`c2d7f4eb`，跳过 HLS 资源再收集 sinf2）。
本地副本与上游 HEAD 逐文件比对，20 个文件不同，但有 1 个文件只在本地存在
（`Dockerfile.amdl`，本项目的构建补丁，正常）。

差异较大的几个：

| 文件 | 差异行数 | 内容 |
|---|---|---|
| `lite/playback.cpp` | 348 | 播放链路 |
| `lite/lite_main.cpp` | 128 | 新增 TLS 模式、DNS 服务器、CA 包、设备 ID 覆盖 |
| `lite/tokens.cpp` | 123 | token 读取优先级：文件优先，JSON 缓存只补缺 |
| `lite/bridge.cpp` | 98 | Android 层桥接 |
| `lite/apple_api.cpp` | 63 | API 调用 |
| `wrapper-lite-rootless.c` | 24 | 把宿主 `/etc/resolv.conf` 复制进 rootfs |
| `entrypoint.sh` | 6 | 同上，启动时复制 DNS 配置 |

两条对当前部署可能有直接影响：

1. **DNS 传递**。上游新增了把容器 DNS 复制进 Android 层 rootfs 的逻辑。本地副本没有它，
   Android 层只能靠硬编码的解析器。若遇到间歇性网络失败，这条是首要嫌疑。
2. **token 优先级**。上游改成「文件优先，JSON 缓存只补缺」。本项目的 2FA 流程会写 token 文件，
   旧逻辑下过期缓存可能覆盖手写的 `MUSIC_TOKEN`。

还有一个**整文件缺失**：上游在 `rootfs/system/etc/security/cacert.pem` 放了一份 195KB 的
CA 证书包，本地副本里没有这个文件，连目录都不存在。新的 wrapper 代码通过
`CURLOPT_CAINFO` 指向它来做 TLS 校验，所以只换 `lite/` 源码而不同步 rootfs，
升级后会因为找不到 CA 包而失败。

其余差异是新增能力（`setOptLong`、TLS 1.3 模式、`sinf2` 按资源分组），
属于健壮性改进，不是接口变更。

### apple-music-dl

本地 `engine/VERSION` 是 0.1.0，上游最新 release 是 0.1.4（2026-10-23）。中间版本的改动：

| 版本 | 内容 |
|---|---|
| 0.1.1 | FairPlay 跟随**任意媒体分片**的密钥变更（长曲或轮流换 key 时更稳） |
| 0.1.2 | 临时文件用 0644 而不是 0600；转 mp3 时保留封面与 ID3v2.3 标签 |
| 0.1.3 | 测试相关 |
| 0.1.4 | 支持清晰的音乐视频，重构 MV 下载器 |

### 前端依赖

安装版本与 registry 最新：

| 包 | 已装 | 最新 | 主版本变化 |
|---|---|---|---|
| express | 5.2.1 | 5.3.0 | 否 |
| ejs | 3.1.10 | 7.0.2 | 是 |
| typescript | 5.9.3 | 7.0.2 | 是 |
| @types/node | 24.13.4 | 26.6.11 | 是 |
| @types/express | 5.0.6 | 5.0.6 | 否 |

### 基础镜像

| 镜像 | 固定 | 当前可用 |
|---|---|---|
| `golang` | 1.25.5 | 1.27.4 |
| `node:24-bookworm` | 24.x | 24.23.0 |
| `debian` | 13.2 | 13.8 |
| `mwader/static-ffmpeg` | 7.1 | 9.1 |
| NDK | r23 | r31 |

## 3. 升级上游源码

`wrapper-lite/` 与 `engine/` 不进仓库（见 `.gitignore`）。升级就是重新解包，再重建镜像。

```bash
# 备份当前目录，出问题可回滚
mv wrapper-lite wrapper-lite.old
mv engine engine.old

mkdir -p wrapper-lite/deps/cjson wrapper-lite/deps/dobby
curl -sL https://codeload.github.com/WorldObservationLog/wrapper/tar.gz/refs/heads/lite \
  | tar xz --strip-components=1 -C wrapper-lite
curl -sL https://codeload.github.com/DaveGamble/cJSON/tar.gz/refs/tags/v1.7.19 \
  | tar xz -C wrapper-lite/deps/cjson --strip-components=1
curl -sL https://codeload.github.com/BepInEx/Dobby/tar.gz/refs/heads/master \
  | tar xz -C wrapper-lite/deps/dobby --strip-components=1
curl -sL https://codeload.github.com/zhaarey/apple-music-downloader/tar.gz/refs/heads/main \
  | tar xz --strip-components=1 -C engine

# 把本项目的构建补丁放回去（上游没有这个文件）
cp wrapper-lite.old/Dockerfile.amdl wrapper-lite/Dockerfile.amdl

docker compose build
sh smoke-wrapper.sh
docker compose up -d
```

解包会覆盖 `Dockerfile.amdl`。它是本项目对 wrapper 唯一的自有文件，必须从备份复制回来。

`wrapper` 的 tarball 约 49MB，解包后 116MB 以上。`/tmp` 小的机器要解到大盘。

只想更新 `lite/` 源码、不重下整个 rootfs 时，至少要把 CA 包一起解出来：

```bash
tar xzf wrapper.tar.gz -C wrapper-lite --strip-components=1 \
  '*/lite/*' '*/CMakeLists.txt' \
  '*/rootfs/system/etc/security/cacert.pem' '*/entrypoint.sh' '*/wrapper-lite-rootless.c'
```

漏掉 `cacert.pem` 时，新 wrapper 会在 TLS 校验阶段失败，而日志只报一个连接错误。
漏掉 `entrypoint.sh` 与 `wrapper-lite-rootless.c` 时，容器 DNS 不会被复制进 Android 层。

升级引擎后，MV 能力取决于两边是否配套。`mv-max` 高于 1080p 时需要 wrapper 支持
`POST /license` 的 `drm-type`，引擎也需要会走 PlayReady。只升一边仍然下不动 MV。
详见 README 的「音乐视频（MV）」。

## 4. 检查有没有新版

这些命令只读，不改任何文件。

```bash
# 前端依赖：安装版 vs registry 最新
cd web && npm outdated

# 某个包的最新版本
npm view ejs version

# 基础镜像的可用 tag
curl -s 'https://hub.docker.com/v2/repositories/library/debian/tags?page_size=20&name=13' \
  | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>console.log(JSON.parse(s).results.map(r=>r.name).join(', ')))"
curl -s 'https://hub.docker.com/v2/repositories/mwader/static-ffmpeg/tags?page_size=10&ordering=last_updated' \
  | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>console.log(JSON.parse(s).results.map(r=>r.name).join(', ')))"

# Go 最新版本
curl -s 'https://go.dev/VERSION?m=text' | head -1

# 引擎 release
curl -sL 'https://api.github.com/repos/zhaarey/apple-music-downloader/releases/latest' \
  | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>console.log(JSON.parse(s).tag_name))"
```

`wrapper-lite/` 没有 git 元数据，判断陈旧程度只能逐文件比对：

```bash
curl -sL https://codeload.github.com/WorldObservationLog/wrapper/tar.gz/refs/heads/lite \
  | tar xz -C /tmp/wrapper-new --strip-components=1
diff -rq /tmp/wrapper-new wrapper-lite --exclude=deps --exclude=Dockerfile.amdl
```

## 5. 大版本升级要先评估

这三个不能直接改版本号：

- **EJS 3 → 7**。模板语法可能有破坏性变化。升级前先跑 `npm test`，
  再逐页打开 `/`、`/search`、`/jobs`、`/library`、`/settings`。
  项目用了 `include`、`locals` 注入与字符串输出标签，这三处是重点。
- **TypeScript 5 → 7**。TS 7 是新的原生编译器，`tsc` 的 CLI 与诊断输出可能与 5.x 不同。
  先确认 `npm run build` 与 `npm run typecheck` 都通过。
- **ffmpeg 7.1 → 9.1**。`/api/cover?w=` 依赖 `-vf scale=...:flags=lanczos` 与 mjpeg 编码。
  升级后要验证封面缩略图仍能生成，失败会退回原图而不是破图，所以只看截图未必发现。
  用 `curl -o out.jpg '<host>/api/cover?path=...&w=400'` 检查字节数与图片是否正常。

## 6. 不建议单独动的

- **NDK r23**。这是上游 wrapper 的构建前提。换成 r31 属于改上游构建，失败时要连上游一起排查。
- **Dobby 的 `master`**。现在没有固定提交，同一份 Dockerfile 在不同日子构建可能得到不同代码。
  刷新依赖时把 commit 记下来，或者改成 tag。
- **Node 运行时的 24 大版本**。升 26 需要同时核对 `node:*-slim` 是否带 CA 证书，
  因为 `Dockerfile.web` 依赖从 Go 镜像拷贝 CA 包，换了基础镜像要重新验证。
