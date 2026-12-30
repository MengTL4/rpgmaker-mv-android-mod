/* Android 5.2.5. Work shared by one synchronous read only.
 * No party or slot snapshots are retained after the original call returns. */
(function (w) {
    'use strict';
    if (w.PA525UI) return;
    const state=w.PA525UI={installed:[],skipped:[]};
    const has=(f,...parts)=>typeof f==='function' && parts.every(s=>String(f).includes(s));
    function install() {
        const actor=Game_Actor.prototype;
        const scope=(obj,key,enter,exit)=>{
            const original=obj[key];
            obj[key]=function () {
                const previous=enter(this);
                try { return original.apply(this,arguments); }
                finally { exit(previous); }
            };
        };
        function feature(name,ok,setup) {
            if (!ok) { state.skipped.push(name); return; }
            setup();
            state.installed.push(name);
        }

        // Star_SkilsShare inspects the same actor.skills()[i] inside a loop.
        // Any share/forget action may change other actors' passives too.
        const share=w.Star?.SkilsShare;
        feature('sharedSkills',share && has(SceneManager.goto,'Star.SkilsShare.Sgoto.call','GetShareEqSkills') &&
            (has(SceneManager.goto,'skills().length') || has(SceneManager.goto,'rows525.length','worn525.length')) &&
            has(actor.skills,'this.addedSkills()') &&
            ['learnSkill','forgetSkill'].every(k=>typeof actor[k]==='function'),()=>{
            let active=null;
            const skills=actor.skills;
            actor.skills=function () {
                if (!active) return skills.apply(this,arguments);
                if (!active.has(this)) active.set(this,skills.apply(this,arguments));
                return active.get(this);
            };
            for (const key of ['learnSkill','forgetSkill']) {
                const old=actor[key];
                actor[key]=function () {
                    if (!active) return old.apply(this,arguments);
                    const saved=active;
                    active=null;
                    try { return old.apply(this,arguments); }
                    finally { saved.clear(); active=saved; }
                };
            }
            // Stop before the engine constructs a scene or any later plugin runs.
            scope(share,'Sgoto',()=>{const v=active;active=null;return v},v=>active=v);
            scope(SceneManager,'goto',()=>{const v=active;active=new Map();return v},v=>active=v);
        });

        // The original sale repeatedly checks every database item against
        // every party member, including unowned equipment. Only accelerate
        // membership checks. Keep the full sale loop, counts, gold and hooks.
        const shop=Scene_Shop.prototype;
        feature('bulkSale',has(shop.OnekeyWPSell,'this.doSell(1)','hasWeapon','hasArmor') &&
            has(actor.hasBaseItem,'DataManager.isIndependent','equip.baseItemId === baseItem.id') &&
            ['Weapon','Armor'].every(type=>has(actor['has'+type],'this.hasBaseItem','Yanfly.Item.Game_Actor_has'+type)
            && has(Yanfly.Item['Game_Actor_has'+type],'().contains(')
            && has(actor[type.toLowerCase()+'s'],'this.equips().filter','DataManager.is'+type)),()=>{
            let members=null;
            scope(shop,'OnekeyWPSell',()=>{const v=members;members=new Map();return v},v=>members=v);
            scope(shop,'doSell',()=>{const v=members;members=null;return v},v=>{if(v)v.clear();members=v});
            for (const type of ['Weapon','Armor']) {
                const key='has'+type,old=actor[key];
                actor[key]=function (item) {
                    if (!members || !item || !DataManager['is'+type](item)) return old.apply(this,arguments);
                    let index=members.get(this);
                    if (!index) {
                        index={Weapon:new Set(),Armor:new Set(),items:new Set()};
                        for (const obj of this.equips()) {
                            if (!obj) continue;
                            index.items.add(obj);
                            if (obj.baseItemId && DataManager.isWeapon(obj)) index.Weapon.add(obj.baseItemId);
                            if (obj.baseItemId && DataManager.isArmor(obj)) index.Armor.add(obj.baseItemId);
                        }
                        members.set(this,index);
                    }
                    return index.items.has(item) || (DataManager.isIndependent(item) && index[type].has(item.id));
                };
            }
        });

        // Slot layout, weapon/armor permissions and seals are fixed during the
        // item list filter. The plugin still checks every item's switch, level,
        // actor and variable requirements via its original canEquip method.
        const equip=Window_EquipItem.prototype;
        feature('equipList',has(equip.includes,'Window_EquipItem_includes') &&
            has(Yanfly.Equip.Window_EquipItem_includes,'Yanfly.Item.Window_EquipItem_includes') &&
            has(Yanfly.Item.Window_EquipItem_includes,'this._actor.equipSlots()','this._actor.canEquip(item)') &&
            has(actor.equipSlots,'Star.Warehouse.Game_Actor_prototype_equipSlots') &&
            has(w.Star?.Warehouse?.Game_Actor_prototype_equipSlots,'equipSlots.slice','isDualWield()') &&
            has(actor.isEquipAtypeOk,'passiveEARM') && has(actor.isEquipWtypeOk,'passiveEWPN') &&
            has(actor.isEquipTypeSealed,'TRAIT_EQUIP_SEAL'),()=>{
            let filter=null;
            scope(equip,'makeItemList',win=>{
                const old=filter;
                filter={actor:win._actor,slots:null,cache:Object.create(null)};
                return old;
            },old=>filter=old);
            const slots=actor.equipSlots;
            actor.equipSlots=function () {
                if (!filter || filter.actor!==this) return slots.apply(this,arguments);
                if (!filter.slots) filter.slots=slots.apply(this,arguments);
                return filter.slots.slice();
            };
            for (const key of ['isEquipAtypeOk','isEquipWtypeOk','isEquipTypeSealed']) {
                const test=actor[key];
                actor[key]=function (id) {
                    if (!filter || filter.actor!==this) return test.apply(this,arguments);
                    const map=filter.cache[key] || (filter.cache[key]=new Map());
                    if (!map.has(id)) map.set(id,test.apply(this,arguments));
                    return map.get(id);
                };
            }
        });

        // hc.js asks if each matching independent item is worn by any actor.
        // Scan actors lazily, once in the same order, for this one count only.
        const party=Game_Party.prototype;
        feature('ownedCount',has(party.numIndependentItems,'this.checkItemIsEquipped(item)',
            'item.baseItemId !== baseItemId') &&
            has(party.checkItemIsEquipped,'$gameActors._data.length','actor.equips().contains(item)'),()=>{
            let scan=null;
            scope(party,'numIndependentItems',party=>{
                const prev=scan;
                scan={party,next:1,worn:new Set()};
                return prev;
            },prev=>scan=prev);
            const worn=party.checkItemIsEquipped;
            party.checkItemIsEquipped=function (item) {
                if (!scan || scan.party!==this || !item) return worn.apply(this,arguments);
                if (scan.worn.has(item)) return true;
                while (scan.next<$gameActors._data.length) {
                    const actor=$gameActors.actor(scan.next++);
                    if (!actor) continue;
                    for (const equip of actor.equips()) scan.worn.add(equip);
                    if (scan.worn.has(item)) return true;
                }
                return false;
            };
        });

        // The rarity/sockets plugin tests every armor against the entire weapon
        // database. Preserve DreamX's type overrides; index only MV's fallback.
        const types=w.DreamX?.RandomPrefixSuffix, sell=Window_ShopSell.prototype;
        feature('shopFilter',has(sell.makeItemList,'DataManager.isEquip(item)') &&
            has(types?.DataManager_isWeapon,'$dataWeapons.contains(item)'),()=>{
            let filter=null;
            scope(sell,'makeItemList',()=>{
                const prev=filter;
                filter={index:null};
                return prev;
            },prev=>filter=prev);
            const test=types.DataManager_isWeapon;
            types.DataManager_isWeapon=function (item) {
                if (!filter || !item || typeof item!=='object') return test.apply(this,arguments);
                if (!filter.index) filter.index=new Set($dataWeapons);
                return filter.index.has(item);
            };
        });

        // Each row in YEP's save menu otherwise re-opens the global index
        // and polls the Android file bridge for all slots.
        const list=Window_SavefileList.prototype;
        feature('saveList',has(list.drawAllItems,'this.drawItem(index)') &&
            has(DataManager.loadGlobalInfo,'StorageManager.load(0)','StorageManager.exists(i)'),()=>{
            let draw=null;
            scope(list,'drawAllItems',()=>{const prev=draw;draw=prev||{};return prev},prev=>draw=prev);
            // Stock YEP construction is synchronous and read-only. Preloading
            // faces, selecting a slot and drawing its info all need the same
            // index. Never retain it into the first input or a save action.
            const file=w.Scene_File?.prototype;
            const body='function(){Scene_MenuBase.prototype.create.call(this);'+
                'DataManager.loadAllSavefileImages();this.createHelpWindow();this.createListWindow();'+
                'this.createActionWindow();this.createInfoWindow();this.createConfirmWindow();}';
            if(file && String(file.create).replace(/\s+/g,'')===body){
                state.fileIndex=true;
                scope(file,'create',()=>{const prev=draw;draw={};return prev},prev=>draw=prev);
            }
            const load=DataManager.loadGlobalInfo;
            DataManager.loadGlobalInfo=function () {
                if (!draw || this!==DataManager || arguments.length) return load.apply(this,arguments);
                if (!draw.info) draw.info=load.apply(this,arguments);
                return draw.info;
            };
        });
        // The tooltip plugin measures each character in the height pass, the
        // wrapping pass, then again while drawing. Keep the same glyph positions.
        const help=w.Sprite_ItemHelp?.prototype, sw=w.RJO?.SW;
        feature('tooltip',has(help?.setItem,'this.getTextHeight()','this.drawContents()') &&
            has(sw?.textWidth,'this.contents.measureTextWidth') &&
            has(Bitmap.prototype.measureTextWidth,'context.measureText(text)'),()=>{
            let widths=null,owner=null,known=new Map(),entries=0;
            const fonts=w.document?.fonts;
            function clearWidths(){known.clear();entries=0}
            for(const event of ['loading','loadingdone','loadingerror'])
                fonts?.addEventListener(event,clearWidths);
            // Store advances only. No text, bitmap or item survives the paint.
            // Clear at scene and font boundaries, and bound rare glyphs.
            state.widthHits=0;
            function shared(b,font){
                const scene=SceneManager._scene;
                if(!fonts || fonts.status!=='loaded' || !scene)return;
                if(owner!==scene.constructor || entries>=4096 || known.size>=24){
                    clearWidths();owner=scene.constructor;
                }
                const c=b._context;
                if((c.letterSpacing && c.letterSpacing!=='0px') ||
                   (c.wordSpacing && c.wordSpacing!=='0px') ||
                   (c.fontKerning && c.fontKerning!=='auto') ||
                   (c.textRendering && c.textRendering!=='auto') || c.direction==='rtl')return;
                let table=known.get(font);
                if(!table)known.set(font,table=new Map());
                return table;
            }
            scope(help,'setItem',()=>{const prev=widths;widths=new Map();return prev},prev=>widths=prev);
            const measure=sw.textWidth;
            sw.textWidth=function (str) {
                if (!widths || typeof str!=='string' || str.length!==1) return measure.apply(this,arguments);
                const font=this.contents._makeFontNameText();
                let chars=widths.get(font);
                if (!chars) widths.set(font,chars=new Map());
                if (!chars.has(str)){
                    const table=shared(this.contents,font);
                    if(table?.has(str)){
                        chars.set(str,table.get(str));
                        state.widthHits++;
                    }else{
                        const width=measure.apply(this,arguments);
                        chars.set(str,width);
                        if(table && Number.isFinite(width)){table.set(str,width);entries++}
                    }
                }
                return chars.get(str);
            };
            // Same stroke/fill order and per-character advance as SpriteWindow.
            // Share Canvas state only up to a wrap, escape or page boundary.
            const base=sw.processNormalCharacter, bitmap=Bitmap.prototype;
            const draw=bitmap.drawText, outline=bitmap._drawTextOutline, body=bitmap._drawTextBody;
            const core=w.Yanfly?.Core?.Bitmap_drawText;
            feature('tooltipGlyphs',has(base,'textState.width - textState.x >= w','this.contents.drawText(c,') &&
                has(draw,'x = Math.floor(x)','mW = Math.floor(mW)','Yanfly.Core.Bitmap_drawText.call') &&
                has(core,'this.fontSize * 0.7','this._drawTextOutline','this._drawTextBody') &&
                has(outline,'context.strokeText','context.lineWidth = this.outlineWidth') &&
                has(body,'context.fillText','context.fillStyle = this.textColor'),()=>{
                sw.processNormalCharacter=function(t){
                    const b=this.contents;
                    if(!widths || !t.draw || this!==sw || b.drawText!==draw ||
                       b._drawTextOutline!==outline || b._drawTextBody!==body ||
                       Yanfly.Core.Bitmap_drawText!==core)return base.apply(this,arguments);
                    const c=b._context, start=t.index, height=Math.floor(t.height), alpha=c.globalAlpha;
                    const y=Math.floor(t.y)+height-(height-b.fontSize*.7)/2;
                    c.save();
                    try {
                        c.font=b._makeFontNameText();
                        c.textBaseline='alphabetic';
                        c.strokeStyle=b.outlineColor;
                        c.lineWidth=b.outlineWidth;
                        c.lineJoin='round';
                        c.fillStyle=b.textColor;
                        while(t.index<t.text.length){
                            const ch=t.text[t.index];
                            if(ch==='\n' || ch==='\f' || ch==='\x1b')break;
                            const width=this.textWidth(ch);
                            if(!(t.width-t.x>=width))break;
                            const x=Math.floor(t.x), maxWidth=Math.floor(width*2)||0xffffffff;
                            if(alpha!==1)c.globalAlpha=1;
                            c.strokeText(ch,x,y,maxWidth);
                            if(alpha!==1)c.globalAlpha=alpha;
                            c.fillText(ch,x,y,maxWidth);
                            t.index++;
                            t.x+=width;
                        }
                    } finally { c.restore(); }
                    if(start===t.index)return base.apply(this,arguments);
                    b._setDirty();
                };
            });
        });
    }
    if (SceneManager._scene) install();
    else {
        const run=SceneManager.run;
        // perf525.js installs the skill and inventory hooks inside run().
        SceneManager.run=function () {
            const result=run.apply(this,arguments);
            install();
            return result;
        };
    }
})(window);
