// Pin to the 5.2.5 plugin and leave both original price calculations in place.
// Also works on a previously patched www tree used to build a baseline APK.
const fs=require('node:fs'),crypto=require('node:crypto');
function patch(source,baseline=false){
    const insert='\r\n      if(window.PA525Skills && PA525Skills.cost) return PA525Skills.cost(this,skill,Rev);';
    const guard='if(window.PA525Hot && !PA525Hot.mayStart(skill))return;';
    const certain='if(window.PA525Hot && !PA525Hot.mayHaveCertain(item))continue;';
    const loop='for(var i = 0;i < $dataSystem.elements.length;i++){';
    // Read the live value after the base calculation. SkillElement and
    // nested actions may have changed it since makeDamageValue started.
    const selected='for(var pa525Id=$dataSkills[Star.dsPassiveSkill.GetAction?.item()?.id]?.damage?.elementId,'+
        'pa525One=Number.isInteger(pa525Id),i=pa525One?pa525Id:0;'+
        'i>=0 && i<$dataSystem.elements.length && (!pa525One || i===pa525Id);i++){';
    const swap='if(paramId!=2 && paramId!=4)return _Game_Actor_param.call(this,paramId);';
    const gear='if(item && (item.etypeId===1 || item.etypeId===2) && !(item.params[paramId]>0))return;';
    const armor='if(ret===true)return true;/*525Armor*/';
    const weapon='if(ret!==true)/*525Weapon*/';
    const skillOnly='if(!ActionThis._item || ActionThis._item._dataClass=="skill")/*525Again*/';
    const raw=source.replaceAll(insert,'').replaceAll(guard,'').replaceAll(certain,'').replaceAll(selected,loop)
        .replace(swap,'').replace(gear,'').replace(armor,'').replaceAll(weapon,'').replaceAll(skillOnly,'');
    if(crypto.createHash('sha256').update(raw).digest('hex')!=='1c1efc4110a1c0a4a28a084cc8450a8dcdf20dcce8d5c636abd25d57bdf78cf8')
        throw Error('Unexpected dsPassiveSkill version');
    if(baseline)return raw;
    let result=raw;
    // AMchange can only swap ATK / MAT. HP and MP checks after every
    // auto-potion need the normal parameter, including every other modifier.
    const am='var AMchange = false;';
    const plus='Game_Actor.prototype.paramPlusBoost = function (paramId) {';
    const visit='this.equips().forEach(function (item) {';
    const start=result.indexOf(plus),index=result.indexOf(visit,start);
    if(result.split(am).length!==2 || start<0 || index<start || index>start+150)
        throw Error('Unexpected passive modifiers');
    // Each of the two boost callbacks requires a strictly positive item
    // parameter. For the others we need no skill scan at all.
    result=result.slice(0,index+visit.length)+gear+result.slice(index+visit.length);
    result=result.replace(am,swap+am);
    for(const kind of ['Mp','Tp']){
        const key='var Rev = _Game_BattlerBase_prototype_skill'+kind+'Cost.call(this, skill);';
        if(raw.split(key).length!==2)throw Error('Unexpected cost chain');
        result=result.replace(key,key+insert);
    }
    // Guard only the nine skill scans during battle entry. Each scan
    // still gets its current list; a previous phase can change the party.
    let count=0;
    result=result.replace(/(\.skills\(\)\.forEach\(function\(skill\) \{\s*if\(!!skill\)\{)(?=\s*var re = \/<Start)/g,
        match=>{count++;return match+guard});
    if(count!==9)throw Error('Unexpected battle start scans: '+count);
    // All eight loops compare the source element id against i. Limit only
    // the inner loop. Leave the original match, arithmetic and order intact.
    if(result.split(loop).length!==9 ||
        !result.split(loop).slice(1).every(s=>s.slice(0,420).includes('damage.elementId == i')))
        throw Error('Unexpected damage loops');
    result=result.replaceAll(loop,selected);
    const re='var re = /<SkillCertainHit: (\\d+)>/ig;';
    if(result.split(re).length!==10)throw Error('Unexpected certain hit scans');
    result=result.replaceAll(re,certain+re);
    // The two permission callbacks can only set true. Weapon bans still
    // execute afterwards, including the global passiveEWPNAll case.
    const allowed='var ret = _Game_Actor_isEquipAtypeOk.call(this, atypeId);';
    const wstart=result.indexOf('Game_Actor.prototype.isEquipWtypeOk = function');
    const wend=result.indexOf('var _Game_Actor_isEquipAtypeOk',wstart);
    const wp=result.slice(wstart,wend);
    if(wstart<0 || wend<0 || wp.split('this.iteratePassiveSkill(').length!==3 ||
        !wp.includes('RemoveWeaponS') || result.split(allowed).length!==2)throw Error('Unexpected permission tests');
    result=result.slice(0,wstart)+wp.replaceAll('this.iteratePassiveSkill(',weapon+'this.iteratePassiveSkill(')+result.slice(wend);
    result=result.replace(allowed,allowed+armor);
    // AgainUse is exclusively for skills. Preserve all atk modifiers,
    // the vanilla repeat value and the unconditional random draw for items.
    const first=result.indexOf('Game_Action.prototype.numRepeats = function');
    const last=result.indexOf('var _Game_Action_prototype_itemCri',first);
    let edits=0;
    const repeats=result.slice(first,last).replace(/this\.subject\(\)\.(?:skills|states|equips)\(\)\.forEach\(function\(item\) \{(?=\s*if\(!!item\)\{\s*var re = \/<AgainUse)/g,
        match=>{edits++;return skillOnly+match});
    if(edits!==12)throw Error('Unexpected repeat scans: '+edits);
    result=result.slice(0,first)+repeats+result.slice(last);
    return result;
}
module.exports=patch;
if(require.main===module){
    const file=process.argv[2],data=patch(fs.readFileSync(file==='-'?0:file,'utf8'),process.argv.includes('--baseline'));
    if(file==='-')process.stdout.write(data);
    else fs.writeFileSync(file,data);
}
