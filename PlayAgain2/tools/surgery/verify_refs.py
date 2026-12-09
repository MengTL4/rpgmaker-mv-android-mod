# -*- coding: utf-8 -*-
"""PlayAgain2 剥离后零引用复查：找出“存活类仍引用已删类”的悬空引用（运行期 NoClassDefFoundError /
VerifyError 隐患），并按可达性分级。

两种输入都支持（--decode）：
  * 原始 apktool 解码目录（未覆盖补丁、未剥离）：脚本在内存里模拟 build 的 [3/8] 覆盖 patches/ 与
    [4/8] strip-sdk.txt 删除（每个非注释行是相对解码根的 glob，命中即 rm -rf，同 tools/lib/common.sh
    的 strip_sdk()），不改动磁盘。
  * 已经“覆盖 + 剥离”过的 stage（如 build/work-decode）：被删的文件已不在树里，必须用 --orig 给出
    原始解码目录，脚本才知道哪些类型被删了；不给 --orig 时只能报“树内未定义”的引用（见下）。

“已删类型” = 剥离前定义过（--decode 树 + 补丁层 + --orig）、剥离后不再有任何 dex 定义的类型。
目录、单文件、glob 三种删除行一视同仁——旧版只把目录行换算成类型前缀，按文件/glob 删的类
（rpgplugin/l*、ce/f1、ce/n1、n1/n0* ...）引用了也查不出来。同名类型若另一个 dex 里还有就不算删除。

分级（从 AndroidManifest 组件、res/ XML 里的类名、META-INF/services 出发，沿类型引用与
const-string 里的点分类名做可达性闭包）：
  FATAL  可达的存活类引用了已删类型：类一加载就会崩。退出码 1。
  孤儿   引用了已删类型、但静态不可达：现在不崩，属隐患，建议加进 strip-sdk.txt 一并删除。
另外列出“树内未定义、也不是平台/MOD 类”的引用作参考（R8 留下的可选依赖本来就有一些，不算失败）。

用法:
  python verify_refs.py [--decode DIR] [--orig DIR] [--patches DIR] [--strip FILE] [--no-overlay]
  默认 --decode = PlayAgain2/decode，--patches = PlayAgain2/patches，--strip = <patches>/strip-sdk.txt。
退出码: 0 无 FATAL（孤儿只警告）；1 有 FATAL；2 参数/路径错误。
"""
import argparse
import os
import re
import sys
from collections import defaultdict, deque
from fnmatch import fnmatchcase
from pathlib import Path

try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
except Exception:
    pass

GAME = Path(__file__).resolve().parents[2]  # PlayAgain2/
DEX = re.compile(r"^smali(_classes\d+)?/")
TYPE = re.compile(r"(?<!\.)L([\w/$\-]+);")  # 排除泛型签名里的 ".Inner;" 被误读成类型
CONST_STR = re.compile(r'const-string(?:/jumbo)? [vp]\d+, "([^"]*)"')
DOTTED = re.compile(r"[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)+")
# 平台/运行时提供的类型，树里没有定义是正常的；com/rmmod 是 MOD 自己的 Java，构建时另编成 dex 放入
EXTERNAL = ("android/", "java/", "javax/", "dalvik/", "org/json/", "org/w3c/", "org/xml/",
            "org/xmlpull/", "org/apache/http/", "com/android/", "sun/", "libcore/", "junit/",
            "com/rmmod/")


def die(msg):
    sys.stderr.write(msg + "\n")
    sys.exit(2)


def walk_smali(root):
    """{相对路径: 绝对路径}，只收 smali*/ 下的 .smali。"""
    out = {}
    if not root or not os.path.isdir(root):
        return out
    for top in os.listdir(root):
        if not DEX.match(top + "/"):
            continue
        for dirpath, _, files in os.walk(os.path.join(root, top)):
            for name in files:
                if name.endswith(".smali"):
                    full = os.path.join(dirpath, name)
                    out[os.path.relpath(full, root).replace("\\", "/")] = full
    return out


CLASS_LINE = re.compile(r"^\.class [^\n]*?L([^;\s]+);", re.M)


