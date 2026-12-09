# -*- coding: utf-8 -*-
"""解码 javascript-obfuscator 的字符串数组，输出 {调用索引: 字符串} 对照表。

用法: python deobf_strings.py <混淆后的.js> [--no-node]
输出写到 <输入>.strings.txt，每行 `[0x1f3] 字符串`，索引与代码里 `_0xabcd(0x1f3)` 的实参一致
（注意 v4 还会套一层 `_0x5031f5(a,b,c,d) -> _0x4c89(c-0x29b, a)` 的包装函数，包装里的算术要自己代入）。

为什么要借 node：数组元素在代码里的真实索引由两件事决定——
  1) 旋转 IIFE：反复 push(shift())，直到一串 parseInt(_0x(..))... 的值等于目标常量；
  2) 解码函数开头的 `_0x = _0x - 偏移`。
只看字符串本身猜不出旋转量（每个字符串单独解码，可读率与位置无关），所以 node 可用时
直接把「字符串数组 + 解码函数 + 旋转 IIFE」三段原样放进 vm 沙箱，让它自己转完再导出。
node 不可用或截取失败时退回 Python 解码，并**明确标注索引不可信**。
"""
import argparse
import json
import re
import subprocess
import sys
import urllib.parse

try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
except Exception:
    pass

ALPHA = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789+/="


def dec(s):
    """混淆器 base64 模式的解码：自定义字母表(小写在前) base64 → 字节 → 逐字节 %XX → decodeURIComponent。
    JS 实现对**每个**字节都拼 %XX，所以这里也一律转义：若保留可打印字节，原文里的字面量
    "%41" 会被 unquote 误解成 "A"。"""
    try:
        b = bytearray()
        bits = 0
        acc = 0
        for ch in s:
            if ch == "=":
                break
            i = ALPHA.index(ch)
            if i >= 64:
                return None
            acc = (acc << 6) | i
            bits += 6
            if bits >= 8:
                bits -= 8
                b.append((acc >> bits) & 0xFF)
        esc = "".join("%%%02x" % c for c in b)
        return urllib.parse.unquote(esc, errors="strict")
    except Exception:
        return None


# ------------------------------------------------------------------ 源码截取（按括号配对）
def skip_string(src, i):
    """i 指向引号，返回字符串结束后的位置。"""
    q = src[i]
    i += 1
    while i < len(src):
        c = src[i]
        if c == "\\":
            i += 2
            continue
        if c == q:
            return i + 1
        i += 1
    return i


def match_close(src, i):
    """i 指向 ( [ {，返回配对闭括号之后的位置；跳过字符串与注释。
    混淆器前导代码里没有含括号/引号的正则字面量（base64 解码器只有 /=+$/），所以不处理正则。"""
    pairs = {"(": ")", "[": "]", "{": "}"}
    stack = []
    n = len(src)
    while i < n:
        c = src[i]
        if c in "'\"`":
            i = skip_string(src, i)
            continue
        if src.startswith("//", i):
            j = src.find("\n", i)
            i = n if j < 0 else j
            continue
        if src.startswith("/*", i):
            j = src.find("*/", i + 2)
            i = n if j < 0 else j + 2
            continue
        if c in pairs:
            stack.append(pairs[c])
        elif c in ")]}":
            if not stack or stack.pop() != c:
                return -1
            if not stack:
                return i + 1
        i += 1
    return -1


def extract_prelude(src):
    """返回 (js 代码, 数组持有者名, 解码函数名, 偏移表达式)；截取失败返回 None。
    兼容两种产物：v4 `function _0xA(){const _0x=[...];...}` 与旧版 `var _0xA=[...];`。"""
    m = re.search(r"function (_0x[0-9a-f]+)\(\)\{(?:const|var|let) _0x[0-9a-f]+=\[", src)
    if m:
        holder = m.group(1)
        end = match_close(src, src.index("{", m.start()))
        if end < 0:
            return None
        holder_code = src[m.start():end]
    else:
        m = re.search(r"(?:var|const|let) (_0x[0-9a-f]+)\s*=\s*\[", src)
        if not m:
            return None
        holder = m.group(1)
        end = match_close(src, m.end() - 1)
        if end < 0:
            return None
        holder_code = src[m.start():end] + ";"

    # 解码函数：第一个引用了 holder 且带 “_0x=_0x-偏移” 的函数
    dm = re.search(r"function (_0x[0-9a-f]+)\(_0x[0-9a-f]+,\s*_0x[0-9a-f]+\)\{(?:const|var|let) _0x[0-9a-f]+=" + holder + r"\(\);", src)
    if dm:
        decoder = dm.group(1)
        end = match_close(src, src.index("{", dm.start()))
        decoder_code = src[dm.start():end] if end > 0 else None
    else:
        dm = re.search(r"var (_0x[0-9a-f]+)\s*=\s*function\s*\(_0x[0-9a-f]+,\s*_0x[0-9a-f]+\)\s*\{", src)
        if not dm:
            return None
        decoder = dm.group(1)
        end = match_close(src, dm.end() - 1)
        decoder_code = src[dm.start():end] + ";" if end > 0 else None
    if not decoder_code:
        return None
    om = re.search(r"(_0x[0-9a-f]+)=\1-(\([-+*/0-9a-fx]+\)|[-+*/0-9a-fx]+)[;,]", decoder_code)
    off_expr = om.group(2) if om else "0"

    # 旋转 IIFE：`function(_0xa,_0xb){...}(HOLDER, 常量)`，找函数体恰好在 `}(HOLDER,` 处闭合的那个 function
    rot_code = ""
    cm = re.search(r"\}\(\s*" + holder + r"\s*,", src)
    if cm:
        call_end = match_close(src, cm.start() + 1)
        for fm in reversed(list(re.finditer(r"function\s*\(", src[:cm.start()]))):
            body = src.index("{", fm.end())
            if match_close(src, body) == cm.start() + 1:
                rot_code = "(" + src[fm.start():cm.start() + 1] + ")" + src[cm.start() + 1:call_end] + ";"
                break
    return holder_code + "\n" + decoder_code + "\n" + rot_code, holder, decoder, off_expr, bool(rot_code)


