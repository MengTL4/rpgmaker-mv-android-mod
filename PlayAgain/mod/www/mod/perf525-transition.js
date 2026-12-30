/* Bounded caches for immutable 5.2.5 art. Neither scenes nor window
 * instances are kept alive between battles. No save data is modified. */
(function (w) {
    'use strict';
    if (w.PA525Transition) return;
    const stats = w.PA525Transition = {frames:0, backs:0, coalesced:0, mapHits:0,
        mapPixels:0, skinPixels:0, retained:0, atlasHits:0, skins:false, maps:false};

    function installSkins() {
        const p = Window.prototype, base = Window_Base.prototype;
        const init = base.initialize, all = p._refreshAllParts;
        if (!String(init).includes('this.loadWindowskin()') || !String(init).includes('this.updatePadding()') ||
            !String(p._refreshBack).includes('bitmap.adjustTone') ||
            !String(p._refreshFrame).includes('this._windowFrameSprite.bitmap = bitmap') ||
            !String(all).includes('this._roundWhUp()')) return;
        // move(), padding and an already loaded skin can invalidate the
        // same window three times during construction. Keep rounding eager.
        const building = new WeakSet();
        base.initialize = function () {
            building.add(this);
            let result;
            try { result = init.apply(this, arguments); }
            finally { building.delete(this); }
            this._refreshAllParts();
            return result;
        };
        p._refreshAllParts = function () {
            if (!building.has(this)) return all.apply(this, arguments);
            this._roundWhUp();
            stats.coalesced++;
        };
        // Only share the stock border and background. Text, cursor, window
        // dimensions, opacity and per-instance sprites are independent.
        const pool = new Map(), limit = 3 * 1024 * 1024;
        // ItemQuality alternates the default and rarity-specific skins four
        // times per tooltip. Keep both inside the same bounded LRU. A changed
        // skin gets a fresh identity and the unreachable entries age out.
        const skinIds = new WeakMap();
        let nextId = 0;
        const dirty = Bitmap.prototype._setDirty;
        Bitmap.prototype._setDirty = function () {
            skinIds.delete(this);
            return dirty.apply(this, arguments);
        };
        for (const part of ['Back','Frame']) {
            const fn = '_refresh' + part, old = p[fn], back = part === 'Back';
            const field = '_window' + part + 'Sprite';
            p[fn] = function () {
                if (building.has(this)) return;
                const skin = this._windowskin;
                if (!skin || !skin.isReady() || !skin.width || !this[field])
                    return old.apply(this, arguments);
                if (!skinIds.has(skin)) skinIds.set(skin, ++nextId);
                const margin = back ? this._margin : 0;
                const width = this._width - 2 * margin, height = this._height - 2 * margin;
                const n = width * height;
                if (!(width > 0 && height > 0 && n <= limit / 3))
                    return old.apply(this, arguments);
                const key = skinIds.get(skin) + part + width + 'x' + height + (back ? ':' + this._colorTone.join(',') : '');
                const entry = pool.get(key);
                if (entry) {
                    pool.delete(key);
                    pool.set(key, entry);
                    const s = this[field];
                    s.bitmap = entry.bitmap;
                    s.setFrame(0, 0, width, height);
                    if (back) s.move(margin, margin);
                    stats[back ? 'backs' : 'frames']++;
                    return;
                }
                const result = old.apply(this, arguments);
                const bitmap = this[field].bitmap;
                if (!bitmap || bitmap.width !== width || bitmap.height !== height) return result;
                while (pool.size && (stats.skinPixels + n > limit || pool.size >= 96)) {
                    const first = pool.keys().next().value;
                    stats.skinPixels -= pool.get(first).n;
                    pool.delete(first);
                }
                pool.set(key, {bitmap, n});
                stats.skinPixels += n;
                return result;
            };
        }
        stats.skins = true;
    }

    function installMaps() {
        const mp = Scene_Map.prototype, start = mp.start;
        const get = ImageCache.prototype.get, clear = ImageManager.clear;
        const saved = new Map(), paths = ['img/tilesets/', 'img/characters/', 'img/parallaxes/'];
        const load = ImageManager.loadNormalBitmap;
        let keys = new WeakMap();
        // The first map can already exceed ImageCache.limit before the battle.
        // Keep the exact path/hue key only while its sprite still owns the art.
        ImageManager.loadNormalBitmap = function (path, hue) {
            const b = load.apply(this, arguments);
            if (b && typeof path === 'string' && paths.some(prefix => path.startsWith(prefix)))
                keys.set(b, this._generateCacheKey(path, hue));
            return b;
        };
        let owner = null, mapId = 0;
        function release() {
            saved.clear();
            owner = null;
            stats.mapPixels = stats.retained = 0;
        }
        onReturnTrip(function () {
            release();
            holdTextures(Graphics._renderer?.textureGC);
            const sp = this._spriteset, cache = ImageManager._imageCache;
            if (sp && sp._tilemap && cache?._items) {
                owner = cache;
                mapId = $gameMap.mapId();
                const used = new Set(sp._tilemap.bitmaps);
                for (const s of sp._characterSprites || []) used.add(s.bitmap);
                if (sp._parallax) used.add(sp._parallax.bitmap);
                // Prefer the tileset. Reusing the same baseTexture also lets
                // pixi-tilemap reuse the existing atlas without texSubImage2D.
                for (const entry of Object.values(cache._items)) {
                    if (used.has(entry.bitmap) && !keys.has(entry.bitmap))
                        keys.set(entry.bitmap, entry.key);
                }
                for (const path of paths) {
                    for (const b of used) {
                        const key = keys.get(b);
                        if (!key || !key.startsWith(path) || saved.has(key) || !b.isReady()) continue;
                        if (cache._items[key] && cache._items[key].bitmap !== b) continue;
                        const pixels = b.width * b.height;
                        if (pixels && stats.mapPixels + pixels <= 10 * 1024 * 1024 && saved.size < 128) {
                            saved.set(key, b);
                            stats.mapPixels += pixels;
                        }
                    }
                }
                stats.retained = saved.size;
            }
        },release);
        ImageCache.prototype.get = function (key) {
            const b = get.apply(this, arguments);
            if (b || this !== owner || !saved.has(key) || mapId !== $gameMap.mapId()) return b;
            const art = saved.get(key);
            if (!art.isReady() || art._baseTexture?.hasLoaded === false) return b;
            stats.mapHits++;
            this.add(key, art);
            return art;
        };
        const wrapped = new WeakSet();
        function holdTextures(gc) {
            if (!gc || typeof gc.run !== 'function' || wrapped.has(gc)) return;
            wrapped.add(gc);
            const run = gc.run;
            gc.run = function () {
                if (owner) for (const b of saved.values()) {
                    const base = b._baseTexture;
                    if (base && !base.destroyed) base.touched = this.count;
                }
                return run.apply(this, arguments);
            };
            stats.pin = true;
        }
        mp.start = function () {
            try { return start.apply(this, arguments); }
            finally { release(); }
        };
        const title = Scene_Title.prototype, create = title.create;
        title.create = function () { release(); return create.apply(this, arguments); };
        ImageManager.clear = function () {
            release();
            keys = new WeakMap();
            return clear.apply(this, arguments);
        };
        stats.maps = true;
    }
    // The first menu visit can evict the visible tiles before the player
    // returns. Use the same bounded cache as battles for this round trip.
    function onReturnTrip(remember,reset){
        const mp=Scene_Map.prototype,launch=mp.launchBattle,stop=mp.stop;
        // A load from the menu can replace $gameMap with another instance
        // of the same map ID. Drop any retained resources before extraction.
        const dm=w.DataManager,create=dm?.createGameObjects;
        if(create)dm.createGameObjects=function(){
            reset();
            return create.apply(this,arguments);
        };
        mp.launchBattle=function(){
            remember.call(this);
            return launch.apply(this,arguments);
        };
        mp.stop=function(){
            if(this.constructor===Scene_Map && (SceneManager._nextScene instanceof Scene_MenuBase ||
                (w.Scene_HangUpOptions && SceneManager.isNextScene(w.Scene_HangUpOptions))))
                remember.call(this);
            return stop.apply(this,arguments);
        };
    }
    // During initial map creation, refreshTileset can obtain an early BaseTexture
    // before Bitmap.decode replaces it. The atlas still contains the same image.
    // Reconcile only that identity mismatch on a return to the very same map.
    function installAtlas() {
        const tile=PIXI.tilemap?.TileRenderer?.prototype;
        if(PIXI.VERSION!=='4.5.4' || !String(tile?.bindTextures).includes('bs.texture.baseTexture !== texture.baseTexture'))return;
        const mp=Scene_Map.prototype, start=mp.start;
        // A cold load may upload eight different tileset images in the
        // first visible frame. Let the original tile renderer populate its
        // own slots between loading frames. It rechecks every slot at draw.
        const ready=mp.isReady, bind=tile.bindTextures;
        const loading=new WeakMap();
        stats.loadingUploads=0;
        if(w.Scene_Load && w.requestAnimationFrame && SceneManager.isPreviousScene &&
           String(bind).includes('shader.uniforms.uSamplers = this.texLoc')){
            mp.isReady=function(){
                const existed=this._mapLoaded,ok=ready.apply(this,arguments);
                if(!this._mapLoaded || SceneManager._sceneStarted ||
                   !SceneManager.isPreviousScene(Scene_Load))return ok;
                let state=loading.get(this);
                if(!state)loading.set(this,state={frames:0,wait:false});
                if(state.wait)return false;
                if(++state.frames>14)return ok;
                const r=Graphics._renderer,atlas=r?.plugins?.tilemap,map=this._spriteset?._tilemap;
                const lower=map?.lowerLayer?.children,upper=map?.upperLayer?.children;
                const textures=lower?.[0]?.textures;
                if(!textures || lower.length!==1 || upper?.length!==1 || atlas?.bindTextures!==bind ||
                   textures.length>4*atlas.maxTextures || r.gl.isContextLost() ||
                   !textures.every((t,i)=>t?.baseTexture===upper[0].textures?.[i]?.baseTexture &&
                        atlas.boundSprites?.[i>>2]?.[i&3]))return ok;
                function yieldFrame(){
                    state.wait=true;
                    requestAnimationFrame(()=>{state.wait=false});
                    return false;
                }
                if(!existed)return yieldFrame();
                const subset=[],begin=performance.now();
                for(let i=0;i<textures.length;i++){
                    const t=textures[i];
                    if(!t?.valid || atlas.boundSprites[i>>2][i&3].texture?.baseTexture===t.baseTexture)continue;
                    // A sparse array keeps the original page and quadrant.
                    subset[i]=t;
                    bind.call(atlas,r,{uniforms:{}},subset);
                    subset[i]=null;
                    stats.loadingUploads++;
                    if(performance.now()-begin>9)return yieldFrame();
                }
                return ok;
            };
        }
        const clear=ImageManager.clear, title=Scene_Title.prototype, create=title.create;
        let pending=null;
        function slots(scene,visit) {
            const r=Graphics._renderer, atlas=r?.plugins?.tilemap, map=scene._spriteset?._tilemap;
            if(!atlas?.boundSprites || !map?.bitmaps || !map.lowerLayer || r.gl.isContextLost())return;
            map.bitmaps.forEach((b,i)=>{
                const slot=atlas.boundSprites[i>>2]?.[i&3], old=slot?.texture?.baseTexture;
                const img=old?.source, target=atlas.glTextures[i>>2]?.baseTexture?._glTextures?.[r.CONTEXT_UID];
                if(!target || !(img instanceof HTMLImageElement) || !img.complete || !img.src.startsWith('blob:') ||
                   !b?.isReady() || b._image!==img || !b._url?.startsWith('img/tilesets/'))return;
                const base=b._baseTexture;
                if(old===base || base.source!==img || !old.hasLoaded || !base.hasLoaded ||
                   old.width!==base.width || old.height!==base.height || base.width!==img.naturalWidth ||
                   base.height!==img.naturalHeight || base.premultipliedAlpha!==old.premultipliedAlpha)return;
                visit(i,slot,target,old,base,img.src);
            });
        }
        onReturnTrip(function(){
            pending={map:$gameMap.mapId(),slots:[]};
            slots(this,(i,slot,target,old,base,url)=>{
                pending.slots[i]={slot,target,old,base,url};
            });
        },()=>{pending=null});
        mp.start=function(){
            const entry=pending;
            pending=null;
            const result=start.apply(this,arguments);
            if(entry && entry.map===$gameMap.mapId())slots(this,(i,slot,target,old,base,url)=>{
                const prev=entry.slots[i];
                if(prev && prev.slot===slot && prev.target===target && prev.old===old &&
                   prev.base===base && prev.url===url){
                    slot.texture=new PIXI.Texture(base);
                    stats.atlasHits++;
                }
            });
            return result;
        };
        title.create=function(){pending=null;return create.apply(this,arguments)};
        ImageManager.clear=function(){pending=null;return clear.apply(this,arguments)};
    }
    function install() {
        installSkins();
        installMaps();
        installAtlas();
    }
    if (SceneManager._scene) install();
    else {
        const run = SceneManager.run;
        SceneManager.run = function () { install(); return run.apply(this, arguments); };
    }
})(window);
