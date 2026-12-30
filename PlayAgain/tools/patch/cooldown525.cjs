// YEP_X_SkillCooldowns 5.2.5. Keep the arithmetic and the sequence of skills.
// The four modifier loops only read database fields. Warmup evals still run
// before each modifier and can change the list used for the following query.
const fs=require('node:fs'),crypto=require('node:crypto');
const digest='73100c0d42da13cfa74e9f263e104036d82e7f25e933fd6b7251954ab972f662';
function patch(source,baseline=false){
    let raw=source;
    const edits=[];
    for(const [key,row] of [['equips','equip'],['states','state']]){
        const start='for (var i = 0; i < this.'+key+'().length; ++i) {';
        const next='var '+row+' = this.'+key+'()[i];';
        const list='pa525_'+key;
        edits.push([start,'for (var '+list+' = this.'+key+'(), i = 0; i < '+list+'.length; ++i) {'],
            [next,'var '+row+' = '+list+'[i];']);
    }
    for(const [old,now] of edits)raw=raw.replaceAll(now,old);
    if(crypto.createHash('sha256').update(raw).digest('hex')!==digest)
        throw Error('Unexpected YEP_X_SkillCooldowns version');
    if(baseline)return raw;
    for(const [old,now] of edits){
        if(raw.split(old).length!==5)throw Error('Unexpected modifier loops');
        raw=raw.replaceAll(old,now);
    }
    return raw;
}
module.exports=patch;
if(require.main===module){
    const file=process.argv[2],data=patch(fs.readFileSync(file==='-'?0:file,'utf8'),process.argv.includes('--baseline'));
    if(file==='-')process.stdout.write(data);
    else fs.writeFileSync(file,data);
}
