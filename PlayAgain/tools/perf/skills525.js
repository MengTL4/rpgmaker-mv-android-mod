// Synthetic fixture only. Keep the original equipped items and auto-battle rules.
function skills525() {
    if (!(window.__suiteGuard525 || window.__battle525Testing) ||
        !(SceneManager._scene instanceof Scene_Map) || $gameParty.inBattle()) throw Error('test map only');
    const pool = $dataSkills.filter(s=>s?.name && Object.keys(s.meta).every(k=>
        /^(?:quality|ici|pos=|Hide in Battle|passivePBST[01357]|passiveELUP|passiveSTREG|passiveHarmRe|Skill Type|Cast Animation|Cooldown|MP Cost|tp|\s)/i.test(k)));
    function describe(a) {
        const all=a.skills();
        return {id:a.actorId(),equipped:a.equips().filter(Boolean).length,learned:a._skills.length,
            all:all.length,passive:all.filter(s=>s?.stypeId===4).length,
            tags:all.reduce((n,s)=>n+Object.keys(s?.meta||{}).filter(k=>k.startsWith('passive')).length,0)};
    }
    return $gameParty.battleMembers().map(a=>{
        const before=describe(a), used=new Set([...a._skills,...a.skills().map(s=>s.id)]);
        for (const [type,count] of [[1,80],[2,80],[4,160]]) {
            const group=pool.filter(s=>s.stypeId===type && !used.has(s.id) &&
                (type!==4||Object.keys(s.meta).some(k=>k.startsWith('passive'))));
            if(group.length<count)throw Error('insufficient fixture candidates '+type);
            for(let i=0;i<count;i++)a.learnSkill(group[Math.floor(i*group.length/count)].id);
        }
        a.refresh();
        const after=describe(a);
        if(after.passive-before.passive!==160 || after.all-before.all!==320 ||
            after.equipped!==before.equipped)throw Error('unexpected skill or equipment change '+JSON.stringify({before,after}));
        return {before,after};
    });
}
