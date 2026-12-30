// Test with the real MV codec. Compare graph identity, original-format bytes,
// old-save normalization, cycles, sparse arrays, aliases and fallback.
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const core=fs.readFileSync(path.join(process.argv[2],'js/rpg_core.js'),'utf8');
const mod=fs.readFileSync(path.join(__dirname,'../../mod/www/mod/perf525-save.js'),'utf8');
const ctx=vm.createContext({assert}),run=s=>vm.runInContext(s,ctx);
const end=core.indexOf('\n};',core.indexOf('JsonEx._resetPrototype = function'));
run('var window=globalThis;'+core.slice(core.indexOf('function JsonEx()'),end+3));
run('const encode=JsonEx.stringify.bind(JsonEx),decode=JsonEx.parse.bind(JsonEx);');
const yep=fs.readFileSync(path.join(process.argv[2],'js/plugins/YEP_SaveCore.js'),'utf8').replace(/\r/g,'');
const pos=yep.indexOf('Window_SaveInfo.prototype.drawContents = function');
assert(pos>0);
run('function Window_SaveInfo(){};'+yep.slice(pos,yep.indexOf('\n};',pos)+3));
run(`
function Game_Variables(){} function Game_System(){} function Game_Map(){}
function Game_Player(){} function Game_Actors(){}
for(const method of ['drawPartyGraphics','drawPartyNames','drawPartyLevels','drawColumnData']){
    Window_SaveInfo.prototype[method]=function(y){
        assert.equal(y,this.steps.length);
        this.steps.push(method);
        return y+1;
    };
}
`);
run(mod);
run(String.raw`
function Game_Actor(){}
function Game_Party(){}
for(let i=0;i<10;i++){
    const p=new Game_Party(),a=new Game_Actor(),arr=[a,p,undefined,,null,'装备','😀'];
    const root={system:{},party:p,actors:[a],map:{},player:{},weapons:[arr],armors:[]};
    root.system.bytes=new Uint8Array([0,i,254,255]);
    root.system.copy=root.system.bytes;
    p.leader=a;p.partner=a;p.items=arr;a.party=p;a.group=arr;
    for(let j=0;j<i*6+10;j++){
        const obj={a,p,ref:arr,number:Math.random(),j,text:'防'.repeat(64000),ok:true,value:undefined};
        root.armors.push(obj);
    }
    root.map.root=root;root.map.p=p;root.armors.push(root.armors);
    const raw=encode(root),after=JsonEx.stringify(root);
    assert(raw===after,'byte mismatch');
    assert(!('@c' in a) && p.items===arr && arr[0]===a);
    const one=JsonEx.parse(raw),two=decode(after);
    assert(encode(one)===encode(two),'cross-version read differs');
    assert(one.map.root===one && one.party.items===one.weapons[0]);
    assert(one.party.leader===one.actors[0] && one.party.leader.party===one.party);
    assert(one.party instanceof Game_Party && one.party.leader instanceof Game_Actor);
    assert(one.system.bytes!==one.system.copy);
    assert.deepEqual(one.system.bytes,two.system.bytes);
    assert(one.armors.at(-1)===one.armors);
}
assert.equal(PA525Save.encoded,10);
assert.equal(PA525Save.decoded,10);
assert.equal(PA525Save.fallback,0);
const unusual={system:{},party:{},actors:[],map:{},player:{},armors:[],weapons:[],date:new Date(1234)};
assert.equal(JsonEx.stringify(unusual),encode(unusual));
assert.equal(PA525Save.fallback,1);
const other={system:{data:'x'.repeat(540000)},party:{},actors:[],map:{},player:{},armors:[],weapons:[],x:{}};
other.y=other.x;
const imported=JSON.parse(encode(other));
[imported.x,imported.y]=[imported.y,imported.x];
const fromDisk=JSON.stringify(imported),forward=JsonEx.parse(fromDisk);
assert.equal(PA525Save.fallback,2);
assert(forward.x===forward.y && forward.x && encode(forward)===encode(decode(fromDisk)));
// 5.2.5 resets _id to 1 inside every stringify and increments depth twice.
const views={...other, x:new Float32Array([0,NaN,-Infinity,3.125]), y:new Uint8Array(0)};
views.z=views.x;
for(let repeat=0;repeat<3;repeat++){
    const raw=encode(views),nextId=JsonEx._id;
    assert(JsonEx.stringify(views)===raw && JsonEx._id===nextId);
    const copy=JsonEx.parse(raw);
    assert.deepEqual(copy,decode(raw));assert.notEqual(copy.x,copy.z);
}
assert.equal(PA525Save.fallback,2);
const deep=n=>{
    const root={system:{},party:{},actors:[],map:{},player:{},armors:[],weapons:[]};
    let node=root;
    for(let i=0;i<n;i++)node=node.next={};
    node.last=1;
    return root;
};
assert(JsonEx.stringify(deep(48))===encode(deep(48)));
assert.throws(()=>encode(deep(49)),/too deep/);
assert.throws(()=>JsonEx.stringify(deep(49)),/too deep/);
assert.equal(PA525Save.fallback,3);
const large={system:{},actors:[],party:new Game_Party(),player:{},map:{},armors:[],weapons:[]};
const shared={code:0,n:-0};
for(let i=0;i<480;i++){
    const name='名"\u0000\n\\😀'+String.fromCharCode(0xd800);
    const row={id:i,name,meta:shared,params:[i,shared,,null],bad:Infinity,
        text:name.repeat(75),next:undefined,enabled:!!(i%2),value:i%3?NaN:-0,
        data:new Uint8Array([10,5]),missing:null,[name]:false};
    row.parent=large;
    row.self=row;
    large.armors.push(row);
    large.weapons.push(i%4===0?row:{id:i,'8':1,'5':2});
}
delete large.armors[41];
large.armors.push(null,0,'{a}',undefined,true,[shared],new Game_Actor());
large.extra={bag:large.armors};
for(let n=0;n<2;n++){
    const before=PA525Save.rows,falls=PA525Save.fallback;
    const raw=encode(large),next=JsonEx._id;
    assert.equal(JsonEx.stringify(large)===raw,true);
    assert.equal(JsonEx._id,next);
    assert(PA525Save.rows-before>=479);
    assert.equal(PA525Save.fallback,falls);
    const copy=JsonEx.parse(raw);
    assert.strictEqual(copy.armors[0],copy.weapons[0]);
    assert.strictEqual(copy.armors[0].self,copy.armors[0]);
    assert.strictEqual(copy.armors[0].parent,copy);
    assert.strictEqual(copy.extra.bag,copy.armors);
    assert.equal(encode(copy)===encode(decode(raw)),true);
    large.armors[0].name+='changed';
    shared.code++;
}
const standalone={...large,armors:[...large.armors],weapons:[...large.weapons]};
standalone.armors[1]=new Date(0);
assert.equal(JsonEx.stringify(standalone)===encode(standalone),true);
const file={system:new Game_System(),screen:{},timer:{},switches:{},variables:new Game_Variables(),
    selfSwitches:{},actors:new Game_Actors(),party:new Game_Party(),map:new Game_Map(),player:new Game_Player(),
    items:[],weapons:[],armors:[{description:'a'.repeat(1300000)}]};
file.actors.leader=new Game_Actor();
file.party.leader=file.actors.leader;
file.system.escape=',"items":{"@c":';
file.party.self=file.party;
function details(data,fast,custom=false){
    const raw=encode(data),before=PA525Save.preview;
    const win=new Window_SaveInfo();
    win.steps=[];win._saveContents=raw;
    if(custom)win.drawColumnData=function(y){Window_SaveInfo.prototype.drawColumnData.call(this,y)};
    win.drawContents(0);
    assert.equal(PA525Save.preview-before,fast?1:0);
    assert.equal(win.steps.length,4);
    const s=win._saveContents,all=JsonEx.parse(raw);
    assert(s.party===s.party.self && s.party.leader===s.actors.leader);
    assert.equal(s.system.escape,data.system.escape);
    assert.equal(all.armors.length,data.armors.length);
    assert.deepEqual(s.party,all.party);
    if(!fast)assert.deepEqual(s.armors,all.armors);
}
details(file,true);
details(file,false,true);
details({...file,armors:[]},false);
details({extra:1,...file},false);
details({...file,system:{items:[1,2]}},false);
details({...file,map:{_mapId:1}},false);
details({...file,party:Object.assign(file.party,{items:[{meta:1}]})},false);
`);
console.log('MV save graphs, forward references, typed views, repeated IDs and depth limits passed');
