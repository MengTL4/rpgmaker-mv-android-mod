// Exercise the APK's real YEP loops, including scripted warmups that change
// equipment/state between skills. Run using the extracted Android 5.2.5 www.
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path'),assert=require('node:assert/strict');
const patch=require('../patch/cooldown525.cjs');
const shipped=fs.readFileSync(path.join(process.argv[2],'js/plugins/YEP_X_SkillCooldowns.js'),'utf8');
const raw=patch(shipped,true);
assert.equal(patch(patch(raw)),patch(raw));
assert.equal(patch(patch(raw),true),raw);
assert.throws(()=>patch(raw+' '),/Unexpected/);
const names=['cooldownDuration','cooldownRate','flatCooldownChange','flatWarmupChange'];
function run(source){
    const methods=[];
    for(const [type,list] of [['Game_BattlerBase',['getWarmupMods','startWarmups']],['Game_Battler',names],['Game_Actor',names]]){
        for(const name of list){
            const i=source.indexOf(type+'.prototype.'+name+' = function(');
            assert.ok(i>=0);
            methods.push(source.slice(i,source.indexOf('\n};',i)+3));
        }
    }
    return vm.runInNewContext(`
      function Game_BattlerBase(){} function Game_Battler(){} function Game_Actor(){}
      Game_Battler.prototype=Object.create(Game_BattlerBase.prototype);
      Game_Actor.prototype=Object.create(Game_Battler.prototype);
      ${methods.join('\n')}
      const a=new Game_Actor(),$gameSwitches={_data:[]},$gameVariables={_data:[]};
      function mods(i){
        const o={};
        for(const name of ['CooldownDuration','CooldownRate','CooldownChange','WarmupChange']){
          const n=name[0].toLowerCase()+name.slice(1);
          o[n]={[i%7]:i%4===0?0:1.1+i/60};
          o['stype'+name]={[i%3]:i%2?-0.5:1.7};
          o['global'+name]=name.endsWith('Change')?i%5-2:1+i/240;
        }
        return o;
      }
      const db=Array.from({length:20},(_,i)=>mods(i));
      const results=[];let worn=[],states=[],reads=0;
      a.equips=()=>{reads++;return worn.slice()};
      a.states=()=>{reads++;return states.slice()};
      a.actor=()=>db[0];a.currentClass=()=>db[1];
      a._warmupTurns={};a.setWarmup=(id,v)=>{a._warmupTurns[id]=v;results.push(v)};
      a.mutate=()=>{worn.reverse();states.push(db[5]);worn[1]=db[4]};
      for(let i=0;i<1024;i++){
        worn=Array.from({length:14},(_,j)=>(i+j)%6?db[(i+j)%20]:null);
        states=db.slice(0,i%11);
        const skill={id:i%9,stypeId:i%4,warmup:i%7,warmupEval:''};
        for(const key of ${JSON.stringify(names)})results.push(a[key](skill));
        a.allSkills=()=>[skill,{...skill,id:2,warmupEval:'a.mutate()'},skill];
        a.startWarmups();
      }
      ({results,reads})
    `);
}
const before=run(raw),after=run(patch(raw));
assert.equal(after.results.length,7168);
assert(after.results.every((v,i)=>Number.isFinite(v)&&Object.is(v,before.results[i])));
assert.equal(after.reads,20480);
console.log('4,096 modifiers and 3,072 warmup writes match, list reads',before.reads,'->',after.reads);
