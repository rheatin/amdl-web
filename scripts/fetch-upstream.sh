#!/bin/sh
#
# 把上游源码拉到仓库根目录：wrapper-lite/ 与 engine/。
# CI 与本地共用同一份实现，避免两处各写一遍解包命令。
#
# 用法：
#   sh scripts/fetch-upstream.sh
#   WRAPPER_REF=<sha|branch|tag> ENGINE_REF=<sha|tag|branch> sh scripts/fetch-upstream.sh
#
# 可选环境变量：
#   ROOT          解包目标目录，默认仓库根
#   WRAPPER_REPO  默认 WorldObservationLog/wrapper
#   WRAPPER_REF   默认 lite
#   ENGINE_REPO   默认 zhaarey/apple-music-downloader
#   ENGINE_REF    默认 main
#   CJSON_TAG     默认 v1.7.19
#   DOBBY_REF     默认 master
#
# 这个脚本**会删除并重建** wrapper-lite/ 与 engine/。它只用于构建环境，
# 不要在含有本地改动的目录上运行。项目对 wrapper 的唯一自有文件是
# Dockerfile.amdl，脚本会自动从仓库根复制回去。

set -eu

HERE=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
ROOT="${ROOT:-$(CDPATH= cd -- "$HERE/.." && pwd)}"

WRAPPER_REPO="${WRAPPER_REPO:-WorldObservationLog/wrapper}"
WRAPPER_REF="${WRAPPER_REF:-lite}"
ENGINE_REPO="${ENGINE_REPO:-zhaarey/apple-music-downloader}"
ENGINE_REF="${ENGINE_REF:-main}"
CJSON_TAG="${CJSON_TAG:-v1.7.19}"
DOBBY_REF="${DOBBY_REF:-master}"

cd "$ROOT"

# 解析成 commit sha，让构建可复现。没有 git 时退回原始 ref。
resolve_ref() {
    repo="$1"
    ref="$2"
    for ns in refs/heads refs/tags; do
        sha=$(git ls-remote "https://github.com/$repo.git" "$ns/$ref" 2>/dev/null | head -n 1 | cut -f1 || true)
        if [ -n "$sha" ]; then
            printf '%s' "$sha"
            return 0
        fi
    done
    printf '%s' "$ref"
}

fetch_tar() {
    repo="$1"
    ref="$2"
    dest="$3"
    mkdir -p "$dest"
    curl -fsSL --retry 3 --max-time 900 \
        "https://codeload.github.com/$repo/tar.gz/$ref" \
        | tar xz -C "$dest" --strip-components=1
}

WRAPPER_SHA=$(resolve_ref "$WRAPPER_REPO" "$WRAPPER_REF")
ENGINE_SHA=$(resolve_ref "$ENGINE_REPO" "$ENGINE_REF")
DOBBY_SHA=$(resolve_ref "BepInEx/Dobby" "$DOBBY_REF")

echo "wrapper $WRAPPER_REPO $WRAPPER_REF -> $WRAPPER_SHA"
echo "engine  $ENGINE_REPO $ENGINE_REF -> $ENGINE_SHA"
echo "dobby   BepInEx/Dobby $DOBBY_REF -> $DOBBY_SHA"

rm -rf wrapper-lite engine
mkdir -p wrapper-lite/deps/cjson wrapper-lite/deps/dobby

fetch_tar "$WRAPPER_REPO" "$WRAPPER_SHA" wrapper-lite
# wrapper 的 CMake 用 FetchContent（内部 git clone）。受限网络下 git 不可用，
# 所以依赖预先解包并通过 -DFETCHCONTENT_SOURCE_DIR_* 注入。
fetch_tar "DaveGamble/cJSON" "$CJSON_TAG" wrapper-lite/deps/cjson
fetch_tar "BepInEx/Dobby" "$DOBBY_SHA" wrapper-lite/deps/dobby

# 上游 tarball 没有本项目的构建补丁，解包后放回去。
if [ -f "$ROOT/Dockerfile.amdl" ]; then
    cp "$ROOT/Dockerfile.amdl" wrapper-lite/Dockerfile.amdl
fi

fetch_tar "$ENGINE_REPO" "$ENGINE_SHA" engine

# 供镜像标签与构建日志用的锁定信息。
cat > deps.lock <<EOF
wrapper_repo=$WRAPPER_REPO
wrapper_ref=$WRAPPER_REF
wrapper_sha=$WRAPPER_SHA
engine_repo=$ENGINE_REPO
engine_ref=$ENGINE_REF
engine_sha=$ENGINE_SHA
engine_version=$(cat engine/VERSION 2>/dev/null || echo unknown)
cjson_tag=$CJSON_TAG
dobby_sha=$DOBBY_SHA
EOF

echo "--- deps.lock ---"
cat deps.lock
