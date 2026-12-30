// CDP test harness. This file is never packaged in the APK.
async function suite525(options) {
    'use strict';
    const sm = SceneManager, bag = $gameParty, now=()=>performance.now();
    if (!window.__suiteGuard525 || !(sm._scene instanceof Scene_Map)) throw Error('test save only');
    const result = window.__suite525 = {rows:[], visits:[], checks:{}, inventory:bag.allItems().length};
    const raf=()=>new Promise(resolve=>requestAnimationFrame(()=>resolve(now())));
    const check=(cond,msg)=>{if(!cond) throw Error(msg)};
    const scene=()=>sm._scene;
    const old=sm.catchException;
    sm.catchException=function(e) {
        result.fatal=String(e.stack||e).slice(0,700);
        return old.apply(this,arguments);
    };
    async function run(label,fn,frames=3,until=null,timeout=12000) {
        await raf();
        const row={label,start:now(),gaps:[]};
        result.rows.push(row);
        let last=row.start;
        try {
            if(fn) fn(scene());
            row.sync=now()-last;
            do {
                const t=await raf();
                row.gaps.push(+(t-last).toFixed(2));
                last=t;
                check(!sm._stopped && !result.fatal, result.fatal || 'stopped');
                check(t-row.start<timeout,'scene timeout');
            } while(row.gaps.length<frames || (until && !until(scene())));
            row.scene=scene()?.constructor?.name;
            if (!result.visits.includes(row.scene)) result.visits.push(row.scene);
        } catch(e) { row.error=String(e.stack||e).slice(0,580);throw e; }
        finally { row.end=now(); }
    }
    const ready=k=>s=>s?.constructor?.name===k && sm._sceneStarted && s.isActive() && !sm.isSceneChanging();
    async function go(k,prepare,open) {
        await run(k+'.open',s=>{
            if(open) open(s);
            else sm.goto(window[k]);
            if(prepare)prepare(sm._nextScene);
        },4,ready(k));
    }
    const choose=(w,index)=>{check(w&&index>=0 && index<w.maxItems(),'invalid selection '+index);w.select(index)};
    const symbol=(w,key)=>{choose(w,w.findSymbol(key));check(w.currentSymbol()===key,key)};
    const key=()=>scene().constructor.name;
    async function browse(k) {
        const s=scene();
        const wins=Object.entries(s).filter(([n,w])=>w instanceof Window_Selectable && w.visible &&
            w.isOpen() && w.maxItems()>0 && typeof w.select==='function');
        result.checks[k+'.windows']=wins.map(([n,w])=>[n,w.maxItems(),!!w.active]);
        const pair=wins.find(([n,w])=>w.active) || wins.find(([n,w])=>/index|range|list|item|command/i.test(n));
        if(!pair)return;
        const [name,w]=pair,count=w.maxItems();
        if(count>1) await run(k+'.browse',()=>choose(w,Math.min(count-1,Math.max(1,w.maxPageItems()))),4);
        if(count>1) await run(k+'.back',()=>choose(w,0),2);
    }
    async function map() {
        await run('Map.idle',null,36);
        await run('Map.walk',()=>{ $gamePlayer.moveStraight([2,4,6,8].find(d=>$gamePlayer.canPass($gamePlayer.x,$gamePlayer.y,d))||2);},18,()=>!$gamePlayer.isMoving());
        let picked=-1;
        await run('Message.show',()=>{
            $gameMessage.setBackground(0);$gameMessage.setPositionType(2);
            $gameMessage.add('\\C[3]测试对话\\C[0] 角色 \\N[1] \\I[64] 物品与金币 \\G');
            $gameMessage.add('\\>这是第二行，检查换行和窗口绘制。');
            $gameMessage.setChoices(['查看商店','返回地图'],0,1);
            $gameMessage.setChoiceCallback(x=>picked=x);
        },8,s=>s._messageWindow._choiceWindow.active);
        await run('Message.choose',s=>{const w=s._messageWindow._choiceWindow;choose(w,1);w.processOk()},6,() => !$gameMessage.isBusy());
        check(picked===1,'choice callback');result.checks.choice=picked;
        await run('Map.snapshot',()=>sm.snapForBackground());
    }
    async function item() {
        const s=scene(),cat=s._categoryWindow, w=s._itemWindow;
        result.checks.itemCategories=cat._list.map(c=>[c.name,c.symbol]);
        for (let i=0;i<cat.maxItems();i++) {
            let name='Item.'+cat._list[i].symbol+'.'+i;
            await run(name,()=>choose(cat,i));
            const count=w.maxItems();result.checks[name]=count;
            if(count>0){
                await run(name+'.page',()=>{s.onCategoryOk();choose(w,Math.min(count-1,w.maxPageItems()))});
                if (w.item() && !result.checks.itemAction) {
                    await run('Item.action',()=>s.onItemOk());
                    result.checks.itemAction=!!s._itemActionWindow;
                    await run('Item.cancel',()=>s.onActionCancel());
                }
                await run(name+'.cancel',()=>s.onItemCancel(),2);
            }
        }
        const i=cat._list.findIndex(o=>/armor/i.test(o.symbol));
        if(i>=0){
            await run('Item.toArmor',()=>choose(cat,i));
            const orig=bag.ItemArrangementId;
            for(const mode of [0,1,2,3,4]) await run('Item.sort'+mode,()=>{
                bag.ItemArrangementId=mode;w.refresh()
            });
            bag.ItemArrangementId=orig;
        }
    }
    async function shop() {
        const goods=$dataItems.filter(x=>x&&x.price>0&&x.itypeId===1&&!DataManager.isIndependent(x)).slice(0,60).map(o=>[0,o.id,0,0]);
        await go('Scene_Shop',s=>s.prepare(goods,false));
        const s=scene(), cmd=s._commandWindow,buy=s._buyWindow,sell=s._sellWindow,cat=s._categoryWindow;
        const potion=$dataItems[1], n=bag.numItems(potion),gold=bag.gold();
        result.checks.sellCategories=cat._list.map(c=>[c.name,c.symbol]);
        await run('Shop.buyList',()=>{symbol(cmd,'buy');s.commandBuy();choose(buy,buy._data.indexOf(potion))});
        await run('Shop.buyNumber',()=>s.onBuyOk());
        await run('Shop.buy',()=>{s._numberWindow.changeNumber(1);s.onNumberOk()});
        result.checks.buy=[bag.numItems(potion)-n,bag.gold()-gold];
        check(bag.numItems(potion)===n+2 && bag.gold()===gold-potion.price*2,'purchase');
        await run('Shop.sellList',()=>{s.onBuyCancel();symbol(cmd,'sell');s.commandSell()});
        const idx=cat._list.findIndex(x=>/^(item|regularitems|allitems)$/i.test(x.symbol));
        await run('Shop.sellItem',()=>choose(cat,Math.max(idx,0)));
        await run('Shop.sellNumber',()=>{s.onCategoryOk();choose(sell,sell._data.indexOf(potion));s.onSellOk()});
        const price=s.sellingPrice();
        await run('Shop.sell',()=>s.onNumberOk());
        result.checks.sell=[bag.numItems(potion)-n,bag.gold()-gold];
        check(bag.numItems(potion)===n+1 && bag.gold()===gold-potion.price*2+price,'sale');
        await run('Shop.reset',()=>s.onSellCancel());
        for(let i=0;i<cat.maxItems();i++) {
            const name='Shop.'+cat._list[i].symbol+'.'+i;
            await run(name,()=>choose(cat,i));result.checks[name]=sell.maxItems();
            if (sell.maxItems()>1) await run(name+'.page',()=>{s.onCategoryOk();choose(sell,Math.min(sell.maxItems()-1,sell.maxPageItems()));s.onSellCancel()});
        }
        await run('Shop.sellMenu',()=>{s.onCategoryCancel();s.commandOnekeySell()});
        const before=bag.gold(), count=bag.allItems().length;
        await run('Shop.bulk',()=>s.OnekeyWPSell(4),5);
        result.checks.bulk=[count-bag.allItems().length,bag.gold()-before];
        check(result.checks.bulk[0]>0&&result.checks.bulk[1]>0,'bulk sale');
    }
    async function extra(k) {
        const s=scene();
        if(k==='Scene_Equip') {
            await run('Equip.slot',()=>s.commandEquip());
            await run('Equip.compare',()=>{choose(s._slotWindow,0);s.onSlotOk()});
            await run('Equip.page',()=>{const w=s._itemWindow; if(w.maxItems()>1)choose(w,1)});
            await run('Equip.cancel',()=>{s.onItemCancel();s.onSlotCancel()});
        } else if(k==='Scene_Skill'){
            await run('Skill.list',()=>s.commandSkill());
            await run('Skill.page',()=>{const w=s._itemWindow;if(w.maxItems())choose(w,Math.min(w.maxItems()-1,w.maxPageItems()))});
            await run('Skill.cancel',()=>s.onItemCancel());
        } else if(k==='Scene_Party'){
            await run('Party.list',()=>s.commandAdjust());
            await run('Party.browse',()=>{if(s._partyWindow.maxItems()>1)choose(s._partyWindow,1)});
        } else if(k==='Scene_Menu'){
            result.checks.menu=s._commandWindow._list.map(x=>x.name);
            await run('Menu.formation',()=>{s.commandFormation();choose(s._statusWindow,1)});
            if(scene()===s)await run('Menu.cancel',()=>s.onFormationCancel());
        } else if(k==='Scene_StarSaveWarehouse'||k==='Scene_StarWarehouse'){
            const c=s._categoryWindow;
            if(c&&c.maxItems()) for(let i=0;i<c.maxItems();i++) await run(k+'.category'+i,()=>choose(c,i));
        }
        if(['Scene_Skill','Scene_Equip','Scene_Status'].includes(k)){
            await run(k+'.nextActor',()=>s.nextActor(),4);
            await run(k+'.prevActor',()=>s.previousActor(),4);
        }
    }
    // Extra checks use temporary inventory and the actual handlers. They are
    // independent of the comparable 175-step UI profile.
    async function more(k) {
        if(k==='mod') {
            await run('MOD.open',()=>__RMMOD_CORE.run('menushow'),18,()=>!!document.querySelector('.rm-panel'));
            result.checks.mod=!!document.querySelector('.rm-panel')?.innerText;
            await run('MOD.close',()=>__RMMOD_CORE.run('menuhide'),8);
            check(result.checks.mod,'MOD did not open');
        } else if(k==='battle') {
            if(key()!=='Scene_Map')await go('Scene_Map');
            const speed=__RMMOD_CORE.reactiveState(v=>v),oldSpeed=speed.gamespeed;
            try {
                await run('Battle.enter',()=>{
                    speed.gamespeed=4;
                    Object.assign(bag._hangUpData,{CommonEscape:false,RareEscape:false,UnprecedentedEscape:false,autoSave:false});
                    bag.setHangUpSwitch(true);
                    bag.startHangUp();
                    BattleManager.setup(394,true,true);
                    sm.push(Scene_Battle);
                },5,ready('Scene_Battle'));
                await run('Battle.fight',null,4,ready('Scene_Map'),60000);
                await run('Battle.return',null,6,ready('Scene_Map'));
                result.checks.battle=true;
            } finally {speed.gamespeed=oldSpeed;bag.stopHangUp()}
        } else if(k==='trade') {
            const choice=$dataWeapons.find(x=>x&&x.name&&x.price>0&&!x.baseItemId&&!x.cannotSell &&
                DataManager.isIndependent(x) && x.price<bag.gold()&&!x.name.includes('[锁定]'));
            check(choice,'no tradable base weapon');
            const initial=new Set(bag.weapons());
            await go('Scene_Shop',s=>s.prepare([[1,choice.id,0,0]],false));
            const s=scene();
            await run('Trade.selectWeapon',()=>{
                symbol(s._commandWindow,'buy');s.commandBuy();choose(s._buyWindow,0);s.onBuyOk();
            });
            const balance=bag.gold(),cost=s.buyingPrice();
            await run('Trade.buyWeapon',()=>s.onNumberOk());
            const item=bag.weapons().find(x=>!initial.has(x)&&x.baseItemId===choice.id);
            check(item&&bag.gold()===balance-cost,'weapon purchase');
            await run('Trade.sellTab',()=>{
                s.onBuyCancel();symbol(s._commandWindow,'sell');s.commandSell();symbol(s._categoryWindow,'weapon');
            });
            await run('Trade.selectSold',()=>{
                s.onCategoryOk();choose(s._sellWindow,s._sellWindow._data.indexOf(item));s.onSellOk();
            });
            const refund=s.sellingPrice();
            await run('Trade.sellWeapon',()=>s.onNumberOk());
            check(!bag.weapons().includes(item)&&bag.gold()===balance-cost+refund,'weapon sale');
            result.checks.trade=[cost,refund];
            await run('Trade.exit',()=>{sm._stack.push(Scene_Menu);s.popScene()},4,ready('Scene_Menu'));
        } else if(k==='warehouse') {
            // Never use a persistent warehouse entry. This copy lives until reload.
            ConfigManager.GetEq=[];
            await go('Scene_StarSaveWarehouse');
            await run('Warehouse.equip',s=>symbol(s._categoryWindow,'equip'));
            const w=scene()._itemWindow;
            const idx=w._data.findIndex(e=>e?.baseItemId && !e.meta.PushDct && bag.numItems(e)===1);
            check(idx>=0,'no depositable item');
            const obj=w._data[idx];
            await run('Warehouse.put',s=>{s.onCategoryOk();choose(w,idx);s.onItemOk()});
            check(ConfigManager.GetEq[0]===obj && bag.numItems(obj)===0,'deposit');
            await go('Scene_StarWarehouse');
            await run('Warehouse.take',s=>{
                s.onCategoryOk();choose(s._itemWindow,0);
                check(s.item()===obj,'wrong item');s.onItemOk();
            });
            check(!ConfigManager.GetEq.includes(obj) && bag.numItems(obj)===1,'withdraw');
            result.checks.warehouse=true;
        } else if(k==='craft') {
            await go('Scene_CraftingSpecific',null,()=>new Game_Interpreter().pluginCommand('crafting',['call','炼金术']));
            const s=scene(),list=s._listWindow;
            const idx=list._data.findIndex(r=>r&&r.hasGold()&&r.hasLevel()&&r._materials.length &&
                r._materials.every(m=>!DataManager.isIndependent(m._item))&&r._materials.some(m=>m._consumed));
            check(idx>=0,'no suitable recipe');
            const recipe=list._data[idx];
            await run('Craft.prepare',()=>{
                for(const m of recipe._materials)if(bag.numItems(m._item)<m._amount)
                    bag.gainItem(m._item,m._amount-bag.numItems(m._item));
                choose(list,idx);
            });
            check(recipe.craftable(),'recipe blocked');
            const m=recipe._materials.find(x=>x._consumed),before=bag.numItems(m._item);
            await run('Craft.select',()=>s.listSuccess());
            await run('Craft.make',()=>s.onButtonOk(),8);
            check(bag.numItems(m._item)<before && s._popupWindow.active,'craft cost or popup');
            result.checks.craft=true;
        } else if(k==='useItem') {
            const potion=$dataItems[1], member=bag.leader();
            member.setHp(Math.max(1,Math.floor(member.mhp/2)));
            if(!bag.numItems(potion))bag.gainItem(potion,1);
            const before=bag.numItems(potion), hp=member.hp;
            await go('Scene_Item');
            await run('Use.tab',s=>symbol(s._categoryWindow,'item'));
            await run('Use.choose',s=>{
                s.onCategoryOk();choose(s._itemWindow,s._itemWindow._data.indexOf(potion));
                s.onItemOk();s.onActionUse();
            });
            await run('Use.potion',s=>{choose(s._actorWindow,0);s.onActorOk()});
            check(member.hp>hp && bag.numItems(potion)===before-1,'potion did not heal or incorrect count');
            result.checks.potion=true;
        } else if(k==='upgrade') {
            const item=bag.armors().find(o=>o?.baseItemId && o.upgradeSlots>0);
            check(item,'no open slots');
            const target=JsonEx.makeDeepCopy(item);
            const list=Object.create(Window_UpgradeItemList.prototype);
            list._item=target;
            const gem=$dataItems.find(x=>x && x.upgradeSlotCost===1 && x.upgradeArmorEffect?.length &&
                list.includes(x) && list.isEnabled(x));
            check(gem,'no compatible gem');
            if(!bag.numItems(gem))bag.gainItem(gem,1);
            const count=bag.numItems(gem), slots=item.upgradeSlots;
            await run('Upgrade.socket',()=>ItemManager.applyIUSEffects(target,gem));
            check(target.slotsAppliedId?.includes(gem.id) && item.upgradeSlots===slots &&
                bag.numItems(gem)===count-1,'socket or material mismatch');
            result.checks.upgrade=true;
        } else if(k==='broadcast') {
            // Test offline scheduling only. Do not launch the scheduled event.
            await run('Broadcast.schedule',()=>{
                const previous=$gameTemp._commonEventId;
                try {
                    Star.Broadcast.isrefreshGTEveWar();
                    result.checks.broadcast=$gameTemp._commonEventId;
                } finally { $gameTemp._commonEventId=previous; }
            });
        } else if(k==='verify') {
            // The direct parent method is the exact pre-optimization filter.
            // Compare object identities, null unequip entries and ordering.
            await go('Scene_Equip');
            const base=Window_ItemList.prototype.makeItemList;
            check(Window_EquipItem.prototype.makeItemList!==base,'equipment optimization not installed');
            let slots=0,rows=0;
            for (const actor of bag.battleMembers()) {
                for(let i=0;i<actor.equipSlots().length;i++) {
                    const build=fn=>{
                        const w=Object.create(scene()._itemWindow);
                        w._slotId=i;
                        w._actor=actor;
                        w._data=[];
                        fn.call(w);
                        return w._data;
                    };
                    const before=build(base),after=build(Window_EquipItem.prototype.makeItemList);
                    check(before.length===after.length && before.every((e,j)=>e===after[j]),
                        'different equipment '+actor.actorId()+' slot '+i);
                    slots++;
                    rows+=before.length;
                }
                await raf();
            }
            result.checks.equipLists={slots,rows};
        } else if(k==='equipChange') {
            await go('Scene_Equip');
            const s=scene(),a=s.actor(),slots=a.equipSlots(),prev=a.equips();
            const i=prev.findIndex((e,j)=>e&&a.isEquipChangeOk(j)&&!Yanfly.Param.EquipNonRemove.includes(slots[j]));
            check(i>=0,'no removable slot');
            await run('Equip.choose',()=>{s.commandEquip();choose(s._slotWindow,i);s.onSlotOk()});
            const w=s._itemWindow;
            await run('Equip.unequip',()=>{choose(w,w._data.indexOf(null));s.onItemOk()});
            check(!a.equips()[i],'unequip');
            await run('Equip.reselect',()=>{choose(s._slotWindow,i);s.onSlotOk()});
            await run('Equip.replace',()=>{choose(w,w._data.indexOf(prev[i]));s.onItemOk()});
            check(a.equips()[i]===prev[i],'re-equip');
            result.checks.equipChange=true;
        }
    }
    result.completed=[];
    const endTrace=options.trace ? window.__pipeline525(result) : null;
    for(const k of options.tasks) {
        result.active=k;
        try {
            if(k==='map')await map();
            else if(k==='skillCheck')await window.skillCheck525({run,check,scene,ready,result});
            else if(k==='entryCheck')await window.entryCheck525({run,check,scene,ready,result});
            else if(k==='lootMap'){
                const field=scene()._spriteset, layer=field._treasureField;
                const stats=result.checks.lootMap={enabled:$gameSystem._trspupVisible,children:[],spawned:[]};
                const base=layer.children.length;
                check(field._treasureIcons.length===0 && !$gameSystem._trspupData.length,'map popup queue busy');
                for(let burst=0;burst<3;burst++){
                    await run('MapLoot.'+burst,()=>{
                        for(let i=0;i<8;i++)$gameSystem._trspupData.push([$dataWeapons[120],1,410,460]);
                        field.updateTreasureIcons();
                        stats.spawned.push(field._treasureIcons.length);
                    },4,()=>!field._treasureIcons.length);
                    stats.children.push(layer.children.length-base);
                }
                check(stats.spawned.every(n=>n===8),'map popup not created');
                check(stats.children.every(n=>!n),'expired icons still update '+stats.children);
            }
            else if(['loot','lootBattle','lootCheck'].includes(k))await window.loot525({run,go,check,scene,result,ready},k==='lootBattle',k==='lootCheck');
            else if(k==='shop')await shop();
            else if(['mod','trade','warehouse','craft','equipChange','battle','useItem','upgrade','broadcast','verify'].includes(k))await more(k);
            else if(k==='tooltipCheck') {
                check(window.PA525UI?.installed.includes('tooltipGlyphs'),'tooltip hook missing');
                await go('Scene_Equip');
                const sw=RJO.SW, proto=Bitmap.prototype, original=proto.drawText;
                const list=bag.battleMembers().flatMap(a=>a.equips()).filter(x=>x?.descParams?.length);
                check(list.length>0,'no equipped items with tooltips');
                const count=list.length;
                for(const text of ['战利品 10/10 ABC !? 0.01%', '超长的说明'.repeat(19),
                    '字色\\C[3]绿色\\C[0]默认色','前后\\I[64]图标','换行\n文字','数学ïé 😃 · width /字',
                    '字型\\{大\\}小','折行A'.repeat(15)]){
                    list.push({...list[0],descParams:[[text,18,'rgba(133,255,148,1)',true,0],
                        ['末行',16,'white',true,0]]});
                }
                // A different drawText identity sends the hook through its
                // original SpriteWindow fallback. Forward all arguments as-is.
                function forward(){return original.apply(this,arguments)}
                function paint(item,baseline){
                    const panel=new Sprite_ItemHelp(360);
                    proto.drawText=baseline?forward:original;
                    try {panel.setItem(item)}
                    finally {proto.drawText=original}
                    const b=panel.bitmap;
                    check(panel.visible && b.height>1,'empty tooltip');
                    return b._context.getImageData(0,0,b.width,b.height);
                }
                const rows=result.checks.tooltipPixels=[];
                for(let i=0;i<list.length;i++){
                    const saved={...sw};
                    try{
                        const ref=paint(list[i],true),test=paint(list[i],false);
                        check(ref.width===test.width && ref.height===test.height &&
                            ref.data.every((v,j)=>v===test.data[j]),'tooltip pixels differ '+i);
                        rows.push([i<count?list[i].id:null,test.width,test.height]);
                    }finally {Object.assign(sw,saved)}
                    await raf();
                }
            }
            else if(k==='compareCheck') {
                // Readback is deliberately excluded from normal timing runs.
                await go('Scene_Equip');
                const panel=scene()._compareWindow, rows=result.checks.panels=[];
                const params=a=>Array.from({length:8},(_,i)=>a.param(i));
                function capture(actor,temp,slot){
                    panel.setTempActor(temp);
                    const b=panel.contents;
                    const data=b._context.getImageData(0,0,b.width,b.height).data;
                    let hash=2166136261;
                    for(const x of data)hash=Math.imul(hash^x,16777619);
                    rows.push([actor.actorId(),slot,params(actor),temp&&params(temp),hash>>>0]);
                }
                for(const a of bag.battleMembers()){
                    panel.setTempActor(null);
                    panel.setActor(a);
                    const before=a.equips();
                    capture(a,null,-1);
                    for(let j=0;j<before.length;j++)if(before[j]){
                        const temp=window.PA525Loot?.copyActor?PA525Loot.copyActor(a):JsonEx.makeDeepCopy(a);
                        if(window.PA525Loot?.copyActor){
                            const reference=JsonEx.makeDeepCopy(a);
                            check(temp instanceof Game_Actor && temp!==a && temp._equips!==a._equips &&
                                temp._skills!==a._skills && temp._equips[j]!==a._equips[j] &&
                                JsonEx.stringify(temp)===JsonEx.stringify(reference),'preview clone mismatch');
                        }
                        temp.forceChangeEquip(j,null);
                        capture(a,temp,j);
                        await raf();
                    }
                    check(a.equips().every((e,i)=>e===before[i]),'comparison changed original equipment');
                }
                result.compareHits=window.PA525Reads?.compareHits;
                check(rows.length>bag.battleMembers().length,'missing equipment previews');
            }
            else if(k==='probe'){
                check(typeof window.__pa525Probe==='function','missing local probe script');
                await window.__pa525Probe({run,go,check,scene,result,ready,raf});
            }
            else if(k==='saveCheck') {
                const raw=DataManager.makeSaveContents(),report=result.checks.saveCheck={};
                let reference, fresh;
                // Same graph, same frame counter, no storage operations.
                await run('Save.compare',()=>{
                    fresh=JsonEx.stringify(raw);
                    const pairs=[];
                    JsonEx._id=1;
                    reference=JSON.stringify(JsonEx._encode(raw,pairs,0));
                    JsonEx._cleanMetadata(raw);
                    JsonEx._restoreCircularReference(pairs);
                    check(reference===fresh,'serialized bytes differ');
                    report.length=fresh.length;
                    reference=null;
                });
                await run('Save.read',()=>{
                    const copy=JsonEx.parse(fresh);
                    check(copy.party instanceof Game_Party && copy.actors instanceof Game_Actors &&
                        copy.map instanceof Game_Map && copy.player instanceof Game_Player,'prototypes');
                    const pairs=[];
                    JsonEx._id=1;
                    const back=JSON.stringify(JsonEx._encode(copy,pairs,0));
                    // JSON itself drops undefined fields and normalizes sparse
                    // arrays. Compare with what MV reads from those exact bytes.
                    const links=[],registry={};
                    const baseline=JsonEx._decode(JSON.parse(fresh),links,registry);
                    JsonEx._cleanMetadata(baseline);
                    JsonEx._linkCircularReference(baseline,links,registry);
                    JsonEx._id=1;
                    const expected=JSON.stringify(JsonEx._encode(baseline,[],0));
                    report.normalized=expected!==fresh;
                    if(expected!==back){
                        let pos=0;
                        while(pos<expected.length && expected[pos]===back[pos])pos++;
                        throw Error('read differs from MV at offset '+pos);
                    }
                    report.roundTrip=true;
                });
                result.saveHooks=window.PA525Save||null;
            }
            else if(k==='save') {
                let data;
                result.saveBefore={...window.PA525Save};
                await run('Save.serialize',()=>{data=JsonEx.stringify(DataManager.makeSaveContents())});
                result.checks.saveLength=data.length;
                await run('Save.deserialize',()=>check(!!JsonEx.parse(data).party,'save round trip'));
                result.saveAfter={...window.PA525Save};
            } else if(k==='recipes') {
                if(key()!=='Scene_Menu')await go('Scene_Menu');
                await go('Scene_Crafting',null,s=>s.commandRecipe());
                await browse('Scene_Crafting');
                await go('Scene_CraftingSpecific',null,()=>new Game_Interpreter().pluginCommand('crafting',['call','炼金术']));
                await browse('Scene_CraftingSpecific');
            } else {
                if (/^Star_Scene_AutomaticCombatSkill/.test(k)) {
                    Star.XdRsData_hangUp.ActSkilllist=bag.leader();
                    Star.XdRsData_hangUp.IsActSkill=k.endsWith('Skills');
                }
                if(k==='Star_Scene_ForgetSkill'){
                    Star.ForgetSkills.NewActor=bag.leader();
                    bag.RFSkill=false;
                }
                await go(k,k==='Scene_Name'?s=>s.prepare(bag.leader().actorId(),8):null);
                if(k==='Scene_Item')await item();
                else {await browse(k);await extra(k)}
            }
            result.completed.push(k);
        } catch(e) {
            result.errors=result.errors||{};
            result.errors[k]=String(e.stack||e).slice(0,500);
            if(sm._stopped||result.fatal)break;
        }
    }
    if(endTrace)endTrace();
    if(window.PA525Hot)result.hotHooks={...PA525Hot};
    if(window.PA525Reads)result.readHooks={...PA525Reads};
    if(window.PA525Snap)result.snapHooks={...PA525Snap};
    if(window.PA525Paint)result.paintHooks={...PA525Paint};
    if(window.PA525Canvas)result.canvasHooks={...PA525Canvas};
    if(window.PA525Loot)result.previewCopies=[PA525Loot.previews,PA525Loot.previewFallback];
    result.runtime={};
    for(const key of Object.keys(window).filter(k=>k.startsWith('PA525'))){
        const obj=window[key];
        if(obj?.installed || obj?.skipped)result.runtime[key]=[obj.installed,obj.skipped];
    }
    result.runtime.step=SceneManager._deltaTime;
    result.runtime.methods={};
    for(const [key,fn] of Object.entries({
        tags:Game_Battler.prototype.notetags,elite:Game_Enemy.prototype.isElite,
        forecast:Yanfly.Equip.Window_ItemList_updateHelp,copy:JsonEx.makeDeepCopy,
        encode:JsonEx.stringify,decode:JsonEx.parse,skills:Game_Actor.prototype.skills,
        cooldown:Game_Actor.prototype.updateCooldowns, share:Star.SkilsShare.GetAcEqmeta,
        start:Scene_Battle.prototype.start, sale:Scene_Shop.prototype.OnekeyWPSell,
        map:Star_Inter.prototype.update, text:Window_Base.prototype.textColor
    })){
        result.runtime.methods[key]=String(fn).trim().replace(/\s+/g,' ').slice(0,145);
    }
    result.active=null;
    return result;
}
