"""5.2.5 on-device differential or battle test. Start the separate app at its title screen."""
import argparse
import json
from pathlib import Path
import sys
import time

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[2] / "tools/debug"))
import cdp
from device525 import connect_game


def run(session, save, battle_seconds=None, stress_rounds=None, extra_armor=0, skills=False, inject=None, no_menu=False):
    def evaluate(js):
        result = cdp.evaluate(session, js, timeout=90)
        if "exceptionDetails" in result:
            error = result["exceptionDetails"]
            raise RuntimeError(error.get("exception", {}).get("description", error["text"]))
        return result["result"].get("value")

    ready = evaluate("""window.SceneManager?._scene instanceof Scene_Title &&
        SceneManager._scene.isActive()""")
    if not ready:
        raise RuntimeError("请在独立测试包的标题画面运行")
    if no_menu:
        if not evaluate("""!['MOD','__RMMOD_LOADED','__RMMOD_CORE'].some(k=>k in window)
            && !document.querySelector('.rm-panel,script[src*="rmmod"]')
            && window.PA525Simulation?.ready && SceneManager._deltaTime===1/120
            && window.PA525Display && window.HWGOEA && window.PA525Perf?.installed.length>0"""):
            raise RuntimeError("无菜单构建的菜单排除检查或优化、存档接口检查失败")
    elif not evaluate("!!window.__RMMOD_LOADED"):
        raise RuntimeError("非 MOD 版测试入口")
    if inject:
        evaluate(inject.read_text(encoding="utf8")+"\n//# sourceURL="+inject.name)
    if not (battle_seconds or stress_rounds) and evaluate("!!window.PA525Perf"):
        raise RuntimeError("请在独立包 baseline.apk 的标题画面运行")
    # Only the in-memory game objects are needed. Don't create a save slot or change the global index.
    evaluate("""(raw => {
        const json = pako.inflate(atob(LZString.decompressFromBase64(raw)), {to:'string'});
        window.__battle525Testing = true;
        StorageManager.save=()=>true;
        StorageManager.remove=StorageManager.backup=StorageManager.cleanBackup=()=>{};
        ConfigManager.save=()=>{};
        DataManager.createGameObjects();
        DataManager.extractSaveContents(JsonEx.parse(json));
        $gameSystem.setAutosave(false);
        $gameParty.clearHangUpData();
        $gameSystem.onAfterLoad();
        Scene_Load.prototype.reloadMapIfUpdated.call({});
        SceneManager.goto(Scene_Map);
    })(""" + json.dumps(save.read_text(encoding="utf-8-sig").strip()) + ")")
    for _ in range(80):
        if evaluate("SceneManager._scene instanceof Scene_Map && SceneManager._scene.isActive()"):
            break
        time.sleep(0.25)
    else:
        raise RuntimeError("读档后未进入地图")
    if stress_rounds:
        time.sleep(2.2)
        inventory = None
        if extra_armor:
            script = (HERE / "inventory525.js").read_text(encoding="utf8")
            inventory = evaluate(f"({script})({extra_armor}, () => {{}})")
        loadout=evaluate('('+(HERE/'skills525.js').read_text(encoding='utf8')+')()') if skills else None
        js = (HERE / "stress525.js").read_text(encoding="utf8")
        limit = battle_seconds or (110 if no_menu else 30) * stress_rounds
        options = json.dumps(dict(seconds=limit, rounds=stress_rounds, speed=1 if no_menu else 4))
        evaluate(f"({js})({options})")
        start = time.monotonic()
        samples = []
        while time.monotonic() - start < limit + 10:
            time.sleep(5)
            heap = session.call("Runtime.getHeapUsage")
            samples.append([round(time.monotonic() - start, 1), round(heap["usedSize"] / 1048576, 2)])
            if evaluate("SceneManager._stopped || window.__stress525.done"):
                break
        result = evaluate("window.__stress525.finish()")
        result["heapSamplesSecondsMiB"] = samples
        result["inventory"] = inventory
        if loadout:result["loadout"]=loadout
        session.call("HeapProfiler.collectGarbage")
        result["afterGC"] = round(session.call("Runtime.getHeapUsage")["usedSize"] / 1048576, 2)
        print(json.dumps(result, ensure_ascii=False, indent=2))
        if (result["stopped"] or result["error"] or
                any(result[k] != stress_rounds for k in ("started", "entered", "wins", "awards", "returned"))):
            raise RuntimeError("压测未完成全部进战、胜利、发奖和返回地图")
        return
    if battle_seconds:
        time.sleep(2.2)
        probe = (HERE / "battle_perf525.js").read_text(encoding="utf8")
        evaluate(probe)
        start = time.monotonic()
        samples = []
        while time.monotonic() - start < battle_seconds:
            time.sleep(max(0, min(10, battle_seconds - (time.monotonic() - start))))
            heap = session.call("Runtime.getHeapUsage")
            samples.append([round(time.monotonic() - start, 1), round(heap["usedSize"] / 1048576, 2)])
            if evaluate("SceneManager._stopped || window.__battle525.done"):
                break
        result = evaluate("window.__battle525.finish()")
        result["heapSamplesSecondsMiB"] = samples
        print(json.dumps(result, ensure_ascii=False, indent=2))
        if result["stopped"] or not result["entered"]:
            raise RuntimeError("战斗没有启动或游戏停止")
        return
    test = (HERE / "check_perf525.js").read_text(encoding="utf8")
    patch = (HERE.parents[1] / "mod/www/mod/perf525.js").read_text(encoding="utf8")
    result = evaluate("(" + test + ")(function(){" + patch + "})")
    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--serial", required=True)
    parser.add_argument("--port", type=int, default=9223)
    parser.add_argument("--battle-seconds", type=int, help="测试木桩战斗，适用于基线包和优化包")
    parser.add_argument("--stress-rounds", type=int, help="4 倍速连续挑战 394，--battle-seconds 可设总时限")
    parser.add_argument("--extra-armor", type=int, default=0, help="仅在多场压测的内存档内增加独立防具")
    parser.add_argument("save", type=Path)
    parser.add_argument("--skills",action="store_true")
    parser.add_argument("--no-menu", action="store_true", help="使用无菜单独立包，在原速下回归测试")
    parser.add_argument("--inject",type=Path)
    args = parser.parse_args()
    if args.no_menu and (not args.stress_rounds or args.inject):
        parser.error("--no-menu 只支持原包 --stress-rounds 压测")
    if (args.skills or args.inject) and not args.stress_rounds:
        parser.error("--skills and --inject require --stress-rounds")
    if args.battle_seconds is not None and args.battle_seconds < 1:
        parser.error("--battle-seconds 必须为正数")
    if args.stress_rounds is not None and args.stress_rounds < 1:
        parser.error("--stress-rounds 必须为正数")
    if args.extra_armor < 0 or (args.extra_armor and not args.stress_rounds):
        parser.error("--extra-armor 必须非负，且仅用于 --stress-rounds")
    cdp.adb_forward(args.port, args.serial, "com.hjgzs.p525" if args.no_menu else "com.hjgzs.z525")
    try:
        session = connect_game(args.port)
        try:
            run(session, args.save, args.battle_seconds, args.stress_rounds, args.extra_armor,args.skills,args.inject,args.no_menu)
        finally:
            try:
                if cdp.evaluate(session, "!!window.__battle525Testing").get("result", {}).get("value"):
                    session.call("Page.reload")
            finally:
                session.close()
    finally:
        cdp.adb_cmd(args.serial, "forward", "--remove", "tcp:%d" % args.port)
