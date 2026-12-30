// Differential tests using the exact 5.2.5 hang-up sort and item comparators.
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path'),assert=require('node:assert/strict');
const read=name=>fs.readFileSync(path.join(process.argv[2],'js/plugins',name+'.js'),'utf8').replaceAll('\r','');
const src=read('XdRs_HangUp'),code=fs.readFileSync(path.join(__dirname,'../../mod/www/mod/perf525-read.js'),'utf8');
const ctx=vm.createContext({assert}),run=s=>vm.runInContext(s,ctx);
run(`
const window=globalThis, SceneManager={_scene:{}},Star={XdRsData_hangUp:{ActSkilllist:{_name:'队员'}}},$gameParty={};
function Game_Actor(){} function Game_BattlerBase(){} function Game_Party(){}
function Window_ItemList(){} function Star_Window_AutomaticCombatSkill(){}
window.Star_Window_AutomaticCombatSkill=Star_Window_AutomaticCombatSkill;
const Yanfly=window.Yanfly={Item:{Game_Party_armors:function(){const list=this.a;return list.filter(function(i){return !!i;})}}};
let reading=null,key='armors';
Game_Party.prototype.armors=function(){if(reading && reading.party)return reading[key];return this.a.filter(Boolean).sort(this.independentItemSort)};
`);
for(const [s,name] of [[src,'Star.NumToThreeNum'],[src,'Star_Window_AutomaticCombatSkill.prototype.RefmakeCommandList'],
    [read('YEP_ItemCore'),'Game_Party.prototype.independentItemSort']]){
    const pos=s.indexOf(name+' = function');
    assert.ok(pos>=0);
    run(s.slice(pos,s.indexOf('\n};',pos)+3));
}
run('const raw=Star_Window_AutomaticCombatSkill.prototype.RefmakeCommandList');
run(code);
run(`
const fast=Star_Window_AutomaticCombatSkill.prototype.RefmakeCommandList;
assert.notEqual(raw,fast);
assert(PA525Reads.installed.includes('armors'));
let seed=312;
const rnd=n=>(seed=(Math.imul(seed,1664525)+1013904223)>>>0)%n;
for(let n=1;n<=32;n++){
  for(let t=0;t<25;t++){
    const list=Array.from({length:n},(_,i)=>({id:1000+rnd(30),_GetId:rnd(4)}));
    const index=Object.fromEntries(list.map((_,i)=>['Skill'+i,t%2?i+1:rnd(n)+1]));
    const set=t%4?'Skill'+rnd(n):null;
    if(set)index[set]=Math.max(1,index[set]-1);
    function test(fn){
        const item={IndexBol:{...index},GetActSkills:list,setBol:set};
        $gameParty._XdRsData_hangUp_ActSkill={};
        Star.XdRsData_hangUp.ActSkilltemporary={};
        fn.call(item);
        return [item.IndexBol,Star.XdRsData_hangUp.ActSkilltemporary,$gameParty._XdRsData_hangUp_ActSkill];
    }
    assert.deepEqual(test(fast),test(raw));
  }
}
const party=new Game_Party();
party.a=Array.from({length:1024},(_,i)=>({id:i,baseItemId:rnd(31)}));
for(let i=0;i<200;i++){
    const arr=party.a;
    if(i%3===0)arr[rnd(arr.length)].baseItemId=rnd(50);
    if(i%5===0)arr[rnd(arr.length)]={id:i,baseItemId:rnd(50)};
    if(i%7===0)arr.reverse();
    const expected=arr.slice().sort(party.independentItemSort);
    party.armors().pop();
    const actual=party.armors();
    assert.equal(actual.length,expected.length);
    assert(actual.every((v,j)=>v===expected[j]));
}
`);
console.log('800 order/turn-map comparisons and 200 large inventory mutations passed');
// Isolate the real YEP panel refresh and the APK's comparison wrapper. The
// panel runs the same code on two different actors and on repeated paints.
const panel=vm.createContext({assert}),draw=s=>vm.runInContext(s,panel);
const core=read('YEP_EquipCore');
function method(name){
    const pos=core.indexOf("Window_StatCompare.prototype."+name+" = function");
    assert.ok(pos>=0);
    return core.slice(pos,core.indexOf('\n};',pos)+3);
}
draw(`
const w=globalThis,stats={installed:[],skipped:[]},has=(fn,...m)=>typeof fn==='function'&&m.every(x=>String(fn).includes(x));
function Window_StatCompare(){}
${method("refresh")}
${method("drawItem")}
${method("drawParamDifference")}
function A(v){this.rows=v;this.reads=0}
A.prototype.skills=function(){/* screen!==this merged.apply */ this.reads++;return this.rows.slice()};
A.prototype.iteratePassiveSkill=function(key,f){/* passiveEXTTP passive.apply */
    this.skills().forEach(x=>{if(x&&x.meta[key])f(x.meta[key])});
};
A.prototype.param=function(i){/* Star.Warehouse.Game_Actor_prototype_param */
    const values=[];
    this.skills().pop();
    this.iteratePassiveSkill("passive"+(i%4),v=>values.push(v));
    return values;
};
const p=new Window_StatCompare();
p.contents={clear(){}};
p.drawDarkRect=p.drawParamName=p.drawRightArrow=()=>{};
p.lineHeight=()=>24;
p.drawCurrentParam=function(y,i){out.push(this._actor.param(i));if(fail)throw Error('paint')};
p.drawNewParam=function(y,i){out.push(this._tempActor.param(i))};
p.drawParamDifference=function(y,i){out.push(this._tempActor.param(i),this._actor.param(i))};
let out=[],fail=false;
const make=x=>Array.from({length:350},(_,i)=>i%7?{meta:{['passive'+(i%4)]:i+x}}:null);
p._actor=new A(make(0));p._tempActor=new A(make(110));
const before=p.refresh;
${code.slice(code.indexOf('function installComparison('),code.indexOf('function install(){'))}
installComparison(A.prototype);
assert.deepEqual(stats.installed,['compare']);
for(let i=0;i<20;i++){
    p._actor.rows.reverse();
    p._tempActor.rows[i]={meta:{passive2:i,passive3:-i}};
    out=[];before.call(p);
    const expected=out;
    out=[];p._actor.reads=p._tempActor.reads=0;p.refresh();
    assert.deepEqual(out,expected);
    assert.equal(p._actor.reads,1);assert.equal(p._tempActor.reads,1);
}
fail=true;
assert.throws(()=>p.refresh(),/paint/);
p._actor.rows=[];
assert.equal(p._actor.skills().length,0);
`);
console.log('20 comparison panels and cleanup on exception passed');

