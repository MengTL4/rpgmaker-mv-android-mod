"""Build a side-by-side 5.2.5 APK from the existing, readable MOD package."""
import argparse
import os
import shutil
from pathlib import Path
import subprocess
import tempfile
import zipfile

GAME = Path(__file__).resolve().parents[2]
ROOT = GAME.parent
OUT = GAME / "build/perf525"


def game_manifest(source):
    # Recompile the launch manifest so Android can apply its per-game display policy.
    # Reuse only when all resource IDs match the readable base package exactly.
    cache = GAME / "build/cache-4563cf23eb1a57af7730b858efc8b612"
    with tempfile.TemporaryDirectory(dir=OUT) as tmp:
        stage = Path(tmp)
        shutil.copyfile(GAME / "patches/AndroidManifest.xml", stage / "AndroidManifest.xml")
        if cache.is_dir():
            shutil.copyfile(cache / "apktool.yml", stage / "apktool.yml")
            shutil.copytree(cache / "res", stage / "res")
        else:
            subprocess.run(["java", "-jar", ROOT / "tools/apktool.jar", "d", "-s", "-f",
                            GAME / "build/PlayAgain-mod.apk", "-o", stage / "decoded"], check=True)
            shutil.copyfile(stage / "decoded/apktool.yml", stage / "apktool.yml")
            shutil.copytree(stage / "decoded/res", stage / "res")
        target = stage / "manifest.apk"
        subprocess.run(["java", "-jar", ROOT / "tools/apktool.jar", "b", stage, "-o", target], check=True)
        with zipfile.ZipFile(target) as compiled:
            if compiled.read("resources.arsc") != source.read("resources.arsc"):
                raise ValueError("5.2.5 manifest resources do not match the base APK")
            return compiled.read("AndroidManifest.xml")


def frame_dex():
    # The side-by-side build keeps the existing activity bytecode. Attach the
    # same window helper from the MOD entry point in a private staging copy.
    sdk = ROOT / "tools/sdk/android-12/android.jar"
    shared = ROOT / "shared/mod/java/com/rmmod"
    with tempfile.TemporaryDirectory(dir=OUT) as tmp:
        stage = Path(tmp)
        floating = stage / "ModFloatingWindow.java"
        src = (shared / floating.name).read_text(encoding="utf8")
        anchor = "instance.attach();"
        if src.count(anchor) != 1:
            raise ValueError("Unexpected floating window entry")
        floating.write_text(src.replace(anchor, anchor + "\n        FrameRate525.attach(act);"), encoding="utf8")
        subprocess.run(["javac", "-encoding", "UTF-8", "-source", "8", "-target", "8",
                        "-bootclasspath", sdk, "-d", stage, floating, shared / "ModBridge.java",
                        GAME / "mod/java/com/rmmod/FrameRate525.java"], check=True)
        subprocess.run(["java", "-cp", ROOT / "tools/r8.jar", "com.android.tools.r8.D8",
                        "--release", "--lib", sdk, "--output", stage, *stage.rglob("*.class")], check=True)
        return (stage / "classes.dex").read_bytes()


def replace_once(data, before, after, encoding):
    old, new = before.encode(encoding), after.encode(encoding)
    if len(old) != len(new) or data.count(old) != 1:
        raise ValueError("Unexpected 5.2.5 resources: " + before)
    return data.replace(old, new)


