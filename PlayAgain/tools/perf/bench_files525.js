// Guarded page only. Record native calls while opening the real list.
// For occupied-slot checks supply an index and bodies entirely in memory.
window.__pa525Probe=async({result,go,scene,check,run})=>{
    check(window.__suiteGuard525,'test page');
    const p=Scene_File.prototype,create=p.create,judge=Star.JudgeFile;
    const load=StorageManager.load,exists=StorageManager.exists;
    const rows=result.bridge=[],checks=result.checks.fileList=[];
    result.scoped=!!window.PA525UI?.fileIndex;
    let current;
    Star.JudgeFile=function(){
        if(current)current.calls++;
        return judge.apply(this,arguments);
    };
    p.create=function(){
        const row={scene:this.constructor.name,calls:0};
        rows.push(row);current=row;
        const t=performance.now();
        try{return create.apply(this,arguments)}
        finally{row.ms=+(performance.now()-t).toFixed(2);current=null}
    };
    try{
        for(let i=0;i<4;i++){
            for(const kind of ['Scene_Save','Scene_Load']){
                await go(kind);
                const list=scene()._listWindow;
                check(list.maxItems()>0,'slots');
                checks.push([kind,list.index(),list.maxItems()]);
            }
        }
        p.create=create;
        const info=DataManager.makeSavefileInfo(),body=JsonEx.stringify(DataManager.makeSaveContents());
        const files=[];
        let reads=0;
        StorageManager.exists=id=>!!files[id];
        StorageManager.load=id=>{
            if(id===0){reads++;return JSON.stringify(files)}
            check(!!files[id],'unavailable slot');
            return body;
        };
        for(const n of [1,3,2]){
            files.length=0;files[n]=info;
            reads=0;
            await go(n===3?'Scene_Load':'Scene_Save');
            const list=scene()._listWindow;
            (result.indexReads||=[]).push(reads);
            const flags=Array.from({length:list.maxItems()},(_,i)=>!!DataManager.isThisGameFile(i+1));
            check(flags.filter(Boolean).length===1 && flags[n-1],'stale slot after reopening');
            await run('File.select.'+n,()=>{list.select(n-1);list.refresh()},3);
            check(list.index()===n-1 && DataManager.loadSavefileInfo(n)?.title===info.title,'selection');
            checks.push([list.index(),flags]);
        }
    }finally{
        p.create=create;
        Star.JudgeFile=judge;
        StorageManager.load=load;
        StorageManager.exists=exists;
    }
};
