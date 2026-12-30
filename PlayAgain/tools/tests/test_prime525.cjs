// Use the deployed MV / Star / YEP functions with an in-memory file bridge.
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path'),assert=require('node:assert/strict');
const src=p=>fs.readFileSync(path.join(process.argv[2],'js',p+'.js'),'utf8').replace(/\r/g,'');
const ctx=vm.createContext({assert,performance,TextDecoder,atob:x=>x,console});
const run=s=>vm.runInContext(s,ctx);
const core=src('rpg_core'),yep=src('plugins/YEP_SaveCore'),star=src('plugins/Star_SaveReWrite');
function method(text,name){
    const i=text.indexOf(name+' = function');
    assert(i>=0,name);
    return text.slice(i,text.indexOf('\n};',i)+3);
}
run(`
var window=globalThis, pending=new Map(), token=0;
function setTimeout(f,ms){ pending.set(++token,{f,ms});return token }
function clearTimeout(n){pending.delete(n)}
function flush(limit=1000){
    while(pending.size && limit-->0){
        const [n,t]=pending.entries().next().value;
        if(t.ms>5000)break;
        pending.delete(n);t.f();
    }
}
function Sprite_Actor(){} function Bitmap(){} function Game_Variables(){} function Game_System(){} function Game_Map(){} function Game_Player(){}
function Game_Actors(){} function Game_Party(){} function Window_SaveInfo(){} function Scene_File(){}
function Scene_Load(){} Scene_Load.prototype=Object.create(Scene_File.prototype);
Scene_Load.prototype.constructor=Scene_Load;Scene_File.prototype.terminate=function(){};
var id=1,s=new Scene_Load(),info=s._infoWindow=new Window_SaveInfo(),SceneManager={_scene:s};
s._listWindow={index:()=>id-1};s.savefileId=()=>id;
info._valid=true;info._mode='load';info.contents={clear(){}};
for(const k of ['drawGameTitle','resetFontSettings','drawPartyGraphics','drawPartyLevels',
    'drawPartyNames','drawColumnData'])info[k]=Window_SaveInfo.prototype[k]=()=>0;
var body='',loaded=null,inflate=0,reads=0,exists=true;
var Star={JudgeFile:()=>exists,ReadFile:()=>{reads++;return body}};
var StorageManager={webStorageKey:n=>n,load(n){return this.loadFromWebStorage(n)}};
var LZString={decompressFromBase64:s=>s},pako={inflate(s){inflate++;return s}};
var DataManager={loadGame(n){const t=StorageManager.load(n);loaded=t?JsonEx.parse(t):null;return !!t}};
s.onLoadSuccess=s.onLoadFailure=()=>{};
${core.slice(core.indexOf('function JsonEx()'),core.indexOf('\n};',core.indexOf('JsonEx._resetPrototype = function'))+3)}
${method(star.slice(star.lastIndexOf('StorageManager.loadFromWebStorage = function')),'StorageManager.loadFromWebStorage')}
${['refresh','drawContents','savefileId','updateIndex'].map(k=>method(yep,'Window_SaveInfo.prototype.'+k)).join('\n')}
${method(yep,'Scene_File.prototype.performActionLoad')}
`);
for(const file of ['resources','save'])run(fs.readFileSync(path.join(__dirname,'../../mod/www/mod/perf525-'+file+'.js'),'utf8'));
run(`
const game={system:new Game_System(),screen:{},timer:{},switches:{},variables:new Game_Variables(),
    selfSwitches:{},actors:new Game_Actors(),party:new Game_Party(),map:new Game_Map(),player:new Game_Player(),
    items:[],weapons:[],armors:[],phwarehouse:{}};
game.party.self=game.party;
game.party.weapons=[{id:22}];game.party.armors=[{id:27}];
game.map.weapons={other:true};game.map.armors={other:true};
for(let i=0;i<620;i++){
    const w={id:i,note:'ab'.repeat(540)};
    const a={id:i,w,note:'装备'.repeat(1024),party:game.party,first:game.armors[0]};
    game.weapons.push(w);
    game.armors.push(a);a.self=a;
}
game.phwarehouse.end=game.armors.at(-1);
body=JsonEx.stringify(game);
const original=body;
function verify(){
    assert.equal(JsonEx.stringify(loaded)===body,true);
    assert.equal(loaded.armors[619].w===loaded.weapons[619],true);
    assert.equal(loaded.armors[619].first===loaded.armors[0],true);
    assert.equal(loaded.phwarehouse.end===loaded.armors[619],true);
}
info.refresh();flush();assert.equal(PA525Save.prepared,1);
info._saveContents.party.changed=1;
s.performActionLoad();verify();
assert.equal(PA525Save.hits,1);assert.equal(reads,2);assert.equal(PA525Resources.reused,1);
s.performActionLoad();verify();assert.equal(PA525Save.hits,1);
info.refresh();flush();body=body.replace('装备','替换');s.performActionLoad();verify();
assert.equal(PA525Save.hits,1);assert.equal(PA525Resources.reused,1);
info.refresh();flush(3);s.performActionLoad();verify();
assert.equal(PA525Save.partial,1);assert.equal(PA525Save.hits,2);assert.equal(PA525Resources.reused,2);
info.refresh();flush(3);info.updateIndex();assert.equal(pending.size,0);
info.refresh();flush();id=2;s.performActionLoad();verify();assert.equal(PA525Save.hits,2);
info.refresh();flush();exists=false;s.performActionLoad();assert.equal(loaded,null);exists=true;
info.refresh();flush();s.terminate();assert.equal(pending.size,0);
info.refresh();flush();pending.values().next().value.f();s.performActionLoad();verify();
assert.equal(PA525Save.hits,2);assert.equal(PA525Resources.reused,2);
body=original.replace(',"phwarehouse":',',"custom":');
info.refresh();flush();assert.equal(PA525Save.rejected,1);
s.performActionLoad();assert.equal(!!loaded.custom,true);
// Deliver worker messages deterministically, including late callbacks from
// a previous selection and a WebView failure while confirming.
let worker,frames=[];
window.Worker=class{
    constructor(){worker=this}
    postMessage(){}
    terminate(){this.stopped=true}
};
window.URL={createObjectURL:()=>'',revokeObjectURL(){}};
window.Blob=class{};
window.DecompressionStream=class{};
window.requestAnimationFrame=f=>frames.push(f);
s._listWindow.active=false;s._actionWindow={active:false};
body=original;
info.refresh();const old=worker;
info.updateIndex();assert.equal(old.stopped,true);
info.refresh();old.onmessage({data:body});assert(!worker.stopped);
s.performActionLoad();s.performActionLoad();assert.equal(frames.length,1);
frames.shift()();assert.equal(frames.length,1);
worker.onmessage({data:body});flush();frames.shift()();verify();
assert.equal(PA525Save.hits,3);assert.equal(PA525Save.workers,1);
info.refresh();loaded=null;s.performActionLoad();id=1;info.updateIndex();
frames.shift()();assert.equal(loaded,null);assert(worker.stopped);
info.refresh();s.performActionLoad();worker.onerror({preventDefault(){}});
flush();frames.shift()();verify();assert.equal(PA525Save.retries,1);
assert.equal(frames.length,0);assert.equal(pending.size,0);
console.log('Slot reread, replacement, cancellation, expiry, malformed layout and cyclic batch graphs passed');
`);
