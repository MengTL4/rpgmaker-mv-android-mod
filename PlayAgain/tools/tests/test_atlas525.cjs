// Run the APK's actual Pack -> YEP -> krz wrappers in plugin order.
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path'),assert=require('node:assert/strict');
function block(file,from,to){
    const raw=fs.readFileSync(path.join(process.argv[2],'js/plugins',file+'.js'),'utf8').replace(/\r/g,'');
    const a=raw.indexOf(from),b=raw.indexOf(to,a);
    assert(a>=0 && b>a,file);
    return raw.slice(a,b);
}
const pack=block('Pack','const _Sprite_StateIcon_updateFrame','const _Game_Party_items');
const yep=block('YEP_BuffsStatesCore','Yanfly.BSC.Sprite_StateIcon_updateFrame =','Sprite_StateIcon.prototype.updateTurnAndCounter =');
const krz=block('krz_iconsetimprove','krz.iconset.updateframe =','if(Imported.MOG_BattleHud)');
const patch=fs.readFileSync(path.join(__dirname,'../../mod/www/mod/perf525-atlas.js'),'utf8');
const w=vm.createContext({SceneManager:{_scene:{}},krz:{iconset:{}},Yanfly:{BSC:{}}});
vm.runInContext(`
    var window=this;
    function Sprite_StateIcon(){}
    Sprite_StateIcon._iconWidth=Sprite_StateIcon._iconHeight=32;
    Sprite_StateIcon.prototype.updateFrame=function(){this.fallbacks++};
    ${pack}
    ${yep}
    ${krz}
    ${patch}
`,w);
assert.equal(w.PA525Atlas.installed,true);
let tested=0;
for(const alias of [false,true])for(const split of [true,false]){
    w.krz.iconset.loadsmallicon=split;
    const icon=new w.Sprite_StateIcon();
    let copies=0,clears=0,counters=0,frame;
    Object.assign(icon,{_aliasBitmap:alias,_turnCounterSprite:{},_iconindex2:-1,
        bitmap:{clear(){clears++},blt(){copies++}},fallbacks:0,
        setFrame(...a){frame=a},updateTurnAndCounter(){counters++}});
    for(let i=1;i<=4;i++)icon['bitmap'+i]={clear(){throw Error('atlas cleared')},blt(){throw Error('atlas modified')}};
    for(let i=0;i<6400;i++){
        const id=i*1703%6400;
        icon._iconIndex=id;
        icon.updateFrame();
        assert.deepEqual(frame,[id%16*32,Math.floor(id/16)%(split?100:500)*32,32,32]);
        if(split)assert.equal(icon.bitmap,icon['bitmap'+(Math.floor(id/1600)+1)]);
        tested++;
    }
    assert.equal(counters,6400);
    assert.equal(icon.fallbacks,alias?0:6400);
    assert.equal(copies,alias && !split?6400:0);
    assert.equal(clears,copies);
}
assert.equal(w.PA525Atlas.protected,6400);
console.log(tested,'state-icon rectangles, overlay calls, non-aliased and unsplit fallback checks passed');
