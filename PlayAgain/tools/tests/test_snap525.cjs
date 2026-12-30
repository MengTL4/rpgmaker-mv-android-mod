// Use MV's real fallback and a small mock renderer. The hardware test in
// verify_snap525.js separately compares the pixels on the Android WebView.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),vm=require('node:vm');
const core=fs.readFileSync(path.join(process.argv[2],'js/rpg_core.js'),'utf8');
const raw=core.slice(core.indexOf('Bitmap.snap = function(stage)'));
const source=fs.readFileSync(path.join(__dirname,'../../mod/www/mod/perf525-snap.js'),'utf8');
for(const mode of ['normal','other','size','unsupported','renderer','canvas','failedRender']){
    vm.runInNewContext(`
    const window=globalThis,SceneManager={_scene:{worldTransform:{identity(){}}}};
    const log={renders:0,draws:0,direct:0,destroy:0,dirty:0};
    function Bitmap(){this._context={
        drawImage(){log.draws++},
        createImageData(w,h){return {data:new Uint8ClampedArray(new ArrayBuffer(w*h*4+4),4)}},
        putImageData(img){assert.equal(img.data[0],17);log.direct++}
    }}
    Bitmap.prototype._setDirty=function(){log.dirty++};
    const PIXI={RenderTexture:{create(w,h){return {
        frame:{width:w,height:h,x:0,y:0},
        baseTexture:{_glRenderTargets:[{resolution:mode==='size'?2:1}],_canvasRenderTarget:{canvas:{}}},
        destroy(opts){assert(opts.destroyBase);log.destroy++}
    }}}};
    const Graphics={width:8,height:6,isWebGL:()=>mode!=='canvas',_renderer:{
        CONTEXT_UID:0,render(){log.renders++;if(mode==='failedRender')throw Error('render')},
        bindRenderTarget(){},extract:{
            pixels(){/* gl.readPixels( */},canvas(){/* canvasData.data.set(webglPixels) */return {}}
        },gl:{
            isContextLost(){return false},
            readPixels(x,y,w,h,rgba,type,buf){
                if(mode==='unsupported')throw Error('unsupported');
                assert.equal(buf.byteLength,8*6*4);buf[0]=17;
            }
        }
    }};
    ${raw.slice(0,raw.indexOf('\n};')+3)}
    const old=Bitmap.snap;
    ${source}
    if(mode==='renderer')Graphics._renderer={...Graphics._renderer};
    if(mode==='failedRender'){
        assert.throws(()=>Bitmap.snap(SceneManager._scene),/render/);
        assert.equal(log.destroy,1);
    }else{
        for(let i=0;i<2;i++)Bitmap.snap(mode==='other'?{...SceneManager._scene}:SceneManager._scene);
        assert.equal(log.renders,2);assert.equal(log.destroy,2);assert.equal(log.dirty,2);
        assert.equal(log.direct,mode==='normal'?2:0);assert.equal(log.draws,2-log.direct);
        assert.equal(PA525Snap.fallback,['size','unsupported'].includes(mode)?1:0);
        if(mode==='canvas')assert.equal(Bitmap.snap,old);
    }
    `,{mode,assert});
}
console.log('7 capture, fallback and texture disposal checks passed');
// The second snapshot may be superseded, consumed, or invalidated before it is read.
for(const mode of ['normal','write','hide','lost','error','other','resize','context']){
    vm.runInNewContext(`
    const window=globalThis, callbacks={}, log={render:0,read:0,destroy:0,dirty:0,old:0};
    window.document={hidden:true,addEventListener(k,f){callbacks[k]=f}};
    window.Scene_Map=class {constructor(){this.worldTransform={identity(){}}}};
    window.Scene_Menu=class {};
    window.Window_HuRange=class {drawRange(){return SceneManager.hangUpBitmap()}};
    window.PA525Entry={installed:['range']};
    function Bitmap(){this._context={drawImage(){log.read++}}}
    Bitmap.prototype._setDirty=()=>log.dirty++;
    Bitmap.snap=function(){/* Graphics._renderer.extract.canvas(renderTexture) stage.worldTransform.identity() */};
    const bg={};
    const SceneManager={_scene:new Scene_Map(),
        isNextScene(scene){return scene===Scene_Menu && mode!=='other'},
        snapForHangUp(){/* this.isNextScene(Scene_Battle) */ log.old++},
        snap(){return Bitmap.snap(this._scene)},
        hangUpBitmap(){return this._hangUpBitmap},backgroundBitmap(){return bg}};
    const renderer={CONTEXT_UID:1,view:window.document,gl:{isContextLost:()=>false},resolution:1,
        render(){log.render++},rootRenderTarget:{},bindRenderTarget(){},
        extract:{canvas(){/* canvasData.data.set(webglPixels) */ if(mode==='error')throw Error('lost')},
        pixels(){/* gl.readPixels( */}}};
    const Graphics={_renderer:renderer,isWebGL:()=>true,width:mode==='resize'?640:1280,height:720};
    const PIXI={RenderTexture:{create(){return {baseTexture:{_glRenderTargets:{1:{}}},
        destroy(withBase){assert.equal(withBase,true);assert(!this.dead);this.dead=true;log.destroy++}}}}};
    ${source}
    const sm=SceneManager;
    sm.snapForHangUp();
    if(mode==='other'||mode==='resize'){assert.equal(log.old,1);assert.equal(log.render,0)}
    else{
        assert.equal(log.read,0);
        sm.snapForHangUp();
        assert.equal(log.destroy,1);
        if(mode==='write')sm._hangUpBitmap=bg;
        if(mode==='hide'){callbacks.visibilitychange();assert.equal(log.read,1)}
        if(mode==='lost')callbacks.webglcontextlost();
        if(mode==='context')renderer.CONTEXT_UID++;
        const b=sm._hangUpBitmap;
        assert.equal(b,sm.hangUpBitmap());
        if(mode==='normal'||mode==='hide'){
            assert(b instanceof Bitmap);assert.equal(log.read,1);assert.equal(log.dirty,1);
        }else{
            assert.equal(b,bg);assert.equal(log.read,0);
            if(mode!=='write'){sm.snapForHangUp();assert.equal(log.old,1)}
        }
        assert.equal(log.destroy,2);
    }
    `,{mode,assert});
}
console.log('8 deferred preview lifecycle checks passed');
