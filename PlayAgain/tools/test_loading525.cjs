// Drive the actual pixi-tilemap binder, recording uploads instead of GL calls.
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const read=p=>fs.readFileSync(path.join(process.argv[2],p),'utf8');
const pixi=read('js/libs/pixi-tilemap.js'),script=read('mod/perf525-transition.js');
const k=pixi.indexOf('TileRenderer.prototype.bindTextures = function');
const binder=pixi.slice(k,pixi.indexOf('\n            };',k)+15);
for(const mode of ['normal','return','changed','lost','different','empty','restart']){
    vm.runInNewContext(`
    const w=globalThis,stats={};let tick=0,wait=null,lost=mode==='lost';
    function requestAnimationFrame(f){wait=f}
    const performance={now:()=>tick},calls=[];
    function TileRenderer(){}
    function _hackSubImage(tex,bs){calls.push(bs.texture.id);tick+=11}
    ${binder}
    const PIXI={tilemap:{TileRenderer},VERSION:'4.5.4'};
    const atlas=new TileRenderer();
    const textures=Array.from({length:9},(_,id)=>({valid:id!==2,id,baseTexture:{}}));
    const src={textures};
    const lower={children:[src]},upper={children:[mode==='different'?{textures:[]}:src]};
    if(mode==='empty')lower.children=[];
    atlas.boundSprites=Array.from({length:3},()=>Array.from({length:4},()=>({})));
    atlas.glTextures=Array.from({length:3},()=>({baseTexture:{_glTextures:[{}]}}));
    atlas.maxTextures=3;atlas.texLoc=[];
    const Graphics={_renderer:{CONTEXT_UID:0,gl:{isContextLost:()=>lost},
        plugins:{tilemap:atlas},bindTexture:(t,i)=>i}};
    function Scene_Map(){this._mapLoaded=false;this._spriteset={_tilemap:{lowerLayer:lower,upperLayer:upper}}}
    function Scene_Title(){} function Scene_Load(){}
    const ImageManager={},SceneManager={isPreviousScene:k=>mode!=='return'&&k===Scene_Load};
    function onReturnTrip(){}
    Scene_Map.prototype.isReady=function(){this._mapLoaded=true;return true};
    ${script.slice(script.indexOf('function installAtlas('),script.indexOf('function install()'))}
    installAtlas();
    const m=new Scene_Map();
    if(['lost','return','different','empty'].includes(mode)){
        assert.equal(m.isReady(),true);
        assert.equal(calls.length,0);
    }else{
        let steps=0;
        while(!m.isReady()){
            assert(++steps<18);
            const n=calls.length;
            assert.equal(m.isReady(),false);assert.equal(calls.length,n);
            wait();wait=null;
            if(mode==='restart' && steps===3)atlas.boundSprites[0][0]={};
        }
        const total=calls.length;
        assert.equal(total,mode==='restart'?9:8);
        if(mode==='changed')textures[3]={id:33,baseTexture:{},valid:true};
        atlas.bindTextures(Graphics._renderer,{uniforms:{}},textures);
        assert.equal(calls.length,total+(mode==='changed'?1:0));
        if(mode==='changed')assert.equal(calls.at(-1),33);
        textures.forEach((x,i)=>{
            if(x.valid)assert.strictEqual(x,atlas.boundSprites[i>>2][i&3].texture);
        });
    }
    `,{assert,mode});
}
console.log('Stock tile binder, context reset, identity, hidden frames and fallback checks passed');
