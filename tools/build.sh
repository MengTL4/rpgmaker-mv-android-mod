#!/bin/bash
# 快速重建入口：等价于 bash <游戏目录>/build.sh --fast [其余参数]
# 用法: bash tools/build.sh <游戏目录> [设备序列号]
#   首次运行完整解码并缓存到 <游戏目录>/build/cache-<md5>/，之后跳过 apktool d / 资源解密；
#   补丁覆盖、SDK 剥离、脚本修补、编译、签名每次都完整执行，产物与一键构建一致。
set -e
GAME="${1:-}"
[ -n "$GAME" ] || { echo "用法: bash tools/build.sh <游戏目录> [设备序列号]" >&2; exit 1; }
shift
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
[ -f "$ROOT/$GAME/build.sh" ] || { echo "错误: 找不到 $GAME/build.sh" >&2; exit 1; }
if [ -n "${1:-}" ]; then exec bash "$ROOT/$GAME/build.sh" --fast -s "$1"; fi
exec bash "$ROOT/$GAME/build.sh" --fast
