// Offline check against the APK's actual Bitmap.drawText and the reversible edit.
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const assert=require('node:assert/strict'),patch=require('../patch/align525.cjs');
const source=fs.readFileSync(path.join(process.argv[2],'js/rpg_core.js'),'utf8');
const original=patch(source,true);
assert.notEqual(original,source);
assert.equal(patch(original),source);
assert.equal(patch(source),source);
assert.throws(()=>patch(source+' '));
function draw(text){
    const start=text.indexOf('Bitmap.prototype.drawText = function');
    const end=text.indexOf('\n};',start);
    assert(start>=0 && end>start);
    return vm.runInNewContext('function Bitmap(){};'+text.slice(start,end+3)+'Bitmap.prototype.drawText');
}
const before=draw(original),after=draw(source);
function record(fn,start,align,line){
    const calls=[];
    let mode=start,invalid=0;
    const c={globalAlpha:.6,save(){calls.push('save')},restore(){calls.push('restore')},
        set textAlign(v){
            if(['left','right','center','end','start'].includes(v))mode=v;
            else invalid++;
        }};
    const b={_context:c,fontSize:18,_makeFontNameText(){return '18px GameFont'},
        _drawTextOutline(...args){calls.push([mode,c.globalAlpha,...args])},
        _drawTextBody(...args){calls.push([mode,c.globalAlpha,...args])},
        _setDirty(){calls.push('dirty')}};
    fn.call(b,line,7,10,85,32,align);
    return {calls,invalid};
}
let cases=0;
for(const start of ['left','right','start','end','center']){
    for(const align of ['left','right','start','end','center',undefined,null,'bad','']){
        for(const line of ['说明',0,'',undefined]){
            const a=record(before,start,align,line),b=record(after,start,align,line);
            assert.deepEqual(a.calls,b.calls);
            assert.equal(a.invalid-b.invalid,Number(align===undefined && line!==undefined));
            cases++;
        }
    }
}
console.log(cases,'text placement, paint opacity and fallback comparisons passed');
