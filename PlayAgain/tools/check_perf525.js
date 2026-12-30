/* 在未加速的 5.2.5 测试包里读入后期档副本、进入地图后，传入安装函数。
 * 仅供 CDP 测试，不随 APK 打包。会改变当前内存中的背包，跑完请重启测试包。 */
function checkPerf525(install) {
    'use strict';
    if (window.PA525Perf || !(SceneManager._scene instanceof Scene_Map) || $gameParty.inBattle()) {
        throw Error('请在未加载 perf525 的独立测试包地图上运行');
    }
    const party = $gameParty.members();
    const leader = party[0];
    const same = (a, b, name) => {
        if (JSON.stringify(a) !== JSON.stringify(b)) throw Error('不一致 ' + name);
    };
    function snapshot(a) {
        return {
            params: Array.from({ length: 8 }, (_, i) => a.param(i)),
            extra: Array.from({ length: 10 }, (_, i) => [a.xparam(i), a.sparam(i)]),
            resist: a.stateResistSet(), attack: krz.restate.Game_Actor_attackStates.call(a),
            skills: a.skills().map(s => s && s.id), traits: a.allTraits(),
            cooldowns: a.skills().filter(Boolean).map(s => [
                a.cooldownRate(s), a.cooldownDuration(s), a.flatCooldownChange(s), a.flatWarmupChange(s)
            ]),
            gauges: [a.gauge1(), a.gauge2(), a.gauge3(), a.gaugeIcon1(), a.gaugeIcon2(), a.gaugeIcon3()],
            tp: a.maxTp(), scale: a.SvPngFd()
        };
    }
    function time(operation, count) {
        const values = [];
        for (let i = 0; i < count; i++) {
            const t = performance.now();
            operation();
            values.push(+(performance.now() - t).toFixed(2));
        }
        return values;
    }
    function bench() {
        return {
            refresh: time(() => leader.refresh(), 7),
            gain: time(() => $gameParty.gainItem($dataItems[1], 1), 7)
        };
    }
    const original = DataManager.processElementNotetags2;
    const before = bench();
    const actors = party.map(snapshot);
    const synthetic = Object.create(leader);
    const skills = [{meta:{passiveSTREG0041:true, passiveSTREG0011:'x', passiveATKST0017:'1'}},
        {meta:{passiveSTREG0011:1, passiveSTREG0015:'', passiveATKST0001:'3', passiveSTREG0000:true}}];
    synthetic.skills = () => skills;
    const flags = a => [a.stateResistSet(), krz.restate.Game_Actor_attackStates.call(a)];
    const expectedFlags = flags(synthetic);
    install();
    same(PA525Perf.skipped, [], '插件匹配');
    party.forEach((actor, i) => same(actors[i], snapshot(actor), '角色 ' + actor.actorId()));
    same(flags(synthetic), expectedFlags, '状态次序 / 重复 / 空值');
    skills.length = 0;
    same(flags(synthetic), flags(Object.assign(Object.create(leader), { skills: () => [] })), '移除技能');
    const after = bench();
    const gear = { note: '<ELEMENT AMPLIFY 2: +20%>' };
    const group = [null, gear];
    function checkGear(reason) {
        DataManager.processElementNotetags2(group);
        const copy = { note: gear.note };
        original.call(DataManager, [null, copy]);
        same(gear, copy, reason);
    }
    checkGear('新增');
    gear.note += '\n<ELEMENT ABSORB: 3>';
    checkGear('改写备注');
    ItemManager.processAugmentEffect('ELEMENT AMPLIFY 2: +10%', gear, {}, 0, true);
    checkGear('镶嵌后获物');
    ItemManager.processIUSEffect('ELEMENT AMPLIFY 2: +10%', gear, {});
    checkGear('强化后获物');
    const keys = ['elementAmplify', 'elementAmplifyN', 'elementReflect', 'elementAbsorb',
        'elementMagnify', 'elementForcedRate', 'elementNull'];
    let checked = 0;
    for (const db of [$dataWeapons, $dataArmors]) {
        const copies = db.map(item => item && { note: item.note });
        original.call(DataManager, copies);
        db.forEach((item, i) => {
            if (!item) return;
            for (const key of keys) same(item[key], copies[i][key], key + '/' + i);
            checked++;
        });
    }
    return { actors: actors.length, gear: checked, before, after, hooks: PA525Perf.installed.length };
}
