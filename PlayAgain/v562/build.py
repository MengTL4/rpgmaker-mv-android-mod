# -*- coding: utf-8 -*-
"""再刷一把 v5.6.2（二改加固包）MOD 直装包构建脚本。

用法: python PlayAgain/v562/build.py [原版APK路径]
产物: PlayAgain/build/PlayAgain-5.6.2-MOD.apk

原理（详见 PlayAgain/v562/README.md）:
  原包是加固二改包：stub Application + memfd 壳 + 方法抽取 + 新的网页层加密(assets/yo7fan)。
  1) manifest 的 android:appComponentFactory 换成 com.rmmod.RmFactory（classes2.dex）；
  2) RmFactory 在壳初始化前把 sourceDir 指到运行时生成的合成 APK（原 r/** 载荷 + 原签名块），
     绕过壳的源包签名校验；instantiateProvider 时装 PackageManager 签名代理（原证书）绕过应用层校验；
  3) RmMod 在 MainActivity 起来后挂原生悬浮球，向游戏 WebView 注入共享 MOD 核心（rmmod.js）；
     UI 资源放在 assets/mod/，由 WebView 以 file:///android_asset/mod/ 相对路径懒加载；
  4) 必须 v2/v3 签名且**关闭 v1 签名**：网页层 native 会从 /proc/self/maps 找到 base.apk 并读
     META-INF/*.RSA 校验证书，v1 调试证书会导致它静默拒绝加载页面（白屏）。
"""
import hashlib
import os
import shutil
import struct
import subprocess
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SRC = Path(__file__).resolve().parent
BUILD = ROOT / "PlayAgain" / "build"
WORK = BUILD / "v562-build"
OUT = BUILD / "PlayAgain-5.6.2-MOD.apk"
ORIG_SHA256 = "97af843e72a46a99bb366b6530cdb237ac4c3c22a972351cba5eb9de3b6df3f1"
SDK_JAR = ROOT / "tools" / "sdk" / "android-12" / "android.jar"
R8_JAR = ROOT / "tools" / "r8.jar"
KEYSTORE = Path(os.environ.get("RMMOD_KEYSTORE", str(ROOT / "tools" / "keystore" / "rmmod-debug.keystore")))
MOD_WWW = ROOT / "shared" / "mod" / "www" / "mod"
MOD_JAVA = ROOT / "shared" / "mod" / "java" / "com" / "rmmod"
KS_PASS = "android"

MOD_ASSETS = [
    ("assets/mod/rmmod.js", MOD_WWW / "rmmod.js"),
    ("assets/mod/rmmod-ui.js", MOD_WWW / "rmmod-ui.js"),
    ("assets/mod/rmmod-ui.css", MOD_WWW / "rmmod-ui.css"),
    ("assets/mod/vendor/vue.global.prod.js", MOD_WWW / "vendor" / "vue.global.prod.js"),
    ("assets/mod/vendor/naive-ui.prod.js", MOD_WWW / "vendor" / "naive-ui.prod.js"),
]


def run(*args, **kw):
    print("+", " ".join(str(a) for a in args))
    subprocess.run([str(a) for a in args], check=True, cwd=str(ROOT), **kw)


def find_build_tools():
    cands = []
    for env in ("ANDROID_HOME", "ANDROID_SDK_ROOT"):
        v = os.environ.get(env)
        if v:
            cands.append(Path(v) / "build-tools")
    cands += [Path("E:/Path/AndroidSDK/build-tools"), Path.home() / "AppData/Local/Android/Sdk/build-tools"]
    for c in cands:
        if not c.exists():
            continue
        vers = sorted([p for p in c.iterdir() if p.is_dir()], key=lambda p: p.name, reverse=True)
        for v in vers:
            if (v / "lib" / "apksigner.jar").exists():
                return v
    return None