NODE_DRIVER = r"""
const vm = require('vm');
const job = JSON.parse(require('fs').readFileSync(0, 'utf8'));
const code = job.code + `
;(function(){ var h = ${job.holder}, n = (typeof h === 'function' ? h() : h).length, off = (${job.off}), out = [];
  for (var i = off; i < off + n; i++) { try { out.push([i, ${job.decoder}(i)]); } catch (e) { out.push([i, null]); } }
  return JSON.stringify(out); })()`;
/* 旋转 IIFE 是 while(true) 直到校验和命中：截取错了会死循环，必须限时 */
process.stdout.write(vm.runInNewContext(code, {}, { timeout: 10000 }));
"""


def via_node(src):
    pre = extract_prelude(src)
    if not pre:
        return None, "未识别出 字符串数组/解码函数 结构"
    code, holder, decoder, off, has_rot = pre
    job = json.dumps({"code": code, "holder": holder, "decoder": decoder, "off": off})
    try:
        r = subprocess.run(["node", "-e", NODE_DRIVER], input=job.encode("utf-8"),
                           capture_output=True, timeout=30)
    except (OSError, subprocess.TimeoutExpired) as e:
        return None, "node 执行失败: %s" % e
    if r.returncode != 0:
        err = r.stderr.decode("utf-8", "replace").strip().splitlines()
        # node 末行是版本号，真正的报错是带 Error 的那行
        msg = [ln for ln in err if "Error" in ln] or err or ["exit %d" % r.returncode]
        return None, "node 执行失败: " + msg[0].strip()
    note = "node 沙箱执行（数组=%s 解码=%s 偏移=%s 旋转IIFE=%s）" % (holder, decoder, off, "已执行" if has_rot else "未找到，按未旋转处理")
    return json.loads(r.stdout.decode("utf-8")), note


def via_python(src):
    arrays = re.findall(r"\[(?:'(?:[^'\\]|\\.)*',?\s*){10,}\]", src)
    if not arrays:
        return None
    raw = max(arrays, key=len)
    arr = re.findall(r"'((?:[^'\\]|\\.)*)'", raw)
    arr = [a.replace("\\'", "'").replace("\\\\", "\\") for a in arr]
    # v4 的偏移常被拆成算术式，如 -(-0x11*-0xc0+0x1869+-0x23f7)；字符集已限死为十六进制算术才交给 eval
    om = re.search(r"(_0x[0-9a-f]+)\s*=\s*\1\s*-\s*(\([-+*0-9a-fx]+\)|[-+*0-9a-fx]+)\s*[;,]", src)
    try:
        off = int(eval(om.group(2), {"__builtins__": {}})) if om else 0
    except Exception:
        off = 0
    return [(i + off, dec(s) if dec(s) is not None else "<无法解码> " + s) for i, s in enumerate(arr)], off


def main():
    ap = argparse.ArgumentParser(description="javascript-obfuscator 字符串数组解码")
    ap.add_argument("file")
    ap.add_argument("--no-node", action="store_true", help="不用 node，只做 Python 解码（索引不可信）")
    args = ap.parse_args()
    src = open(args.file, "r", encoding="utf-8", errors="replace").read()

    rows, note = (None, "已指定 --no-node")
    if not args.no_node:
        rows, note = via_node(src)
    if rows is not None:
        head = "# 索引 = 代码里解码函数的实参（已由原代码完成旋转与偏移）。" + note
    else:
        print("node 路径不可用: " + note)
        py = via_python(src)
        if not py:
            print("未找到字符串数组")
            sys.exit(1)
        rows, off = py
        head = ("# 警告：未执行旋转 IIFE。索引 = 数组字面量原始顺序 + 偏移 0x%x，"
                "只有旋转量为 0 时才与 _0xNNNN(0x...) 调用对得上。" % off)
    print("条目数:", len(rows))
    print(head)
    out = [head] + ["[0x%03x] %s" % (i, s if s is not None else "<解码失败>") for i, s in rows]
    with open(args.file + ".strings.txt", "w", encoding="utf-8") as f:
        f.write("\n".join(out))
    print("已写出:", args.file + ".strings.txt")


if __name__ == "__main__":
    main()
