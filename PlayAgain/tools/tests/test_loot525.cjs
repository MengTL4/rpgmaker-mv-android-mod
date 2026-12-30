// node PlayAgain/tools/tests/test_loot525.cjs <extracted assets/www>
const fs=require('node:fs'), path=require('node:path'), vm=require('node:vm');
const assert=require('node:assert/strict');
const read=file=>fs.readFileSync(path.join(process.argv[2],file),'utf8').replace(/\r/g,'');
const data=key=>JSON.parse(read('data/'+key+'.json'));
const c=vm.createContext({assert});
c.window=c;
const run=code=>vm.runInContext(code,c);
run('function Sprite_Animation(){} function SpriteEnemyTrP(){} function Sprite_Base(){} '+
    'function Sprite(){this.anchor={}} function ScreenSprite(){} Sprite_Animation.prototype.addChild=function(){};');
const sprites=read('js/rpg_sprites.js');
for(const key of ['createCellSprites','createScreenFlashSprite','updateAllCellSprites']){
    const from=sprites.indexOf('Sprite_Animation.prototype.'+key+' =');
    assert.ok(from>0);
    run(sprites.slice(from,sprites.indexOf('\n};',from)+3));
}
const loot=read('mod/perf525-loot.js');
run("const w=window,state={copies:0,passes:0,savedCells:0,skippedRows:0};"+
    loot.slice(loot.indexOf('const has='),loot.indexOf('function warmLights()'))+';visuals()');
const animations=data('Animations'),ids=new Set();
for(const type of ['Items','Weapons','Armors']){
    for(const item of data(type).filter(Boolean)){
        for(const match of item.note.matchAll(/<dh:\s*(\d+)>/gi))ids.add(Number(match[1]));
    }
}
assert.equal(ids.size,11);
let frames=0;
function check(a,n,drop=true) {
    const s=new c.Sprite_Animation();
    s._target={parent:drop?new c.SpriteEnemyTrP():{}};
    s._animation=a;
    s.createCellSprites();
    s.createScreenFlashSprite();
    assert.equal(s._cellSprites.length,n);
    assert.equal(Boolean(s._screenFlashSprite),!drop||a.timings.some(t=>t.flashScope===2));
    for(const f of a.frames) {
        for(const cell of f.slice(n))assert.ok(!cell || cell[0]<0);
        frames++;
    }
}
for(const id of ids)check(animations[id],1);
const effectFrames=frames;
check(animations[179],16,false);
check({frames:[[[1]],[[3],[-1],[2]]],timings:[{flashScope:2}]},3);