def extract_sigblock(path):
    """Extract the APK Signing Block (v2/v3) sitting right before the central directory."""
    with open(path, "rb") as f:
        f.seek(0, os.SEEK_END)
        size = f.tell()
        f.seek(size - 65536)
        tail = f.read(65536)
        eocd = tail.rfind(b"PK\x05\x06")
        assert eocd >= 0, "EOCD not found"
        cd = struct.unpack_from("<I", tail, eocd + 16)[0]
        f.seek(cd - 24)
        sz_end = struct.unpack_from("<Q", f.read(8))[0]
        f.seek(cd - 8 - sz_end)
        sz_start = struct.unpack_from("<Q", f.read(8))[0]
        assert sz_start == sz_end and 64 < sz_end < (1 << 20), "bad signing block size"
        f.seek(cd - 8 - sz_end)
        block = f.read(8 + sz_end)
    assert len(block) == 8 + sz_end and block[-16:] == b"APK Sig Block 42", "bad signing block magic"
    return block


def patch_manifest(b):
    """Swap the appComponentFactory string (androidx.core.app.CoreComponentFactory -> com.rmmod.RmFactory)."""
    chunks = []
    off = 8
    while off + 8 <= len(b):
        ct, chs, csz = struct.unpack_from("<HHI", b, off)
        chunks.append([ct, chs, bytearray(b[off:off + csz])])
        off += csz
    assert chunks and chunks[0][0] == 1, "first chunk must be string pool"
    sp = chunks[0][2]
    sc, stc, flags, sstart, ststart = struct.unpack_from("<IIIII", sp, 8)
    assert flags & 0x100 and stc == 0, "utf-8 string pool expected"
    offs = list(struct.unpack_from("<%dI" % sc, sp, 28))
    strings = []
    for i in range(sc):
        o = sstart + offs[i]
        l1 = sp[o]
        o += 1
        if l1 & 0x80:
            o += 1
        l2 = sp[o]
        o += 1
        if l2 & 0x80:
            o += 1
        e = sp.index(b"\0", o)
        strings.append(sp[o:e].decode("utf8"))
    old, new = "androidx.core.app.CoreComponentFactory", "com.rmmod.RmFactory"
    assert old in strings, "appComponentFactory string not found in manifest"
    strings[strings.index(old)] = new
    data = bytearray()
    new_offs = []
    for s in strings:
        new_offs.append(len(data))
        raw = s.encode("utf8")
        assert len(raw) < 0x80
        data.append(len(raw))
        data.append(len(raw))
        data += raw
        data.append(0)
    while len(data) % 4:
        data.append(0)
    new_sp = bytearray(struct.pack("<HHIIIIII", 1, 28, 0, len(strings), 0, flags, 28 + 4 * len(strings), 0))
    new_sp += struct.pack("<%dI" % len(strings), *new_offs)
    new_sp += data
    struct.pack_into("<I", new_sp, 4, len(new_sp))
    chunks[0][2] = new_sp
    body = b"".join(bytes(c[2]) for c in chunks)
    return struct.pack("<HHI", 3, 8, 8 + len(body)) + body


def compile_dex():
    classes = WORK / "classes"
    dexout = WORK / "dex"
    if classes.exists():
        shutil.rmtree(classes)
    if dexout.exists():
        shutil.rmtree(dexout)
    classes.mkdir(parents=True)
    dexout.mkdir(parents=True)
    javas = [SRC / "SigSpoof.java", SRC / "RmFactory.java", SRC / "RmMod.java",
             MOD_JAVA / "ModBridge.java", MOD_JAVA / "ModFloatingWindow.java"]
    run("javac", "-source", "8", "-target", "8", "-encoding", "UTF-8", "-cp", SDK_JAR, "-d", classes, *javas)
    class_files = sorted(classes.rglob("*.class"))
    run("java", "-cp", R8_JAR, "com.android.tools.r8.D8", "--min-api", "24", "--lib", SDK_JAR,
        "--output", dexout, *class_files)
    dex = (dexout / "classes.dex").read_bytes()
    print("  classes2.dex:", len(dex), "bytes")
    return dex


def assemble(apk_path, patched_manifest, sigblock, dex2):
    unaligned = WORK / "unsigned.apk"
    extras = {
        "AndroidManifest.xml": patched_manifest,
        "assets/rm_sigblock.bin": sigblock,
    }
    for name, p in MOD_ASSETS:
        extras[name] = p.read_bytes()
    with zipfile.ZipFile(apk_path) as base, zipfile.ZipFile(unaligned, "w") as z:
        base_names = set(base.namelist())
        for e in base.infolist():
            n = e.filename
            if n.startswith("META-INF/") and n.upper().endswith((".RSA", ".SF", ".MANIFEST.MF", ".DSA", ".EC")):
                continue
            if n == "classes2.dex":
                continue
            d = extras[n] if n in extras else base.read(e)
            z.writestr(n, d, e.compress_type, compresslevel=1)
        for n, d in extras.items():
            if n not in base_names:
                z.writestr(n, d, zipfile.ZIP_DEFLATED, compresslevel=1)
        z.writestr("classes2.dex", dex2, zipfile.ZIP_DEFLATED, compresslevel=1)
    return unaligned


