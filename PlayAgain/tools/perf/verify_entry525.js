// Runs only on the guarded test page. Use the same save for both APKs.
async function entryCheck525({run,check,scene,ready,result}){
    const sm=SceneManager;
    check(window.__suiteGuard525 && scene() instanceof Scene_Map,'test map required');
    const report=result.checks.entry={};
    function pixels(b){
        let h=7;
        const a=b._context.getImageData(0,0,b.width,b.height).data;
        for(let i=0;i<a.length;i++)h=(Math.imul(h,31)+a[i])>>>0;
        return [b.width,b.height,h];
    }
    await run('Entry.range',()=>sm.push(Scene_HangUpOptions),5,ready('Scene_HangUpOptions'));
    const bg=sm.hangUpBitmap();
    check(bg?.width>1 && bg?.height>1 && scene()._range?.contents?.width>1,'range preview');
    report.range=[bg.width,bg.height,scene()._range.contents.width,scene()._range.contents.height];
    await run('Entry.map',()=>sm.pop(),8,ready('Scene_Map'));
    const bp=Scene_Battle.prototype;
    function scoped(owner,key,seed){
        const old=owner[key];
        owner[key]=function(){
            const rng=Math.random;
            let calls=0;
            Math.random=()=>{calls++;seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296};
            try{
                const r=old.apply(this,arguments);
                if(key==='start'){
                    report.actors=$gameParty.battleMembers().map(a=>[
                        a.actorId(),a.hp,a.mp,a.tp,a.states().map(s=>s.id),a.skills().map(s=>s.id),
                        a.equips().map(e=>e?.id||0),Array.from({length:8},(_,i)=>a.param(i)),
                        a.SvPngFd(),a.maxTp()]);
                    report.enemies=$gameTroop.members().map(e=>[e.enemyId(),e.hp,e.mp,e.tp,e.states().map(s=>s.id)]);
                    report.panels=this._sideStatusWindows.map(p=>[p.x,p.y,p.opacity,pixels(p.contents),
                        p.children.filter(v=>v instanceof Window_BattleSideBase).map(v=>[v.x,v.y,v.opacity,pixels(v.contents)])]);
                }
                return r;
            }finally{report[key]=calls;Math.random=rng;owner[key]=old}
        };
    }
    scoped(BattleManager,'setup',1657);scoped(bp,'create',10927);scoped(bp,'start',77589);
    await run('Entry.battle',()=>{
        BattleManager.setup(394,true,true);
        sm.push(Scene_Battle);
    },8,ready('Scene_Battle'));
    const s=scene(), enemy=s._enemyWindow;
    check(report.actors?.length>0 && report.enemies.length===5,'party data');
    await run('Entry.target',()=>{
        const actor=$gameParty.battleMembers()[0],action=new Game_Action(actor);
        action.setAttack();
        actor._actions=[action];actor._actionInputIndex=0;
        BattleManager._actorIndex=0;
        check(BattleManager.inputtingAction()===action,'test attack');
        enemy.refresh();enemy.show();enemy.activate();enemy.select(0);
    },3);
    report.target=[enemy.maxItems(),enemy.index(),enemy.enemy()?.enemyId()];
    check(report.target[0]===5 && report.target[2],'enemy selection');
    enemy.hide();enemy.deactivate();
    await run('Entry.book',()=>s.battleEnemyBookByCommand(),7);
    report.book=[s._enemyBookIndexWindow.maxItems(),s._enemyBookIndexWindow.visible,s._enemyBookStatusWindow.visible];
    check(report.book[0]>0 && report.book[1],'enemy book');
    s.endBattleEnemyBook();
    const panel=s._sideStatusWindows[0],contents=panel.contents;
    panel.opacity=128;panel.setCursorRect(1,1,12,12);
    await run('Entry.panel',null,4);
    check(panel.contents===contents && panel._windowCursorSprite?.bitmap?.width===12 && panel._windowFrameSprite?.bitmap,'restore window');
    report.restore=[panel.opacity,panel._windowCursorSprite.bitmap.width,panel._windowFrameSprite.bitmap.width];
    report.palette=Array.from({length:32},(_,i)=>panel.textColor(i));
    for(let i=0;i<32;i++){
        check(report.palette[i]===panel.windowskin.getPixel(102+i%8*12,150+Math.floor(i/8)*12),'palette mismatch');
    }
    result.entryHooks=window.PA525Entry||null;
}
