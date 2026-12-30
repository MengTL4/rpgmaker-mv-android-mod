// Compare the original trait parser and R6 using the local 5.2.5 database.
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const assert = require('node:assert/strict');
const base = process.argv[2];
const read = name => fs.readFileSync(path.join(base, name), 'utf8');
const source = read('js/plugins/YEP_ElementCore.js');
const i = source.indexOf('DataManager.processElementNotetags2 = function(group)');
assert.ok(i >= 0);
const env = {DataManager:{},PA525Perf:{installed:[],skipped:[]}, ItemManager:{},
    Yanfly:{ElementIdRef:{},Util:{getRange(a,b){return Array.from({length:Math.max(0,b-a+1)},(_,i)=>i+a);}}}};
env.w = env;
const data = key => JSON.parse(read('data/'+key+'.json'));
data('System').elements.forEach((name,id)=>env.Yanfly.ElementIdRef[name.toUpperCase()]=id);
const ctx = vm.createContext(env);
vm.runInContext(source.slice(i,source.indexOf('\n};',i)+3),ctx);
const old = env.DataManager.processElementNotetags2;
const mod = fs.readFileSync(path.join(__dirname,'../../mod/www/mod/perf525.js'),'utf8');
vm.runInContext('const report = PA525Perf;'+mod.slice(mod.indexOf('function patch('),mod.indexOf('function installActors('))+
    mod.slice(mod.indexOf('function installElements('),mod.indexOf('function install()'))+';installElements();',ctx);
const fast=env.DataManager.processElementNotetags2;
assert.notEqual(fast,old);
const notes = ['<ELEMENT ABSORB: 1, 2, 3>\n<ELEMENT AMPLIFY 2: +40%>\n<element amplify 2: -5%>',
    '<ELEMENT REFLECT 4: -7%>\n<FORCE ELEMENT 3 RATE: -10%>\n<ELEMENT NULL>',
    '<Element Magnify 4: +5%>\n<ELEMENT AMPLIFY 3: +11>', '普通说明'];
for (const kind of ['Actors','Classes','Weapons','Armors','Enemies','States']) {
    for (const item of data(kind)) if (item) notes.push(item.note);
}
const group=[null,...notes.concat(notes).map(note=>({note}))];
const expected=group.map(item=>item && {...item});
old(expected);
fast(group);
assert.deepEqual(group,expected);
for (const key of ['elementAbsorb','elementAmplify','elementAmplifyN','elementReflect','elementMagnify','elementForcedRate']) {
    assert.notEqual(group[1][key],group[notes.length+1][key]);
}
group[1].note = '<ELEMENT NULL>';
fast(group);
assert.equal(group[1].elementNull,true);
assert.equal(group[notes.length+1].elementNull,false);
console.log('ElementCore differential passed for',group.length-1,'records');
