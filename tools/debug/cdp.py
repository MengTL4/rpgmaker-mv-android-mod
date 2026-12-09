# -*- coding: utf-8 -*-
"""游戏 WebView 的 CDP（Chrome DevTools Protocol）调试小工具，零第三方依赖（仅 Python 3 标准库）。

取代旧的 cdp_eval.py / cdp_eval_min.py / cdp_hook.py / cdp_hook2.py：
旧脚本要么依赖未必装着的 websocket-client，要么写死了每次启动都会变的 page ID。

用法（全局参数写在子命令之前）：
  python tools/debug/cdp.py [全局参数] targets
      列出可调试目标（id / type / title / url）。
  python tools/debug/cdp.py [全局参数] eval "<js>" [--no-await] [--timeout 秒]
      Runtime.evaluate 并打印结果；字符串原样输出，其它按 JSON 输出；页面抛错时退出码 1。
  python tools/debug/cdp.py [全局参数] inject <file.js> [--reload] [--wait 秒] [--then "<js>"]
      不带 --reload：把文件内容立即在当前页面求值一次。
      带 --reload  ：用 Page.addScriptToEvaluateOnNewDocument 注册为“页面脚本之前执行”的钩子，
                     重载页面，等 --wait 秒（期间保持会话——钩子只在本会话存活期间有效），
                     最后可用 --then 读回钩子收集的数据，例如
                     --then "JSON.stringify(window.__LOG)"。

全局参数：
  --host 127.0.0.1 --port 9222   DevTools HTTP 端点（桌面 Chrome 调试口也可，例如 --port 9333）
  --target 子串                   按 url/title/id 子串选目标；默认优先 url 含 index.html 的 page，
                                  否则取第一个 type=page 的目标
  --adb [--serial S] [--pkg 包名]  先自动找设备上的 webview_devtools_remote_<pid> socket 并
                                  adb forward 到 --port。--pkg 用于多个 WebView 进程时按 pid 选
                                  （本仓库两款游戏：com.hjgzs.zsyb 一代，com.hjgzs.zseb 二代）

示例：
  python tools/debug/cdp.py --adb --pkg com.hjgzs.zseb eval "TK.$.SceneMrg._scene.constructor.name"
  python tools/debug/cdp.py --port 9333 targets
  python tools/debug/cdp.py --adb inject hook-zindex.js --reload --wait 20 --then "JSON.stringify(window.__ZLOG)"

注意：
  * --reload 会重启游戏页面，正在玩的进度会丢；只读排查请用 eval。
  * Android WebView 只有在 setWebContentsDebuggingEnabled(true) 时才会暴露 devtools socket。
  * CDP 的 Input.dispatchTouchEvent 只到 DOM，要驱动游戏逻辑请直接调方法（见各游戏 README）。
"""
import argparse
import base64
import hashlib
import json
import os
import re
import socket
import struct
import subprocess
import sys
import time
import urllib.request

# Windows 控制台默认 GBK，游戏里的中文/特殊字符会让 print 直接抛 UnicodeEncodeError
try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")
except Exception:
    pass

KNOWN_PKGS = ("com.hjgzs.zsyb", "com.hjgzs.zseb")


def die(msg, code=2):
    sys.stderr.write("cdp: " + msg + "\n")
    sys.exit(code)


# ------------------------------------------------------------------ 最小 WebSocket 客户端
class WebSocketError(Exception):
    pass


