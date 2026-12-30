// Compare the originally eager game with random-access materialization.
window.__pa525Probe=async({go,scene,result,check,run})=>{
    check(window.__suiteGuard525,'test page');
    function hash(data){
        let h=2166136261;
        for(let i=0;i<data.length;i++)h=Math.imul(h^(typeof data==='string'?data.charCodeAt(i):data[i]),16777619);
        return h>>>0;
    }
    const p=Window_EnemyBookIndex.prototype,orig=p.refresh;
    const checks=result.checks.scrambled=[];
    result.method=[!!$gameParty.DCultyLX,String(Game_Enemy.prototype.initialize).slice(0,360),
        String(Game_Enemy.prototype.setup).slice(0,165)];
    p.refresh=function(){
        const random=Math.random;
        let seed=267,count=0;
        try{
            Math.random=()=>{count++;seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296};
            const ret=orig.apply(this,arguments),initial=count,list=this._list;
            const read=[];
            for(let i=list.length-1;i>=0;i--){
                const e=list[i];
                check(e instanceof Game_Enemy && e===list[i] && e.constructor===Game_Enemy,'enemy');
                read.push(hash(JSON.stringify(e)));
            }
            checks.push([initial,count,list.length,hash(JSON.stringify(read))]);
            seed=267;count=0;
            let j=0;
            for(let id=1;id<$dataEnemies.length;id++){
                const data=$dataEnemies[id];
                if(!data.name || data.meta.book==='no')continue;
                const reference=new Game_Enemy(id,0,0);
                check(JSON.stringify(list[j++])===JSON.stringify(reference),'enemy '+id);
            }
            check(j===list.length && count===initial,'eager list or RNG');
            return ret;
        }finally{Math.random=random}
    };
    try{
        await go('Scene_EnemyBook');
        const list=scene()._indexWindow;
        for(const i of [11,105,500,748,0]){
            await run('Index.'+i,()=>list.select(i),4);
            const b=scene()._statusWindow.contents;
            checks.push([i,list._list[i].enemyId(),hash(b._context.getImageData(0,0,b.width,b.height).data)]);
        }
    }finally{p.refresh=orig}
};
