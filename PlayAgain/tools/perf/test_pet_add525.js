/* Run only in the temporary in-memory map with all slot writes disabled.
 * Leaves the new variant deployed for the separate battle test. */
(async function () {
    const api = __RMMOD_CORE.pets;
    if (!window.__petTest || !api.mapReady()) throw Error('guarded map required');
    const out = {pass: [], fail: [], stats: {}};
    const check = (name, ok, detail) => (ok ? out.pass : out.fail).push(ok ? name : [name, detail]);
    const wait = (ms=100) => new Promise(resolve => setTimeout(resolve, ms));
    const onScene = async cls => {
        for (let i = 0; i < 60; ++i) {
            if (SceneManager._scene instanceof cls && SceneManager._scene.isActive() && !SceneManager.isSceneChanging()) return SceneManager._scene;
            await wait();
        }
        throw Error('did not reach ' + cls.name);
    };
    const party = $gameParty, old = party.GTWar, size = party.Pets.length;
    const fingerprint = () => JSON.stringify(party.members().map(a=>[a._skills,a._paramPlus]));
    const initial = fingerprint(), all = api.species(), issues = [];
    const tally = {normal:0, variant:0, locked:0, randomNormal:0, randomVariant:0};
    const start = performance.now();
    for (const row of all) {
        for (const form of ['normal','variant','random']) {
            const v = api.preview(row.id, form);
            if (!row.variant && form === 'variant') {
                if (!v.error) issues.push([row.id,'lock']);
                else ++tally.locked;
                continue;
            }
            if (v.error || (form !== 'random' && v.variant !== (form==='variant')) ||
                (v.variant && !row.variant) || v.stats.length !== 14 ||
                !(v.capacity >= 1 && v.capacity <= 3) || v.skills.some(s=>!s)) {
                issues.push([row.id,form,v.error]);
                continue;
            }
            ++tally[form === 'random' ? v.variant ? 'randomVariant' : 'randomNormal' : form];
        }
    }
    out.stats.catalog = {...tally, elapsedMs: Math.round(performance.now()-start), issues: issues.slice(0,10)};
    check('all forms', !issues.length && tally.normal===395 && tally.variant===338 && tally.locked===57 &&
        tally.randomNormal+tally.randomVariant===395, out.stats.catalog);
    check('non-pet and invalid form', api.preview(0,'normal').error && api.preview(1,'bogus').error);
    const discarded = api.preview(1,'normal');
    api.discard();
    check('cancel', api.confirm(discarded.token).startsWith('warn:'));
    const animated = all.find(r => r.variant && $dataEnemies[r.id].sideviewBattler[0]);
    const stale=api.preview(animated.id,'variant');
    const art = v=>Promise.race([new Promise(resolve=>api.portrait(v.token,url=>resolve(url.startsWith('data:image/png')&&url.length>500))),wait(2500).then(()=>false)]);
    check('animated art', await art(stale));
    const view=api.preview(408,'variant');
    check('variant art', await art(view));
    check('stale reroll', stale.token && api.confirm(stale.token).startsWith('warn:'));
    check('no preview side effects', size===party.Pets.length && party.GTWar===old && initial===fingerprint());
    check('confirm once', api.confirm(view.token).startsWith('ok:') && api.confirm(view.token).startsWith('warn:') &&
        party.Pets.length===size+1 && party.GTWar===old && initial===fingerprint());
    const newPet = party.Pets[size], hue = newPet.huePlugins;
    check('matches preview', newPet.name()==='【变异】'+view.name && newPet.level===1 && hue>=100 && hue<=170 &&
        newPet.extraLSMax===view.capacity && !Object.hasOwn(newPet,'notetags') &&
        newPet._skills.map(s=>s.name).join('|')===view.skills.join('|') &&
        newPet._paramPush.every((v,i)=>(i<8 ? Number(v) : Math.round(v*100)+'%')===view.stats[i].value));
    const row=api.list()[size], team=api.catalog(row).find(s=>s.target==='全队' && !api.owned(row).includes(s.id) &&
        !s.growth && party.members().every(a=>!a.isLearnedSkill(s.id)));
    check('edit new pet', api.edit(row,team.id,true).startsWith('ok:') && api.owned(row).includes(team.id) && initial===fingerprint());
    const ordinary = api.preview(409,'random');
    check('ordinary locked species', api.confirm(ordinary.token).startsWith('ok:') &&
        !party.Pets[size+1].isElite() && party.Pets[size+1].name()==='胖头鱼');
    const backup = [party.Pets,party.GTWar];
    try {
        party.Pets=undefined; party.GTWar=null;
        const first=api.preview(38,'normal');
        check('first pet and short tag', api.confirm(first.token).startsWith('ok:') && party.Pets.length===1 &&
            !party.GTWar && party.Pets[0].name()==='英雄谷护卫' && party.Pets[0]._skills.length>0);
    } finally { [party.Pets,party.GTWar]=backup; }
    const beforeScene=api.preview(1,'normal');
    const food=$dataItems[428];
    party.gainItem(food,1);
    SceneManager.push(Scene_PetSystem);
    const scene=await onScene(Scene_PetSystem);
    check('scene guard', api.confirm(beforeScene.token).startsWith('warn:') && api.preview(1,'normal').error &&
        party.Pets.length===size+2);
    scene._indexWindow.select(size);
    await wait(450);
    scene.onEatUpOk();
    const menu=scene._UpLeveList;
    menu.refresh();
    const index=menu._data.indexOf(food);
    if (index<0) throw Error('missing food');
    menu.select(index);
    scene.onUpLeveListOk();
    scene.onUpLeveListCancel();
    check('feed to 50 with both skills',newPet.level===50 && [25,50].every(l=>api.owned(row).includes(newPet._Levelskills[l])));
    scene.onGotowarOk();
    await wait(200);
    check('deploy and share',party.GTWar===newPet && party.members().every(a=>a.isLearnedSkill(team.id)));
    scene._indexWindow.select(size);
    scene.onRestOk();
    check('rest and withdraw',!party.GTWar && party.members().every(a=>!a.isLearnedSkill(team.id)));
    scene._indexWindow.select(size);
    scene.onGotowarOk();
    scene.popScene();
    await onScene(Scene_Map);
    await wait(350);
    const copy=JsonEx.parse(JsonEx.stringify(DataManager.makeSaveContents()));
    const loaded=copy.party.Pets[size];
    check('roundtrip variant, shared skills, level, hue',loaded===copy.party.GTWar && loaded instanceof Game_Enemy &&
        loaded.isElite() && loaded.name().includes('【变异】') && loaded.level===50 && loaded.huePlugins===hue &&
        loaded._skills.some(s=>s.id===team.id) && party.members().every(a=>copy.actors.actor(a.actorId()).isLearnedSkill(team.id)));
    out.stats.deployed=[newPet.name(),newPet.level,newPet._skills.length,team.id,hue];
    return out;
})()
