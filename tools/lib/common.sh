# shellcheck shell=bash
# RMToolboxM 构建公共库 —— 被 <游戏目录>/build.sh source，所有游戏共用同一条管线。
#
# 游戏 build.sh 只声明差异：
#   GAME_ID        目录名 / 产物名（PlayAgain → build/PlayAgain-mod.apk）
#   GAME_LABEL     日志里显示的版本描述，如 "再刷一把 v5.2.5 vc525"
#   KNOWN_MD5      原版 game.apk 的 md5（补丁按该版本的混淆名/行位制作）
#   MD5_HINT       md5 不符时额外提示补丁依赖了哪些位置
#   可选钩子函数：
#     game_after_decode <stage>   解码后、缓存前（一代：资源解密成明文布局）
#     game_patch <stage>          补丁覆盖 + SDK 剥离之后（一代：hc.js 配方补丁）
#   然后调用 run_build "$@"。
#
# 约定：调用方先记下 CALLER_PWD=$PWD 再 cd 到仓库根（相对路径参数按调用者目录解析）。
# 每个步骤失败即 die；外部工具输出写日志，成功只显示尾行，失败打印日志尾部再中止
# （旧写法 `cmd | tail -1` 没有 pipefail，会吞掉 apktool/签名的失败）。

set -o pipefail

SDK_JAR="tools/sdk/android-12/android.jar"
SHARED_MOD="shared/mod"
KEYSTORE_DEFAULT="tools/keystore/rmmod-debug.keystore"

die() { echo "错误: $*" >&2; exit 1; }

# Windows 原生工具（java/javac/node/adb）在 MSYS/Git Bash 下需要混合路径 E:/x/y；
# Linux/macOS 没有 cygpath，原样返回。
w() {
    if command -v cygpath >/dev/null 2>&1; then cygpath -m "$1"; else printf '%s\n' "$1"; fi
}

file_md5() {
    if command -v md5sum >/dev/null 2>&1; then md5sum "$1" | cut -d' ' -f1
    elif command -v md5 >/dev/null 2>&1; then md5 -q "$1"
    else die "需要 md5sum 或 md5"
    fi
}

