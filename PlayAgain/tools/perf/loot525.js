// Controlled burst in an actual battle. Run only via suite525.py on a disposable page.
// Feed fixed drops at the popup boundary so every version sees the same item mix.
async function loot525({run,go,check,scene,result,ready},live,seeded) {
    const bag=$gameParty, cfg=__RMMOD_CORE.reactiveState(s=>s), sm=SceneManager;
    const prev=cfg.gamespeed;
    const variants=[$dataWeapons[120],$dataArmors[108],$dataWeapons[396],$dataArmors[649],
        $dataWeapons[194],$dataArmors[57],$dataArmors[157],$dataWeapons[738]];
    check(variants.every(v=>v?.meta.dh && DataManager.isIndependent(v)),'unexpected equipment database');
    const report=result.checks.loot={realtime:$gameTemp._trBatRealTimeDrop,bursts:[],
        switches:[bag.dhSwitch143,bag.dhSwitch179,bag.dhSwitch181],rate:ConfigManager.battleAniSpeed};
    $gameTemp._trBatRealTimeDrop=true;
    bag.dhSwitch143=bag.dhSwitch179=bag.dhSwitch181=false;
    const items=n=>Array.from({length:n},(_,i)=>variants[i%variants.length]);
    const original=SpriteEnemyTrP.prototype.gainDropItems;
    let current=null;
    SpriteEnemyTrP.prototype.gainDropItems=function(){
        const t=performance.now();
        try {return original.apply(this,arguments)}
        finally {if(current)current.gain+=performance.now()-t}
    };
    const draw=Graphics._renderer.render;
    let draws=0;
    Graphics._renderer.render=function(stage){
        if(stage===sm._scene)draws++;
        return draw.apply(this,arguments);
    };
    const totals=()=>[Object.keys(bag._weapons).length,Object.keys(bag._armors).length];
    const shatter=Sprite_Battler.prototype.setupColShatterPoint;
    const give=BattleManager.gainRewards;
    const tiles=(scene()._spriteset?._tilemap?.bitmaps||[]).slice();
    const atlas=Graphics._renderer.plugins.tilemap, bind=atlas?.bindTextures;
    const textures=tiles.map(b=>b?._baseTexture);
    const transition=()=>({...window.PA525Transition});
    try {
        if(live) {
            report.uploads=[];report.popups=[];
            if(bind)atlas.bindTextures=function(renderer,shader,inputs){
                const changed=[];
                inputs.forEach((v,i)=>{
                    if(v?.valid && v.baseTexture!==this.boundSprites[i>>2][i&3].texture?.baseTexture)
                        changed.push([i,textures.indexOf(v.baseTexture),textures.indexOf(this.boundSprites[i>>2][i&3].texture?.baseTexture)]);
                });
                const t=performance.now();
                const value=bind.apply(this,arguments);
                if(changed.length && report.uploads.length<6)report.uploads.push([scene().constructor.name,changed,+(performance.now()-t).toFixed(2)]);
                return value;
            };
            cfg.gamespeed=4;
            Object.assign(bag._hangUpData,{CommonEscape:false,RareEscape:false,UnprecedentedEscape:false,autoSave:false});
            bag.setHangUpSwitch(true);bag.startHangUp();
        }
        await run('Loot.enter',()=>{
            BattleManager.setup(394,true,true);
            if(live) {
                report.awards=report.events=0;
                report.fragments=[];
                Sprite_Battler.prototype.setupColShatterPoint=function(){
                    const t=performance.now();
                    const value=shatter.apply(this,arguments);
                    report.fragments.push([this.width,this.height,this._spriteCol.length,
                        +(performance.now()-t).toFixed(2),this._spriteCol.filter(s=>s.texture?.frame.width && s.texture.frame.height).length]);
                    return value;
                };
                BattleManager.gainRewards=function(){report.awards++;return give.apply(this,arguments)};
                for (const enemy of $gameTroop.members()) {
                    const real=enemy.makeDropItems;
                    enemy.makeDropItems=function() {
                        const drops=real.apply(this,arguments);
                        if(!this.__fixture){
                            this.__fixture=items(12);
                            report.events++;
                        }
                        return this._treasure.item=this.__fixture;
                    };
                }
            }
            sm.push(Scene_Battle);
        },5,ready('Scene_Battle'));
        if (live) {
            report.held=transition();
            const field=scene()._spriteset, show=field.treasurePopupR;
            field.treasurePopupR=function(){
                const t=performance.now();
                try{return show.apply(this,arguments)}
                finally{report.popups.push(+(performance.now()-t).toFixed(2))}
            };
            const before=totals();
            await run('Loot.victory',null,4,ready('Scene_Map'),65000);
            report.added=totals().map((n,i)=>n-before[i]);
            report.optimizations=window.PA525Loot||null;
            report.returned=transition();
            report.tileReuse=tiles.map((b,i)=>[b?.width,b?.height,b===scene()._spriteset?._tilemap?.bitmaps[i]]);
            check(report.awards===1 && report.events===5 && report.added.every(n=>n===30),'rewards after real battle');
            return;
        }
        await run('Loot.settle',null,25);
        const field=scene()._spriteset;
        check(field?._enemySprites.length>=1,'no enemy sprite');
        for (const [count,speed] of [[8,1],[32,1],[96,1],[96,4]]) {
            cfg.gamespeed=speed;
            const name='Loot.'+count+'x'+speed;
            const spr=field._enemySprites[0], treasure=spr._enemy._treasure;
            const before=totals(),r=current={count,speed,gain:0};
            report.bursts.push(r);
            let popup;
            const list=items(count);
            const start=[$dataWeapons.length,$dataArmors.length];
            await run(name+'.spawn',()=>{
                treasure.item=list;
                treasure.needPopup=treasure.checked=true;
                $gameTemp._trBatNeedPopUp=true;
                const rng=Math.random;
                let seed=421337, calls=0;
                if(seeded)Math.random=()=>{calls++;seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296};
                try {field.treasurePopupR()}
                finally {if(seeded){Math.random=rng;r.calls=calls}}
                popup=field._enemiesTreasure[0];
            },2,null,35000);
            r.added=totals().map((n,i)=>n-before[i]);
            r.icons=popup._icons.length;
            r.animations=popup._icons.reduce((n,icon)=>n+icon._animationSprites.length,0);
            r.cells=popup._icons.reduce((n,icon)=>n+icon._animationSprites.reduce((m,s)=>m+s._cellSprites.length,0),0);
            check(r.icons===count && r.animations===count && r.added.every(n=>n===count/2),'loot mismatch '+JSON.stringify(r));
            if(seeded) {
                r.equipment=JSON.stringify([$dataWeapons.slice(start[0]),$dataArmors.slice(start[1])]);
                r.frames=popup._icons.map(i=>i._animationSprites[0]._animation.id);
            }
            const t=performance.now(), initial=draws;
            await run(name+'.motion',null,32,()=>popup._icons.every(i=>!i.isAnimationPlaying()),20000);
            r.drawsPerSec=+(1000*(draws-initial)/(performance.now()-t)).toFixed(1);
            r.gain=+r.gain.toFixed(2);
            r.visible=popup._icons.filter(i=>i.visible).length;
            r.lock=$gameTemp._trBatDropLock;
            check(sm._scene._spriteset===field && r.lock,'popup state');
            // Isolate each run from previous 20-frame-per-item fade queues.
            if(popup.parent)popup.parent.removeChild(popup);
            field._enemiesTreasure[0]=null;
            current=null;
        }
        report.optimizations=window.PA525Loot||null;
    } finally {
        cfg.gamespeed=prev;
        if(live){
            bag.stopHangUp();
            Sprite_Battler.prototype.setupColShatterPoint=shatter;
            BattleManager.gainRewards=give;
            if(bind)atlas.bindTextures=bind;
        }
        SpriteEnemyTrP.prototype.gainDropItems=original;
        Graphics._renderer.render=draw;
    }
}
