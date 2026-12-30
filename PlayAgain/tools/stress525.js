// 只在独立测试包中运行，调用方负责从标题读入内存档，并在完成后重载。
function stress525({speed = 4, troop = 394, seconds = 90, rounds = 20}) {
    const scene = () => SceneManager._scene;
    if (!(scene() instanceof Scene_Map && scene().isActive()) || window.__stress525) {
        throw Error('需要可活动的测试地图');
    }
    const core = window.__RMMOD_CORE;
    if (!core && speed !== 1) throw Error('无菜单版只能在原速下压测');
    const cfg = core?.reactiveState(v => v);
    if (core && speed > core.NUM_LIMITS.gamespeed[1]) throw Error('超过 MOD 允许倍率');
    // 只更新当前页面，不调用会写入 localStorage 的 setState。
    const original = cfg?.gamespeed;
    if (cfg) cfg.gamespeed = speed;
    $gameSystem.setAutosave(false);
    Object.assign($gameParty._hangUpData, {
        CommonEscape: false, RareEscape: false, UnprecedentedEscape: false, autoSave: false
    });
    const stats = window.__stress525 = {speed, troop, started: 0, entered: 0, returned: 0,
        wins: 0, awards: 0, applied: 0, ticks: 0, created: 0, revoked: 0, samples: [], stalls: [],
        items: $gameParty.allItems().length, entries: [], done: false};
    function count(obj, key, label) {
        const orig = obj[key];
        obj[key] = function () { stats[label]++; return orig.apply(this, arguments); };
    }
    count(Game_Action.prototype, 'apply', 'applied');
    count(BattleManager, 'processVictory', 'wins');
    count(BattleManager, 'gainRewards', 'awards');
    count(SceneManager, 'updateScene', 'ticks');
    count(URL, 'createObjectURL', 'created');
    count(URL, 'revokeObjectURL', 'revoked');
    const frames = [], start = performance.now();
    let prev = start, sample = start, waiting = false, inBattle = false, entry=null;
    stats.finish = function () {
        if (!stats.done) {
            stats.done = true;
            if (cfg) cfg.gamespeed = original;
            $gameParty.stopHangUp();
            frames.sort((a,b) => a-b);
            stats.ms = Math.round(prev - start);
            stats.frames = frames.length;
            stats.p95 = frames[Math.floor(frames.length * .95)];
            stats.worst = frames[frames.length-1];
            stats.over50 = frames.filter(d => d > 50).length;
            stats.over100 = stats.stalls.length;
            stats.stopped = SceneManager._stopped;
            stats.error = document.getElementById('ErrorPrinter')?.innerText;
            stats.optimizations = window.PA525Entry ? {...PA525Entry} : null;
            if(window.PA525Hot)stats.hotHooks={...PA525Hot};
            if(window.PA525Reads)stats.readHooks={...PA525Reads};
            if(window.PA525Snap)stats.snapHooks={...PA525Snap};
            if(window.__pa525Transitions)stats.transitions=window.__pa525Transitions;
        }
        return {...stats, finish:undefined};
    };
    function tick() {
        if (stats.done) return;
        const now = performance.now(), dt = now - prev, t = Math.round(now - start);
        prev = now;
        frames.push(dt);
        if(entry) {
            entry.peak=Math.max(entry.peak,dt);
            if(dt>50)entry.over50++;
            if(scene() instanceof Scene_Battle && SceneManager._sceneStarted){
                entry.ms=Math.round(t-entry.start);
                entry.peak=+entry.peak.toFixed(2);
                stats.entries.push(entry);
                entry=null;
            }
        }
        if (dt > 100) stats.stalls.push([t, Math.round(dt), scene()?.constructor.name,
            BattleManager._phase, BattleManager._action?.item()?.id]);
        if (now - sample >= 5000) {
            stats.samples.push([t, stats.wins, stats.applied, stats.ticks, stats.created - stats.revoked,
                Graphics._renderer.textureManager?._managedTextures?.length, $gameParty.allItems().length]);
            sample = now;
        }
        if (!inBattle && scene() instanceof Scene_Battle) {
            inBattle = true;
            stats.entered++;
        }
        const ready = scene() instanceof Scene_Map && scene().isActive() &&
            !SceneManager.isSceneChanging() && !$gameMessage.isBusy();
        if (ready && inBattle) {
            stats.returned++;
            inBattle = waiting = false;
        }
        if (t >= seconds * 1000 || stats.returned >= rounds || SceneManager._stopped) {
            stats.finish();
            return;
        }
        if (ready && !waiting) {
            entry={start:t,peak:0,over50:0};
            $gameParty.setHangUpSwitch(true);
            $gameParty.startHangUp();
            BattleManager.setup(troop, true, true);
            SceneManager.push(Scene_Battle);
            stats.started++;
            waiting = true;
        }
        requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
    return true;
}
