// Exercise the full, unmodified DataManager.loadGame -> Scene_Map path.
// Only the file bridge and the slot index point at the synthetic memory save.
window.__pa525Probe=async({go,run,scene,result,check,ready})=>{
    check(window.__suiteGuard525 && !$gameSystem.canAutosave(),'guard');
    const snapshot=()=>JSON.stringify([$gameParty.gold(),$gameMap.mapId(),$gameParty.leader().actorId(),
        $gameParty.leader().skills().length,$gameParty.armors().length,$gameParty.weapons().length,
        $gameParty._actors,$gameParty._battleMembers,$gameParty.GTWar?._skills?.map(x=>x.id),
        $gameActors._data.map(a=>a && [a.actorId(),a._skills,a._equips]),$gameParty._items,
        $gameParty._armors,$gameParty._weapons]);
    const before=snapshot();
    const raw=JsonEx.stringify(DataManager.makeSaveContents());
    const packed=LZString.compressToBase64(btoa(pako.deflate(raw,{to:'string',level:1})));
    const meta=DataManager.makeSavefileInfo(),index=DataManager.loadGlobalInfo;
    const read=Star.ReadFile,judge=Star.JudgeFile,slot=1,key='save/'+StorageManager.webStorageKey(slot)+'.rpgsave';
    const h=PA525Save.hits,w=PA525Save.workers,prepared=PA525Save.prepared;
    let reads=0;
    try{
        DataManager.loadGlobalInfo=()=>[null,meta];
        Star.JudgeFile=function(path){return path===key||judge.apply(this,arguments)};
        Star.ReadFile=function(path){
            if(path!==key)return read.apply(this,arguments);
            reads++;
            return packed;
        };
        await go('Scene_Load');
        const s=scene();
        await run('Slot.preview',()=>s._listWindow.select(slot-1),3,()=>PA525Save.prepared>prepared);
        check(s._infoWindow._valid && s.savefileId()===slot,'slot');
        await run('Slot.confirm',()=>{
            s._listWindow.deactivate();
            s._actionWindow.deactivate();
            s.performActionLoad();
        },5,ready('Scene_Map'));
        const after=snapshot();
        check(s._loadSuccess && $gameParty instanceof Game_Party && $gameMap instanceof Game_Map,'load');
        check(before===after,'roster, pet, skills, equipment and inventory');
        check(PA525Save.hits===h+1 && reads>=2 && PA525Save.workers>w,'warm');
        result.checks.resume={slot,reads,identical:true,loaded:true,workers:PA525Save.workers-w};
        result.saveHooks=PA525Save;
        result.tiles=PA525Transition.loadingUploads||0;
        if(window.__readAtlas525){
            // Read back only after the timing window. No pixels leave the device.
            const r=Graphics._renderer,gl=r.gl,atlas=r.plugins.tilemap;
            const hashes=result.checks.tiles=[],prev=gl.getParameter(gl.FRAMEBUFFER_BINDING);
            const fb=gl.createFramebuffer(),buf=new Uint8Array(1024*1024*4);
            const textures=scene()._spriteset._tilemap.lowerLayer.children[0].textures;
            try{
                gl.bindFramebuffer(gl.FRAMEBUFFER,fb);
                for(let i=0;i<textures.length;i++){
                    const t=textures[i];
                    if(!t?.valid)continue;
                    const sprite=atlas.boundSprites[i>>2][i&3];
                    check(t.baseTexture===sprite.texture.baseTexture,'atlas source '+i);
                    const tex=atlas.glTextures[i>>2].baseTexture._glTextures[r.CONTEXT_UID].texture;
                    gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,tex,0);
                    check(gl.checkFramebufferStatus(gl.FRAMEBUFFER)===gl.FRAMEBUFFER_COMPLETE,'atlas target');
                    gl.readPixels(sprite.position.x,sprite.position.y,1024,1024,gl.RGBA,gl.UNSIGNED_BYTE,buf);
                    let h=2166136261;
                    for(let j=0;j<buf.length;j++)h=Math.imul(h^buf[j],16777619);
                    hashes.push([i,h>>>0]);
                }
                check(hashes.length>1 && new Set(hashes.map(x=>x[1])).size>1,'atlas pixels');
            }finally{gl.bindFramebuffer(gl.FRAMEBUFFER,prev);gl.deleteFramebuffer(fb)}
        }
    }finally{
        DataManager.loadGlobalInfo=index;Star.ReadFile=read;Star.JudgeFile=judge;
    }
};
