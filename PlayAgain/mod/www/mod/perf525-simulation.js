/* 5.2.5 only. One engine step is 1/120 second. Fixed-frame event scripts,
 * turns, rewards and animation sheets still advance once per pair. */
(function (w) {
    'use strict';
    if (w.PA525Simulation) return;
    const sim = w.PA525Simulation = {
        ready: false, steps: 0, regular: 0, map: 0, battle: 0, inputs: 0,
        moves: 0, battlerMoves: 0, waits: 0, mid: false
    };
    sim.install = function (beforeStep) {
        const sm = SceneManager;
        if (sim.ready || sm._deltaTime !== 1/60 || !w.Game_CharacterBase || !w.Sprite_Battler ||
            !w.Scene_Map || !w.Scene_Battle || !w.Window_BattleLog) return;
        const ch = Game_CharacterBase.prototype, battler = Sprite_Battler.prototype;
        const log = Window_BattleLog.prototype;
        const step = sm.updateScene, input = sm.updateInputData;
        const move = ch.updateMove, distance = ch.distancePerFrame, battleMove = battler.updateMove;
        const wait = log.updateWaitCount;
        if (!String(move).includes('distancePerFrame') || !String(battleMove).includes('_movementDuration--') ||
            !String(wait).includes('_waitCount -= 1')) return;
        let half = false, inStep = false, moving = null, scene = null, waitWindow = null;
        let playing = false;
        function reportPlay() {
            const active = !document.hidden && (sm._scene instanceof Scene_Map || sm._scene instanceof Scene_Battle);
            if (active === playing) return;
            playing = active;
            try { w.PA525Display.playing(active); } catch (_) {}
        }
        if (w.PA525Display?.playing && sm.onSceneStart) {
            const start = sm.onSceneStart;
            sm.onSceneStart = function () {
                const result = start.apply(this, arguments);
                reportPlay();
                return result;
            };
            document.addEventListener('visibilitychange', reportPlay);
        }
        const walkers = [], battlers = [];
        // Keep fractional distances local to movement. Pathfinding, speed
        // settings, destinations, tile counts and save fields stay unchanged.
        ch.distancePerFrame = function () {
            const d = distance.apply(this, arguments);
            return moving === this ? d / 2 : d;
        };
        ch.updateMove = function () {
            if (!inStep || !(scene instanceof Scene_Map)) return move.apply(this, arguments);
            const prev = moving;
            moving = this;
            try {
                const result = move.apply(this, arguments);
                if (this === w.$gamePlayer) sim.moves++;
                if (!sim.mid && this.isMoving()) walkers.push(this);
                return result;
            } finally { moving = prev; }
        };
        battler.updateMove = function () {
            if (!inStep || !(scene instanceof Scene_Battle) || !(this._movementDuration > 0))
                return battleMove.apply(this, arguments);
            // Two half steps give exactly the original endpoint. onMoveEnd
            // must be allowed to start a new, independent movement.
            const d = this._movementDuration;
            sim.battlerMoves++;
            if (d <= .5) {
                this._movementDuration = 1;
                return battleMove.apply(this, arguments);
            }
            this._movementDuration = 2 * d;
            try { return battleMove.apply(this, arguments); }
            finally {
                this._movementDuration /= 2;
                if (!sim.mid) battlers.push(this);
            }
        };
        log.updateWaitCount = function () {
            if (!inStep || !(scene instanceof Scene_Battle) || !(this._waitCount > 0))
                return wait.apply(this, arguments);
            sim.waits++;
            this._waitCount = Math.max(0, this._waitCount - .5);
            if (!sim.mid && this._waitCount > 0) waitWindow = this;
            return true;
        };
        function syncMap(sp) {
            if (!sp || !sp._tilemap) return;
            sp.updateTilemap();
            sp.updateParallax();
            for (const sprite of sp._characterSprites) {
                if (sprite._character) sprite.updatePosition();
            }
            sp.updateShadow();
        }
        function advanceMap(sc) {
            const p = $gamePlayer;
            const x = p.scrolledX(), y = p.scrolledY();
            if (TouchInput._events?.triggered && sc.isMapTouchOk()) {
                const old = TouchInput._triggered, count = sc._touchCount;
                TouchInput._triggered = true;
                try { sc.processMapTouch(); }
                finally { TouchInput._triggered = old; sc._touchCount = count; }
            }
            // A direction may arrive halfway through a simulation pair. Keep
            // discrete OK/cancel and tap edges queued for a single consumer.
            if (!p.isMoving() && !p.isJumping() && sc.isActive() &&
                (Input.dir4 || $gameTemp.isDestinationValid())) {
                p.updateDashing();
                p.moveByInput();
                if (p.isMoving()) walkers.push(p);
            }
            let moved = false;
            for (const o of walkers) {
                if (!o.isMoving() || o.isJumping()) continue;
                o.updateMove();
                if (o === p) moved = true;
            }
            if (!moved && !walkers.length) return;
            if (moved) {
                p.updateScroll(x, y);
                if (p.isInVehicle() && !p._vehicleGettingOn && !p._vehicleGettingOff)
                    p.vehicle().syncWithPlayer();
                if (!p.isMoving()) p.updateNonmoving(true);
            }
            syncMap(sc._spriteset);
        }
        function advanceBattle(sc) {
            if (waitWindow && waitWindow._waitCount > 0) waitWindow.updateWaitCount();
            for (const b of battlers) {
                if (!b.parent || !b._battler || b._movementDuration <= 0) continue;
                b.updateMove();
                b.updatePosition();
            }
            // A command window can consume a fresh tap at 120 Hz. Message
            // boxes, multi-stage script commands and rewards keep their clocks.
            const e = TouchInput._events;
            if (!e || !e.triggered || !sc.isActive() || sc.isBusy() || !sc.isAnyInputWindowActive()) return;
            const win = sc._windowLayer.children.find(o => o instanceof Window_Selectable && o.isOpenAndActive());
            if (!win || !win.isTouchedInsideFrame()) return;
            const old = TouchInput._triggered;
            TouchInput._triggered = true;
            e.triggered = false;
            try { win.processTouch(); }
            finally { TouchInput._triggered = old; }
        }
        sm.updateInputData = function () {
            sim.inputs++;
            if (!half) return input.apply(this, arguments);
            // Sample continuous input twice as often without consuming button
            // edges, resetting audio state, or halving long-press delays.
            Input._pollGamepads();
            Input._updateDirection();
        };
        sm.updateScene = function () {
            if (inStep) return step.apply(this, arguments);
            sim.steps++;
            sim.mid = half;
            half = !half;
            inStep = true;
            try {
                if (!sim.mid) {
                    scene = this._scene;
                    walkers.length = battlers.length = 0;
                    waitWindow = null;
                    sim.regular++;
                    if (scene instanceof Scene_Map) sim.map++;
                    if (scene instanceof Scene_Battle) sim.battle++;
                    return step.apply(this, arguments);
                }
                if (scene !== this._scene || !this._sceneStarted || !scene) return;
                if (scene instanceof Scene_Map) {
                    sim.map++;
                    if (beforeStep) beforeStep(this);
                    advanceMap(scene);
                }
                else if (scene instanceof Scene_Battle) { sim.battle++; advanceBattle(scene); }
            } finally {
                inStep = false;
                if (sim.mid) {
                    scene = waitWindow = null;
                    walkers.length = battlers.length = 0;
                }
            }
        };
        sm._deltaTime = 1/120;
        sim.ready = true;
    };
    // Limit context hints to the actual game canvas. PIXI 4 forwards only
    // selected attributes, so provide these at WebGL context creation.
    const createRenderer = Graphics._createRenderer;
    Graphics._createRenderer = function () {
        const canvas = this._canvas, get = canvas.getContext;
        const own = Object.prototype.hasOwnProperty.call(canvas, 'getContext');
        canvas.getContext = function (name, opts) {
            if (name !== 'webgl' && name !== 'experimental-webgl') return get.apply(this, arguments);
            try {
                const gl = get.call(this, name, Object.assign({}, opts, {
                    powerPreference: 'high-performance', desynchronized: true
                }));
                if (gl) return gl;
            } catch (_) {}
            return get.apply(this, arguments);
        };
        try { return createRenderer.apply(this, arguments); }
        finally {
            if (own) canvas.getContext = get;
            else delete canvas.getContext;
        }
    };
})(window);
