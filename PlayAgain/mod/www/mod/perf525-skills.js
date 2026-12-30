/* Android 5.2.5 only. Keep the original YEP and XdRs implementations in charge
 * of cooldown writes, MP/TP checks, attack replacement and random targeting. */
(function(w){
    'use strict';
    if(w.PA525Skills)return;
    const stats=w.PA525Skills={installed:[],skipped:[],lists:0,plans:0,full:0};
    // The build inserts a call immediately after the original base price in
    // dsPassiveSkill. Retain its first match per regex and summation order,
    // including negative percentages, capping and rounding only at the end.
    const rules=[/<ConsumeReduce(\d+): ([-]?\d+)%>/i,/<ConsumeReduceZj: ([-]?\d+)%>/i,
        /<ConsumeReduceMf: ([-]?\d+)%>/i,/<ConsumeReduceAll: ([-]?\d+)%>/i];
    const indexed=new WeakMap();
    function collect(list){
        const groups=[[],[],[],[]],notes=[];
        for(const item of list){
            const note=item?.note;
            notes.push(note);
            if(!item || !/ConsumeReduce/i.test(note))continue;
            for(let i=0;i<4;i++){
                const m=rules[i].exec(note);
                if(m)groups[i].push([Number(m[1]),Number(m[i===0?2:1])/100]);
            }
        }
        return {groups,notes};
    }
    function unchanged(list,notes){
        if(list.length!==notes.length)return false;
        for(let i=0;i<list.length;i++)if(list[i]?.note!==notes[i])return false;
        return true;
    }
    stats.cost=function(actor,skill,price){
        let data=indexed.get(actor),total=0;
        if(!data){data=[];indexed.set(actor,data)}
        function apply(list,n){
            if(!data[n] || !unchanged(list,data[n].notes))data[n]=collect(list);
            const tags=data[n].groups;
            for(let i=0;i<4;i++){
                if((i===1&&skill.stypeId!=1)||(i===2&&skill.stypeId!=2))continue;
                for(const [id,value] of tags[i])if(i || skill.id==id)total+=value;
            }
        }
        if(actor.isActor())apply(actor.equips(),0);
        apply(actor.states(),1);
        apply(actor.skills(),2);
        return Math.floor(price*(1-Math.min(total,1)));
    };
    // YEP stores custom material cost code at index 2. It can write to
    // switches, consume random numbers, or change the next candidate.
    const hasCode=row=>row?.[2]!=='';
    function scriptedCost(s){
        return s.useItemCost?.some(hasCode) || s.useArmorCost?.some(hasCode) ||
            s.useWeaponCost?.some(hasCode);
    }
    function install(){
        const a=Game_Actor.prototype;
        const has=(fn,...markers)=>typeof fn==='function' && markers.every(k=>String(fn).includes(k));
        const queries=[
            ['startWarmups','skill.warmupEval','this.setWarmup('],
            ['payGlobalCooldown','mainSkill.globalCooldown','this.setCooldown('],
            ['payStypeCooldownCost','mainSkill.stypeCooldown','this.setCooldown('],
            ['applyGlobalCooldownChange','globalCooldownChange','this.addCooldown('],
            ['applyStypeCooldownChange','stypeCooldownChange','this.addCooldown(']
        ];
        // The five YEP loops read the same list 2*N+1 times. Only the warmup
        // loop can run arbitrary code. For scripted warmups use every original read.
        const all=a.allSkills;
        if(has(all,'_disableBattleSkills','this.skills()') &&
           queries.every(([key,...marks])=>has(a[key],'this.allSkills().length','this.allSkills()[i]',...marks)) &&
           (has(a.cooldown,'_cooldownTurns') || has(a.cooldown,'cfg.noskill','orig.apply(this, arguments)')) &&
           has(a.addCooldown,'_cooldownTurns') &&
           has(a.setCooldown,'_cooldownTurns') && has(a.setWarmup,'_warmupTurns')){
            let read=null;
            a.allSkills=function(){
                if(!read || read.owner!==this)return all.apply(this,arguments);
                if(read.list)return read.list;
                const list=all.apply(this,arguments);
                if(read.warm && list.some(s=>s && s.warmupEval?.length!==0))read=null;
                else {read.list=list;stats.lists++}
                return list;
            };
            for(const [key] of queries){
                const old=a[key],warm=key==='startWarmups',pay=key.startsWith('pay');
                a[key]=function(main){
                    const outer=read;
                    read={owner:this,warm,main:pay?main:null};
                    try{return old.apply(this,arguments)}
                    finally{read=outer}
                };
            }
            const duration=a.cooldownDuration;
            for(const key of ['equips','states']){
                const get=a[key];
                a[key]=function(){
                    if(!read || !read.warm || !read.list || read.owner!==this)return get.apply(this,arguments);
                    return read[key] || (read[key]=get.apply(this,arguments));
                };
            }
            a.cooldownDuration=function(skill){
                if(!read || read.owner!==this || read.main!==skill || !skill)return duration.apply(this,arguments);
                if(!('duration' in read))read.duration=duration.apply(this,arguments);
                return read.duration;
            };
            stats.installed.push('cooldowns');
        }else stats.skipped.push('cooldowns');

        // Both XdRs selectors temporarily set TP to 100. Keep the exact list
        // inside that initialization, including the two leading commands.
        const windows=[w.Star_Window_AutomaticCombatSkill,w.Star_Window_AutomaticCombatSkills];
        const menu=a.usaBetSkills;
        if(has(menu,'this.skills().filter','this.canPaySkillCost(skill)','GetSkills.push($dataSkills[2])') &&
           windows.every(c=>has(c?.prototype.initialize,'ActSkilllist.usaBetSkills()','ActSkilllist._tp = 100','ActSkilllist._tp = NewTp'))){
            let picker=null;
            a.usaBetSkills=function(){
                if(!picker || picker.owner!==this || this._tp!==100)return menu.apply(this,arguments);
                return picker.list || (picker.list=menu.apply(this,arguments));
            };
            for(const c of windows){
                const init=c.prototype.initialize;
                c.prototype.initialize=function(){
                    const outer=picker,owner=Star.XdRsData_hangUp.ActSkilllist, tp=owner._tp;
                    picker=owner.skills().some(s=>s && ((s.hpCostEval && s.hpCostEval.trim()!=='cost = Math.ceil(a.hp / 2);') ||
                        s.mpCostEval||s.tpCostEval||scriptedCost(s)))?null:{owner};
                    try{return init.apply(this,arguments)}
                    finally{picker=outer;owner._tp=tp}
                };
            }
            stats.installed.push('picker');
        }else stats.skipped.push('picker');

        // makeAction uses only existence of a matching usable skill. Commands
        // 1 and 2 ask if ANY skill is usable. YEP materializes zero entries on read.
        const make=a.makeAction,usable=a.usableSkills,can=a.canUse;
        if(has(make,'$gameActors.actor(this._actorId).usableSkills().forEach','Star.NumToThreeNum(NewTurnCount)',
            'IsRepSkill = this.attackSkillId()', 'IsSkill = true','action.decideRandomTarget()') &&
            has(usable,'this.skills().filter','this.canUse(skill)') &&
            has(a.meetsSkillConditions,'this.cooldown(skill.id)','this.warmup(skill.id)') &&
            has(can,'canUseSummon') && has(a.attackSkillId,'replaceAttackSkillId')){
            let selecting=null;
            a.makeAction=function(){
                const outer=selecting;
                selecting=this;
                try{return make.apply(this,arguments)}
                finally{selecting=outer}
            };
            a.usableSkills=function(){
                if(selecting!==this || !$gameParty.inBattle() || this.canUse!==can)return usable.apply(this,arguments);
                selecting=null;
                const list=this.skills(), plan=$gameParty._XdRsData_hangUp_ActSkill;
                const id=plan[this.name()+Star.NumToThreeNum($gameTroop._turnCount)];
                if(list.some(s=>!s || s.hpCostEval || s.mpCostEval || s.tpCostEval || s.requireEval ||
                    s.costShowEval || s.summonInfo || scriptedCost(s)) || (id==1 && this.traitObjects().some(o=>o.attackReplaceEval))){
                    stats.full++;
                    return usable.apply(this,arguments);
                }
                stats.plans++;
                const any=id==1||id==2;
                let match=null;
                for(const s of list){
                    if(!match && (any || s.id==id)){
                        if(this.canUse(s))match=s;
                    }else if(!(this.cooldown(s.id)>0))this.warmup(s.id);
                }
                return match?[match]:[];
            };
            stats.installed.push('plan');
        }else stats.skipped.push('plan');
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