def type_of(rel, full):
    """类型以文件里的 .class 行为准：在大小写不敏感的文件系统上 apktool 会把撞名目录改名
    （如 smali/o.1/l.smali 实际定义 Lo/l;），按路径推导会认错类型。"""
    try:
        with open(full, encoding="utf-8", errors="replace") as f:
            m = CLASS_LINE.search(f.read(4096))
        if m:
            return m.group(1)
    except OSError:
        pass
    m = DEX.match(rel)
    return rel[m.end():-len(".smali")] if m else None


def load_rules(path):
    rules = []
    with open(path, encoding="utf-8") as f:
        for ln in f:
            ln = ln.rstrip("\r\n")
            if ln and not ln.startswith("#"):
                rules.append(ln.strip("/").split("/"))
    return rules


def stripped(rel, rules):
    """与 bash 的 `for p in "$stage"/$line; do rm -rf "$p"` 等价：规则逐段 glob 匹配路径前缀
    （每段内匹配，* 不跨 /），命中的是目录则整棵删除。大小写敏感，同 bash 默认。"""
    parts = rel.split("/")
    for r in rules:
        if len(r) <= len(parts) and all(fnmatchcase(parts[i], r[i]) for i in range(len(r))):
            return True
    return False


def manifest_names(path, package):
    names = set()
    if not os.path.isfile(path):
        return names
    txt = open(path, encoding="utf-8", errors="replace").read()
    for m in re.finditer(r'android:(?:name|value|targetActivity)="([^"]+)"', txt):
        v = m.group(1)
        if v.startswith("."):
            v = package + v
        names.add(v)
    return names


def dotted_in_files(paths):
    out = set()
    for p in paths:
        try:
            out.update(DOTTED.findall(open(p, encoding="utf-8", errors="replace").read()))
        except OSError:
            pass
    return out


