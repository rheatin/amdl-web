# 依赖与升级

查表用的清单：每个外部依赖固定在哪里、当前版本、如何检查更新、升级要注意什么。

数据更新于 2026-12-30，取自仓库内 `web/package.json`、`web/app/package.json`、`Dockerfile.*` 与 lockfile。第 3、4 节命令可随时重跑得到当天事实。

## 1. 清单

| 依赖 | 固定位置 | 当前 | 升级方式 |
|---|---|---|---|
| wrapper-lite（上游 `lite` 分支） | `scripts/fetch-upstream.sh` 拉取到 `wrapper-lite/`（不入库） | 每次构建解析 ref 为 commit，写入 `deps.lock` 并打镜像 label | 重新运行脚本 / 发新 tag / 手动 dispatch 指定 `wrapper_ref` |
| apple-music-dl（ripper 引擎） | 同上，脚本拉取到 `engine/` | 同上；脚本记录 `engine/VERSION` | 同上，或指定 `engine_ref` |
| cJSON | `scripts/fetch-upstream.sh` 的 `CJSON_TAG` | `v1.7.19` | 改默认 tag 后重跑脚本并重建 wrapper |
| Dobby | `scripts/fetch-upstream.sh` 的 `DOBBY_REF` | `master` 解析为 commit 写入 `deps.lock` | 同上；建议固定为已知可用的 commit/tag |
| Express | `web/package.json` | 5.3.0 | `cd web && npm install express@latest` |
| EJS | `web/package.json` | 7.0.2 | 大版本升级前跑 `npm test`（现在只用于 `next.ejs` 外壳） |
| yazl | `web/package.json` | 3.3.1 | `cd web && npm install yazl@latest` |
| TypeScript（服务端） | `web/package.json` | 7.0.2 | `cd web && npm run typecheck && npm test` |
| `@types/node` / `@types/express` / `@types/yazl` | `web/package.json` | 24.19.4 / 5.0.6 / 3.3.1 | 跟随主版本升级 |
| React / React DOM | `web/app/package.json` | 19.3.1 | `cd web/app && npm install react@latest react-dom@latest`，跑 typecheck + build |
| Vite / `@vitejs/plugin-react` | `web/app/package.json` | 7.3.8 / 5.2.0 | 同上 |
| Tailwind CSS / `@tailwindcss/vite` | `web/app/package.json` | 4.3.5 | 同上 |
| `@ui-sdk/react` / `@ui-sdk/core`（Liquid Glass 组件） | `web/app/package.json` | `0.1.0-beta.13` | 固定精确版本；升级后检查构建与交互 |
| `@fontsource-variable/inter` | `web/app/package.json` | 5.3.0 | 同上 |
| `@fontsource-variable/noto-sans-sc` | `web/app/package.json` | 6.0.0 | 同上；中文字体自托管，不依赖系统微软雅黑 |
| TypeScript（SPA） | `web/app/package.json` | 5.9.3 | `cd web/app && npm run typecheck && npm run build` |
| Go 工具链 | `Dockerfile.web` 的 `ARG GOVERSION` | 1.27.4 | 改 ARG 后重建；必须保持 glibc bookworm 基础镜像 |
| Node 运行时 | `Dockerfile.web` | `node:24-bookworm` / `node:24-bookworm-slim` | 跟随 24.x；升主版本需复核 CA、X/Node API 与构建 |
| CI Node | `.github/workflows/ci.yml` | 22 | 与本地/运行时保持大版本兼容 |
| Debian 构建/运行镜像 | `Dockerfile.amdl` | `13.2` | 改版本会触发 NDK 全量下载与编译，需评估；Dependabot 已忽略该目录 |
| ffmpeg / ffprobe | `Dockerfile.web` | `mwader/static-ffmpeg:9.1` | 升级后验证转码与 `/api/cover?w=` 缩略图 |
| Android NDK | `Dockerfile.amdl` 的 `NDK_VERSION` | 23 | 不建议单独改；属于 wrapper 上游构建前提 |

