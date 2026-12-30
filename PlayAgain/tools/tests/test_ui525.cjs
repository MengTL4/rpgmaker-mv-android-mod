// Run in Node against the 5.2.5 APK's extracted www tree. No player data needed.
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const root=process.argv[2];
const read=p=>fs.readFileSync(path.join(root,p),'utf8').replace(/\r/g,'');
const fn=(file,name)=>{
    const body=read('js/'+file+'.js').split(name+' = function')[1];
    assert(body,name);
    return 'function'+body.split('\n};')[0]+'\n}';
};
const opt=read('mod/perf525-ui.js');
function run(fast) {
    const c=vm.createContext({}); c.window=c;
    vm.runInContext(`
    function Game_Actor(){}
    function Scene_Map(){}
    function Scene_Shop(){}
    function Game_Party(){}
    function Window_ShopSell(){}
    function Window_EquipItem(){}
    function Window_SavefileList(){}
    function Bitmap(){}
    const SceneManager={_scene:new Scene_Map(),goto(){}};
    var Star={}, DataManager={
        isIndependent:x=>!!x.independent,isItem:x=>x?.type==='item',
        isWeapon:x=>x?.type==='weapon',isArmor:x=>x?.type==='armor'
    };
    Array.prototype.contains=Array.prototype.includes;
    const Yanfly={Item:{},Equip:{}};
    const P=Game_Actor.prototype;
    P.equips=function(){reads++;return this.worn.slice()};
    P.weapons=${fn('rpg_objects','Game_Actor.prototype.weapons')};
    P.armors=${fn('rpg_objects','Game_Actor.prototype.armors')};
    P.hasBaseItem=${fn('plugins/YEP_ItemCore','Game_Actor.prototype.hasBaseItem')};
    Yanfly.Item.Game_Actor_hasWeapon=${fn('rpg_objects','Game_Actor.prototype.hasWeapon')};
    Yanfly.Item.Game_Actor_hasArmor=${fn('rpg_objects','Game_Actor.prototype.hasArmor')};
    P.hasWeapon=${fn('plugins/YEP_ItemCore','Game_Actor.prototype.hasWeapon')};
    P.hasArmor=${fn('plugins/YEP_ItemCore','Game_Actor.prototype.hasArmor')};
    Scene_Shop.prototype.OnekeyWPSell=${fn('plugins/Star_ShopOnekey','Scene_Shop.prototype.OnekeyWPSell')};
    Scene_Shop.prototype.OnekeySellDe=function(){};
    Scene_Shop.prototype.doSell=function(n){
        const o=this._item;counts.set(o,counts.get(o)-n);sales.push([o.type,o.id,n]);
        if(sales.length===1)team[1].worn.push($dataArmors[13]);
    };
    let reads=0,counts=new Map(),sales=[],team=[new Game_Actor(),new Game_Actor()];
    const $gameParty={members:()=>team,numItems:o=>counts.get(o)||0,_actors:[1,2],_battleMembers:[1,2]};
    const $gameActors={_data:[null,...team],actor:id=>team[id-1]};
    Game_Party.prototype.checkItemIsEquipped=${fn('plugins/YEP_ItemCore','Game_Party.prototype.checkItemIsEquipped')};
    Game_Party.prototype.numIndependentItems=${read('js/plugins/hc.js').split('Game_Party.prototype.numIndependentItems = ')[1].split('\n\t}')[0]+'\n}'};
    Game_Party.prototype.armors=()=>extras;
    var DreamX={RandomPrefixSuffix:{DataManager_isWeapon:${fn('rpg_managers','DataManager.isWeapon')}}};
    Window_ShopSell.prototype.makeItemList=function(){
        return extras.map(item=>DataManager.isEquip(item));
    };
    DataManager.isEquip=item=>DreamX.RandomPrefixSuffix.DataManager_isWeapon(item)||DataManager.isArmor(item);
    const $dataActors=[null,{note:''},{note:''}],skills=[null,{id:1,meta:{},note:''},
        {id:2,meta:{Share:'ShareSkill'},note:''},{id:3,meta:{Share:'ShareSkill'},note:''}];
    P.learnSkill=function(id){if(!this.ids.includes(id))this.ids.push(id)};
    P.forgetSkill=function(id){this.ids=this.ids.filter(x=>x!==id)};
    P.addedSkills=function(){return []};
    P.skills=function(){return this.ids.concat(this.addedSkills()).map(id=>skills[id])};
    const make=type=>Array.from({length:60},(_,id)=>{
        const obj={id,type,independent:id%5!==0,name:id%7?'normal':'[锁定]',price:id%9,meta:{quality:id%3},note:''};
        counts.set(obj,id%4);return obj;
    });
    const $dataWeapons=make('weapon'),$dataArmors=make('armor');
    const base={type:'armor',id:34,independent:true};
    const extras=Array.from({length:1000},(_,i)=>({id:2000+i,baseItemId:i%3===0?34:10,type:'armor'}));
    const probe=new Game_Party();
    team.forEach((a,i)=>{a._actorId=i+1;a.worn=[null,$dataArmors[i+2],$dataWeapons[i+3]];a.ids=[1,2,3]});
    $dataArmors[3].baseItemId=25;$dataWeapons[4].baseItemId=23;
    $dataArmors[2].note='<ShareSkill:2>';
    const shop=new Scene_Shop();
    shop._goldWindow=shop._statusWindow={refresh(){}};
    `,c);
    vm.runInContext(read('js/plugins/Star_SkilsShare.js'),c);
    if(fast) vm.runInContext(opt,c);
    const result=vm.runInContext(`
    SceneManager.goto(Scene_Map);
    const shares=[team.map(a=>a.ids.slice())];
    $dataArmors[2].note='';
    SceneManager.goto(Scene_Map);shares.push(team.map(a=>a.ids.slice()));
    for (let i=0;i<3;++i)shop.OnekeyWPSell(i);
    const owned=[probe.numIndependentItems(base)];
    team[1].worn.push(extras[12]);owned.push(probe.numIndependentItems(base));
    team[1].worn.pop();owned.push(probe.numIndependentItems(base));
    const win=new Window_ShopSell();
    extras.push($dataWeapons[0]);
    const filtered=[win.makeItemList().filter(Boolean).length];
    $dataWeapons.shift();filtered.push(win.makeItemList().filter(Boolean).length);
    JSON.stringify({shares,sales,owned,filtered,items:Array.from(counts.values()),reads,installed:window.PA525UI?.installed});
    `,c);
    return JSON.parse(result);
}
const base=run(false), test=run(true);
for(const k of ['shares','sales','items','owned','filtered'])assert.deepEqual(test[k],base[k]);
assert.deepEqual(test.owned,[334,333,334]);
assert.deepEqual(test.filtered,[1001,1000]);
assert(test.installed.includes('ownedCount')&&test.installed.includes('shopFilter'));
assert(test.installed.includes('bulkSale')&&test.installed.includes('sharedSkills'));
assert(test.sales.length>0&&test.reads<base.reads);
console.log('identical sales, inventory and skill changes',test.sales.length,base.reads,test.reads);
