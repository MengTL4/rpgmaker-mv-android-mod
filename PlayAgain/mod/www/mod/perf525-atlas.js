/* 5.2.5 only. Pack copies an icon into a private 32x32 bitmap when
 * IconSet exceeds MAX_TEXTURE_SIZE. krz then replaces that bitmap with a
 * shared atlas page. Pack must never clear or paint into a shared page. */
(function(w){
    'use strict';
    if(w.PA525Atlas)return;
    const stats=w.PA525Atlas={installed:false,protected:0,private:0};
    function install(){
        const split=w.krz?.iconset,bridge=w.Yanfly?.BSC;
        const base=bridge?.Sprite_StateIcon_updateFrame;
        const outer=w.Sprite_StateIcon?.prototype.updateFrame;
        const has=(f,...s)=>typeof f==='function' && s.every(k=>String(f).includes(k));
        if(!has(outer,'krz.iconset.updateframe.call(this)','this.bitmap = this.bitmap1',
                'this.bitmap = this.bitmap4','this.setFrame(sx, sy, pw, ph)') ||
           !has(split?.updateframe,'Yanfly.BSC.Sprite_StateIcon_updateFrame.call(this)',
                'this.updateTurnAndCounter()') ||
           !has(base,'!this._aliasBitmap','this.bitmap.clear()','this.bitmap.blt(this._originBitmap'))return;
        bridge.Sprite_StateIcon_updateFrame=function(){
            if(this._aliasBitmap && split.loadsmallicon){
                const b=this.bitmap;
                const shared=b && (b===this.bitmap1 || b===this.bitmap2 ||
                    b===this.bitmap3 || b===this.bitmap4);
                // On the first frame krz selects the page immediately after
                // the YEP counter pass. Avoid reading the oversized original.
                const page=Math.floor(this._iconIndex/1600);
                const first=this._iconindex2===-1 && page>=0 && page<4 &&
                    this['bitmap'+(page+1)] && this.updateFrame===outer;
                if(shared || first){
                    stats.protected++;
                    return;
                }
                stats.private++;
            }
            return base.apply(this,arguments);
        };
        stats.installed=true;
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
