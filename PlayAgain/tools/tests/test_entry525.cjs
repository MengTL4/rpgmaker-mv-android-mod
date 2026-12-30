// node PlayAgain/tools/tests/test_entry525.cjs <unpacked assets/www>
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const read=name=>fs.readFileSync(path.join(process.argv[2],name),'utf8');
const code=read('mod/perf525-entry.js');
const c=vm.createContext({assert});
const run=src=>vm.runInContext(src,c);
run(`
const stats={pixels:0,evicted:0,images:0}, frames=[];
let fromMap=true,ready=false,clock=0;
const requestAnimationFrame=fn=>frames.push(fn),performance={now:()=>clock};
class Scene_Title {create(){}}
class Scene_Map {}
class Scene_Battle {
    constructor(){this.log=[]}
    createSpriteset(){this.log.push('sprites')}
    createWindowLayer(){this.log.push('layer')}
    createLogWindow(){this.log.push('log')}
    create(){
        this.createSpriteset();
        this.createWindowLayer();
        this.createLogWindow();
        this.log.push('windows');
    }
    stop(){assert.ok(this.log.includes('windows'));this.log.push('stop')}
    isReady(){return ready}
}
const SceneManager={isPreviousScene:()=>fromMap};
const BattleManager={isBattleTest:()=>false},$gameTemp={hasStoredBattleSpriteset:()=>false};
const gc={count:343,run(){}},Graphics={_renderer:{textureGC:gc}};
let delayed;
const ImageManager={
    _imageCache:{_items:{}},clear(){this._imageCache._items={}},
    _generateCacheKey(path,hue){return path+':'+hue},
    loadNormalBitmap(path,hue){
        const b={width:1024,height:1024,isReady:()=>path!=='img/animations/late.png',
          addLoadListener(fn){delayed=()=>fn({...this,isReady:()=>true})},__baseTexture:{hasLoaded:true}};
        return b;
    }
};
`);
run(code.slice(code.indexOf('function stageEntry()'),code.indexOf('if(SceneManager._scene)install();')));
run(`
stageEntry();
const a=new Scene_Battle();
a.create();
assert.equal(a.log.join(),'sprites,layer,log');
assert.equal(a.isReady(),false);
frames.shift()();
assert.equal(a.isReady(),false);
assert.equal(a.log.join(),'sprites,layer,log,windows');
assert.equal(Object.hasOwn(a,'createLogWindow'),false);
frames.shift()();
assert.equal(a.isReady(),false);
ready=true;
assert.equal(a.isReady(),true);
a.stop();
const b=new Scene_Battle();
b.create();b.stop();
assert.equal(b.log.join(),'sprites,layer,log,windows,stop');
while(frames.length)frames.shift()();
fromMap=false;
const other=new Scene_Battle();other.create();
assert.equal(other.log.join(),'sprites,layer,log,windows');
assert.equal(frames.length,0);
installArt();
SceneManager._scene=a;
const get=(id,h=0)=>ImageManager.loadNormalBitmap('img/animations/'+id+'.png',h);
const first=get('first');
assert.equal(first,get('first'));
assert.notEqual(first,get('first',55));
gc.run();assert.equal(first.__baseTexture.touched,343);
for(let i=0;i<25;i++)get(i);
assert.equal(stats.pixels,18*1024*1024);
assert.ok(stats.evicted>0);
assert.notEqual(get('first'),first);
const damaged=get('lost');damaged.__baseTexture.destroyed=true;
assert.notEqual(damaged,get('lost'));
ImageManager.clear();get('late');ImageManager.clear();delayed();assert.equal(stats.pixels,0);
const keep=get('keep');clock+=46000;gc.run();
assert.equal(stats.pixels,0);
assert.notEqual(get('keep'),keep);
new Scene_Title().create();assert.equal(stats.pixels,0);
SceneManager._scene=new Scene_Map();
assert.notEqual(get('other'),get('other'));
`);
const core=read('mod/perf525.js'),plugin=read('js/plugins/dsPassiveSkill.js');
const start=plugin.indexOf('Game_Actor.prototype.SvPngFd = function');
assert.ok(start>=0);
run('function Game_Actor(){} function Sprite_Actor(){};'+plugin.slice(start,plugin.indexOf('return ret;',start)+11)+'};');
run(`
const raw=Game_Actor.prototype.SvPngFd;
Sprite_Actor.prototype.updateFrame=function(){
    return [this._actor.SvPngFd(),this._actor.SvPngFd()];
};
const patch=(obj,key,markers,make)=>obj[key]=make(obj[key]);
`);
run(core.slice(core.indexOf('let current = null;',core.indexOf('function installDrawing')),core.indexOf('const history = new WeakMap()',core.indexOf('function installDrawing'))));
run(`
const actor=new Game_Actor(), sprite=new Sprite_Actor();
sprite._actor=actor;
const values=[undefined,0,'','-1.5','size=4','x','+00',true];
const item=v=>({meta:{SvPngFd:v}});
for(const a of values)for(const b of values)for(const c of values){
    actor.equips=()=>[null,item(a)];
    actor.states=()=>[item(b)];
    actor.skills=()=>[item(c),undefined];
    const expected=raw.call(actor);
    const result=sprite.updateFrame();
    assert.equal(result[0],expected);
    assert.equal(result[1],expected);
}
`);
// Exercise the actual read scopes on both paths through MV's removal loop.
const objects=read('js/rpg_objects.js');
const release=objects.indexOf('Game_Actor.prototype.releaseUnequippableItems =');
assert.ok(release>=0);
run(objects.slice(release,objects.indexOf('\n};',release)+3));
run(`
const w=globalThis,g=Game_Actor.prototype;
const feature=(key,ok,fn)=>{assert.ok(ok,key);fn()};
class Game_Party {members(){return []}}
class Game_Item {
    constructor(data){this.value=data}
    setObject(value){this.value=value}
}
class Window_BattleSideStatus {update(){Window_BattleSideBase.prototype.update.call(this)}}
w.Window_BattleSideStatus=Window_BattleSideStatus;
g.skills=function(){const active=new Map([[this,this.equips().filter(Boolean)]]);return active.get(this)};
g.allTraits=function(){const objects=this.traitObjects();return objects.map((_,i)=>objects[i].traits)};
g.traitObjects=function(){return this.equips().filter(Boolean)};
g.canEquip=function(item){
    if(item.weapon)return this.canEquipWeapon(item);
    return this.canEquipArmor(item);
};
g.canEquipArmor=function(item){
    assert.equal(this.allTraits().length,this.equips().filter(Boolean).length);
    assert.equal(this.skills().length,this.equips().filter(Boolean).length);
    return item.valid;
};
g.equipSlots=()=>[1,2,3,4];
g.equips=function(){return this._equips.map(e=>e.value)};
g.tradeItemWithParty=function(){this.trades++};
`);
run(code.slice(code.indexOf('const has='),code.indexOf('function install()')));
run(code.slice(code.indexOf('let batch=null;'),code.indexOf('const lightweight=')));
run(`
for(const forcing of [true,false]){
    const a=new Game_Actor(),same={etypeId:1,valid:true};
    a._equips=[same,same,{etypeId:3,valid:false},{etypeId:4,valid:true}].map(o=>new Game_Item(o));
    a.trades=0;
    a.releaseUnequippableItems(forcing);
    assert.equal(a.equips().map(v=>v?.etypeId).join(),'1,,,4');
    assert.equal(a.trades,forcing?0:2);
    assert.equal(batch,null);
}
`);
console.log('Entry order, cancellation, readiness, art invalidation, removal scopes and 512 sprite scale cases passed');
