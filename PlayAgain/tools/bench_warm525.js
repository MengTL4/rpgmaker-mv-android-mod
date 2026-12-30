// Drive the real load detail and confirm handlers with a memory-only slot.
// Stop at JsonEx.parse, before any loaded state can replace the current game.
window.__pa525Probe=async({go,run,scene,result,check})=>{
    check(window.__suiteGuard525,'test page');
    const data=DataManager.makeSaveContents(),text=JsonEx.stringify(data);
    const pack=s=>LZString.compressToBase64(btoa(pako.deflate(s,{to:'string',level:1})));
    const packed=pack(text);
    // MV typed views are normalized to plain numeric-keyed objects on read.
    const reference=JsonEx.stringify(JsonEx.parse(text));
    await go('Scene_Load');
    const s=scene(),win=s._infoWindow,slot=s.savefileId(),key='save/'+StorageManager.webStorageKey(slot)+'.rpgsave';
    const judge=Star.JudgeFile,read=Star.ReadFile,load=DataManager.loadGame,failed=s.onLoadFailure;
    let supply=packed,active=true,copy,reads=0,completed=0,decode=0;
    result.shape=[win._mode,slot,packed.length,text.length,Object.keys(data)];
    const info=result.warm=[];
    try{
        win._currentFile=slot;win._valid=true;win._waitTime=0;
        s._listWindow.deactivate();s._actionWindow.deactivate();s._confirmWindow?.deactivate();
        win._info=DataManager.makeSavefileInfo();
        Star.JudgeFile=function(path){return path===key?active:judge.apply(this,arguments)};
        Star.ReadFile=function(path){if(path!==key)return read.apply(this,arguments);reads++;return supply};
        DataManager.loadGame=function(id){
            check(id===slot,'slot');
            const start=performance.now();
            const body=StorageManager.load(id);
            copy=body?JsonEx.parse(body):null;
            decode=performance.now()-start;
            completed++;
            return false;
        };
        s.onLoadFailure=()=>{};
        for(const mode of ['ready','ready','ready','early','immediate','changed','deleted']){
            const a=PA525Save,p=a.prepared,h=a.hits,b=a.rejected,n=reads;
            const started=a.started;
            copy=null;
            const t=performance.now();
            await run('Detail.'+mode,()=>win.refresh(),2);
            const time=performance.now();
            if(mode!=='immediate'){
                await run('Prepare.'+mode,null,1,()=>a.prepared>p||a.rejected>b||
                    (mode==='early' && a.started>started)||performance.now()-time>5000);
            }
            const ready=performance.now();
            if(mode==='changed')supply=pack(' '+text);
            if(mode==='deleted')active=false;
            const prior=completed,press=performance.now();
            await run('Confirm.'+mode,()=>s.performActionLoad(),3,()=>completed>prior);
            check(completed===prior+1,'one confirmation');
            const entry={mode,detail:time-t,wait:ready-time,confirm:result.rows.at(-1).sync,
                decode,elapsed:performance.now()-press,
                hits:a.hits-h,rejected:a.rejected-b,prepared:a.prepared-p,reads:reads-n,
                reuse:PA525Resources.reused||0,maxSlice:a.sliceMax,workers:a.workers,retries:a.retries};
            info.push(entry);
            if(active){
                check(copy?.party instanceof Game_Party && copy.actors instanceof Game_Actors &&
                    copy.armors.length===data.armors.length && JsonEx.stringify(copy)===reference,'round trip');
            }else check(copy===null,'deleted');
            if(mode!=='immediate')check(a.hits-h===Number(mode==='ready'||mode==='early'),'confirmation');
            supply=packed;
        }
        result.checks.warm=info.map(x=>[x.mode,x.hits,x.reads]);
    }finally{
        Star.JudgeFile=judge;Star.ReadFile=read;DataManager.loadGame=load;s.onLoadFailure=failed;
    }
};
