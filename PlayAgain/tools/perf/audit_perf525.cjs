// Build a source index from a readable 5.2.5 MOD assets/www directory. Never execute game code.
// node --expose-internals PlayAgain/tools/perf/audit_perf525.cjs <www> [runtime script list JSON]
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const acorn = require('internal/deps/acorn/acorn/dist/acorn');
const walk = require('internal/deps/acorn/acorn-walk/dist/walk');
const root = path.resolve(process.argv[2]);
const read = file => fs.readFileSync(path.join(root, file), 'utf8').replace(/^\uFEFF/, '');
const plugins = JSON.parse(read('js/plugins.js').split(/var\s+\$plugins\s*=/)[1].trim().replace(/;$/, ''));
const enabled = plugins.filter(p => p.status).map(p => p.name);
const startup = new Set(process.argv[3] ? JSON.parse(fs.readFileSync(process.argv[3], 'utf8')) :
    [...Array.from(read('index.html').matchAll(/<script src="([^"]+)"/g), m => m[1]),
        ...enabled.map(name => 'js/plugins/' + name + '.js')]);
const files = fs.readdirSync(root, { recursive: true }).map(p => p.replaceAll('\\', '/'));
const output = { duplicates: enabled.filter((n, i) => enabled.indexOf(n) !== i), missing: [...startup].filter(f => !files.includes(f)),
    scripts: [], hooks: {}, loops: [], costs: [], data: {}, events: [], dynamic: [], errors: [] };
const parse = src => acorn.parse(src, { ecmaVersion: 'latest', locations: true, allowReturnOutsideFunction: true });
const interesting = /^(?:Game_|BattleManager|Scene|Window|Sprite|Graphics|Bitmap|StorageManager|DataManager|ImageManager|AudioManager|ItemManager|JsonEx|TouchInput|Input|Tilemap|WebAudio)/;
const track = /^(?:equips|states|skills|allMembers|members|battleMembers|allItems|items|weapons|armors|events|addedSkills|traits|allTraits|traitObjects|currentClass|gauge[123]|isStateResist|isStateAffected|notetags|getCamelChars|getArrDifference|makeDeepCopy|refresh|drawText|rotateHue|drawIcon|loadBitmap|saveGame|processElementNotetags[12]|getImageData|createObjectURL|revokeObjectURL|addEventListener|removeEventListener|setInterval|clearInterval|setTimeout|eval|stringify|parse)$/;
const isFunc = n => n && /^(FunctionExpression|FunctionDeclaration|ArrowFunctionExpression)$/.test(n.type);
const order = new Map([...startup].map((f, i) => [f,i]));
for (const file of files.filter(f => f.endsWith('.js')).sort((a,b) => (order.get(a) ?? 999) - (order.get(b) ?? 999))) {
    const src = read(file);
    const row = { file, startup: startup.has(file), bytes: Buffer.byteLength(src), lines: src.split('\n').length, functions: 0, calls: 0, loops: 0 };
    output.scripts.push(row);
    let tree;
    try { tree = parse(src); } catch (e) { output.errors.push([file, e.message]); continue; }
    const functions = new Map();
    const name = n => src.slice(n.start,Math.min(n.end,n.start+125)).replace(/\s+/g,'');
    walk.ancestor(tree, {
        AssignmentExpression(n) {
            if (!row.startup || !isFunc(n.right)) return;
            const key = name(n.left);
            if (interesting.test(key)) (output.hooks[key] ||= []).push([file,n.loc.start.line]);
        },
        Function(n, _, ancestors) {
            row.functions++;
            const info = functions.get(n);
            if (!info) return;
            const p = ancestors.at(-2);
            const key = p?.type === 'AssignmentExpression' ? name(p.left) : n.id?.name || '';
            const stats = { file, line: n.loc.start.line, key, calls: info.calls };
            if (info.loop.length) output.loops.push({...stats, loop: info.loop});
            output.costs.push(stats);
        },
        CallExpression(n, _, ancestors) {
            row.calls++;
            const k = n.callee.property?.name || n.callee.name;
            if (!row.startup || !track.test(k)) return;
            let i = ancestors.length - 2, loop = false;
            for (; i >= 0 && !isFunc(ancestors[i]); i--) {
                if (/^(For|While|DoWhile)/.test(ancestors[i].type)) loop = true;
            }
            if (i < 0) return;
            const fn = ancestors[i];
            if (!functions.has(fn)) functions.set(fn, { calls: {}, loop: [] });
            const rec = functions.get(fn);
            rec.calls[k] = (rec.calls[k] || 0) + 1;
            if (loop) rec.loop.push([k,n.loc.start.line]);
        },
        Statement(n) {
            if (/^(For|While|DoWhile)/.test(n.type)) row.loops++;
        }
    });
}
function event(key, list, trigger, id) {
    const counts = {};
    let script = '';
    for (const c of list) {
        counts[c.code] = (counts[c.code] || 0) + 1;
        if ([355,655].includes(c.code)) script += c.parameters[0] + '\n';
        if (c.code === 111 && c.parameters[0] === 12) script += c.parameters[1] + '\n';
        if (c.code === 122 && c.parameters[3] === 4) script += c.parameters[4] + '\n';
    }
    const risk = script.match(/\b(?:for|while|filter|map|forEach|setInterval|setTimeout|saveGame|refresh|allItems|events|skills|JSON|eval|gainItem|addState|loadBitmap|push|splice)\b/g) || [];
    output.events.push({key, trigger, id, commands:list.length, counts, script:script.length, risk});
}
for (const f of files.filter(f => f.startsWith('data/') && f.endsWith('.json'))) {
    let data;
    try {data = JSON.parse(read(f));} catch (e) {output.errors.push([f,e.message]); continue;}
    const file = path.basename(f,'.json');
    output.data[file] = { count: Array.isArray(data) ? data.filter(Boolean).length : 1 };
    if (/^Map\d+$/.test(file)) {
        output.data[file].count = data.events.filter(Boolean).length;
        for (const e of data.events.filter(Boolean)) e.pages.forEach((p,i) =>
            event(file + '/' + e.id + '/' + i, p.list, p.trigger, p.conditions.switch1Valid ? p.conditions.switch1Id : null));
    } else if (file === 'CommonEvents') {
        for (const e of data.filter(Boolean)) event('CE/' + e.id, e.list, e.trigger, e.switchId);
    } else if (file === 'Troops') {
        for (const e of data.filter(Boolean)) e.pages.forEach((p,i) => event('Troop/' + e.id + '/' + i, p.list, p.span, null));
    } else if (Array.isArray(data)) {
        for (const e of data.filter(Boolean)) {
            const text = [e.note || '',e.damage?.formula || ''].join('\n');
            const hits = text.match(/(?:\b(?:for|while|eval|refresh|gainItem|setInterval|setTimeout|makeDeepCopy|saveGame|allItems|loadBitmap)\s*\(|\$data\w+\.length)/g);
            if (hits) output.dynamic.push([file,e.id,hits]);
        }
    }
}
console.log(JSON.stringify(output,null,1));
if (output.errors.some(([file]) => startup.has(file) || file.startsWith('data/')) || output.missing.length) {
    process.exitCode = 1;
}