def main():
    ap = argparse.ArgumentParser(description="PlayAgain2 剥离后零引用复查",
                                 formatter_class=argparse.RawDescriptionHelpFormatter,
                                 epilog=__doc__.split("\n\n", 1)[1])
    ap.add_argument("--decode", default=str(GAME / "decode"), help="原始解码目录或已覆盖+剥离的 stage")
    ap.add_argument("--orig", help="原始 apktool 解码目录（--decode 是 stage 时必须给，才能知道删了什么）")
    ap.add_argument("--patches", default=str(GAME / "patches"))
    ap.add_argument("--strip", help="剥离清单，默认 <patches>/strip-sdk.txt")
    ap.add_argument("--no-overlay", action="store_true", help="不叠加 patches/ 的 smali（树已含补丁时可省时间）")
    ap.add_argument("--show", type=int, default=60, help="每类最多列出多少条")
    args = ap.parse_args()

    dec = os.path.abspath(args.decode)
    if not os.path.isdir(dec):
        die("--decode 目录不存在: %s" % dec)
    strip_path = args.strip or os.path.join(args.patches, "strip-sdk.txt")
    if not os.path.isfile(strip_path):
        die("剥离清单不存在: %s" % strip_path)
    rules = load_rules(strip_path)

    tree = walk_smali(dec)
    overlay = {} if args.no_overlay else walk_smali(args.patches)
    orig = walk_smali(os.path.abspath(args.orig)) if args.orig else {}
    if args.orig and not orig:
        die("--orig 下没有 smali: %s" % args.orig)

    # 1) 覆盖后再剥离：补丁层先于 strip 拷入（同 build 顺序），所以补丁文件也可能被删
    merged = dict(tree)
    merged.update(overlay)
    merged_type = dict((rel, type_of(rel, full)) for rel, full in merged.items())
    survivors = {}  # type -> 源文件
    survivor_rel = {}
    for rel, full in merged.items():
        if stripped(rel, rules):
            continue
        t = merged_type[rel]
        survivors[t] = full
        survivor_rel[t] = rel

    before = set(merged_type.values()) | set(type_of(r, f) for r, f in orig.items())
    deleted = before - set(survivors)

    # 2) 扫描存活类：类型引用 + const-string 里的点分类名（反射加载的常见写法）
    refs = {}
    bad = defaultdict(set)      # 存活类 -> 引用到的已删类型
    unresolved = defaultdict(set)
    for t, full in survivors.items():
        txt = open(full, encoding="utf-8", errors="replace").read()
        rs = set(TYPE.findall(txt))
        # 字符串里的点分名只在确实对上树内类型时才算引用，否则普通文案（"android.intent.x"）会刷屏
        strs = set(x.replace(".", "/") for x in CONST_STR.findall(txt) if DOTTED.fullmatch(x))
        rs.discard(t)
        refs[t] = rs | set(x for x in strs if x in survivors)
        for r in rs | (strs & deleted):
            if r in survivors:
                continue
            if r in deleted:
                bad[t].add(r)
            elif "/" in r and not r.startswith(EXTERNAL):
                # 无包名的多半是 Signature 注解被拆开的片段（"LoadTask;"），不是真类型
                unresolved[r].add(t)

    # 3) 可达性根：Manifest（覆盖后的）、res 下的 XML、META-INF/services
    man = os.path.join(args.patches, "AndroidManifest.xml")
    if args.no_overlay or not os.path.isfile(man):
        man = os.path.join(dec, "AndroidManifest.xml")
    pkg_m = re.search(r'package="([^"]+)"', open(man, encoding="utf-8", errors="replace").read()) \
        if os.path.isfile(man) else None
    root_names = manifest_names(man, pkg_m.group(1) if pkg_m else "")
    xml_files = []
    res = os.path.join(dec, "res")
    if os.path.isdir(res):
        for d in os.listdir(res):
            if d.split("-")[0] in ("layout", "xml", "menu", "navigation", "transition"):
                xml_files += [os.path.join(res, d, f) for f in os.listdir(os.path.join(res, d))]
    for sub in ("unknown/META-INF/services", "original/META-INF/services"):
        sd = os.path.join(dec, sub)
        if os.path.isdir(sd):
            xml_files += [os.path.join(sd, f) for f in os.listdir(sd)]
    root_names |= dotted_in_files(xml_files)
    roots = [n.replace(".", "/") for n in root_names]
    roots = [r for r in roots if r in survivors]
    manifest_dead = sorted(n for n in manifest_names(man, pkg_m.group(1) if pkg_m else "")
                           if n.replace(".", "/") in deleted)

    reach = set(roots)
    q = deque(roots)
    while q:
        t = q.popleft()
        for r in refs.get(t, ()):
            if r in survivors and r not in reach:
                reach.add(r)
                q.append(r)

    fatal = sorted(t for t in bad if t in reach)
    orphans = sorted(t for t in bad if t not in reach)

    # 4) 报告
    print("树: %s%s" % (dec, "（+ --orig %s）" % args.orig if args.orig else ""))
    print("存活 smali: %d  已删类型: %d  可达根: %d  可达类: %d" % (len(survivors), len(deleted), len(roots), len(reach)))
    if not deleted:
        print("注意：没有识别出任何已删类型。--decode 若是已剥离的 stage，请加 --orig <原始解码目录>。")
    print("引用已删类型的存活类: %d（FATAL %d，孤儿 %d）" % (len(bad), len(fatal), len(orphans)))
    for n in manifest_dead:
        print("  ! Manifest 组件指向已删类: %s" % n)
    if fatal:
        print("\nFATAL（可达，加载即崩）:")
        for t in fatal[:args.show]:
            print("  ! %s -> %s" % (survivor_rel[t], ", ".join(sorted(bad[t]))))
    if orphans:
        print("\n孤儿（静态不可达，建议加入 strip-sdk.txt）:")
        for t in orphans[:args.show]:
            print("  - %s -> %s" % (survivor_rel[t], ", ".join(sorted(bad[t]))))
        if len(orphans) > args.show:
            print("  ...（共 %d）" % len(orphans))
    pk = defaultdict(int)
    for r in unresolved:
        pk[r.rsplit("/", 1)[0]] += 1
    print("\n树内未定义、非平台/MOD 的引用（参考，不计失败）: %d 个类型" % len(unresolved))
    for p, n in sorted(pk.items(), key=lambda x: -x[1])[:15]:
        print("  %5d  %s/" % (n, p))
    sys.exit(1 if fatal or manifest_dead else 0)


if __name__ == "__main__":
    main()