> 上游 wrapper / engine / Dobby 不在仓库里，没有固定版本号在代码中；**构建时解析的 commit 会写入 `deps.lock` 和镜像 label**，可在发布 summary 或 `docker image inspect` 中查看。
>
> 当前上游 `wrapper@lite` 最新提交为 `c2d7f4eb7d`（2026-12-05，`fix(lite): skip HLS assets when collecting sinf2`）；此前同日提交包括 `/m3u8` 返回 per-asset `sinf2`、`/key` 返回 KD 转换后的短 `contentKey` 与 `device_id`、token 获取失败重试/日志、以及 TLS 1.3 与 2FA 文件等待 10 分钟等修正。
>
> **注意**：`publish.yml` 每次 tag / 每周 / 手动发布都会重建两个镜像；即使上游 wrapper 没有新提交，wrapper 镜像 digest 也会因 OCI revision label 改变而变化。确认是否真有代码变化请看镜像 label `io.amdl.upstream.wrapper.sha`。

## 2. 自动更新机制

- **Dependabot（每周一）**：`/web` 与 `/web/app` 的 npm 依赖、Docker 基础镜像、GitHub Actions；`ejs` / `typescript` / `@types/node` 的大版本以及 `debian` 目录被忽略，需人工评估。
- **`publish.yml`（tag / 每周一 04:00 UTC / 手动 dispatch）**：
  1. 运行 `scripts/fetch-upstream.sh`，解析 wrapper / engine / Dobby ref 为 commit，生成 `deps.lock`；
  2. 构建并推送 `ghcr.io/rheatin/amdl-web` 与 `ghcr.io/rheatin/amdl-web-wrapper-lite`，标签包含 `latest`、版本 tag、`sha-*`、`date-*`；
  3. 手动 dispatch 可填 `wrapper_ref` / `engine_ref`（分支、tag、commit）用于回滚或指定版本。
- **CI（push / PR 到 main）**：只跑服务端 typecheck + 13 组测试与 SPA typecheck + build，不发布镜像。

> 上游 wrapper / engine 只在发布构建中更新；合并 Dependabot PR 只跑 CI，不会自动替换线上镜像，生产升级请打 tag 或手动 dispatch。

## 3. 升级本地源码 / 重建

上游源码不随仓库分发。使用统一脚本：

```bash
# 默认拉取 wrapper@lite 与 engine@main（以及 Dobby、cJSON）
sh scripts/fetch-upstream.sh

# 指定版本 / 回滚
WRAPPER_REF=<sha|tag|branch> ENGINE_REF=<sha|tag|branch> sh scripts/fetch-upstream.sh

# 本地构建（会读取刚拉取的 wrapper-lite/ 与 engine/）
docker compose build

# 或让 CI 构建 GHCR 镜像
git tag -a vYYYY.MM.DD.N -m "release" && git push origin vYYYY.MM.DD.N
```

脚本会重建 `wrapper-lite/` 与 `engine/`，并在拉取 wrapper 后把仓库根的 `Dockerfile.amdl` 复制进去。不要在含有本地修改的 `wrapper-lite/` 上直接运行；需要保留时先备份。

### wrapper entrypoint 修正

`wrapper-entrypoint.sh` 不随上游 tarball 提供，由项目的 `docker-compose.yml` 挂载到 wrapper 容器（本地构建与 GHCR 共用）：

- 上游检查账号数据库路径 `/app/rootfs/data/data/com.apple.android.music/files/mpl_db/kvs.sqlitedb`；
- 实际数据库位于 `/app/rootfs/data/mpl_db/kvs.sqlitedb`；
- 修正后重启不再重复登录，避免再次触发 Apple 2FA；同时保留旧路径 fallback 与 DNS 复制。

该挂载位于主 compose 文件，因此本地构建与 GHCR 镜像部署都会应用此修正。

