// Only used via CDP on disposable test pages. Times are inclusive and overlap.
(function(){
    const now=()=>performance.now(), sm=SceneManager, p=Scene_Battle.prototype;
    let round=null, active='', creating=false;
    function hook(obj,k,label,limit=0){
        const fn=obj?.[k];
        if(typeof fn!=='function')return;
        obj[k]=function(){
            if(!round && label!=='setup')return fn.apply(this,arguments);
            const t=now(), before=active;
            if(label==='setup'){
                if(!window.__suite525)return fn.apply(this,arguments);
                round={t,events:[],canvases:{},windows:[]};
                (window.__suite525.entry ||= []).push(round);
            }
            if(label==='scene.create')creating=true;
            if(creating && label.startsWith('battle.'))active=k;
            const name=label==='window.init'?this.constructor.name:label;
            const entry=round;
            try{return fn.apply(this,arguments)}
            finally{
                const elapsed=now()-t;
                if(elapsed>=limit)entry.events.push([+(t-entry.t).toFixed(1),+elapsed.toFixed(2),name,before]);
                if(label==='scene.create'){
                    creating=false;
                    for(const [key,w] of Object.entries(this))if(w instanceof Window_Base)
                        entry.windows.push([key,w.constructor.name,w.width,w.height,w.visible,w.openness,w.contents?.width,w.contents?.height]);
                }
                active=before;
                if(label==='scene.start'){
                    entry.stats={...window.PA525Entry};
                    round=null;
                }
            }
        };
    }
    hook(BattleManager,'setup','setup');
    for(const k of ['create','start'])hook(p,k,'scene.'+k);
    hook(p,'isReady','scene.isReady',2);
    for(const k of Object.keys(p).filter(k=>k.startsWith('create') && k!=='create'))hook(p,k,'battle.'+k);
    for(const k of ['stop','launchBattle','terminate','snapForBattleBackground'])hook(Scene_Map.prototype,k,'map.'+k);
    for(const k of ['snapForBackground','snap','goto','changeScene','renderScene'])hook(sm,k,'sm.'+k,1);
    for(const k of ['snap'])hook(Bitmap,k,'Bitmap.'+k);
    for(const k of ['blur','rotateHue'])hook(Bitmap.prototype,k,'Bitmap.'+k,1);
    for(const k of ['createEnemies','createActors','createBattleback','createLowerLayer'])hook(Spriteset_Battle.prototype,k,'sprites.'+k);
    hook(Window_Base.prototype,'initialize','window.init',.1);
    hook(Window.prototype,'_refreshAllParts','window.parts',1);
    hook(Window_Base.prototype,'createContents','contents',.8);
    const keys=new WeakMap(), add=ImageCache.prototype.add, loaded=Bitmap.prototype._onLoad;
    let battle=null;
    ImageCache.prototype.add=function(key,value){
        keys.set(value,key);
        return add.apply(this,arguments);
    };
    Bitmap.prototype._onLoad=function(){
        const t=now();
        const result=loaded.apply(this,arguments);
        if(battle && sm._scene instanceof Scene_Battle)
            battle.loads.push([keys.get(this)||this._url,this.width*this.height,+(now()-t).toFixed(2)]);
        return result;
    };
    const old=Bitmap.prototype._createCanvas;
    Bitmap.prototype._createCanvas=function(w,h){
        if(!round)return old.apply(this,arguments);
        if(round!==battle){battle=round;battle.loads=[]}
        const t=now();
        try{return old.apply(this,arguments)}
        finally{
            const rec=(round.canvases[active||'other'] ||= [0,0,0]);
            rec[0]++;rec[1]+=(w*h)||0;rec[2]+=now()-t;
        }
    };
})();
