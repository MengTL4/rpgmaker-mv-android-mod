/* PlayAgain 5.2.5. Keep drop generation, inventory writes, animation timing
 * and sorting in the original plugins. The equipment scan spans one synchronous
 * reward call, never an asynchronous cutscene, turn or menu. */
(function(w) {
    'use strict';
    if (w.PA525Loot) return;
    const state=w.PA525Loot={batch:false, cells:false, savedCells:0, passes:0, skippedRows:0,
        copies:0, warmed:0, uses:0, mapRemoved:0, previews:0, previewFallback:0};
    const has=(fn,...keys)=>typeof fn==='function' && keys.every(k=>String(fn).includes(k));

    function rewards() {
        const popup=w.SpriteEnemyTrP?.prototype;
        if (!has(popup?.gainDropItems,'this._enemy._treasure.item','$gameParty.gainItem(item, 1)') ||
            !has(DataManager.processElementNotetags1,'known.get(item)','changed') ||
            !has(DataManager.processElementNotetags2,'known.get(item)','changed') ||
            !has(DataManager.processElementNotetagsSys,'system.elements','EleMultiRule') ||
            !has(ItemManager.onCreationEval,'onCreationEval') ||
            !has(w.Yanfly?.Item?.DataManager_addNewIndependentItem || w.DreamX?.RandomPrefixSuffix?.DataManager_addNewIndependentItem,
                'getDatabase(baseItem).push(newItem)')) return;
        let batch=null;
        const sys=DataManager.processElementNotetagsSys;
        DataManager.processElementNotetagsSys=function(system) {
            if (batch) {
                const signature=JSON.stringify([system.elements,Yanfly.Param.EleMultiRule]);
                if(batch.signature!==signature) {
                    batch.ends.clear();
                    batch.signature=signature;
                }
            }
            return sys.apply(this,arguments);
        };
        // The database is append-only inside normal 5.2.5 item registration.
        // Mini-groups passed by the affix plugin always go through unchanged.
        for(const n of [1,2]) {
            const key='processElementNotetags'+n, scan=DataManager[key];
            DataManager[key]=function(group) {
                if (!batch || !batch.groups.has(group)) return scan.apply(this,arguments);
                const last=batch.ends.get(group);
                const end=group.length;
                batch.ends.set(group,end);
                if(last===undefined || last>end) return scan.apply(this,arguments);
                state.skippedRows+=last-1;
                if(last===end)return;
                // New rows keep their real object identity. The parser skips index zero.
                const delta=[null];
                for(let j=last;j<end;j++)delta.push(group[j]);
                return scan.call(this,delta);
            };
        }
        // A custom creation script may modify arbitrary database rows. After
        // mutation resume normal R8 scanning, including the current item.
        function barrier(owner,key,custom) {
            const original=owner[key];
            if(typeof original!=='function')return;
            owner[key]=function () {
                if(batch && (!custom || arguments[1]?.onCreationEval)) batch=null;
                return original.apply(this,arguments);
            };
        }
        barrier(ItemManager,'onCreationEval',true);
        barrier(ItemManager,'processAugmentEffect');
        barrier(ItemManager,'processIUSEffect');
        barrier(DataManager,'removeIndependentItem');
        function wrap(owner,key,getItems) {
            const old=owner[key];
            owner[key]=function () {
                const list=getItems(this);
                if(!list || list.length<2 || batch) return old.apply(this,arguments);
                const groups=new Set([$dataSkills,$dataItems,$dataActors,$dataClasses,$dataEnemies,
                    $dataWeapons,$dataArmors,$dataStates]);
                batch={groups,ends:new Map()};
                state.passes++;
                try {return old.apply(this,arguments)}
                finally {batch=null}
            };
        }
        wrap(popup,'gainDropItems',p=>p._enemy._treasure.item);
        if(has(BattleManager.gainDropItems,'_trBatDropLock'))
            wrap(BattleManager,'gainDropItems',b=>$gameTemp._trBatDropLock?null:b._rewards?.items);
        const register=DataManager.registerNewItem, copy=JsonEx.makeDeepCopy;
        if(has(register,'JsonEx.makeDeepCopy(item)','this.addNewIndependentItem(item, newItem)') &&
           has(copy,'this.parse(this.stringify(object))')) {
            let expected=null;
            DataManager.registerNewItem=function(item) {
                const saved=expected;
                expected=batch && (item?.wtypeId || item?.atypeId) ? item : null;
                try {return register.apply(this,arguments)}
                finally {expected=saved}
            };
            JsonEx.makeDeepCopy=function(object) {
                if (expected && object===expected) {
                    expected=null;
                    const cloned=duplicate(object,false);
                    if (cloned) {
                        state.copies++;
                        return cloned;
                    }
                }
                return copy.apply(this,arguments);
            };
        }
        state.batch=true;
    }

    // Copy in one traversal. Keep JSON's conversion of holes, exceptional
    // numbers and undefined properties. Only the preview allows MV classes,
    // aliases and cycles. Never retain a copy between two selections.
    const unsupported={};
    function duplicate(root,preview){
        const seen=new Map();
        function visit(o,depth){
            const prior=seen.get(o);
            if(prior){
                if(preview)return prior;
                throw unsupported;
            }
            if(depth+3>=JsonEx.maxDepth || o.toJSON ||
               o.hasOwnProperty!==Object.prototype.hasOwnProperty)throw unsupported;
            const array=Array.isArray(o),ctor=o.constructor;
            if(!ctor || Object.getPrototypeOf(o)!==ctor.prototype)throw unsupported;
            if(ctor!==(array?Array:Object) && (!preview || array || !ctor.name ||
                w[ctor.name]!==ctor || Object.prototype.toString.call(o)!=='[object Object]'))throw unsupported;
            const out=array?new Array(o.length):{};
            seen.set(o,out);
            const keys=array?null:Object.keys(o),n=array?o.length:keys.length;
            if(array && (ctor!==Array || Object.keys(o).some(k=>String(k>>>0)!==k)))throw unsupported;
            for(let i=0;i<n;i++){
                const key=array?i:keys[i];
                if(!array && (key[0]==='@' || key==='__proto__'))throw unsupported;
                const v=o[key];
                switch(typeof v){
                    case 'object': out[key]=v===null?null:visit(v,depth+2);break;
                    case 'number': out[key]=Number.isFinite(v)?v+0:null;break;
                    case 'boolean': case 'string': out[key]=v;break;
                    case 'undefined': case 'function': case 'symbol':
                        if(array)out[key]=null;
                        break;
                    default: throw unsupported;
                }
            }
            if(!array && ctor!==Object)Object.setPrototypeOf(out,ctor.prototype);
            return out;
        }
        try{
            const copy=visit(root,0);
            JsonEx._id=seen.size+1;
            return copy;
        }catch(error){
            if(error!==unsupported)throw error;
            return null;
        }
    }
    function previews(){
        const equip=w.Yanfly?.Equip,help=equip?.Window_ItemList_updateHelp;
        if(!has(help,'Window_ItemList.prototype.updateHelp.call(this)','JsonEx.makeDeepCopy(this._actor)',
                'actor.forceChangeEquip(this._slotId, this.item())','this._statusWindow.setTempActor(actor)') ||
           !has(w.Window_EquipItem?.prototype.updateHelp,'Yanfly.Equip.Window_ItemList_updateHelp.call(this)'))return;
        const deep=JsonEx.makeDeepCopy;
        function copyActor(actor){
            if(deep===JsonEx.makeDeepCopy && actor instanceof Game_Actor){
                const copy=duplicate(actor,true);
                if(copy){state.previews++;return copy}
            }
            state.previewFallback++;
            return JsonEx.makeDeepCopy(actor);
        }
        state.copyActor=copyActor;
        equip.Window_ItemList_updateHelp=function(){
            Window_ItemList.prototype.updateHelp.call(this);
            if(this._actor && this._statusWindow){
                const actor=copyActor(this._actor);
                actor.forceChangeEquip(this._slotId,this.item());
                this._statusWindow.setTempActor(actor);
            }
        };
        firstSelection(equip);
    }

    // MV's activate() reselects -1 before the scene selects index zero.
    // Preserve the help sprite and info window. Drop only the temporary
    // actor comparison which would be replaced within this same call.
    function firstSelection(equip){
        const scene=w.Scene_Equip?.prototype,show=equip.Window_ItemList_updateHelp;
        if(!has(show,'copyActor(this._actor)','Window_ItemList.prototype.updateHelp.call(this)') ||
           !has(w.Window_Selectable?.prototype.activate,'this.reselect()') ||
           !has(w.Window_StatCompare?.prototype.setTempActor,'this._tempActor = tempActor','this.refresh()'))return;
        let switching=null;
        state.transient=0;
        for(const [owner,name,key] of [[scene,'commandEquip','_slotWindow'],
            [equip,'Scene_Equip_onSlotOk','_itemWindow']]){
            const fn=owner?.[name];
            if(!has(fn,'this.'+key+'.activate();','this.'+key+'.select(0);'))continue;
            owner[name]=function(){
                const prev=switching,win=this[key];
                switching=this.constructor===w.Scene_Equip && win?.index()===-1 &&
                    win._statusWindow===this._compareWindow && win._actor &&
                    !win._actor.equips().some(item=>item?.parameterEval)?win:null;
                try{return fn.apply(this,arguments)}
                finally{switching=prev}
            };
        }
        equip.Window_ItemList_updateHelp=function(){
            if(this!==switching || this.index()!==-1)return show.apply(this,arguments);
            switching=null;
            state.transient++;
            Window_ItemList.prototype.updateHelp.call(this);
        };
    }

    function visuals() {
        const p=Sprite_Animation.prototype, original=p.createCellSprites;
        if(!w.SpriteEnemyTrP || !has(original,'i < 16','new Sprite()','sprite.anchor.x = 0.5') ||
            !has(p.updateAllCellSprites,'this._cellSprites.length') ||
            !has(p.createScreenFlashSprite,'new ScreenSprite()'))return;
        const specs=new WeakMap();
        function layout(a) {
            if(!a?.frames || !a.timings)return null;
            if(specs.has(a))return specs.get(a);
            let count=0;
            for (const f of a.frames) {
                for(let i=Math.min(16,f.length)-1;i>=count;i--) {
                    if(f[i] && f[i][0]>=0){count=i+1;break}
                }
            }
            const spec={count,screen:a.timings.some(t=>t.flashScope===2)};
            specs.set(a,spec);
            return spec;
        }
        p.createCellSprites=function() {
            if(!(this._target?.parent instanceof SpriteEnemyTrP))return original.apply(this,arguments);
            const spec=layout(this._animation);
            if(!spec || !spec.count || spec.count>=16)return original.apply(this,arguments);
            this._cellSprites=[];
            for(let i=0;i<spec.count;i++){
                const sprite=new Sprite();
                sprite.anchor.x=sprite.anchor.y=0.5;
                this._cellSprites.push(sprite);
                this.addChild(sprite);
            }
            state.savedCells+=16-spec.count;
        };
        const screen=p.createScreenFlashSprite;
        p.createScreenFlashSprite=function() {
            if(this._target?.parent instanceof SpriteEnemyTrP && layout(this._animation)?.screen===false)return;
            return screen.apply(this,arguments);
        };
        const update=Sprite_Base.prototype.updateAnimationSprites;
        if(has(update,'this._animationSprites.clone()','sprite.isPlaying()')){
            Sprite_Base.prototype.updateAnimationSprites=function() {
                if(this._animationSprites.length===1 && this.parent instanceof SpriteEnemyTrP &&
                    this._animationSprites[0].isPlaying())return;
                return update.apply(this,arguments);
            };
        }
        state.cells=true;
    }

    // Only the two known loot hues. Publish a bitmap after all rows have
    // finished, so an early request always gets the normal engine image.
    function warmLights() {
        const load=ImageManager.loadAnimation, clear=ImageManager.clear;
        if(!w.requestIdleCallback || !has(load,'img/animations/') ||
            !has(Bitmap.prototype.rotateHue,'palette','putImageData'))return;
        const ready=new Map();
        let pending=false, version=0;
        ImageManager.loadAnimation=function(name,hue) {
            if(name==='Light4' && ready.has(hue)){state.uses++;return ready.get(hue)}
            return load.apply(this,arguments);
        };
        ImageManager.clear=function() {
            ready.clear();version++;pending=false;
            return clear.apply(this,arguments);
        };
        function start() {
            const hues=[216,267], token=version;
            if(pending || ready.size===2 || !hues.every((h,i)=>{
                const a=w.$dataAnimations?.[179+i*2];
                return a?.animation1Name==='Light4' && a.animation1Hue===h;
            }))return;
            pending=true;
            const idle=fn=>w.requestIdleCallback(()=>{
                if(token!==version)return;
                try {fn()} catch (_) {pending=false}
            },{timeout:180});
            idle(()=>load.call(ImageManager,'Light4',0).addLoadListener(source=>{
                const width=source.width,height=source.height;
                if(token!==version || width!==960 || height!==1152)return;
                let bitmap,image,y=0;
                function next(){
                    if(!y) {
                        bitmap=new Bitmap(width,height);
                        bitmap.smooth=true;
                        bitmap._context.drawImage(source._image||source._canvas,0,0);
                        image=bitmap._context.getImageData(0,0,width,height);
                    }
                    const ctx=bitmap._context, rows=Math.min(height-y,96);
                    Bitmap.prototype.rotateHue.call({width,height:rows,_context:{
                        getImageData:()=>({data:image.data.subarray(y*width*4,(y+rows)*width*4)}),
                        putImageData(){}
                    },_setDirty(){}},hues[0]);
                    y+=rows;
                    if(y===height){
                        ctx.putImageData(image,0,0);
                        image=null;
                        bitmap._setDirty();
                        ready.set(hues.shift(),bitmap);
                        state.warmed++;
                        y=0;
                    }
                    if(hues.length)idle(next);
                    else pending=false;
                }
                idle(next);
            }));
        }
        const title=Scene_Title.prototype.start;
        Scene_Title.prototype.start=function(){
            const result=title.apply(this,arguments);
            start();
            return result;
        };
        if(SceneManager._scene instanceof Scene_Title)start();
    }
    function mapIcons() {
        const p=Spriteset_Map.prototype;
        if(!has(p.updateTreasureIcons,'this._treasureField.removeChild(this._treasureField[i])',
            'this._treasureIcons.splice(i, 1)','this._treasureIcons[i]._wait[1] <= 0'))return;
        // The field is a display container, not the icon array. Detach the
        // actual child when it finishes fading, without destroying shared art.
        p.updateTreasureIcons=function(){
            if(this.needRefreshTreasureIcons())this.refreshTreasureIcons();
            const icons=this._treasureIcons, field=this._treasureField;
            let next=0;
            for(let j=0;j<icons.length;j++){
                const icon=icons[j];
                if(icon.opacity===0 && icon._wait[1]<=0){
                    if(icon.parent===field){field.removeChild(icon);state.mapRemoved++}
                }else icons[next++]=icon;
            }
            if(next!==icons.length)icons.length=next;
        };
    }
    function install(){rewards();visuals();warmLights();mapIcons();previews()}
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
