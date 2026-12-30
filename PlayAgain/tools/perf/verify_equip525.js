// Disposable page. Capture the last visible comparison after each synchronous
// command. Text readbacks and the extra actor reads are not timing metrics.
window.__pa525Probe=async({result,go,run,check,scene})=>{
    const panels=result.checks.selections=[];
    await go('Scene_Equip');
    const s=scene(),slot=s._slotWindow,win=s._itemWindow,cmp=s._compareWindow;
    const actor=s.actor(),items=actor.equips();
    function shot(){
        const b=cmp.contents,data=b._context.getImageData(0,0,b.width,b.height).data;
        let h=2166136261;
        for(const v of data)h=Math.imul(h^v,16777619);
        panels.push([slot.index(),win.index(),slot.active,win.active,
            s._helpWindow.item?.id,cmp._tempActor?.equips().map(v=>v?.id),h>>>0]);
    }
    for(const index of [0,1,3,5,7,10]){
        if(index>=slot.maxItems()||!actor.isEquipChangeOk(index))continue;
        await run('Preview.'+index,()=>{
            s.commandEquip();shot();
            slot.select(index);shot();
            slot.deactivate();
            s.onSlotOk();shot();
            if(win.maxItems()>1){win.select(win.maxItems()-1);shot()}
            win.deactivate();
            s.onItemCancel();shot();
            slot.deactivate();
            s.onSlotCancel();shot();
        },2);
        check(actor.equips().every((v,i)=>v===items[i]),'changed equipment');
    }
    check(panels.length>=6,'no slot');
    result.transient=window.PA525Loot?.transient;
};
