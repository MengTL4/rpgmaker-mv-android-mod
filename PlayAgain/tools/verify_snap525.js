// Inject into the guarded, disposable WebView via suite525.py --tasks probe.
// Take the MV reference from the exact same texture before it is destroyed.
window.__pa525Probe=async({check,result,go})=>{
    const sm=SceneManager,r=Graphics._renderer,render=r.render,snap=Bitmap.snap;
    const report=result.checks.snapshot={samples:[]};
    let target=null,reference=null,active=false;
    r.render=function(stage,texture){
        const out=render.apply(this,arguments);
        if(active && stage===sm._scene && texture instanceof PIXI.RenderTexture){
            reference=new Bitmap(Graphics.width,Graphics.height);
            reference._context.drawImage(r.extract.canvas(texture),0,0);
            target=texture;
        }
        return out;
    };
    Bitmap.snap=function(stage){
        reference=target=null;
        active=true;
        let b;
        try{b=snap.apply(this,arguments)}finally{active=false}
        check(reference && target && reference.width===b.width && reference.height===b.height,'no matched texture');
        const bytes=x=>new Uint32Array(x._context.getImageData(0,0,b.width,b.height).data.buffer);
        const actual=bytes(b),expected=bytes(reference);
        let diff=0,nonzero=0;
        for(let i=0;i<actual.length;i++){
            if(actual[i]!==expected[i])diff++;
            if(actual[i])nonzero++;
        }
        report.samples.push([stage.constructor.name,nonzero,diff]);
        reference=target=null;
        return b;
    };
    try{
        sm.snap();
        await go('Scene_Menu');
        sm.snap();
        check(sm.hangUpBitmap()?.width===Graphics.width,'missing range bitmap');
        check(report.samples.length>=4 && report.samples.every(x=>x[2]===0),'capture pixels changed');
        check(window.PA525Snap?.direct>=4 && !PA525Snap.fallback,'capture fallback');
        await go('Scene_Map');
    }finally{r.render=render;Bitmap.snap=snap}
};
