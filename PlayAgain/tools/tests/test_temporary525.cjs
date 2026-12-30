// Verify that the pet hook is skipped only for a discarded roster.
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path'),assert=require('node:assert/strict');
const read=f=>fs.readFileSync(path.join(process.argv[2],f),'utf8').replace(/\r/g,'');
const script=read('mod/perf525-save.js'),pet=read('js/plugins/Star_PetSystem.js');
const yep=read('js/plugins/YEP_PartySystem.js');
function extract(src,marker){
    const i=src.indexOf(marker+' = function');
    assert(i>0,marker);
    return src.slice(i,src.indexOf('\n}',i)+2)+';';
}
const method='Game_Party.prototype.initializeBattleMembers';
vm.runInNewContext(`
const stats={},w=globalThis;
var Star={PetSystem:{}},DataManager={};
function Game_Party(){this._actors=[]}
function Game_Actors(){}
function Game_Player(){}
let $gameParty=new Game_Party(),$gameActors=new Game_Actors(),calls=0,refreshes=0;
const $gamePlayer={refresh(){refreshes++}};
$gameParty.GTWar={};
Game_Party.prototype.maxBattleMembers=()=>4;
${extract(yep,method)}
Star.PetSystem.Game_Party_prototype_initializeBattleMembers=Game_Party.prototype.initializeBattleMembers;
${extract(pet,method)}
${extract(pet,'Star.PetSystem.TeamALearn')}
${extract(pet,'Star.PetSystem.TeamAForget')}
let confirming=null,temp,fail=false;
DataManager.createGameObjects=function(){
    $gameActors=new Game_Actors();
    temp=new Game_Party();
    temp.initializeBattleMembers();
    if(fail)throw Error('test');
    temp.initializeBattleMembers();
};
${script.slice(script.indexOf('    function installTemporaryParty'),script.indexOf('    function installPrepare'))}
installTemporaryParty();
Star.PetSystem.TeamALearn=Star.PetSystem.TeamAForget=()=>calls++;
DataManager.createGameObjects();
assert.equal(calls,4);
const ready={party:new Game_Party(),actors:new Game_Actors(),player:new Game_Player()};
confirming={verified:false,ready};
DataManager.createGameObjects();
assert.equal(calls,8);
confirming.verified=true;DataManager.createGameObjects();
assert.equal(stats.temporary,2);
assert.equal(calls,8);assert.equal(refreshes,4);
assert.equal(temp._battleMembers.join(','),'0,0,0,0');
fail=true;assert.throws(()=>DataManager.createGameObjects(),/test/);
temp.initializeBattleMembers();
assert.equal(calls,10);
confirming.ready=null;fail=false;DataManager.createGameObjects();
assert.equal(calls,14);
`,{assert});
console.log('Normal party, verified reload, stale file, incomplete graph and exception cleanup passed');