const hud=vm.createContext({assert});
vm.runInContext(`
const w=globalThis,stats={installed:[],skipped:[]},has=(fn,...m)=>typeof fn==='function'&&m.every(x=>String(fn).includes(x));
function Scene_Battle(){}
function Sprite_Actor(){}
function Window_BattleSideTP(){}
const SceneManager={_scene:new Scene_Battle()};
w.PA525Frames={ready:true,draws:2};
let $dataSkills=Array.from({length:70},()=>({meta:{}}));
$dataSkills[1].meta={passiveEXTTP:'10',SvPngFd:'2'};
$dataSkills[4].meta={SvPngFd:'3'};
$dataSkills[69].meta={passiveEXTTP:'40'};
function Actor(){this._skills=Array.from({length:60},(_,i)=>i+1);this._equipSuitsSkillIDs=[1,69]}
const a=Actor.prototype;
a.refresh=function(){};
a.addedSkills=function(){return this._equipSuitsSkillIDs};
a.skills=function(){return [...new Set(this._skills.concat(this.addedSkills()).map(i=>$dataSkills[i]))]};
a.iteratePassiveSkill=function(key,f){this.skills().forEach(s=>{if(s.meta[key])f(s.meta[key])})};
const tp=a.maxTp=function(){let v=100;this.iteratePassiveSkill('passiveEXTTP',n=>v+=Number(n));return v};
a.SvPngFd=function(){/* current.actor */
    const scan=list=>list.map(s=>s.meta.SvPngFd).filter(Boolean);return scan(this.skills());
};
Sprite_Actor.prototype.updateFrame=function(){
    const current = { actor: this._actor };
    if(this.fail)throw Error('frame');
    return current.actor.SvPngFd();
};
Window_BattleSideTP.prototype.checkRefreshConditions=function(){
    const last={},a=this._actor;
    if(this.fail)throw Error('gauge');
    return last.max !== a.maxTp() && a.maxTp();
};
${code.slice(code.indexOf('const scale=a.SvPngFd,passive='),code.indexOf('        installComparison(a);'))}
assert.deepEqual(stats.installed,['hudFrame','hud']);
const s=new Sprite_Actor(),g=new Window_BattleSideTP(),one=new Actor(),two=new Actor();
s._actor=g._actor=one;
assert.equal(g.checkRefreshConditions(),150);
assert.deepEqual(s.updateFrame(),['2','3']);
assert.equal(stats.hudScans,1);assert.equal(stats.hudHits,2);
$dataSkills[1].meta.passiveEXTTP='20';one._equipSuitsSkillIDs=[1];
assert.equal(g.checkRefreshConditions(),120);
one._skills.reverse();assert.deepEqual(s.updateFrame(),['3','2']);
g._actor=two;assert.equal(g.checkRefreshConditions(),160);
$dataSkills[2].meta.passiveEXTTP='7';$dataSkills[2].meta.SvPngFd='7';
assert.equal(one.maxTp(),127);assert.deepEqual(one.SvPngFd(),['3','7','2']);
one.refresh();assert.deepEqual(s.updateFrame(),['3','7','2']);
PA525Frames.draws++;assert.equal(g.checkRefreshConditions(),167);
g.fail=s.fail=true;
assert.throws(()=>g.checkRefreshConditions(),/gauge/);assert.throws(()=>s.updateFrame(),/frame/);
$dataSkills[3].meta={passiveEXTTP:'1',SvPngFd:'1'};
assert.equal(two.maxTp(),168);assert.deepEqual(one.SvPngFd(),['3','1','7','2']);
assert.equal(one.skills().length,60);
g.fail=s.fail=false;PA525Frames.failed=true;
assert.equal(g.checkRefreshConditions(),168);
assert.deepEqual(s.updateFrame(),['3','1','7','2']);
`,hud);
console.log('HUD skill order, deduplication, actor/refresh/draw invalidation and live gameplay passed');
