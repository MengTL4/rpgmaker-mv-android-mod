// Temporary scene timers for suite525.py --tasks probe battle battle.
// Preserve a preceding probe if this file is concatenated with another one.
(function(previous){
    window.__pa525Probe=async api=>{
        if(previous)await previous(api);
        const rows=api.result.mapReturns=[];
        let current=null,depth=0;
        function record(target,key,label,begin=false){
            const old=target[key];
            if(typeof old!=='function')return;
            target[key]=function(){
                if(begin) {
                    current={start:performance.now(),events:[]};
                    rows.push(current);
                }
                const r=current;
                if(!r)return old.apply(this,arguments);
                const t=performance.now(),level=depth++;
                try{return old.apply(this,arguments)}
                finally{
                    depth--;
                    const dt=performance.now()-t;
                    if(dt>=.5 || !level)r.events.push([+(t-r.start).toFixed(2),+dt.toFixed(2),level,label]);
                    if(label==='render' && SceneManager._scene instanceof Scene_Map && SceneManager._sceneStarted){
                        r.ms=+(performance.now()-r.start).toFixed(2);
                        current=null;
                    }
                }
            };
        }
        record(Scene_Battle.prototype,'terminate','battle.terminate',true);
        for(const key of ['create','isReady','onMapLoaded','createDisplayObjects','createSpriteset',
            'createAllWindows','start','update'])record(Scene_Map.prototype,key,'map.'+key);
        for(const key of ['initialize','createLowerLayer','createCharacters','createTilemap','createUpperLayer'])
            record(Spriteset_Map.prototype,key,'sprites.'+key);
        for(const key of ['onBattleEnd','removeBattleStates','removeAllBuffs'])
            record(Game_Party.prototype,key,'party.'+key);
        record(XdRsData.hangUp,'HMPapplyItem','useItem');
        record(SceneManager,'renderScene','render');
        record(SceneManager,'snapForBackground','snapshot');
    };
})(window.__pa525Probe);
