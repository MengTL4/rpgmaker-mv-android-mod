#!/bin/bash
# PlayAgain（再刷一把 v5.2.5）MOD 直装包一键构建：原版 APK 进 -> build/PlayAgain-mod.apk 出。
# 用法: bash PlayAgain/build.sh [--fast] [-s 设备序列号] [原版APK] [设备序列号]   （--help 查看详情）
# 管线在 tools/lib/common.sh（所有游戏共用），本文件只声明本作的基线与两个专属步骤。
# 依赖: java/javac（JDK 8+）、node（资源解密与配方补丁，只用 Node 标准库）、tools/ 下的 jar 与 android.jar
set -e
CALLER_PWD="$PWD"
cd "$(dirname "$0")/.."
GAME_DIR="$PWD/PlayAgain"
source tools/lib/common.sh

GAME_ID="PlayAgain"
GAME_LABEL="再刷一把 v5.2.5 vc525"
KNOWN_MD5="4563cf23eb1a57af7730b858efc8b612"
MD5_HINT="补丁按该版本制作（入口 MainActivity.createWebsite、hc.js 配方锚点等）。"

require_cmds node

# 原版资源是加密布局（www/jfm_data = JS、www/qingyi = 游戏数据，由壳内 X5WebViewClient 按需解密）。
# 重打包后改走明文 index.html，必须换成明文 js/data，否则游戏脚本全部 404。
# decrypt.js 按 digest→路径清单 resource-map.json 自动解码（清单只含字符串，可入库）；
# 换游戏版本需重跑 tools/decrypt/gen-map.js 重新生成清单。
game_after_decode() {
    local www="$1/assets/www"
    [ -d "$www/jfm_data" ] && [ ! -d "$www/js" ] || return 0
    echo "      检测到加密资源布局（jfm_data/qingyi），自动解密 ..."
    node "$GAME_DIR/tools/decrypt/decrypt.js" "$(w "$www")" "$GAME_DIR/tools/decrypt/resource-map.json" \
        || die "资源自动解密失败（需 node + tools/decrypt/resource-map.json）"
    # _unknown/ 是清单外的残留（原壳的 wasm 解密器与胶水），明文布局下无人引用
    rm -rf "$www/jfm_data" "$www/qingyi" "$www/_unknown"
}

# RecipeCrafting(hc.js) 的配方表改读明文 data/Recipes.txt。原版由壳注入 wasm 胶水（window.decryptGameData）
# 解密 qingyi/<sha256>；明文布局下两者都不存在，且 onload 是 async 函数、失败被静默吞掉
# → $gameRecipes 恒为 null → 玩家点菜单「制作」即崩。补丁脚本内置锚点硬校验，命不中直接失败。
game_patch() {
    local hcjs="$1/assets/www/js/plugins/hc.js"
    [ -f "$hcjs" ] || die "未找到 js/plugins/hc.js（md5 已锁版本，此文件必须存在）"
    node "$GAME_DIR/tools/patch/recipes.js" "$(w "$hcjs")" || die "配方补丁失败"
    node "$GAME_DIR/tools/patch/race525.cjs" "$(w "$1/assets/www/js/plugins/Star_EnemyRace.js")" \
        || die "种族伤害循环补丁失败"
    node "$GAME_DIR/tools/patch/cost525.cjs" "$(w "$1/assets/www/js/plugins/dsPassiveSkill.js")" \
        || die "技能消耗补丁失败"
    node "$GAME_DIR/tools/patch/share525.cjs" "$(w "$1/assets/www/js/plugins/Star_SkilsShare.js")" \
        || die "技能共享补丁失败"
    node "$GAME_DIR/tools/patch/cooldown525.cjs" "$(w "$1/assets/www/js/plugins/YEP_X_SkillCooldowns.js")" \
        || die "冷却修正循环补丁失败"
    node "$GAME_DIR/tools/patch/align525.cjs" "$(w "$1/assets/www/js/rpg_core.js")" \
        || die "文字对齐补丁失败"
}

run_build "$@"