class WebSocket(object):
    """只实现 CDP 用得到的部分：文本帧收发、分片重组、ping/pong、close。
    RFC 6455 要求客户端帧必须加掩码；不发 Origin 头——新版 Chrome 会拒绝带非白名单
    Origin 的 DevTools 连接，不带则放行。"""

    def __init__(self, url, timeout=15):
        m = re.match(r"^ws://([^/:]+)(?::(\d+))?(/.*)?$", url)
        if not m:
            raise WebSocketError("只支持 ws:// 地址: " + url)
        host, port, path = m.group(1), int(m.group(2) or 80), m.group(3) or "/"
        self.sock = socket.create_connection((host, port), timeout=timeout)
        self._buf = b""
        key = base64.b64encode(os.urandom(16)).decode()
        req = ("GET %s HTTP/1.1\r\nHost: %s:%d\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
               "Sec-WebSocket-Key: %s\r\nSec-WebSocket-Version: 13\r\n\r\n") % (path, host, port, key)
        self.sock.sendall(req.encode())
        head = self._read_until(b"\r\n\r\n").decode("latin-1")
        status = head.split("\r\n", 1)[0]
        if " 101 " not in status + " ":
            raise WebSocketError("握手失败: " + status)
        expect = base64.b64encode(hashlib.sha1(
            (key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").encode()).digest()).decode()
        accept = re.search(r"(?im)^sec-websocket-accept:\s*(\S+)", head)
        if not accept or accept.group(1) != expect:
            raise WebSocketError("握手应答 Sec-WebSocket-Accept 不匹配")

    def settimeout(self, t):
        self.sock.settimeout(t)

    def _read_until(self, marker):
        while marker not in self._buf:
            chunk = self.sock.recv(4096)
            if not chunk:
                raise WebSocketError("连接在握手阶段被关闭")
            self._buf += chunk
        i = self._buf.index(marker) + len(marker)
        out, self._buf = self._buf[:i], self._buf[i:]
        return out

    def _recv_exact(self, n):
        # recv(n) 只保证“至多” n 字节：长消息（大对象 JSON）必然被拆成多次到达
        while len(self._buf) < n:
            chunk = self.sock.recv(max(65536, n - len(self._buf)))
            if not chunk:
                raise WebSocketError("连接已关闭")
            self._buf += chunk
        out, self._buf = self._buf[:n], self._buf[n:]
        return out

    @staticmethod
    def _mask(data, key):
        n = len(data)
        if not n:
            return b""
        k = (key * (n // 4 + 1))[:n]
        return (int.from_bytes(data, "big") ^ int.from_bytes(k, "big")).to_bytes(n, "big")

    def _send_frame(self, opcode, payload):
        n = len(payload)
        hdr = bytearray([0x80 | opcode])
        if n < 126:
            hdr.append(0x80 | n)
        elif n < 65536:
            hdr.append(0x80 | 126)
            hdr += struct.pack(">H", n)
        else:
            hdr.append(0x80 | 127)
            hdr += struct.pack(">Q", n)
        key = os.urandom(4)
        self.sock.sendall(bytes(hdr) + key + self._mask(payload, key))

    def send(self, text):
        self._send_frame(0x1, text.encode("utf-8"))

    def recv(self):
        """返回一条完整文本消息；对端关闭时返回 None。"""
        parts = []
        while True:
            b0, b1 = self._recv_exact(2)
            fin, opcode, n = b0 & 0x80, b0 & 0x0F, b1 & 0x7F
            if n == 126:
                n = struct.unpack(">H", self._recv_exact(2))[0]
            elif n == 127:
                n = struct.unpack(">Q", self._recv_exact(8))[0]
            key = self._recv_exact(4) if b1 & 0x80 else None
            data = self._recv_exact(n)
            if key:
                data = self._mask(data, key)
            if opcode == 0x8:  # close：回一个 close 再结束
                try:
                    self._send_frame(0x8, data[:2])
                except Exception:
                    pass
                return None
            if opcode == 0x9:  # ping -> pong，控制帧可夹在分片之间
                self._send_frame(0xA, data)
                continue
            if opcode == 0xA:
                continue
            parts.append(data)  # 0x1/0x2 起始帧或 0x0 续帧
            if fin:
                return b"".join(parts).decode("utf-8", "replace")

    def close(self):
        try:
            self._send_frame(0x8, struct.pack(">H", 1000))
        except Exception:
            pass
        try:
            self.sock.close()
        except Exception:
            pass


class Session(object):
    """一个 CDP 会话：按 id 配对请求与应答，期间到达的事件丢弃。"""

    def __init__(self, ws_url, timeout=15):
        self.ws = WebSocket(ws_url, timeout=timeout)
        self.next_id = 0

    def call(self, method, params=None, timeout=30):
        self.next_id += 1
        mid = self.next_id
        self.ws.send(json.dumps({"id": mid, "method": method, "params": params or {}}))
        deadline = time.time() + timeout
        while True:
            left = deadline - time.time()
            if left <= 0:
                raise WebSocketError("%s 超时（%ds 无应答）" % (method, timeout))
            self.ws.settimeout(left)
            try:
                raw = self.ws.recv()
            except socket.timeout:
                raise WebSocketError("%s 超时（%ds 无应答）" % (method, timeout))
            if raw is None:
                raise WebSocketError("目标关闭了连接（页面被关闭或已被其它调试器独占？）")
            try:
                msg = json.loads(raw)
            except ValueError:
                continue
            if msg.get("id") == mid:
                if "error" in msg:
                    raise WebSocketError("%s 失败: %s" % (method, json.dumps(msg["error"], ensure_ascii=False)))
                return msg.get("result", {})

    def pump(self, seconds):
        """保持会话并消化事件/ping，直到时间用完（--reload 等待期间用）。"""
        deadline = time.time() + seconds
        while True:
            left = deadline - time.time()
            if left <= 0:
                return
            self.ws.settimeout(min(left, 1.0))
            try:
                if self.ws.recv() is None:
                    raise WebSocketError("等待期间目标关闭了连接")
            except socket.timeout:
                pass

    def close(self):
        self.ws.close()


# ------------------------------------------------------------------ 目标发现
def adb_cmd(serial, *args):
    cmd = ["adb"] + (["-s", serial] if serial else []) + list(args)
    try:
        return subprocess.check_output(cmd, stderr=subprocess.STDOUT).decode("utf-8", "replace")
    except FileNotFoundError:
        die("找不到 adb（需在 PATH 中）")
    except subprocess.CalledProcessError as e:
        die("adb 失败: %s\n%s" % (" ".join(cmd), e.output.decode("utf-8", "replace").strip()))


def adb_forward(port, serial, pkg):
    """在设备上找 WebView 的 devtools 抽象 socket 并 forward 到本机端口。
    socket 名带 pid，进程每次重启都会变，所以每次都重新找而不是写死。"""
    unix = adb_cmd(serial, "shell", "cat", "/proc/net/unix")
    names = sorted(set(re.findall(r"@(webview_devtools_remote_\d+)", unix)))
    if not names:
        die("设备上没有 webview_devtools_remote_* socket（游戏没在运行，或 WebView 未开调试）")
    by_pid = dict((n.rsplit("_", 1)[1], n) for n in names)
    chosen = None
    for p in ([pkg] if pkg else list(KNOWN_PKGS)):
        # pidof 在进程不存在时退出码为 1，adb（Android 7+）会原样传回；"|| true" 让"未运行"不被当成 adb 故障
        pids = adb_cmd(serial, "shell", "pidof %s || true" % p).split()
        for pid in pids:
            if pid in by_pid:
                chosen = by_pid[pid]
                break
        if chosen or pkg:
            break
    if not chosen:
        if pkg:
            die("%s 没有对应的 devtools socket；现有: %s" % (pkg, ", ".join(names)))
        if len(names) > 1:
            die("有多个 WebView 进程，请用 --pkg 指定: " + ", ".join(names))
        chosen = names[0]
    adb_cmd(serial, "forward", "tcp:%d" % port, "localabstract:" + chosen)
    sys.stderr.write("cdp: adb forward tcp:%d -> %s\n" % (port, chosen))


def list_targets(host, port):
    last = None
    for path in ("/json/list", "/json"):
        try:
            with urllib.request.urlopen("http://%s:%d%s" % (host, port, path), timeout=5) as r:
                return json.loads(r.read().decode("utf-8", "replace"))
        except Exception as e:
            last = e
    die("连不上 http://%s:%d/json（%s）。Android 上请加 --adb 或先手动 adb forward" % (host, port, last))


def pick_target(targets, want):
    pages = [t for t in targets if t.get("webSocketDebuggerUrl")]
    if want:
        hit = [t for t in pages if want in t.get("url", "") or want in t.get("title", "") or want == t.get("id")]
        if not hit:
            die("没有匹配 --target %r 的目标；用 targets 子命令查看" % want)
        return hit[0]
    pages = [t for t in pages if t.get("type") == "page"]
    if not pages:
        die("没有 type=page 的目标")
    # 游戏页是 index.html；X5/系统可能还挂着空白页或广告残留页，不能盲取第一个
    for t in pages:
        if "index.html" in t.get("url", ""):
            return t
    return pages[0]


# ------------------------------------------------------------------ 子命令
def print_eval_result(res):
    if "exceptionDetails" in res:
        ex = res["exceptionDetails"]
        desc = (ex.get("exception") or {}).get("description") or ex.get("text")
        sys.stderr.write("EXCEPTION: %s\n" % desc)
        return 1
    r = res.get("result", {})
    if "value" in r:
        v = r["value"]
        print(v if isinstance(v, str) else json.dumps(v, ensure_ascii=False, indent=1))
    elif r.get("type") == "undefined":
        print("undefined")
    else:
        # 不可序列化的值（DOM 节点、带环对象等）只给描述
        print("<%s> %s" % (r.get("subtype") or r.get("type"), r.get("description", "")))
    return 0


def evaluate(sess, expr, await_promise=True, timeout=30):
    return sess.call("Runtime.evaluate", {
        "expression": expr, "returnByValue": True, "awaitPromise": await_promise,
    }, timeout=timeout)


def cmd_targets(args):
    for t in list_targets(args.host, args.port):
        print("%s  %-10s %s\n    %s" % (t.get("id"), t.get("type"), t.get("title", ""), t.get("url", "")))
    return 0


def open_session(args):
    t = pick_target(list_targets(args.host, args.port), args.target)
    sys.stderr.write("cdp: target %s %s\n" % (t.get("id"), t.get("url", "")))
    return Session(t["webSocketDebuggerUrl"])


def cmd_eval(args):
    sess = open_session(args)
    try:
        return print_eval_result(evaluate(sess, args.expr, not args.no_await, args.timeout))
    finally:
        sess.close()


def cmd_inject(args):
    with open(args.file, encoding="utf-8") as f:
        src = f.read()
    sess = open_session(args)
    try:
        if not args.reload:
            return print_eval_result(evaluate(sess, src, False, args.timeout))
        sess.call("Page.addScriptToEvaluateOnNewDocument", {"source": src})
        sess.call("Page.reload", {"ignoreCache": False})
        sys.stderr.write("cdp: 已注册钩子并重载页面，等待 %ss\n" % args.wait)
        sess.pump(args.wait)
        if args.then:
            return print_eval_result(evaluate(sess, args.then, True, args.timeout))
        return 0
    finally:
        sess.close()


def main(argv=None):
    ap = argparse.ArgumentParser(
        description="游戏 WebView 的 CDP 调试工具（零依赖）",
        formatter_class=argparse.RawDescriptionHelpFormatter, epilog=__doc__.split("\n\n", 1)[1])
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--port", type=int, default=9222)
    ap.add_argument("--target", help="按 url/title/id 子串选择目标")
    ap.add_argument("--adb", action="store_true", help="自动发现设备 WebView socket 并 adb forward")
    ap.add_argument("--serial", help="adb 设备序列号（多设备时）")
    ap.add_argument("--pkg", help="按包名 pid 选择 WebView socket")
    sub = ap.add_subparsers(dest="cmd")
    sub.required = True

    sub.add_parser("targets", help="列出可调试目标").set_defaults(fn=cmd_targets)

    pe = sub.add_parser("eval", help="Runtime.evaluate 一个表达式")
    pe.add_argument("expr")
    pe.add_argument("--no-await", action="store_true", help="不等待 Promise 结果")
    pe.add_argument("--timeout", type=int, default=30)
    pe.set_defaults(fn=cmd_eval)

    pi = sub.add_parser("inject", aliases=["hook"], help="注入一个 JS 文件（可在页面脚本前执行并重载）")
    pi.add_argument("file")
    pi.add_argument("--reload", action="store_true", help="注册为新文档预执行脚本并重载页面")
    pi.add_argument("--wait", type=float, default=15, help="--reload 后等待秒数")
    pi.add_argument("--then", help="等待结束后求值并打印的表达式")
    pi.add_argument("--timeout", type=int, default=30)
    pi.set_defaults(fn=cmd_inject)

    args = ap.parse_args(argv)
    if args.adb:
        adb_forward(args.port, args.serial, args.pkg)
    try:
        return args.fn(args)
    except (WebSocketError, socket.error) as e:
        die(str(e), 1)


if __name__ == "__main__":
    sys.exit(main())
