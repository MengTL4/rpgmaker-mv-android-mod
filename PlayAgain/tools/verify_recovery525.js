// Run in the suite's disposable copy. Compare the same stock recovery
// items, actors and random stream, without changing a slot on disk.
window.__pa525Probe=async({result,run,check})=>{
    const party=$gameParty,actors=party.battleMembers();
    const source=party._XdRsData_hangUp_RecoveryHMP;
    const rows=result.checks.recovery=[];
    const before=Math.random;
    let seed=525,draws=0;
    const next=()=>{draws++;seed=(Math.imul(1664525,seed)+1013904223)>>>0;return seed/4294967296};
    for(const [field,id] of [['GetMpArrItems',12],['GetHpArrItems',11]]){
        const pool=source[field]?.filter(x=>x[0]).map(x=>$dataItems[x[1]])||[];
        const valid=item=>item && item.consumable && item.scope===7 &&
            item.effects.length && item.effects.every(f=>f.code===id) && !item.damage.type;
        const item=pool.find(valid)||party.items().find(valid)||$dataItems.find(valid);
        if(!item)continue;
        check(!DataManager.isIndependent(item),'need a regular potion');
        // Only this in-memory inventory is affected. Respect the item's stack cap.
        party.gainItem(item,32);
        const count=Math.min(32,party.numItems(item));
        check(count>=4,'too few potions');
        await run('Recovery.'+id,()=>{
            try{
                Math.random=next;
                for(let i=0;i<count;i++){
                    const a=actors[i%actors.length];
                    if(id===12)a.setMp(0);
                    else a.setHp(1);
                    const initial=party.numItems(item);
                    a.useItem(item);
                    XdRsData.hangUp.HMPapplyItem(a,item);
                    rows.push([a.actorId(),item.id,a.hp,a.mp,a.tp,a._states.slice(),
                        initial,party.numItems(item),draws]);
                    check(initial-1===party.numItems(item),'potion cost');
                }
            }finally{Math.random=before}
        });
    }
    check(rows.length>0 && draws>0,'missing recovery sequence');
};