def sign(unaligned, out):
    bt = find_build_tools()
    apksigner = bt / "lib" / "apksigner.jar" if bt else None
    if apksigner is None:
        sys.exit("未找到 Android build-tools（lib/apksigner.jar）；请设置 ANDROID_HOME 或安装 build-tools")
    aligned = unaligned
    zipalign = bt / ("zipalign.exe" if os.name == "nt" else "zipalign")
    if zipalign.exists():
        aligned = WORK / "aligned.apk"
        run(zipalign, "-p", "-f", "4", unaligned, aligned)
    else:
        print("  WARN: zipalign not found, signing unaligned apk")
    if out.exists():
        out.unlink()
    run("java", "-jar", apksigner, "sign",
        "--ks", KEYSTORE, "--ks-pass", "pass:" + KS_PASS, "--key-pass", "pass:" + KS_PASS,
        "--v1-signing-enabled", "false", "--v2-signing-enabled", "true", "--v3-signing-enabled", "true",
        "--out", out, aligned)
    idsig = Path(str(out) + ".idsig")
    if idsig.exists():
        idsig.unlink()


def main():
    apk = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "再刷一把-v5.6.2-release(3).apk"
    if not apk.exists():
        sys.exit("原版 APK 不存在: %s" % apk)
    sha = hashlib.sha256(apk.read_bytes()).hexdigest()
    if sha != ORIG_SHA256:
        print("  WARN: 原版 APK sha256 与构建基线不同: %s（继续构建）" % sha)
    if not KEYSTORE.exists():
        sys.exit("签名密钥不存在: %s（先运行 bash PlayAgain/build.sh 可自动准备，或设 RMMOD_KEYSTORE）" % KEYSTORE)
    if WORK.exists():
        shutil.rmtree(WORK)
    WORK.mkdir(parents=True)

    print("[1/5] 提取原包 AndroidManifest / 签名块 ...")
    with zipfile.ZipFile(apk) as z:
        orig_manifest = z.read("AndroidManifest.xml")
        assert "classes2.dex" not in z.namelist(), "原包已存在 classes2.dex，请检查基线"
    patched = patch_manifest(orig_manifest)
    sigblock = extract_sigblock(apk)
    print("  manifest %d -> %d bytes, sigblock %d bytes" % (len(orig_manifest), len(patched), len(sigblock)))

    print("[2/5] 编译 classes2.dex (RmFactory / SigSpoof / RmMod / ModBridge / ModFloatingWindow) ...")
    dex2 = compile_dex()

    print("[3/5] 组装 APK（保留原条目 + 替换 manifest + 追加 classes2.dex 与 assets/mod、rm_sigblock）...")
    unaligned = assemble(apk, patched, sigblock, dex2)

    print("[4/5] zipalign + apksigner 签名（v2/v3，关闭 v1）...")
    sign(unaligned, OUT)

    print("[5/5] 校验产物 ...")
    with zipfile.ZipFile(OUT) as z:
        names = z.namelist()
        v1 = [n for n in names if n.startswith("META-INF/") and n.upper().endswith((".RSA", ".SF", ".DSA", ".EC"))]
        assert not v1, "产物出现了 v1 签名文件（网页层会拒绝加载）: %s" % v1
        for need in ("classes2.dex", "assets/rm_sigblock.bin", "assets/mod/rmmod.js", "assets/mod/rmmod-ui.js",
                     "assets/mod/rmmod-ui.css", "assets/mod/vendor/vue.global.prod.js",
                     "assets/mod/vendor/naive-ui.prod.js"):
            assert need in names, "产物缺少 " + need
    print("产物:", OUT)
    print("大小: %.1f MB" % (OUT.stat().st_size / 1e6))


if __name__ == "__main__":
    main()
