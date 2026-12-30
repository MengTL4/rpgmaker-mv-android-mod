#!/usr/bin/env python3
"""构建方案 B：单文件免环境极速转换器（再刷一把525转换器.exe）。

工作原理:
  1) 调用 convert525.py 的核心源码构建管线，从原版 game.apk + 仓库最新源码编译全部产物；
  2) 对 classes.dex / classes2.dex（mod/opt）及 8 个修补后的游戏 JS 文件生成标准 BSDIFF40
     二进制差分补丁（确保发布包中零原版游戏代码/字节码），并逐个反向校验还原一致性；
  3) 从 tools/keystore/rmmod-debug.keystore（或 --keystore）导出签名证书与私钥 DER 到
     PlayAgain/converter525/assets/（已加入 .gitignore，不入库）；
  4) 打包零原版代码补丁包 patch525.bin 并调用 `go build -tags embed_assets` 编译单文件 .exe。

用法:
    python PlayAgain/tools/pack_converter525.py                      # 默认编译 Windows x64 单文件 .exe
    python PlayAgain/tools/pack_converter525.py --goos linux --goarch arm64  # 也可交叉编译给 Termux/Linux
"""
from __future__ import annotations

import argparse
import bz2
import hashlib
import json
import os
import shutil
import struct
import subprocess
import sys
import tempfile
import time
import zipfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import convert525 as c525  # noqa: E402

CONVERTER_DIR = c525.GAME / "converter525"
ASSETS_DIR = CONVERTER_DIR / "assets"
DEFAULT_DIST = c525.GAME / "build" / "converter525"
VERSION_TAG = "R35"


def offtout(x: int) -> bytes:
    neg = x < 0
    y = -x if neg else x
    b = bytearray(y.to_bytes(8, "little"))
    if neg:
        b[7] |= 0x80
    return bytes(b)


def make_bsdiff40(bsdiffgen: Path, old_bytes: bytes, new_bytes: bytes, tmp: Path, label: str) -> bytes:
    old_p = tmp / "old.bin"
    new_p = tmp / "new.bin"
    raw_p = tmp / "out.raw"
    old_p.write_bytes(old_bytes)
    new_p.write_bytes(new_bytes)
    c525.run_cmd([bsdiffgen, old_p, new_p, raw_p])
    raw = raw_p.read_bytes()
    cl, dl, el, ns = struct.unpack_from("<QQQQ", raw, 0)
    if ns != len(new_bytes):
        raise RuntimeError(f"bsdiffgen 长度异常 ({label}): {ns} != {len(new_bytes)}")
    ctrl = raw[32 : 32 + cl]
    diff = raw[32 + cl : 32 + cl + dl]
    extra = raw[32 + cl + dl : 32 + cl + dl + el]

    b_ctrl = bz2.compress(ctrl, compresslevel=9)
    b_diff = bz2.compress(diff, compresslevel=9)
    b_extra = bz2.compress(extra, compresslevel=9)
    patch = b"BSDIFF40" + offtout(len(b_ctrl)) + offtout(len(b_diff)) + offtout(len(new_bytes)) + b_ctrl + b_diff + b_extra

    # 反向校验：确保用 Python bspatch 还原与 new_bytes 逐字节一致
    reconstructed = py_bspatch(old_bytes, patch)
    if reconstructed != new_bytes:
        raise RuntimeError(f"BSDIFF40 反向自检失败: {label}")
    return patch


def offtin(buf: bytes) -> int:
    y = buf[7] & 0x7F
    for i in range(6, -1, -1):
        y = y * 256 + buf[i]
    return -y if (buf[7] & 0x80) else y


def py_bspatch(old_data: bytes, patch_data: bytes) -> bytes:
    assert patch_data[:8] == b"BSDIFF40"
    ctrl_len = offtin(patch_data[8:16])
    diff_len = offtin(patch_data[16:24])
    new_size = offtin(patch_data[24:32])
    ctrl = bz2.decompress(patch_data[32 : 32 + ctrl_len])
    diff = bz2.decompress(patch_data[32 + ctrl_len : 32 + ctrl_len + diff_len])
    extra = bz2.decompress(patch_data[32 + ctrl_len + diff_len :])

    out = bytearray(new_size)
    c_off = d_off = e_off = 0
    old_pos = new_pos = 0
    old_len = len(old_data)
    while new_pos < new_size:
        add_len = offtin(ctrl[c_off : c_off + 8])
        copy_len = offtin(ctrl[c_off + 8 : c_off + 16])
        seek_delta = offtin(ctrl[c_off + 16 : c_off + 24])
        c_off += 24
        for i in range(add_len):
            op = old_pos + i
            ob = old_data[op] if 0 <= op < old_len else 0
            out[new_pos + i] = (diff[d_off + i] + ob) & 0xFF
        d_off += add_len
        new_pos += add_len
        old_pos += add_len
        if copy_len > 0:
            out[new_pos : new_pos + copy_len] = extra[e_off : e_off + copy_len]
            e_off += copy_len
            new_pos += copy_len
        old_pos += seek_delta
    return bytes(out)


