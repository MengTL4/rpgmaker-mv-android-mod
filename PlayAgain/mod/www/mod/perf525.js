/* 只在一代安卓 5.2.5 的入口加载。插件按顺序覆盖方法，等注册完再改对应的一层。 */
(function (w) {
    'use strict';
    if (w.PA525Perf) return;
    const report = w.PA525Perf = { installed: [], skipped: [] };

    function patch(owner, key, markers, make) {
        const old = owner && owner[key];
        if (typeof old !== 'function' || !markers.every(s => String(old).includes(s))) {
            report.skipped.push(key);
            return;
        }
        owner[key] = make(old);
        report.installed.push(key);
    }

    function installActors() {
        const actor = Game_Actor.prototype, base = Game_BattlerBase.prototype;
        // 原 reduce 每拼接一个装备就复制一次前面所有特性。保留顺序、重复项和对象引用。
        patch(base, 'allTraits', ['traitObjects()', 'concat(obj.traits)'], () => function () {
            const objects = this.traitObjects(), result = [];
            for (let i = 0; i < objects.length; i++) {
                const traits = objects[i].traits;
                if (!Array.isArray(traits)) result.push(traits);
                else for (let j = 0; j < traits.length; j++) result.push(traits[j]);
            }
            return result;
        });
        // Check both current ID streams and the database references every time.
        // Callers can sort or splice their return value. Never expose the snapshot.
        const snapshots=new WeakMap();
        function same(source, refs) {
            if (source.length!==refs.length) return false;
            for (let i=0;i<source.length;i++) {
                if (!(i in source) || $dataSkills[source[i]]!==refs[i]) return false;
            }
            return true;
        }
        patch(actor, 'skills', ['_skills.concat(this.addedSkills())', 'list.contains'], () => function () {
            const added=this.addedSkills(), own=this._skills, prev=snapshots.get(this);
            if(prev && same(own,prev.own) && same(added,prev.added))return prev.list.slice();
            const source = own.concat(added);
            const seen = new Set(), list = [];
            let dense=true;
            for (let i = 0; i < source.length; i++) {
                if (!(i in source)) {dense=false;continue}
                const skill = $dataSkills[source[i]];
                if (!seen.has(skill)) {
                    seen.add(skill);
                    list.push(skill);
                }
            }
            if(seen.size===source.length) {
                snapshots.set(this,{own:list.slice(0,own.length),added:list.slice(own.length),list:list.slice()});
            }else if(dense){
                const refs=source.map(id=>$dataSkills[id]);
                snapshots.set(this,{own:refs.slice(0,own.length),added:refs.slice(own.length),list:list.slice()});
            }else snapshots.delete(this);
            return list;
        });

        // 只替换 dsPassiveSkill 这一层，外层的套装追加、krz 刷新标记照旧。
        // 只读本次技能快照，不把角色数值缓存到下一次调用，保留原来按状态 ID 追加的顺序。
        function passive(owner, method, prefix) {
            const pattern = new RegExp('^' + prefix + '(\\d{4})$');
            patch(owner, 'Game_Actor_' + method, [prefix, 'iteratePassiveSkill', '$dataStates.length'],
                old => function () {
                    if ($dataStates.length > 10000) return old.apply(this, arguments);
                    const ids = base[method].call(this);
                    const skills = this.skills(), found = new Set();
                    for (let i = 0; i < skills.length; i++) {
                        if (!skills[i]) continue;
                        const meta = skills[i].meta;
                        for (const key in meta) {
                            if (!key.startsWith(prefix) || !meta[key]) continue;
                            const m = pattern.exec(key);
                            if (m && +m[1] > 0 && +m[1] < $dataStates.length) found.add(+m[1]);
                        }
                    }
                    if (found.size) {
                        for (const id of Array.from(found).sort((a, b) => a - b)) {
                            if (ids.indexOf(id) < 0) ids.push(id);
                        }
                    }
                    return ids;
                });
        }
        passive(w.GT && GT.ESCore, 'stateResistSet', 'passiveSTREG');
        passive(w.krz && krz.restate, 'attackStates', 'passiveATKST');
    }

    function installLookups() {
        const actor = Game_Actor.prototype;
        // GT 的外层另行合并套装技能。原 traits(43) 仅过滤，不涉及武器类型 51 / 55 的特殊逻辑。
        const traits = actor.traits, all = actor.allTraits, set = actor.traitsSet;
        patch(w.GT && GT.ESCore, 'Game_Actor_addedSkills', ['traitsSet(Game_BattlerBase.TRAIT_SKILL_ADD)'],
            old => function () {
                if (this.traits !== traits || this.traitsSet !== set ||
                    (this.allTraits !== all && this.allTraits?.pa525Original !== all)) {
                    return old.apply(this, arguments);
                }
                const ids = [], objects = this.traitObjects();
                for (let i = 0; i < objects.length; i++) {
                    const list = objects[i].traits;
                    if (!Array.isArray(list)) return old.apply(this, arguments);
                    for (let j = 0; j < list.length; j++) {
                        const t = list[j];
                        if (t && t.code === Game_BattlerBase.TRAIT_SKILL_ADD) {
                            if (Array.isArray(t.dataId)) ids.push(...t.dataId);
                            else ids.push(t.dataId);
                        }
                    }
                }
                return ids;
            });

        // R21 builds use one list per YEP modifier loop directly. Keep the
        // runtime compatibility path only for older unmodified plugin trees.
        const modifiers=['cooldownDuration', 'cooldownRate', 'flatCooldownChange', 'flatWarmupChange'];
        if(modifiers.every(k=>String(actor[k]).includes('pa525_equips = this.equips()'))){
            report.installed.push('cooldownLoops');
            return;
        }
        let query = null;
        patch(actor, 'equips', ['currentClass().equipSlots', 'Yanfly.Equip.Game_Actor_equips'],
            old => function () {
                if (query && query.actor === this && query.items) return query.items;
                const items = old.apply(this, arguments);
                if (query && query.actor === this) query.items = items;
                return items;
            });
        for (const key of modifiers) {
            patch(actor, key, ['this.equips().length', 'this.equips()[i]'], old => function () {
                const previous = query;
                query = { actor: this };
                try { return old.apply(this, arguments); }
                finally { query = previous; }
            });
        }
    }

    function installMap() {
        const labels = new WeakMap();
        patch(w.Star_Inter && Star_Inter.prototype, 'update', ['_cont.bitmap.clear()', 'DCultyLX1', '$gamePlayer.x'],
            old => function () {
                const p = $gameParty, bitmap = this._cont.bitmap, player = $gamePlayer;
                const mode = !p ? 0 : p.DCultyL1 ? 1 : p.DCultyL2 ? 2 : p.DCultyL3 ? 3 :
                    p.DCultyLX ? (p.DCLEXBo ? 4 : 5) : p.DCultyLX1 ? 6 : 7;
                const last = labels.get(this);
                if (last && last.bitmap === bitmap && last.x === player.x && last.y === player.y &&
                    last.mode === mode && last.height === Graphics.boxHeight) {
                    return Sprite.prototype.update.call(this);
                }
                const result = old.apply(this, arguments);
                labels.set(this, { bitmap, x: player.x, y: player.y, mode, height: Graphics.boxHeight });
                return result;
            });
        // 5.2.5 的 1200 个公共事件没有 trigger=1。按表、长度、地图和 refresh 重新检查。
        // 并行、预约、地图自启动事件是独立的入口，仍由引擎按原顺序执行。
        let table, length, map, auto;
        patch(Game_Map.prototype, 'refresh', ['this._needsRefresh'], old => function () {
            table = null;
            return old.apply(this, arguments);
        });
        patch(Game_Map.prototype, 'setupAutorunCommonEvent', ['event.trigger === 1', '$dataCommonEvents'],
            old => function () {
                if (table !== $dataCommonEvents || length !== table.length || map !== this._mapId) {
                    table = $dataCommonEvents;
                    length = table.length;
                    map = this._mapId;
                    auto = table.some(e => e && e.trigger === 1);
                }
                return auto && old.apply(this, arguments);
            });
    }

    function installGauges() {
        // SkillCore 的原循环在每次比较和取值时都会重建整个装备 / 状态数组。
        for (const key of ['gauge1', 'gauge2', 'gauge3', 'gaugeIcon1', 'gaugeIcon2', 'gaugeIcon3']) {
            patch(Game_Actor.prototype, key, ['this.equips()[i]', 'UNDEFINED', 'currentClass().' + key],
                () => function () {
                    const equips = this.equips();
                    for (let i = 0; i < equips.length; i++) {
                        if (equips[i] && equips[i][key] !== 'UNDEFINED') return equips[i][key];
                    }
                    const states = this.states();
                    for (let i = 0; i < states.length; i++) {
                        if (states[i] && states[i][key] !== 'UNDEFINED') return states[i][key];
                    }
                    return this.currentClass()[key];
                });
        }
        const tp = w.Window_BattleSideTP && Window_BattleSideTP.prototype;
        if (!tp || !String(tp.refresh).includes('this._mt = this._actor.tp')) return;
        const drawn = new WeakMap();
        patch(tp, 'refresh', ['drawActorTp'], old => function () {
            const result = old.apply(this, arguments);
            const a = this._actor;
            // 被其他插件换成 HP / MP / 道具的第三栏继续使用它自己的重绘规则。
            if (a && a.gauge3() === 'TP') {
                drawn.set(this, { actor: a, bitmap: this.contents, value: a.tp, max: a.maxTp() });
            } else drawn.delete(this);
            return result;
        });
        patch(tp, 'checkRefreshConditions', ['this._tp !== this._actor.tp'], old => function () {
            const last = drawn.get(this), a = this._actor;
            if (!last) return old.apply(this, arguments);
            return last.actor !== a || last.bitmap !== this.contents ||
                last.value !== a.tp || a.gauge3() !== 'TP' || last.max !== a.maxTp();
        });
    }

    function installDrawing() {
        // dsPassiveSkill 对同一个精灵的 x、y 各遍历一次全套技能。复用范围只限于同步 updateFrame。
        let current = null;
        patch(Game_Actor.prototype, 'SvPngFd', ['SvPngFd', 'this.skills()', 'this.equips()', 'this.states()'], old => function () {
            if (!current || current.actor !== this) return old.apply(this, arguments);
            if (current.value === undefined) {
                let value = 1;
                // Keep the original last-match rule and read the current
                // metadata. Most skills do not have a sprite scale tag.
                function scan(list) {
                    for (let i=0; i<list.length; i++) {
                        const raw = list[i]?.meta?.SvPngFd;
                        if (raw == null) continue;
                        const match = /-?\d+/.exec(raw);
                        if (match) value = Number(match[0]);
                    }
                }
                scan(this.equips());
                scan(this.states());
                scan(this.skills());
                current.value = value;
            }
            return current.value;
        });
        patch(Sprite_Actor.prototype, 'updateFrame', ['scale.x', 'scale.y', 'SvPngFd()'], old => function () {
            const previous = current;
            current = { actor: this._actor };
            try { return old.apply(this, arguments); }
            finally { current = previous; }
        });

        // 挂机药品栏原来每帧画字，清空的区域又在文字上方。数据改变时整块刷新一次。
        const history = new WeakMap();
        patch(w.HangUp_Inter && HangUp_Inter.prototype, 'drawHMPU',
            ['GetHMpArrItems', '_contHM.bitmap.drawText'], old => function () {
                const source = $gameParty._XdRsData_hangUp_RecoveryHMP;
                const bitmap = this._contHM.bitmap;
                let key = XdRsData.hangUp.GuaJiStartBettleOk ? 'on' : 'off';
                if (source) {
                    for (const list of [source.GetHpArrItems, source.GetMpArrItems]) {
                        key += '|';
                        if (!list) continue;
                        for (let i = 0; i < list.length; i++) {
                            if (!list[i][0]) continue;
                            const id = list[i][1];
                            const item = $dataItems[id];
                            key += '/' + id + ':' + $gameParty._items[id] + ':' + (item && item.name);
                        }
                    }
                }
                const last = history.get(bitmap);
                if (last && last.key === key && last.source === source) return;
                bitmap.clear();
                const result = old.apply(this, arguments);
                history.set(bitmap, { key, source: $gameParty._XdRsData_hangUp_RecoveryHMP });
                return result;
            });
    }

    function installInventory() {
        const sort = w.Star && Star.ItemArrangement;
        // 这里的“差集”是两数组合并后只出现一次的对象，装备按引用比较。保留原顺序。
        patch(sort, 'getArrDifference', ['arr.indexOf(v) === arr.lastIndexOf(v)'], () => function (a, b) {
            const list = a.concat(b), counts = new Map();
            list.forEach(v => counts.set(v, (counts.get(v) || 0) + 1));
            return list.filter(v => v !== v || counts.get(v) === 1);
        });
        // 一次排序内按传入的名字复用拼音首字母。锁定、置顶和改名后的下一次刷新重新计算。
        let names = null;
        patch(sort && sort.CToE, 'getCamelChars', ['this._getChar(ch)', 'this._getResult(chars)'],
            old => function (name) {
                if (!names || this !== sort.CToE || this.options.checkPolyphone) return old.apply(this, arguments);
                if (names.has(name)) return names.get(name);
                const text = old.apply(this, arguments);
                names.set(name, text);
                return text;
            });
        patch(Window_ItemList.prototype, 'makeItemList', ['Star.ItemTop.Window_ItemList_makeItemList'],
            old => function () {
                const previous = names;
                names = new Map();
                try { return old.apply(this, arguments); }
                finally { names = previous; }
            });
        installCarryNumbers();
    }

    function installCarryNumbers() {
        // YEP_ItemCore 在画每一行的携带编号时都会重新排序整个背包。
        // 仅向 drawItemCarryNumber 内的只读 indexOf 提供同页列表，换页或重画后失效。
        let page = null, reading = null;
        const list = Window_ItemList.prototype;
        patch(list, 'drawAllItems', ['this.maxPageItems()', 'this.drawItem(index)'], old => function () {
            const previous = page;
                page = {win: this, party: $gameParty};
            try { return old.apply(this, arguments); }
            finally { page = previous; }
        });
        patch(list, 'drawItemCarryNumber', ['$gameParty.armors().indexOf(item)', 'drawEquippedActor'],
            old => function () {
                const previous = reading;
                reading = page && page.win === this ? page : null;
                try { return old.apply(this, arguments); }
                finally { reading = previous; }
            });
        for (const key of ['items', 'weapons', 'armors']) {
            patch(Game_Party.prototype, key, ['Yanfly.Item.Game_Party_' + key, 'sort(this.independentItemSort)'],
                old => function () {
                    if (!reading || reading.party !== this) return old.apply(this, arguments);
                    if (!reading[key]) reading[key] = old.apply(this, arguments);
                    return reading[key];
                });
        }
    }

    function installElements() {
        // 保留原 gainItem、随机词缀、独立装备和 MOD 批量发放的调用顺序。
        // 仅缩小交给 ElementCore 解析的对象集合，原函数从下标 1 开始。
        let notes = [null, new WeakMap(), new WeakMap()];
        let names, rule;
        // The 5.2.5 trait parser only reads note and sets these seven fields.
        // Use a call-local table so an augment or a different element list can
        // never inherit a previous parse. Each item needs its own containers.
        function parseTraits(owner, parse, list) {
            const unique = [null], first = new Map(), duplicates = [];
            for (let i = 1; i < list.length; i++) {
                const obj = list[i], note = obj.note;
                if (typeof note !== 'string') return parse.call(owner, list);
                // Every supported ElementCore tag contains the literal ELEMENT.
                const key = /element/i.test(note) ? note : '';
                const source = first.get(key);
                if (source) duplicates.push(obj, source);
                else { first.set(key, obj); unique.push(obj); }
            }
            parse.call(owner, unique);
            for (let i = 0; i < duplicates.length; i += 2) {
                const item = duplicates[i], source = duplicates[i+1];
                item.elementAbsorb = source.elementAbsorb.slice();
                item.elementReflect = Object.assign({}, source.elementReflect);
                item.elementAmplify = Object.assign({}, source.elementAmplify);
                item.elementAmplifyN = Object.assign({}, source.elementAmplifyN);
                item.elementMagnify = Object.assign({}, source.elementMagnify);
                item.elementNull = source.elementNull;
                item.elementForcedRate = Object.assign({}, source.elementForcedRate);
            }
        }
        patch(DataManager, 'processElementNotetagsSys', ['ElementIdRef'], old => function (system) {
            const next = JSON.stringify(system.elements);
            if (names !== next || rule !== Yanfly.Param.EleMultiRule) {
                names = next;
                rule = Yanfly.Param.EleMultiRule;
                notes = [null, new WeakMap(), new WeakMap()];
            }
            return old.apply(this, arguments);
        });
        for (const index of [1, 2]) {
            patch(DataManager, 'processElementNotetags' + index,
                ['obj.note.split', index === 1 ? 'multipleElements' : 'elementAmplify'],
                old => function (group) {
                    const known = notes[index], changed = [null];
                    for (let i = 1; i < group.length; i++) {
                        const item = group[i];
                        if (item && (typeof item.note !== 'string' || known.get(item) !== item.note)) {
                            changed.push(item);
                        }
                    }
                    if (changed.length === 1) return;
                    if (index === 2 && changed.length > 32 && String(old).includes('obj.elementAmplifyN = {}') &&
                        String(old).includes('obj.elementForcedRate = {}')) parseTraits(this, old, changed);
                    else old.call(this, changed);
                    for (let i = 1; i < changed.length; i++) known.set(changed[i], changed[i].note);
                });
        }
        // 镶嵌、升级可以直接写 elementAmplify，不一定改 note，下一次获物必须重新解析。
        for (const key of ['processAugmentEffect', 'processIUSEffect']) {
            patch(w.ItemManager, key, [], old => function (line, item) {
                try { return old.apply(this, arguments); }
                finally { notes[2].delete(item); }
            });
        }
    }

    function install() {
        if (report.ready) return;
        report.ready = true;
        installActors();
        installLookups();
        installMap();
        installGauges();
        installDrawing();
        installElements();
        installInventory();
    }
    if (SceneManager._scene) install();
    else {
        const run = SceneManager.run;
        SceneManager.run = function () {
            install();
            return run.apply(this, arguments);
        };
    }
})(window);
