// Guarded WebView only. Compare this output against an unmodified R20 run.
window.__pa525Probe=async({run,go,scene,check,result,raf})=>{
    const actors=$gameParty.battleMembers();
    const rows=result.checks.sheets=[],panels=result.checks.gear=[],tips=result.checks.tips=[];
    function pixels(b){
        const rgba=b._context.getImageData(0,0,b.width,b.height).data;
        let hash=2166136261;
        for(let i=0;i<rgba.length;i++)hash=Math.imul(hash^rgba[i],16777619);
        return [b.width,b.height,hash>>>0];
    }
    await go('Scene_Skill');
    const live=scene()._itemWindow;
    // Use the same window class offscreen so the command cursor cannot change
    // its category between paint and readback.
    const win=new Window_SkillList(live.x,live.y,live.width,live.height);
    check(win.constructor===Window_SkillList,'unexpected skill window');
    const plugin=window.PA525Paint;
    for(const actor of actors){
        for(const type of [1,2]){
            win._actor=actor;
            win._stypeId=type;
            win.makeItemList();
            if(!win.maxItems())continue;
            for(const offset of [0,Math.floor(win.maxTopRow()/2),win.maxTopRow()]){
                win._scrollY=offset*win.itemHeight();
                const first=win.topIndex();
                const list=win._data.slice(first,first+win.maxPageItems());
                await run('Paint.skills',()=>win.refresh(),1);
                const hash=pixels(win.contents);
                rows.push([actor.actorId(),type,first,hash,
                    actor._ParamCache2.slice(),actor._sparamCache2.slice(),
                    actor.need_refresh_param.slice(),actor.need_refresh_sparam.slice(),
                    list.map(s=>[s.id,win.isEnabled(s),actor.skillMpCost(s),actor.skillHpCost(s),actor.skillTpCost(s)])]);
            }
        }
    }
    check(rows.length>=12,'insufficient skill rows');
    await go('Scene_Equip');
    const panel=scene()._compareWindow;
    for(const actor of actors){
        panel.setTempActor(null);panel.setActor(actor);
        const gear=actor.equips();
        for(let slot=0;slot<gear.length;slot++){
            if(!gear[slot])continue;
            const preview=PA525Loot.copyActor(actor);
            preview.forceChangeEquip(slot,null);
            await run('Paint.compare',()=>panel.setTempActor(preview),1);
            panels.push([actor.actorId(),slot,pixels(panel.contents),actor._ParamCache2.slice(),
                preview._ParamCache2.slice(),actor.need_refresh_param.slice(),preview.need_refresh_param.slice()]);
        }
    }
    const equipped=actors.flatMap(a=>a.equips()).filter(o=>o?.descParams?.length);
    const sw=RJO.SW,saved={...sw};
    try{
        const tip=new Sprite_ItemHelp(360);
        for(const o of equipped.slice(0,12)){
            await run('Paint.tip',()=>tip.setItem(o),1);
            tips.push([o.id,pixels(tip.bitmap)]);
        }
    }finally{Object.assign(sw,saved)}
    check(tips.length===12 && panels.length===54,'incomplete gear test');
    result.paint=plugin;
};
