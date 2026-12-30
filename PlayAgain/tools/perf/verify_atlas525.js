// Disposable WebView only. Check every split boundary, then count shared
// atlas writes and turn overlays in any battles appended after "probe".
window.__pa525Probe=async({result,check,raf})=>{
    const atlas=window.PA525Atlas;
    check(atlas?.installed,'missing atlas guard');
    const icon=new Sprite_StateIcon();
    const enabled=[1,2,3,4].filter(n=>icon['bitmap'+n]);
    // Stock 5.2.5 enables only 1 and 2. Exercise the other two on this
    // offscreen sprite, without altering flags for real battle sprites.
    const pages=[1,2,3,4].map(n=>icon['bitmap'+n] ||= ImageManager.loadSystem('IconSet_'+n));
    check(pages.every(Boolean),'missing split pages');
    for(let i=0;i<300 && !pages.every(b=>b.isReady());i++)await raf();
    check(pages.every(b=>b.isReady()),'icon images not loaded');
    const stats=result.atlas={enabled,guard:atlas,alias:icon._aliasBitmap,clears:0,blits:0,updates:0,counters:0};
    for(const [o,key,n] of [[Bitmap.prototype,'clear','clears'],[Bitmap.prototype,'blt','blits']]){
        const old=o[key];
        o[key]=function(){
            if(/^img\/system\/IconSet_[1-4]\.png$/.test(this._url)){
                stats[n]++;
                throw Error('shared atlas write: '+key);
            }
            return old.apply(this,arguments);
        };
    }
    const count=Sprite_StateIcon.prototype.updateTurnAndCounter;
    Sprite_StateIcon.prototype.updateTurnAndCounter=function(){
        stats.counters++;
        return count.apply(this,arguments);
    };
    const cells=result.checks.cells=[];
    const c=document.createElement('canvas');
    c.width=c.height=32;
    const ctx=c.getContext('2d',{willReadFrequently:true});
    function sample(src,x,y){
        ctx.clearRect(0,0,32,32);
        ctx.drawImage(src,x,y,32,32,0,0,32,32);
        return ctx.getImageData(0,0,32,32).data;
    }
    for(const id of [1170,404,0,1,15,16,1599,1600,1611,3199,3200,3201,4799,4800,4801,1170,1170,404]){
        const page=pages[Math.floor(id/1600)],x=id%16*32,y=Math.floor(id/16)%100*32;
        icon._iconIndex=id;
        icon.updateFrame();
        const f=icon._realFrame;
        check(icon.bitmap===page && f.x===x && f.y===y && f.width===32 && f.height===32,
            'incorrect source rectangle '+id);
        const original=sample(page._image,x,y);
        const actual=sample(icon.texture.baseTexture.source,f.x,f.y);
        check(original.every((v,i)=>v===actual[i]),'changed cell '+id);
        cells.push([id,actual.some(v=>v!==0)]);
        stats.updates++;
    }
    check(cells.some(row=>row[1]) && stats.counters===cells.length,'counter or image check');
};
