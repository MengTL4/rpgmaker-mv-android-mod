// Test WebView only. Time CPU-side calls, not asynchronous GPU execution.
function trace525(result) {
    if(!window.__suiteGuard525)throw Error('test page required');
    const gl=Graphics._renderer.gl,sm=SceneManager,now=()=>performance.now();
    const frames=[],stages=[],undo=[];
    const data=result.pipeline={frames,stages,width:gl.drawingBufferWidth,height:gl.drawingBufferHeight,
        context:gl.getContextAttributes(),pixi:PIXI.VERSION};
    const mark=name=>performance.mark('PA525-'+name).startTime;
    let row=null;
    function tap(o,k,method){
        const old=o?.[k];
        if(typeof old!=='function')return;
        const own=Object.prototype.hasOwnProperty.call(o,k);
        o[k]=method(old);
        undo.push(()=>{if(own)o[k]=old;else delete o[k]});
    }
    function event(o,k,label){
        tap(o,k,fn=>function(){
            const start=now();
            try{return fn.apply(this,arguments)}
            finally{stages.push([label,start,now()])}
        });
    }
    for(const [o,k,label] of [
        [Scene_Battle.prototype,'create','battle.create'],[Scene_Battle.prototype,'start','battle.start'],
        [Scene_Battle.prototype,'terminate','battle.terminate'],[Scene_Map.prototype,'onMapLoaded','map.loaded'],
        [XdRsData.hangUp,'HMPapplyItem','potion'],[SceneManager,'snapForBackground','snapshot']
    ])event(o,k,label);
    for(const key of ['drawElements','drawArrays'])tap(gl,key,fn=>function(){
        if(row)row.draws++;
        return fn.apply(this,arguments);
    });
    for(const key of ['texImage2D','texSubImage2D'])tap(gl,key,fn=>function(){
        if(!row)return fn.apply(this,arguments);
        const start=now();
        const src=arguments[arguments.length-1];
        const w=src?.width||0,h=src?.height||0;
        row.uploads++;
        row.pixels+=w*h;
        try{return fn.apply(this,arguments)}
        finally{row.uploadMs+=now()-start}
    });
    for(const [o,k,metric] of [[Graphics,'render','render'],[sm,'changeScene','change'],[sm,'updateScene','logic']]){
        tap(o,k,fn=>function(){
            if(!row)return fn.apply(this,arguments);
            const start=now();
            if(metric==='logic')row.steps++;
            try{return fn.apply(this,arguments)}
            finally{row[metric]+=now()-start}
        });
    }
    tap(sm,'update',fn=>function(){
        const prev=row;
        row={t:now(),scene:sm._scene?.constructor.name,change:0,logic:0,render:0,
            draws:0,uploads:0,pixels:0,uploadMs:0,steps:0};
        try{return fn.apply(this,arguments)}
        finally{
            row.end=now();
            frames.push(row);
            row=prev;
        }
    });
    data.start=mark('begin');
    return ()=>{
        data.end=mark('finish');
        for(const f of undo.reverse())f();
    };
}
