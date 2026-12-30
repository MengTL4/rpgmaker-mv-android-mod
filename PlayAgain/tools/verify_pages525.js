// Guarded suite only. No player names or file contents are exported.
window.__pa525Probe=async({go,run,scene,result,check})=>{
    check(window.__suiteGuard525,'test page');
    function hash(data){
        let h=2166136261;
        for(let i=0;i<data.length;i++)h=Math.imul(h^(typeof data==='string'?data.charCodeAt(i):data[i]),16777619);
        return h>>>0;
    }
    function pixels(w){
        const b=w.contents;
        return hash(b._context.getImageData(0,0,b.width,b.height).data);
    }
    const status=result.checks.statusPages=[];
    await go('Scene_Status');
    const menu=scene(),selector=menu._statusWindow;
    for(let n=0;n<3;n++){
        if(n)await run('Actor.'+n,()=>menu.nextActor(),4);
        for(let i=0;i<=menu._pageWindows.length;i++){
            const id=i%menu._pageWindows.length;
            await run('Page.'+id,()=>selector.select(id),5);
            const page=menu._pageWindows[id];
            check(page.visible && page._actor===menu.actor(),'visible actor');
            status.push([id,page._actor.actorId(),pixels(page)]);
        }
    }
    const a=$gameParty.leader(),star=Star.XdRsData_hangUp;
    star.ActSkilllist=a;star.IsActSkill=false;
    const tp=a._tp;
    await go('Star_Scene_AutomaticCombatSkill');
    const win=scene()._AutomaticCombatSkill;
    check(a._tp===tp && win.GetActSkills.length>1,'tp');
    result.checks.plan=[win.GetActSkills.map(x=>[x.id,x._GetId]),hash(JSON.stringify(win.IndexBol)),
        hash(JSON.stringify($gameParty._XdRsData_hangUp_ActSkill)),pixels(win)];
    const index=Window_EnemyBookIndex.prototype,refresh=index.refresh;
    const books=result.checks.enemyLists=[];
    index.refresh=function(){
        const random=Math.random;
        let calls=0,seed=567;
        try{
            Math.random=()=>{calls++;seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296};
            const value=refresh.apply(this,arguments);
            const rows=this._list.map(e=>[e.enemyId(),e._hp,e._mp,e._elite,e._states,e.extraLSMax,
                e._exp[1],e._exp[50],e._ParamCache2,e.need_refresh_param,e._bosshp_meter]);
            books.push([calls,rows.length,hash(JSON.stringify(rows)),pixels(this)]);
            return value;
        }finally{Math.random=random}
    };
    try{
        await go('Scene_EnemyBook');
        const list=scene()._indexWindow;
        for(const id of [0,Math.floor(list.maxItems()/2),list.maxItems()-1,0]){
            await run('Book.'+id,()=>list.select(id),4);
            check(list.index()===id && list._list[id] instanceof Game_Enemy,'book cursor');
        }
        check(books.length>=2,'book refresh');
    }finally{index.refresh=refresh}
};