def export_keystore_der(keystore: Path, cert_out: Path, key_out: Path, tmp: Path) -> str:
    """使用 JDK KeyStore API 将 PKCS12/JKS 调试密钥导出为 X.509 DER 与 PKCS#8 DER。"""
    java_src = tmp / "ExportKey.java"
    java_src.write_text(
        """import java.io.*;
import java.security.*;
import java.security.cert.Certificate;

public class ExportKey {
    public static void main(String[] args) throws Exception {
        String ksPath = args[0], pass = args[1], alias = args[2];
        String certOut = args[3], keyOut = args[4];
        KeyStore ks = KeyStore.getInstance(new File(ksPath), pass.toCharArray());
        Key key = ks.getKey(alias, pass.toCharArray());
        Certificate cert = ks.getCertificate(alias);
        if (key == null || cert == null) {
            throw new RuntimeException("Alias not found: " + alias);
        }
        try (FileOutputStream fos = new FileOutputStream(certOut)) {
            fos.write(cert.getEncoded());
        }
        try (FileOutputStream fos = new FileOutputStream(keyOut)) {
            fos.write(key.getEncoded());
        }
    }
}
""",
        encoding="utf-8",
    )
    c525.run_cmd(["java", java_src, keystore, "android", "androiddebugkey", cert_out, key_out])
    return hashlib.sha256(cert_out.read_bytes()).hexdigest()


def sha256_hex(b: bytes) -> str:
    return hashlib.sha256(b).hexdigest()


