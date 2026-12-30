"""Compare complete Android 5.2.5 battle runs with matching workload sizes."""
import argparse
from collections import Counter
import json
from pathlib import Path
from statistics import mean


def load(path):
    run = json.loads(path.read_text(encoding="utf-8-sig"))
    n = run["started"]
    if (not n or not run["done"] or run["error"] or run["stopped"] or
            n != len(run["entries"]) or len(run["stalls"]) != run["over100"] or
            any(run[key] != n for key in ("entered", "wins", "awards", "returned"))):
        raise ValueError(f"未完成全部进战、胜利、发奖和回图，或记录不完整 {path}")
    return run


def workload(run):
    inventory = run.get("inventory") or {}
    return (run["started"], run["troop"], run["speed"], run["items"],
            inventory.get("rows"), run.get("loadout"))


def report(files):
    runs = [load(f) for f in files]
    n, troop, speed, items, _, actors = workload(runs[0])
    if any(workload(run) != workload(runs[0]) for run in runs):
        raise ValueError("场次数、敌群、倍率、背包或技能配置不同，不能直接对照")
    lines = ["# 再刷一把 5.2.5 连战实测", "",
             f"每组连续 {n} 场，敌群 {troop}，{speed} 倍速，开战前背包 {items} 条。"]
    if actors:
        lines += ["每人技能数（含被动）及其中被动数依次为 " + "、".join(
            f"{a['after']['all']} / {a['after']['passive']}" for a in actors) + "。"]
    lines += ["", "各组均完成全部胜利、发奖和回图。战斗随机，动作次数和总时间会波动。"
              "间隔按 WebView 动画帧回调计，不是显示帧率。进战均时从发起战斗计至场景激活。"
              "堆大小为回收后的 JS 堆，不含显存。", "",
              "| 记录 | 总秒数 | 动作应用 | P95 ms | >50 ms | >100 ms | 最长 ms | 进战最长间隔 ms | 进战均时 ms | 堆 MiB |",
              "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |"]
    for path, run in zip(files, runs):
        peak = max(e["peak"] for e in run["entries"])
        average = mean(e["ms"] for e in run["entries"])
        lines.append(f"| {path.stem} | {run['ms']/1000:.2f} | {run['applied']} | {run['p95']:.1f} | "
                     f"{run['over50']} | {run['over100']} | {run['worst']:.1f} | "
                     f"{peak:.1f} | {average:.1f} | {run['afterGC']:.1f} |")
    lines += ["", "## 超过 100 ms 的回调间隔结束时所在场景及阶段", "",
              "阶段取自停顿后的采样点，不能据此认定耗时来自单个函数。", ""]
    for path, run in zip(files, runs):
        phases = Counter(f"{s[2] or '未知'} / {s[3] or '无'}" for s in run["stalls"])
        detail = "、".join(f"{k} {v} 次" for k, v in phases.most_common()) or "无"
        lines.append(f"- {path.stem} 共 {run['over100']} 次，{detail}。")
    return "\n".join(lines) + "\n"


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("files", nargs="+", type=Path)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    args.out.write_text(report(args.files), encoding="utf8")
