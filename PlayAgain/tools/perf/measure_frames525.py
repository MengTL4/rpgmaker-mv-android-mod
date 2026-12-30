"""Measure WebView and physical presentation in the current 5.2.5 scene, with no simulated input."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path
import re
import sys
import threading

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[2] / "tools/debug"))
import cdp
from device525 import connect_game

PACKAGE = "com.hjgzs.z525"


def measure(serial, session, seconds):
    def shell(command):
        return cdp.adb_cmd(serial, "shell", command)

    # A window, its buffer layer and an input sink can all end in the
    # same component name. SurfaceFlinger does not order them by activity.
    inventory = shell("dumpsys SurfaceFlinger --list")
    layers = re.findall(r"(com\.hjgzs\.z525/com\.qihoo\.rpgplugin\.MainActivity#\d+)",inventory)
    if not layers or PACKAGE + "/" not in shell("dumpsys window | grep mCurrentFocus"):
        raise RuntimeError("请先把「再刷优化」切到前台")
    def sample(name):
        raw = shell('dumpsys SurfaceFlinger --latency "' + name + '"').splitlines()
        if not raw or not raw[0].strip().isdigit():
            raise RuntimeError("设备未提供图层呈现时间")
        # desiredPresentTime, actualPresentTime, frameReadyTime. Skip pending fences.
        timestamps = {int(row[1]) for line in raw[1:] if len(row := line.split()) == 3
                      and 0 < int(row[1]) < 2**62}
        return int(raw[0]), timestamps

    # Pick the newest completed presentation, not a parent returning
    # just the nominal period. Use the exact layer name on later polls.
    candidates = []
    for name in dict.fromkeys(layers):
        try:
            _, stamps = sample(name)
        except RuntimeError:
            continue
        if stamps:
            candidates.append((max(stamps), name, stamps))
    if not candidates:
        raise RuntimeError("游戏图层没有有效的呈现时间戳")
    _, layer, before = max(candidates)
    presented, periods = set(), set()
    done = threading.Event()

    def poll():
        while True:
            last = done.wait(.5)
            period, stamps = sample(layer)
            presented.update(stamps - before)
            if period:
                periods.add(round(1e9 / period, 2))
            if last:
                return

    source = (HERE / "frame525.js").read_text(encoding="utf8")
    with ThreadPoolExecutor(max_workers=1) as executor:
        task = executor.submit(poll)
        try:
            result = cdp.evaluate(session, f"({source})({seconds * 1000})", timeout=seconds+10)
        finally:
            done.set()
        task.result()
    if "exceptionDetails" in result:
        raise RuntimeError(result["exceptionDetails"])
    stats = result["result"]["value"]
    ts = sorted(presented)
    gaps = sorted((b-a)/1e6 for a, b in zip(ts, ts[1:]))
    stats.update(layer=layer, periods=sorted(periods), n=len(ts), sf=None)
    if gaps:
        stats.update(sf=round((len(ts)-1)*1e9/(ts[-1]-ts[0]), 2),
                     sfMs=[round(gaps[int(q*(len(gaps)-1))], 2) for q in [.5, .95, .99, 1]])
    return stats


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--serial", required=True)
    parser.add_argument("--port", type=int, default=9223)
    parser.add_argument("--seconds", type=int, default=10)
    args = parser.parse_args()
    if args.seconds < 1:
        parser.error("--seconds 必须为正数")
    cdp.adb_forward(args.port, args.serial, PACKAGE)
    try:
        s = connect_game(args.port)
        try:
            print(json.dumps(measure(args.serial, s, args.seconds), ensure_ascii=False, indent=2))
        finally:
            s.close()
    finally:
        cdp.adb_cmd(args.serial, "forward", "--remove", "tcp:%d" % args.port)
