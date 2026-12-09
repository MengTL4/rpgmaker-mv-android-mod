#!/bin/bash
# PlayAgain2（再刷一把2 v0.6.3）MOD 直装包一键构建：原版 APK 进 -> build/PlayAgain2-mod.apk 出。
# 用法: bash PlayAgain2/build.sh [--fast] [-s 设备序列号] [原版APK] [设备序列号]   （--help 查看详情）
# 管线在 tools/lib/common.sh（所有游戏共用），本文件只声明本作的基线。
# 依赖: java/javac（JDK 8+）、tools/ 下的 jar 与 android.jar；node 可选（MOD 脚本语法检查）
set -e
CALLER_PWD="$PWD"
cd "$(dirname "$0")/.."
GAME_DIR="$PWD/PlayAgain2"
source tools/lib/common.sh

GAME_ID="PlayAgain2"
GAME_LABEL="再刷一把2 v0.6.3 vc63"
KNOWN_MD5="27f0bcd684b1b286f57e303208514838"
MD5_HINT="补丁按该版本的混淆名制作（ce/u1、MainActivity、I、a2/ll、SystemWebViewClient 等）。"

run_build "$@"
