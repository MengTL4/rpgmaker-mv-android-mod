// Limit read-only lookups in Star_SkilsShare to the scope of one actor.
// Keep the plugin's original i++, learn/forget order and BreakTF behaviour.
const fs=require('node:fs'),crypto=require('node:crypto');
const member='$gameActors.actor($gameParty._battleMembers[a])';
function patch(source,baseline=false){
    const edits=[];
    for(const [method,local] of [['skills','rows525'],['equips','worn525']]){
        const get=member+'.'+method+'()';
        edits.push(['for(var i=0;i<'+get+'.length;i++){',
            'for(var i=0, '+local+'='+get+';i<'+local+'.length;i++){']);
        edits.push([get+'[i]',local+'[i]']);
    }
    // Re-fetch after every branch that can change the list. Do not
    // snapshot across different actors, calls or scene construction.
    const skillEnd='          };\n          // BreakTF = false;';
    const next='\t\t\t\t  match = re.exec(ActEq.note);';
    edits.push([skillEnd,'            rows525='+member+'.skills();\n'+skillEnd]);
    edits.push([next,'\t\t\t\t  worn525='+member+'.equips();\n'+next]);
    let raw=source;
    for(const [from,to] of edits)raw=raw.replaceAll(to,from);
    if(crypto.createHash('sha256').update(raw).digest('hex')!=='85c9929e26a9c29e7a89197e5b8e1cc26f64f80890fe6a21504c3da87863a3dd')
        throw Error('Unexpected Star_SkilsShare version');
    if(baseline)return raw;
    let nextSource=raw;
    for(const [from,to] of edits){
        if(!nextSource.includes(from))throw Error('Missing share loop');
        nextSource=nextSource.replaceAll(from,to);
    }
    return nextSource;
}
module.exports=patch;
if(require.main===module){
    const file=process.argv[2],data=patch(fs.readFileSync(file==='-'?0:file,'utf8'),process.argv.includes('--baseline'));
    if(file==='-')process.stdout.write(data);
    else fs.writeFileSync(file,data);
}
