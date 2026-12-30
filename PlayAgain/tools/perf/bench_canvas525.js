// Device-only exercise. Use suite525.py --tasks probe in a disposable save.
window.__pa525Probe=async({run,go,check,scene,result})=>{
    await go('Scene_Equip');
    const panel=scene()._helpWindow;
    check(panel instanceof Sprite_ItemHelp && panel===window.Star_helpWindow && panel.parent,'missing tooltip');
    const items=$gameParty.battleMembers().flatMap(a=>a.equips()).filter(x=>x?.descParams?.length);
    check(items.length>1,'need at least two equipped items');
    const steps=result.checks.tips=[];
    for(let i=0;i<96;i++){
        const item=items[i%items.length];
        await run('Tip.'+i,()=>{
            panel.updatePos(0,0,{x:240,y:160,width:40,height:40});
            panel.setItem(item);
            check(panel.visible && panel.bitmap.height>1 && panel.item===item,'empty tooltip');
            const layers=scene().children.filter(c=>c instanceof Window_ItemHelp);
            steps.push([item.id,panel.bitmap.width,panel.bitmap.height,panel.x,panel.y,layers.length]);
            check(layers.length<=4,'leaked background');
        },2);
    }
};
