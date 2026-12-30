/* High refresh drawing for 5.2.5. Simulation is installed separately. */
(function (w) {
    'use strict';
    if (w.PA525Frames || !w.SceneManager || !w.Graphics) return;
    const clock = w.PA525Frames = {draws: 0, moving: 0, failed: false, batched: 0, lowRate: false};
    const sm = SceneManager, run = sm.run;
    const slots = [];
    let count = 0, owner = null, set = null, stamp = 0, last = 0, remainder = 0, cadence = 0;
    function clear() {
        for (let i = 0; i < count; i++) slots[i].o = slots[i].parent = null;
        count = 0;
        owner = set = null;
    }
    function remember(o, origin) {
        if (!o || (!origin && (!o.visible || !o.parent))) return;
        const e = slots[count] || (slots[count] = {});
        e.o = o;
        e.parent = o.parent;
        e.x = o.x;
        e.y = o.y;
        e.angle = o.rotation;
        e.alpha = o.alpha;
        if (!origin) { e.sx = o.scale.x; e.sy = o.scale.y; }
        e.origin = origin;
        count++;
    }
    function capture(scene) {
        clear();
        const sp = scene && scene._spriteset;
        if (!sp || !sm._sceneStarted) return;
        owner = scene;
        set = sp;
        if (scene instanceof Scene_Map && sp._tilemap) {
            remember(sp._tilemap.origin, true);
            if (sp._parallax) remember(sp._parallax.origin, true);
            for (const child of sp._tilemap.children) {
                if (child instanceof Sprite_Character || child === sp._destinationSprite ||
                    child === sp._shadowSprite) remember(child, false);
            }
        } else if (scene instanceof Scene_Battle && sp._battleField) {
            remember(sp._battleField, false);
            for (const child of sp._battleField.children) {
                if (child instanceof Sprite_Battler || child instanceof Sprite_Damage ||
                    child instanceof Sprite_Animation || child.constructor.name === 'Sprite_Residual') {
                    remember(child, false);
                    const cells = child._cellSprites || (child instanceof Sprite_Damage && child.children);
                    if (cells) for (const cell of cells) remember(cell, false);
                }
            }
        }
    }
    function position(fraction) {
        let changes = 0;
        for (let i = 0; i < count; i++) {
            const e = slots[i], o = e.o;
            if (!e.origin && (!o.visible || o.parent !== e.parent)) continue;
            const dx = o.x - e.x, dy = o.y - e.y;
            // Never sweep through teleports, a map wrap or an animation reset.
            if (!(Math.abs(dx) < 48 && Math.abs(dy) < 48)) continue;
            const angle = e.origin ? 0 : o.rotation - e.angle;
            const fade = e.origin ? 0 : o.alpha - e.alpha;
            const sx = e.origin ? 0 : o.scale.x - e.sx, sy = e.origin ? 0 : o.scale.y - e.sy;
            if (!dx && !dy && !angle && !fade && !sx && !sy) continue;
            e.tx = o.x; e.ty = o.y; e.ta = o.alpha; e.tr = o.rotation;
            e.scaled = (sx || sy) && Math.abs(sx) < .25 && Math.abs(sy) < .25;
            if (e.scaled) { e.tsx = o.scale.x; e.tsy = o.scale.y; }
            e.edit = true;
            const physics = w.PA525Simulation?.ready && !e.origin && o instanceof Sprite_Battler;
            if (dx && !physics) o.x = e.x + dx * fraction;
            if (dy && !physics) o.y = e.y + dy * fraction;
            if (angle && Math.abs(angle) < 0.5) o.rotation = e.angle + angle * fraction;
            if (fade && Math.abs(fade) < 0.3) o.alpha = e.alpha + fade * fraction;
            if (e.scaled) o.scale.set(e.sx + sx * fraction, e.sy + sy * fraction);
            changes++;
        }
        if (changes) clock.moving++;
    }
    function undo() {
        for (let i = count-1; i >= 0; i--) {
            const e = slots[i];
            if (!e.edit) continue;
            const o = e.o;
            o.x = e.tx; o.y = e.ty;
            if (!e.origin) { o.alpha = e.ta; o.rotation = e.tr; }
            if (e.scaled) o.scale.set(e.tsx, e.tsy);
            e.edit = false;
        }
    }
    function install() {
        const update = sm.update, now = sm._getTimeInMsWithoutMobileSafari;
        const step = sm.updateScene, draw = Graphics.render;
        if (Utils.isMobileSafari() || typeof now !== 'function' || sm._deltaTime !== 1/60) return;
        sm.update = function (time) {
            // Use the WebView vsync timestamp instead of sampling a busy JS thread midway through a frame.
            stamp = Number.isFinite(time) && time > 0 && time >= this._currentTime ? time : 0;
            try { return update.apply(this, arguments); }
            finally { stamp = 0; }
        };
        sm._getTimeInMsWithoutMobileSafari = function () {
            return stamp || now.apply(this, arguments);
        };
        function beforeStep(manager) {
            const dual = w.PA525Simulation?.ready;
            const map = dual && manager._scene instanceof Scene_Map;
            if (!clock.failed && manager._accumulator < manager._deltaTime * (dual && !map ? 3 : 2)) {
                try {
                    // On a 50 Hz panel the map alternates between two and three
                    // physics steps per frame. Sample only the last one.
                    if (map && !clock.lowRate) clear();
                    else capture(manager._scene);
                }
                catch (_) { clear(); clock.failed = true; }
            }
        }
        sm.updateScene = function () {
            beforeStep(this);
            return step.apply(this, arguments);
        };
        Graphics.render = function (scene) {
            const time = stamp || performance.now();
            const dt = last ? time - last : 1000/60;
            last = time;
            // Older synchronized contexts can present more frames at 120 Hz
            // with the original filter. Keep that fallback for those devices.
            if (dt > 0 && dt < 35) {
                cadence = cadence ? cadence + (dt - cadence) / 8 : dt;
                if (cadence < 12) clock.lowRate = false;
                if (cadence > 15) clock.lowRate = true;
            }
            // The engine stores playtime in 60 Hz units. Never count an extra draw as another tick.
            remainder += dt > 0 && dt < 250 ? dt * .06 : 1;
            const amount = Math.floor(remainder + 1e-6);
            remainder -= amount;
            const before = this.frameCount;
            const active = count && !clock.failed && scene === owner && scene._spriteset === set &&
                !this._skipCount && sm._accumulator >= 0 && sm._accumulator < sm._deltaTime;
            if (active) {
                try {
                    const sim = w.PA525Simulation;
                    const fraction = sm._accumulator / sm._deltaTime;
                    position(sim?.ready && scene instanceof Scene_Battle ?
                        (fraction + Number(sim.mid)) * .5 : fraction);
                }
                catch (_) { undo(); clear(); clock.failed = true; }
            }
            try {
                const result = draw.apply(this, arguments);
                if (this._rendered) clock.draws++;
                if (this.frameCount === before + 1) this.frameCount = before + amount;
                return result;
            } finally {
                if (active) undo();
            }
        };
        clock.ready = true;
        if (w.PA525Simulation) w.PA525Simulation.install(beforeStep);
    }
    // SAN_canying uses dozens of separate render targets for the same blue
    // trail filter. Its full desaturation reduces HSL to lightness. Do that
    // in the sprite shader so adjacent trails can share one draw call.
    function prepareTrails() {
        if (!w.PIXI || PIXI.VERSION !== '4.5.4' || !PIXI.SpriteRenderer || !PIXI.glCore) return;
        const vertex = `
            precision highp float;
            attribute vec2 aVertexPosition, aTextureCoord;
            attribute vec4 aColor;
            attribute float aTextureId;
            uniform mat3 projectionMatrix;
            varying mediump vec2 uv;
            varying mediump vec4 vc;
            varying mediump float idx;
            void main() {
                gl_Position = vec4((projectionMatrix * vec3(aVertexPosition,1.)).xy,0.,1.);
                uv = aTextureCoord;
                vc = aColor;
                idx = aTextureId;
            }`;
        class Trails extends PIXI.SpriteRenderer {
            onContextChange() {
                this.ready = false;
                super.onContextChange();
                const gl = this.renderer.gl, original = this.shader, n = this.MAX_TEXTURES;
                this.lowLatency = !!gl.getContextAttributes()?.desynchronized;
                if (n < 2 || !original.attributes.aTextureId) return;
                const units = new Int32Array(n), bindings = {};
                for (const key of Object.keys(original.attributes)) bindings[key] = original.attributes[key].location;
                let sampler = '';
                for (let i = 0; i < n; i++) {
                    units[i] = i;
                    if (i) sampler += 'else ';
                    if (i < n - 1) sampler += 'if (idx < ' + (i + .5) + ') ';
                    sampler += 'c = texture2D(uSamplers[' + i + '], uv);\n';
                }
                const fragment = `
                    precision mediump float;
                    varying mediump vec2 uv;
                    varying mediump vec4 vc;
                    varying mediump float idx;
                    uniform sampler2D uSamplers[${n}];
                    void main() {
                        vec4 c;
                        ${sampler}
                        c *= vc;
                        float l = .5 * (min(min(c.r,c.g),c.b) + max(max(c.r,c.g),c.b));
                        gl_FragColor = vec4(l, l, min(1.,l+c.a), c.a);
                    }`;
                try {
                    const shader = new PIXI.glCore.GLShader(gl, vertex, fragment, null, bindings);
                    shader.bind();
                    shader.uniforms.uSamplers = units;
                    this.shader = shader;
                    original.destroy();
                    this.ready = true;
                } catch (e) {
                    console.warn('Trail shader unavailable', e);
                } finally {
                    this.renderer._activeShader = null;
                }
            }
        }
        PIXI.WebGLRenderer.registerPlugin('pa525Trails', Trails);
        const r = Graphics._renderer;
        if (r && r.gl && !r.plugins.pa525Trails) {
            const plugin = r.plugins.pa525Trails = new Trails(r);
            r.bindVao(null);
            plugin.onContextChange();
        }
        clock.fastTrails = true;
        clock.installTrail = function (type) {
            const draw = type.renderWebGL;
            if (!draw || type._pa525Batch) return;
            type._pa525Batch = true;
            type.renderWebGL = function (renderer) {
                const plugin = renderer.plugins.pa525Trails, filters = this._filters;
                const u = this._colorFilter && this._colorFilter.uniforms, c = u && u.colorTone;
                if (!clock.fastTrails || !plugin || !plugin.ready || (!clock.lowRate && !plugin.lowLatency) ||
                    this.pluginName !== 'sprite' ||
                    !filters || filters.length !== 1 || filters[0] !== this._colorFilter ||
                    !filters[0].enabled || this._mask || this.children.length || this.blendMode !== 0 ||
                    this.tint !== 0xffffff || !this.texture.baseTexture.premultipliedAlpha ||
                    !c || c[0] || c[1] || c[2] !== 255 || c[3] !== 255 || u.hue ||
                    u.brightness !== 255 || u.blendColor[3]) return draw.apply(this, arguments);
                this._filters = null;
                this.pluginName = 'pa525Trails';
                try {
                    clock.batched++;
                    return draw.apply(this, arguments);
                } finally {
                    this._filters = filters;
                    this.pluginName = 'sprite';
                }
            };
        };
    }
    try { prepareTrails(); } catch (e) { console.warn('Trail batching unavailable', e); }
    if (sm._scene) install();
    else sm.run = function () {
        install();
        return run.apply(this, arguments);
    };
})(window);
