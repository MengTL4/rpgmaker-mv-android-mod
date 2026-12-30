// Compare the actual APK plugin bodies, including the existing 0 vs false
// return convention and the globally selected action used by the plugin.
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const patch=require('../patch/cost525.cjs');
const raw=patch(fs.readFileSync(path.join(process.argv[2],'js/plugins/dsPassiveSkill.js'),'utf8'),true);
const hot=fs.readFileSync(path.join(__dirname,'../../mod/www/mod/perf525-hot.js'),'utf8');
function run(fast){
    const src=fast?patch(raw):raw;
    const hit=src.slice(src.indexOf('var _Game_Action_prototype_isCertainHit'),src.indexOf('var _Game_Action_prototype_itemHit'));
    const damage=src.slice(src.indexOf('var HarmRE = 0;'),src.indexOf('var HarmRI = 1;'));
    return vm.runInNewContext(`
        var window=globalThis,SceneManager={};
        ${fast?hot:''}
        function Game_Action(){}
        const a=new Game_Action(),p=Game_Action.prototype;
        p.isCertainHit=()=>false;p.isPhysical=t=>t.physical;p.isMagical=t=>!t.physical;
        ${hit}
        p.resist=function(target,critical){
            ${damage}
            return [HarmRE,CriticalHarmRE,DeHarmRE];
        };
        const $dataSystem={elements:Array(12)},$dataSkills=[null,{damage:{}},{damage:{}}];
        const Star={dsPassiveSkill:{GetAction:a}},out=[];
        const subject={_actorId:1},target={};
        let items=[],reads=0;
        function record(k){
            const notes={SufferCriticalHarmRe:k%2?'20%':'-2'};
            for(let i=0;i<12;i++){
                const slot=('0'+i).slice(-2);
                notes['passiveHarmRe'+slot]=String(k+i*4);
                notes['DepassiveHarmRe'+slot]=k%3?'-2':i+'%';
            }
            const o={note:'',meta:new Proxy(notes,{get(obj,key){reads++;return obj[key]}})};
            items.push(o);return o;
        }
        for(const actor of [subject,target]){
            const eq=[null,record(1),record(2)],st=[record(3)],sk=Array.from({length:22},(_,i)=>record(i+4));
            actor.equips=()=>eq;actor.states=()=>st;actor.skills=()=>sk;
        }
        a.subject=()=>subject;a.item=()=>({id:1});a._item={};
        let n=0;
        for(const id of [-1,0,1,2,3,4,5,6,7,8,9,10,11,12,100,1.5,'4','',null,undefined]){
            for(let k=0;k<128;k++,n++){
                $dataSkills[1].damage={type:[1,5,2,1][k%4],elementId:id};
                $dataSkills[2].damage={elementId:11};
                Star.dsPassiveSkill.GetAction=(k%13===0)?{item:()=>({id:2})}:a;
                target._actorId=k&1;a._subjectActorId=k&2;
                a.Ble=k&4;target.physical=!!(k&8);a._item._dataClass=(k&16)?'item':'skill';
                const o=items[n%26];
                o.note=['','<SkillCertainHit: 12><skillcertainhit: 01>','<SkillCertainHit: 2>','<SkillCertainHit: 1>'][n%4];
                o.meta.SkillCertainHits=n%5===0;
                out.push([a.resist(target,!!(k&32)),a.isPhysical(target),a.isMagical(target),a.isCertainHit()]);
                o.note='';o.meta.SkillCertainHits=false;
            }
        }
        ({data:JSON.stringify(out),reads})
    `);
}
const a=run(false),b=run(true);
assert(a.data===b.data,'damage/critical/hit comparisons differ');
assert(b.reads<a.reads);
console.log({checks:JSON.parse(a.data).length,readsBefore:a.reads,readsAfter:b.reads});
