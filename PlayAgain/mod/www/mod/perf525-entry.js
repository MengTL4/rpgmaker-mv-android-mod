/* Only for the 5.2.5 plugin chain. No persistent actor data. */
(function(w){
    'use strict';
    if(w.PA525Entry)return;
    const stats=w.PA525Entry={installed:[],skipped:[],snapshots:0,labels:0,panels:0,
        expanded:0,colors:0,skillHits:0,traitHits:0,images:0,pixels:0,evicted:0};
    const has=(fn,...tokens)=>typeof fn==='function' && tokens.every(k=>String(fn).includes(k));
    function install(){
        const g=Game_Actor.prototype, sm=SceneManager, win=Window.prototype;
        function feature(key,ok,func){
            if(!ok){stats.skipped.push(key);return}
            func();
            stats.installed.push(key);
        }
        // XdRs uses this extra map capture only for the hang-up range picker.
        // Opening the menu captures again. Keep the actual battle transition.
        const snap=sm.snapForHangUp;
        feature('range',has(snap,'this._hangUpBitmap = this.snap()') &&
            has(w.Window_HuRange?.prototype.drawRange,'SceneManager.hangUpBitmap()'),()=>{
            sm.snapForHangUp=function(){
                if(this._scene instanceof Scene_Map && this.isNextScene(Scene_Battle)){
                    stats.snapshots++;return;
                }
                return snap.apply(this,arguments);
            };
        });
        // WeaknessDisplay replaces YEP's label draw with an empty function.
        // Even so the label measures every enemy's name at every logic tick.
        const enemy=Sprite_Enemy.prototype, label=w.Window_EnemyVisualSelect?.prototype;
        const create=enemy.createVisualSelectWindow, empty=label?.refresh;
        feature('labels',has(create,'new Window_EnemyVisualSelect()') &&
            has(enemy.addVisualSelectWindow,'if (!this._visualSelect) return') &&
            has(enemy.checkExistInSceneChildren,'if (!this._visualSelect) return') &&
            has(label?.initialize,'this.opacity = 0','Yanfly.Param.BECShowSelectBox') &&
            /^function\s*\(\s*\)\s*\{\s*\}$/.test(String(empty)),()=>{
            enemy.createVisualSelectWindow=function(){
                if(label.refresh===empty && !Yanfly.Param.BECShowSelectBox){
                    this._visualSelect=false;
                    stats.labels++;
                    return;
                }
                return create.apply(this,arguments);
            };
        });
        // Never reuse a sampled palette across skin changes or draw operations.
        const proto=Window_Base.prototype,color=proto.textColor,dirty=Bitmap.prototype._setDirty;
        feature('palette',has(color,'this.windowskin.getPixel(px, py)','n % 8'),()=>{
            const colors=new WeakMap();
            Bitmap.prototype._setDirty=function(){
                colors.delete(this);
                return dirty.apply(this,arguments);
            };
            proto.textColor=function(n){
                const b=this.windowskin;
                if(!b?.isReady() || !(n>=0 && n<32 && Number.isInteger(n)))return color.apply(this,arguments);
                let palette=colors.get(b);
                if(!palette){palette=[];colors.set(b,palette)}
                if(palette[n]!==undefined){stats.colors++;return palette[n]}
                return palette[n]=color.apply(this,arguments);
            };
        });
        // A readonly test can request skills and allTraits many times. Only
        // share lists during the same equipment check or panel traversal.
        let batch=null;
        function within(owner,fn,ctx,args,panel=false){
            const outer=batch;
            batch={owner,panel};
            try{return fn.apply(ctx,args)}
            finally{batch=outer}
        }
        const release=g.releaseUnequippableItems, equip=g.canEquip;
        const members=Game_Party.prototype.members, side=w.Window_BattleSideStatus?.prototype;
        feature('reads',has(release,'this.canEquip(item)','this._equips[i].setObject(null)','this.equipSlots()') &&
            has(equip,'this.canEquipWeapon(item)','this.canEquipArmor(item)') &&
            has(g.allTraits,'this.traitObjects()','objects[i].traits') &&
            has(g.skills,'active.get(this)') && has(side?.update,'Window_BattleSideBase.prototype.update'),()=>{
            for(const [key,metric] of [['skills','skillHits'],['allTraits','traitHits']]){
                const old=g[key];
                g[key]=function(){
                    if(!batch || batch.owner!==this)return old.apply(this,arguments);
                    if(batch[key]){stats[metric]++;return batch[key]}
                    return batch[key]=old.apply(this,arguments);
                };
                // Preserve the lookup guard on the original allTraits implementation.
                if(key==='allTraits')Object.defineProperty(g[key],'pa525Original',{value:old});
            }
            // Invalidate before either ordinary or forced removals. The same
            // item can occupy two slots. Never infer the slot from identity.
            for(const [obj,key] of [[g,'tradeItemWithParty'],[Game_Item.prototype,'setObject']]){
                const old=obj[key];
                obj[key]=function(){
                    batch=null;
                    return old.apply(this,arguments);
                };
            }
            // One permission answer per type during this read-only part of
            // the release loop. Both item-removal paths above discard it.
            for(const key of ['isEquipAtypeOk','isEquipWtypeOk','isEquipTypeSealed']){
                const get=g[key];
                if(typeof get!=='function')continue;
                g[key]=function(id){
                    if(batch?.owner!==this || !batch.release)return get.apply(this,arguments);
                    const table=batch[key] || (batch[key]=new Map());
                    if(!table.has(id))table.set(id,get.apply(this,arguments));
                    return table.get(id);
                };
            }
            g.releaseUnequippableItems=function(){
                const outer=batch;
                batch={owner:this,release:true};
                try{return release.apply(this,arguments)}
                finally{batch=outer}
            };
            const update=side.update;
            side.update=function(){
                return within(this._actor,update,this,arguments,true);
            };
            const boost=w.Star?.ActorAttributePlusPoints, passive=boost?.Game_Actor_paramBaseBoost;
            if(has(passive,'passivePBST','passiveINDM','iteratePassiveSkill')){
                boost.Game_Actor_paramBaseBoost=function(){
                    if(batch?.owner===this)return passive.apply(this,arguments);
                    return within(this,passive,this,arguments);
                };
            }
            // This function only reads the equipped items and applies the
            // numeric WPNM/ARMM modifiers. Keep the list local to one stat.
            const plus=g.paramPlusBoost;
            if(has(plus,'passiveWPNM','passiveARMM','Utility.calcParamBoost','item.params[paramId]')){
                g.paramPlusBoost=function(){
                    if(batch?.owner===this)return plus.apply(this,arguments);
                    return within(this,plus,this,arguments);
                };
            }
            Game_Party.prototype.members=function(){
                if(!batch?.panel || this!==w.$gameParty)return members.apply(this,arguments);
                return batch.members || (batch.members=members.apply(this,arguments));
            };
        });
        // These battle overlays draw directly into contents, set opacity to
        // zero in initialize, and don't normally show a frame, cursor or arrows.
        // Restore the complete engine parts if a plugin does request them.
        const lightweight=[w.Window_BattleSideBase,w.Window_WeaknessDisplay,w.Window_VisualHPGauge];
        feature('panels',lightweight.every(k=>has(k?.prototype.initialize,'this.opacity = 0')) &&
            has(win._createAllParts,'this._windowSpriteContainer','this._windowContentsSprite = new Sprite()') &&
            has(win.updateTransform,'this._updateContents()','PIXI.Container.prototype.updateTransform') &&
            has(win._roundWhUp,'Math.ceil'),()=>{
            const compact=new WeakSet();
            function expand(panel){
                if(!compact.delete(panel))return;
                const opacity=panel.opacity,back=panel.backOpacity,open=panel.openness;
                const content=panel._windowContentsSprite, front=panel.getChildIndex(content);
                panel.removeChild(content);
                const rest=panel.removeChildren();
                win._createAllParts.call(panel);
                const idx=panel.getChildIndex(panel._windowContentsSprite);
                panel.removeChild(panel._windowContentsSprite);
                panel.addChildAt(content,idx);
                panel._windowContentsSprite=content;
                rest.forEach((child,i)=>{
                    if(i<front)panel.addChildAt(child,1+i);
                    else panel.addChild(child);
                });
                panel.opacity=opacity;
                panel.backOpacity=back;
                panel._openness=-1;
                panel.openness=open;
                win._refreshAllParts.call(panel);
                stats.expanded++;
            }
            if(has(w.Window_ScrollText?.prototype.initialize,'this.opacity = 0'))lightweight.push(Window_ScrollText);
            if(has(w.Window_BattleLog?.prototype.initialize,'SAN_Window_BattleLog_prototype_initialize_ResidualSprites'))
                lightweight.push(Window_BattleLog);
            for(const type of lightweight){
                const p=type.prototype;
                p._createAllParts=function(){
                    if(!(sm._scene instanceof Scene_Battle))return win._createAllParts.apply(this,arguments);
                    compact.add(this);
                    this._windowSpriteContainer=new PIXI.Container();
                    this._windowBackSprite=new PIXI.Container();
                    this._windowBackSprite.alpha=192/255;
                    this._windowContentsSprite=new Sprite();
                    this.addChild(this._windowContentsSprite);
                    stats.panels++;
                };
                p._refreshAllParts=function(){
                    if(!compact.has(this))return win._refreshAllParts.apply(this,arguments);
                    this._roundWhUp();
                    this._refreshContents();
                };
                p._refreshCursor=function(){
                    if(!compact.has(this))return win._refreshCursor.apply(this,arguments);
                    if(this._cursorRect.width>0 && this._cursorRect.height>0)expand(this);
                };
                p._refreshBack=function(){
                    if(!compact.has(this))return win._refreshBack.apply(this,arguments);
                };
                p.updateTransform=function(){
                    if(compact.has(this) && !this.opacity && !this.pause && !this.downArrowVisible && !this.upArrowVisible){
                        this._updateContents();
                        return PIXI.Container.prototype.updateTransform.call(this);
                    }
                    expand(this);
                    return win.updateTransform.call(this);
                };
            }
        });
        feature('art',has(ImageManager.loadNormalBitmap,'_generateCacheKey') &&
            has(ImageManager.reserveNormalBitmap,'this.loadNormalBitmap(path, hue)') &&
            has(ImageCache.prototype.get,'saved.has(key)') && has(ImageCache.prototype.add,'this._items'),installArt);
        const scene=Scene_Battle.prototype;
        feature('stages',typeof w.requestAnimationFrame==='function' &&
            /^function\s*\(\s*\)\s*\{\s*\}$/.test(String(Scene_Base.prototype.create)) &&
            has(scene.create,'_mog_trefct_scbattle_create.call(this)') &&
            has(w._mog_trefct_scbattle_create,'Scene_Base.prototype.create.call(this)','this.createDisplayObjects()') &&
            has(scene.createDisplayObjects,'Yanfly.Party.Scene_Battle_createDisplayObjects.call(this)') &&
            has(Yanfly.Party.Scene_Battle_createDisplayObjects,'this.createSpriteset()','this.createWindowLayer()','this.createAllWindows()') &&
            has(scene.createAllWindows,'Scene_Battle_prototype_createAllWindows.call(this)') &&
            has(scene.isReady,'ImageManager.isReady()') && has(sm.onSceneCreate,'Graphics.startLoading()'),stageEntry);
    }

    // MV won't render or tick a battle before isReady. Split preparation at
    // the existing plugin boundary, while the engine is still loading art.
    function stageEntry(){
        const p=Scene_Battle.prototype, create=p.create,ready=p.isReady,stop=p.stop;
        const pending=new WeakMap();
        stats.stages=0;
        function yieldFrame(state){
            state.wait=true;
            requestAnimationFrame(()=>{state.wait=false});
        }
        p.create=function(){
            if(this.constructor!==Scene_Battle || !SceneManager.isPreviousScene(Scene_Map) ||
               BattleManager.isBattleTest() || $gameTemp.hasStoredBattleSpriteset() || arguments.length)
                return create.apply(this,arguments);
            const state={first:true};
            pending.set(this,state);
            this.createSpriteset();
            this.createWindowLayer();
            this.createLogWindow();
            yieldFrame(state);
        };
        // An external scene change during loading still needs the command
        // windows. Complete construction before MV tries to close them.
        p.stop=function(){
            const state=pending.get(this);
            if(state?.first){
                state.wait=false;
                this.isReady();
            }
            pending.delete(this);
            return stop.apply(this,arguments);
        };
        p.isReady=function(){
            const state=pending.get(this);
            if(!state)return ready.apply(this,arguments);
            if(state.wait)return false;
            if(state.first){
                state.first=false;
                // The original chain executes every remaining constructor,
                // setter and MOG transition in its original relative order.
                const done=['createSpriteset','createWindowLayer','createLogWindow'];
                const saved=done.map(key=>Object.getOwnPropertyDescriptor(this,key));
                for(const k of done)this[k]=()=>{};
                try{create.call(this)}
                finally{
                    done.forEach((key,i)=>{
                        if(saved[i])Object.defineProperty(this,key,saved[i]);
                        else delete this[key];
                    });
                }
                stats.stages++;
                yieldFrame(state);
                return false;
            }
            pending.delete(this);
            return ready.apply(this,arguments);
        };
    }
    // Keep only previously requested, decoded art. Never start a prefetch.
    // MV's 10 MP cache evicts even the party graphics within a single turn.
    function installArt(){
        const cache=new Map(),limit=18*1024*1024, pending=new WeakSet(), hooked=new WeakSet();
        const paths=/^img\/(?:animations\/|system\/IconSet|sv_actors\/|sv_enemies\/|battlebacks[12]\/|enemies\/)/;
        const load=ImageManager.loadNormalBitmap, clear=ImageManager.clear, title=Scene_Title.prototype.create;
        let version=0;
        function drop(key){
            const entry=cache.get(key);
            if(entry){stats.pixels-=entry.size;cache.delete(key)}
        }
        function retain(key,b){
            const size=b.width*b.height;
            if(!b.isReady() || !size || size>3*1024*1024)return;
            drop(key);
            while(cache.size && (stats.pixels+size>limit || cache.size>=64)){
                drop(cache.keys().next().value);
                stats.evicted++;
            }
            cache.set(key,{b,size,last:performance.now()});
            stats.pixels+=size;
        }
        function reset(){version++;cache.clear();stats.pixels=0}
        ImageManager.clear=function(){reset();return clear.apply(this,arguments)};
        Scene_Title.prototype.create=function(){reset();return title.apply(this,arguments)};
        function protect(gc){
            if(!gc || hooked.has(gc) || typeof gc.run!=='function')return;
            hooked.add(gc);
            const run=gc.run;
            gc.run=function(){
                const now=performance.now();
                for(const [key,entry] of cache){
                    if(now-entry.last>45000){drop(key);continue}
                    const base=entry.b.__baseTexture;
                    if(base && !base.destroyed && now-entry.last<18000)base.touched=this.count;
                }
                return run.apply(this,arguments);
            };
        }
        ImageManager.loadNormalBitmap=function(path,hue){
            if(!(SceneManager._scene instanceof Scene_Battle) || !paths.test(path))
                return load.apply(this,arguments);
            const key=this._generateCacheKey(path,hue),record=cache.get(key);
            const engine=this._imageCache._items?.[key]?.bitmap;
            if(record && (!engine || engine===record.b) && record.b.isReady() &&
                !record.b.__baseTexture?.destroyed && record.b.__baseTexture?.hasLoaded!==false){
                cache.delete(key);
                cache.set(key,record);
                record.last=performance.now();
                if(!engine){stats.images++;return record.b}
                return load.apply(this,arguments);
            }
            if(record)drop(key);
            protect(Graphics._renderer?.textureGC);
            const bitmap=load.apply(this,arguments);
            if(bitmap.isReady())retain(key,bitmap);
            else if(!pending.has(bitmap)){
                pending.add(bitmap);
                const token=version;
                bitmap.addLoadListener(b=>{
                    pending.delete(b);
                    if(token===version)retain(key,b);
                });
            }
            return bitmap;
        };
    }
    if(SceneManager._scene)install();
    else {
        const run=SceneManager.run;
        SceneManager.run=function(){
            const result=run.apply(this,arguments);
            install();
            return result;
        };
    }
})(window);
