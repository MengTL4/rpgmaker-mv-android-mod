/* Narrow hot loops in the 5.2.5 YEP and XdRs plugins. */
(function(w){
    'use strict';
    if(w.PA525Reads)return;
    const stats=w.PA525Reads={installed:[],skipped:[],plans:0,conflicts:0};
    const has=(fn,...keys)=>typeof fn==='function' && keys.every(k=>String(fn).includes(k));
    // An equipment comparison draws eight rows, evaluating parameters up to
    // five times per row. Only reuse the skill sources during this synchronous
    // paint. In particular, keep krz's writes and YEP's NaN repair on every read.
    function installComparison(a){
        const panel=w.Window_StatCompare?.prototype, read=a.skills, each=a.iteratePassiveSkill;
        if(!has(panel?.refresh,'this.drawItem(0, this.lineHeight() * i, i)','i < 8') ||
           !has(panel.drawItem,'this.drawCurrentParam','this.drawNewParam','this.drawParamDifference') ||
           !has(panel.drawParamDifference,'this._tempActor.param(paramId)','this._actor.param(paramId)') ||
           !has(a.param,'Star.Warehouse.Game_Actor_prototype_param') ||
           !has(read,'screen!==this','merged.apply') || !has(each,'passiveEXTTP','passive.apply') ||
           w.Yanfly?.BPC){
            stats.skipped.push('compare');return;
        }
        let active=null;
        const refresh=panel.refresh;
        panel.refresh=function(){
            const prev=active;
            active=new Map();
            try{
                for(const actor of [this._actor,this._tempActor]){
                    if(actor?.equips?.().some(o=>o?.parameterEval)){
                        active.clear();break;
                    }
                    if(actor && actor.skills===skills && actor.iteratePassiveSkill===iterate)
                        active.set(actor,{});
                }
                return refresh.apply(this,arguments);
            }
            finally{active=prev}
        };
        function skills(){
            const view=active?.get(this);
            if(!view)return read.apply(this,arguments);
            if(!view.list)view.list=read.apply(this,arguments);
            else stats.compareHits++;
            return view.list.slice();
        }
        function iterate(key,callback){
            const view=active?.get(this);
            if(!view || typeof key!=='string' || !key.startsWith('passive') || key==='passiveEXTTP')
                return each.apply(this,arguments);
            // A panel asks for more than 24 different tags. Build the lookup
            // once in skill order, then re-read the actual values for callbacks.
            if(!view.tags){
                if(!view.list)view.list=read.call(this);
                view.tags=new Map();
                for(const skill of view.list){
                    if(!skill)continue;
                    for(const tag in skill.meta){
                        if(!tag.startsWith('passive'))continue;
                        let rows=view.tags.get(tag);
                        if(!rows)view.tags.set(tag,rows=[]);
                        rows.push(skill);
                    }
                }
            }else stats.compareHits++;
            const matches=view.tags.get(key);
            if(matches)for(const s of matches)if(s.meta[key])callback(s.meta[key]);
        }
        a.skills=skills;
        a.iteratePassiveSkill=iterate;
        // Status draws the same actor's three parameter tabs synchronously.
        // Never share the passive index across actors, frames or scene changes.
        stats.drawStatus=function(actor,draw){
            if(actor.skills!==skills || actor.iteratePassiveSkill!==iterate)return draw();
            const prev=active;
            active=new Map([[actor,{}]]);
            try{return draw()}
            finally{active=prev}
        };
        stats.compareHits=0;
        stats.installed.push('compare');
    }
    function install(){
        const a=Game_Actor.prototype, replace=a.replaceAttackSkillId;
        // YEP sorts on every request, even when a selectable window only
        // scrolled. Check the complete Pack result and every live sort key.
        const party=Game_Party.prototype,cmp=party.independentItemSort;
        const item=Window_ItemList.prototype,carry=item.drawItemCarryNumber;
        let drawing=0;
        if(carry)item.drawItemCarryNumber=function(){
            drawing++;
            try{return carry.apply(this,arguments)}
            finally{drawing--}
        };
        for(const key of ['armors','weapons']){
            const orig=party[key], read=w.Yanfly?.Item?.['Game_Party_'+key];
            if(!has(orig,'reading.party','reading[key]') || !has(read,'list.filter','return !!i;') ||
                !has(cmp,'a.baseItemId','b.baseItemId','if (aa >= bb) return 1')){
                stats.skipped.push(key);continue;
            }
            const sorted=new WeakMap();
            party[key]=function(){
                if(drawing || this.independentItemSort!==cmp || Yanfly.Item['Game_Party_'+key]!==read)
                    return orig.apply(this,arguments);
                const items=read.call(this),last=sorted.get(this);
                if(last && last.items.length===items.length){
                    let i=0;
                    while(i<items.length && items[i]===last.items[i] &&
                        (items[i].baseItemId||items[i].id)===last.keys[i])i++;
                    if(i===items.length)return last.order.slice();
                }
                if(items.length<256){sorted.delete(this);return items.sort(cmp)}
                const order=items.slice().sort(cmp);
                sorted.set(this,{items,keys:items.map(o=>o.baseItemId||o.id),order});
                return order.slice();
            };
            stats.installed.push(key);
        }
        // DreamX handles its own item type flags. Only its stock array
        // membership fallback can be indexed while building a menu list.
        const types=w.DreamX?.RandomPrefixSuffix, test=types?.DataManager_isItem;
        const make=item.makeItemList;
        if(has(test,'$dataItems.contains(item)') && has(make,'names = new Map()')){
            let index=null;
            item.makeItemList=function(){
                const outer=index;
                index={};
                try{return make.apply(this,arguments)}
                finally{index=outer}
            };
            types.DataManager_isItem=function(o){
                if(!index || !o || typeof o!=='object')return test.apply(this,arguments);
                if(!index.ids)index.ids=new Set($dataItems);
                return index.ids.has(o);
            };
            stats.installed.push('itemTypes');
        }else stats.skipped.push('itemTypes');

        // For a pure scroll, these two windows only need to repopulate the
        // visible rows. Changes of category, sorting, equipment, quantity and
        // selection outside scroll still use the normal refresh path.
        const scroll=item.setTopRow,refresh=item.refresh;
        if(has(scroll,'row.clamp','this.refresh()','this.updateCursor()') &&
           has(refresh,'this.makeItemList();','this.createContents();','this.drawAllItems();')){
            const select=item.select;
            let selecting=null,scrolling=null;
            item.select=function(){
                const outer=selecting;
                selecting=(this.constructor===Window_ItemList || this.constructor===Window_ShopSell) &&
                    this.active && this._data?.length>0 && this.index()>=0 && arguments[0]>=0 ? this : null;
                try{return select.apply(this,arguments)}
                finally{selecting=outer}
            };
            item.setTopRow=function(){
                const outer=scrolling;
                scrolling=selecting===this?this:null;
                try{return scroll.apply(this,arguments)}
                finally{scrolling=outer}
            };
            item.refresh=function(){
                if(scrolling!==this)return refresh.apply(this,arguments);
                scrolling=null;
                this.createContents();
                this.drawAllItems();
            };
            stats.installed.push('scroll');
        }else stats.skipped.push('scroll');
        if(has(replace,'this.skills().length','this.skills()[i]','this.equips()[i]','this.isReplaceAttackSkillId(obj)') &&
            has(a.isReplaceAttackSkillId,'obj.attackReplaceEval','_replaceAttackSkillId')){
            let scan=null;
            for(const key of ['equips','skills']){
                const original=a[key];
                a[key]=function(){
                    if(!scan || scan.owner!==this)return original.apply(this,arguments);
                    if(scan[key])return scan[key];
                    const list=original.apply(this,arguments);
                    if(list.some(o=>o?.attackReplaceEval))scan=null;
                    else scan[key]=list;
                    return list;
                };
            }
            a.replaceAttackSkillId=function(){
                const outer=scan;
                scan={owner:this};
                try{return replace.apply(this,arguments)}
                finally{scan=outer}
            };
            stats.installed.push('attack');
        }else stats.skipped.push('attack');

        // Statically defined skills in 5.2.5 have only two attack-state tags
        // and a handful of resist tags. Index the key names, never the value
        // or a character's immunities. The loader replaces meta on reparse.
        const base=Game_BattlerBase.prototype;
        for(const [host,name,prefix] of [[w.GT?.ESCore,'stateResistSet','passiveSTREG'],
                [w.krz?.restate,'attackStates','passiveATKST']]){
            const key='Game_Actor_'+name, prev=host?.[key];
            if(!has(prev,'$dataStates.length > 10000','key.startsWith(prefix)','this.skills()')){
                stats.skipped.push(name);continue;
            }
            const entries=new WeakMap(),pattern=new RegExp('^'+prefix+'([0-9]{4})$');
            host[key]=function(){
                if($dataStates.length>10000)return prev.apply(this,arguments);
                const ids=base[name].call(this),skills=this.skills(), found=new Set();
                for(const s of skills){
                    if(!s)continue;
                    const meta=s.meta;
                    let record=entries.get(meta);
                    if(!record || record.note!==s.note){
                        record={note:s.note,tags:[]};
                        for(const k in meta){
                            const match=pattern.exec(k);
                            if(match)record.tags.push([k,Number(match[1])]);
                        }
                        if(s===$dataSkills[s.id])entries.set(meta,record);
                    }
                    for(const [k,id] of record.tags)if(id && id<$dataStates.length && meta[k])found.add(id);
                }
                if(found.size)for(const id of [...found].sort((x,y)=>x-y))if(!ids.includes(id))ids.push(id);
                return ids;
            };
            stats.installed.push(name);
        }
        // One read-only scan of cost/weapon requirements in the hang-up
        // command picker. Scope the reads to the TP=100 list construction.
        const menu=a.usaBetSkills,tp=a.maxTp;
        if(has(menu,'picker.owner','picker.list') && has(a.maxTp,'passiveEXTTP') &&
           has(a.iteratePassiveSkill,'this.skills().forEach')){
            let query=null;
            for(const key of ['equips','skills','allTraits','maxTp']){
                const get=a[key];
                a[key]=function(){
                    if(!query || query.owner!==this || this._tp!==100)return get.apply(this,arguments);
                    if(key in query)return query[key];
                    return query[key]=get.apply(this,arguments);
                };
                if(key==='allTraits')Object.defineProperty(a[key],'pa525Original',{value:get.pa525Original||get});
            }
            for(const c of [w.Star_Window_AutomaticCombatSkill,w.Star_Window_AutomaticCombatSkills]){
                const init=c.prototype.initialize;
                c.prototype.initialize=function(){
                    const owner=Star.XdRsData_hangUp.ActSkilllist,outer=query,skills=owner.skills();
                    query=skills.some(s=>s && (s.hpCostEval || s.mpCostEval || s.tpCostEval ||
                        s.useItemCost?.length || s.useWeaponCost?.length || s.useArmorCost?.length))?null:{owner,skills};
                    try{return init.apply(this,arguments)}
                    finally{query=outer}
                };
            }
            stats.installed.push('pickerReads');
        }else stats.skipped.push('pickerReads');

        // Outside the two drawing hooks, always read the live metadata.
        // Merge only matching rows, in the same order and by the same object
        // identity as skills(). Keep the full list for general callbacks.
        const scale=a.SvPngFd,passive=a.iteratePassiveSkill;
        if(has(scale,'current.actor','scan(this.skills())') && has(tp,'passiveEXTTP') &&
           has(passive,'this.skills().forEach') && has(a.addedSkills,'_equipSuitsSkillIDs')){
            const merged=a.skills,limit=a.maxTp;
            let screen=null,readingTP=null;
            const clock=w.PA525Frames,frame=w.Sprite_Actor?.prototype,panel=w.Window_BattleSideTP?.prototype;
            const views=new WeakMap();
            let pose=null,gauge=null;
            if(clock && has(frame?.updateFrame,'current = { actor: this._actor }') &&
               has(panel?.checkRefreshConditions,'last.max !== a.maxTp()')){
                const update=frame.updateFrame,check=panel.checkRefreshConditions,refresh=a.refresh;
                frame.updateFrame=function(){
                    const prev=pose;
                    pose=this._actor;
                    try{return update.apply(this,arguments)}
                    finally{pose=prev}
                };
                panel.checkRefreshConditions=function(){
                    const prev=gauge;
                    gauge=this._actor;
                    try{return check.apply(this,arguments)}
                    finally{gauge=prev}
                };
                a.refresh=function(){
                    views.delete(this);
                    try{return refresh.apply(this,arguments)}
                    finally{views.delete(this)}
                };
                stats.hudHits=stats.hudScans=0;
                stats.installed.push('hudFrame');
            }
            // At high game speeds there can be several simulation updates
            // per draw. Filter the long learned list once for BOTH displays.
            // Do not cache values, equipment, states or added skills.
            function visible(actor,own){
                const last=views.get(actor),n=own.length;
                if(last && last.draw===clock.draws && last.table===$dataSkills && last.ids.length===n){
                    let i=0;
                    while(i<n && last.ids[i]===own[i])i++;
                    if(i===n){stats.hudHits++;return last.hits}
                }
                const hits=[];
                for(let i=0;i<n;i++){
                    const id=own[i],meta=$dataSkills[id]?.meta;
                    if(meta && (meta.passiveEXTTP!=null || meta.SvPngFd!=null))hits.push(id);
                }
                views.set(actor,{hits,draw:clock.draws,table:$dataSkills,ids:own.slice()});
                stats.hudScans++;
                return hits;
            }
            function collect(list,out,tp){
                for(let i=0;i<list.length;i++){
                    const row=$dataSkills[list[i]];
                    if(!row)continue;
                    const hit=tp?row.meta.passiveEXTTP:row.meta.SvPngFd;
                    if(hit!=null && !out.includes(row))out.push(row);
                }
            }
            function tagged(actor,tp){
                const own=actor._skills,added=actor.addedSkills(),out=[];
                const display=(tp?gauge:pose)===actor && clock?.ready && !clock.failed &&
                    own.length>=32 && SceneManager._scene instanceof Scene_Battle;
                collect(display?visible(actor,own):own,out,tp);
                collect(added,out,tp);
                return out;
            }
            a.skills=function(){
                if(screen!==this || !this._skills)return merged.apply(this,arguments);
                return tagged(this,false);
            };
            a.SvPngFd=function(){
                const outer=screen;
                screen=this;
                try{return scale.apply(this,arguments)}
                finally{screen=outer}
            };
            a.maxTp=function(){
                const outer=readingTP;
                readingTP=this;
                try{return limit.apply(this,arguments)}
                finally{readingTP=outer}
            };
            a.iteratePassiveSkill=function(key,cb){
                if(key!=='passiveEXTTP' || readingTP!==this || !this._skills || this.skills!==a.skills)
                    return passive.apply(this,arguments);
                for(const skill of tagged(this,true)){
                    const v=skill.meta.passiveEXTTP;
                    if(v)cb(v);
                }
            };
            stats.installed.push('hud');
        }else stats.skipped.push('hud');
        installComparison(a);

        // The window stores both maps on every inner iteration. Preserve the
        // transient turn assignments when resolving a duplicate order.
        const picker=w.Star_Window_AutomaticCombatSkill?.prototype, old=picker?.RefmakeCommandList;
        if(has(old,'for(var a = 0;a < this.GetActSkills.length;a++)','this.setBol','this.IndexBol["Skill" + a] + 1',
                'ActSkilltemporary','_XdRsData_hangUp_ActSkill') && has(Star.NumToThreeNum,'Num < 10','Num < 100')){
            picker.RefmakeCommandList=function(){
                const list=this.GetActSkills,n=list.length;
                if(!n)return old.apply(this,arguments);
                const table=this.IndexBol, order=[], seen=new Set();
                let repeated=false;
                for(let i=0;i<n;i++){
                    const value=table['Skill'+i];
                    if(!Number.isSafeInteger(value))return old.apply(this,arguments);
                    if(seen.has(value))repeated=true;
                    seen.add(value);
                    order.push(value);
                }
                stats.plans++;
                const plan=$gameParty._XdRsData_hangUp_ActSkill ||= {};
                const data=Star.XdRsData_hangUp, prefix=data.ActSkilllist._name, pad=x=>Star.NumToThreeNum(x);
                const resolve=repeated && this.setBol;
                if(resolve)stats.conflicts++;
                for(let i=0;i<n;i++){
                    const item=list[i],key='Skill'+i;
                    let value=order[i];
                    if(resolve && this.setBol!==key){
                        for(let j=0;j<n;j++){
                            if(i===j || value!==order[j])continue;
                            if(j>0)plan[prefix+pad(value)]=item.id;
                            value++;
                        }
                        table[key]=order[i]=value;
                    }
                    data.ActSkilltemporary[prefix+pad(item.id)+pad(item._GetId)]=value;
                    plan[prefix+pad(value)]=item.id;
                }
            };
            stats.installed.push('order');
        }else stats.skipped.push('order');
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
