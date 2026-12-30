// Only MV's missing alignment. Spelling out 'left' or 'start' would change
// output on a canvas with inherited alignment or a right-to-left direction.
const fs=require('node:fs'),crypto=require('node:crypto');
function patch(input,baseline=false){
    const line='        context.textAlign = align;';
    const guarded='        if (align !== undefined) context.textAlign = align;';
    const raw=input.replace(guarded,line);
    if(crypto.createHash('sha256').update(raw).digest('hex')!=='2cd0ee745cfa69875de23b3f4c26841b5c997297c94b378abda6e4535a218a69' ||
        raw.split(line).length!==2)throw Error('Expected Android 5.2.5 rpg_core.js');
    return baseline?raw:raw.replace(line,guarded);
}
module.exports=patch;
if(require.main===module){
    const file=process.argv[2],data=patch(fs.readFileSync(file==='-'?0:file,'utf8'),process.argv.includes('--baseline'));
    if(file==='-')process.stdout.write(data);
    else fs.writeFileSync(file,data);
}