## 4. 检查有没有新版

只读命令：

```bash
# 两个 npm 工程分别检查
cd web && npm outdated
cd web/app && npm outdated

# 指定包最新版本
npm view ejs version
npm view @ui-sdk/react version

# 基础镜像 tag
curl -s 'https://hub.docker.com/v2/repositories/library/debian/tags?page_size=20&name=13' \
  | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>console.log(JSON.parse(s).results.map(r=>r.name).join(', ')))"
curl -s 'https://hub.docker.com/v2/repositories/mwader/static-ffmpeg/tags?page_size=10&ordering=last_updated' \
  | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>console.log(JSON.parse(s).results.map(r=>r.name).join(', ')))"

# Go 最新版本
curl -s 'https://go.dev/VERSION?m=text' | head -1

# 引擎 release
curl -sL 'https://api.github.com/repos/zhaarey/apple-music-downloader/releases/latest' \
  | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>console.log(JSON.parse(s).tag_name))"

# 上游 wrapper@lite 最新提交与当前镜像里的 wrapper SHA
gh api repos/WorldObservationLog/wrapper/commits/lite --jq '.sha'
docker image inspect ghcr.io/rheatin/amdl-web-wrapper-lite:latest \
  --format '{{index .Config.Labels "io.amdl.upstream.wrapper.sha"}}'
```

检查 wrapper 上游变化（本地 `wrapper-lite/` 没有 git 元数据）：

```bash
curl -sL https://codeload.github.com/WorldObservationLog/wrapper/tar.gz/refs/heads/lite \
  | tar xz -C /tmp/wrapper-new --strip-components=1
diff -rq /tmp/wrapper-new wrapper-lite --exclude=deps --exclude=Dockerfile.amdl
```

## 5. 大版本升级要先评估

- **EJS / TypeScript（服务端）已升级到 7.x**：每次改动仍应先跑 `cd web && npm run typecheck && npm test`；模板只剩 `views/next.ejs` 外壳，改模板时检查 boot 注入。
- **React / Vite / Tailwind / Liquid Glass**：改 `web/app/package.json` 后必须跑 `cd web/app && npm run typecheck && npm run build`，并在浏览器检查发现页、任务页、配置页、播放器与命令中心；Liquid Glass 依赖 `@ui-sdk/*` 精确 beta 版本，非必要不升级。
- **Go 工具链**：`Dockerfile.web` 使用 `golang:${GOVERSION}-bookworm` 编译并通过 glibc 运行时；不要换成 alpine/musl。升级后让构建期自检通过（引擎 `ldd`、启动、CA）。
- **Node 运行时的 24 大版本**：升 26 需确认 `node:*-slim` CA 拷贝路径与原生模块兼容；CI 使用 Node 22，升级时同步检查 CI。
- **ffmpeg 9.1**：播放转码走 FLAC，封面缩略图走 lanczos + mjpeg；升级后用 `curl -o out.jpg '<host>/api/cover?path=...&w=400'` 验证。
- **NDK r23**：wrapper 上游的构建前提，换版本属于改上游构建；Dependabot 已忽略 Debian 基底，请勿随意跟随机器 PR 修改。
- **Dobby**：默认 `master` 解析为 commit 写入 `deps.lock`；如果上游变动导致 wrapper 编译异常，使用 `WRAPPER_REF` / 对应 commit 回滚。

## 6. 不建议单独动的

- **NDK r23**、`debian:13.2`、`@ui-sdk/*` beta 版本。
- **`wrapper-entrypoint.sh` 挂载**：移除后重启可能重新触发 2FA。
- **Jellyfin 可选边界**：不要把它变成默认依赖或 compose 必选服务；未配置环境变量时必须保持隐藏。
- **上游源码目录 `wrapper-lite/` / `engine/`**：由脚本管理，不要手改后忘记同步 `Dockerfile.amdl` / `wrapper-entrypoint.sh`。
