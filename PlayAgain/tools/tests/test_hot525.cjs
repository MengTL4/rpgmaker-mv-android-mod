// Run against the exact MV plugins in an extracted Android 5.2.5 assets/www.
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const source=n=>fs.readFileSync(path.join(process.argv[2],'js/plugins',n+'.js'),'utf8');
const patch=require('../patch/cost525.cjs'),base=patch(source('dsPassiveSkill'),true);
const hot=fs.readFileSync(path.join(__dirname,'../../mod/www/mod/perf525-hot.js'),'utf8');
function fn(src,name){
    const text=src.replaceAll('\r',''),i=text.indexOf(name+' = function');
    assert(i>=0,name);
    const end=text.indexOf('\n};',i);return end<0?text.slice(i):text.slice(i,end+3);
}
const aura=source('MOG_AuraEffect'),yep=source('YEP_X_SkillCooldowns');
function test(fast){
 const ctx=vm.createContext({assert}),run=s=>vm.runInContext(s,ctx);
 const passive=fast?patch(base):base;
 run(`
 var window=globalThis, SceneManager={_scene:{}},Star={SkilsShare:{}},$dataActors=[null,{note:''}];
 function Scene_Battle(){} Scene_Battle.prototype.start=function(){};
 function Game_Battler(){} function Game_Actor(){}
 Game_Actor.prototype=Object.create(Game_Battler.prototype);
 function Game_Enemy(){}
 Game_Enemy.prototype=Object.create(Game_Battler.prototype);
 Game_Enemy.prototype.isEnemy=function(){return true};
 ${fn(source('MOG_CollapseEffects'),'Game_Battler.prototype.loadCollapseNotetags')}
 ${fn(source('MOG_DmgPopupEffects'),'Game_Battler.prototype.setDmgOffset')}
 ${fn(source('EliteEnemy').replaceAll('\n\t};','\n};'),'Game_Enemy.prototype.isElite')}
 function Aura_PlaneA(){} function Aura_PlaneB(){}
 function Sprite(b){this.bitmap=b}
 const ImageManager={load_BattleAuraEffect(n){return n}};
 ${fn(aura,'Game_Battler.prototype.notetags')}
 ${fn(aura,'Aura_PlaneA.prototype.loadFiles')}
 ${fn(aura,'Aura_PlaneB.prototype.loadFiles')}
 ${fn(source('Star_SkilsShare'),'Star.SkilsShare.GetAcEqmeta')}
 var Game_BattlerBase=Game_Battler;
 ${fn(yep,'Game_BattlerBase.prototype.updateCooldowns')}
 ${fn(yep,'Game_BattlerBase.prototype.updateWarmups')}
 let query=null;
 Game_Actor.prototype.cooldownRate=function(skill){
   const previous=query;
   query = { actor: this };
   function old(){return this.equips()[0].rate+this.states()[0].rate+skill.id/3}
   try{return old.apply(this, arguments)}finally{query=previous}
 };
 ${passive.slice(passive.indexOf('var DsScene_Battle_prototype_start'),passive.indexOf('var _Game_Action_prototype_numRepeats'))}
 `);
 if(fast)run(hot);
 return run(`
 const result=[], $gameParty={_battleMembers:[1,2]}, $gameActors={actor(id){return actors[id]}};
 const enemy=new Game_Enemy(),data={note:''};
 enemy.enemy=()=>data;
 for(const note of ['', 'NoElite','noelite','Damage OffSet: -12:30','Collapse Effect: 7',
                    'collapse Animation: 2048','NoElite\\ncollapse effect: 1\\nDamage Offset: 8:9','']){
   data.note=note;
   for(const val of [false,true,0,1,'1','0']){
       enemy._elite=val;enemy._collpaseData=[-1,-1];enemy._dmgOffsetX=enemy._dmgOffsetY=null;
       enemy.setDmgOffset();enemy.loadCollapseNotetags();
       result.push([enemy._collpaseData,enemy._dmgOffsetX,enemy._dmgOffsetY,enemy.isElite()]);
   }
 }
 if(window.PA525Hot)assert(PA525Hot.emptyNotes>0);
 const $dataSkills=[null,{id:1},{id:2}],$gameTroop={_enemies:[]};
 let trace=[],seed=124,calls=0;
 Math.random=()=>{calls++;return (seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296};
 const make=(id)=>Object.assign(new Game_Actor(),{
   _actorId:1, isActor:()=>true,isEnemy:()=>false,isAlive:()=>true,
   actor(){return $dataActors[1]},skills(){return this.rows.slice()},equips(){return this.eq.slice()},states(){return this.st.slice()},
   gainHp(n){trace.push([id,'h',n])},gainMp(n){trace.push([id,'m',n])},gainTp(n){trace.push([id,'t',n])},
   addState(n){trace.push([id,'s',n]);if(n===7)this.rows.push({note:'<StartAEPushState24: 100%>'})},
   mhp:299,mmp:341,rows:[{note:''},{note:''},null],eq:[{note:'<ShareSkill:122>',rate:2}],st:[{note:'',rate:1}]
 });
 const actors=[null,make(1),make(2)],a=actors[1];
 $gameTroop._enemies=[make(5),make(6)];
 const notes=['','no tags','<STARTRECHP: -5%><StartRecMp: 5%><StartRecTp: -3>',
 '<StartPushState7: 100%><StartPushState11: 24%><StartRomActPushState3: 23%>',
 '<StartRomEmePushState2: 80%><StartRomPushState2: 64%><StartWTPushState5: 53%><StartAEPushState3: 72%>',
 'aura effect: 2:battler:1:2:true\\nparticle effect: 1:fx:3:3:4',
 'Aura Effect: 1:blue:2:1:false\\r\\n<ShareSkill:123>\\n<ShareSkill:004>','<StartRecHp: 17><StartRecHp: 2>'];
 for(let i=0;i<128;i++){
   trace=[];calls=0;
   a.rows.length=2;
   a.rows[0].note=notes[i%8];a.rows[1].note=notes[(i>>3)%8];
   $dataActors[1].note=i%3?'':'<ShareSkill:123>\\naura effect: 1:blue:1:4:false';
   a.eq[0].rate=i/7;a.st[0].rate=1-i%3;
   new Scene_Battle().start();
   a._cooldownTurns={1:4,2:3};a._warmupTurns={1:1,2:0};
   a.updateCooldowns();a.updateWarmups();
   const planes=[Aura_PlaneA,Aura_PlaneB].map(C=>{
      const v=new C();v.aura_effect=[-1,'battler',0,0,0];v._particles_sprites=[];v.addChild=()=>{};
      v.loadFiles({_battler:a,bitmap:'actor'});
      return [v.aura_effect,v.visible,v._particles_sprites.length,v.bitmap,v._par_img];
   });
   result.push([trace,calls,planes,a.notetags(true),a._cooldownTurns,a._warmupTurns,
       [122,123,4,'4',999].map(id=>Star.SkilsShare.GetAcEqmeta(a,{id}))]);
 }
 if(window.PA525Hot){
    assert.equal(PA525Hot.skipped.length,0);assert(PA525Hot.starts>0);
    assert.equal(PA525Hot.rates,256);assert.equal(PA525Hot.aura,256);
 }
 JSON.stringify(result)
 `);
}
assert.deepEqual(JSON.parse(test(true)),JSON.parse(test(false)));
console.log('128 entry, random draw, skill mutation, aura, shared skill and cooldown comparisons passed');