# 相对路径按调用者目录解析（build.sh 会先 cd 到仓库根）
abs_path() {
    case "$1" in
        ""|/*|[A-Za-z]:[\\/]*) printf '%s\n' "$1" ;;
        *) printf '%s\n' "${CALLER_PWD:-$PWD}/$1" ;;
    esac
}

# require_cmds java javac ... —— 一次性报出全部缺失项
require_cmds() {
    local missing=() c
    for c in "$@"; do command -v "$c" >/dev/null 2>&1 || missing+=("$c"); done
    [ ${#missing[@]} -eq 0 ] || die "缺少命令: ${missing[*]}（需在 PATH 中）"
}

# run_logged <日志文件> <成功时显示的尾行数> <命令...>
run_logged() {
    local log="$1" keep="$2"; shift 2
    if ! "$@" >"$log" 2>&1; then
        tail -n 30 "$log" >&2
        die "命令失败: $1 …（完整日志 $log）"
    fi
    if [ "$keep" -gt 0 ]; then tail -n "$keep" "$log"; fi
    return 0
}

check_md5() {
    local apk="$1" got
    got="$(file_md5 "$apk")"
    if [ "$got" != "$KNOWN_MD5" ]; then
        echo "错误: 原版 APK md5=$got，与补丁基线 game.apk（md5=$KNOWN_MD5, $GAME_LABEL）不一致。" >&2
        [ -n "${MD5_HINT:-}" ] && echo "      $MD5_HINT" >&2
        echo "      换版本必须重新 diff 并更新 patches/，见 $GAME_ID/patches/README.md。" >&2
        exit 1
    fi
    echo "      md5 校验通过"
}

# overlay_mod_www <assets/www 目标>：共享网页层在前，游戏独有文件（hook.js / hwgoe-shim.js）覆盖在后
overlay_mod_www() {
    local dest="$1"
    mkdir -p "$dest"
    cp -r "$SHARED_MOD/www/." "$dest/"
    if [ -d "$GAME_DIR/mod/www" ]; then cp -r "$GAME_DIR/mod/www/." "$dest/"; fi
}

# strip_sdk <清单> <解码目录>：按清单逐行 rm -rf（支持 glob）；一项未命中即中止
strip_sdk() {
    local list="$1" stage="$2" n=0 line p
    while IFS= read -r line || [ -n "$line" ]; do
        line="${line%$'\r'}"   # 防 CRLF 签出：行尾 \r 会让路径匹配全部落空
        case "$line" in ''|\#*) continue;; esac
        for p in "$stage"/$line; do
            [ -e "$p" ] || continue
            rm -rf "$p"
            n=$((n+1))
        done
    done < "$list"
    echo "      已删除 $n 项"
    # 一项都没命中 = 清单与产物不匹配（换行/路径/版本漂移），静默跳过会让全套外围 SDK 留在包里
    [ "$n" -gt 0 ] || die "$(basename "$list") 未命中任何路径，外围 SDK 没有剥离"
}

# check_mod_js <www 目录>：MOD 网页层语法检查（有 node 才做）。语法错误在真机上只表现为"球点了没反应"
check_mod_js() {
    command -v node >/dev/null 2>&1 || { echo "      （未安装 node，跳过 MOD 脚本语法检查）"; return 0; }
    local f n=0
    for f in "$1"/mod/*.js; do
        [ -f "$f" ] || continue
        node --check "$(w "$f")" || die "MOD 脚本语法错误: $f"
        n=$((n+1))
    done
    echo "      MOD 脚本语法检查通过（$n 个）"
}

# compile_mod_java <输出目录>：共享 + 游戏独有 Java -> <输出目录>/dex/classes.dex
compile_mod_java() {
    local out="$1" f
    local classes="$out/classes" dex="$out/dex"
    rm -rf "$classes" "$dex"; mkdir -p "$classes" "$dex"
    local sources=() dirs=("$SHARED_MOD/java")
    [ -d "$GAME_DIR/mod/java" ] && dirs+=("$GAME_DIR/mod/java")
    while IFS= read -r -d '' f; do sources+=("$(w "$f")"); done < <(find "${dirs[@]}" -name '*.java' -print0)
    [ ${#sources[@]} -gt 0 ] || die "未找到 Java 源码"
    # 只过滤 javac 告警噪音；编译失败必须中止（成包缺类只会在运行期暴露）
    local log
    if ! log="$(javac -encoding UTF-8 -source 8 -target 8 -bootclasspath "$(w "$SDK_JAR")" \
            -d "$(w "$classes")" "${sources[@]}" 2>&1)"; then
        printf '%s\n' "$log" | grep -vE "警告|warning|已过时|注：|^Note:" >&2 || true
        die "javac 编译失败"
    fi
    printf '%s\n' "$log" | grep -vE "警告|warning|已过时|注：|^Note:" || true
    local classfiles=()
    while IFS= read -r -d '' f; do classfiles+=("$(w "$f")"); done < <(find "$classes" -name '*.class' -print0)
    [ ${#classfiles[@]} -gt 0 ] || die "未编译出 class"
    run_logged "$out/d8.log" 0 java -cp tools/r8.jar com.android.tools.r8.D8 --release \
        --lib "$(w "$SDK_JAR")" --output "$(w "$dex")" "${classfiles[@]}"
    [ -f "$dex/classes.dex" ] || die "dex 生成失败"
}

# place_mod_dex <dex> <解码目录>：把 MOD dex 放进解码目录根，apktool b 会原样带进包
# （ApkBuilder 对根目录 *.dex 走 copySourcesRaw）。取第一个空号：smali→classes.dex，
# smali_classesN→classesN.dex；Android 按 classes.dex、classes2.dex… 连续加载，遇缺号即停，
# 所以前面的号必须连续存在（一代落在 classes3.dex，二代落在 classes5.dex）。
place_mod_dex() {
    local dex="$1" stage="$2" n=1 smali name
    while :; do
        if [ $n -eq 1 ]; then smali="smali"; name="classes.dex"; else smali="smali_classes$n"; name="classes$n.dex"; fi
        [ -d "$stage/$smali" ] || [ -e "$stage/$name" ] || break
        n=$((n+1))
    done
    cp "$dex" "$stage/$name"
    echo "      MOD dex -> $name"
}

# resolve_keystore：固定签名密钥，保证每次构建（换机器、装/卸 Android Studio）都能覆盖安装。
# 顺序：$RMMOD_KEYSTORE → tools/keystore/rmmod-debug.keystore（不入库）；后者不存在时，
# 首次构建从 ~/.android/debug.keystore 复制（与此前的构建同一证书，老安装可直接覆盖），
# 再不行就用 keytool 生成一把新的调试密钥。uber-apk-signer 的 --ksDebug 用标准调试别名/口令。
resolve_keystore() {
    KEYSTORE="${RMMOD_KEYSTORE:-$KEYSTORE_DEFAULT}"
    [ -f "$KEYSTORE" ] && return 0
    [ -n "${RMMOD_KEYSTORE:-}" ] && die "RMMOD_KEYSTORE 指向的密钥不存在: $KEYSTORE"
    mkdir -p "$(dirname "$KEYSTORE")"
    if [ -f "$HOME/.android/debug.keystore" ]; then
        cp "$HOME/.android/debug.keystore" "$KEYSTORE"
        echo "      首次构建：已从 ~/.android/debug.keystore 复制签名密钥到 $KEYSTORE"
    else
        require_cmds keytool
        keytool -genkeypair -keystore "$(w "$KEYSTORE")" -storepass android -keypass android \
            -alias androiddebugkey -keyalg RSA -keysize 2048 -validity 10000 \
            -dname "CN=Android Debug,O=Android,C=US" >/dev/null 2>&1 || die "生成签名密钥失败"
        echo "      首次构建：已生成新的调试签名密钥 $KEYSTORE"
    fi
    echo "      （此文件决定签名证书，换证书后旧安装无法覆盖；请自行备份，勿删）"
}

# sign_apk <apk>：v1/v2/v3 + zipalign，签完校验
sign_apk() {
    local apk="$1" log
    log="$(dirname "$apk")/sign.log"
    resolve_keystore
    run_logged "$log" 0 java -jar tools/uber-apk-signer.jar -a "$(w "$apk")" \
        --ksDebug "$(w "$KEYSTORE")" --allowResign --overwrite
    # uber-apk-signer 校验失败时退出码不一定非 0，再按输出确认
    if ! grep -q "VERIFY" "$log" || grep -qiE "verify.*fail|signature.*not.*verified|\[ERROR\]" "$log"; then
        tail -n 20 "$log" >&2; die "签名校验未通过（完整日志 $log）"
    fi
    grep -m1 -E "SHA256" "$log" | sed 's/^[[:space:]]*/      证书 /' || true
    rm -f "$apk.idsig"
}

