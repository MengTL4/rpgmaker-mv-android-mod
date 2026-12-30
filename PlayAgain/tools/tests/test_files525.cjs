// Load the exact packaged scene constructor and MV's real global-index reader.
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const src=p=>fs.readFileSync(path.join(process.argv[2],p),'utf8').replace(/\r/g,'');
function method(file,name){
    const s=src(file),i=s.indexOf(name+' = function');
    assert(i>0,name);
    return s.slice(i,s.indexOf('\n};',i)+3);
}
const ui=src('mod/perf525-ui.js');
for(const custom of [false,true]){
    const c=vm.createContext({assert,custom});
    vm.runInContext(`
    const window=globalThis,w=window, state={installed:[],skipped:[]}, has=(f,...ss)=>ss.every(s=>String(f).includes(s));
    function Window_SavefileList(){}
    function Scene_File(){}
    const Scene_MenuBase=function(){};
    Scene_MenuBase.prototype.create=function(){};
    const DataManager={maxSavefiles:()=>5};
    let reads=0,exists=0,current=1;
    const StorageManager={
        load(i){assert.equal(i,0);reads++;return JSON.stringify([null,{id:1},{id:2}])},
        exists(i){exists++;return i===current}
    };
    ${method('js/rpg_managers.js','DataManager.loadGlobalInfo')}
    ${method('js/plugins/YEP_SaveCore.js','Scene_File.prototype.create')}
    if(custom){
        const f=Scene_File.prototype.create;
        Scene_File.prototype.create=function(){return f.call(this)};
    }
    const load=()=>DataManager.loadGlobalInfo()[current].id;
    const list=new Window_SavefileList();
    list.drawItem=()=>assert.equal(load(),current);
    Window_SavefileList.prototype.drawAllItems=function(){
        for(let index=0;index<5;index++)this.drawItem(index);
    };
    DataManager.loadAllSavefileImages=load;
    const scene=new Scene_File();
    scene.createListWindow=()=>list.drawAllItems();
    scene.createActionWindow=scene.createHelpWindow=scene.createInfoWindow=scene.createConfirmWindow=load;
    ${ui.slice(ui.indexOf('const scope='),ui.indexOf('// Star_SkilsShare'))}
    { ${ui.slice(ui.indexOf('const list=Window_SavefileList.prototype;'),ui.indexOf('// The tooltip plugin'))} }
    assert.equal(!!state.fileIndex,!custom);
    scene.create();
    assert.equal(reads,custom?6:1);
    assert.equal(exists,5*reads);
    current=2;assert.equal(load(),2);
    scene.createConfirmWindow=()=>{throw Error('abort')};
    assert.throws(()=>scene.create(),/abort/);
    current=1;assert.equal(load(),1);
    const n=reads;
    list.drawAllItems();assert.equal(reads,n+1);
    current=2;assert.equal(load(),2);
    `,c);
}
console.log('File-list index scope, changed slot, exception cleanup and custom constructor fallback passed');
