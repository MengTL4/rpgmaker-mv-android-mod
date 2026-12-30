// Deterministic checks of the display loop, without any APK data.
const assert = require('node:assert/strict');
const vm = require('node:vm');
const source = require('node:fs').readFileSync(
    require('node:path').join(__dirname, '../../mod/www/mod/perf525-frame.js'), 'utf8');

function check(hz, speed) {
    class Scene_Map {}
    class Sprite_Character {}
    const scene = new Scene_Map();
    const tile = {origin: {x: 0, y: 0}, children: []};
    const player = Object.assign(new Sprite_Character(), {
        x: 0, y: 15, visible: true, parent: tile, rotation: 0, alpha: 1,
        scale: {x: 1, y: 1, set(x,y) { this.x = x; this.y = y; }}
    });
    tile.children.push(player);
    scene._spriteset = {_tilemap: tile};
    let time = 0, ticks = 0, throws = false;
    const draws = [];
    const Graphics = {
        frameCount: 0, _skipCount: 0,
        render() {
            draws.push(player.x);
            assert.equal(player.x, tile.origin.x);
            if (throws) throw Error('renderer error');
            this._rendered = true;
            this.frameCount++;
        }
    };
    const sm = {
        _currentTime: 0, _scene: scene, _sceneStarted: true, _deltaTime: 1/60, _accumulator: 0,
        _getTimeInMsWithoutMobileSafari() { return time + 2; },
        updateScene() {
            assert.equal(player.x, ticks * 3);
            ticks++;
            player.x = tile.origin.x = ticks * 3;
            player.scale.x = ticks % 2 ? 1.1 : 1;
        },
        update() {
            const t = this._getTimeInMsWithoutMobileSafari();
            this._accumulator += (t - this._currentTime) * speed / 1000;
            this._currentTime = t;
            while (this._accumulator >= this._deltaTime) {
                this.updateScene();
                this._accumulator -= this._deltaTime;
            }
            Graphics.render(scene);
        }
    };
    const env = {SceneManager: sm, Graphics, Scene_Map, Sprite_Character,
        performance: {now: () => time}, Utils: {isMobileSafari: () => false}};
    env.window = env;
    vm.runInNewContext(source, env);
    for (let frame = 1; frame <= 5 * hz; frame++) {
        time = frame * 1000 / hz;
        sm.update(time);
        assert.equal(player.x, ticks * 3);
        assert.equal(player.scale.x, ticks % 2 ? 1.1 : 1);
    }
    assert.ok(Math.abs(ticks - 300 * speed) <= 1);
    assert.ok(Math.abs(Graphics.frameCount - 300) <= 1);
    assert.equal(draws.length, hz * 5);
    for (let i = 5; i < draws.length; i++) {
        assert.ok(Math.abs(draws[i] - draws[i-1] - 180 * speed / hz) < 1e-5);
    }
    assert.equal(env.PA525Frames.lowRate, hz <= 60);
    assert.equal(env.PA525Frames.failed, false);
    throws = true;
    assert.throws(() => sm.update(time + 20), /renderer error/);
    assert.equal(player.x, ticks * 3);
    assert.equal(tile.origin.x, ticks * 3);
    assert.equal(player.scale.x, ticks % 2 ? 1.1 : 1);
}
for (const hz of [50,60,90,120,144]) for (const speed of [1,4]) check(hz, speed);
console.log('10 frame cadence, timing and transform restoration checks passed');
