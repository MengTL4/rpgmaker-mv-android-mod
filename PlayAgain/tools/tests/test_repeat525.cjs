// Compare the exact patched and stock dsPassiveSkill methods, including
// denial after a weapon grant and random draws for consumable items.
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const patch=require('../patch/cost525.cjs');
const input=fs.readFileSync(path.join(process.argv[2],'js/plugins/dsPassiveSkill.js'),'utf8');
const raw=patch(input,true);
assert.equal(patch(patch(input),true),raw);
const data=Array.from({length:31},(_,i)=>({stypeId:i%3}));
function load(s){
    const c=vm.createContext({$dataSkills:data});
    const section=(from,to)=>s.slice(s.indexOf(from),s.indexOf(to,s.indexOf(from)));
    vm.runInContext(`
        function Game_Action(){}
        function Game_Actor(){}
        Game_Action.prototype.numRepeats=function(){return this.base};
        Game_Actor.prototype.isEquipAtypeOk=Game_Actor.prototype.isEquipWtypeOk=function(){return this.initial};
        var draws=0,rand=0;
        Math.random=function(){draws++;return rand};
        ${section('var _Game_Action_prototype_numRepeats','var _Game_Action_prototype_itemCri')}
        ${section('var _Game_Actor_isEquipWtypeOk','var _Game_Actor_actionPlusSet')}
    `,c);
    return c;
}
const base=load(raw),fast=load(patch(raw));
let n=0;
for(let i=0;i<4096;i++){
    const tag=('00'+(i%17)).slice(-2);
    const row={meta:{atk:i%4===0?'+2':undefined},
        note:'<AgainUseAll: 9%> <AgainUseZj: 8%> <AgainUseMf: -2%> <AgainUse'+(i%31)+': 7%>'};
    if(i&1)row.meta.passiveEWPNAll=true;
    if(i&2)row.meta['passiveEARM'+tag]=true;
    if(i&4)row.meta['passiveEWPN'+tag]=true;
    if(i&8)row.note+=' <RemoveWeaponS: 71><RemoveWeaponS: '+(i%17)+'>';
    const actor={initial:!!(i&16),skills:()=>[null,row,row],states:()=>[row],equips:()=>[row,null],
        iteratePassiveSkill(tag,fn){for(const o of this.skills())if(o?.meta[tag])fn(o.meta[tag])}};
    const action={_item:{_dataClass:i&32?'item':'skill',_itemId:i%31},_subjectActorId:i&64,
        base:(i%4)+1.5,subject:()=>actor};
    const evaluate=c=>{
        const p=c.Game_Actor.prototype;
        c.draws=0;c.rand=i%101/101;
        return [p.isEquipWtypeOk.call(actor,i%17),p.isEquipAtypeOk.call(actor,i%17),
            c.Game_Action.prototype.numRepeats.call(action),c.draws];
    };
    const expected=evaluate(base);
    assert.equal(expected[3],1);
    assert.deepEqual(evaluate(fast),expected);
    n++;
}
console.log(n,'weapon, armor, repeat and RNG checks passed');