install_apk() {
    [ -n "$1" ] || return 0
    require_cmds adb
    echo "安装到 $1 ..."
    local out
    out="$(adb -s "$1" install -r "$(w "$2")" 2>&1)" || { printf '%s\n' "$out" >&2; die "adb 安装失败"; }
    printf '%s\n' "$out" | tail -n 1
    printf '%s\n' "$out" | grep -q "Success" || die "adb 安装失败"
}

usage() {
    cat <<EOF
用法: bash $GAME_ID/build.sh [--fast] [-s 设备序列号] [原版APK] [设备序列号]
  原版APK     默认 $GAME_ID/game.apk（校验 md5，必须与补丁基线一致；相对路径按当前目录解析）
  -s 序列号   构建完成后 adb install -r 安装（也可作为第二个位置参数给出）
  --fast      复用 build/cache-<md5>/ 的解码结果（首次仍完整解码），跳过 apktool d 与资源解密，
              补丁/剥离/脚本修补照常执行，产物与完整构建一致
环境变量:
  RMMOD_KEYSTORE  签名用的调试密钥（默认 $KEYSTORE_DEFAULT，首次构建自动准备）
EOF
}

run_build() {
    local fast=0 serial="" apk="" pos=()
    while [ $# -gt 0 ]; do
        case "$1" in
            --fast) fast=1 ;;
            -s|--serial) shift; serial="${1:-}"; [ -n "$serial" ] || die "-s 需要设备序列号" ;;
            -h|--help) usage; exit 0 ;;
            -*) usage >&2; die "未知选项 $1" ;;
            *) pos+=("$1") ;;
        esac
        shift
    done
    [ ${#pos[@]} -le 2 ] || { usage >&2; die "参数过多"; }
    apk="${pos[0]:-}"
    [ -z "$serial" ] && serial="${pos[1]:-}"
    apk="$(abs_path "${apk:-$GAME_DIR/game.apk}")"

    local out="$GAME_DIR/build" stage="$GAME_DIR/build/work-decode" patches="$GAME_DIR/patches"
    local final="$GAME_DIR/build/$GAME_ID-mod.apk" unsigned="$GAME_DIR/build/game-unsigned.apk"

    [ -f "$apk" ] || die "原版 APK 不存在: $apk（自行获取后放到 $GAME_ID/game.apk）"
    [ -d "$patches" ] || die "缺少补丁目录 $patches"
    require_cmds java javac
    [ -f tools/apktool.jar ] && [ -f tools/r8.jar ] && [ -f tools/uber-apk-signer.jar ] \
        || die "tools/ 下缺少 apktool.jar / r8.jar / uber-apk-signer.jar"
    [ -f "$SDK_JAR" ] || die "缺少 $SDK_JAR（运行 bash tools/setup-sdk.sh 获取）"
    [ -d "$SHARED_MOD/java" ] && [ -d "$SHARED_MOD/www" ] || die "缺少共享 MOD 源码 $SHARED_MOD/"
    mkdir -p "$out"
    # 清掉上次的中间产物：残留的 game-unsigned.apk 在旧脚本里曾被当作新产物继续签名
    rm -rf "$stage" "$unsigned" "$final" "$unsigned.idsig"

    echo "[1/8] 校验原版 APK ..."
    check_md5 "$apk"

    local cache="$out/cache-$KNOWN_MD5"
    if [ $fast -eq 1 ] && [ -d "$cache" ]; then
        echo "[2/8] 复用解码缓存 $(basename "$cache") ..."
        cp -r "$cache" "$stage"
    else
        echo "[2/8] apktool 解码原版 ..."
        run_logged "$out/apktool-d.log" 1 java -Xmx4g -jar tools/apktool.jar d -f "$(w "$apk")" -o "$(w "$stage")"
        if declare -F game_after_decode >/dev/null; then game_after_decode "$stage"; fi
        if [ $fast -eq 1 ]; then
            rm -rf "$out"/cache-*
            cp -r "$stage" "$cache"
            echo "      已缓存解码结果，下次 --fast 直接复用"
        fi
    fi

    echo "[3/8] 应用补丁层（manifest/smali/index.html）+ MOD 网页层 ..."
    cp -r "$patches/." "$stage/"
    overlay_mod_www "$stage/assets/www"
    check_mod_js "$stage/assets/www"

    if [ -f "$patches/strip-sdk.txt" ]; then
        echo "[4/8] 剥离外围 SDK（strip-sdk.txt）..."
        strip_sdk "$patches/strip-sdk.txt" "$stage"
        rm -f "$stage/strip-sdk.txt" "$stage/README.md"   # 补丁层的说明文件不进包
    else
        echo "[4/8] 无 strip-sdk.txt，跳过 SDK 剥离"
        rm -f "$stage/README.md"
    fi

    if declare -F game_patch >/dev/null; then
        echo "[5/8] 游戏脚本补丁 ..."
        game_patch "$stage"
    else
        echo "[5/8] 无游戏脚本补丁"
    fi

    echo "[6/8] 编译 MOD Java -> dex ..."
    compile_mod_java "$out"
    place_mod_dex "$out/dex/classes.dex" "$stage"

    echo "[7/8] apktool 回编译 ..."
    run_logged "$out/apktool-b.log" 1 java -Xmx4g -jar tools/apktool.jar b "$(w "$stage")" -o "$(w "$unsigned")"
    [ -f "$unsigned" ] || die "apktool 未产出 $unsigned"

    echo "[8/8] 签名（v1/v2/v3 + zipalign）..."
    sign_apk "$unsigned"
    mv "$unsigned" "$final"
    rm -rf "$stage"

    echo "完成: $final"
    echo "      md5 $(file_md5 "$final")"
    install_apk "$serial" "$final"
}
