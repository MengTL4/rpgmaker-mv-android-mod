/* 5.2.5 only. Share parsed metadata, not the results of gameplay decisions. */
(function(w){
    'use strict';
    if(w.PA525Hot)return;
    const stats=w.PA525Hot={installed:[],skipped:[],aura:0,share:0,rates:0,starts:0};
    const has=(f,...keys)=>typeof f==='function' && keys.every(k=>String(f).includes(k));
    const notes=new WeakMap();
    function info(o){
        const text=o.note;
        let row=notes.get(o);
        if(!row || row.text!==text){
            row={text};
            notes.set(o,row);
        }
        return row;
    }
    // The original plugin still obtains its list separately for every phase.
    // In particular an earlier StartPushState can change the later lists.
    stats.mayStart=function(skill){
        if(!skill || typeof skill.note!=='string')return true;
        const row=info(skill);
        if(row.start===undefined)row.start=/<Start/i.test(row.text);
        if(!row.start)stats.starts++;
        return row.start;
    };
    stats.mayHaveCertain=function(item){
        if(typeof item.note!=='string')return true;
        const row=info(item);
        if(row.certain===undefined)row.certain=/<SkillCertainHit: (\d+)>/i.test(row.text);
        return row.certain;
    };
    function installEnemies(battler,source){
        const e=w.Game_Enemy?.prototype;
        if(!e)return;
        const elite=e.isElite, tags=battler.notetags;
        if(has(elite,"note.match('NoElite')","this._elite == true")){
            e.isElite=function(){
                const text=this.enemy().note;
                if(typeof text!=='string')return elite.apply(this,arguments);
                return !text.includes('NoElite') && this._elite==true;
            };
            stats.installed.push('elite');
        }else stats.skipped.push('elite');
        // The book constructs every enemy even on a page change. Keep setup,
        // stats, RNG and the original parsers for all matching notes.
        if(!has(source,'this.isEnemy()','this.enemy().note.split'))return;
        stats.emptyNotes=0;
        for(const [key,token,pattern] of [
            ['setDmgOffset','"damage offset"',/damage offset/i],
            ['loadCollapseNotetags','"collapse effect"',/collapse (effect|animation)/i]
        ]){
            const parse=e[key];
            if(!has(parse,'this.notetags().forEach',token)){stats.skipped.push(key);continue}
            e[key]=function(){
                if(this.notetags===tags && this.isEnemy()){
                    const data=this.enemy();
                    if(typeof data.note==='string'){
                        const row=info(data);
                        if(row[key]===undefined)row[key]=pattern.test(row.text);
                        if(!row[key]){stats.emptyNotes++;return}
                    }
                }
                return parse.apply(this,arguments);
            };
            stats.installed.push(key);
        }
    }
    function install(){
        const a=w.Game_Actor.prototype;
        const share=w.Star?.SkilsShare, check=share?.GetAcEqmeta;
        if(has(check,'actor.equips().forEach','actor.skills().forEach','<ShareSkill:','skill.id == Number')){
            function contains(obj,id){
                if(!obj)return false;
                const row=info(obj);
                if(!row.shared){
                    const ids=row.shared=[], re=/<ShareSkill:(\d+)>/ig;
                    let m;
                    while((m=re.exec(row.text)))ids.push(Number(m[1]));
                }
                return row.shared.includes(id);
            }
            share.GetAcEqmeta=function(actor,skill){
                if(!Number.isSafeInteger(skill?.id) || !actor || !$dataActors[actor._actorId])
                    return check.apply(this,arguments);
                stats.share++;
                const id=skill.id;
                for(const item of actor.equips())if(contains(item,id))return true;
                if(contains($dataActors[actor._actorId],id))return true;
                for(const item of actor.skills())if(contains(item,id))return true;
                return false;
            };
            stats.installed.push('share');
        }else stats.skipped.push('share');
        const battler=Game_Battler.prototype, tags=battler.notetags;
        const planes=[w.Aura_PlaneA?.prototype,w.Aura_PlaneB?.prototype];
        if(has(tags,'if(ACE)','this.skills().forEach','Notes += item.note','return Notes.split') &&
           planes.every((p,i)=>has(p?.loadFiles,'sprite._battler.notetags(ACE).forEach',i?'particle effect':'aura effect'))){
            let owner=null;
            for(const p of planes){
                const old=p.loadFiles;
                p.loadFiles=function(sprite){
                    const outer=owner;
                    owner=sprite?._battler;
                    try{return old.apply(this,arguments)}
                    finally{owner=outer}
                };
            }
            function append(obj,list){
                const row=info(obj);
                if(!row.fx){
                    // Split only when the original two parsers can consume a line.
                    row.fx=/(?:aura|particle) effect/i.test(row.text)?
                        String(row.text).split(/[\r\n]+/).filter(line=>/^(?:aura|particle) effect(?=: |$)/i.test(line)):[];
                }
                for(const line of row.fx)list.push(line);
            }
            battler.notetags=function(ace){
                if(owner!==this || !ace || !this.isActor() || this.isEnemy())return tags.apply(this,arguments);
                owner=null;
                const out=[];
                append(this.actor(),out);
                for(const skill of this.skills())if(skill)append(skill,out);
                // The plugin concatenates a trailing newline. Plane B assigns
                // the last split result to a global, even with no effect tags.
                out.push('');
                stats.aura++;
                return out;
            };
            stats.installed.push('aura');
        }else stats.skipped.push('aura');
        installEnemies(battler,tags);
        // YEP decrements each learned skill's counter by its own rate. There is
        // no evaluation hook inside these two loops. Never cache a numeric rate.
        const loops=['updateWarmups','updateCooldowns'],rate=a.cooldownRate;
        if((has(rate,'query = { actor: this }','old.apply(this, arguments)') ||
            has(rate,'pa525_equips = this.equips()','equip.cooldownRate')) &&
           loops.every(k=>has(a[k],'for (var skillId in this.','-= this.cooldownRate(skill)'))){
            let batch=null;
            for(const k of ['equips','states']){
                const get=a[k];
                a[k]=function(){
                    if(batch?.owner!==this)return get.apply(this,arguments);
                    return batch[k] || (batch[k]=get.apply(this,arguments));
                };
            }
            for(const k of loops){
                const loop=a[k];
                a[k]=function(){
                    if(this.cooldownRate!==rate)return loop.apply(this,arguments);
                    const prev=batch;
                    batch={owner:this};
                    stats.rates++;
                    try{return loop.apply(this,arguments)}
                    finally{batch=prev}
                };
            }
            stats.installed.push('rates');
        }else stats.skipped.push('rates');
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
