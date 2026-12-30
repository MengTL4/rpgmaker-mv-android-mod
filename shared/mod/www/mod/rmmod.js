/* RMToolboxM 作弊 mod —— 去壳直装版 v10 (Vue 3 + Naive UI)
 * 本文件是核心，由补丁 index.html 在启动时加载，启动即生效、不依赖 UI：
 *   状态与持久化 → 游戏对象工具 → 作弊函数 → 引擎钩子 → 命令表（Java 桥）→ toast → UI 懒加载 → UI 接口
 * 面板 UI（仿 RMCH，Vue 3 + Naive UI）在 rmmod-ui.js / rmmod-ui.css，**懒加载**：
 *   1.7MB vendor 不拖游戏启动，首次点开面板才依次注入 vendor → rmmod-ui.js → rmmod-ui.css。
 * 核心与 UI 之间只通过 window.__RMMOD_CORE 一个对象交互，接口说明见文末「UI 接口」。
 * 写法：ES5（var/function，无箭头函数/let/const/模板字符串），兼容老 Android WebView。
 * 所有游戏共用这一份源码（shared/mod/www/mod/），游戏名取自补丁 index.html 的 <title>
 */
(function () {
    'use strict';
    if (window.__RMMOD_LOADED) return;
    window.__RMMOD_LOADED = true;

    // 游戏名：可由页面预设 window.RMMOD_GAME_NAME 覆盖，否则取 index.html 的 <title>（必须在改标题之前读）
    var GAME_NAME = window.RMMOD_GAME_NAME || document.title || 'RPG Maker';
    var pets525 = window.RMMOD525 || null;
    var MOD_VER = pets525 ? 'v12' : 'v10';
    // 标题改为固定标记，CDP 调试时据此确认 MOD 已加载（引擎 Scene_Boot 稍后会改回游戏标题）
    try { document.title = 'MOD_LOADED'; } catch (e) {}

    function L(m) { try { console.log('[RMMOD] ' + m); if (window.MOD && window.MOD.log) window.MOD.log(String(m)); } catch (e) {} }

    /* 页面重载（如 WebView reload）时 JS 面板状态丢失；若上次面板开着，原生球仍是隐藏态，
       用户将再也点不开面板。启动时无条件把球显示回来。 */
    try { if (window.MOD && window.MOD.setBallVisible) window.MOD.setBallVisible(true); } catch (e) {}

    /* ResizeObserver loop 通知（Naive 数据表一帧内尺寸没收敛，结果只剩几行时最常见）是规范允许忽略的
       无害通知，但 MV 的 SceneManager 把 window error 一律当致命错误：停主循环、画面打印 Error。
       gen1 实测数据页筛出几行开关就整局卡死。本文件是页面第一个脚本，监听器先于引擎注册，
       在这里截停就到不了游戏的处理函数（gen2 的 hook.js 也有同样一份，重复注册无害） */
    window.addEventListener('error', function (e) {
        try {
            var m = (e && (e.message || (e.error && e.error.message))) || '';
            if (m.indexOf('ResizeObserver loop') >= 0) {
                if (e.stopImmediatePropagation) e.stopImmediatePropagation();
                if (e.preventDefault) e.preventDefault();
            }
        } catch (err) {}
    }, true);

    /* ==================== 状态 ==================== */
    var BOOL_KEYS = ['invincible', 'onehit', 'noskill', 'surehit', 'alwayscrit', 'infitem',
        'through', 'noencounter', 'dash', 'lockhp', 'lockhpmax', 'lockmp', 'locktp'];
    // [最小, 最大, 默认, 小数位]
    /* gamespeed 上限 4：每多 1 倍每帧就多跑一整套逻辑 tick，低端机再往上逻辑跑不满、反而掉帧 */
    var NUM_LIMITS = {
        expmult: [1, 100, 1, 1], goldmult: [1, 100, 1, 1], dropmult: [1, 100, 1, 0], movespeed: [0, 3, 0, 1],
        gamespeed: [1, 4, 1, 0],
        lockhpval: [0, 99999999, 0, 0], lockmpval: [0, 99999999, 0, 0], locktpval: [0, 99999, 0, 0]
    };
    function defaultState() {
        var s = {};
        for (var i = 0; i < BOOL_KEYS.length; i++) s[BOOL_KEYS[i]] = false;
        for (var k in NUM_LIMITS) s[k] = NUM_LIMITS[k][2];
        return s;
    }
    /* 值规范化：旧版本允许倍率滑到 0（金币/经验获取直接归零），且持久化后每次启动都带着 0；
       这里统一夹到合法区间，读档与写入都过一遍 */
    function normValue(k, v) {
        if (BOOL_KEYS.indexOf(k) >= 0) return !!v;
        var lim = NUM_LIMITS[k];
        if (!lim) return v;
        var n = Number(v);
        if (v === null || v === '' || !isFinite(n)) n = lim[2];
        n = Math.min(lim[1], Math.max(lim[0], n));
        var p = Math.pow(10, lim[3]);
        return Math.round(n * p) / p;
    }
    /* 两个引用指向同一份数据：
       - cfg：原始普通对象，永不替换。钩子每帧读它（见「钩子」一节的性能说明），启动即可用。
       - state：写入口。UI 加载前就是 cfg 本身；UI 加载时 reactiveState() 把它换成 Vue.reactive(cfg) 代理。
       setState/toggleState/persistState 一律经 state 读写：UI 加载后写入走代理 → 触发面板更新，
       而代理的写入同步落在 cfg 上，所以钩子读到的永远是最新值。UI 不拿 cfg，只拿代理。 */
    var cfg = defaultState();
    try {
        var saved = JSON.parse(localStorage.getItem('rmmod-cheats') || 'null');
        if (saved && typeof saved === 'object') {
            for (var sk in cfg) if (sk in saved) cfg[sk] = normValue(sk, saved[sk]);
        }
    } catch (e) {}
    var state = cfg;
    function reactiveState(reactive) {
        // 只包一次：UI 初始化失败后重试时再调用也返回同一个代理
        if (state === cfg) state = reactive(cfg);
        return state;
    }

    var persistT = null;
    function persistState() {
        if (persistT) clearTimeout(persistT);
        // 防抖 300ms：拖滑条不每帧同步写 localStorage
        persistT = setTimeout(function () {
            persistT = null;
            try {
                var out = {};
                for (var k in state) out[k] = state[k];
                localStorage.setItem('rmmod-cheats', JSON.stringify(out));
            } catch (e) {}
        }, 300);
    }
    function setState(k, v) {
        if (!(k in state)) return;
        state[k] = normValue(k, v);
        persistState();
    }
    function toggleState(k) { setState(k, !state[k]); }

    /* ==================== 游戏对象 ==================== */
    function party() { try { return window.$gameParty || null; } catch (e) { return null; } }
    function pActors() { try { var a = window.$gameActors; return a ? a._data : null; } catch (e) { return null; } }
    function inBattle() { try { var p = party(); return !!(p && p.inBattle && p.inBattle()); } catch (e) { return false; } }
    function isActorObj(b) { try { return !!(b && b.isActor && b.isActor()); } catch (e) { return false; } }
    function onMap() { try { return !!(window.$gameMap && $gameMap.mapId && $gameMap.mapId() > 0); } catch (e) { return false; } }
    function dataArr(kind) {
        try {
            return kind === 'item' ? window.$dataItems : kind === 'weapon' ? window.$dataWeapons
                : kind === 'armor' ? window.$dataArmors : kind === 'skill' ? window.$dataSkills : null;
        } catch (e) { return null; }
    }
    function sceneClass(name) { try { return window[name] || null; } catch (e) { return null; } }
    function actorById(id, create) {
        try {
            var ga = window.$gameActors; if (!ga) return null;
            if (!create) return (ga._data && ga._data[id]) || null; // 不触发实例化
            return ga.actor(id) || null;
        } catch (e) { return null; }
    }

    /* YEP_ItemCore「独立物品」（gen1 的武器/防具全部是）：每得 1 件都把本体深拷贝一份追加到
       $dataWeapons/$dataArmors 末尾（副本带 baseItemId），背包容器只记副本 id，本体 id 永不入容器，
       所以 numItems(本体) 恒为 0，要用 numIndependentItems 计数；副本还会写进存档。
       gen2 未必装了 YEP：一律按方法是否存在探测，缺失时退回普通物品逻辑 */
    function isIndep(d) { try { return !!(d && window.DataManager && DataManager.isIndependent && DataManager.isIndependent(d)); } catch (e) { return false; } }
    function isIndepCopy(d) { return !!(d && d.baseItemId); }
    // 类型上限（YEP 参数 Max Weapons 等，gen1 为 999）还剩几个空位：引擎 gainItem 自己不查上限，超了也照样深拷贝
    function indepRoom(p, d) {
        try {
            if (typeof p.getIndependentItemTypeMax !== 'function' || typeof p.getIndependentItemTypeCur !== 'function') return Infinity;
            return Math.max(0, (p.getIndependentItemTypeMax(d) || 0) - (p.getIndependentItemTypeCur(d) || 0));
        } catch (e) { return 0; }
    }
    function indepMax(p, d) { try { return p.getIndependentItemTypeMax(d) || 0; } catch (e) { return 0; } }
    /* 一次遍历背包统计「本体 id → 持有件数」：numIndependentItems 每次调用都要重建一遍武器列表，
       数据页上千行逐行调用就是 O(n²)。口径与 DreamX 改写后的 numIndependentItems 一致：
       随机词缀装备的 baseItemId 指向中间副本，再上一层才是本体，两层都算 */
    function indepCounts(kind, arr) {
        var cnt = {}, p = party(), group = [];
        try { group = kind === 'weapon' ? p.weapons() : kind === 'armor' ? p.armors() : p.items(); } catch (e) {}
        for (var i = 0; i < group.length; i++) {
            var w = group[i]; if (!w || !w.baseItemId) continue;
            var b = w.baseItemId;
            cnt[b] = (cnt[b] || 0) + 1;
            var mid = w.DXRPSItem ? arr[b] : null;
            if (mid && mid.baseItemId && mid.baseItemId !== b) cnt[mid.baseItemId] = (cnt[mid.baseItemId] || 0) + 1;
        }
        return cnt;
    }
    /* 某类数据是否按独立物品处理（UI 据此把「全武器 ×99」显示成 ×1）：看第一个有名条目即可，
       YEP 的判定只按类型参数走，个别 <Not Independent Item> 例外不影响批量发放的提示 */
    function isIndepKind(kind) {
        var arr = dataArr(kind); if (!arr) return false;
        for (var i = 1; i < arr.length; i++) { var d = arr[i]; if (d && d.name && !isIndepCopy(d)) return isIndep(d); }
        return false;
    }
    /* gen1 的 YEP_ElementCore 包了 gainItem：每次数量 >0 都把整个数据库（含不断变长的武器/防具副本）
       的属性 notetag 重解析一遍，实测单次约 65ms，批量发放上千件就是一分多钟的卡死。
       批量期间把这几个解析函数换成空函数，结束后按插件原顺序统一补跑一次 */
    var ELEM_REPARSE = [
        ['processElementNotetagsSys', '$dataSystem'], ['processElementNotetags1', '$dataSkills'], ['processElementNotetags1', '$dataItems'],
        ['processElementNotetags2', '$dataActors'], ['processElementNotetags2', '$dataClasses'], ['processElementNotetags2', '$dataEnemies'],
        ['processElementNotetags2', '$dataWeapons'], ['processElementNotetags2', '$dataArmors'], ['processElementNotetags2', '$dataStates']
    ];
    function withBatchGain(fn) {
        var DM = window.DataManager, saved = {}, hit = false, i, k;
        function stub() { hit = true; }
        if (DM) for (i = 0; i < ELEM_REPARSE.length; i++) {
            k = ELEM_REPARSE[i][0];
            if (!saved[k] && typeof DM[k] === 'function') { saved[k] = DM[k]; DM[k] = stub; }
        }
        try { return fn(); } finally {
            for (k in saved) DM[k] = saved[k];
            if (hit) for (i = 0; i < ELEM_REPARSE.length; i++) {
                var f = saved[ELEM_REPARSE[i][0]], g = window[ELEM_REPARSE[i][1]];
                if (f && g) { try { f.call(DM, g); } catch (e) {} }
            }
        }
    }

    function itemCount(kind, id) {
        try {
            var p = party(); if (!p) return 0;
            var arr = dataArr(kind);
            var d = arr && arr[id];
            if (!d) return 0;
            if (isIndep(d) && !isIndepCopy(d) && typeof p.numIndependentItems === 'function') return p.numIndependentItems(d) || 0;
            if (typeof p.numItems === 'function') return p.numItems(d) || 0;
            return 0;
        } catch (e) { return 0; }
    }

    /* ==================== 作弊函数 ====================
       返回约定：'ok' | 'ok:提示' | 'warn:提示' | 'err:提示'（UI 据此弹 toast） */
    var NO_GAME = 'warn:游戏数据未就绪';
    var bypassMult = false; // 修改器自身加金币时不吃金钱倍率

    function recoverAll() {
        var p = party(); if (!p) return NO_GAME;
        var list = [];
        try { list = p.allMembers ? p.allMembers() : (p.members ? p.members() : []); } catch (e) {}
        var n = 0;
        for (var i = 0; i < list.length; i++) {
            var a = list[i]; if (!a) continue;
            try {
                // setHp 走 refresh：HP>0 时引擎自动移除战斗不能状态（复活），其余状态保留
                if (a.setHp) a.setHp(a.mhp); else a._hp = a.mhp;
                if (a.setMp) a.setMp(a.mmp); else a._mp = a.mmp;
                var mtp = typeof a.maxTp === 'function' ? a.maxTp() : 100;
                if (a.setTp) a.setTp(mtp); else a._tp = mtp;
                n++;
            } catch (e) {}
        }
        try { p.requestMotionRefresh(); } catch (e) {}
        return n ? 'ok:已回满 ' + n + ' 人' : 'warn:队伍为空';
    }
    /* 回满 + 清除全部状态：走引擎自带的 Game_BattlerBase.recoverAll（事件指令「完全恢复」的实现：
       clearStates + 满 HP/MP，gen1 的 YEP_BattleEngineCore 还会补 refresh 与战斗动作刷新），
       战斗不能也一并清掉即复活。clearStates 不分好坏，增益状态同样清除，按钮文案要写明；
       能力强化/弱化不是状态，另用 removeAllBuffs 清掉。TP 不在 recoverAll 里，单独补满 */
    /* gen1 的 krz_state_re 在战斗中缓存能力值/状态列表，只有 need_refresh 为真时 refresh 才重算
       （它在 addState/removeBuff/gainHp 等处置位，但 clearStates、addParam、changeExp 不置位）。
       修改器直接改这些数据后先置位再 refresh，否则战斗里显示和结算都还是旧值。
       只在字段已存在时置位：没有这个插件的游戏（gen2）不往存档对象上添新字段 */
    function markDirty(a) { try { if (a && 'need_refresh' in a) a.need_refresh = true; } catch (e) {} }
    function cleanseAll() {
        var p = party(); if (!p) return NO_GAME;
        var list = [];
        try { list = p.allMembers ? p.allMembers() : (p.members ? p.members() : []); } catch (e) {}
        var n = 0;
        for (var i = 0; i < list.length; i++) {
            var a = list[i]; if (!a) continue;
            try {
                if (typeof a.recoverAll === 'function') a.recoverAll();
                else { if (a.clearStates) a.clearStates(); a._hp = a.mhp; a._mp = a.mmp; }
                if (typeof a.removeAllBuffs === 'function') a.removeAllBuffs();
                var mtp = typeof a.maxTp === 'function' ? a.maxTp() : 100;
                markDirty(a);
                if (a.setTp) a.setTp(mtp); else a._tp = mtp;
                if (a.refresh) a.refresh();
                n++;
            } catch (e) {}
        }
        try { p.requestMotionRefresh(); } catch (e) {}
        return n ? 'ok:已回满并清除状态 ' + n + ' 人' : 'warn:队伍为空';
    }
    function curGold() { var p = party(); try { return p ? (typeof p.gold === 'function' ? p.gold() : (p._gold || 0)) : 0; } catch (e) { return 0; } }
    function changeGold(delta) {
        var p = party(); if (!p) return false;
        delta = Math.round(delta) || 0;
        bypassMult = true;
        try {
            if (delta > 0) p.gainGold(delta);
            else if (delta < 0) { if (p.loseGold) p.loseGold(-delta); else p.gainGold(delta); }
        } finally { bypassMult = false; }
        return true;
    }
    function setGold(v) {
        if (!party()) return NO_GAME;
        changeGold(Math.max(0, Math.round(Number(v) || 0)) - curGold());
        return 'ok:金币 = ' + curGold();
    }
    function addGold(v) {
        if (!party()) return NO_GAME;
        var before = curGold();
        changeGold(Number(v) || 0);
        var now = curGold();
        if (v > 0 && now === before) return 'warn:金币已达上限 ' + now;
        return 'ok:金币 = ' + now;
    }
    function itemName(kind, id) { var arr = dataArr(kind); return (arr && arr[id] && arr[id].name) || ('#' + id); }
    /* 独立物品的副本（id ≥ 原库长度）不能当本体发放：registerNewItem 对带 baseItemId 的条目直接返回自身，
       「+10」实际什么都没加却报成功。数据页已不列副本，这里挡住 Java 桥按 id 直发的情况 */
    function copyErr(d, id) { return 'err:#' + id + ' 是独立装备的实例，请对本体 #' + d.baseItemId + ' 操作'; }
    function giveItem(kind, id, qty) {
        var arr = dataArr(kind), p = party(); if (!arr || !p) return NO_GAME;
        var d = arr[id];
        if (!d) return 'err:不存在的 ID ' + id;
        if (isIndepCopy(d)) return copyErr(d, id);
        qty = Math.round(Number(qty) || 0);
        var capped = false;
        if (qty > 0 && isIndep(d)) { var room = indepRoom(p, d); if (qty > room) { qty = room; capped = true; } }
        withBatchGain(function () {
            if (qty > 0) p.gainItem(d, qty, false);
            else if (qty < 0) p.loseItem(d, -qty, false);
        });
        var msg = itemName(kind, id) + ' 持有 ' + itemCount(kind, id);
        return capped ? 'warn:' + msg + '（独立装备已达持有上限 ' + indepMax(p, d) + '）' : 'ok:' + msg;
    }
    function setItemCount(kind, id, count) {
        var arr = dataArr(kind), p = party(); if (!arr || !p) return NO_GAME;
        var d = arr[id];
        if (!d) return 'err:不存在的 ID ' + id;
        if (isIndepCopy(d)) return copyErr(d, id);
        var want = Math.max(0, Math.round(Number(count) || 0));
        var cur = itemCount(kind, id);
        // 独立物品按剩余空位截断目标值，否则「设为 9999」会照单全收地深拷贝 9999 份
        count = (want > cur && isIndep(d)) ? Math.min(want, cur + indepRoom(p, d)) : want;
        var delta = count - cur;
        // 减少走 loseItem：YEP 会经 getMatchingBaseItem 逐件移除对应副本
        withBatchGain(function () {
            if (delta > 0) p.gainItem(d, delta, false);
            else if (delta < 0) p.loseItem(d, -delta, false);
        });
        var now = itemCount(kind, id);
        if (now !== want) return 'warn:' + itemName(kind, id) + ' 持有 ' + now + '（受上限限制）';
        return 'ok:' + itemName(kind, id) + ' 持有 ' + now;
    }
    /* 批量发放：跳过数据库里的空名占位条目；物品跳过"重要物品/隐藏物品"（itypeId 2/3/4），
       剧情钥匙类道具批量塞进背包可能打乱任务流程，需要的话在数据页单独给。
       独立物品（gen1 武器/防具）每件都是一份进存档的深拷贝，×99 会生成近 50 万份直接卡死：
       每种只给 1 件、已持有的跳过、总数不超过类型上限 */
    function giveAll(kind, count) {
        var arr = dataArr(kind), p = party(); if (!arr || !p) return NO_GAME;
        return withBatchGain(function () {
            var n = 0, capped = false, owned = null, room = 0, maxN = 0;
            // 上界先固定：独立物品每发 1 件就往数组末尾追加副本，用实时 length 会把新副本再遍历一遍
            var len = arr.length;
            for (var i = 1; i < len; i++) {
                var d = arr[i];
                if (!d || !d.name || isIndepCopy(d)) continue;
                if (kind === 'item' && d.itypeId && d.itypeId !== 1) continue;
                if (isIndep(d)) {
                    // 持有统计与剩余空位只算一次，之后自己记账（getIndependentItemTypeCur 每次都要重建列表）
                    if (!owned) { owned = indepCounts(kind, arr); room = indepRoom(p, d); maxN = indepMax(p, d); }
                    if (owned[i]) continue;
                    if (room <= 0) { capped = true; break; }
                    try { p.gainItem(d, 1, false); n++; room--; } catch (e) {}
                    continue;
                }
                try { p.gainItem(d, count, false); n++; } catch (e) {}
            }
            if (capped) return 'warn:已发放 ' + n + ' 种，独立装备已达持有上限 ' + maxN;
            if (owned && !n) return 'warn:每种都已持有，无需发放';
            return 'ok:已发放 ' + n + ' 种' + (owned ? '（独立装备每种 1 件）' : '');
        });
    }
    function inParty(id) { var p = party(); try { return !!(p && p._actors && p._actors.indexOf(id) >= 0); } catch (e) { return false; } }
    function partyAdd(id) {
        var p = party(); if (!p) return NO_GAME;
        id = id | 0;
        if (!window.$dataActors || !$dataActors[id]) return 'err:不存在的角色 ' + id;
        if (!inParty(id)) p.addActor(id);
        return inParty(id) ? 'ok:已入队' : 'err:入队失败';
    }
    function partyRemove(id) {
        var p = party(); if (!p) return NO_GAME;
        id = id | 0;
        if (inParty(id)) {
            if (p._actors.length <= 1) return 'warn:队伍至少保留一人';
            p.removeActor(id);
        }
        return 'ok:已离队';
    }
    function skillLearn(actorId, skillId) { var a = actorById(actorId | 0, true); if (!a) return 'err:角色不存在'; a.learnSkill(skillId | 0); return 'ok:已学习'; }
    function skillForget(actorId, skillId) { var a = actorById(actorId | 0, true); if (!a) return 'err:角色不存在'; a.forgetSkill(skillId | 0); return 'ok:已遗忘'; }
    function setSwitch(id, v) { if (!window.$gameSwitches) return NO_GAME; $gameSwitches.setValue(id, !!v); return 'ok:开关 #' + id + ' = ' + (v ? 'ON' : 'OFF'); }
    function setVar(id, v) { if (!window.$gameVariables) return NO_GAME; $gameVariables.setValue(id, v); return 'ok:变量 #' + id + ' = ' + v; }
    function actorRecover(actorId) {
        var a = actorById(actorId | 0, true); if (!a) return 'err:角色不存在';
        try {
            a.setHp(a.mhp); a.setMp(a.mmp);
            a.setTp(typeof a.maxTp === 'function' ? a.maxTp() : 100);
        } catch (e) { return 'err:' + e.message; }
        return 'ok:已全恢复';
    }
    function setActorLevel(actorId, lv) {
        var a = actorById(actorId | 0, true); if (!a) return 'err:角色不存在';
        lv = Math.max(1, Math.round(Number(lv) || 1));
        // MV 的 changeLevel(level, show) 参数是目标等级（旧版误传差值，设 50 级会变成 +40 → 50-当前）
        a.changeLevel(lv, false);
        return 'ok:' + (a.name ? a.name() + ' ' : '') + 'Lv' + a._level;
    }
    /* 全队：只取队伍里的角色（都已实例化）。不遍历 $gameActors.actor(i)：会给所有角色 new 实例并写进存档 */
    function partyList() {
        var p = party(); if (!p) return null;
        try { return p.allMembers ? p.allMembers() : (p.members ? p.members() : []); } catch (e) { return []; }
    }
    function actorMaxLv(a) { try { return typeof a.maxLevel === 'function' ? a.maxLevel() : 99; } catch (e) { return 99; } }
    /* 满级走 changeLevel → changeExp（不经 gainExp，经验倍率钩子不叠加），沿途 levelUp 按职业 learnings
       学技能；show 传 false，否则每升一级都排一条升级消息框，几十级就是几十个对话框 */
    function actorMaxLevel(actorId) {
        var a = actorById(actorId | 0, true); if (!a) return 'err:角色不存在';
        var max = actorMaxLv(a);
        if (a._level >= max) return 'warn:已是最高等级 Lv' + a._level;
        markDirty(a);
        a.changeLevel(max, false);
        return 'ok:' + (a.name ? a.name() + ' ' : '') + 'Lv' + a._level;
    }
    function partyMaxLevel() {
        var list = partyList(); if (!list) return NO_GAME;
        var n = 0;
        for (var i = 0; i < list.length; i++) {
            var a = list[i]; if (!a || typeof a.changeLevel !== 'function') continue;
            try { var max = actorMaxLv(a); if (a._level < max) { markDirty(a); a.changeLevel(max, false); n++; } } catch (e) {}
        }
        if (!list.length) return 'warn:队伍为空';
        return n ? 'ok:' + n + ' 人已升到满级' : 'warn:已全部满级';
    }
    /* 学会当前职业成长表（$dataClasses[职业].learnings）里的全部技能，不看习得等级：
       比在几千条 $dataSkills 里逐个找安全，不会学到敌人专用/剧情技能。返回新学会的个数 */
    function learnClassOf(a) {
        var c = null, n = 0;
        try { c = typeof a.currentClass === 'function' ? a.currentClass() : (window.$dataClasses && $dataClasses[a._classId]); } catch (e) {}
        var ls = (c && c.learnings) || [];
        for (var i = 0; i < ls.length; i++) {
            var sid = ls[i] && ls[i].skillId;
            if (!sid || !window.$dataSkills || !$dataSkills[sid]) continue;
            if (typeof a.isLearnedSkill === 'function' && a.isLearnedSkill(sid)) continue;
            a.learnSkill(sid); n++;
        }
        return n;
    }
    function learnClassSkills(actorId) {
        var a = actorById(actorId | 0, true); if (!a) return 'err:角色不存在';
        var n = 0;
        try { n = learnClassOf(a); } catch (e) { return 'err:' + e.message; }
        return n ? 'ok:新学会 ' + n + ' 个职业技能' : 'warn:职业技能已全部学会';
    }
    function partyClassSkills() {
        var list = partyList(); if (!list) return NO_GAME;
        if (!list.length) return 'warn:队伍为空';
        var n = 0;
        for (var i = 0; i < list.length; i++) { if (list[i]) { try { n += learnClassOf(list[i]); } catch (e) {} } }
        return n ? 'ok:全队新学会 ' + n + ' 个职业技能' : 'warn:职业技能已全部学会';
    }
    /* 属性加点：引擎「增减能力值」的正规入口 addParam（写 _paramPlus 后 refresh，随存档保存，永久）。
       只做增量，不提供「设为」：gen1 的 Star_PetSystem / Star_Warehouse 自己对 _paramPlus 做 ± 记账，
       覆盖写会把宠物/仓库加成算乱。实际值还要乘 paramRate/buff 并受上限夹住，加完回读 param() */
    var PARAM_FALLBACK = ['最大HP', '最大MP', '攻击力', '防御力', '魔法攻击', '魔法防御', '敏捷', '幸运'];
    function paramName(pid) {
        var s = '';
        try { if (window.TextManager && typeof TextManager.param === 'function') s = TextManager.param(pid); } catch (e) {}
        return s || PARAM_FALLBACK[pid] || ('#' + pid);
    }
    function addActorParam(actorId, pid, delta) {
        var a = actorById(actorId | 0, true); if (!a) return 'err:角色不存在';
        pid = pid | 0; delta = Math.round(Number(delta) || 0);
        if (pid < 0 || pid > 7 || !delta) return 'warn:无效参数';
        if (typeof a.addParam !== 'function') return 'err:加点功能不可用';
        markDirty(a);
        a.addParam(pid, delta);
        var v = '';
        try { v = a.param(pid); } catch (e) {}
        return 'ok:' + paramName(pid) + ' = ' + v;
    }
    /* 详情页显示用：8 项当前实际值（未实例化的角色返回 null，不为看一眼去实例化） */
    function actorParams(actorId) {
        var a = actorById(actorId | 0, false); if (!a || typeof a.param !== 'function') return null;
        var out = [];
        for (var i = 0; i < 8; i++) { var v = ''; try { v = a.param(i); } catch (e) {} out.push({ id: i, name: paramName(i), value: v }); }
        return out;
    }
    /* 兼容 Java 桥旧命令 actor:<id>:<hp|mp|tp|level>:<v> */
    function setActor(actorId, field, v) {
        if (field === 'level') return setActorLevel(actorId, v);
        var a = actorById(actorId | 0, true); if (!a) return 'err:角色不存在';
        if (field === 'hp') a.setHp(v | 0); else if (field === 'mp') a.setMp(v | 0); else if (field === 'tp') a.setTp(v | 0);
        return 'ok';
    }
    function transfer(mapId, x, y) {
        var p = window.$gamePlayer; if (!p) return NO_GAME;
        mapId = mapId | 0;
        if (!window.$dataMapInfos || !$dataMapInfos[mapId]) return 'err:不存在的地图 ' + mapId;
        if (inBattle()) return 'warn:战斗中无法传送';
        p.reserveTransfer(mapId, Math.max(0, x | 0), Math.max(0, y | 0), p.direction ? p.direction() : 2, 0);
        return 'ok:传送中…';
    }
    /* 传送书签：存在 WebView 的 localStorage（每个 APK 各一份），与存档槽无关、不写进游戏存档。
       上限 20 条，满了提示删旧的而不是悄悄挤掉。跳转复用 transfer（地图被删 / 战斗中由它拦下） */
    var BM_KEY = 'rmmod-bookmarks', BM_MAX = 20;
    function getBookmarks() {
        var out = [];
        try {
            var arr = JSON.parse(localStorage.getItem(BM_KEY) || '[]');
            if (arr && arr.length) for (var i = 0; i < arr.length; i++) {
                var b = arr[i];
                if (b && (b.mapId | 0) > 0) out.push({ mapId: b.mapId | 0, x: b.x | 0, y: b.y | 0, name: String(b.name || ('MAP' + b.mapId)) });
            }
        } catch (e) {}
        return out;
    }
    function saveBookmarks(list) { try { localStorage.setItem(BM_KEY, JSON.stringify(list)); return true; } catch (e) { return false; } }
    function addBookmark() {
        var p = window.$gamePlayer;
        if (!p || !onMap()) return 'warn:请进入地图后再收藏';
        var mapId = $gameMap.mapId(), x = p.x | 0, y = p.y | 0;
        var list = getBookmarks();
        for (var i = 0; i < list.length; i++) {
            if (list[i].mapId === mapId && list[i].x === x && list[i].y === y) return 'warn:该位置已收藏';
        }
        if (list.length >= BM_MAX) return 'warn:书签已满 ' + BM_MAX + ' 条，请先删除';
        // 显示名优先，没设显示名的地图（gen1 常见）退回编辑器里的地图名
        var name = '';
        try { name = $gameMap.displayName ? $gameMap.displayName() : ''; } catch (e) {}
        if (!name) { try { name = ($dataMapInfos[mapId] && $dataMapInfos[mapId].name) || ''; } catch (e) {} }
        list.push({ mapId: mapId, x: x, y: y, name: name || ('MAP' + mapId) });
        if (!saveBookmarks(list)) return 'err:书签保存失败';
        return 'ok:已收藏 ' + (name || ('MAP' + mapId)) + ' (' + x + ',' + y + ')';
    }
    function removeBookmark(idx) {
        var list = getBookmarks();
        idx = idx | 0;
        if (idx < 0 || idx >= list.length) return 'err:书签不存在';
        list.splice(idx, 1);
        return saveBookmarks(list) ? 'ok:已删除书签' : 'err:书签保存失败';
    }
    function gotoBookmark(idx) {
        var b = getBookmarks()[idx | 0];
        if (!b) return 'err:书签不存在';
        return transfer(b.mapId, b.x, b.y);
    }
    /* 强杀的免疫目标还会被复活：gen1 的 YEP_BattleEngineCore 在回合开始（Game_Unit.onTurnStart）和
       回合结束（refreshAllMembers）对全体 refresh，refresh 抹掉抗性状态 → 死亡撤销、0 HP 继续行动，
       实测下一回合一开始木桩就站起来了。只给这只敌人实例包一层 refresh：仍是 0 HP 却丢了死亡状态时
       重新压回去；被技能正常复活的 HP 已 >0，不受影响。Game_Enemy 不进存档，实例上的包装随战斗结束丢弃 */
    function pinDeath(e) {
        if (e.__rmPinned || typeof e.refresh !== 'function') return;
        var R = e.refresh;
        e.refresh = function () {
            var r = R.apply(this, arguments);
            try {
                if (this.hp === 0 && this.isAppeared() && !this.isDeathStateAffected()) this.addNewState(this.deathStateId());
            } catch (err) {}
            return r;
        };
        e.__rmPinned = true;
    }
    function killEnemies() {
        if (!inBattle()) return 'warn:不在战斗中';
        var list = [];
        try {
            if (window.$gameTroop && $gameTroop.aliveMembers) list = $gameTroop.aliveMembers();
            else list = (window.BattleManager && BattleManager._enemies) || [];
        } catch (e) {}
        var n = 0, immune = 0;
        for (var i = 0; i < list.length; i++) {
            var e = list[i];
            if (!e || (e.isAlive && !e.isAlive())) continue;
            try {
                e.setHp(0);
                if (e.isAlive() && e.addState && e.deathStateId) e.addState(e.deathStateId());
                /* 免疫即死（gen1 的木桩/海拉的幻影带死亡状态抗性，或身上挂着「不死之身」类状态）时
                   addState 会被 isStateResist 拒掉，敌人 0 HP 继续活着、战斗结束不了。
                   addNewState 先 die() 再直接压入死亡状态，不查抗性。
                   之后不能调 refresh：Game_BattlerBase.refresh 会把抗性列表里的状态全部抹掉，死亡状态当场被撤销 */
                if (e.isAlive() && e.addNewState && e.deathStateId) { e.addNewState(e.deathStateId()); if (!e.isAlive()) pinDeath(e); }
                // 只对真正死掉的播倒下效果：还活着的敌人播完会被 Sprite_Enemy 立刻重新显现，提示还会虚报
                if (e.isAlive()) { immune++; continue; }
                if (e.performCollapse) e.performCollapse();
                n++;
            } catch (err) {}
        }
        if (!n) return immune ? 'warn:' + immune + ' 个敌人无法击杀' : 'warn:没有存活的敌人';
        return 'ok:已击杀 ' + n + ' 个敌人' + (immune ? '（' + immune + ' 个无法击杀）' : '');
    }
    /* 走引擎的中止流程（事件指令「中止战斗」用的也是 abort）：下一个非忙碌帧由 checkAbort 统一处理，
       会设 _escaped、播逃跑音效、计逃跑次数；直接 processAbort 不设 _escaped，全灭时 updateBattleEnd
       会转 Game Over，且在动作序列中途同步打断，不在引擎的安全点 */
    function escapeBattle() {
        if (!inBattle()) return 'warn:不在战斗中';
        var BM = window.BattleManager; if (!BM) return NO_GAME;
        try {
            // 胜利/战败结算中再中止会第二次触发战斗结束回调（事件分支可能从「胜利」被改成「逃跑」）
            if (BM.isBattleEnd && BM.isBattleEnd()) return 'warn:战斗已在结算中';
            if (BM.isAborting && BM.isAborting()) return 'warn:正在脱离战斗';
            if (typeof BM.abort === 'function') BM.abort();
            else { BM._escaped = true; BM.processAbort(); }
        } catch (e) { return 'err:' + e.message; }
        return 'ok:正在脱离战斗';
    }
    function pushScene(name) {
        var map = { Item: 'Scene_Item', Skill: 'Scene_Skill', Equip: 'Scene_Equip', Status: 'Scene_Status', Menu: 'Scene_Menu', Options: 'Scene_Options' };
        var cls = sceneClass(map[name]); if (!cls || !window.SceneManager) return 'err:场景不可用'; SceneManager.push(cls); return 'ok';
    }
    function repair(what) {
        try {
            if (what === 'fadein') {
                $gameScreen.startFadeIn(30);
                if ($gameScreen.startTint) $gameScreen.startTint([0, 0, 0, 0], 30);
                return 'ok:画面已恢复';
            } else if (what === 'clearpics') { $gameScreen.clearPictures(); return 'ok:已清除图片'; }
            else if (what === 'clearevent') {
                /* 解释器对象一直存在，要看 isRunning。用 terminate 而不是 clear：terminate 只清 _list、保留 _eventId，
                   下一帧 Game_Map.updateInterpreter 会自己 unlockEvent + clear；clear 会先把 _eventId 清零，
                   触发事件的 NPC 就一直处于锁定状态（不再走动、始终面朝玩家）直到重进地图。
                   并行事件各有自己的解释器，不经过这里 */
                var it = window.$gameMap && $gameMap._interpreter;
                if (!it || !it.isRunning || !it.isRunning()) return 'warn:没有运行中的事件';
                var eid = it.eventId ? it.eventId() : 0;
                var ev = (eid > 0 && $gameMap.event) ? $gameMap.event(eid) : null;
                if (it.terminate) it.terminate(); else it.clear();
                // 收掉残留的对话/选项窗口
                try { if (window.$gameMessage && $gameMessage.isBusy && $gameMessage.isBusy()) $gameMessage.clear(); } catch (e) {}
                // 自动执行事件下一帧会被 setupStartingEvent 从头再启动
                if (ev && ev._trigger === 3) return 'warn:已中止，但这是自动执行事件，会重新触发；可传送离开';
                return 'ok:已中止事件';
            } else if (what === 'clearmove') {
                if (!$gamePlayer) return NO_GAME;
                $gamePlayer._moveRouteForcing = false;
                if ($gamePlayer.clearMoveRoute) $gamePlayer.clearMoveRoute();
                return 'ok:已解除强制移动';
            } else if (what === 'tomap') {
                var SM = sceneClass('Scene_Map'); if (!SM) return 'err:场景不可用';
                if (!onMap()) return 'warn:请先进入游戏';
                SceneManager.goto(SM); return 'ok:已返回地图';
            } else if (what === 'title') {
                var ST = sceneClass('Scene_Title'); if (!ST) return 'err:场景不可用';
                SceneManager.goto(ST); return 'ok:已返回标题';
            }
        } catch (e) { return 'err:' + e.message; }
        return 'err:未知操作';
    }
    /* 当前存档槽：gen1 把 1~5 号存档当作 5 个独立角色，公共事件按开关设 $gamePlayer.SaveGameId 再
       saveGame(SaveGameId)（挂机自动存档、宠物合成也存这个槽）。写死槽 1 会把别的角色的档整个覆盖掉。
       SaveGameId 是 $gamePlayer 自身字段、随存档保存；没有它的游戏（gen2）退回引擎最近一次存/读的槽。
       不用 latestSavefileId：它取最新的档，可能是另一个角色 */
    function maxSlots() {
        var max = 20;
        try { if (window.DataManager && DataManager.maxSavefiles) max = DataManager.maxSavefiles() | 0; } catch (e) {}
        // 个别游戏把上限设得很大，选槽 UI 只列前 99 个
        return Math.max(1, Math.min(99, max || 20));
    }
    function curSlot() {
        var n = 0;
        try { n = parseInt(window.$gamePlayer && $gamePlayer.SaveGameId, 10) || 0; } catch (e) {}
        if (!n) { try { n = DataManager.lastAccessedSavefileId ? DataManager.lastAccessedSavefileId() : 0; } catch (e) {} }
        return (n >= 1 && n <= maxSlots()) ? n : 1;
    }
    /* 槽号规范化：0/缺省 = 当前槽；越界返回 0 由调用方报错（不悄悄夹到别的槽去覆盖） */
    function pickSlot(id) {
        id = id | 0;
        if (!id) return curSlot();
        return (id >= 1 && id <= maxSlots()) ? id : 0;
    }
    function hasSave(id) {
        id = pickSlot(id); if (!id) return false;
        try { return !!(window.DataManager && DataManager.isThisGameFile(id)); } catch (e) { return false; }
    }
    /* 选槽 UI 用：每槽是否有档 + 游戏时长。isThisGameFile/loadSavefileInfo 每次都重新解析全局存档信息，
       只在打开面板、存读档后调用，不进每秒状态刷新 */
    function slotList() {
        var out = [], max = maxSlots(), cur = curSlot();
        for (var i = 1; i <= max; i++) {
            var has = hasSave(i), pt = '';
            if (has) { try { var info = DataManager.loadSavefileInfo ? DataManager.loadSavefileInfo(i) : null; pt = (info && info.playtime) || ''; } catch (e) {} }
            out.push({ id: i, has: has, playtime: pt, cur: i === cur });
        }
        return out;
    }
    /* 与 Scene_Save / Scene_Load 对齐：存前 onBeforeSave（记录 BGM、存档次数），
       读后 onAfterLoad（恢复 BGM 等）+ 版本变更时重载地图；检查返回值，不再一律报成功。
       id 缺省为当前槽（Java 桥 save / load），面板选槽后发 save:<n> / load:<n> */
    var filePending = false;
    // MV 返回同步结果，部分插件返回 Promise。只有成功后才能清理备份或切换场景。
    function fileResult(result, label, finish) {
        function complete(ok) {
            if (ok === false) return 'err:' + label + '失败';
            return finish();
        }
        if (!result || typeof result.then !== 'function') return complete(result);
        filePending = true;
        return Promise.resolve(result).then(complete).then(function (msg) {
            filePending = false;
            return msg;
        }, function (err) {
            filePending = false;
            return 'err:' + label + '失败：' + String(err && err.message || err);
        });
    }
    function quickSave(slot) {
        if (!window.DataManager || !DataManager.saveGame) return 'err:存档功能不可用';
        if (inBattle()) return 'warn:战斗中不能存档';
        if (!onMap()) return 'warn:请进入游戏后再存档';
        var id = pickSlot(slot);
        if (!id) return 'err:无效的存档槽 ' + slot + '（1~' + maxSlots() + '）';
        try {
            try { if ($gameSystem && $gameSystem.onBeforeSave) $gameSystem.onBeforeSave(); } catch (e) {}
            return fileResult(DataManager.saveGame(id), '存档', function () {
                // 与游戏自己的存档事件一致：存成功后删掉 saveGame 先行写出的备份（gen1 备份是单独的文件）
                try { if (window.StorageManager && StorageManager.cleanBackup) StorageManager.cleanBackup(id); } catch (e) {}
                return 'ok:已存档到槽 ' + id;
            });
        } catch (e) { return 'err:' + e.message; }
    }
    function quickLoad(slot) {
        /* 战斗中读档/新游戏：换掉 $gameParty 后 Scene_Battle.terminate 会把战斗结算作用到新队伍上
           （gen1 挂机插件还会按新存档的设置自动吃药）。必须在换对象之前判断，换完 inBattle() 恒为假 */
        if (inBattle()) return 'warn:战斗中不能读档，请先脱离战斗';
        var id = pickSlot(slot);
        if (!id) return 'err:无效的存档槽 ' + slot + '（1~' + maxSlots() + '）';
        if (!hasSave(id)) return 'warn:槽 ' + id + ' 没有存档';
        var SM = sceneClass('Scene_Map'); if (!SM) return 'err:场景不可用';
        try {
            return fileResult(DataManager.loadGame(id), '读档', function () {
                try { if ($gameSystem.onAfterLoad) $gameSystem.onAfterLoad(); } catch (e) {}
                try {
                    if (window.$dataSystem && $gameSystem.versionId && $gameSystem.versionId() !== $dataSystem.versionId) {
                        $gamePlayer.reserveTransfer($gameMap.mapId(), $gamePlayer.x, $gamePlayer.y);
                        $gamePlayer.requestMapReload();
                    }
                } catch (e) {}
                SceneManager.goto(SM);
                return 'ok:已读取槽 ' + id;
            });
        } catch (e) { return 'err:' + e.message; }
    }
    function newGame() {
        if (inBattle()) return 'warn:战斗中不能开始新游戏，请先脱离战斗';
        var SM = sceneClass('Scene_Map'); if (!SM) return 'err:场景不可用';
        try { DataManager.setupNewGame(); SceneManager.goto(SM); return 'ok:已开始新游戏'; } catch (e) { return 'err:' + e.message; }
    }

    /* 列表数据（UI 直接调用） */
    function getList(kind) {
        var out = [];
        try {
            if (kind === 'pet' && pets525) return pets525.list();
            if (kind === 'map') {
                var mi = window.$dataMapInfos;
                for (var k in mi) { var m = mi[k]; if (m && m.name) out.push({ id: parseInt(k, 10), name: m.name, icon: 0, value: '' }); }
            } else if (kind === 'switch') {
                var sys = window.$dataSystem || null;
                var sn = sys && sys.switches;
                var sd = window.$gameSwitches ? window.$gameSwitches._data : null;
                if (sn && sn.length) for (var i = 1; i < sn.length; i++) out.push({ id: i, name: sn[i] || ('开关 ' + i), icon: 0, value: (sd && sd[i]) ? 'ON' : 'OFF' });
            } else if (kind === 'variable') {
                var sys2 = window.$dataSystem || null;
                var vn = sys2 && sys2.variables;
                var vd = window.$gameVariables ? window.$gameVariables._data : null;
                if (vn && vn.length) for (var i2 = 1; i2 < vn.length; i2++) out.push({ id: i2, name: vn[i2] || ('变量 ' + i2), icon: 0, value: (vd && vd[i2] != null) ? String(vd[i2]) : '0' });
            } else if (kind === 'actor') {
                var da = window.$dataActors || [];
                for (var i3 = 1; i3 < da.length; i3++) {
                    var d = da[i3]; if (!d || !d.name) continue;
                    // 只读"已实例化"的角色：$gameActors.actor(i) 会为所有角色批量 new Game_Actor
                    // 并永久进入存档，列表浏览不该付出这个代价
                    var inst = actorById(i3, false);
                    var inP = inParty(i3);
                    var value = inst ? ((inP ? '在队 ' : '') + 'Lv' + inst._level) : (inP ? '在队' : '');
                    out.push({ id: i3, name: d.name, icon: 0, value: value, inParty: inP });
                }
            } else {
                var src = dataArr(kind);
                if (src) {
                    var unit = kind === 'item' ? ' 个' : ' 件', indepCnt = null;
                    for (var i4 = 1, len4 = src.length; i4 < len4; i4++) {
                        try {
                            // 独立物品的副本（名字与本体相同、每件一行）不列出，持有数统一记在本体上
                            var dd = src[i4]; if (!dd || !dd.name || isIndepCopy(dd)) continue;
                            if (kind === 'skill') { out.push({ id: i4, name: dd.name, icon: dd.iconIndex || 0, value: '', count: 0 }); continue; }
                            var cnt;
                            if (isIndep(dd)) cnt = (indepCnt || (indepCnt = indepCounts(kind, src)))[i4] || 0;
                            else cnt = itemCount(kind, i4);
                            out.push({ id: i4, name: dd.name, icon: dd.iconIndex || 0, value: cnt + unit, count: cnt });
                        } catch (e2) { /* 单条坏数据跳过，不中断整个列表 */ }
                    }
                }
            }
        } catch (e) {}
        return out;
    }

    /* ==================== 钩子 ==================== */
    /* 魔改引擎在子类上重复实现了很多方法（一代 Game_Actor 自有 gainHp、Game_Player 自有
       isMapPassable；二代 Game_Actor/Game_Enemy 各有自己的 gainHp，均已实测确认），只打基类
       prototype 会被覆盖失效。hookMethod 沿原型链找到方法"实际定义层"打补丁；__rmhook 去重避免
       经多个子类重复包装（如 realMoveSpeed 被多次叠加）。
       另注意：两代引擎都没有 isPlayer() 方法，玩家判断用实例身份（self === $gamePlayer）。 */
    function hookMethod(ctor, name, make) {
        try {
            if (!ctor || !ctor.prototype) return false;
            var target = ctor.prototype, o = ctor.prototype;
            while (o) {
                if (Object.prototype.hasOwnProperty.call(o, name)) { target = o; break; }
                o = Object.getPrototypeOf(o);
            }
            var orig = target[name];
            if (typeof orig !== 'function') return false;
            if (orig.__rmhook) return false; // 已在其定义层打过
            var wrapped = make(orig);
            wrapped.__rmhook = true;
            target[name] = wrapped;
            return true;
        } catch (e) { return false; }
    }
    /* SceneManager 等是静态对象（gen2 是 hook.js 镜像出来的类本体），方法挂在对象自身而不是 prototype 上，
       hookMethod 找不到；同样用 __rmhook 去重，缺方法时静默跳过 */
    function hookObj(obj, name, make) {
        try {
            if (!obj) return false;
            var orig = obj[name];
            if (typeof orig !== 'function' || orig.__rmhook) return false;
            var wrapped = make(orig);
            wrapped.__rmhook = true;
            obj[name] = wrapped;
            return true;
        } catch (e) { return false; }
    }

    /* 性能：移动/通行类钩子每帧对地图上每个角色调用（几十个事件 × 60fps）。
       - 钩子读 cfg（原始对象）而非 Vue 响应式代理：UI 加载后 state 变成 Proxy，每次读都走 get 陷阱；
         Proxy 写入会同步落到同一个原始对象，所以 cfg 永远是最新值。
       - 由 make(orig) 直接生成包装函数，用 orig.apply(this, arguments) 透传：旧写法
         wrap(this, arguments, orig) 把 arguments 传给另一个函数，每次调用都要分配 arguments 对象。
       - 先判开关再判玩家（二代 $gamePlayer 是 getter，开关关闭时不触发）。 */
    /* 倍率/加成类钩子的防重入。__rmhook 只认方法定义层的那个函数：若某个插件在我们装钩子之后
       用别名方式（var _old = X.prototype.m; X.prototype.m = function(){ _old.call(this) }）重定义，
       旧包装就藏进了调用链，补装时又包一层，同一次调用吃两遍倍率（gen1 的 makeDropItems 实测链路可致掉落 m²）。
       记录"正在最外层加成中"的实例：内层包装见到同一实例直接透传。按实例而不是全局记，
       插件在加成过程中顺带给别的角色 gainExp 时，那个角色的加成照常生效。
       放在模块级（不在 installHooks 里）：每次补装都会生成新闭包，必须所有代际的包装共用一份；
       用数组而不是在实例上打标记：Game_Actor/Game_Party 会被序列化进存档 */
    var hookBusy = { exp: [], gold: [], drop: [], spd: [] };
    function runOnce(key, self, args, orig, apply) {
        var busy = hookBusy[key];
        if (busy.indexOf(self) >= 0) return orig.apply(self, args);
        busy.push(self);
        try { return apply(); } finally { var bi = busy.lastIndexOf(self); if (bi >= 0) busy.splice(bi, 1); }
    }

    function installHooks() {
        var ok = 0;
        function H(ctor, name, make) { if (hookMethod(ctor, name, make)) ok++; }
        function HO(obj, name, make) { if (hookObj(obj, name, make)) ok++; }
        var G = function (n) { try { return window[n] || null; } catch (e) { return null; } };

        /* 倍率 */
        H(G('Game_Actor'), 'gainExp', function (orig) {
            return function (exp) {
                if (!(exp > 0) || cfg.expmult === 1) return orig.apply(this, arguments);
                var self = this, args = arguments;
                return runOnce('exp', self, args, orig, function () {
                    args[0] = Math.round(exp * cfg.expmult);
                    return orig.apply(self, args);
                });
            };
        });
        H(G('Game_Party'), 'gainGold', function (orig) {
            return function (amount) {
                if (bypassMult || !(amount > 0) || cfg.goldmult === 1) return orig.apply(this, arguments);
                var self = this, args = arguments;
                return runOnce('gold', self, args, orig, function () {
                    args[0] = Math.round(amount * cfg.goldmult);
                    return orig.apply(self, args);
                });
            };
        });
        /* 伤害：一击必杀只对"我方打敌方"生效（混乱时我方互殴不秒队友）；
           无敌在伤害源头把我方受到的正伤害归零（注意 subject 是方法必须调用） */
        H(G('Game_Action'), 'makeDamageValue', function (orig) {
            return function (target) {
                var v = orig.apply(this, arguments);
                if (!(v > 0) || !(cfg.invincible || cfg.onehit)) return v;
                if (cfg.invincible && isActorObj(target)) return 0;
                if (cfg.onehit && target && !isActorObj(target)) {
                    var su = null;
                    try { su = (typeof this.subject === 'function') ? this.subject() : this.subject; } catch (e) {}
                    if (isActorObj(su)) v = Math.max(v, ((target.mhp || target.hp || 99999) * 10));
                }
                return v;
            };
        });
        /* 必中 / 必暴击：Game_Action.apply 用 random >= itemHit 判未命中、random < itemEva 判闪避、
           random < itemCri 判暴击，返回 1/0/1 即可锁定结果。gen1 的 YEP_HitAccuracy 整体重写了
           itemHit/itemEva，Olivia_AntiPlayerStress、dsPassiveSkill 又在其上包装，这里包的是插件加载完后的
           最终实现，覆盖返回值对它们都有效。和一击必杀一样只限我方打敌方：混乱互殴、给队友的技能不受影响 */
        function mineVsFoe(act, target) {
            if (!target || isActorObj(target)) return false;
            var su = null;
            try { su = (typeof act.subject === 'function') ? act.subject() : act.subject; } catch (e) {}
            return isActorObj(su);
        }
        H(G('Game_Action'), 'itemHit', function (orig) {
            return function (target) { return (cfg.surehit && mineVsFoe(this, target)) ? 1 : orig.apply(this, arguments); };
        });
        H(G('Game_Action'), 'itemEva', function (orig) {
            return function (target) { return (cfg.surehit && mineVsFoe(this, target)) ? 0 : orig.apply(this, arguments); };
        });
        H(G('Game_Action'), 'itemCri', function (orig) {
            return function (target) {
                if (cfg.alwayscrit && mineVsFoe(this, target)) {
                    // 保留数据库的「可暴击」判定：不可暴击的技能被强行暴击会走 applyCritical，伤害公式之外凭空翻倍
                    var it = null;
                    try { it = this.item(); } catch (e) {}
                    if (it && it.damage && it.damage.critical) return 1;
                }
                return orig.apply(this, arguments);
            };
        });
        /* 道具不消耗：战斗/菜单使用道具最终都走 Game_Party.consumeItem（Game_Battler.consumeItem 转调，
           gen1 的 Star_ItemTop 快捷使用也直接调它），它只对可消耗的普通物品 loseItem(1)。
           只拦这一个入口：事件「增减物品」、商店出售、合成扣材料走的是 loseItem，不受影响 */
        H(G('Game_Party'), 'consumeItem', function (orig) {
            return function () { if (!cfg.infitem) return orig.apply(this, arguments); };
        });
        /* 游戏加速：MV 主循环是定步长累加器，updateMain 里 _accumulator += 本帧耗时，
           再按 1/60s 一步循环 updateInputData → changeScene → updateScene。原函数跑完后往累加器多补
           「本帧耗时 ×(倍率-1)」，下一帧就多跑相应步数：每步都先 updateInputData，同一次点按/确认在
           第二步就不再是 triggered，不会被处理多遍（直接多调 scene.update() 会）。
           面板是独立的 DOM/Vue，不经过这个循环，不受影响；BGM 按真实时间播放，不会跟着变快。
           补的耗时封顶 0.05s（≈20fps）：逻辑本来就跑不满时不再往上叠，避免越慢越补、越补越慢。
           ×1 时只多一次比较；字段缺失（gen2 改名、iOS 分支不走累加器）时原样透传 */
        HO(G('SceneManager'), 'updateMain', function (orig) {
            return function () {
                var m = cfg.gamespeed;
                if (!(m > 1)) return orig.apply(this, arguments);
                var t0 = this._currentTime;
                var r = orig.apply(this, arguments);
                if (typeof t0 === 'number' && typeof this._currentTime === 'number' && typeof this._accumulator === 'number') {
                    var dt = (this._currentTime - t0) / 1000;
                    if (dt > 0) this._accumulator += Math.min(dt, 0.05) * (m - 1);
                }
                return r;
            };
        });
        /* 无敌/免消耗：逐类打（覆盖子类自有实现），且只作用于我方——
           旧版不分敌我，开无敌后敌人同样不掉血、敌人放技能同样免消耗 */
        var battlers = [G('Game_Actor'), G('Game_Enemy'), G('Game_Battler')];
        for (var bi = 0; bi < battlers.length; bi++) {
            var C = battlers[bi];
            if (!C) continue;
            H(C, 'gainHp', function (orig) {
                return function (value) {
                    if (cfg.invincible && value < 0 && isActorObj(this)) arguments[0] = 0;
                    return orig.apply(this, arguments);
                };
            });
            H(C, 'addState', function (orig) {
                return function (stateId) {
                    // 无敌时挡掉"即死"类状态（即死技能/事件直接附加战斗不能，不经过 gainHp）
                    if (cfg.invincible && isActorObj(this)) {
                        try { if (this.deathStateId && stateId === this.deathStateId()) return; } catch (e) {}
                    }
                    return orig.apply(this, arguments);
                };
            });
            H(C, 'skillMpCost', function (orig) {
                return function () { return (cfg.noskill && isActorObj(this)) ? 0 : orig.apply(this, arguments); };
            });
            H(C, 'skillTpCost', function (orig) {
                return function () { return (cfg.noskill && isActorObj(this)) ? 0 : orig.apply(this, arguments); };
            });
            /* 以下三个是插件方法（gen1：YEP_SkillCore 的 HP 消耗、YEP_X_SkillCooldowns 的冷却/预热），
               没装插件时方法不存在，hookMethod 直接跳过。冷却判定在 meetsSkillConditions 里调
               cooldown()/warmup() > 0，我方读到 0 就能连放；_cooldownTurns 本身照常写入、逐回合递减
               （插件里「取已有冷却再叠加」的几处会按 0 起算，只会更短），关掉开关后剩余冷却照常生效。技能耗材（YEP_X_SkillCostItems）扣的是真实道具，不在此列 */
            H(C, 'skillHpCost', function (orig) {
                return function () { return (cfg.noskill && isActorObj(this)) ? 0 : orig.apply(this, arguments); };
            });
            H(C, 'cooldown', function (orig) {
                return function () { return (cfg.noskill && isActorObj(this)) ? 0 : orig.apply(this, arguments); };
            });
            H(C, 'warmup', function (orig) {
                return function () { return (cfg.noskill && isActorObj(this)) ? 0 : orig.apply(this, arguments); };
            });
        }
        /* 移动：穿墙同时打 isMapPassable（地形）与 isThrough（事件/NPC 碰撞），只对玩家生效；
           移速加成：跟随者的 realMoveSpeed 取自玩家，自动同步 */
        var movers = [G('Game_Player'), G('Game_Character'), G('Game_Event'), G('Game_CharacterBase')];
        for (var mi = 0; mi < movers.length; mi++) {
            var M = movers[mi];
            if (!M) continue;
            H(M, 'isMapPassable', function (orig) {
                return function () {
                    if (cfg.through && this === window.$gamePlayer) return true;
                    return orig.apply(this, arguments);
                };
            });
            H(M, 'isThrough', function (orig) {
                return function () {
                    if (cfg.through && this === window.$gamePlayer) return true;
                    return orig.apply(this, arguments);
                };
            });
            H(M, 'realMoveSpeed', function (orig) {
                return function () {
                    // 每帧对每个角色调用：加成关闭或不是玩家时直接透传，不走防重入
                    if (!cfg.movespeed || this !== window.$gamePlayer) return orig.apply(this, arguments);
                    var self = this, args = arguments;
                    return runOnce('spd', self, args, orig, function () { return orig.apply(self, args) + cfg.movespeed; });
                };
            });
        }
        H(G('Game_Player'), 'isDashButtonPressed', function (orig) {
            return function () { return cfg.dash ? true : orig.apply(this, arguments); };
        });
        /* 无遇敌：旧版 hook makeEncounterCount 返回 0——但原版该方法是"给 _encounterCount 赋值"
           而不是返回值，替换后计数器永不重置，走一步就 ≤0 触发遇敌，效果正好相反（每步遇敌）。
           改为让 canEncounter / executeEncounter 返回 false */
        H(G('Game_Player'), 'canEncounter', function (orig) {
            return function () { return cfg.noencounter ? false : orig.apply(this, arguments); };
        });
        H(G('Game_Player'), 'executeEncounter', function (orig) {
            return function () { return cfg.noencounter ? false : orig.apply(this, arguments); };
        });
        /* 5.2.5 在 dsPassiveSkill 的随机判定中读取 dropItemRate，保留游戏
           的装备、被动和难度系数。不要改 MOG 的缓存或在发奖时再乘一次。 */
        if (pets525) H(G('Game_Enemy'), 'dropItemRate', function (orig) {
            return function () {
                var self = this, args = arguments, m = cfg.dropmult;
                if (m === 1) return orig.apply(self, args);
                return runOnce('drop', self, args, orig, function () {
                    return orig.apply(self, args) * m;
                });
            };
        });
        /* 其余游戏沿用原来的数量逻辑。 */
        else H(G('Game_Enemy'), 'makeDropItems', function (orig) {
            return function () {
                var m = Math.round(cfg.dropmult) || 1;
                if (m <= 1) return orig.apply(this, arguments);
                var self = this, args = arguments;
                return runOnce('drop', self, args, orig, function () {
                    var items = orig.apply(self, args);
                    if (!items || !items.length) return items;
                    var out = [];
                    for (var i = 0; i < items.length; i++) for (var j = 0; j < m; j++) out.push(items[i]);
                    return out;
                });
            };
        });
        return ok;
    }

    function hookAll() {
        var ok = installHooks();
        /* 二代的 Game_Action/Game_Player 等由 hook.js 从混淆名补回，可能晚于 Game_Battler 就绪；
           安装是幂等的（已包装的方法带 __rmhook 会跳过），前 60s 每 2s 补装一次缺失的钩子 */
        var lateTries = 0;
        var lateTimer = setInterval(function () {
            var n = 0;
            try { n = installHooks(); } catch (e) {}
            if (n) L('late hooks installed (+' + n + ')');
            if (++lateTries >= 30) clearInterval(lateTimer);
        }, 2000);
        /* 锁定：引擎 Game_Battler 没有 update 方法（v7 包装 undefined 每次调用必抛异常，
           锁定从未生效），改用定时回写，地图/战斗都生效。指定值不超过上限 */
        setInterval(function () {
            try {
                if (!(cfg.lockhp || cfg.lockhpmax || cfg.lockmp || cfg.locktp)) return;
                var d = pActors(); if (!d) return;
                for (var i = 1; i < d.length; i++) {
                    var a = d[i]; if (!a) continue;
                    if (a.isAlive && !a.isAlive()) continue;
                    if (cfg.lockhpmax) a._hp = a.mhp;
                    else if (cfg.lockhp) a._hp = cfg.lockhpval > 0 ? Math.min(cfg.lockhpval, a.mhp) : a.mhp;
                    if (cfg.lockmp) a._mp = cfg.lockmpval > 0 ? Math.min(cfg.lockmpval, a.mmp) : a.mmp;
                    if (cfg.locktp) {
                        var mtp = typeof a.maxTp === 'function' ? a.maxTp() : 100;
                        a._tp = cfg.locktpval > 0 ? Math.min(cfg.locktpval, mtp) : mtp;
                    }
                }
            } catch (e) {}
        }, 300);
        L('cheat hooks installed (x' + ok + ')');
    }

    /* ==================== 命令表（Java 桥 + 面板快捷操作共用） ====================
       命令串格式 name:arg1:arg2…（Java 桥 ModBridge.queue 发来的就是这种串）。
       COMMANDS 是唯一的分发表：name → function(a)，a 为 name 之后按 ':' 拆开的参数字符串数组，
       返回约定同作弊函数。exec（Java 桥）与面板快捷操作（core.run）都只查这张表，
       新增/修改一个命令只改这里，不会出现两边默认值不一致（如 allitems 一处 ×1、一处 ×99）。 */
    function toInt(s) { return parseInt(s, 10); }
    // 槽号和书签必须完整匹配。parseInt 截断后再转 32 位可能误写其他槽。
    function indexArg(args, optional) {
        if (optional && !args.length) return 0;
        if (args.length !== 1 || !/^\d+$/.test(args[0])) return -1;
        var n = Number(args[0]);
        return n <= 2147483647 ? n : -1;
    }
    // 数量命令只接受完整的安全整数。单项增减允许负数，批量发放必须大于零。
    function amountArg(value, min) {
        var n = Number(value);
        if (!/^-?\d+$/.test(value) || Math.abs(n) > 9007199254740991 || n < min)
            throw new Error('金额或数量无效');
        return n;
    }
    function stockCommand(kind, mode) {
        return function (a) {
            var batch = mode === 'all', set = mode === 'set';
            var pos = batch ? 0 : 1;
            if (a.length > pos + 1) return 'err:参数过多';
            var qty = !set && a.length === pos ? 1 : amountArg(a[pos], set ? 0 : batch ? 1 : -9007199254740991);
            if (batch) return giveAll(kind, qty);
            var id = indexArg([a[0]]);
            if (id < 1 || (!set && !qty)) return 'err:物品编号或数量无效';
            return set ? setItemCount(kind, id, qty) : giveItem(kind, id, qty);
        };
    }
    var COMMANDS = {
        // 面板开关：原生悬浮球点击 → queue("menu")
        menu: function () { togglePanel(); return 'ok'; },
        menushow: function () { uiShow(true); return 'ok'; },
        menuhide: function () { uiShow(false); return 'ok'; },
        recover: function () { return recoverAll(); },
        // 回满 + 清除全部状态（含增益）与能力强化/弱化
        cleanse: function () { return cleanseAll(); },
        // maxlevel / classskills：无参数 = 全队；带角色 id 只作用于该角色
        maxlevel: function (a) { return a[0] ? actorMaxLevel(toInt(a[0])) : partyMaxLevel(); },
        classskills: function (a) { return a[0] ? learnClassSkills(toInt(a[0])) : partyClassSkills(); },
        // param:<角色>:<0~7>:<增量>，永久写入存档
        param: function (a) { return addActorParam(toInt(a[0]), toInt(a[1]), toInt(a[2])); },
        gold: function (a) { return setGold(amountArg(a.join(':'), 0)); },
        goldadd: function (a) { return addGold(amountArg(a.join(':'), -9007199254740991)); },
        item: stockCommand('item', 'add'), weapon: stockCommand('weapon', 'add'), armor: stockCommand('armor', 'add'),
        itemset: stockCommand('item', 'set'), weaponset: stockCommand('weapon', 'set'), armorset: stockCommand('armor', 'set'),
        allitems: stockCommand('item', 'all'), allweapons: stockCommand('weapon', 'all'), allarmors: stockCommand('armor', 'all'),
        partyadd: function (a) { return partyAdd(toInt(a[0])); },
        partyremove: function (a) { return partyRemove(toInt(a[0])); },
        skilllearn: function (a) { return skillLearn(toInt(a[0]), toInt(a[1])); },
        skillforget: function (a) { return skillForget(toInt(a[0]), toInt(a[1])); },
        sw: function (a) { return setSwitch(toInt(a[0]), a[1] === '1'); },
        'var': function (a) { return setVar(toInt(a[0]), parseFloat(a[1]) || 0); },
        actor: function (a) { return setActor(toInt(a[0]), a[1], toInt(a[2]) || 0); },
        map: function (a) { return transfer(toInt(a[0]), toInt(a[1]) || 0, toInt(a[2]) || 0); },
        // save / load：缺省当前槽，save:<n> / load:<n> 指定槽
        save: function (a) { var n = indexArg(a, true); return n < 0 ? 'err:存档槽号格式错误' : quickSave(n); },
        load: function (a) { var n = indexArg(a, true); return n < 0 ? 'err:存档槽号格式错误' : quickLoad(n); },
        // 传送书签：bmadd 收藏当前位置；bmgo:<序号> 传送；bmdel:<序号> 删除（序号从 0 起）
        bmadd: function () { return addBookmark(); },
        bmgo: function (a) { return gotoBookmark(indexArg(a)); },
        bmdel: function (a) { return removeBookmark(indexArg(a)); },
        newgame: function () { return newGame(); },
        scene: function (a) { return pushScene(a[0]); },
        // repair:<fadein|clearpics|clearevent|clearmove|tomap|title>
        repair: function (a) { return repair(a[0]); },
        kill: function () { return killEnemies(); },
        escape: function () { return escapeBattle(); }
    };
    // 作弊开关：命令名即状态键，每发一次切换一次；数值项：<键>:<值>（非法值由 normValue 夹回默认）
    (function () {
        function toggler(k) { return function () { toggleState(k); return 'ok'; }; }
        function setter(k) { return function (a) { setState(k, parseFloat(a[0])); return 'ok'; }; }
        for (var i = 0; i < BOOL_KEYS.length; i++) COMMANDS[BOOL_KEYS[i]] = toggler(BOOL_KEYS[i]);
        for (var k in NUM_LIMITS) COMMANDS[k] = setter(k);
    })();
    /* 按命令表执行一条命令串；未知命令返回 'unknown'，命令内部异常转成 'err:' */
    function run(cmd) {
        var c = String(cmd).split(':');
        if (!Object.prototype.hasOwnProperty.call(COMMANDS, c[0])) return 'unknown';
        if (filePending && (c[0] === 'save' || c[0] === 'load' || c[0] === 'newgame' || c[0] === 'repair'))
            return 'warn:正在存读档，请稍候';
        try { return COMMANDS[c[0]](c.slice(1)); } catch (e) { return 'err:' + e.message; }
    }
    /* Java 桥入口：在 run 外面加日志（logcat 里可对照命令与结果） */
    function exec(cmd) {
        if (!cmd) return;
        L('cmd ' + cmd);
        var r = run(cmd);
        if (r && typeof r.then === 'function') r.then(function (msg) { L('cmd result ' + msg); });
        else L('cmd result ' + r);
        return r;
    }
    /* 拉取原生命令：每次 takeCommand 都是一次同步 JS→Java 跨线程调用。
       面板关闭时 150ms 一次（点球 → 开面板的响应延迟上限）；面板打开时球已隐藏、
       几乎不会有新命令，页面不可见时也无需响应，都降到 600ms 一次 */
    var pollTick = 0;
    setInterval(function () {
        pollTick++;
        var idle = panelOpen || document.hidden;
        if (idle && (pollTick & 3) !== 0) return;
        try { if (window.MOD && window.MOD.takeCommand) { var c = window.MOD.takeCommand(); if (c) exec(c); } } catch (e) {}
    }, 150);

    /* ==================== Toast（零依赖 DOM 消息，UI 未加载也能用） ==================== */
    var toastHost = null;
    function ensureToastHost() {
        if (toastHost || !document.body) return;
        var s = document.createElement('style');
        s.textContent = [
            '#rm-toasts{position:fixed;left:0;right:0;bottom:24px;display:flex;flex-direction:column;align-items:center;gap:6px;pointer-events:none;z-index:2147483647!important}',
            '.rm-toast{padding:9px 16px;border-radius:12px;background:rgba(30,30,34,.97);border:1px solid rgba(255,255,255,.08);color:#f4f4f5;font-size:13px;box-shadow:0 8px 24px rgba(0,0,0,.5);opacity:1;transition:opacity .18s,transform .18s;max-width:80vw;pointer-events:none;animation:rmtoast .18s ease-out}',
            '.rm-toast.ok{border-color:rgba(242,179,61,.35)}',
            '.rm-toast.err{border-color:rgba(242,115,115,.45);color:#f78d8d}',
            '.rm-toast.warn{color:#ffd27a}',
            '.rm-toast.out{opacity:0;transform:translateY(8px)}',
            '@keyframes rmtoast{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}'
        ].join('\n');
        document.head.appendChild(s);
        toastHost = document.createElement('div');
        toastHost.id = 'rm-toasts';
        document.body.appendChild(toastHost);
    }
    function toast(msg, type) {
        ensureToastHost();
        if (!toastHost) return;
        // 连点时最多同时显示 3 条，避免刷屏
        while (toastHost.childNodes.length >= 3) toastHost.removeChild(toastHost.firstChild);
        var t = document.createElement('div');
        t.className = 'rm-toast' + (type ? ' ' + type : '');
        t.textContent = (type === 'err' ? '✕ ' : type === 'warn' ? '! ' : '') + msg;
        toastHost.appendChild(t);
        setTimeout(function () { t.classList.add('out'); }, 1800);
        setTimeout(function () { if (t.parentNode) t.parentNode.removeChild(t); }, 2100);
    }
    /* 按返回约定弹 toast */
    function report(r, okMsg) {
        r = r == null ? 'ok' : String(r);
        if (r.indexOf('err:') === 0) toast(r.slice(4) || '执行失败', 'err');
        else if (r.indexOf('warn:') === 0) toast(r.slice(5), 'warn');
        else if (r === 'unknown') toast('未知操作', 'err');
        else toast(r.indexOf('ok:') === 0 ? r.slice(3) : (okMsg || '已执行'), 'ok');
        return r;
    }

    /* ==================== UI 懒加载 ====================
     * vue/naive 共约 1.7MB，不再随游戏启动解析；首次点球/开面板时才依次注入：
     *   vendor/vue → vendor/naive → rmmod-ui.js（交回 initUi）→ rmmod-ui.css（等加载完再挂载，避免无样式闪烁）
     * 作弊钩子与 Java 命令通道不依赖 UI，游戏启动即生效。 */
    var uiReady = false, uiBooting = false, uiWantOpen = false;
    var panelOpen = false;  // 面板可见状态（命令轮询降频用），由 UI 经 panelChanged 同步
    var uiInit = null;      // rmmod-ui.js 执行时经 provideUi 交来的初始化函数
    var panelShow = null;   // 面板组件 setup 时经 bindPanel 交来的 showPanel(on)
    var uiCssDone = false;
    function loadScript(src, have, ok) {
        // 加载失败重试时不重复注入已成功的脚本
        if (have()) return ok();
        var el = document.createElement('script');
        el.src = src;
        el.onload = ok;
        el.onerror = function () {
            uiBooting = false; uiWantOpen = false;
            if (el.parentNode) el.parentNode.removeChild(el);
            toast('UI 组件加载失败，请重试', 'err');
        };
        document.head.appendChild(el);
    }
    function loadCss(href, done) {
        if (uiCssDone) return done();
        var finished = false;
        function fin(ok) {
            if (finished) return;
            finished = true;
            clearTimeout(timer);
            if (!ok) {
                if (el.parentNode) el.parentNode.removeChild(el);
                uiBooting = false; uiWantOpen = false;
                toast('菜单样式加载失败，请重新打开', 'err');
                return;
            }
            uiCssDone = true;
            done();
        }
        var el = document.createElement('link');
        el.rel = 'stylesheet';
        el.href = href;
        el.onload = function () { fin(true); };
        el.onerror = function () { fin(false); };
        // 部分 WebView 不触发 load，检查浏览器是否已创建样式表。
        var timer = setTimeout(function () { fin(!!el.sheet); }, 3000);
        document.head.appendChild(el);
    }
    function bootUi() {
        if (uiReady || uiBooting) return;
        uiBooting = true;
        loadScript('mod/vendor/vue.global.prod.js', function () { return !!window.Vue; }, function () {
            loadScript('mod/vendor/naive-ui.prod.js', function () { return !!window.naive; }, function () {
                loadScript('mod/rmmod-ui.js', function () { return !!uiInit; }, function () {
                    loadCss('mod/rmmod-ui.css', startUi);
                });
            });
        });
    }
    function startUi() {
        try {
            // 脚本加载成功却没交回 initUi：老 WebView 解析失败等，按初始化失败处理（可重试）
            if (!uiInit) throw new Error('rmmod-ui.js did not register');
            ensureToastHost();
            uiInit();
            uiReady = true;
        } catch (e) { L('ui init err ' + (e && e.message)); toast('UI 初始化失败', 'err'); }
        uiBooting = false;
        if (uiReady && uiWantOpen) { uiWantOpen = false; showUiPanel(true); }
    }
    function showUiPanel(on) { try { if (panelShow) panelShow(on); } catch (e) {} }
    function togglePanel() {
        if (uiReady) { showUiPanel(!panelOpen); return; }
        if (!uiBooting) toast('面板加载中…', 'warn');
        uiWantOpen = true;
        bootUi();
    }
    function uiShow(on) {
        if (uiReady) { showUiPanel(on); return; }
        uiWantOpen = !!on;
        if (on) bootUi();
    }
    /* 面板实际开关后由 UI 回调：记录可见状态，并让原生悬浮球在面板打开时藏起来，避免压在面板上 */
    function panelChanged(on) {
        panelOpen = !!on;
        try { if (window.MOD && window.MOD.setBallVisible) window.MOD.setBallVisible(!panelOpen); } catch (e) {}
    }

    /* MOD UI 元素判定（面板挂载点 / Naive 传送到 body 的弹层 / toast） */
    /* 每个触摸/指针事件都会调用（含游戏画布上的操作）：合并成一次 closest 查询 */
    var MOD_UI_SEL = '#rmmod-ui,.n-modal-container,.n-dialog-container,.v-binder-follower-container,#rm-toasts';
    function isModUiTarget(t) {
        try { return !!(t && t.closest && t.closest(MOD_UI_SEL)); } catch (e) { return false; }
    }

    /* ==================== UI 接口 ====================
     * rmmod-ui.js 只通过这个对象使用核心，不碰核心的其他变量。
     *   GAME_NAME, MOD_VER            游戏名 / MOD 版本
     *   BOOL_KEYS, NUM_LIMITS         作弊开关键 / 数值项 [最小, 最大, 默认, 小数位]（只读）
     *   reactiveState(Vue.reactive)   返回作弊状态的响应式代理，此后 setState 写代理（见「状态」一节）
     *   setState(k, v), toggleState(k)  写状态：规范化 + 防抖持久化
     *   run(cmd)                      按命令表执行命令串，返回 'ok' | 'ok:…' | 'warn:…' | 'err:…' | 'unknown'
     *   actions.*                     数据页详情用的作弊函数（数值参数，返回约定同上）
     *   getList(kind)                 数据页列表；itemCount / actorById / inBattle / onMap / curGold / hasSave 只读查询
     *   curSlot()                     游戏当前所在的存档槽（选槽默认值）；hasSave(id) 省略 id 即当前槽
 *   slotList()                    [{id, has, playtime, cur}] 1..maxSavefiles 各槽概况（选槽 UI）
 *   getBookmarks()                传送书签 [{mapId, x, y, name}]，增删/跳转走 actions 或命令 bmadd/bmgo/bmdel
 *   actorParams(id)               角色 8 项能力实际值 [{id, name, value}]，未实例化返回 null
     *   isIndepKind(kind)             该类数据是否为 YEP 独立物品（批量发放只给 ×1）
     *   toast(msg, type), report(r), L(msg)   反馈与日志
     *   isModUiTarget(el)             事件目标是否属于 MOD UI
     *   provideUi(initFn)             rmmod-ui.js 加载时交回初始化函数，由核心在样式就绪后调用
     *   bindPanel(showFn)             面板组件交回 showPanel(on)，Java 桥 menu/menushow/menuhide 经它开关
     *   panelChanged(on)              面板开关后回调核心（轮询降频 + 藏/显原生悬浮球） */
    window.__RMMOD_CORE = {
        GAME_NAME: GAME_NAME, MOD_VER: MOD_VER,
        pets: pets525,
        BOOL_KEYS: BOOL_KEYS, NUM_LIMITS: NUM_LIMITS,
        reactiveState: reactiveState,
        setState: setState, toggleState: toggleState,
        run: run,
        actions: {
            setGold: setGold, addGold: addGold, giveItem: giveItem, setItemCount: setItemCount,
            setSwitch: setSwitch, setVar: setVar, partyAdd: partyAdd, partyRemove: partyRemove,
            skillLearn: skillLearn, skillForget: skillForget, actorRecover: actorRecover,
            setActorLevel: setActorLevel, transfer: transfer,
            actorMaxLevel: actorMaxLevel, learnClassSkills: learnClassSkills, addActorParam: addActorParam,
            addBookmark: addBookmark, removeBookmark: removeBookmark, gotoBookmark: gotoBookmark
        },
        getList: getList, itemCount: itemCount, actorById: actorById,
        inBattle: inBattle, onMap: onMap, curGold: curGold, hasSave: hasSave,
        curSlot: curSlot, isIndepKind: isIndepKind,
        slotList: slotList, getBookmarks: getBookmarks, actorParams: actorParams,
        toast: toast, report: report, L: L,
        isModUiTarget: isModUiTarget,
        provideUi: function (fn) { uiInit = fn; },
        bindPanel: function (fn) { panelShow = fn; },
        panelChanged: panelChanged
    };

    /* ==================== 启动（等待游戏类就绪） ==================== */
    /* 只装作弊钩子：UI 懒加载（首次点球由 Java 桥命令触发 bootUi），
       1.7MB vendor 不拖慢游戏启动（二代带壳冷启动已 30~40s）。 */
    /* 还要等 readyState === 'complete'：本文件是页面第一个脚本，基类在 rpg_objects.js 里很早就有了，
       但上百个插件是 main.js 用 async=false 动态脚本逐个插入的，各自单独一个任务执行，
       只看基类会让首次安装落在插件加载中途（之后的别名式插件把钩子包进调用链，补装再包一层，见 hookBusy）。
       这些脚本在 load 之前插入，会推迟 load 事件，complete 时插件都已执行完。
       gen2 的类由 hook.js 补回、可能更晚，所以仍是轮询 + 后续补装，而不是只挂一次 load 监听 */
    var ready = false;
    (function pollReady() {
        try {
            if (!ready && document.readyState === 'complete' && window.Game_Battler && window.Game_Party && window.Game_Actor && window.Game_Enemy && document.body) {
                ready = true;
                try { hookAll(); } catch (e) { L('hookAll err ' + (e && e.message)); }
            }
        } catch (e) {}
        if (!ready) setTimeout(pollReady, 500);
    })();

    L('mod ' + MOD_VER + ' ready (ui lazy)');
})();
