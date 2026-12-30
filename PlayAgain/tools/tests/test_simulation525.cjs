// Exercise paired 120 Hz steps in isolation from the APK and user data.
'use strict';
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const scripts = ['simulation','frame'].map(name =>
    fs.readFileSync(path.join(__dirname, '../../mod/www/mod/perf525-' + name + '.js'), 'utf8'));

function run(hz, speed) {
    class Scene_Map { isActive() { return true; } }
    class Scene_Battle {}
    class Game_CharacterBase {
        x = 0;
        arrivals = 0;
        distancePerFrame() { return 1/16; }
        updateMove() { this.x = Math.min(this.x + this.distancePerFrame(), 1); }
        isMoving() { return this.x < 1; }
        isJumping() { return false; }
        isInVehicle() { return false; }
        scrolledX() { return this.x; }
        scrolledY() { return 0; }
        updateScroll() {}
        updateNonmoving() { this.arrivals++; }
    }
    class Sprite_Battler {
        _movementDuration = 10;
        _battler = {};
        parent = {};
        offset = 0;
        ended = 0;
        updateMove() {
            if (this._movementDuration > 0) {
                this.offset += (100 - this.offset)/this._movementDuration;
                this._movementDuration--;
                if (this._movementDuration === 0) this.ended++;
            }
        }
        updatePosition() {}
    }
    class Window_BattleLog {
        _waitCount = 10;
        updateWaitCount() {
            if (this._waitCount > 0) { this._waitCount -= 1; return true; }
            return false;
        }
    }
    const map = new Scene_Map(), fight = new Scene_Battle();
    const p = new Game_CharacterBase(), b = new Sprite_Battler(), log = new Window_BattleLog();
    let time = 0, original = 0, inputs = 0, polls = 0;
    const Graphics = {frameCount: 0, render() { this._rendered = true; this.frameCount++; }};
    const sm = {
        _deltaTime: 1/60, _scene: map, _sceneStarted: true, _accumulator: 0, _currentTime: 0,
        _getTimeInMsWithoutMobileSafari() { return time; },
        updateInputData() { inputs++; },
        updateScene() {
            original++;
            if (this._scene === map) { if (p.isMoving()) p.updateMove(); }
            else { b.updateMove(); log.updateWaitCount(); }
        },
        update() {
            const t = this._getTimeInMsWithoutMobileSafari();
            this._accumulator += (t-this._currentTime)*speed/1000;
            this._currentTime = t;
            while (this._accumulator >= this._deltaTime) {
                this.updateInputData();
                this.updateScene();
                this._accumulator -= this._deltaTime;
            }
            Graphics.render(this._scene);
        }
    };
    const env = {Graphics, SceneManager:sm, Game_CharacterBase, Sprite_Battler, Window_BattleLog,
        Scene_Map, Scene_Battle, TouchInput:{}, Input:{_pollGamepads(){polls++;},_updateDirection(){}},
        $gameTemp:{isDestinationValid(){return false;}}, $gamePlayer:p, Utils:{isMobileSafari(){return false;}}};
    env.window = env;
    const ctx = vm.createContext(env);
    for (const src of scripts) vm.runInContext(src, ctx);
    const sim = env.PA525Simulation;
    assert.ok(sim.ready);
    assert.equal(sm._deltaTime,1/120);
    for (let i=1;i<=hz*3;i++) {
        time = i * 1000/hz;
        sm.update(time);
        assert.equal(p.x, Math.min(sim.steps/32,1));
        assert.equal(p.distancePerFrame(),1/16);
    }
    assert.equal(p.arrivals,1);
    while (sim.steps%2) { sm.updateInputData(); sm.updateScene(); }
    assert.ok(Math.abs(sim.steps - 360*speed) <= 1);
    assert.equal(inputs,original);
    assert.equal(polls,original);
    assert.ok(Math.abs(Graphics.frameCount - 180) <= 1);
    sm._scene = fight;
    for (let i=1;i<=30;i++) {
        sm.updateInputData(); sm.updateScene();
        assert.equal(log._waitCount,Math.max(0,10-i/2));
        assert.equal(b.offset,Math.min(100,i*5));
        assert.equal(b.ended,Number(i>=20));
    }
    assert.equal(sim.battle,30);
    assert.equal(sim.battlerMoves,20);
    assert.equal(sim.waits,20);
    assert.equal(sim.regular*2,sim.steps);
}
for (const hz of [50,60,90,120,144]) for (const speed of [1,4]) run(hz,speed);
console.log('10 simulation checks passed (movement, waiting, input, completion, play time)');
