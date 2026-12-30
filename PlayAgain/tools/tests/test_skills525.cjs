// node PlayAgain/tools/tests/test_skills525.cjs <5.2.5 www>
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const patchCost=require('../patch/cost525.cjs');
const src=patchCost(fs.readFileSync(path.join(process.argv[2],'js/plugins/dsPassiveSkill.js'),'utf8'),true);
const priced=patchCost(src);
assert(patchCost(priced)===priced && patchCost(priced,true)===src);
const code=fs.readFileSync(path.join(__dirname,'../../mod/www/mod/perf525-skills.js'),'utf8');
const core=fs.readFileSync(path.join(__dirname,'../../mod/www/mod/perf525.js'),'utf8');
const env=vm.createContext({assert,window:{},SceneManager:{},Game_BattlerBase:function(){}});
const run=s=>vm.runInContext(s,env);
run(code);
run('Game_BattlerBase.prototype.skillMpCost=Game_BattlerBase.prototype.skillTpCost=s=>s.price;');
run(src.slice(src.indexOf('var _Game_BattlerBase_prototype_skillMpCost'),src.indexOf('var _Game_Action_prototype_isCertainHit')));
run(`
const a=new Game_BattlerBase();
let weapon=[null,{}],state=[{},{}],skill=[{},{},{}];
a.isActor=()=>true;a.equips=()=>weapon;a.states=()=>state;a.skills=()=>skill;
const tags=['','<ConsumeReduce1: -12%>','<ConsumeReduce2: 23%>','<ConsumeReduceZj: 30%>','<ConsumeReduceMf: 11%>',
    '<consumereduceall: 20%><ConsumeReduceAll: -9%>','<ConsumeReduceAll: 135%>','<ConsumeReduceAll: -10%>'];
for(let n=0;n<2048;n++){
    let i=n;
    for(const o of [...weapon,...state,...skill])if(o){o.note=tags[i%8]+tags[(i+1)%8];i=Math.floor(i/3)}
    const s={id:1+n%2,stypeId:n%3+1,price:7*n%256};
    for(const key of ['skillMpCost','skillTpCost'])assert.equal(window.PA525Skills.cost(a,s,s.price),a[key](s));
    skill.reverse();state.reverse();
}
const actor={},patch=(o,k,m,f)=>{o[k]=f()},$dataSkills=[null,{id:1},{id:2},{id:3}];
`);
run(core.slice(core.indexOf('const snapshots='),core.indexOf('// 只替换 dsPassiveSkill')));
run(`
let extras=[1,2,3];
actor._skills=[1,2,1];actor.addedSkills=()=>extras;
for(let i=0;i<300;i++){
    actor._skills[i%5]=i%4;
    if(i%3===0)delete actor._skills[1];
    if(i%7===0)$dataSkills[2]={id:2};
    extras.reverse();
    const expected=[];
    actor._skills.concat(extras).forEach(id=>{if(!expected.includes($dataSkills[id]))expected.push($dataSkills[id])});
    actor.skills().reverse().pop();
    const out=actor.skills();
    assert.equal(expected.length,out.length);
    expected.forEach((v,j)=>assert.equal(out[j],v));
}
`);
console.log('4096 cost checks plus 300 snapshot mutations passed');
