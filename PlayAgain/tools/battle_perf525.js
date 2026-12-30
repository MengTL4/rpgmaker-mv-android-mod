// 在独立测试包的内存档内运行。check_perf525.py 退出时会重载页面并清除测试钩子。
(() => {
    'use strict';
    if (!window.__battle525Testing || window.__battle525 || !(SceneManager._scene instanceof Scene_Map) ||
        !SceneManager._scene.isActive() || $gameMessage.isBusy()) throw Error('需要可操作的测试地图');
    const start = performance.now(), frames = [], stalls = [], samples = [];
    let previous = start, sampled = start;
    const stats = window.__battle525 = {
        hooks: window.PA525Perf?.installed.length || 0, entered: false, done: false,
        actions: 0, urls: 0, revoked: 0, victories: 0
    };
    function watch(owner, method, key) {
        const original = owner[method];
        owner[method] = function () {
            stats[key]++;
            return original.apply(this, arguments);
        };
    }
    watch(Game_Action.prototype, 'apply', 'actions');
    watch(URL, 'createObjectURL', 'urls');
    watch(URL, 'revokeObjectURL', 'revoked');
    watch(BattleManager, 'processVictory', 'victories');
    $gameSystem.setAutosave(false);
    Object.assign($gameParty._hangUpData, {
        CommonEscape: false, RareEscape: false, UnprecedentedEscape: false, autoSave: false
    });
    function tick() {
        if (stats.done || SceneManager._stopped) return;
        const now = performance.now(), dt = now - previous, time = Math.round(now - start);
        const scene = SceneManager._scene;
        frames.push(dt);
        if (dt > 100) stalls.push([time, Math.round(dt), scene?.constructor.name, BattleManager._phase,
            BattleManager._action?.item()?.id]);
        previous = now;
        if (scene instanceof Scene_Battle) stats.entered = true;
        if (now - sampled >= 5000) {
            samples.push({ ms: time, actions: stats.actions, bitmaps: Object.keys(ImageManager._imageCache._items).length,
                textures: Graphics._renderer.textureManager?._managedTextures?.length, urls: stats.urls - stats.revoked });
            sampled = now;
        }
        if (stats.entered && scene instanceof Scene_Map) stats.done = true;
        else requestAnimationFrame(tick);
    }
    stats.finish = () => {
        stats.done = true;
        frames.sort((a, b) => a - b);
        return { ...stats, finish: undefined, resources: window.PA525Resources, stopped: SceneManager._stopped,
            ms: Math.round(previous - start), frames: frames.length, p95: frames[Math.floor(frames.length * .95)],
            worst: frames[frames.length - 1], over50: frames.filter(t => t > 50).length,
            over100: stalls.length, stalls, samples };
    };
    $gameParty.setHangUpSwitch(true);
    $gameParty.startHangUp();
    BattleManager.setup(355, true, true);
    SceneManager.push(Scene_Battle);
    requestAnimationFrame(tick);
})()
