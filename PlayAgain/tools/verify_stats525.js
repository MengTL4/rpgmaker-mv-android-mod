// Only for a guarded suite525 page. Repeat the skill-sharing logic without
// creating a new scene. Restore the downstream handler even if a check fails.
window.__pa525Probe=async({result,run,check})=>{
    const sm=SceneManager,share=Star.SkilsShare,original=share.Sgoto;
    const members=$gameParty.battleMembers();
    const states=result.checks.parameters=[];
    let calls=0;
    share.Sgoto=()=>calls++;
    try{
        for(let i=0;i<10;i++){
            await run('Share.scan',()=>sm.goto(Scene_Menu),2);
            const state=[];
            await run('Passive.stats',()=>{
                for(const actor of members){
                    const values=Array.from({length:8},(_,p)=>actor.param(p));
                    for(let k=0;k<10;k++)values.push(actor.hpRate(),actor.mpRate());
                    state.push(values);
                }
            },2);
            states.push([state,members.map(a=>a.skills().map(s=>s?.id))]);
        }
        check(calls===10 && states.length===10 && members.length===4,'incomplete sharing test');
    }finally{share.Sgoto=original}
};
