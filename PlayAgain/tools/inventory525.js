// Synthetic large inventory. Only use on an in-memory test save, reload after testing.
function inventory525(addCount, install) {
    if (!(SceneManager._scene instanceof Scene_Map) || $gameParty.inBattle()) throw Error('需要测试地图');
    $gameSystem.setAutosave(false);
    const bag = $gameParty, templates = bag.armors().filter(x => x.baseItemId);
    if (!templates.length) throw Error('需要有独立防具的存档');
    const startCount = bag.allItems().length;
    // We only need unique item identity, name, quality and notes. Do not modify nested fields.
    for (let n = 0; n < addCount; n++) {
        const src = templates[n % templates.length];
        const item = Object.assign({}, src, {id:$dataArmors.length});
        $dataArmors.push(item);
        DataManager._independentArmors.push(item);
        bag._armors[item.id] = 1;
    }
    const count = bag.allItems().length;
    if (count !== startCount + addCount) throw Error('背包数量不符');
    const win = Object.create(Window_ItemList.prototype);
    win._category = 'armor';
    const run = mode => {
        bag.ItemArrangementId = mode;
        const t = performance.now();
        win.makeItemList();
        const ms = +(performance.now()-t).toFixed(2);
        if (win._data.length < addCount) throw Error('防具列表缺失');
        return { ms, ids:win._data.map(o => o?.id) };
    };
    const modes = [0,1,2,3,4], expected = {};
    run(0);
    const before = modes.map(mode => {
        const r = run(mode);
        expected[mode] = JSON.stringify(r.ids);
        return r.ms;
    });
    const old = Star.ItemArrangement.getArrDifference;
    const a = {}, b = {}, c = {}, left = [a, a, null, b, NaN], right = [c, a, b, NaN, undefined];
    const baseline = old(left, right);
    install();
    const probe = Star.ItemArrangement.getArrDifference(left, right);
    if (probe.length !== baseline.length || baseline.some((v,i)=>!Object.is(v,probe[i]))) throw Error('差集不一致');
    const after = modes.map(mode => {
        const r = run(mode);
        if (expected[mode] !== JSON.stringify(r.ids)) throw Error('列表顺序不一致 ' + mode);
        return r.ms;
    });
    return {startCount,count,rows:win._data.length,before,after};
}
