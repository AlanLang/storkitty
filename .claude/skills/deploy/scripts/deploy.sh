#!/usr/bin/env bash
# 在本机交叉编译 storkitty，并部署到 SSH 主机 docker 上的 systemd 服务。
#
# 用法: deploy.sh [--build-only]
#   --build-only  只构建前端和 x86_64 Linux 二进制，不上传、不重启
#
# 环境变量:
#   DEPLOY_HOST  SSH 主机名（默认 docker）
#   DEPLOY_DIR   服务目录（默认 /opt/storkitty）
#   SERVICE      systemd 服务名（默认 storkitty）
set -euo pipefail

HOST="${DEPLOY_HOST:-docker}"
REMOTE_DIR="${DEPLOY_DIR:-/opt/storkitty}"
SERVICE="${SERVICE:-storkitty}"
TARGET="x86_64-unknown-linux-gnu"
GLIBC="2.36" # Debian bookworm；服务器是 trixie（2.41），向后兼容
SSL_ROOT="${HOME}/.cache/storkitty-deploy/openssl-amd64"
BUILD_ONLY=0
[[ "${1:-}" == "--build-only" ]] && BUILD_ONLY=1

REPO="$(git -C "$(dirname "$0")" rev-parse --show-toplevel)"
cd "$REPO"
export PATH="/opt/homebrew/opt/rustup/bin:${HOME}/.cargo/bin:${PATH}"

log() { printf '\n\033[1;34m==> %s\033[0m\n' "$*"; }
die() { printf '\033[1;31m错误: %s\033[0m\n' "$*" >&2; exit 1; }

# ---------- 1. 检查工具 ----------
log "检查本机工具"
command -v bun >/dev/null || die "缺少 bun"
command -v cargo >/dev/null || die "缺少 cargo，执行: brew install rustup && rustup default stable"
command -v zig >/dev/null || die "缺少 zig，执行: brew install zig"
cargo zigbuild --help >/dev/null 2>&1 || die "缺少 cargo-zigbuild，执行: cargo install --locked cargo-zigbuild"
[[ "$(rustup target list --installed)" == *"$TARGET"* ]] || rustup target add "$TARGET"

if [[ -n "$(git status --porcelain)" ]]; then
  echo "提示：工作区有未提交的改动，会一起部署："
  git status --short
fi
echo "版本: $(git rev-parse --short HEAD)"

# ---------- 2. 准备 x86_64 Linux 的 OpenSSL（webauthn-rs 依赖） ----------
if [[ ! -f "$SSL_ROOT/usr/lib/x86_64-linux-gnu/libssl.so" ]]; then
  log "下载 Debian bookworm amd64 OpenSSL 到 $SSL_ROOT"
  pool="https://deb.debian.org/debian/pool/main/o/openssl/"
  ver="$(curl -fsSL "$pool" | grep -oE 'libssl-dev_3\.0\.[0-9a-z.~-]+deb12u[0-9]+_amd64\.deb' |
    sed -E 's/^libssl-dev_(.*)_amd64\.deb$/\1/' | sort -uV | tail -1)"
  [[ -n "$ver" ]] || die "找不到 bookworm 的 libssl-dev 包"
  tmp="$(mktemp -d)"
  rm -rf "$SSL_ROOT" && mkdir -p "$SSL_ROOT"
  for p in libssl3 libssl-dev; do
    curl -fsSL -o "$tmp/$p.deb" "${pool}${p}_${ver}_amd64.deb"
    (cd "$tmp" && rm -f data.tar.* && ar x "$p.deb" && tar -xf data.tar.* -C "$SSL_ROOT")
  done
  cp "$SSL_ROOT"/usr/include/x86_64-linux-gnu/openssl/* "$SSL_ROOT/usr/include/openssl/"
  rm -rf "$tmp"
  echo "OpenSSL $ver"
fi
export X86_64_UNKNOWN_LINUX_GNU_OPENSSL_LIB_DIR="$SSL_ROOT/usr/lib/x86_64-linux-gnu"
export X86_64_UNKNOWN_LINUX_GNU_OPENSSL_INCLUDE_DIR="$SSL_ROOT/usr/include"

# ---------- 3. 构建 ----------
log "构建前端"
bun install --frozen-lockfile
bun run build

log "交叉编译后端 ($TARGET.$GLIBC)"
cargo zigbuild --release --target "$TARGET.$GLIBC"
BIN="target/$TARGET/release/storkitty"
[[ "$(file "$BIN")" == *"x86-64"* ]] || die "$BIN 不是 x86-64 可执行文件"
ls -lh "$BIN"

if [[ $BUILD_ONLY == 1 ]]; then
  log "只构建模式，已结束（$BIN, web/）"
  exit 0
fi

# ---------- 4. 上传（服务器没有 rsync，用 tar 走 ssh） ----------
TS="$(date +%Y%m%d-%H%M%S)"
STAGE="/tmp/storkitty-release-$TS"
log "上传到 $HOST:$STAGE"
COPYFILE_DISABLE=1 tar -czf - -C "target/$TARGET/release" storkitty -C "$REPO" web |
  ssh -o BatchMode=yes "$HOST" "mkdir -p '$STAGE' && tar -xzf - -C '$STAGE' 2>/dev/null"

# ---------- 5. 远端：检查依赖、备份、替换、重启、健康检查，失败自动回滚 ----------
log "在 $HOST 上部署"
ssh -o BatchMode=yes "$HOST" bash -s -- "$STAGE" "$REMOTE_DIR" "$SERVICE" "$TS" <<'REMOTE'
set -euo pipefail
STAGE="$1"; DIR="$2"; SERVICE="$3"; TS="$4"
trap 'rm -rf "$STAGE"' EXIT

LDD="$(ldd "$STAGE/storkitty" 2>&1)" || { echo "$LDD"; echo "ldd 失败，取消部署（服务没有动过）"; exit 1; }
if [[ "$LDD" == *"not found"* ]]; then
  echo "$LDD"; echo "动态库缺失，取消部署（服务没有动过）"; exit 1
fi

cd "$DIR"
BACKUP="$DIR/backup-$TS"
mkdir "$BACKUP" && cp -a storkitty web "$BACKUP/"
echo "已备份到 $BACKUP"

PORT="$(grep -E '^PORT=' .env | cut -d= -f2 || true)"; PORT="${PORT:-3330}"

swap_in() { # $1 = 来源目录
  sudo systemctl stop "$SERVICE"
  rm -rf web && cp -a "$1/web" ./web
  install -m 775 "$1/storkitty" ./storkitty
  sudo systemctl start "$SERVICE"
}
healthy() {
  for _ in $(seq 1 15); do
    [[ "$(curl -s -m 2 "http://127.0.0.1:$PORT/api/test" || true)" == "Hello, World!" ]] && return 0
    sleep 1
  done
  return 1
}

swap_in "$STAGE"
if healthy; then
  systemctl status "$SERVICE" --no-pager | head -5
  echo "部署成功：http://127.0.0.1:$PORT/api/test 正常"
else
  echo "健康检查失败，回滚到 $BACKUP"
  sudo journalctl -u "$SERVICE" -n 30 --no-pager || true
  swap_in "$BACKUP"
  healthy && echo "已回滚，旧版本运行正常" || echo "回滚后仍不健康，请手动检查！"
  exit 1
fi

echo "现有备份："; ls -d "$DIR"/backup-* 2>/dev/null
REMOTE
