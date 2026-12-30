// Separate normal menu timing from optional capture pixel comparisons.
window.__pa525Probe=async({result,go,run,scene,ready,check})=>{
    const sm=SceneManager,renderer=Graphics._renderer,gl=renderer.gl;
    const timings=result.captures=[],read=gl.readPixels,render=renderer.render;
    const ref=!!window.__verifyRange525;
    let current=null,expected=null;
    gl.readPixels=function(){
        const t=performance.now();
        try{return read.apply(this,arguments)}
        finally{if(current)current.push(+(performance.now()-t).toFixed(3))}
    };
    if(ref)renderer.render=function(stage,target){
        const data=render.apply(this,arguments);
        if(current && stage===sm._scene && target instanceof PIXI.RenderTexture){
            const b=new Bitmap(target.width,target.height);
            b._context.drawImage(renderer.extract.canvas(target),0,0);
            expected=b;
        }
        return data;
    };
    try{
        for(let i=0;i<5;i++){
            current=[];expected=null;
            await run('Menu.open.'+i,()=>sm.push(Scene_Menu),6,ready('Scene_Menu'));
            timings.push(current);current=null;
            const transitions=window.TestTransition525||window.PA525Transition;
            (result.mapArt||=[]).push([transitions.retained,transitions.mapPixels]);
            check(scene()._commandWindow,'menu');
            if(i===4){
                if(ref){
                    check(expected,'reference capture');
                    const actual=sm.hangUpBitmap();
                    const pixels=b=>new Uint32Array(b._context.getImageData(0,0,b.width,b.height).data.buffer);
                    const a=pixels(actual),b=pixels(expected);
                    check(a.length===b.length && a.every((x,j)=>x===b[j]),'capture changed');
                    check(actual===sm.hangUpBitmap() && actual===sm._hangUpBitmap,'identity');
                    result.rangePixels=a.length;
                }
                await run('Menu.range',()=>sm.push(Scene_HangUpOptions),6,ready('Scene_HangUpOptions'));
                const b=sm.hangUpBitmap();
                check(b?.width===Graphics.width && scene()._range?.contents?.width>0,'range');
                result.checks.preview=[b.width,b.height,scene()._range.contents.width,scene()._range.contents.height];
                await run('Menu.back',()=>sm.pop(),4,ready('Scene_Menu'));
            }
            await run('Menu.close.'+i,()=>sm.pop(),6,ready('Scene_Map'));
            result.mapArt[i].push(transitions.mapHits,transitions.atlasHits,transitions.retained);
            check(!transitions.retained,'textures still pinned');
        }
    }finally{gl.readPixels=read;renderer.render=render}
    result.range=window.PA525Snap?.range;
};