def build(baseline):
    OUT.mkdir(exist_ok=True, parents=True)
    # Preserve the pinned R33 base used by both release builders.
    target = OUT / ("baseline.apk" if baseline else "R35-full/再刷一把.apk")
    target.parent.mkdir(exist_ok=True, parents=True)
    www = "assets/www/"
    changes = {www + "mod/" + name: (ROOT / "shared/mod/www/mod" / name).read_bytes()
               for name in ("rmmod.js", "rmmod-ui.js", "rmmod-ui.css")}
    html = (GAME / "patches/assets/www/index.html").read_bytes()
    changes[www + "mod/pets525.js"] = (GAME / "mod/www/mod/pets525.js").read_bytes()
    scripts = ("mod/perf525.js", "mod/perf525-resources.js", "mod/perf525-simulation.js",
               "mod/perf525-frame.js", "mod/perf525-transition.js", "mod/perf525-ui.js",
               "mod/perf525-loot.js", "mod/perf525-entry.js", "mod/perf525-skills.js",
               "mod/perf525-read.js", "mod/perf525-save.js", "mod/perf525-hot.js",
               "mod/perf525-snap.js", "mod/perf525-paint.js", "mod/perf525-atlas.js",
               "mod/perf525-canvas.js")
    for script in scripts:
        tag = f'<script src="{script}"></script>'.encode()
        if html.count(tag) != 1:
            raise ValueError("Missing performance script " + script)
        if baseline:
            html = html.replace(tag, b'')
        else:
            changes[www + script] = (GAME / "mod/www" / script).read_bytes()
    changes[www + "index.html"] = html
    with zipfile.ZipFile(GAME / "build/PlayAgain-mod.apk") as source:
        if www + "js/plugins/Star_SaveReWrite.js" not in source.namelist():
            raise ValueError("Expected readable 5.2.5 MOD")
        if not baseline:
            dex = source.read("classes3.dex")
            if b"Lcom/rmmod/ModFloatingWindow;" not in dex or len(dex) > 32768:
                raise ValueError("Expected a dedicated MOD dex")
            changes["classes3.dex"] = frame_dex()
        for script,patch in [('plugins/Star_EnemyRace','race525'),('plugins/dsPassiveSkill','cost525'),
                             ('plugins/Star_SkilsShare','share525'),('plugins/YEP_X_SkillCooldowns','cooldown525'),
                             ('rpg_core','align525')]:
            path = www + f"js/{script}.js"
            cmd = ["node", GAME / f"tools/patch/{patch}.cjs", "-"]
            if baseline:
                cmd.append("--baseline")
            changes[path] = subprocess.run(cmd, input=source.read(path), stdout=subprocess.PIPE, check=True).stdout
        for name in ("AndroidManifest.xml", "resources.arsc"):
            data = game_manifest(source) if name == "AndroidManifest.xml" and not baseline else source.read(name)
            changes[name] = replace_once(data, "com.hjgzs.zsyb", "com.hjgzs.z525", "utf-16le")
        # Keep the original launcher label for the player build. The separate
        # package ID above preserves upgrades and the independent save folder.
        if baseline:
            changes["resources.arsc"] = replace_once(changes["resources.arsc"], "再刷一把", "再刷优化", "utf8")
        with zipfile.ZipFile(target, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=1) as dest:
            for item in source.infolist():
                name = item.filename
                if name.removeprefix(www) in scripts or (name.startswith("META-INF/") and
                        name.upper().endswith((".RSA", ".DSA", ".EC", ".MF", ".SF"))):
                    continue
                data = changes.pop(name) if name in changes else source.read(item)
                dest.writestr(name, data, compress_type=item.compress_type)
            for name, data in changes.items():
                dest.writestr(name, data)
    key = os.environ.get("RMMOD_KEYSTORE", ROOT / "tools/keystore/rmmod-debug.keystore")
    log = subprocess.run(["java", "-jar", ROOT / "tools/uber-apk-signer.jar", "-a", target,
                          "--ksDebug", key, "--overwrite"], stdout=subprocess.PIPE,
                         stderr=subprocess.STDOUT, check=True).stdout
    (target.parent / "sign.log").write_bytes(log)
    if b"signature verified" not in log or b"zipalign verified" not in log or b"[ERROR]" in log:
        raise RuntimeError(f"Check {target.parent / 'sign.log'}")
    print(target)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--baseline", action="store_true")
    build(parser.parse_args().baseline)
