/* 5.2.5 chapter saves. Leave JsonEx's general object/deep-copy path alone. */
(function(w){
    'use strict';
    if(w.PA525Save)return;
    const stats=w.PA525Save={encoded:0,decoded:0,fallback:0,rows:0};
    const original=JsonEx.stringify, parse=JsonEx.parse;
    const whole=o=>o && o.system && o.party && o.actors && o.map && o.player &&
        Array.isArray(o.weapons) && Array.isArray(o.armors);
    if(!String(original).includes('this._encode(object, circular, 0)') ||
       !String(parse).includes('this._decode(JSON.parse(json), circular, registry)'))return;
    const fallback={};
    // Construct the exact @c, @a, @r graph without adding and deleting
    // metadata on live inventory objects. Keep MV's doubled depth counter.
    function encode(root){
        const seen=new Map();
        let serial=1;
        // Independent equipment can have 130+ fields per item. Build its
        // JSON directly instead of constructing a second dictionary for
        // each row. The quote tables and references live for one call only.
        const chunks=new Map(),keyText=new Map(),strings=new Map();
        let rows=0;
        // MV retains empty inventory slots after a sale. Count actual
        // records so a sparse late-game bag can use the small-save path.
        function large(group){
            if(!Array.isArray(group) || group.length<384)return false;
            let count=0;
            for(let i=0;i<group.length;i++)if(group[i] && ++count===384)return true;
            return false;
        }
        function record(item,id,depth){
            const keys=Object.keys(item),parts=['{'];
            for(let i=0;i<keys.length;i++){
                const k=keys[i],v=item[k];
                let key=keyText.get(k);
                if(key===undefined){
                    if(k[0]==='@' || k==='__proto__')throw fallback;
                    key=JSON.stringify(k)+':';
                    keyText.set(k,key);
                }
                let token;
                if(typeof v==='string'){
                    token=strings.get(v);
                    if(token===undefined){
                        token=JSON.stringify(v);
                        if(strings.size<4096)strings.set(v,token);
                    }
                }else if(typeof v==='number')token=Number.isFinite(v)?String(v):'null';
                else if(typeof v==='boolean')token=v?'true':'false';
                else if(v===null)token='null';
                else if(typeof v==='object'){
                    const prior=seen.get(v);
                    token=prior?'{"@r":'+prior['@r']+'}':JSON.stringify(visit(v,depth+2));
                }else if(typeof v==='bigint' || (typeof v==='function' && v.toJSON))throw fallback;
                else continue;
                parts.push(key,token,',');
            }
            parts.push('"@c":',String(id),'}');
            rows++;
            return parts.join('');
        }
        function visit(obj,depth,bulk=false,row=false){
            // MV leaves typed views to JSON.stringify and does not assign
            // graph IDs to them, even if the same view occurs twice.
            const known=seen.get(obj);
            if(known)return known;
            if(ArrayBuffer.isView(obj) && !obj.toJSON)return obj;
            if(depth+1>=JsonEx.maxDepth || obj.toJSON || !obj.constructor ||
                typeof obj.hasOwnProperty!=='function')throw fallback;
            const id=serial++;
            // A repeated source object always has the same numeric ID.
            // JSON.stringify visits every occurrence, even if the transient
            // reference records share an identity. Never store them in-game.
            seen.set(obj,{'@r':id});
            const array=Array.isArray(obj);
            if(!array && Object.prototype.toString.call(obj)!=='[object Object]')throw fallback;
            if(row && !array && obj.constructor===Object && depth+3<JsonEx.maxDepth)
                return record(obj,id,depth);
            const out=array?new Array(obj.length):{};
            const keys=Object.keys(obj);
            for(let i=0;i<keys.length;i++){
                const k=keys[i],v=obj[k];
                if(k[0]==='@' || k==='__proto__' || (array && String(k>>>0)!==k))throw fallback;
                if(depth+3>=JsonEx.maxDepth)throw fallback;
                if(bulk){
                    const val=v && typeof v==='object'?visit(v,depth+2,false,true):v;
                    out[k]=typeof val==='string' && typeof v==='object'?val:(JSON.stringify(val)??'null');
                }else{
                    const group=obj===root && (k==='armors'||k==='weapons') && large(v);
                    out[k]=v && typeof v==='object'?visit(v,depth+2,group):v;
                }
            }
            if(bulk){
                for(let i=0;i<out.length;i++)if(out[i]===undefined)out[i]='null';
                const marker={};
                chunks.set(marker,{id,out});
                return marker;
            }
            if(array)return {'@c':id,'@a':out};
            out['@c']=id;
            const name=obj.constructor.name;
            if(!name || name==='Array')throw fallback;
            if(name!=='Object')out['@']=name;
            return out;
        }
        const data=visit(root,0);
        let result;
        if(chunks.size){
            const parts=['{'];
            for(const k of Object.keys(data)){
                const group=chunks.get(data[k]);
                const value=group?null:JSON.stringify(data[k]);
                if(value===undefined)continue;
                if(parts.length>1)parts.push(',');
                parts.push(JSON.stringify(k),':');
                if(group){
                    parts.push('{"@c":',String(group.id),',"@a":[');
                    for(let i=0;i<group.out.length;i++){
                        if(i)parts.push(',');
                        parts.push(group.out[i]);
                    }
                    parts.push(']}');
                }else parts.push(value);
            }
            parts.push('}');
            result=parts.join('');
        }else result=JSON.stringify(data);
        stats.rows+=rows;
        JsonEx._id=serial;
        return result;
    }
    JsonEx.stringify=function(obj){
        if(this!==JsonEx || !whole(obj))return original.apply(this,arguments);
        try{
            const json=encode(obj);
            stats.encoded++;
            return json;
        }catch(e){
            if(e!==fallback)throw e;
            stats.fallback++;
            return original.apply(this,arguments);
        }
    };
    // Process object-valued children only, removing metadata in the same walk.
    // MV encodes depth first. Register a parent before walking its children,
    // so aliases (including cycles) are already known when encountered.
    function restore(root,parts){
        const registry=[];
        function walk(obj,id,headerOnly){
            // A typed view on disk is a plain object with numeric keys and
            // no @c. It occupies no ID and cannot be a reference target.
            if(id===undefined){
                if(obj['@'] || Array.isArray(obj) ||
                   Object.keys(obj).some(k=>String(k>>>0)!==k))throw fallback;
            }else{
                if(!Number.isSafeInteger(id) || id<1 || id>1000000 || registry[id])throw fallback;
                registry[id]=obj;
            }
            if(Array.isArray(obj)){
                for(let i=0;i<obj.length;i++){
                    const v=obj[i];
                    if(v && typeof v==='object')child(obj,i,v);
                }
                return;
            }
            const name=obj['@'];
            if(name){
                const ctor=w[name];
                if(ctor && JsonEx._resetPrototype(obj,ctor.prototype)!==obj)throw fallback;
            }
            delete obj['@'];
            delete obj['@c'];
            if(headerOnly)return;
            for(const k of Object.keys(obj)){
                const v=obj[k];
                if(v && typeof v==='object')child(obj,k,v);
            }
        }
        function child(parent,key,v){
            if(v['@a'] && (v['@r'] || !Array.isArray(v['@a'])))throw fallback;
            if(v['@r']){
                const id=v['@r'];
                // Imported data may have forward references. Let MV handle
                // its own two-pass format for those noncanonical graphs.
                if(!Number.isSafeInteger(id) || !registry[id])throw fallback;
                parent[key]=registry[id];
            }else if(Array.isArray(v['@a'])){
                const arr=parent[key]=v['@a'];
                walk(arr,v['@c']);
            }else walk(v,v['@c']);
        }
        if(!parts)return walk(root,root['@c']);
        // Register the arrays before their rows, preserving the ordinary
        // decoder's traversal order and all cross-batch reference identity.
        return (function*(){
            walk(root,root['@c'],true);
            for(const k of Object.keys(root)){
                const v=root[k];
                if(!parts.has(k)){
                    if(v && typeof v==='object')child(root,k,v);
                }else{
                    if(!Array.isArray(v?.['@a']) || v['@a'].length || v['@r'])throw fallback;
                    const arr=root[k]=v['@a'];
                    walk(arr,v['@c']);
                    yield;
                    for(const batch of parts.get(k)){
                        for(const item of batch){
                            const i=arr.length;
                            arr.push(item);
                            if(item && typeof item==='object')child(arr,i,item);
                        }
                        yield;
                    }
                }
            }
        })();
    }
    // A failed split is harmless. Only complete JSON arrays of complete
    // rows are accepted. Do not attempt to repair or skip malformed input.
    function* batches(text,start,end){
        while(start<end){
            let stop=end;
            if(end-start>196608){
                const next=text.indexOf(',{"id":',start+131072);
                if(next<0 || next>=end || next-start>393216)throw fallback;
                stop=next;
            }
            yield JSON.parse('['+text.slice(start,stop)+']');
            start=stop+1;
        }
    }
    function* prepare(rec){
        const s=rec.text, parts=new Map();
        // The party and map also contain nested "weapons" and "armors".
        // Begin at the top-level items field validated by the preview.
        const first=s.indexOf(',"items":{"@c":');
        let prev=0,head='';
        for(const [name,after] of [['weapons','armors'],['armors','phwarehouse']]){
            const at=s.indexOf(',"'+name+'":{"@c":',prev||first);
            const end=s.indexOf(']},"'+after+'":',at);
            if(at<0 || end<=at)throw fallback;
            const match=/^,"[a-z]+":\{"@c":\d+,"@a":\[/.exec(s.slice(at,at+64));
            if(!match)throw fallback;
            const start=at+match[0].length;
            if(start>end)throw fallback;
            head+=s.slice(prev,start);
            prev=end;
            parts.set(name,batches(s,start,end));
        }
        if(head.length+s.length-prev>4194304)throw fallback;
        const root=JSON.parse(head+s.slice(prev));
        if(root['@c']!==1 || Object.keys(root).join(',')!==
            'system,screen,timer,switches,variables,selfSwitches,actors,party,map,player,items,weapons,armors,phwarehouse,@c')
            throw fallback;
        yield;
        yield* restore(root,parts);
        if(!whole(root))throw fallback;
        rec.ready=root;
    }
    let confirming=null;
    JsonEx.parse=function(str){
        if(this!==JsonEx || typeof str!=='string' || str.length<524288)return parse.apply(this,arguments);
        if(confirming?.task && confirming.text===str){
            const rec=confirming,task=rec.task;
            rec.task=null;
            if(!rec.ready){
                // Finish only the remaining batches on an early confirmation.
                try{
                    while(!task.next().done){}
                    stats.partial++;
                }catch(_){stats.rejected++}
            }
            if(rec.ready){
                const root=rec.ready;
                rec.ready=null;
                stats.hits++;
                stats.decoded++;
                return root;
            }
        }
        const root=JSON.parse(str);
        if(!root?.system || !root.party || !root.actors || !root.map || !root.player ||
            !root.armors?.['@a'] || !root.weapons?.['@a'])return parse.apply(this,arguments);
        try{
            restore(root);
            stats.decoded++;
            return root;
        }catch(e){
            if(e!==fallback)throw e;
            stats.fallback++;
            return parse.apply(this,arguments);
        }
    };
    // Only prime one visible load slot. No snapshots are shared with the
    // detail painter, and a confirmation must re-read the current file.
    let waitForDetail=null;
    function installTemporaryParty(){
        const dm=w.DataManager,p=w.Game_Party?.prototype,init=p?.initializeBattleMembers;
        const star=w.Star?.PetSystem,base=star?.Game_Party_prototype_initializeBattleMembers;
        if(!dm?.createGameObjects || !String(init).includes('Star.PetSystem.TeamALearn()') ||
           !String(init).includes('Star.PetSystem.TeamAForget()') ||
           !String(star?.TeamALearn).includes('$gameActors.actor(j).forgetSkill') ||
           !String(star?.TeamAForget).includes('$gameParty._battleMembers') ||
           String(base).replace(/\s/g,'')!=='function(){this._battleMembers=[];'+
               'for(vari=0;i<this.maxBattleMembers();++i){if(this._actors[i]){'+
               'this._battleMembers.push(this._actors[i]);}else{this._battleMembers.push(0);}}'+
               'if($gamePlayer)$gamePlayer.refresh();}')return;
        // Before MV assigns its temporary Game_Party, $gameParty is still
        // the outgoing party but $gameActors has already been replaced.
        // Do not propagate the outgoing pet's skills to disposable actors.
        // Initialize the same blank slots without refreshing the outgoing
        // player against that temporary actor registry.
        let scratch=null;
        stats.temporary=0;
        const create=dm.createGameObjects;
        dm.createGameObjects=function(){
            const rec=confirming,root=rec?.ready;
            if(!rec?.verified || !(root?.party instanceof Game_Party) || !(root.actors instanceof Game_Actors) ||
               !(root.player instanceof Game_Player) || !$gameParty?.GTWar)return create.apply(this,arguments);
            const prev=scratch;
            scratch={party:$gameParty,actors:$gameActors};
            try{return create.apply(this,arguments)}
            finally{scratch=prev}
        };
        p.initializeBattleMembers=function(){
            if(scratch && this!==scratch.party && $gameParty===scratch.party &&
               $gameActors!==scratch.actors && this._actors?.length===0 &&
               star.Game_Party_prototype_initializeBattleMembers===base){
                stats.temporary++;
                this._battleMembers=[];
                for(let i=0;i<this.maxBattleMembers();i++)this._battleMembers.push(0);
                return;
            }
            return init.apply(this,arguments);
        };
    }
    function installPrepare(p){
        const f=w.Scene_File?.prototype,action=f?.performActionLoad,exit=f?.terminate;
        const refresh=p.refresh,change=p.updateIndex;
        if(!w.Scene_Load || !exit || !change || !String(action).includes('DataManager.loadGame(this.savefileId())') ||
           !String(refresh).includes('StorageManager.load(this.savefileId())'))return;
        let pending=null,capture=null,timer=null,channel=null,workerDisabled=false;
        Object.assign(stats,{started:0,prepared:0,hits:0,partial:0,rejected:0,workers:0,retries:0});
        waitForDetail=dy=>{
            if(!capture?.worker)return false;
            capture.dy=dy;
            return true;
        };
        stats.reading=id=>{
            const r=capture||confirming;
            return r && r.id===id && r.scene===SceneManager._scene?r:null;
        };
        function release(){
            if(timer!==null)clearTimeout(timer);
            pending?.worker?.terminate();
            if(channel){channel.port1.close();channel.port2.close();channel=null}
            pending=null;
            timer=null;
        }
        function selected(rec){
            return SceneManager._scene===rec.scene && rec.scene._infoWindow===rec.win &&
                rec.id===rec.win.savefileId() && !SceneManager.isSceneChanging?.();
        }
        function wait(rec){
            pending=rec;
            function finish(text){
                if(rec!==pending)return;
                release();
                rec.worker=null;
                if(!selected(rec))return;
                if(typeof text!=='string' || !text){
                    workerDisabled=true;
                    stats.retries++;
                    rec.win.refresh();
                    return;
                }
                stats.workers++;
                rec.win._saveContents=text;
                capture=rec;
                try{rec.win.drawContents(rec.dy)}
                finally{capture=null}
                if(rec.text && rec.text.length<=33554432)begin(rec);
            }
            rec.worker.onmessage=e=>finish(e.data);
            rec.worker.onerror=e=>{e.preventDefault();finish(null)};
            timer=setTimeout(()=>finish(null),4000);
        }
        function begin(rec){
            pending=rec;
            const task=rec.task=prepare(rec);
            stats.started++;
            function step(){
                if(rec!==pending)return;
                try{
                    if(!selected(rec))return release();
                    const start=performance.now();
                    const done=task.next().done;
                    const ms=performance.now()-start;
                    stats.sliceMax=Math.max(stats.sliceMax||0,ms);
                    if(done){
                        if(channel){channel.port1.close();channel.port2.close();channel=null}
                        stats.prepared++;
                        timer=setTimeout(release,20000);
                    }else if(channel)channel.port2.postMessage(0);
                    else timer=setTimeout(step,0);
                }catch(_){
                    stats.rejected++;
                    release();
                }
            }
            // Yield between batches without the nested timer clamp.
            if(w.MessageChannel){
                channel=new MessageChannel();
                channel.port1.onmessage=step;
            }
            timer=setTimeout(step,16);
        }
        p.refresh=function(){
            release();
            const scene=SceneManager._scene;
            if(scene?.constructor!==w.Scene_Load || scene._infoWindow!==this || !this._valid ||
               this.constructor!==w.Window_SaveInfo || this._mode!=='load')return refresh.apply(this,arguments);
            const rec={scene,win:this,id:this.savefileId(),capture:true,async:!workerDisabled && this.drawContents===draw};
            capture=rec;
            try{
                const result=refresh.apply(this,arguments);
                if(rec.worker)wait(rec);
                else if(rec.text && rec.text.length<=33554432)begin(rec);
                return result;
            }finally{
                if(rec.worker && rec!==pending)rec.worker.terminate();
                rec.capture=false;capture=null;
            }
        };
        p.updateIndex=function(){release();return change.apply(this,arguments)};
        f.terminate=function(){release();return exit.apply(this,arguments)};
        function confirm(scene,args){
            const r=pending;
            release();
            if(!r || r.scene!==scene || r.win!==scene._infoWindow || r.id!==scene.savefileId())
                return action.apply(scene,args);
            const before=confirming;
            confirming=r;
            try{return action.apply(scene,args)}
            finally{confirming=before}
        }
        f.performActionLoad=function(){
            const rec=pending;
            // YEP has already deactivated its input windows at this point.
            // A fast tap should not terminate a running worker and redo the
            // entire decode in one frame. Cap the wait and revalidate the slot.
            if(rec && rec.scene===this && !rec.ready && rec.id===this.savefileId() &&
               this._listWindow.active===false && this._actionWindow?.active===false &&
               !this._confirmWindow?.active && w.requestAnimationFrame){
                if(rec.queued)return;
                rec.queued=true;
                const end=performance.now()+900;
                const resume=()=>{
                    if(!selected(rec) || this.savefileId()!==rec.id || this._listWindow.active ||
                       this._actionWindow.active || this._confirmWindow?.active)return;
                    if(rec===pending && !rec.ready && performance.now()<end)requestAnimationFrame(resume);
                    else confirm(this,arguments);
                };
                requestAnimationFrame(resume);
                return;
            }
            return confirm(this,arguments);
        };
        const draw=p.drawContents;
        installTemporaryParty();
        return text=>{
            if(capture && typeof text==='string')capture.text=text;
        };
    }
    // YEP's detail pane reads the party, actors, system, map and variables
    // only. In MV the independent items follow the player, with references
    // pointing backwards. Keep the complete loader and its validation intact.
    function installPreview(){
        const p=w.Window_SaveInfo?.prototype,draw=p?.drawContents;
        const stock='function(dy){if(!this._saveContents){returnsetTimeout(this.drawContents.bind(this,dy),50);}'+
            'this._saveContents=JsonEx.parse(this._saveContents);dy=this.drawPartyGraphics(dy);'+
            'dy=this.drawPartyNames(dy);dy=this.drawPartyLevels(dy);this.drawColumnData(dy);}';
        if(!draw || String(draw).replace(/\s+/g,'')!==stock)return;
        const methods=['drawPartyGraphics','drawPartyNames','drawPartyLevels','drawColumnData'];
        const painters=methods.map(k=>p[k]);
        const keys='system,screen,timer,switches,variables,selfSwitches,actors,party,map,player,@c';
        let prime;
        stats.preview=0;
        p.drawContents=function(dy){
            if(waitForDetail?.(dy))return;
            const s=this._saveContents;
            if(typeof s!=='string' || s.length<1048576 || !s.endsWith(',"@c":1}') ||
               this.constructor!==w.Window_SaveInfo || methods.some((k,i)=>this[k]!==painters[i]))
                return draw.apply(this,arguments);
            const end=s.indexOf(',"items":{"@c":');
            if(end<0 || end+524288>s.length)return draw.apply(this,arguments);
            let data;
            try{
                // Parsing the prefix as a complete root and verifying its
                // exact keys rejects nested, escaped or reordered markers.
                data=JSON.parse(s.slice(0,end)+',"@c":1}');
                if(Object.keys(data).join(',')!==keys)throw fallback;
                restore(data);
                if(!(data.party instanceof Game_Party && data.actors instanceof Game_Actors &&
                     data.map instanceof Game_Map && data.variables instanceof Game_Variables &&
                     data.system instanceof Game_System && data.player instanceof Game_Player))throw fallback;
            }catch(e){
                return draw.apply(this,arguments);
            }
            stats.preview++;
            prime?.(s);
            this._saveContents=data;
            dy=this.drawPartyGraphics(dy);
            dy=this.drawPartyNames(dy);
            dy=this.drawPartyLevels(dy);
            this.drawColumnData(dy);
        };
        prime=installPrepare(p);
    }
    if(w.SceneManager?.run && !w.SceneManager._scene){
        const run=SceneManager.run;
        SceneManager.run=function(){
            const result=run.apply(this,arguments);
            installPreview();
            return result;
        };
    }else installPreview();
})(window);