run(`
const $dataWeapons=[null,{name:'first'}],$dataArmors=[null],$dataSkills=[null],$dataItems=[null],
    $dataActors=[], $dataClasses=[], $dataEnemies=[], $dataStates=[],system={elements:['Ice']};
var Yanfly={Param:{EleMultiRule:1},Item:{DataManager_addNewIndependentItem(){
    this.getDatabase(baseItem).push(newItem);
}}},BattleManager={},ItemManager={onCreationEval(base,item){return item.onCreationEval},
    processAugmentEffect(){}};
const sizes=[], sys=()=>DataManager.processElementNotetagsSys(system);
function scan(group){const known=new Map(),changed=group.slice(1);for(const item of changed)known.get(item);sizes.push(group.length)}
const JsonEx={maxDepth:100,makeDeepCopy(object){
    if (object)return 'fallback';
    return this.parse(this.stringify(object));
}};
const DataManager={processElementNotetagsSys(system){return [system.elements,Yanfly.Param.EleMultiRule]},
    processElementNotetags1:scan,processElementNotetags2:scan,
    registerNewItem(item){
        const newItem=JsonEx.makeDeepCopy(item);
        this.addNewIndependentItem(item, newItem);
        return newItem;
    },addNewIndependentItem(){}};
SpriteEnemyTrP.prototype.gainDropItems=function(){
    for (const item of this._enemy._treasure.item) $gameParty.gainItem(item, 1);
};
const $gameParty={gainItem(fn){fn()}};
rewards();
assert.ok(state.batch && state.cells);
const reward=(...item)=>SpriteEnemyTrP.prototype.gainDropItems.call({_enemy:{_treasure:{item}}});
const checkWeapons=()=>{sys();DataManager.processElementNotetags2($dataWeapons)};
reward(checkWeapons,checkWeapons,()=>{
    $dataWeapons.push({name:'new'});
    checkWeapons();
    DataManager.processElementNotetags2([null,{},{}]);
    system.elements[0]='Fire';checkWeapons();
    ItemManager.onCreationEval({}, {onCreationEval:'change'});checkWeapons();
});
assert.equal(sizes.join(','),'2,2,3,3,3');
const obj={wtypeId:1,nested:[{},{}]};
reward(checkWeapons,()=>{
    const copy=DataManager.registerNewItem(obj);
    assert.equal(JSON.stringify(copy),JSON.stringify(obj));
    assert.notEqual(copy.nested[0],obj.nested[0]);
    for(const nested of [[obj,obj],new Date(),{'@c':1},new Map()]) {
        assert.equal(DataManager.registerNewItem({atypeId:1,nested}),'fallback');
    }
    const cyclic={atypeId:1};cyclic.self=cyclic;
    assert.equal(DataManager.registerNewItem(cyclic),'fallback');
    ItemManager.processAugmentEffect();
    assert.equal(DataManager.registerNewItem(obj),'fallback');
});
assert.throws(()=>reward(checkWeapons,()=>{throw Error('abort')}),/abort/);
assert.equal(DataManager.registerNewItem(obj),'fallback');
assert.equal(state.copies,1);
`);
const codec=read('js/rpg_core.js');
const graph=vm.createContext({assert});
vm.runInContext(`
const w=globalThis,window=w;
${codec.slice(codec.indexOf('function JsonEx()'),codec.indexOf('\n};',codec.indexOf('JsonEx._resetPrototype = function'))+3)}
${loot.slice(loot.indexOf('const unsupported='),loot.indexOf('function previews()'))}
function Game_Actor(){}
function Game_Item(){}
for(let i=0;i<64;i++){
    const item={id:i, special:[null,undefined,,false,NaN,-0,Infinity,-Infinity,{},'装备'], extra:undefined};
    const ordinary=duplicate(item,false);
    assert.deepEqual(ordinary,JsonEx.makeDeepCopy(item));
    assert.notEqual(ordinary.special,item.special);
    const a=new Game_Actor(),e=new Game_Item();
    a._equips=[e,e,null];a._skills=Array.from({length:300},(_,j)=>j+i);
    a.cycle=a;e.parent=a;e.copy=item;a.same=item;
    const reference=JsonEx.makeDeepCopy(a),serial=JsonEx._id,clone=duplicate(a,true);
    assert.equal(JsonEx._id,serial);
    assert.deepEqual(clone,reference);
    assert(clone instanceof Game_Actor && clone._equips[0] instanceof Game_Item);
    assert.equal(clone._equips[0].parent,clone);
    assert.equal(clone._equips[0],clone._equips[1]);
    assert.equal(clone.same,clone._equips[0].copy);
    assert.notEqual(clone.same,item);
    assert.equal(duplicate(a,false),null);
}
for(const x of [new Date(),new Map(),new Float32Array(2),{'@c':2},{toJSON(){}}])
    assert.equal(duplicate({x},true),null);
`,graph);
console.log('64 MV actor graphs, 64 item trees and preview fallback passed');
run(loot.slice(loot.indexOf('function mapIcons()'),loot.indexOf('function install()')));
run(`
function Spriteset_Map(){}
Spriteset_Map.prototype.updateTreasureIcons=function(){
    if(this._treasureIcons[i]._wait[1] <= 0){
        this._treasureField.removeChild(this._treasureField[i]);
        this._treasureIcons.splice(i, 1);
    }
};
state.mapRemoved=0;
mapIcons();
const map=new Spriteset_Map(),removed=[];
const field=map._treasureField={removeChild(icon){removed.push(icon.id)}};
map.needRefreshTreasureIcons=()=>false;
map._treasureIcons=[0,1,2,3].map(id=>({id,parent:field,opacity:id===0?20:0,_wait:[0,id===3?7:0]}));
map.updateTreasureIcons();
assert.equal(removed.join(','),'1,2');
assert.equal(map._treasureIcons.map(x=>x.id).join(','),'0,3');
`);
const transition=read('mod/perf525-transition.js');
run(transition.slice(transition.indexOf('function onReturnTrip('),transition.indexOf('function install()')));
run(`
const stats={atlasHits:0}, $gameMap={mapId:()=>211};
function Scene_Map(){}
function Scene_Title(){}
function Scene_MenuBase(){}
const SceneManager={};
w.DataManager={createGameObjects(){}};
Scene_Map.prototype.stop=()=>{};
Scene_Map.prototype.launchBattle=Scene_Map.prototype.start=Scene_Title.prototype.create=()=>{};
const ImageManager={clear(){}};
class HTMLImageElement{}
const PIXI={VERSION:'4.5.4',tilemap:{TileRenderer:{prototype:{bindTextures(){return bs.texture.baseTexture !== texture.baseTexture}}}},
    Texture:class {constructor(baseTexture){this.baseTexture=baseTexture}}};
const slot={}, atlas={boundSprites:[[slot]],glTextures:[{baseTexture:{_glTextures:[{}]}}]};
const Graphics={_renderer:{gl:{isContextLost:()=>false},CONTEXT_UID:0,plugins:{tilemap:atlas}}};
installAtlas();
for(const mode of ['ok','menu','changedBlob','changedGPU','changedMap','changedBitmap','clear','load']){
    const image=Object.assign(new HTMLImageElement(),{src:'blob:initial',complete:true,naturalWidth:32,naturalHeight:32});
    const base={source:image,hasLoaded:true,width:32,height:32};
    const bitmap={_baseTexture:base,_image:image,isReady:()=>true,_url:'img/tilesets/test.png'};
    const scene=new Scene_Map(),old={...base};
    scene._spriteset={_tilemap:{bitmaps:[bitmap],lowerLayer:{}}};
    slot.texture=new PIXI.Texture(old);
    $gameMap.mapId=()=>211;
    if(mode==='menu'){
        SceneManager._nextScene=new (class extends Scene_MenuBase {})();
        scene.stop();
    }else scene.launchBattle();
    if(mode==='changedBlob')image.src='blob:reused';
    if(mode==='changedGPU')atlas.glTextures[0].baseTexture._glTextures[0]={};
    if(mode==='changedMap')$gameMap.mapId=()=>212;
    if(mode==='changedBitmap')bitmap._baseTexture={...base};
    if(mode==='clear')ImageManager.clear();
    if(mode==='load')w.DataManager.createGameObjects();
    scene.start();
    assert.equal(slot.texture.baseTexture,mode==='ok'||mode==='menu'?base:old,mode);
}
assert.equal(stats.atlasHits,2);
`);
console.log({effects:ids.size,effectFrames,checks:'layout, flash, plain trees, aliases, custom scripts, mutations, rollback, map icons, atlas reuse and invalidation'});
