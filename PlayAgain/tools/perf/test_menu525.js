/* Run inside a guarded in-memory save only. No writing to slots or localStorage. */
(async function () {
    if (!window.__petTest || !(SceneManager._scene instanceof Scene_Map)) throw Error('need test map');
    const core=__RMMOD_CORE, cfg=core.reactiveState(c=>c), original={...cfg};
    const p=$gameParty,a=p.members()[0], enemy=new Game_Enemy(1,0,0);
    const result={pass:[],fail:[],stats:{}};
    function check(test,val,detail){
        if(val)result.pass.push(test); else result.fail.push([test,detail]);
    }
    async function test(name,fn){
        try {await fn()}catch(e) {result.fail.push([name,e.stack.slice(0,420)])}
        finally {Object.assign(cfg,original)}
    }
    const pause=ms=>new Promise(r=>setTimeout(r,ms));
    await test('drop',()=>{
        let old=Math.random, obj=enemy.enemy(), raw=enemy.dropItemRate();
        let slot={kind:1,dataId:1,denominator:500};
        const info={...obj,dropItems:[slot]};
        enemy.enemy=()=>info;
        const roll=()=>{enemy._treasure={checked:false,item:[],needPopup:false};return enemy.makeDropItems()};
        try {
            const n=1000, rates=[];
            for(let m of [1,2,3,5,10,100,1]){
                cfg.dropmult=m;let count=0, max=0;
                for(let i=0;i<n;i++){
                    Math.random=()=>(i+.5)/n;
                    let x=roll();count+=x.length?1:0;max=Math.max(max,x.length);
                }
                rates.push({m,count,max,rate:enemy.dropItemRate()});
                check('dropRate x'+m,Math.abs(enemy.dropItemRate()-raw*m)<1e-6&&max<=1,rates.at(-1));
            }
            result.stats.rates=rates;
            check('chance, saturation & restore',rates[0].count>0&&rates[0].count<n/2&&rates.every(t=>Math.abs(t.count-Math.min(n,rates[0].count*t.m))<=Math.ceil(t.m/2)),rates);
            cfg.dropmult=3;slot.denominator=1;
            let first=roll();enemy._treasure.item=first;
            const second=enemy.makeDropItems(),third=enemy.makeDropItems();
            check('real-time cache',first.length===1&&second.length===1&&third.length===1,[first.length,second.length,third.length]);
            const it=$dataItems[1],before=p.numItems(it);
            SpriteEnemyTrP.prototype.gainDropItems.call({_enemy:enemy});
            const gain=p.numItems(it)-before;
            check('one roll one item',gain===1,{gain});
            cfg.dropmult=100;slot.kind=0;
            check('empty table',roll().length===0);
            slot.kind=3;slot.dataId=$dataArmors.find(x=>x&&x.meta&&x.meta.quality==='1').id;
            let saved=[p.DropShield0,p.DropShield2];
            try {
                p.DropShield0=false;let off=roll().length;
                p.DropShield0=p.DropShield2=true;let on=roll().length;
                check('drop filter',off===1&&on===0,[off,on]);
            } finally{[p.DropShield0,p.DropShield2]=saved}
        } finally{Math.random=old}
    });
    await test('pet',()=>{
        const rows=core.getList('pet'),pets=core.pets;
        const act=rows.find(r=>r.active),other=rows.find(r=>!r.active);
        const catalog=pets.catalog(act);
        result.stats.pets=[rows.length,catalog.length,act.name,other.name];
        check('catalog',catalog.length>600&&catalog.every(s=>/宠物技能/.test($dataSkills[s.id].description)));
        const all=p.members(),snapshot=()=>JSON.stringify(all.map(a=>[a._skills.slice().sort((x,y)=>x-y),a._paramPlus]));
        const before=snapshot(),initial=JSON.stringify(p.Pets.map(item=>item._skills.map(s=>s.id)));
        const single=catalog.find(s=>s.target==='指定'&&!all.some(a=>a.isLearnedSkill(s.id))&&!pets.owned(other).includes(s.id));
        const team=catalog.find(s=>s.target==='全队'&&!all.some(a=>a.isLearnedSkill(s.id)));
        const change=(r,s,learn)=>pets.edit(r,s.id,learn).startsWith('ok:');
        check('not pet',!change(act,{id:1},true));
        check('bad slot',!change({...act,token:other.token},single,true));
        check('inactive pet',change(other,single,true)&&pets.owned(other).includes(single.id)&&before===snapshot());
        check('inactive undo',change(other,single,false)&&before===snapshot());
        check('active one',change(act,single,true)&&all.every(x=>x.isLearnedSkill(single.id)===(x.actorId()===p._battleMembers[p.TeamATo||0])));
        check('one duplicate',!change(act,single,true));
        check('team skill',change(act,team,true)&&all.every(x=>x.isLearnedSkill(team.id)));
        const copy=JsonEx.parse(JsonEx.stringify(DataManager.makeSaveContents()));
        check('save roundtrip',copy.party.GTWar===copy.party.Pets[act.id-1]&&copy.party.GTWar._skills.some(x=>x.id===team.id)&&all.every(x=>copy.actors.actor(x.actorId()).isLearnedSkill(team.id)));
        check('team undo',change(act,team,false)&&all.every(x=>!x.isLearnedSkill(team.id)));
        check('skill undo',change(act,single,false)&&before===snapshot()&&initial===JSON.stringify(p.Pets.map(item=>item._skills.map(s=>s.id))));
        let was=p._inBattle;try{p._inBattle=true;check('combat guard',!change(act,team,true))}finally{p._inBattle=was}
        const owned=pets.owned(act)[0];
        check('decoded no duplicate',!change(act,{id:owned},true));
        check('decoded remove & restore',change(act,{id:owned},false)&&change(act,{id:owned},true)&&before===snapshot());
    });
    await test('payout',()=>{
        cfg.goldmult=3;let start=p.gold();p.gainGold(7);let delta=p.gold()-start;
        check('gold x3',delta===21,delta);p.loseGold(7);check('gold expense',p.gold()-start===14);
        const copy=JsonEx.makeDeepCopy(a);
        const gains=[];
        // Keep the original party and its XP scaling. A capped character ignores gainExp.
        copy._level=1; copy._exp[copy._classId]=0;
        copy.shouldDisplayLevelUp=()=>false;
        const id=a.actorId();
        // Bench actors get zero XP. Membership is checked by object identity.
        $gameActors._data[id]=copy;
        try{
            for(const m of [1,3]){
                cfg.expmult=m;
                const start=copy.currentExp();copy.gainExp(7);gains.push(copy.currentExp()-start);
            }
        }finally{$gameActors._data[id]=a}
        result.stats.experience=gains;
        check('xp x3',gains[0]>0&&gains[1]===gains[0]*3,gains);
        if(a.isMaxLevel()){
            const base=a.currentExp();a.gainExp(7);check('xp cap',base===a.currentExp());
        }
        const it=$dataItems[1];cfg.infitem=true;const startN=p.numItems(it);
        p.consumeItem(it);check('infitem',p.numItems(it)===startN);
        cfg.infitem=false;p.consumeItem(it);check('infitem off',p.numItems(it)===startN-1);
    });
    await test('movement',()=>{
        cfg.movespeed=0;let base=$gamePlayer.realMoveSpeed();cfg.movespeed=1;
        check('move +1',$gamePlayer.realMoveSpeed()===base+1);
        cfg.through=cfg.noencounter=cfg.dash=true;
        check('walk',$gamePlayer.isThrough()&&$gamePlayer.isMapPassable(0,0,2));
        check('dash',$gamePlayer.isDashButtonPressed());check('encounter',!$gamePlayer.canEncounter()&&!$gamePlayer.executeEncounter());
    });
    await test('combat',()=>{
        const s=$dataSkills[9],target=new Game_Enemy(1,0,0),ac=new Game_Action(a);
        ac.setAttack();cfg.surehit=cfg.alwayscrit=cfg.onehit=true;
        check('hit',ac.itemHit(target)===1&&ac.itemEva(target)===0);
        check('crit',ac.item().damage.critical&&ac.itemCri(target)===1);
        let damage=ac.makeDamageValue(target,false);
        check('onehit',damage>=target.hp,[damage,target.hp]);
        const orig=a.hp;cfg.invincible=true;a.gainHp(-1);
        check('invincible',a.hp===orig);
        cfg.invincible=false;a.gainHp(-1);check('invincible off',a.hp===orig-1);
        cfg.noskill=true;
        check('cost',a.skillMpCost(s)===0&&a.skillTpCost(s)===0&&a.skillHpCost(s)===0&&a.cooldown(s.id)===0);
    });
    await test('timers',async()=>{
        cfg.lockhp=cfg.lockmp=cfg.locktp=true;cfg.lockhpval=300;cfg.lockmpval=50;cfg.locktpval=35;
        await pause(600);
        check('locks',a.hp===300&&a.mp===50&&a.tp===35,[a.hp,a.mp,a.tp]);
        cfg.lockhpmax=true;await pause(480);
        check('maxhp',a.hp===a.mhp,[a.hp,a.mhp]);
        let speed=[], ticks=0;
        const step=SceneManager.updateScene;
        SceneManager.updateScene=function(){ticks++;return step.apply(this,arguments)};
        try{
            for(let v of [1,2,4]){cfg.gamespeed=v;await pause(170);let t=performance.now(),n=ticks;await pause(850);speed.push((ticks-n)*1000/(performance.now()-t))}
        }finally{SceneManager.updateScene=step}
        result.stats.speed=speed;
        check('game speed',speed[1]>1.45*speed[0]&&speed[2]>2.75*speed[0],speed);
    });
    result.scene=SceneManager._scene.constructor.name;result.stopped=!!SceneManager._stopped;
    return result;
})()
