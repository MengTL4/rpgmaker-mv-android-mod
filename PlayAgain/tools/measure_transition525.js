// Optional title-time probe for check_perf525.py. Totals are inclusive.
(function(){
    const rows=window.__pa525Transitions=[], sm=SceneManager, gl=Graphics._renderer.gl;
    const now=()=>performance.now();
    let current, start, prev;
    function add(name,t){
        const item=current.steps[name]||(current.steps[name]=[0,0]);
        item[0]++;
        item[1]+=Math.round(100*(now()-t))/100;
    }
    function watch(obj,key,name=key){
        const orig=obj[key];
        if(typeof orig!=='function')return;
        obj[key]=function(){
            if(!current)return orig.apply(this,arguments);
            const t=now();
            try{return orig.apply(this,arguments)}
            finally{add(name,t)}
        };
    }
    for(const [cls,prefix] of [[Scene_Map,'map.'],[Scene_Battle,'battle.']]){
        for(const k of ['stop','terminate','create','start','onMapLoaded','createDisplayObjects','createSpriteset','createAllWindows','launchBattle'])
            watch(cls.prototype,k,prefix+k);
    }
    for(const k of ['changeScene','updateScene','renderScene','snapForBackground','snapForHangUp'])watch(sm,k);
    for(const k of ['texImage2D','texSubImage2D','readPixels'])watch(gl,k);
    for(const k of ['setup','onBattleEnd','onBattleStart'])watch(Game_Party.prototype,k);
    watch(XdRsData.hangUp,'HMPapplyItem');
    watch(Bitmap,'blur');
    watch(DataManager,'loadMapData');
    watch(ImageManager,'loadNormalBitmap');
    watch(Game_Action.prototype,'apply');
    const run=sm.updateMain;
    sm.updateMain=function(){
        if(!window.__stress525 || __stress525.done)return run.apply(this,arguments);
        const t=now();
        if(!start)start=prev=t;
        current={t:Math.round(t-start),dt:Math.round(t-prev),from:sm._scene?.constructor.name,steps:{}};
        prev=t;
        try{return run.apply(this,arguments)}
        finally{
            const data=current;
            current=null;
            data.ms=+(now()-t).toFixed(2);
            data.to=sm._scene?.constructor.name;
            if(data.ms>45 || data.dt>80 || data.from!==data.to || data.steps.HMPapplyItem ||
                Object.keys(data.steps).some(k=>/^(map|battle)\./.test(k))){
                for(const v of Object.values(data.steps))v[1]=+v[1].toFixed(2);
                rows.push(data);
            }
        }
    };
})();
