(function(){
  if(!window.__petTest || !(SceneManager._scene instanceof Scene_Map))throw Error("guard");
  const core=__RMMOD_CORE,cfg=core.reactiveState(x=>x),initial=cfg.dropmult,rand=Math.random;
  const e=new Game_Enemy(445,0,0),base=e.enemy();
  const entry=base.dropItems.find(d=>d.kind===1&&d.dataId===306);
  const data={...base,dropItems:[entry]};
  e.enemy=()=>data;
  const stats={id:base.id,enemy:base.name,entry,name:$dataItems[306].name,n:10000,mults:[],extra:[]};
  try{
    for(const m of [1,3,1]){
      cfg.dropmult=m;
      let hits=0,peak=0;
      for(let i=0;i<stats.n;i++){
        Math.random=()=>(i+.5)/stats.n;
        e._treasure={checked:false,item:[],needPopup:false};
        let items=e.makeDropItems();
        if(items.length){
          if(items[0]!==$dataItems[306])throw Error('unexpected id');
          hits++;
          peak=Math.max(peak,items.length);
        }
      }
      stats.mults.push({m,hits,peak});
    }
  }finally{cfg.dropmult=initial;Math.random=rand}
  const [lo,hi,back]=stats.mults;
  if(lo.hits<=0||Math.abs(3*lo.hits-hi.hits)>2||lo.hits!==back.hits||stats.mults.some(x=>x.peak!==1))throw Error(JSON.stringify(stats));
  const a=core.actions,actor=$gameParty.members()[0],id=actor.actorId();
  const test=(k,v)=>{if(!v)throw Error(k);stats.extra.push(k)};
  for (const k of ['item','weapon','armor','actor','pet','map','switch','variable','skill'])test('browse '+k,core.getList(k).length>0);
  for (const k of ['item','weapon','armor']){
    const testItem=core.getList(k).find(d=>!d.count && d.id>0 && d.name);
    const give=a.giveItem(k,testItem.id,1);
    test('give '+k,give.startsWith('ok')&&core.itemCount(k,testItem.id)===1);
    test('remove '+k,a.setItemCount(k,testItem.id,0).startsWith('ok')&&!core.itemCount(k,testItem.id));
  }
  const sid=core.getList('skill').find(x=>x.id>5&&!actor.isLearnedSkill(x.id)).id;
  test('character learn',a.skillLearn(id,sid).startsWith('ok')&&actor.isLearnedSkill(sid));
  test('character forget',a.skillForget(id,sid).startsWith('ok')&&!actor.isLearnedSkill(sid));
  for(const [key,obj,kind] of [['setSwitch',$gameSwitches,'switch'],['setVar',$gameVariables,'variable']]){
    const i=core.getList(kind).at(-1).id,value=obj.value(i),newValue=kind==='switch'?!value:33;
    try{a[key](i,newValue);test(kind,obj.value(i)===newValue)}finally{a[key](i,value)}
  }
  test('recovery',a.actorRecover(id).startsWith('ok')&&actor.hp===actor.mhp);
  return stats
})()
