/* 5.2.5: share numeric inputs only inside synchronous menu painting.
 * krz's own cache writes, YEP's formulas and the actual cost checks still run. */
(function(w){
    'use strict';
    if(w.PA525Paint)return;
    const stats=w.PA525Paint={installed:[],skipped:[],pages:0,rows:0,live:0,
        paramHits:0,rateHits:0,tpHits:0};
    const has=(fn,...parts)=>typeof fn==='function' && parts.every(k=>String(fn).includes(k));
    function install(){
        const a=Game_Actor.prototype,kr=w.krz?.restate;
        const panel=w.Window_StatCompare?.prototype,skills=w.Window_SkillList?.prototype;
        if(!has(w.Star?.Warehouse?.Game_Actor_prototype_param,'krz.restate.Game_Actor_param.call','need_refresh_param') ||
           !has(kr?.Game_Actor_param,'AMchange','_Game_Actor_param.call') ||
           !has(a.sparam,'krz.restate.Game_Actor_sparam.call','need_refresh_sparam') ||
           !has(kr.Game_Actor_sparam,'GT.ESCore.Game_Actor_sparam.call') ||
           !has(a.evalParamPlus,'item.parameterEval') || !has(a.customParamPlus,'return 0;') ||
           !has(a.maxTp,'readingTP','limit.apply') || w.Yanfly?.BPC){
            stats.skipped.push('parameters');return;
        }
        const evalPlus=a.evalParamPlus,custom=a.customParamPlus;
        function ordinary(actor){
            return actor instanceof Game_Actor && actor.evalParamPlus===evalPlus &&
                actor.customParamPlus===custom && !actor.equips().some(o=>o?.parameterEval);
        }
        // No sharing across batches. Always restore the enclosing draw if a
        // plugin starts a nested paint or the original drawing routine throws.
        let active=null;
        function paint(ctx,fn,args,batch){
            const outer=active;
            active=batch;
            try{return fn.apply(ctx,args)}
            finally{active=outer}
        }
        const param=kr.Game_Actor_param,rate=kr.Game_Actor_sparam,tp=a.maxTp;
        kr.Game_Actor_param=function(id){
            const b=active;
            if(!b || b.invalid)return param.apply(this,arguments);
            let key;
            if(b.page && this===b.actor && (id===0 || id===1))key=id?'mp':'hp';
            else if(!b.page && id===b.id && (this===b.actor || this===b.temp))
                key=this===b.actor?'current':'preview';
            else return param.apply(this,arguments);
            if(b[key]!==undefined){stats.paramHits++;return b[key]}
            const value=param.apply(this,arguments);
            // The original compare window repairs a NaN item parameter in
            // drawNewParam. drawParamDifference must then see the new value.
            if(!Number.isFinite(value))b.invalid=true;
            else b[key]=value;
            return value;
        };
        kr.Game_Actor_sparam=function(id){
            const b=active;
            if(!b?.page || b.invalid || b.actor!==this || id!==4)return rate.apply(this,arguments);
            if(b.rate!==undefined){stats.rateHits++;return b.rate}
            const value=rate.apply(this,arguments);
            if(Number.isFinite(value))b.rate=value;
            return value;
        };
        a.maxTp=function(){
            const b=active;
            if(!b?.page || b.invalid || b.actor!==this)return tp.apply(this,arguments);
            if(b.tp!==undefined){stats.tpHits++;return b.tp}
            const value=tp.apply(this,arguments);
            if(Number.isFinite(value))b.tp=value;
            return value;
        };
        // One original and one temporary actor, just for the current row.
        // Check equipment once at the start of the panel, before any reuse.
        if(has(panel?.refresh,'active=new Map()','refresh.apply') &&
           has(panel.drawItem,'this.drawCurrentParam','this.drawNewParam','this.drawParamDifference') &&
           has(panel.drawNewParam,'this._tempActor.param(paramId)','this._actor.param(paramId)') &&
           has(panel.drawParamDifference,'this._tempActor.param(paramId)','this._actor.param(paramId)')){
            const refresh=panel.refresh,row=panel.drawItem;
            let current=null;
            panel.refresh=function(){
                const prev=current,actor=this._actor,temp=this._tempActor;
                current=null;
                try{
                    if(actor && temp && ordinary(actor) && ordinary(temp))
                        current={window:this,actor,temp};
                    return paint(this,refresh,arguments,null);
                }finally{current=prev}
            };
            panel.drawItem=function(x,y,id){
                const c=current;
                if(!c || c.window!==this || c.actor!==this._actor || c.temp!==this._tempActor)
                    return paint(this,row,arguments,null);
                stats.rows++;
                return paint(this,row,arguments,{actor:c.actor,temp:c.temp,id});
            };
            stats.installed.push('compare');
        }else stats.skipped.push('compare');

        function scripted(s){
            return s && (s.hpCostEval || s.mpCostEval || s.tpCostEval || s.requireEval ||
                s.costShowEval || s.costdisplayEval || s.customCostText || s.useItemCost?.length ||
                s.useArmorCost?.length || s.useWeaponCost?.length);
        }
        if(has(skills?.drawAllItems,'this.topIndex()','this.maxPageItems()','this.drawItem(index)') &&
           has(skills.drawItem,'this.isEnabled(skill)','this.drawSkillCost(skill') &&
           has(skills.drawSkillCost,'this._actor.cooldown(skill.id)','Yanfly.SCD.Window_SkillList_drawCost')){
            const all=skills.drawAllItems,draw=skills.drawItem;
            skills.drawAllItems=function(){
                if(this.constructor!==Window_SkillList || !(SceneManager._scene instanceof Scene_Skill) ||
                    !this._data?.length || this.drawItem!==draw || !ordinary(this._actor))
                    return paint(this,all,arguments,null);
                const start=this.topIndex(),end=Math.min(this.maxItems(),start+this.maxPageItems());
                for(let i=start;i<end;i++)if(scripted(this._data[i])){
                    stats.live++;
                    return paint(this,all,arguments,null);
                }
                stats.pages++;
                return paint(this,all,arguments,{page:true,actor:this._actor});
            };
            stats.installed.push('skills');
        }else stats.skipped.push('skills');
        // XdRs asks for usable skills hundreds of times. The existing picker
        // hook owns the list. Its first filter still quotes every skill at
        // the same HP, MP, TP and MP cost rate. Only share those four reads.
        const menu=a.usaBetSkills;
        if(has(menu,'picker.owner','picker.list') && w.Star_Scene_AutomaticCombatSkill){
            const win=w.Star_Window_AutomaticCombatSkill?.prototype,init=win?.initialize;
            if(init){
                win.initialize=function(){
                    const actor=Star.XdRsData_hangUp.ActSkilllist;
                    const safe=SceneManager._scene?.constructor===w.Star_Scene_AutomaticCombatSkill &&
                        ordinary(actor) && !actor.skills().some(scripted);
                    return paint(this,init,arguments,safe?{page:true,actor}:null);
                };
                stats.installed.push('picker');
            }
        }
        const base=w.JAH_Window_Status_Base?.prototype, status=w.Scene_Status?.prototype;
        const refresh=base?.refresh,setActor=base?.setActor;
        if(has(status?.refreshActor,'page.setActor(actor)','page.refresh()') &&
           has(setActor,'this._actor !== actor','this.resetScroll()','this.refresh()') &&
           has(refresh,'this.drawHeaderBlock','this.drawPageBlock')){
            const original=status.refreshActor;
            const types=[w.JAH_Window_Status_Params,w.JAH_Window_Status_Resistances,w.JAH_Window_Status_ZhangKong];
            const safe=p=>types.includes(p.constructor) && p.setActor===setActor &&
                p.refresh===base.refresh && w.JahwsUF?.StatusMenuCore.Param.ParamSymbols.every(
                    v=>!v || /^[a-zA-Z]+$/.test(v));
            base.refresh=function(){
                const actor=this._actor;
                if(!actor || !safe(this) || !ordinary(actor))return refresh.apply(this,arguments);
                return paint(this,refresh,arguments,{page:true,actor});
            };
            status.refreshActor=function(){
                const actor=this.actor();
                if(!ordinary(actor) || !this._pageWindows.every(safe))return original.apply(this,arguments);
                const draw=()=>{
                    for(const page of this._pageWindows){
                        if(page._actor===actor)page.refresh();
                        else page.setActor(actor); // changed actors already refresh before returning
                    }
                };
                return w.PA525Reads?.drawStatus ? PA525Reads.drawStatus(actor,draw) : draw();
            };
            // JAH changes actors via setActor directly, bypassing refreshActor.
            const change=status.onActorChange;
            if(has(change,'page.setActor(this.actor())','this._statusWindow.activate()') &&
               w.PA525Reads?.drawStatus){
                status.onActorChange=function(){
                    const actor=this.actor();
                    if(!ordinary(actor) || !this._pageWindows.every(safe))return change.apply(this,arguments);
                    return PA525Reads.drawStatus(actor,()=>change.apply(this,arguments));
                };
            }
            stats.installed.push('status');
        }
        // Preserve every enemy constructor, state refresh and random draw.
        // The pet plugin evaluates the same class curve 50 times per enemy.
        const index=w.Window_EnemyBookIndex?.prototype, enemy=w.Game_Enemy?.prototype;
        const rebuild=index?.refresh, level=enemy?.expForLevel;
        if(has(rebuild,'this.isAllEnemies','new Game_Enemy(i,0,0)') &&
           has(level,'$dataClasses[1].expParams[0]','Math.pow(level - 1','Math.round')){
            let book=null;
            // Only the standalone catalog. Elite and pet rolls still occur
            // in database order. Finish the zero-position setup (recovery
            // and visual notes) once when a row is actually inspected.
            const init=enemy.initialize,setup=enemy.setup;
            const catalog=has(init,'Game_Battler.prototype.initialize.call(this)',
                'this.eliteEnemyChances(enemyId)','this.setup(enemyId, x, y)') &&
                has(setup,'Star.Warehouse.Game_Enemy_prototype_setup.call','if($gameParty.DCultyLX)') &&
                has(rebuild,"enemy.name && enemy.meta.book !== 'no'",'this.createContents()','this.drawAllItems()');
            function postpone(){}
            function row(list,id){
                const i=list.length, e=Object.create(enemy);
                e.setup=postpone;
                try{Game_Enemy.call(e,id,0,0)}
                finally{delete e.setup}
                const replace=value=>Object.defineProperty(list,i,{configurable:true,enumerable:true,writable:true,value});
                Object.defineProperty(list,i,{configurable:true,enumerable:true,set:replace,get(){
                    setup.call(e,id,0,0);
                    replace(e);
                    stats.opened++;
                    return e;
                }});
            }
            stats.deferred=stats.opened=0;
            index.refresh=function(){
                if(!this.isAllEnemies || this.enemy || $gameParty.inBattle() ||
                   SceneManager._scene?.constructor!==w.Scene_EnemyBook)return rebuild.apply(this,arguments);
                const outer=book;
                book={curve:[],params:$dataClasses[1].expParams.slice()};
                try{
                    if(!catalog || $gameParty.DCultyLX || enemy.setup!==setup || enemy.initialize!==init ||
                       this.constructor!==w.Window_EnemyBookIndex)return rebuild.apply(this,arguments);
                    this._list=[];
                    for(let id=1;id<$dataEnemies.length;id++){
                        const data=$dataEnemies[id];
                        if(data.name && data.meta.book!=='no')row(this._list,id);
                    }
                    stats.deferred+=this._list.length;
                    this.createContents();
                    this.drawAllItems();
                }
                finally{book=outer}
            };
            enemy.expForLevel=function(n){
                if(!book || n<1 || n>50 || !Number.isInteger(n))return level.apply(this,arguments);
                const q=$dataClasses[1].expParams,t=book.params;
                if(q[0]!==t[0]||q[1]!==t[1]||q[2]!==t[2]||q[3]!==t[3])return level.apply(this,arguments);
                return book.curve[n]??(book.curve[n]=level.apply(this,arguments));
            };
            stats.installed.push('book');
        }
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
