// Exercise the exact plugin before and after the build step, isolated from saves and the game.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const patch = require('../patch/race525.cjs');
const www = process.argv[2];
const source = patch(fs.readFileSync(path.join(www, 'js/plugins/Star_EnemyRace.js'), 'utf8'), true);
const fast = patch(source);
assert.equal(patch(fast), fast);
assert.equal(patch(fast, true), source);
assert.throws(() => patch(source.replace('target.notetags()[a]', '[]')));
if (process.argv[3]) assert.equal(fast, fs.readFileSync(process.argv[3], 'utf8'));
const enemies = JSON.parse(fs.readFileSync(path.join(www, 'data/Enemies.json'), 'utf8')).filter(Boolean);
const damage = {type: 1};
let base, actor, subject, reads, calls;
function load(src) {
    function Action() {}
    Action.prototype.makeDamageValue = () => { calls++; return base; };
    const ctx = { Game_Action: Action, PluginManager: {parameters: () => ({
        EnemyRaceName: JSON.stringify(Array.from({length:15}, (_,i) => i))
    })}, $dataSkills: [null, {damage}], $gameActors: {actor: () => actor} };
    vm.runInNewContext(src, ctx);
    const a = new Action();
    a.item = () => ({id:1});
    a.subject = () => subject;
    return (target, crit) => {
        reads = calls = 0;
        a._subjectActorId = subject._actorId;
        const result = a.makeDamageValue(target, crit);
        assert.equal(ctx.Star.EnemyRace.GetAction, a);
        assert.equal(calls, 1);
        return result;
    };
}
const original = load(source), updated = load(fast);
function battler(id) {
    const meta = {EnemyRaceRe01:'12', EnemyRaceBo01:'15%', EnemyRaceRe14:'-10', EnemyRaceBo14:'-2％'};
    return { _actorId:id, note:'<ENEMYRACE: 1>',
        equips: () => [null, {meta}], skills: () => [{meta}, {meta:{}}], states: () => [{meta}],
        notetags() { reads++; return this.note.split(/[\r\n]+/); } };
}
actor = battler(1);
const enemy = battler(0);
let checks = 0, before = 0, after = 0;
function compare(target, crit) {
    const a = original(target,crit);
    before += reads;
    const b = updated(target,crit);
    after += reads;
    assert.equal(a, b);
    assert(reads <= 2);
    checks++;
}
for (const note of ['', '<EnemyRace: 1>\r\n<ENEMYRACE: 1>\n<ENEMYRACE: 14>', '<ENEMYRACE: 0>', 'abc']) {
    enemy.note = note;
    for (damage.type of [1,2,3,4,5,6]) for (base of [-1023.45,0,1,100,1234.5]) {
        for (const crit of [false,true]) for (subject of [actor,enemy]) {
            compare(actor,crit);
            compare(enemy,crit);
        }
    }
}
damage.type = 1;
for (const e of enemies) {
    enemy.note = e.note;
    subject = actor;
    compare(enemy, false);
    subject = enemy;
    compare(actor, true);
}
console.log({enemies:enemies.length, checks, readsBefore:before, readsAfter:after});
