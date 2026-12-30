/* Android 5.2.5. Only the original list window may reuse its own canvas.
 * Keep ItemQuality's four separate decorative windows, skins and draw order. */
(function(w){
    'use strict';
    if(w.PA525Canvas)return;
    const stats=w.PA525Canvas={installed:[],reused:0,pixels:0,empty:0,emptyPixels:0,materialized:0,skins:0,cursors:0};
    const has=(fn,...keys)=>typeof fn==='function' && keys.every(s=>String(fn).includes(s));
    function install(){
        const base=Window_Base.prototype, create=base.createContents;
        const contents=Object.getOwnPropertyDescriptor(Window.prototype,'contents');
        if(!has(create,'this.contents = new Bitmap(this.contentsWidth(), this.contentsHeight())',
                       'this.resetFontSettings()') ||
           !has(contents?.get,'this._windowContentsSprite.bitmap') ||
           !has(contents?.set,'this._windowContentsSprite.bitmap = value'))return;

        const owners=new WeakMap();
        const allowed=new Set([w.Window_SkillList,w.Window_EquipItem,w.Window_ItemList,
                               w.Window_ShopSell,w.Window_ShopBuy].filter(Boolean));
        if(has(Sprite.prototype._onBitmapLoad,'this._refreshFrame','this._refresh()') &&
           typeof w.CanvasRenderingContext2D?.prototype.reset==='function'){
            base.createContents=function(){
                if(!allowed.has(this.constructor))return create.apply(this,arguments);
                const before=owners.get(this),sprite=this._windowContentsSprite,b=this.contents;
                // Once Pixi has used this source, the compositor may still be
                // reading it. Let the next refresh use a fresh destination.
                if(before && before.bitmap===b && before.sprite===sprite && b===sprite.bitmap &&
                   b?._dirty && b.__baseTexture?._glTextures &&
                   !Object.keys(b.__baseTexture._glTextures).length &&
                   b.constructor===Bitmap && b.__canvas && b.__context && !b._image &&
                   !b._url && !b.cacheEntry && !b._smooth && !b._loadListeners?.length &&
                   b._loadingState==='none' && !b._defer && !b.__baseTexture?.destroyed &&
                   sprite._onBitmapLoad===Sprite.prototype._onBitmapLoad &&
                   b.width===this.contentsWidth() && b.height===this.contentsHeight() &&
                   typeof b.__context.reset==='function' && !b.__context.isContextLost?.() && !this._bypassResetText){
                    // reset also drops any clip, transformed origin, path, paint
                    // opacity and save stack. clearRect alone cannot do that.
                    b.__context.reset();
                    b._paintOpacity=255;
                    b.fontBold=b.fontItalic=false;
                    b.outlineWidth=4;
                    b.outlineColor='rgba(0, 0, 0, 0.5)';
                    b._setDirty();
                    sprite._refreshFrame=true;
                    sprite._onBitmapLoad(b);
                    this.resetFontSettings();
                    stats.reused++;
                    stats.pixels+=b.width*b.height;
                    return;
                }
                const value=create.apply(this,arguments);
                owners.set(this,{bitmap:this.contents,sprite:this._windowContentsSprite});
                return value;
            };
            stats.installed.push('lists');
        }
        const help=w.Window_ItemHelp?.prototype,init=help?.initialize;
        if(!has(init,'Window_Base.prototype.initialize.call','this.loadWindowskin(windowppng)',
                    'this.contents.paintOpacity = 255','this.hideBackgroundDimmer()') ||
           !has(w.Sprite_ItemHelp?.prototype.drawBackground,'new Window_ItemHelp','Star_ItemHelp3') ||
           !has(w.Yanfly?.Core?.Bitmap_initialize,'if(!this._defer)','this._createCanvas(width, height)') ||
           Object.prototype.hasOwnProperty.call(help,'contents') ||
           Object.prototype.hasOwnProperty.call(help,'createContents'))return;
        const pending=new WeakMap(), building=new WeakSet(),later=new WeakSet();
        const parts=help._refreshAllParts,cursor=help._refreshCursor;
        // A fresh decorative window has no selection. The stock method
        // allocates a 1x1 source for a zero-size frame. Preserve position
        // and delegate immediately if a plugin supplies a real cursor.
        if(has(cursor,'new Bitmap(w2, h2)','this._windowCursorSprite.setFrame(0, 0, w2, h2)')){
            help._refreshCursor=function(){
                const s=this._windowCursorSprite,r=this._cursorRect;
                if(pending.has(this) && s && !s.bitmap && r.width===0 && r.height===0 &&
                   this._width>=2*this._padding && this._height>=2*this._padding &&
                   !r.x && !r.y && !this.origin.x && !this.origin.y){
                    s.setFrame(0,0,0,0);
                    s.move(this._padding,this._padding);
                    stats.cursors++;
                    return;
                }
                return cursor.apply(this,arguments);
            };
        }
        const canDelay=has(parts,'building.has(this)','this._roundWhUp()') &&
            has(help.loadWindowskin,"ImageManager.loadSystem('Window' + windowppng)");
        if(canDelay)help._refreshAllParts=function(){
            if(!later.has(this))return parts.apply(this,arguments);
            this._roundWhUp();
            stats.skins++;
        };
        function discard(win,rec){
            pending.delete(win);
            rec.sprite.renderable=rec.renderable;
        }
        help.initialize=function(){
            if(this.constructor!==w.Window_ItemHelp)return init.apply(this,arguments);
            const quality=arguments[4];
            // Wait for ItemQuality's final skin during construction. If the
            // target hasn't loaded, preserve MV's interim default background.
            // Peek only. Don't start a load or modify the cache's LRU order.
            const delay=canDelay && /^\d+$/.test(quality) &&
                ImageManager._imageCache?._items?.['img/system/Window'+quality+'.png:0']?.bitmap?.isReady();
            if(delay)later.add(this);
            building.add(this);
            let result;
            try{result=init.apply(this,arguments)}
            finally{building.delete(this);later.delete(this)}
            if(delay)parts.call(this);
            return result;
        };
        help.createContents=function(){
            if(!building.has(this) || pending.has(this))return create.apply(this,arguments);
            const width=this.contentsWidth(),height=this.contentsHeight();
            if(width<=0 || height<=0)return create.apply(this,arguments);
            const sprite=this._windowContentsSprite,bitmap=Object.create(Bitmap.prototype);
            bitmap._defer=true;
            bitmap.initialize(width,height);
            delete bitmap._defer;
            const rec={width,height,bitmap,sprite,renderable:sprite.renderable};
            pending.set(this,rec);
            sprite.renderable=false;
            this.resetFontSettings();
            stats.empty++;
            stats.emptyPixels+=width*height;
        };
        // ItemQuality only sets paintOpacity=255 on the new, already opaque
        // Bitmap. Preserve all font defaults and provide full storage on any
        // subsequent access to window.contents, including another plugin's.
        Object.defineProperty(help,'contents',{
            configurable:true,
            get(){
                const rec=pending.get(this);
                if(!rec)return contents.get.call(this);
                if(building.has(this))return rec.bitmap;
                const b=rec.bitmap;
                b._createCanvas(rec.width,rec.height);
                discard(this,rec);
                contents.set.call(this,b);
                stats.materialized++;
                return b;
            },
            set(value){
                const rec=pending.get(this);
                if(rec)discard(this,rec);
                contents.set.call(this,value);
            }
        });
        stats.installed.push('decorations');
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
