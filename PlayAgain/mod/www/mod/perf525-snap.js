/* MV 5.2.5 / PIXI 4. Keep both captures and the original blur. */
(function(w){
    'use strict';
    if(w.PA525Snap)return;
    const stats=w.PA525Snap={installed:false,direct:0,fallback:0};
    function installRange(renderer){
        const sm=SceneManager,range=sm.snapForHangUp,snap=sm.snap,raw=Bitmap.snap;
        const has=(fn,key)=>typeof fn==='function' && String(fn).includes(key);
        if(!w.Scene_Menu || !w.Scene_Map || !w.PA525Entry?.installed?.includes('range') ||
           !has(range,'this.isNextScene(Scene_Battle)') || !has(snap,'Bitmap.snap(this._scene)') ||
           !has(sm.hangUpBitmap,'this._hangUpBitmap') ||
           !has(w.Window_HuRange?.prototype.drawRange,'SceneManager.hangUpBitmap()') ||
           !renderer.rootRenderTarget || !renderer.bindRenderTarget)return;
        const gl=renderer.gl,extract=renderer.extract,canvas=extract.canvas;
        let pending=null;
        stats.range={queued:0,read:0,discarded:0,lost:0};
        function set(bitmap){
            const rec=pending;
            pending=null;
            Object.defineProperty(sm,'_hangUpBitmap',{value:bitmap,configurable:true,writable:true,enumerable:true});
            if(rec){
                rec.target.destroy(true);
                stats.range.discarded++;
            }
        }
        // Context loss invalidates every outstanding render target. If the
        // captured pixels cannot be recovered, keep the existing menu
        // background under the range grid and use stock captures thereafter.
        function lost(){
            if(!pending)return;
            const {target,width,height}=pending;
            pending=null;
            stats.range.lost++;
            set(sm.backgroundBitmap?.() || new Bitmap(width,height));
            target.destroy(true);
        }
        function get(){
            const rec=pending;
            if(!rec)return null;
            const {target,width,height,uid}=rec;
            const previous=renderer._activeRenderTarget;
            const bitmap=new Bitmap(width,height);
            if(!gl.isContextLost() && renderer.CONTEXT_UID===uid && renderer.gl===gl &&
               target.baseTexture?._glRenderTargets?.[uid]){
                try{
                    bitmap._context.drawImage(canvas.call(extract,target),0,0);
                    bitmap._setDirty();
                }catch(e){
                    lost();
                    return sm._hangUpBitmap;
                }finally{
                    if(!gl.isContextLost())
                        renderer.bindRenderTarget(previous?.frameBuffer?previous:renderer.rootRenderTarget);
                }
                if(gl.isContextLost()){
                    lost();
                    return sm._hangUpBitmap;
                }
                stats.range.read++;
            }else{
                lost();
                return sm._hangUpBitmap;
            }
            pending=null;
            set(bitmap);
            target.destroy(true);
            return bitmap;
        }
        // A menu visit seldom opens XdRs' range picker. Keep exactly one
        // captured texture until it is used or replaced. No scene is retained.
        // Preserve the public accessor and direct reads of the original field.
        sm.snapForHangUp=function(){
            const stage=this._scene;
            if(this!==sm || stage?.constructor!==Scene_Map || !this.isNextScene(Scene_Menu) ||
               Graphics._renderer!==renderer || renderer.gl!==gl || gl.isContextLost() ||
               this.snap!==snap || Bitmap.snap!==raw || renderer.extract!==extract || extract.canvas!==canvas ||
               Graphics.width!==1280 || Graphics.height!==720 || renderer.resolution!==1 ||
               stats.range.lost)return range.apply(this,arguments);
            const d=Object.getOwnPropertyDescriptor(this,'_hangUpBitmap');
            if(d && (!d.configurable || (!d.writable && d.get!==get)))return range.apply(this,arguments);
            const width=Graphics.width,height=Graphics.height;
            if(pending)set(null);
            const target=PIXI.RenderTexture.create(width,height);
            try{
                renderer.render(stage,target);
                stage.worldTransform.identity();
                renderer.bindRenderTarget(renderer.rootRenderTarget);
                Object.defineProperty(this,'_hangUpBitmap',{get,set,enumerable:true,configurable:true});
                pending={target,width,height,uid:renderer.CONTEXT_UID};
                stats.range.queued++;
            }catch(e){
                target.destroy(true);
                return range.apply(this,arguments);
            }
        };
        // Materialize on backgrounding while the GL context is still live.
        w.document?.addEventListener('visibilitychange',()=>{
            if(pending && w.document.hidden)get();
        });
        renderer.view?.addEventListener('webglcontextlost',lost);
    }
    function install(){
        const old=Bitmap.snap,renderer=Graphics._renderer,extract=renderer?.extract;
        if(!Graphics.isWebGL() || !renderer?.gl || !extract ||
           !String(old).includes('Graphics._renderer.extract.canvas(renderTexture)') ||
           !String(old).includes('stage.worldTransform.identity()') ||
           !String(extract.canvas).includes('canvasData.data.set(webglPixels)') ||
           !String(extract.pixels).includes('gl.readPixels('))return;
        const canvas=extract.canvas;
        let enabled=true;
        Bitmap.snap=function(stage){
            if(!enabled || !stage || stage!==SceneManager._scene || Graphics._renderer!==renderer ||
               !Graphics.isWebGL() || renderer.extract!==extract ||
               extract.canvas!==canvas || renderer.gl.isContextLost())
                return old.apply(this,arguments);
            const width=Graphics.width,height=Graphics.height;
            const bitmap=new Bitmap(width,height),ctx=bitmap._context;
            const target=PIXI.RenderTexture.create(width,height);
            try{
                renderer.render(stage,target);
                stage.worldTransform.identity();
                // PIXI 4 does not flip an offscreen RenderTexture. Both
                // extractors read identical RGBA. Avoid a second canvas,
                // getImageData, the array copy and the subsequent drawImage.
                try{
                    const buffer=target.baseTexture._glRenderTargets[renderer.CONTEXT_UID],gl=renderer.gl;
                    if(buffer.resolution!==1 || target.frame.x || target.frame.y ||
                       target.frame.width!==width || target.frame.height!==height)
                        throw Error('unexpected PIXI frame');
                    renderer.bindRenderTarget(buffer);
                    const data=ctx.createImageData(width,height),d=data.data;
                    gl.readPixels(0,0,width,height,gl.RGBA,gl.UNSIGNED_BYTE,
                        new Uint8Array(d.buffer,d.byteOffset,d.byteLength));
                    ctx.putImageData(data,0,0);
                    stats.direct++;
                }catch(e){
                    enabled=false;
                    stats.fallback++;
                    ctx.drawImage(extract.canvas(target),0,0);
                }
            }finally{target.destroy({destroyBase:true})}
            bitmap._setDirty();
            return bitmap;
        };
        stats.installed=true;
        installRange(renderer);
    }
    if(SceneManager._scene)install();
    else{
        const run=SceneManager.run;
        SceneManager.run=function(){
            const result=run.apply(this,arguments);
            install();
            return result;
        };
    }
})(window);