def main() -> int:
    parser = argparse.ArgumentParser(description="生成零原版代码补丁包并编译单文件 Go 转换器 .exe")
    parser.add_argument("apk", nargs="?", default=str(c525.DEFAULT_APK), help=f"原版 5.2.5 APK（默认 {c525.DEFAULT_APK}）")
    parser.add_argument("--keystore", type=Path, default=None, help="签名密钥路径（默认复用 rmmod-debug.keystore）")
    parser.add_argument("--out-dir", type=Path, default=DEFAULT_DIST, help=f"输出目录（默认 {DEFAULT_DIST}）")
    parser.add_argument("--version", default=VERSION_TAG, help=f"版本标签（默认 {VERSION_TAG}）")
    parser.add_argument("--goos", default="windows", help="目标 GOOS（默认 windows）")
    parser.add_argument("--goarch", default="amd64", help="目标 GOARCH（默认 amd64）")
    parser.add_argument("--name", default=None, help="输出可执行文件名（默认自动按平台命名）")
    args = parser.parse_args()

    t0 = time.monotonic()
    orig_apk = Path(args.apk).resolve()
    if not orig_apk.is_file():
        print(f"错误: 找不到原版 APK: {orig_apk}", file=sys.stderr)
        return 1
    if shutil.which("go") is None:
        print("错误: 缺少 go 编译器（需在 PATH 中）", file=sys.stderr)
        return 1

    c525.check_prereqs()
    keystore = c525.resolve_keystore(args.keystore)
    got_md5 = c525.file_digest(orig_apk, "md5")
    if got_md5 != c525.KNOWN_MD5:
        print(f"错误: 原版 APK MD5 不符 ({got_md5} != {c525.KNOWN_MD5})", file=sys.stderr)
        return 1

    args.out_dir.mkdir(parents=True, exist_ok=True)
    ASSETS_DIR.mkdir(parents=True, exist_ok=True)

    with tempfile.TemporaryDirectory(prefix="pack525_", dir=args.out_dir) as tmp_s:
        tmp = Path(tmp_s)
        print("=== 阶段 1/4: 运行方案 A 源码管线生成最新编译产物 ===")
        artifacts = c525.build_core_artifacts(
            orig_apk, {"opt", "mod"}, c525.DEFAULT_PKG_OPT, c525.DEFAULT_PKG_MOD, tmp / "core"
        )

        print("\n=== 阶段 2/4: 编译 bsdiffgen 并生成零原版代码 BSDIFF40 差分补丁 ===")
        bsdiffgen = tmp / ("bsdiffgen.exe" if os.name == "nt" else "bsdiffgen")
        c525.run_cmd(["go", "build", "-o", bsdiffgen, "./cmd/bsdiffgen"], cwd=CONVERTER_DIR)

        with zipfile.ZipFile(orig_apk) as zo:
            orig_c1 = zo.read("classes.dex")
            orig_c2 = zo.read("classes2.dex")

        diffs: dict[str, bytes] = {}
        expected_sha: dict[str, str] = {}

        dex_specs = [
            ("diffs/classes.dex.bsdiff", "classes.dex", orig_c1, artifacts["classes1_dex"]),
            ("diffs/classes2_mod.dex.bsdiff", "classes2_mod.dex", orig_c2, artifacts["classes2_mod_dex"]),
            ("diffs/classes2_opt.dex.bsdiff", "classes2_opt.dex", artifacts["classes2_mod_dex"], artifacts["classes2_opt_dex"]),
        ]
        for key, sha_key, old_b, new_b in dex_specs:
            t_d = time.monotonic()
            patch = make_bsdiff40(bsdiffgen, old_b, new_b, tmp, sha_key)
            diffs[key] = patch
            expected_sha[sha_key] = sha256_hex(new_b)
            print(f"  [DIFF] {sha_key:18s}: {len(patch) / 1024:7.1f} KB ({time.monotonic() - t_d:.2f}s, 反向校验通过)")

        patched_js_list = sorted(artifacts["patched_js_map"].keys())
        for rel in patched_js_list:
            old_js = artifacts["decrypted_orig_js"][rel]
            new_js = artifacts["patched_js_map"][rel]
            patch = make_bsdiff40(bsdiffgen, old_js, new_js, tmp, rel)
            diffs["diffs/js/" + rel + ".bsdiff"] = patch
            expected_sha["www/" + rel] = sha256_hex(new_js)
            print(f"  [DIFF] {rel:35s}: {len(patch) / 1024:5.1f} KB (反向校验通过)")

        print("\n=== 阶段 3/4: 导出签名证书并打包 patch525.bin ===")
        cert_der = ASSETS_DIR / "sign_cert.der"
        key_der = ASSETS_DIR / "sign_key.der"
        cert_sha = export_keystore_der(keystore, cert_der, key_der, tmp)
        print(f"  签名证书 SHA-256: {cert_sha}")

        manifest = {
            "version": args.version,
            "orig_md5": c525.KNOWN_MD5,
            "orig_package": c525.ORIG_PACKAGE,
            "pkg_opt": c525.DEFAULT_PKG_OPT,
            "pkg_mod": c525.DEFAULT_PKG_MOD,
            "expected_sha256": expected_sha,
            "patched_js": patched_js_list,
        }

        bundle_path = ASSETS_DIR / "patch525.bin"
        with zipfile.ZipFile(bundle_path, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as zb:
            zb.writestr("manifest.json", json.dumps(manifest, ensure_ascii=False, indent=2).encode("utf-8"))
            res_map = json.loads((c525.GAME / "tools" / "decrypt" / "resource-map.json").read_text("utf-8"))
            res_map_clean = {k: v for k, v in res_map.items() if not v.startswith("_unknown/")}
            zb.writestr("resource-map.json", json.dumps(res_map_clean, ensure_ascii=False).encode("utf-8"))
            zb.writestr("manifest/AndroidManifest.xml", artifacts["base_manifest"])
            zb.writestr("dex/classes3_opt.dex", artifacts["classes3_opt_dex"])
            zb.writestr("dex/classes3_mod.dex", artifacts["classes3_mod_dex"])
            zb.writestr("www/index_opt.html", artifacts["index_opt"])
            zb.writestr("www/index_mod.html", artifacts["index_mod"])

            # 已用 bzip2 压缩的 BSDIFF40 补丁以 STORED 写入外层 zip，避免双重压缩浪费
            for k, v in sorted(diffs.items()):
                zb.writestr(k, v, compress_type=zipfile.ZIP_STORED)

            for k, v in sorted(artifacts["mod_www_common"].items()):
                rel = k.removeprefix("assets/www/mod/")
                zb.writestr("www/mod_common/" + rel, v)
            for k, v in sorted(artifacts["mod_www_extra"].items()):
                rel = k.removeprefix("assets/www/mod/")
                zb.writestr("www/mod_extra/" + rel, v)

        print(f"  patch525.bin 大小: {bundle_path.stat().st_size / 1024 / 1024:.2f} MB")

        print(f"\n=== 阶段 4/4: 编译 Go 单文件转换器 ({args.goos}/{args.goarch}) ===")
        if args.name:
            out_name = args.name
        elif args.goos == "windows":
            out_name = f"再刷一把525转换器_{args.version}.exe"
        else:
            out_name = f"playagain525-converter-{args.version}-{args.goos}-{args.goarch}"
        out_bin = args.out_dir / out_name

        env = os.environ.copy()
        env["GOOS"] = args.goos
        env["GOARCH"] = args.goarch
        env["CGO_ENABLED"] = "0"
        res = subprocess.run(
            ["go", "build", "-tags", "embed_assets", "-trimpath", "-ldflags=-s -w", "-o", str(out_bin), "."],
            cwd=str(CONVERTER_DIR),
            env=env,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
        )
        if res.returncode != 0:
            print(res.stdout.decode("utf-8", errors="replace"), file=sys.stderr)
            raise RuntimeError("go build 编译失败")

        print(
            f"\n[OK] 单文件转换器构建完成！\n"
            f"     文件: {out_bin}\n"
            f"     大小: {out_bin.stat().st_size / 1024 / 1024:.2f} MB\n"
            f"     SHA-256: {c525.file_digest(out_bin, 'sha256')}\n"
            f"     内嵌证书 SHA-256: {cert_sha}\n"
            f"     总耗时: {time.monotonic() - t0:.1f}s"
        )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
