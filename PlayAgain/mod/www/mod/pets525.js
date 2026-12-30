/* Only loaded by PlayAgain 5.2.5 with the menu. Expose snapshots, never live
 * Game_Enemy objects, to Vue. Slot numbers can change after a release/fusion. */
(function () {
    'use strict';
    var tokens = new WeakMap(), serial = 0;
    function token(p) {
        if (!tokens.has(p)) tokens.set(p, ++serial);
        return tokens.get(p);
    }
    function resolve(row) {
        var party = window.$gameParty;
        var p = party && party.Pets && row && party.Pets[row.id - 1];
        return p && tokens.get(p) === row.token && Array.isArray(p._skills) ? p : null;
    }
    function ids(p) {
        var out = [];
        if (p) p._skills.forEach(function (s) {
            if (s && s.id && out.indexOf(s.id) < 0) out.push(s.id);
        });
        return out;
    }
    function pets() {
        var party = window.$gameParty, rows = [];
        if (!party || !Array.isArray(party.Pets)) return rows;
        var elite = Star.EliteEnemy, wasElite = elite.isElite;
        party.Pets.forEach(function (p, index) {
            if (!p || !Array.isArray(p._skills)) return;
            var name = typeof p.name === 'function' ? p.name() : '';
            var active = party.GTWar === p;
            rows.push({ id: index + 1, token: token(p), name: String(name || '宠物').replace(/\[出战\]$/, ''),
                active: active, level: p.level, size: ids(p).length,
                value: 'Lv.' + p.level + ' · ' + ids(p).length + ' 技能' });
        });
        // The native name getter also sets a global used by enemy sprites.
        elite.isElite = wasElite;
        return rows;
    }
    var draft = null;
    function mapReady() {
        var scene = window.SceneManager && SceneManager._scene;
        return !!(window.$gameParty && !$gameParty.inBattle() && window.Scene_Map &&
            scene instanceof Scene_Map && scene.isActive() && !SceneManager.isSceneChanging());
    }
    function capturable(e) {
        return !!(e && e.name && e.meta && e.meta.Capture && /<PetPushAttr>/.test(e.note) &&
            /<PetPushSkill>/.test(e.note));
    }
    function species() {
        var rows = [];
        (window.$dataEnemies || []).forEach(function (e) {
            if (!capturable(e)) return;
            var variant = e.note.indexOf('NoElite') === -1;
            rows.push({ id: e.id, name: e.name, variant: variant,
                search: variant ? '变异 闪光' : '仅普通' });
        });
        return rows;
    }
    function discard() { draft = null; }
    function preview(id, form) {
        discard();
        if (!mapReady()) return { error: '请回到地图再添加宠物' };
        var e = window.$dataEnemies && $dataEnemies[id];
        if (!capturable(e) || e.id !== id || ['normal', 'variant', 'random'].indexOf(form) < 0)
            return { error: '请重新选择可捕捉的宠物' };
        if (form === 'variant' && e.note.indexOf('NoElite') >= 0)
            return { error: '原版未开放该宠物的变异形态' };
        var elite = Star.EliteEnemy, flag = elite.isElite;
        try {
            // Follow the native event reward path. A capture also gets a hue from
            // Sprite_Enemy.updateBitmap, which never runs for a menu preview.
            var p = new Game_Enemy(id, 0, 0);
            p.Capture = true;
            if (form !== 'random') p._elite = form === 'variant';
            p._elite = p.isElite();
            if (p._elite) p.huePlugins = Math.round(Math.random() * 70 + 100);
            p.recoverAll();
            // 5.2.5 entries 38 and 612 end the skill block with a truncated
            // tag. Repair only the temporary instance during generation.
            var tags = p.notetags().map(function (line) {
                return line === '</PetPushS' ? '</PetPushSkill>' : line;
            });
            p.notetags = function () { return tags; };
            try { Star.PetSystem.GetingPet(p); }
            finally { delete p.notetags; }
            if (!p || p.level !== 1 || !Array.isArray(p._skills) || !Array.isArray(p._Levelskills) ||
                ![p._paramBasePush, p._paramPush].every(function (a) {
                    return Array.isArray(a) && a.length === 14 && a.every(function (v) { return isFinite(Number(v)); });
                })) return { error: '宠物基础数据不完整，未添加' };
            // Some random skill ranges can be exhausted. A null skill would
            // break the party share code on deployment.
            p._skills = ids(p).map(function (sid) { return $dataSkills[sid]; }).filter(Boolean);
            var growth = [];
            p._Levelskills.forEach(function (sid, level) {
                if (sid && $dataSkills[sid]) growth.push('Lv.' + level + ' ' + $dataSkills[sid].name);
                else if (sid != null) p._Levelskills[level] = null;
            });
            var labels = ['生命','魔法','物攻','物防','魔攻','魔防','敏捷','幸运','命中','闪避','暴击','暴击闪避','魔法闪避','反击'];
            var view = {
                id: id, token: token(p), name: e.name.replace(/【(罕见|十分罕见|精英|亘古未见|首领|稀有|前所未见|亘古未有)】/g, ''),
                variant: p.isElite(), capacity: p.extraLSMax,
                skills: p._skills.map(function (s) { return s.name; }), growth: growth,
                stats: labels.map(function (label, i) {
                    return { label: label, value: i < 8 ? Number(p._paramPush[i]) : Math.round(Number(p._paramPush[i]) * 100) + '%' };
                })
            };
            draft = { pet: p, view: view, party: $gameParty, scene: SceneManager._scene };
            return view;
        } catch (ex) {
            return { error: '生成宠物失败，未添加' };
        } finally {
            elite.isElite = flag;
        }
    }
    function confirm(key) {
        var d = draft;
        if (!d || d.view.token !== key) return 'warn:预览已过期，请重新选择';
        discard();
        if (!mapReady() || d.party !== $gameParty || d.scene !== SceneManager._scene)
            return 'warn:场景已改变，请在地图重新添加';
        if ($gameParty.Pets == null) $gameParty.Pets = [];
        if (!Array.isArray($gameParty.Pets)) return 'err:宠物列表异常，未添加';
        $gameParty.Pets.push(d.pet);
        return 'ok:已添加' + (d.view.variant ? '【变异】' : '') + d.view.name;
    }
    // Use the same frame as Scene_PetSystem. Tint just the small preview to
    // avoid retaining a full enemy texture for each randomized hue.
    function portrait(key, done) {
        var d = draft;
        if (!d || d.view.token !== key) return;
        try {
            var pet = d.pet, data = pet.enemy(), side = $gameSystem.isSideView();
            var actor = side && window.Imported && Imported.YEP_X_AnimatedSVEnemies &&
                data.sideviewBattler && data.sideviewBattler[0];
            var bitmap = actor ? ImageManager.loadSvActor(actor) :
                (side ? ImageManager.loadSvEnemy(pet.battlerName(), 0) : ImageManager.loadEnemy(pet.battlerName(), 0));
            bitmap.addLoadListener(function (src) {
                if (draft !== d) return;
                try {
                    var w = src.width / (actor ? 9 : 1), h = src.height / (actor ? 6 : 1);
                    if (!(w > 0 && h > 0)) return;
                    var scale = Math.min(180 / w, 164 / h), tw = Math.round(w * scale), th = Math.round(h * scale);
                    var thumb = new Bitmap(180, 164);
                    thumb.blt(src, actor ? w : 0, 0, w, h, Math.floor((180-tw)/2), Math.floor((164-th)/2), tw, th);
                    if (!actor) thumb.rotateHue(pet.huePlugins || pet.battlerHue());
                    done(thumb.canvas.toDataURL());
                } catch (_) { /* The text preview remains usable without art. */ }
            });
        } catch (_) {}
    }
    // TeamA alone also matches a non-pet achievement. Limit additions to skills
    // specifically classified as pet skills in this game's database.
    function valid(s) { return !!(s && s.id && s.name && s.meta && /宠物技能/.test(s.description)); }
    function catalog(row) {
        var p = resolve(row), rows = [], seen = {};
        if (!p) return rows;
        function add(s) {
            if (!s || !s.id || seen[s.id]) return;
            seen[s.id] = true;
            var match = /text=([^\r\n]*?)\s+size=/i.exec(s.note || '');
            var effect = match ? match[1].replace(/\\\w+\[\d+\]/g, '').replace(/^效果[:：]\s*/, '') : '';
            var target = s.meta && s.meta.TeamA ? '指定' : '全队';
            rows.push({ id: s.id, name: s.name, icon: s.iconIndex, target: target, effect: effect,
                search: target + ' ' + effect + ' ' + (s.description || '').split('\n')[0],
                growth: (p._Levelskills || []).some(function (n) { return Number(n) === s.id; }) });
        }
        (window.$dataSkills || []).forEach(function (s) { if (valid(s)) add(s); });
        p._skills.forEach(add);
        return rows;
    }
    function recipients(p, skill) {
        var party = window.$gameParty, out = [];
        if (p !== party.GTWar) return out;
        function add(actor) {
            if (actor && out.indexOf(actor) < 0) out.push(actor);
        }
        function byId(id) { if (id) add($gameActors.actor(id)); }
        if (skill.meta && skill.meta.TeamA) {
            byId((party._battleMembers || [])[party.TeamATo || 0]);
        } else {
            party.members().forEach(add);
            (party._saveactors || []).forEach(byId);
        }
        return out;
    }
    function edit(row, sid, learn) {
        var p = resolve(row);
        if (!p) return 'warn:宠物列表已变化，请重新选择';
        if (!mapReady()) return 'warn:请回到地图再编辑宠物';
        if (typeof sid !== 'number' || sid <= 0 || sid % 1 || typeof learn !== 'boolean') return 'err:无效的技能';
        var old = p._skills, known = old.filter(function (s) { return s && s.id === sid; });
        if (!!known.length === learn) return learn ? 'warn:已学会这个技能' : 'warn:还没学过这个技能';
        var skill = learn ? $dataSkills[sid] : known[0];
        if (learn && !valid(skill)) return 'warn:只能学习宠物技能';
        var actors = recipients(p, skill);
        if (p === $gameParty.GTWar && !actors.length) return 'warn:没有可共享的角色，请先检查队伍';
        // The original broad refresh re-applies all party params and skills.
        // For one edit, touch only the corresponding learned skill and owners.
        var changed = actors.filter(function (a) { return a.isLearnedSkill(sid) !== learn; });
        var before = changed.map(function (a) {
            return { actor: a, skills: a._skills.slice(), hp: a._hp, mp: a._mp, tp: a._tp };
        });
        try {
            p._skills = learn ? old.concat([skill]) : old.filter(function (s) { return !s || s.id !== sid; });
            changed.forEach(function (a) {
                if (learn) a.learnSkill(sid); else a.forgetSkill(sid);
                a.refresh();
                if (a.isLearnedSkill(sid) !== learn) throw Error('技能不同步');
            });
        } catch (error) {
            p._skills = old;
            before.forEach(function (b) {
                var a = b.actor;
                a._skills = b.skills; a._hp = b.hp; a._mp = b.mp; a._tp = b.tp;
                try { a.refresh(); } catch (_) {}
            });
            return 'err:技能同步失败，修改已撤回';
        }
        return 'ok:' + (learn ? '已学会 ' : '已遗忘 ') + skill.name;
    }
    window.RMMOD525 = { list: pets, catalog: catalog, owned: function (row) { return ids(resolve(row)); }, edit: edit,
        species: species, preview: preview, confirm: confirm, discard: discard, portrait: portrait, mapReady: mapReady };
})();
