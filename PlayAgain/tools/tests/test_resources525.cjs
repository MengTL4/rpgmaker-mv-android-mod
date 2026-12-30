/* Differential checks against the game libraries, no writes to saves or game data. */
'use strict';
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const assert = require('node:assert/strict');
const www = path.resolve(process.argv[2]);
const lz = require(path.join(www, 'js/libs/lz-string.js'));
const encode = lz.compressToBase64, decode = lz.decompressFromBase64;
const core = fs.readFileSync(path.join(www,'js/rpg_core.js'),'utf8');
function Bitmap() {}
const ctx = {Bitmap, LZString:lz, btoa, atob, TextDecoder, SceneManager:{}, Uint8Array, Uint32Array, Uint8ClampedArray};
ctx.window = ctx;
vm.createContext(ctx);
const offset = core.indexOf('Bitmap.prototype.rotateHue =');
assert(offset > 0);
vm.runInContext(core.slice(offset, core.indexOf('\n};',offset)+3),ctx);
const rotate = Bitmap.prototype.rotateHue;
const script = fs.readFileSync(path.join(__dirname,'../../mod/www/mod/perf525-resources.js'),'utf8');
vm.runInContext(script,ctx);
assert(ctx.PA525Resources.save && ctx.PA525Resources.hue);
let checks = 0, state = 1069;
function next() { state = state * 16807 % 2147483647; return state; }
function roundTrip(text) {
    const old = encode(text), fresh = lz.compressToBase64(text);
    assert(old === fresh, 'encoded bytes differ at input length ' + text.length);
    assert(lz.decompressFromBase64(old) === text, 'read old save');
    assert(decode(fresh) === text, 'old game read fresh save');
    checks++;
}
for (const size of [1024,65535,65536,65537,131072,260001,524288,1048576]) {
    roundTrip(Buffer.from(Uint8Array.from({length:Math.ceil(size*.75)}, () => next() % 256)).toString('base64').slice(0,size));
    roundTrip('ABCabc09+/'.repeat(Math.ceil(size/10)).slice(0,size));
}
roundTrip('存档测试'.repeat(32000));
roundTrip('A'.repeat(130000));
// Exercise the enlarged LZ dictionary beyond the old 20-bit cutoff.
roundTrip(Buffer.from(Uint8Array.from({length:2900000},()=>next()%256)).toString('base64'));
for (const file of process.argv.slice(3)) {
    const raw = fs.readFileSync(file,'utf8').trim();
    const unpacked = decode(raw);
    assert(lz.decompressFromBase64(raw) === unpacked);
    roundTrip(unpacked);
}
let images = 0;
for (const limit of [1, 256, 8192, 16777216]) {
    const colors = Uint32Array.from({length: 131072}, () => (next()%limit) | ((next()%256)<<24));
    for (const degree of [0, -45, 180, 236, 405]) {
        function draw(fn) {
            const data = new Uint8ClampedArray(colors.slice().buffer);
            const target = {width:512,height:256,_context:{getImageData:()=>({data}),putImageData(){}},_setDirty(){}};
            fn.call(target,degree);
            return Buffer.from(data.buffer);
        }
        assert(draw(rotate).equals(draw(Bitmap.prototype.rotateHue)), 'RGBA mismatch ' + limit + '/' + degree);
        images++;
    }
}
console.log({checks, images});
