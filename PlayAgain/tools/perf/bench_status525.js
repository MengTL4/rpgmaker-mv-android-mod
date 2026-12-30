// Compare actor transitions in one session. The control disables the passive
// lookup only within onActorChange, leaving other menu optimizations in place.
window.__pa525Probe=async({go,scene,run,check,result})=>{
    check(window.__suiteGuard525,'test page');
    await go('Scene_Status');
    const s=scene(),draw=PA525Reads.drawStatus,proto=Scene_Status.prototype,change=proto.onActorChange;
    const next=window.__newChange||change;
    check(String(next).includes('PA525Reads.drawStatus'),'method');
    const log=result.switches=[];
    try{
        proto.onActorChange=next;
        for(let i=0;i<10;i++){
            const fast=[false,true,true,false][i%4];
            PA525Reads.drawStatus=fast?draw:(actor,fn)=>fn();
            for(let j=0;j<4;j++){
                const n=PA525Reads.compareHits;
                await run('Actor.'+(fast?'index':'base'),()=>s.nextActor(),3);
                const actor=s.actor(),hits=PA525Reads.compareHits-n;
                check(s._pageWindows.every(w=>w._actor===actor),'actor');
                check(fast?hits>0:hits===0,'index scope');
                log.push([i,fast,actor.actorId(),result.rows.at(-1).sync,hits]);
            }
        }
    }finally{PA525Reads.drawStatus=draw;proto.onActorChange=change}
};
