// Measure requests, actual renderer calls, update steps and uneven frame spacing separately.
function frames525(ms) {
    return new Promise(resolve => {
        const scene = SceneManager, update = scene.updateScene, render = Graphics.render;
        const start = performance.now(), events = [], intervals = [], cpu = [], steps = {};
        let last = start, ticks = 0, submitted = 0, skipped = 0, noStep = 0, total = 0;
        const f = window.PA525Frames, moving = f?.moving, batched = f?.batched, counter = Graphics.frameCount;
        const sim = window.PA525Simulation;
        const fields = ['steps','regular','inputs','map','moves','battle','battlerMoves','waits'];
        const initial = sim && fields.map(k => sim[k]);
        const map = scene._scene, renderer = Graphics._renderer, submit = renderer.render;
        const player = map?._spriteset?._characterSprites?.find(s => s._character === $gamePlayer);
        let positions = 0, changes = 0, realChanges = 0, prevX, prevY, rx, ry;
        if (player) {
            // This runs inside Graphics.render, while the presentation transforms are still applied.
            renderer.render = function (stage) {
                if (stage === map && player.parent) {
                    const x = player.x, y = player.y;
                    const c = player._character;
                    if (positions && (rx !== c._realX || ry !== c._realY)) realChanges++;
                    rx = c._realX;
                    ry = c._realY;
                    if (positions && (Math.abs(x-prevX) > .1 || Math.abs(y-prevY) > .1)) changes++;
                    prevX = x;
                    prevY = y;
                    positions++;
                }
                return submit.apply(this, arguments);
            };
        }
        scene.updateScene = function () {
            ticks++;
            return update.apply(this, arguments);
        };
        Graphics.render = function (stage) {
            const t = performance.now(), result = render.apply(this, arguments);
            if (this._rendered && stage) {
                submitted++;
                if (!ticks) noStep++;
                cpu.push(performance.now()-t);
                steps[ticks] = (steps[ticks] || 0) + 1;
                total += ticks;
                ticks = 0;
            } else skipped++;
            return result;
        };
        function tick() {
            const now = performance.now();
            intervals.push(now-last);
            last = now;
            if (scene._scene?.constructor.name !== events[events.length-1]) events.push(scene._scene?.constructor.name);
            if (now-start < ms && !scene._stopped) return requestAnimationFrame(tick);
            scene.updateScene = update;
            Graphics.render = render;
            if (player) renderer.render = submit;
            const fps = n => +(1000*n/(now-start)).toFixed(2);
            function summary(data) {
                data.sort((a,b)=>a-b);
                return [.5,.95,.99,1].map(x=>+(data[Math.min(data.length-1,Math.floor(data.length*x))]||0).toFixed(1));
            }
            resolve({events,ms:Math.round(now-start), callbacks:fps(intervals.length), draws:fps(submitted),
                logicDraws:fps(submitted-noStep), ticks:fps(total), skipped, noStep, steps, intervals:summary(intervals),
                gameSeconds:+((Graphics.frameCount-counter)/60).toFixed(3),
                player:player ? {positions,changes,changesPerSecond:fps(changes),realChanges,realHz:fps(realChanges)} : undefined,
                simulation:sim && Object.fromEntries(fields.map((k,i)=>[k,fps(sim[k]-initial[i])])),
                transforms:f && fps(f.moving-moving), batched:f && f.batched-batched, failed:f?.failed,
                renderMs:summary(cpu), gt50:intervals.filter(n=>n>50).length, stopped:scene._stopped});
        }
        requestAnimationFrame(tick);
    });
}
