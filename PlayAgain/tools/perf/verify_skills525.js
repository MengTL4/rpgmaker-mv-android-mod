// In-memory differential check. Run as the final task in a fresh test page.
async function skillCheck525({run,check,scene,ready,result}) {
    check(window.__suiteGuard525 && scene() instanceof Scene_Map,'guarded map only');
    const list=result.checks.skills=[], party=$gameParty;
    // Do not let elapsed time advance the troop's turn between the cost and
    // selection probes. makeAction looks up a different key on each turn.
    // Only this differential test pauses battle progression. The timed
    // stress tests run normal battles on their own page.
    const rng=Math.random, update=BattleManager.update;
    BattleManager.update=function(){};
    let seed=12345, draws=0;
    Math.random=()=>{draws++;seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296};
    try {
        await run('Skills.enter',()=>{
            BattleManager.setup(394,true,true);
            SceneManager.push(Scene_Battle);
        },6,ready('Scene_Battle'));
        const turn=$gameTroop._turnCount;
        result.checks.selectionTurn=turn;
        for(const a of party.battleMembers()){
            const skills=a.skills(), active=skills.filter(s=>s.stypeId===1||s.stypeId===2);
            const ids=v=>v.map(o=>o?.id);
            const r={id:a.actorId(),order:ids(skills),states:ids(a.states()),params:Array.from({length:8},(_,n)=>a.param(n))};
            list.push(r);
            const idx=a.actorId(), plan=party._XdRsData_hangUp_ActSkill={};
            await run('Skills.cost.'+idx,()=>{
                r.cost=skills.map(s=>[a.skillMpCost(s),a.skillTpCost(s)]);
                r.usable=ids(a.usableSkills());
            });
            await run('Skills.select.'+idx,()=>{
                check(turn===$gameTroop._turnCount,'turn advanced during skill test');
                check(plan===party._XdRsData_hangUp_ActSkill,'battle plan replaced');
                const key=a.name()+Star.NumToThreeNum(turn);
                r.actions=[];draws=0;seed=3892+idx;
                for(const id of [undefined,1,2,'1',r.usable[0],r.usable.at(-1),skills.at(-1).id,4999]){
                    plan[key]=id;
                    const action=a.makeAction();
                    r.actions.push([id,action.item()?.id??null,action._targetIndex]);
                }
                r.rng=draws;
            });
            await run('Skills.cooldown.'+idx,()=>{
                a.clearCooldowns();a.clearWarmups();
                a.startWarmups();
                const skill=Object.assign({},active[0]||skills[0],{globalCooldown:4,stypeCooldown:{1:8,2:5},
                    globalCooldownChange:-2,stypeCooldownChange:{1:3,4:-1}});
                a.payGlobalCooldown(skill);a.payStypeCooldownCost(skill);
                a.applyGlobalCooldownChange(skill);a.applyStypeCooldownChange(skill);
                r.tables=JSON.parse(JSON.stringify([a._cooldownTurns,a._warmupTurns]));
            });
            const target=active[0]||skills[0], extra=skills.at(-1);
            // Alter notes in place to check parsing, duplicate and negative tags, then restore.
            const note=extra.note;
            try {
                r.discounts=['','<ConsumeReduceAll: 20%><ConsumeReduceAll: 60%>',
                    '<ConsumeReduce'+target.id+': -11%><ConsumeReduceZj: 19%><ConsumeReduceMf: 13%>',
                    '<consumereduceall: 110%>'].map(text=>{
                        extra.note=text;
                        return skills.slice(0,20).map(s=>[a.skillMpCost(s),a.skillTpCost(s)]);
                    });
            } finally {extra.note=note}
        }
        if(window.PA525Hot?.mayHaveCertain){
            // Do not refresh or advance the game between reads. The same
            // skill ID can acquire a tag while the actor remains unchanged.
            result.liveTags=0;
            for(const actor of party.battleMembers()){
                const row=actor.skills().at(-1),meta=row.meta;
                const before=actor.maxTp(),size=actor.SvPngFd();
                const had=Object.hasOwn(meta,'passiveEXTTP'),tp=meta.passiveEXTTP;
                const hadSize=Object.hasOwn(meta,'SvPngFd'),old=meta.SvPngFd;
                try{
                    delete meta.passiveEXTTP;delete meta.SvPngFd;
                    const base=actor.maxTp();
                    actor.SvPngFd();
                    meta.passiveEXTTP='7';meta.SvPngFd='13';
                    check(actor.maxTp()===base+7 && actor.SvPngFd()===13,'stale live HUD tag');
                    row.meta={...meta,passiveEXTTP:'4',SvPngFd:'9'};
                    check(actor.maxTp()===base+4 && actor.SvPngFd()===9,'replaced metadata');
                    result.liveTags++;
                }finally{
                    row.meta=meta;
                    if(had)meta.passiveEXTTP=tp;else delete meta.passiveEXTTP;
                    if(hadSize)meta.SvPngFd=old;else delete meta.SvPngFd;
                }
                check(before===actor.maxTp() && size===actor.SvPngFd(),'HUD tags not restored');
            }
            const actor=party.battleMembers()[0],s=actor.skills()[0],cost=s.useItemCost;
            const before=PA525Skills.full;
            try{
                s.useItemCost=[[514,1,'cost += 0;']];
                actor.makeAction();
                check(PA525Skills.full===before+1,'material script missed fallback');
                result.materialFallback=true;
            }finally{s.useItemCost=cost}
        }
        result.skillHooks=window.PA525Skills||null;
    } finally {Math.random=rng;BattleManager.update=update}
}
