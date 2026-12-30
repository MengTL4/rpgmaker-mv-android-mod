// Exercise the original and patched 5.2.5 callback bodies, including skills
// that move in the list when learned or forgotten in the middle of a loop.
const assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const read=n=>fs.readFileSync(path.join(process.argv[2],'js/plugins',n+'.js'),'utf8');
const share=require('../patch/share525.cjs'),passive=require('../patch/cost525.cjs');
for(const [patch,file] of [[share,'Star_SkilsShare'],[passive,'dsPassiveSkill']]){
    const original=patch(read(file),true),fast=patch(original);
    assert.equal(original,patch(fast,true));
    assert.equal(fast,patch(fast));
}
function test(fast){
    const code=passive(read('dsPassiveSkill'),!fast);
    function method(name){
        const i=code.indexOf(name+' = function');
        assert(i>=0,name);
        return code.slice(i,code.indexOf('};',i)+2);
    }
    return vm.runInNewContext(`
    var Star={};
    const SceneManager={goto(){},_scene:null},Utility={};
    function Game_Actor(id){this._actorId=id}
    function Scene_Map(){}
    SceneManager._scene=new Scene_Map();
    const $dataActors=[null,{note:''},{note:''},{note:''},{note:''}];
    const party=[null,...[1,2,3,4].map(id=>new Game_Actor(id))];
    const $gameActors={actor:id=>party[id]},$gameParty={_actors:[1,2,3,4],_battleMembers:[1,2,0,4]};
    const db=Array.from({length:90},(_,id)=>({id,meta:{},note:''}));
    let reads=0,actions=[],checks=[];
    const p=Game_Actor.prototype;
    p.learnSkill=function(id){
        actions.push([this._actorId,id]);
        if(!this.ids.includes(id)){this.ids.push(id);this.ids.sort((a,b)=>a-b)}
    };
    p.forgetSkill=function(id){
        actions.push([this._actorId,-id]);this.ids=this.ids.filter(i=>i!==id);
    };
    p.equips=function(){reads++;return this.worn.slice()};
    p.skills=function(){reads++;return this.ids.map(i=>db[i])};
    const _Game_Actor_param=function(i){return Number(i)+200};
    ${method('Utility.calcParamBoost')}
    ${method('Game_Actor.prototype.iteratePassiveSkill')}
    ${method('Game_Actor.prototype.paramPlusBoost')}
    ${method('Game_Actor.prototype.param')}
    ${share(read('Star_SkilsShare'),!fast)}
    for(let k=0;k<64;k++){
        const types=[1,2,3];
        for(const row of db){
            const i=row.id;
            row.meta={Share:(i+k)%13===1?'ShareSkill':'',AMchange:k%2===1&&i%4===0,
              passiveARMM01:i%7===1?'-15%':'',passiveWPNM02:i%3===1?'9%':''};
            row.note=i%19===0?'<ShareSkill:'+((i+k)%44+1)+'>':'';
        }
        for(const a of party.slice(1)){
            a.ids=db.filter(s=>s.id && (s.id+k+a._actorId)%3!==1).map(s=>s.id);
            a.worn=Array.from({length:14},(_,j)=>j===3?null:{
                note:j===1?'<ShareLearnSkill:3><ShareLearnSkill:6><ShareSkill:2>':'',
                etypeId:types[j%3],atypeId:1,wtypeId:2,
                params:Array.from({length:8},(_,i)=>(i+k+j)%4===0?34:(i+k)%2?-5:0)
            });
        }
        SceneManager.goto(Scene_Map);
        for(const a of party.slice(1)){
            checks.push(a.ids.slice());
            for(let i=0;i<8;i++)checks.push([a.param(i),a.param(String(i)),a.paramPlusBoost(i)]);
        }
    }
    ({output:JSON.stringify([actions,checks,$gameParty.GetShareEqSkills]),reads,events:actions.length})
    `);
}
const original=test(false),fast=test(true);
assert(original.output===fast.output,'skill mutations or passive values differ');
assert(fast.reads<original.reads);
console.log('64 party changes + 2048 parameter checks passed',fast.events,'learn/forget events',original.reads,'->',fast.reads,'list reads');
