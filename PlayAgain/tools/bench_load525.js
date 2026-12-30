// Guarded page. Exercise the save-file codec without writing a slot.
window.__pa525Probe=async({result,run,check})=>{
    check(window.__suiteGuard525,'test page');
    const party=DataManager.makeSaveContents(),text=JsonEx.stringify(party);
    const packed=LZString.compressToBase64(btoa(pako.deflate(text,{to:"string",level:1})));
    const times=result.reads=[],t=()=>performance.now(),round=v=>+v.toFixed(2);
    result.layout={size:text.length,packed:packed.length,stream:!!window.DecompressionStream,
        encoder:!!window.TextDecoder,skills:party.actors._data.filter(Boolean).length};
    for(let i=0;i<4;i++){
        const row={};times.push(row);
        let data,raw;
        await run('Read.full.'+i,()=>{
            const a=t(),base=LZString.decompressFromBase64(packed),b=t(),binary=atob(base),c=t();
            raw=pako.inflate(binary,{to:'string'});
            const d=t(),parse=JSON.parse;
            let ms=0;
            JSON.parse=function(){
                const n=t();
                try{return parse.apply(this,arguments)}finally{ms+=t()-n}
            };
            try{data=JsonEx.parse(raw)}finally{JSON.parse=parse}
            const e=t();
            Object.assign(row,{lz:round(b-a),base64:round(c-b),inflate:round(d-c),json:round(ms),
                restore:round(e-d-ms),decode:round(e-d),full:round(e-a)});
        },5);
        check(raw===text && data.party instanceof Game_Party && data.map instanceof Game_Map &&
            data.armors.length===party.armors.length && data.weapons.length===party.weapons.length,'save');
        data=raw=null;
        if(window.__throughStorage525){
            const judge=Star.JudgeFile,read=Star.ReadFile;
            await run('Read.slot.'+i,()=>{
                Star.JudgeFile=()=>true;Star.ReadFile=()=>packed;
                try{
                    const start=t();
                    const body=StorageManager.loadFromWebStorage(2);
                    const ready=t(),copy=JsonEx.parse(body),end=t();
                    row.storage=round(ready-start);row.objects=round(end-ready);row.elapsed=round(end-start);
                    check(text===body && copy.party instanceof Game_Party && copy.armors.length===party.armors.length,'slot');
                }finally{Star.JudgeFile=judge;Star.ReadFile=read}
            },5);
        }
    }
    result.checks.loaded=[party.armors.length,party.weapons.length];
    result.inflated=window.PA525Resources?.inflated;
};
