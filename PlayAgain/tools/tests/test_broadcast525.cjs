// Verify the clock-dependent schedule without running any game events.
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const read=file=>fs.readFileSync(path.join(process.argv[2],'js',file),'utf8');
const plugin=read('plugins/Star_Broadcast.js');
const start=plugin.indexOf('Star.Broadcast.isrefreshGTEveWar = function');
const end=plugin.indexOf('Star.Broadcast.isrefreshGTEveWarLoop = function',start);
assert(start>0&&end>start);
const params=vm.runInNewContext(read('plugins.js')+'\n$plugins.find(x=>x.name==="Star_Broadcast").parameters');
const b={BroadcastMin:Number(params.BroadcastMin),BroadcastComId:params.BroadcastComId,
    BroadcastDComId:params.BroadcastDComId};
assert.deepEqual([b.BroadcastMin,b.BroadcastComId,b.BroadcastDComId],[45,'505','506']);
const target={},game={$gameParty:{},$gameTemp:{reserveCommonEvent(id){target.id=id}},Star:{Broadcast:b},$:null};
let now=0;
game.Date=class extends Date{constructor(){super(2026,11,29,7,now)}};
vm.runInNewContext(plugin.slice(start,end),game);
for(let minute=0;minute<60;minute++){
    now=minute;game.$gameParty={};
    b.isrefreshGTEveWar();
    assert.equal(target.id,minute>=45&&minute<50?505:506);
    b.isrefreshGTEveWar();
    assert.equal(target.id,506);
}
console.log('Broadcast scheduling at all 60 minutes plus duplicate calls passed');
