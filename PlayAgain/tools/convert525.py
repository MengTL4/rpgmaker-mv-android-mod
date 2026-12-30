#!/usr/bin/env python3
"""将《再刷一把》原版 v5.2.5 APK 直接从源码转换为 R35 优化版（无菜单）或优化+MOD版。

完全从原版 game.apk + 仓库源码/补丁构建，不依赖历史中间包（如 R33.apk）。

用法示例:
    python PlayAgain/tools/convert525.py                          # 默认读取 PlayAgain/game.apk，生成两版
    python PlayAgain/tools/convert525.py 原版.apk --mode opt      # 只生成优化版（无菜单，com.hjgzs.p525）
    python PlayAgain/tools/convert525.py 原版.apk --mode mod      # 只生成优化+MOD版（com.hjgzs.z525）
    python PlayAgain/tools/convert525.py 原版.apk --mode both     # 同时生成两版
    python PlayAgain/tools/convert525.py 原版.apk --install <seq> # 生成后通过 adb 安装

依赖:
    Java (JDK 8+, 含 java/javac/keytool)、Node.js、Python 3.10+、
    以及仓库 tools/ 下的 apktool.jar / r8.jar / uber-apk-signer.jar / sdk/android-12/android.jar。
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import shutil
import struct
import subprocess
import sys
import tempfile
import time
import zipfile
from pathlib import Path

GAME = Path(__file__).resolve().parents[1]
ROOT = GAME.parent
DEFAULT_APK = GAME / "game.apk"
DEFAULT_OUT = GAME / "build" / "convert525"

KNOWN_MD5 = "4563cf23eb1a57af7730b858efc8b612"
ORIG_PACKAGE = "com.hjgzs.zsyb"
DEFAULT_PKG_OPT = "com.hjgzs.p525"
DEFAULT_PKG_MOD = "com.hjgzs.z525"

APKTOOL_JAR = ROOT / "tools" / "apktool.jar"
R8_JAR = ROOT / "tools" / "r8.jar"
SIGNER_JAR = ROOT / "tools" / "uber-apk-signer.jar"
SDK_JAR = ROOT / "tools" / "sdk" / "android-12" / "android.jar"
DEFAULT_KEYSTORE = ROOT / "tools" / "keystore" / "rmmod-debug.keystore"

SIG_RE = re.compile(r"^META-INF/[^/]+\.(?:RSA|DSA|EC|MF|SF)$", re.I)

PERF_SCRIPTS = (
    "perf525.js",
    "perf525-resources.js",
    "perf525-simulation.js",
    "perf525-frame.js",
    "perf525-transition.js",
    "perf525-ui.js",
    "perf525-loot.js",
    "perf525-entry.js",
    "perf525-skills.js",
    "perf525-read.js",
    "perf525-save.js",
    "perf525-hot.js",
    "perf525-snap.js",
    "perf525-paint.js",
    "perf525-atlas.js",
    "perf525-canvas.js",
)

JS_PATCH_SPECS = (
    ("js/plugins/hc.js", "recipes.js"),
    ("js/plugins/Star_EnemyRace.js", "race525.cjs"),
    ("js/plugins/dsPassiveSkill.js", "cost525.cjs"),
    ("js/plugins/Star_SkilsShare.js", "share525.cjs"),
    ("js/plugins/YEP_X_SkillCooldowns.js", "cooldown525.cjs"),
    ("js/rpg_core.js", "align525.cjs"),
)

STRIP_APK_EXACT = {
    "assets/1422834508",
    "assets/default_config.json",
    "assets/supplierconfig.json",
}
STRIP_APK_PREFIXES = (
    "assets/1422834508/",
    "assets/gdt_plugin/",
    "assets/www/jfm_data/",
    "assets/www/qingyi/",
    "lib/",
)


def file_digest(path: Path, alg: str) -> str:
    h = hashlib.new(alg)
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def run_cmd(cmd: list[str | Path], *, cwd: Path | None = None, capture: bool = False) -> subprocess.CompletedProcess:
    args = [str(c) for c in cmd]
    if capture:
        res = subprocess.run(args, cwd=cwd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
        if res.returncode != 0:
            out = res.stdout.decode("utf-8", errors="replace")
            raise RuntimeError(f"命令失败 ({res.returncode}): {' '.join(args)}\n{out[-3000:]}")
        return res
    res = subprocess.run(args, cwd=cwd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    if res.returncode != 0:
        out = res.stdout.decode("utf-8", errors="replace")
        raise RuntimeError(f"命令失败 ({res.returncode}): {' '.join(args)}\n{out[-3000:]}")
    return res


def check_prereqs() -> None:
    missing_cmds = [c for c in ("java", "javac", "node") if shutil.which(c) is None]
    if missing_cmds:
        raise RuntimeError(f"缺少命令: {', '.join(missing_cmds)}（需在 PATH 中）")
    missing_files = [p for p in (APKTOOL_JAR, R8_JAR, SIGNER_JAR, SDK_JAR) if not p.is_file()]
    if missing_files:
        hint = "\n  ".join(str(p) for p in missing_files)
        raise RuntimeError(f"缺少构建工具文件:\n  {hint}\n（如缺少 android.jar，请先运行 bash tools/setup-sdk.sh）")


def resolve_keystore(explicit: Path | None) -> Path:
    if explicit is not None:
        if not explicit.is_file():
            raise RuntimeError(f"指定的签名密钥不存在: {explicit}")
        return explicit
    env_ks = os.environ.get("RMMOD_KEYSTORE")
    if env_ks:
        p = Path(env_ks)
        if not p.is_file():
            raise RuntimeError(f"RMMOD_KEYSTORE 指向的密钥不存在: {p}")
        return p
    if DEFAULT_KEYSTORE.is_file():
        return DEFAULT_KEYSTORE
    DEFAULT_KEYSTORE.parent.mkdir(parents=True, exist_ok=True)
    home_dbg = Path.home() / ".android" / "debug.keystore"
    if home_dbg.is_file():
        shutil.copyfile(home_dbg, DEFAULT_KEYSTORE)
        print(f"      已从 {home_dbg} 复制调试签名密钥到 {DEFAULT_KEYSTORE}")
        return DEFAULT_KEYSTORE
    if shutil.which("keytool") is None:
        raise RuntimeError("缺少 keytool，无法生成默认调试签名密钥")
    run_cmd([
        "keytool", "-genkeypair",
        "-keystore", DEFAULT_KEYSTORE,
        "-storepass", "android", "-keypass", "android",
        "-alias", "androiddebugkey",
        "-keyalg", "RSA", "-keysize", "2048", "-validity", "10000",
        "-dname", "CN=Android Debug,O=Android,C=US",
    ])
    print(f"      已生成新的调试签名密钥: {DEFAULT_KEYSTORE}")
    return DEFAULT_KEYSTORE


def patch_resources_arsc_package(arsc: bytes, new_pkg: str) -> bytes:
    """替换 resources.arsc 中 ResTable_package.name（固定 256 字节 NUL 填充 UTF-16LE 槽）。"""
    if new_pkg == ORIG_PACKAGE:
        return arsc
    old_b = ORIG_PACKAGE.encode("utf-16le")
    new_b = new_pkg.encode("utf-16le")
    if len(new_b) > 254:
        raise ValueError(f"包名过长: {new_pkg}")
    if arsc.count(old_b) != 1:
        raise ValueError(f"resources.arsc 中未唯一匹配原包名 {ORIG_PACKAGE}")
    pos = arsc.index(old_b)
    slot = arsc[pos : pos + 256]
    if slot[len(old_b) :] != b"\x00" * (256 - len(old_b)):
        raise ValueError("resources.arsc 包名字段格式与预期不符")
    padded = new_b + b"\x00" * (256 - len(new_b))
    return arsc[:pos] + padded + arsc[pos + 256 :]


def patch_manifest_package_binary(manifest: bytes, new_pkg: str) -> bytes:
    if new_pkg == ORIG_PACKAGE:
        return manifest
    old_b = ORIG_PACKAGE.encode("utf-16le")
    new_b = new_pkg.encode("utf-16le")
    if len(old_b) != len(new_b) or manifest.count(old_b) != 1:
        raise ValueError(f"二进制 AndroidManifest.xml 无法等长替换为 {new_pkg}")
    return manifest.replace(old_b, new_b, 1)


def extract_res_ids(axml: bytes) -> set[int]:
    ids = set()
    for i in range(0, len(axml) - 3, 4):
        v = struct.unpack_from("<I", axml, i)[0]
        if 0x7F000000 <= v <= 0x7FFFFFFF:
            ids.add(v)
    return ids


def make_opt_main_activity_smali(mod_smali: str) -> str:
    """从补丁版 MainActivity.smali 移除 MOD 悬浮球/桥接，仅保留 FrameRate525.attach。"""
    marker_hw = '    const-string v2, "HWGOEA"'
    bridge = "    new-instance v1, Lcom/rmmod/ModBridge;"
    show = "    invoke-static {p0}, Lcom/rmmod/ModFloatingWindow;->show(Landroid/app/Activity;)V"
    hide = "    invoke-static {}, Lcom/rmmod/ModFloatingWindow;->hide()V"
    attach = "    invoke-static {p0}, Lcom/rmmod/FrameRate525;->attach(Landroid/app/Activity;)V"

    for s in (marker_hw, bridge, show, hide, attach):
        if mod_smali.count(s) != 1:
            raise ValueError(f"MainActivity.smali 锚点数量异常: {s}")

    hw_idx = mod_smali.index(marker_hw)
    # 删掉 # ---- RMMOD 注入 ---- 到 ModFloatingWindow;->show 之间（保留之后的 FrameRate525;->attach）
    rm_start = mod_smali.index("    iget-object v0, p0, Lcom/qihoo/rpgplugin/MainActivity;->x5WebView:", hw_idx)
    rm_end = mod_smali.index(show, rm_start) + len(show)
    block = mod_smali[rm_start:rm_end]
    if 'const-string v2, "MOD"' not in block or ".end method" in block:
        raise ValueError("MainActivity.smali 中 MOD 注入块结构异常")
    out = mod_smali[:rm_start] + mod_smali[rm_end:]
    out = out.replace("    # ---- RMMOD 注入 ----\n", "")
    out = out.replace(hide + "\n", "")
    if "Lcom/rmmod/Mod" in out or 'v2, "MOD"' in out or out.count(attach) != 1:
        raise ValueError("优化版 MainActivity.smali 校验失败：仍残留 MOD 引用或缺失 FrameRate525")
    return out


def make_opt_index_html(mod_html: bytes) -> bytes:
    """从补丁版 index.html 移除 MOD 菜单脚本，保留 hwgoe-shim 与 16 个 perf525 脚本。"""
    text = mod_html.decode("utf-8")
    for tag in ('<script src="mod/pets525.js"></script>', '<script src="mod/rmmod.js"></script>'):
        if text.count(tag) != 1:
            raise ValueError(f"index.html 缺少预期脚本标签: {tag}")
        text = text.replace(tag + "\r\n", "").replace(tag + "\n", "").replace(tag, "")
    if "rmmod" in text.lower() or "pets525" in text.lower():
        raise ValueError("优化版 index.html 仍残留 MOD 引用")
    for script in PERF_SCRIPTS:
        if text.count(f'src="mod/{script}"') != 1:
            raise ValueError(f"优化版 index.html 缺少性能脚本: {script}")
    return text.encode("utf-8")


def apply_smali_strip(stage: Path) -> int:
    """按 patches/strip-sdk.txt 剥离 smali 外围 SDK 目录与文件。"""
    strip_file = GAME / "patches" / "strip-sdk.txt"
    removed = 0
    for raw in strip_file.read_text("utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        if not line.startswith("smali"):
            continue
        matches = list(stage.glob(line))
        for p in matches:
            if p.is_dir():
                shutil.rmtree(p)
            elif p.exists():
                p.unlink()
            removed += 1
    if removed == 0:
        raise RuntimeError("strip-sdk.txt 未命中任何 smali 路径，拒绝继续构建")
    return removed


def compile_classes3(stage: Path, include_mod: bool) -> bytes:
    """编译自研 Java（FrameRate525 + 可选 ModBridge/ModFloatingWindow）为 classes3.dex。"""
    work = stage / ("java_mod" if include_mod else "java_opt")
    cls_dir = work / "classes"
    dex_dir = work / "dex"
    cls_dir.mkdir(parents=True, exist_ok=True)
    dex_dir.mkdir(parents=True, exist_ok=True)

    sources = [GAME / "mod" / "java" / "com" / "rmmod" / "FrameRate525.java"]
    if include_mod:
        sources.extend([
            ROOT / "shared" / "mod" / "java" / "com" / "rmmod" / "ModBridge.java",
            ROOT / "shared" / "mod" / "java" / "com" / "rmmod" / "ModFloatingWindow.java",
        ])
    run_cmd([
        "javac", "-encoding", "UTF-8", "-source", "8", "-target", "8",
        "-bootclasspath", SDK_JAR, "-d", cls_dir, *sources,
    ])
    class_files = sorted(cls_dir.rglob("*.class"))
    if not class_files:
        raise RuntimeError("javac 未生成 class 文件")
    run_cmd([
        "java", "-cp", R8_JAR, "com.android.tools.r8.D8",
        "--release", "--lib", SDK_JAR, "--output", dex_dir, *class_files,
    ])
    return (dex_dir / "classes.dex").read_bytes()


def compile_manifest(decoded_res_dir: Path, stage: Path, pkg: str, orig_manifest: bytes) -> bytes:
    """使用 apktool 编译 AndroidManifest.xml，并校验所有 0x7f* 资源 ID 与原版一致。"""
    m_stage = stage / f"manifest_{pkg}"
    m_stage.mkdir(parents=True, exist_ok=True)
    xml_text = (GAME / "patches" / "AndroidManifest.xml").read_text("utf-8")
    same_len = len(pkg) == len(ORIG_PACKAGE)
    if not same_len:
        if f'package="{ORIG_PACKAGE}"' not in xml_text:
            raise ValueError("patches/AndroidManifest.xml 缺少原包名声明")
        xml_text = xml_text.replace(f'package="{ORIG_PACKAGE}"', f'package="{pkg}"', 1)
    (m_stage / "AndroidManifest.xml").write_text(xml_text, "utf-8")
    shutil.copyfile(decoded_res_dir / "apktool.yml", m_stage / "apktool.yml")
    shutil.copytree(decoded_res_dir / "res", m_stage / "res")

    out_apk = stage / f"manifest_{pkg}.apk"
    run_cmd(["java", "-jar", APKTOOL_JAR, "b", m_stage, "-o", out_apk])
    with zipfile.ZipFile(out_apk) as z:
        compiled = z.read("AndroidManifest.xml")
    if same_len and pkg != ORIG_PACKAGE:
        compiled = patch_manifest_package_binary(compiled, pkg)

    orig_ids = extract_res_ids(orig_manifest)
    new_ids = extract_res_ids(compiled)
    if not new_ids or not new_ids <= orig_ids:
        raise ValueError(f"编译后的 AndroidManifest.xml 资源 ID 与原版不匹配: {new_ids - orig_ids}")
    return compiled


def compile_single_smali_dir(smali_dir: Path, decoded_res_dir: Path, stage: Path, tag: str) -> bytes:
    """仅用 apktool 编译单个 smali 目录为 dex，避免二次全量打包 400 MB 资源。"""
    s_stage = stage / f"dex_{tag}"
    s_stage.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(GAME / "patches" / "AndroidManifest.xml", s_stage / "AndroidManifest.xml")
    # 写入极简 apktool.yml（不编译资源）
    yml = (decoded_res_dir / "apktool.yml").read_text("utf-8")
    (s_stage / "apktool.yml").write_text(yml, "utf-8")
    shutil.copytree(smali_dir, s_stage / "smali")
    # 复制解码的 res（仅 ~2 MB）供 apktool 正常通过框架检查
    shutil.copytree(decoded_res_dir / "res", s_stage / "res")
    out_apk = stage / f"dex_{tag}.apk"
    run_cmd(["java", "-jar", APKTOOL_JAR, "b", s_stage, "-o", out_apk])
    with zipfile.ZipFile(out_apk) as z:
        return z.read("classes.dex")


def build_core_artifacts(
    orig_apk: Path,
    modes: set[str],
    pkg_opt: str,
    pkg_mod: str,
    work_dir: Path,
) -> dict:
    """从原版 5.2.5 APK + 仓库源码产出全部编译产物（可被 Plan A 和 Plan B 打包器共用）。"""
    t0 = time.monotonic()
    print("[1/5] 解码原版代码/清单种子（仅 ~20 MB，无需拆包 365 MB 媒体）...")
    seed_apk = work_dir / "seed.apk"
    www_dec = work_dir / "www"
    www_dec.mkdir(parents=True, exist_ok=True)

    with zipfile.ZipFile(orig_apk) as zo:
        orig_manifest = zo.read("AndroidManifest.xml")
        orig_arsc = zo.read("resources.arsc")
        with zipfile.ZipFile(seed_apk, "w", compression=zipfile.ZIP_STORED) as zs:
            for item in zo.infolist():
                n = item.filename
                if n in ("AndroidManifest.xml", "resources.arsc", "classes.dex", "classes2.dex") or n.startswith("res/"):
                    zs.writestr(n, zo.read(item))
                elif n.startswith(("assets/www/jfm_data/", "assets/www/qingyi/")):
                    rel = n.removeprefix("assets/www/")
                    dest = www_dec / rel
                    dest.parent.mkdir(parents=True, exist_ok=True)
                    dest.write_bytes(zo.read(item))

    decoded = work_dir / "decoded"
    run_cmd(["java", "-Xmx2g", "-jar", APKTOOL_JAR, "d", "-f", seed_apk, "-o", decoded])

    print("[2/5] 应用 smali 补丁、剥离外围 SDK、编译 DEX 与清单 ...")
    # 覆盖 patches/smali_classes2
    smali_patches = GAME / "patches" / "smali_classes2"
    for p in smali_patches.rglob("*.smali"):
        rel = p.relative_to(smali_patches)
        dst = decoded / "smali_classes2" / rel
        dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(p, dst)

    stripped_n = apply_smali_strip(decoded)
    print(f"      已剥离 {stripped_n} 项外围 SDK smali 路径")

    # 编译 classes.dex + classes2.dex (mod) + AndroidManifest.xml (base)
    shutil.copyfile(GAME / "patches" / "AndroidManifest.xml", decoded / "AndroidManifest.xml")
    base_built = work_dir / "base_built.apk"
    run_cmd(["java", "-Xmx2g", "-jar", APKTOOL_JAR, "b", decoded, "-o", base_built])

    with zipfile.ZipFile(base_built) as zb:
        classes1_dex = zb.read("classes.dex")
        classes2_mod_dex = zb.read("classes2.dex")
        base_manifest = zb.read("AndroidManifest.xml")

    # 校验 base_manifest 资源 ID 与原版一致
    if not (extract_res_ids(base_manifest) <= extract_res_ids(orig_manifest)):
        raise ValueError("编译出的 AndroidManifest.xml 与原版资源 ID 不一致")

    # 如果需要 opt，将 MainActivity.smali 切换为无菜单版并单独编译 classes2.dex
    classes2_opt_dex = None
    if "opt" in modes:
        opt_smali_dir = work_dir / "smali_classes2_opt"
        shutil.copytree(decoded / "smali_classes2", opt_smali_dir)
        act_path = opt_smali_dir / "com" / "qihoo" / "rpgplugin" / "MainActivity.smali"
        act_path.write_text(make_opt_main_activity_smali(act_path.read_text("utf-8")), "utf-8")
        classes2_opt_dex = compile_single_smali_dir(opt_smali_dir, decoded, work_dir, "classes2_opt")

    # 编译 classes3.dex
    classes3_mod_dex = compile_classes3(work_dir, include_mod=True) if "mod" in modes else None
    classes3_opt_dex = compile_classes3(work_dir, include_mod=False) if "opt" in modes else None

    # 编译/替换目标包名的 AndroidManifest.xml & resources.arsc
    manifests: dict[str, bytes] = {}
    arscs: dict[str, bytes] = {}
    for mode, pkg in (("opt", pkg_opt), ("mod", pkg_mod)):
        if mode not in modes:
            continue
        if len(pkg) == len(ORIG_PACKAGE):
            manifests[mode] = patch_manifest_package_binary(base_manifest, pkg)
        else:
            manifests[mode] = compile_manifest(decoded, work_dir, pkg, orig_manifest)
        arscs[mode] = patch_resources_arsc_package(orig_arsc, pkg)

    print("[3/5] 离线解密 jfm_data/qingyi 并修补 8 个游戏 JS 文件 ...")
    run_cmd([
        "node", GAME / "tools" / "decrypt" / "decrypt.js",
        www_dec, GAME / "tools" / "decrypt" / "resource-map.json",
    ])
    # 记录解密后的原始 JS（供 Plan B 打包器生成精确 JS 差分）
    decrypted_orig_js: dict[str, bytes] = {}
    for rel, _ in JS_PATCH_SPECS:
        decrypted_orig_js[rel] = (www_dec / rel).read_bytes()
    for rel in ("js/plugins/TorchRewardAd.js", "js/plugins/TorchSDK.js"):
        decrypted_orig_js[rel] = (www_dec / rel).read_bytes()

    # 应用 6 个脚本补丁
    for rel, patch_name in JS_PATCH_SPECS:
        target_js = www_dec / rel
        if not target_js.is_file():
            raise RuntimeError(f"缺少待修补脚本: {rel}")
        run_cmd(["node", GAME / "tools" / "patch" / patch_name, target_js])

    # 应用 2 个广告直发/空初始化覆盖补丁
    for rel in ("js/plugins/TorchRewardAd.js", "js/plugins/TorchSDK.js"):
        shutil.copyfile(GAME / "patches" / "assets" / "www" / rel, www_dec / rel)

    # 收集全部解密并修补后的 js/ 与 data/
    www_js_data: dict[str, bytes] = {}
    for sub in ("js", "data"):
        for p in sorted((www_dec / sub).rglob("*")):
            if p.is_file():
                rel = p.relative_to(www_dec).as_posix()
                www_js_data["assets/www/" + rel] = p.read_bytes()

    # 收集并语法检查 MOD / 性能网页脚本
    mod_www_common: dict[str, bytes] = {
        "assets/www/mod/hwgoe-shim.js": (GAME / "mod" / "www" / "mod" / "hwgoe-shim.js").read_bytes(),
    }
    for name in PERF_SCRIPTS:
        mod_www_common["assets/www/mod/" + name] = (GAME / "mod" / "www" / "mod" / name).read_bytes()

    mod_www_extra: dict[str, bytes] = {
        "assets/www/mod/pets525.js": (GAME / "mod" / "www" / "mod" / "pets525.js").read_bytes(),
        "assets/www/mod/rmmod.js": (ROOT / "shared" / "mod" / "www" / "mod" / "rmmod.js").read_bytes(),
        "assets/www/mod/rmmod-ui.js": (ROOT / "shared" / "mod" / "www" / "mod" / "rmmod-ui.js").read_bytes(),
        "assets/www/mod/rmmod-ui.css": (ROOT / "shared" / "mod" / "www" / "mod" / "rmmod-ui.css").read_bytes(),
        "assets/www/mod/vendor/vue.global.prod.js": (ROOT / "shared" / "mod" / "www" / "mod" / "vendor" / "vue.global.prod.js").read_bytes(),
        "assets/www/mod/vendor/naive-ui.prod.js": (ROOT / "shared" / "mod" / "www" / "mod" / "vendor" / "naive-ui.prod.js").read_bytes(),
    }

    # 用 node --check 校验所有自研 JS 语法
    js_checked = 0
    for fpath in (
        GAME / "mod" / "www" / "mod" / "hwgoe-shim.js",
        GAME / "mod" / "www" / "mod" / "pets525.js",
        *(GAME / "mod" / "www" / "mod" / n for n in PERF_SCRIPTS),
        ROOT / "shared" / "mod" / "www" / "mod" / "rmmod.js",
        ROOT / "shared" / "mod" / "www" / "mod" / "rmmod-ui.js",
    ):
        run_cmd(["node", "--check", fpath])
        js_checked += 1
    print(f"      已解码 {len(www_js_data)} 个 js/data 文件，MOD/性能脚本语法检查通过（{js_checked} 个）")

    index_mod = (GAME / "patches" / "assets" / "www" / "index.html").read_bytes()
    index_opt = make_opt_index_html(index_mod)

    patched_js_map = {
        rel: www_js_data["assets/www/" + rel]
        for rel in (
            *(r for r, _ in JS_PATCH_SPECS),
            "js/plugins/TorchRewardAd.js",
            "js/plugins/TorchSDK.js",
        )
    }

    print(f"      核心编译耗时 {time.monotonic() - t0:.1f}s")
    return {
        "classes1_dex": classes1_dex,
        "classes2_mod_dex": classes2_mod_dex,
        "classes2_opt_dex": classes2_opt_dex,
        "classes3_mod_dex": classes3_mod_dex,
        "classes3_opt_dex": classes3_opt_dex,
        "base_manifest": base_manifest,
        "manifests": manifests,
        "arscs": arscs,
        "index_mod": index_mod,
        "index_opt": index_opt,
        "www_js_data": www_js_data,
        "mod_www_common": mod_www_common,
        "mod_www_extra": mod_www_extra,
        "decrypted_orig_js": decrypted_orig_js,
        "patched_js_map": patched_js_map,
    }


def should_drop_orig_entry(name: str) -> bool:
    if SIG_RE.fullmatch(name):
        return True
    if name in STRIP_APK_EXACT:
        return True
    return name.startswith(STRIP_APK_PREFIXES)


def assemble_apk(orig_apk: Path, target_apk: Path, mode: str, artifacts: dict) -> None:
    """将原版未改动媒体/res 与新编译产物拼装为待签名 APK。"""
    replacements: dict[str, tuple[bytes, int]] = {
        "AndroidManifest.xml": (artifacts["manifests"][mode], zipfile.ZIP_DEFLATED),
        "resources.arsc": (artifacts["arscs"][mode], zipfile.ZIP_STORED),
        "classes.dex": (artifacts["classes1_dex"], zipfile.ZIP_DEFLATED),
        "classes2.dex": (
            artifacts["classes2_mod_dex"] if mode == "mod" else artifacts["classes2_opt_dex"],
            zipfile.ZIP_DEFLATED,
        ),
        "classes3.dex": (
            artifacts["classes3_mod_dex"] if mode == "mod" else artifacts["classes3_opt_dex"],
            zipfile.ZIP_DEFLATED,
        ),
        "assets/www/index.html": (
            artifacts["index_mod"] if mode == "mod" else artifacts["index_opt"],
            zipfile.ZIP_DEFLATED,
        ),
    }
    for k, v in artifacts["www_js_data"].items():
        replacements[k] = (v, zipfile.ZIP_DEFLATED)
    for k, v in artifacts["mod_www_common"].items():
        replacements[k] = (v, zipfile.ZIP_DEFLATED)
    if mode == "mod":
        for k, v in artifacts["mod_www_extra"].items():
            replacements[k] = (v, zipfile.ZIP_DEFLATED)

    target_apk.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(orig_apk) as src, zipfile.ZipFile(
        target_apk, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=1
    ) as dst:
        for item in src.infolist():
            name = item.filename
            if should_drop_orig_entry(name):
                continue
            if name in replacements:
                data, ctype = replacements.pop(name)
                dst.writestr(name, data, compress_type=ctype)
            else:
                dst.writestr(name, src.read(item), compress_type=item.compress_type)
        for name in sorted(replacements):
            data, ctype = replacements[name]
            dst.writestr(name, data, compress_type=ctype)


def sign_apk(apk_path: Path, keystore: Path) -> str:
    """使用 uber-apk-signer 进行 zipalign + v1/v2/v3 签名并校验。"""
    log_path = apk_path.with_suffix(".sign.log")
    res = subprocess.run(
        ["java", "-jar", str(SIGNER_JAR), "-a", str(apk_path), "--ksDebug", str(keystore), "--allowResign", "--overwrite"],
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
    )
    log_bytes = res.stdout
    log_path.write_bytes(log_bytes)
    log_text = log_bytes.decode("utf-8", errors="replace")
    if (
        res.returncode != 0
        or "signature verified" not in log_text
        or "zipalign verified" not in log_text
        or "[ERROR]" in log_text
    ):
        raise RuntimeError(f"签名校验失败，请检查日志 {log_path}\n{log_text[-2000:]}")
    idsig = apk_path.with_suffix(".apk.idsig")
    if idsig.exists():
        idsig.unlink()
    m = re.search(r"SHA256:\s*([0-9a-fA-F]{64})", log_text)
    return m.group(1).lower() if m else ""


def verify_output_apk(apk_path: Path, mode: str, expected_pkg: str) -> dict:
    """对生成的 APK 做严格结构与防泄漏校验。"""
    with zipfile.ZipFile(apk_path) as z:
        names = z.namelist()
        if len(names) != len(set(names)):
            raise ValueError("APK 中存在重复条目")
        name_set = set(names)
        # 禁止残留加密目录、原生广告 so、SDK 资产
        for bad_prefix in ("lib/", "assets/www/jfm_data/", "assets/www/qingyi/", "assets/gdt_plugin/"):
            if any(n.startswith(bad_prefix) for n in name_set):
                raise ValueError(f"APK 残留未剥离前缀: {bad_prefix}")
        for bad_exact in ("assets/1422834508", "assets/default_config.json", "assets/supplierconfig.json"):
            if bad_exact in name_set:
                raise ValueError(f"APK 残留未剥离文件: {bad_exact}")

        # resources.arsc 必须非压缩存储
        if z.getinfo("resources.arsc").compress_type != zipfile.ZIP_STORED:
            raise ValueError("resources.arsc 未以 STORED 存储")

        # 校验包名
        pkg_utf16 = expected_pkg.encode("utf-16le")
        if z.read("AndroidManifest.xml").count(pkg_utf16) != 1:
            raise ValueError(f"AndroidManifest.xml 未匹配预期包名 {expected_pkg}")
        if z.read("resources.arsc").count(pkg_utf16) != 1:
            raise ValueError(f"resources.arsc 未匹配预期包名 {expected_pkg}")

        # 校验 16 个 perf525 脚本 + hwgoe-shim + index.html
        html = z.read("assets/www/index.html")
        for s in PERF_SCRIPTS:
            full = f"assets/www/mod/{s}"
            if full not in name_set or html.count(f'src="mod/{s}"'.encode()) != 1:
                raise ValueError(f"缺少性能脚本或入口引用: {s}")
        if "assets/www/mod/hwgoe-shim.js" not in name_set or html.count(b'src="mod/hwgoe-shim.js"') != 1:
            raise ValueError("缺少 hwgoe-shim.js")
        if "assets/www/js/plugins/hc.js" not in name_set or "assets/www/data/Recipes.txt" not in name_set:
            raise ValueError("缺少解密后的游戏脚本或数据文件")

        d1, d2, d3 = z.read("classes.dex"), z.read("classes2.dex"), z.read("classes3.dex")
        if b"Lcom/rmmod/FrameRate525;" not in d2 or b"PA525Display" not in d3 or b"HWGOEA" not in d2:
            raise ValueError("缺少 FrameRate525 / PA525Display / HWGOEA 关键接口")

        if mode == "opt":
            if b"rmmod" in html.lower() or b"pets525" in html.lower():
                raise ValueError("优化版 index.html 残留 MOD 引用")
            for forbidden in ("rmmod.js", "rmmod-ui.js", "rmmod-ui.css", "pets525.js",
                              "vendor/vue.global.prod.js", "vendor/naive-ui.prod.js"):
                if f"assets/www/mod/{forbidden}" in name_set:
                    raise ValueError(f"优化版残留 MOD 资源: {forbidden}")
            for dname, dex in (("classes.dex", d1), ("classes2.dex", d2), ("classes3.dex", d3)):
                for tok in (b"ModFloatingWindow", b"ModBridge", b"__RMMOD"):
                    if tok in dex:
                        raise ValueError(f"优化版 {dname} 残留原生 MOD 引用: {tok!r}")
        else:
            for req in ("rmmod.js", "rmmod-ui.js", "rmmod-ui.css", "pets525.js",
                        "vendor/vue.global.prod.js", "vendor/naive-ui.prod.js"):
                if f"assets/www/mod/{req}" not in name_set:
                    raise ValueError(f"MOD 版缺少资源: {req}")
            if html.count(b'src="mod/rmmod.js"') != 1 or html.count(b'src="mod/pets525.js"') != 1:
                raise ValueError("MOD 版 index.html 缺少 rmmod.js / pets525.js")
            if b"ModFloatingWindow" not in d2 or b"ModBridge" not in d2 or b"ModFloatingWindow" not in d3:
                raise ValueError("MOD 版缺少原生悬浮球或桥接类")

    return {
        "apk": str(apk_path),
        "mode": mode,
        "package": expected_pkg,
        "size": apk_path.stat().st_size,
        "sha256": file_digest(apk_path, "sha256"),
        "entries": len(names),
    }


def install_apk(serial: str, apk_path: Path) -> None:
    if shutil.which("adb") is None:
        raise RuntimeError("缺少 adb 命令，无法安装")
    print(f"安装到设备 {serial}: {apk_path.name} ...")
    res = run_cmd(["adb", "-s", serial, "install", "-r", apk_path], capture=True)
    out = res.stdout.decode("utf-8", errors="replace").strip()
    print("     ", out.splitlines()[-1] if out else "")
    if "Success" not in out:
        raise RuntimeError(f"adb 安装失败:\n{out}")


def main() -> int:
    parser = argparse.ArgumentParser(description="将原版 5.2.5《再刷一把》APK 从源码转换为 R35 优化版 / 优化+MOD版")
    parser.add_argument("apk", nargs="?", default=str(DEFAULT_APK), help=f"原版 5.2.5 APK 路径（默认 {DEFAULT_APK}）")
    parser.add_argument("--mode", choices=("opt", "mod", "both"), default="both",
                        help="输出版本: opt=优化版（无菜单），mod=优化+MOD版，both=两版都生成（默认）")
    parser.add_argument("--out-dir", type=Path, default=DEFAULT_OUT, help=f"输出目录（默认 {DEFAULT_OUT}）")
    parser.add_argument("--pkg-opt", default=DEFAULT_PKG_OPT, help=f"优化版包名（默认 {DEFAULT_PKG_OPT}）")
    parser.add_argument("--pkg-mod", default=DEFAULT_PKG_MOD, help=f"优化+MOD版包名（默认 {DEFAULT_PKG_MOD}）")
    parser.add_argument("--keystore", type=Path, default=None, help="自定义调试签名密钥路径")
    parser.add_argument("--install", metavar="SERIAL", default=None, help="构建完成后 adb install -r 到指定设备")
    parser.add_argument("--skip-md5", action="store_true", help="跳过原版 5.2.5 MD5 校验（仅调试用）")
    parser.add_argument("--no-verify", action="store_true", help="跳过产物结构自检")
    args = parser.parse_args()

    t_all = time.monotonic()
    orig_apk = Path(args.apk).resolve()
    if not orig_apk.is_file():
        print(f"错误: 找不到原版 APK: {orig_apk}", file=sys.stderr)
        return 1

    check_prereqs()
    keystore = resolve_keystore(args.keystore)

    if not args.skip_md5:
        got_md5 = file_digest(orig_apk, "md5")
        if got_md5 != KNOWN_MD5:
            print(
                f"错误: 输入 APK md5={got_md5}，与原版 5.2.5 基线（{KNOWN_MD5}）不符！\n"
                "      请确认传入的是原版《再刷一把》v5.2.5（vc525）安装包。",
                file=sys.stderr,
            )
            return 1
        print(f"原版 APK 校验通过: {orig_apk.name} (md5={got_md5})")

    modes = {"opt", "mod"} if args.mode == "both" else {args.mode}
    args.out_dir.mkdir(parents=True, exist_ok=True)

    reports = []
    with tempfile.TemporaryDirectory(prefix="convert525_", dir=args.out_dir) as tmp:
        work_dir = Path(tmp)
        artifacts = build_core_artifacts(orig_apk, modes, args.pkg_opt, args.pkg_mod, work_dir)

        print("[4/5] 拼装目标 APK ...")
        targets = []
        if "opt" in modes:
            targets.append(("opt", args.pkg_opt, args.out_dir / "再刷一把_R35_优化版.apk"))
        if "mod" in modes:
            targets.append(("mod", args.pkg_mod, args.out_dir / "再刷一把_R35_MOD版.apk"))

        for mode, pkg, out_apk in targets:
            t_asm = time.monotonic()
            assemble_apk(orig_apk, out_apk, mode, artifacts)
            print(f"      已生成未签名包: {out_apk.name} ({time.monotonic() - t_asm:.1f}s)")

        print("[5/5] 对齐签名并校验产物 ...")
        for mode, pkg, out_apk in targets:
            cert_sha = sign_apk(out_apk, keystore)
            if not args.no_verify:
                rep = verify_output_apk(out_apk, mode, pkg)
                rep["cert_sha256"] = cert_sha
                reports.append(rep)
                print(
                    f"  [OK] {out_apk.name}\n"
                    f"       包名: {pkg} | 大小: {rep['size'] / 1024 / 1024:.2f} MB\n"
                    f"       APK SHA-256: {rep['sha256']}\n"
                    f"       证书 SHA-256: {cert_sha}"
                )
            else:
                print(f"  [OK] {out_apk} (cert={cert_sha})")

    (args.out_dir / "build-report.json").write_text(json.dumps(reports, ensure_ascii=False, indent=2), "utf-8")
    print(f"全部完成，总耗时 {time.monotonic() - t_all:.1f}s")

    if args.install:
        for rep in reports:
            install_apk(args.install, Path(rep["apk"]))

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
