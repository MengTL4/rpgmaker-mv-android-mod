"""Build a separate, menu-free Android app from the reviewed R33 release."""
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile
import zipfile

from build_perf525 import OUT, ROOT, replace_once

SOURCE = OUT / "R33/再刷一把.apk"
SOURCE_SHA = "e3fe48b3f75a0d57ecbabf7fd881a475f9fb23b833e094e8cfe7bcc56653f8e6"
TARGET = OUT / "R33-NoMenu/再刷一把_无菜单版.apk"
PACKAGE = "com.hjgzs.p525"
INDEX = "assets/www/index.html"
ASSETS = "assets/www/mod/"
REMOVED = {ASSETS + n for n in ("rmmod.js", "rmmod-ui.js", "rmmod-ui.css",
                                "vendor/vue.global.prod.js", "vendor/naive-ui.prod.js")}
SIGNED = re.compile(r"^META-INF/[^/]+\.(?:RSA|DSA|EC|MF|SF)$", re.I)
ACTIVITY = "com/qihoo/rpgplugin/MainActivity.smali"
ATTACH = "    invoke-static {p0}, Lcom/rmmod/FrameRate525;->attach(Landroid/app/Activity;)V"


def sha(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def remove_bridge(code):
    # Only replace the MOD install block following the game's HWGOEA interface.
    start = '    const-string v2, "HWGOEA"'
    show = "    invoke-static {p0}, Lcom/rmmod/ModFloatingWindow;->show(Landroid/app/Activity;)V"
    hide = "    invoke-static {}, Lcom/rmmod/ModFloatingWindow;->hide()V"
    bridge = "    new-instance v1, Lcom/rmmod/ModBridge;"
    if any(code.count(s) != 1 for s in [start, show, hide, bridge]):
        raise ValueError("Unexpected main activity in R33")
    first = code.index(bridge, code.index(start))
    end = code.index(show, first) + len(show)
    block = code[first:end]
    if ('const-string v2, "MOD"' not in block or block.count("->addJavascriptInterface(") != 1
            or ".end method" in block or len(block) > 600):
        raise ValueError("Unexpected menu bridge")
    code = (code[:first] + ATTACH + code[end:]).replace(hide, "")
    if code.count(ATTACH) != 1 or "Lcom/rmmod/Mod" in code or 'v2, "MOD"' in code:
        raise ValueError("Native menu reference remains")
    return code


def native(source, stage):
    # Process just the two affected dex files. Preserve FrameRate525 from R33.
    seed, decoded, built = stage/"seed.apk", stage/"decoded", stage/"native.apk"
    jar = ["java", "-jar", ROOT/"tools/apktool.jar"]
    with zipfile.ZipFile(seed, "w") as z:
        z.writestr("AndroidManifest.xml", source.read("AndroidManifest.xml"))
        z.writestr("classes.dex", source.read("classes2.dex"))
        z.writestr("classes2.dex", source.read("classes3.dex"))
    subprocess.run([*jar, "d", "-r", seed, "-o", decoded], check=True)
    activity = decoded / "smali" / ACTIVITY
    activity.write_text(remove_bridge(activity.read_text("utf8")), "utf8")
    helper = decoded / "smali_classes2/com/rmmod"
    for path in helper.glob("*.smali"):
        if re.fullmatch(r"ModBridge|ModFloatingWindow(?:\$\d+)?", path.stem):
            path.unlink()
    if {p.name for p in (decoded/"smali_classes2").rglob("*.smali")} != {
            "FrameRate525.smali", "FrameRate525$1.smali"}:
        raise ValueError("Unexpected display helper contents")
    subprocess.run([*jar, "b", decoded, "-o", built], check=True)
    with zipfile.ZipFile(built) as z:
        return {"classes2.dex": z.read("classes.dex"), "classes3.dex": z.read("classes2.dex")}


def entries(z):
    return {n for n in z.namelist() if not SIGNED.fullmatch(n)}


def verify(apk):
    with zipfile.ZipFile(SOURCE) as src, zipfile.ZipFile(apk) as z:
        files = entries(z)
        removed = REMOVED | ({ASSETS + "pets525.js"} & entries(src))
        if files != entries(src) - removed or len(set(z.namelist())) != len(z.namelist()):
            raise ValueError("Unexpected release file list")
        changed = {n for n in files if src.read(n) != z.read(n)}
        if changed != {INDEX, "classes2.dex", "classes3.dex", "resources.arsc", "AndroidManifest.xml"}:
            raise ValueError(f"Unexpected APK differences: {changed}")
        for name in ["AndroidManifest.xml", "resources.arsc"]:
            if z.read(name) != replace_once(src.read(name), "com.hjgzs.z525", PACKAGE, "utf-16le"):
                raise ValueError("Package or launcher label mismatch")
        html = z.read(INDEX)
        scripts = sorted(n for n in files if n.startswith(ASSETS + "perf525") and n.endswith(".js"))
        if (len(scripts) != 16 or b"rmmod" in html.lower()
                or any(html.count(n.removeprefix("assets/www/").encode()) != 1 for n in scripts)):
            raise ValueError("Unexpected game script list")
        for name in ("classes.dex", "classes2.dex", "classes3.dex"):
            dex = z.read(name)
            if b"ModFloatingWindow" in dex or b"ModBridge" in dex or b"__RMMOD" in dex:
                raise ValueError(f"Native menu present in {name}")
        if (b"Lcom/rmmod/FrameRate525;" not in z.read("classes2.dex")
                or b"PA525Display" not in z.read("classes3.dex")
                or b"HWGOEA" not in z.read("classes2.dex")):
            raise ValueError("Missing display or save interface")
    return dict(package=PACKAGE, source=SOURCE_SHA, sha256=sha(apk), unchanged=len(files)-len(changed),
                changed=sorted(changed), removed=sorted(removed), perf_scripts=len(scripts))


def build():
    if sha(SOURCE) != SOURCE_SHA:
        raise ValueError("Expected the reviewed R33 package with the original launcher name")
    TARGET.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=OUT) as tmp, zipfile.ZipFile(SOURCE) as source:
        stage = Path(tmp)
        apk = stage / TARGET.name
        changes = native(source, stage)
        for name in ("AndroidManifest.xml", "resources.arsc"):
            changes[name] = replace_once(source.read(name), "com.hjgzs.z525", PACKAGE, "utf-16le")
        tag = b'<script src="mod/rmmod.js"></script>'
        html = source.read(INDEX)
        if html.count(tag) != 1 or not REMOVED <= entries(source):
            raise ValueError("Unexpected menu files in source")
        changes[INDEX] = html.replace(tag, b"")
        pet = ASSETS + "pets525.js"
        if pet in entries(source):
            changes[INDEX] = changes[INDEX].replace(b'<script src="mod/pets525.js"></script>', b"")
        with zipfile.ZipFile(apk, "w", compresslevel=1) as z:
            for item in source.infolist():
                name = item.filename
                if name in REMOVED or name == pet or SIGNED.fullmatch(name):
                    continue
                data = changes[name] if name in changes else source.read(item)
                z.writestr(name, data, compress_type=item.compress_type)
        key = os.environ.get("RMMOD_KEYSTORE", ROOT/"tools/keystore/rmmod-debug.keystore")
        result = subprocess.run(["java", "-jar", ROOT/"tools/uber-apk-signer.jar", "-a", apk,
                                 "--ksDebug", key, "--overwrite"], stdout=subprocess.PIPE,
                                stderr=subprocess.STDOUT)
        log = result.stdout
        (TARGET.parent/"sign.log").write_bytes(log)
        if result.returncode or b"signature verified" not in log or b"zipalign verified" not in log or b"[ERROR]" in log:
            raise RuntimeError(f"See {TARGET.parent/'sign.log'}")
        report = verify(apk)
        apk.replace(TARGET)
        sig = apk.with_suffix(".apk.idsig")
        if sig.exists():
            sig.replace(TARGET.with_suffix(".apk.idsig"))
        (TARGET.parent/"verified.json").write_text(json.dumps(report, indent=2), "utf8")
        print(TARGET, report, flush=True)


if __name__ == "__main__":
    build()
