function battleMenuTest(stress525) {
 if (!window.__petTest || SceneManager._scene.constructor!==Scene_Map) throw Error("need guarded map");
 const core=__RMMOD_CORE, cfg=core.reactiveState(v=>v), active=core.getList('pet').find(r=>r.active);
 const saved={...cfg}, p=$gameParty, skills=core.pets.catalog(active);
 const team=skills.find(s=>s.target==='全队'&&!p.members().some(a=>a.isLearnedSkill(s.id)));
 const b=window.__menuBattle={rolls:0,repeats:0,maxRepeat:0,counts:[],cacheMismatch:0,items:0,grants:0,popups:0,late:0,pet:team.id};
 b.edit=core.pets.edit(active,team.id,true);
 Object.assign(cfg,{dropmult:3,invincible:true,onehit:true,surehit:true});
 const drop=Game_Enemy.prototype.makeDropItems;
 Game_Enemy.prototype.makeDropItems=function(){
   const old=this._treasure.checked, n=this._treasure.item.length;
   const list=drop.apply(this,arguments);
   if(old){b.repeats++;if(n!==list.length)b.cacheMismatch++}
   else{b.rolls++;b.counts.push(list.length);b.maxRepeat=Math.max(b.maxRepeat,list.length-this.enemy().dropItems.length)}
   return list;
 };
 let phase=0,depth=0;
 b.nested=0;b.stockDelta=0;b.capped=0;b.full={};b.different=[];
 const qty=()=>[p._items,p._weapons,p._armors].reduce((n,bag)=>n+Object.values(bag).reduce((sum,x)=>sum+(Number(x)||0),0),0);
 const pickup=SpriteEnemyTrP.prototype.gainDropItems;
 SpriteEnemyTrP.prototype.gainDropItems=function(){
   b.popups++;b.items+=this._enemy._treasure.item.length;
   const start=qty(),full=b.capped;
   phase=1;try{return pickup.apply(this,arguments)}finally{
      phase=0;
      const count=qty()-start;
      b.stockDelta+=count;
      if(count+b.capped-full!==this._enemy._treasure.item.length)b.different.push([this._enemy._treasure.item.length,count,b.capped-full]);
   }
 };
 const end=BattleManager.gainDropItems;
 BattleManager.gainDropItems=function(){
   phase=2;try{return end.apply(this,arguments)}finally{phase=0}
 };
 const gain=p.gainItem;
 p.gainItem=function(it,n){
   if(!depth&&phase===1&&n>0&&DataManager.isItem(it)&&!DataManager.isIndependent(it)&&this.numItems(it)>=this.maxItems(it)){
      b.capped+=n;b.full[it.id]=(b.full[it.id]||0)+n;
   }
   if(n>0&&phase)b[depth>0?'nested':phase===1?'grants':'late']+=n;
   depth++;
   try{return gain.apply(this,arguments)}finally{depth--}
 };
 b.finish=()=>{
   const s=window.__stress525;
   if(!s.done)return {pending:true,entered:s.entered,returned:s.returned,stopped:SceneManager._stopped};
   Object.assign(cfg,saved);
   return {...b,finish:undefined,shared:p.members().map(a=>a.isLearnedSkill(team.id)),
           perf:{wins:s.wins,returns:s.returned,awards:s.awards,actions:s.applied,ms:s.ms,stopped:s.stopped,err:s.error}};
 };
 return stress525({speed:4,troop:394,seconds:65,rounds:3});
}
