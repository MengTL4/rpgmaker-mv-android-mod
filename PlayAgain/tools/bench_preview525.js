// Measure YEP's delayed save detail window using only an in-memory file.
// Does not include Android storage or decompression.
if(window.__useOriginalPreview525){
    const parse=JsonEx.parse;
    JsonEx.parse=function(text){
        const data=parse.apply(this,arguments);
        if(data?.party && data?.system && data?.map){
            JsonEx.parse=parse;
            window.__sourcePreview525=text;
        }
        return data;
    };
}
window.__pa525Probe=async({result,go,run,scene,check})=>{
    check(window.__suiteGuard525,'test page');
    const load=StorageManager.load,exists=StorageManager.exists,raw=JsonEx.parse;
    const text=window.__useOriginalPreview525?window.__sourcePreview525:JsonEx.stringify(DataManager.makeSaveContents());
    delete window.__sourcePreview525;
    check(typeof text==='string','no input for detail pane');
    const info=DataManager.makeSavefileInfo();
    const ids=[1,3,2,1],table=JSON.stringify([null,info,info,info]);
    result.details=[];
    let rec;
    try{
        StorageManager.exists=id=>id>=1 && id<=3;
        StorageManager.load=id=>{
            if(!id)return table;
            check(id<=3,'unexpected slot');
            if(rec)rec.reads++;
            return text;
        };
        await go('Scene_Load');
        const win=scene()._infoWindow,list=scene()._listWindow;
        JsonEx.parse=function(data){
            const t=performance.now();
            try{return raw.apply(this,arguments)}
            finally{if(rec && data===text)rec.parse+=performance.now()-t}
        };
        const before=window.PA525Save?.preview||0;
        for(const id of ids){
            rec={id,reads:0,parse:0};
            result.details.push(rec);
            await run('Details.'+id,()=>{
                list.select(id-1);
                win.updateIndex();
                // Invoke the normal final tick, skipping only the idle wait.
                win._waitTime=1;
                const t=performance.now();
                win.updateTimer();
                rec.ms=performance.now()-t;
                check(win._valid && win._saveContents?.party instanceof Game_Party &&
                      win._saveContents.actors instanceof Game_Actors,'preview');
            },5);
            check(rec.reads===1 && (rec.parse>0 || PA525Save.preview>before),'detail reads');
            rec=null;
        }
        result.previews=(window.PA525Save?.preview||0)-before;
        if(window.__verifyPreview525){
            const image=()=>{
                const b=win.contents;
                return b._context.getImageData(0,0,b.width,b.height).data;
            };
            const expected=raw.call(JsonEx,text);
            check(expected.armors.length===DataManager._independentArmors.length,'full reader');
            const ref=()=>{
                win.contents.clear();win.resetFontSettings();
                let y=win.drawGameTitle(0);
                win._saveContents=expected;
                y=win.drawPartyGraphics(y);y=win.drawPartyNames(y);y=win.drawPartyLevels(y);win.drawColumnData(y);
                return image();
            };
            const diff=(a,b)=>{
                check(a.length===b.length,'size mismatch');
                let n=0,peak=0;
                for(let i=0;i<a.length;i++)if(a[i]!==b[i]){
                    n++;peak=Math.max(peak,Math.abs(a[i]-b[i]));
                }
                return [n,peak];
            };
            // Compare fresh draws on the same tick. Also record the preexisting
            // composited frame and a second full draw to identify readback noise.
            // Android Canvas can change backing after repeated readback.
            // Warm up using the full path, retaining both diagnostic deltas.
            const frame=image(),a=ref(),second=ref(),third=ref();
            win.refresh();
            const b=image();
            result.pixelDiff=[diff(frame,a),diff(a,second),diff(second,third),diff(third,b),diff(b,ref())];
            check(result.pixelDiff.slice(2).every(v=>!v[0]),'preview pixels changed');
            result.checks.samePreviewPixels=b.length/4;
        }
    }finally{
        JsonEx.parse=raw;
        StorageManager.load=load;
        StorageManager.exists=exists;
    }
};
