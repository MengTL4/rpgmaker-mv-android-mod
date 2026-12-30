// Test time-of-read semantics separately from the real device pixel checks.
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path'),assert=require('node:assert/strict');
const read=n=>fs.readFileSync(path.join(process.argv[2],'js/plugins',n+'.js'),'utf8');
const krz=read('krz_state_re'),core=read('YEP_EquipCore');
const code=fs.readFileSync(path.join(__dirname,'../../mod/www/mod/perf525-paint.js'),'utf8');
function extract(source,name){
    const i=source.indexOf(name+' = function');
    assert(i>=0,name);
    return source.slice(i,source.indexOf('\n};',i)+3);
}
vm.runInNewContext(`
    var window=globalThis,krz={restate:{}},Star={Warehouse:{}};
    const SceneManager={_scene:{}},$gameParty={inBattle:()=>false};
    function Game_Actor(){this.values=[120,85,7,0,0,5,6,7];this.rate=0.5;this.tp=70;this.items=[]}
    const a=Game_Actor.prototype;
    const counts=[0,0,0];
    krz.restate.Game_Actor_param=function(i){/* AMchange _Game_Actor_param.call */counts[0]++;return this.values[i]};
    krz.restate.Game_Actor_sparam=function(i){/* GT.ESCore.Game_Actor_sparam.call */counts[1]++;return this.rate};
    ${extract(krz,'Game_Actor.prototype.param')}
    ${extract(krz,'Game_Actor.prototype.sparam')}
    ${extract(core,'Game_Actor.prototype.evalParamPlus')}
    ${extract(core,'Game_Actor.prototype.customParamPlus')}
    Star.Warehouse.Game_Actor_prototype_param=a.param;
    a.equips=function(){return this.items.slice()};
    a.maxTp=function(){/* readingTP limit.apply */counts[2]++;return this.tp};
    function Window_StatCompare(){}
    const p=Window_StatCompare.prototype;
    p.refresh=function(){/* active=new Map() refresh.apply */this.drawItem(0,0,0)};
    p.drawItem=function(x,y,i){/* this.drawCurrentParam */
        this.drawNewParam(i); this.drawParamDifference(i)
    };
    p.drawNewParam=function(paramId){
        const before=this._actor.param(paramId),next=this._tempActor.param(paramId);
        this.checked=[before,next];
        if(!Number.isFinite(next))this._tempActor.values[paramId]=22;
    };
    p.drawParamDifference=function(paramId){
        this.checked.push(this._actor.param(paramId),this._tempActor.param(paramId));
    };
    function Scene_Skill(){}
    function Window_SkillList(actor){this._actor=actor;this._data=[{},{}];this.result=[]}
    const s=Window_SkillList.prototype;
    s.topIndex=()=>0;s.maxPageItems=s.maxItems=()=>2;
    s.drawAllItems=function(){
        const start=this.topIndex();
        for(let i=0;i<this.maxPageItems();i++){
            const index=start+i;
            this.drawItem(index);
        }
    };
    s.drawItem=function(i){/* this.isEnabled(skill) this.drawSkillCost(skill */
        const actor=this._actor;
        this.result.push([actor.param(0),actor.param(1),actor.sparam(4),actor.maxTp()]);
        if(!i && this.change)this.change();
    };
    s.drawSkillCost=function(){/* this._actor.cooldown(skill.id) Yanfly.SCD.Window_SkillList_drawCost */};
    const actor=new Game_Actor(),temp=new Game_Actor();
    const win=new Window_SkillList(actor),panel=new Window_StatCompare();
    panel._actor=actor;panel._tempActor=temp;
    ${code}
    assert.deepEqual(PA525Paint.installed,['compare','skills']);
    SceneManager._scene=new Scene_Skill();
    win.drawAllItems();
    assert.deepEqual(counts,[2,1,1]);
    assert.deepEqual(actor._ParamCache2,[120,85]);
    assert.equal(actor.need_refresh_param[0],0);
    assert.equal(actor._sparamCache2[4],0.5);
    actor.values[0]=0;actor.rate=0;actor.tp=0;
    win.drawAllItems();assert.deepEqual(win.result.at(-1),[0,85,0,0]);
    assert.deepEqual(counts,[4,2,2]);
    win.change=()=>{actor.values[0]+=5;actor.tp+=1;actor.rate+=1};
    const guard=()=>{
        const hp=actor.values[0],tp=actor.tp,rate=actor.rate;
        win.drawAllItems();
        assert.deepEqual(win.result.at(-1),[hp+5,85,rate+1,tp+1]);
    };
    for(const key of ['hpCostEval','mpCostEval','tpCostEval','requireEval','costShowEval','costdisplayEval',
        'customCostText','useItemCost','useArmorCost','useWeaponCost']){
        win._data[1]={[key]:key.startsWith('use')?[[1,1,'']]: 'dynamic'};
        guard();
    }
    win._data[1]={}; actor.items=[{parameterEval:'dynamic'}];guard();
    actor.items=[];SceneManager._scene={};guard();
    SceneManager._scene=new Scene_Skill();
    const nested=new Window_SkillList(temp);
    win.change=()=>nested.drawAllItems();
    win.drawAllItems();
    assert.deepEqual(win.result.at(-2),win.result.at(-1));
    assert.equal(nested.result[0][0],120);
    win.change=()=>{throw Error('script')};
    assert.throws(()=>win.drawAllItems(),/script/);
    actor.values[0]=44;assert.equal(actor.param(0),44);
    panel.refresh();assert.deepEqual(panel.checked,[44,120,44,120]);
    temp.values[0]=NaN;panel.refresh();assert.deepEqual(panel.checked,[44,NaN,44,22]);
    actor.values[0]=0;temp.values[0]=0;panel.refresh();
    assert.deepEqual(panel.checked,[0,0,0,0]);
    assert.equal(actor._ParamCache2[0],0);
    assert.equal(PA525Paint.live,10);
`,{assert});
console.log('Skill page, nested draws, exceptions, custom costs, equipment eval, NaN and krz writes passed');
