/* RMToolboxM 面板 UI（Vue 3 + Naive UI）
 * - 由 rmmod.js 懒加载：首次打开面板时依次注入 vendor/vue、vendor/naive、本文件、rmmod-ui.css，再调用 initUi
 * - 本文件执行时只做一件事：把 initUi 交给核心（core.provideUi），挂载时机由核心决定
 * - 与核心的唯一接口是 window.__RMMOD_CORE（定义与完整说明见 rmmod.js「UI 接口」一节），不读写核心的其他变量：
 *     GAME_NAME / MOD_VER / BOOL_KEYS / NUM_LIMITS      常量
 *     reactiveState(Vue.reactive)                     取作弊状态的响应式代理（钩子仍读原始对象，见核心注释）
 *     setState / toggleState                          写状态（规范化 + 持久化）
 *     run(cmd)                                        命令表分发，与 Java 桥同一张表；快捷操作只走这里
 *     actions.*                                       数据页详情弹窗用的作弊函数（参数为数值，不经命令串）
 *     getList / itemCount / actorById / inBattle / onMap / curGold / hasSave   只读查询
 *     curSlot / isIndepKind                           存档槽号 / 是否 YEP 独立物品（快捷操作文案与确认）
 *     slotList / getBookmarks / actorParams           选槽概况 / 传送书签 / 角色 8 项能力
 *     toast / report / L                              反馈与日志
 *     isModUiTarget(el)                               事件是否来自 MOD UI
 *     bindPanel(showFn) / panelChanged(on)            面板开关的双向通知（Java 球 ↔ 面板）
 * - 写法：脚本主体 ES5（老 WebView）；模板字符串里的绑定表达式由 Vue 运行时编译，可以用箭头函数
 */
(function () {
    'use strict';
    var core = window.__RMMOD_CORE;
    if (!core) return;

    var L = core.L, toast = core.toast, report = core.report;
    var setState = core.setState, toggleState = core.toggleState;
    var BOOL_KEYS = core.BOOL_KEYS, NUM_LIMITS = core.NUM_LIMITS;
    var getList = core.getList, itemCount = core.itemCount, actorById = core.actorById;
    var inBattle = core.inBattle, onMap = core.onMap, curGold = core.curGold, hasSave = core.hasSave;
    var curSlot = core.curSlot, isIndepKind = core.isIndepKind;
    var slotList = core.slotList, getBookmarks = core.getBookmarks, actorParams = core.actorParams;
    var isModUiTarget = core.isModUiTarget;
    var A = core.actions;

    function initUi() {
        var Vue = window.Vue, naive = window.naive;
        if (!Vue || !naive) throw new Error('vendor missing');
        var h = Vue.h;
        var ref = Vue.ref, computed = Vue.computed;
        var defineComponent = Vue.defineComponent;

        /* 模板绑定响应式代理；持久化由 setState 统一负责 */
        var state = core.reactiveState(Vue.reactive);

        var uiPrefs = { tab: 'trainer', dataKind: 'item', onlyActive: false };
        try {
            var up = JSON.parse(localStorage.getItem('rmmod-ui') || 'null');
            if (up && typeof up === 'object') for (var uk in uiPrefs) if (uk in up) uiPrefs[uk] = up[uk];
        } catch (e) {}
        function saveUiPrefs(patch) {
            for (var k in patch) uiPrefs[k] = patch[k];
            try { localStorage.setItem('rmmod-ui', JSON.stringify(uiPrefs)); } catch (e) {}
        }

        /* ==================== UI 图标（SVG） ==================== */
        var ICON_PATHS = {
            shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="M9 12l2 2 4-4"/>',
            coins: '<circle cx="8" cy="8" r="6"/><path d="M16.5 6.5a6 6 0 1 1-8.8 8.4"/>',
            save: '<path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><path d="M17 21v-8H7v8"/><path d="M7 3v5h8"/>',
            archive: '<rect x="2" y="3" width="20" height="5" rx="1"/><path d="M4 8v12h16V8"/><line x1="10" y1="12" x2="14" y2="12"/>',
            refresh: '<polyline points="23 4 23 10 17 10"/><polyline points="1 20 1 14 7 14"/><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/>',
            sword: '<path d="M14.5 17.5L3 6V3h3l11.5 11.5"/><path d="M13 19l6-6"/><path d="M16 16l4 4"/><path d="M19 21l2-2"/>',
            search: '<circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>',
            box: '<path d="M21 8l-9-5-9 5v8l9 5 9-5V8z"/><path d="M3 8l9 5 9-5"/><line x1="12" y1="13" x2="12" y2="21"/>',
            map: '<polygon points="1 6 1 22 8 18 16 22 23 18 23 2 16 6 8 2 1 6"/><line x1="8" y1="2" x2="8" y2="18"/><line x1="16" y1="6" x2="16" y2="22"/>',
            heart: '<path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/>',
            logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/>',
            image: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/>',
            stop: '<circle cx="12" cy="12" r="10"/><rect x="9" y="9" width="6" height="6"/>',
            sun: '<circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/>',
            home: '<path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/>',
            plus: '<circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="16"/><line x1="8" y1="12" x2="16" y2="12"/>',
            nav: '<polygon points="3 11 22 2 13 21 11 13 3 11"/>',
            chevron: '<polyline points="9 18 15 12 9 6"/>',
            cross: '<path d="M9 3h6v6h6v6h-6v6H9v-6H3V9h6z"/>',
            trend: '<polyline points="23 6 13.5 15.5 8.5 10.5 1 18"/><polyline points="17 6 23 6 23 12"/>',
            book: '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/>',
            bookmark: '<path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/>',
            close: '<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>'
        };
        var MIcon = defineComponent({
            name: 'MIcon',
            props: { name: { type: String, required: true }, size: { type: [Number, String], default: 15 } },
            setup: function (props) {
                return function () {
                    var p = ICON_PATHS[props.name] || '';
                    if (!p) return null;
                    return h('svg', {
                        width: props.size, height: props.size, viewBox: '0 0 24 24', fill: 'none',
                        stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
                        innerHTML: p
                    });
                };
            }
        });

        /* ==================== 游戏物品 IconSet ==================== */
        /* 优先走游戏运行时管线：二代 img/ 整体加密进 pak，XHR 拿不到文件；
           ImageManager.loadSystem('IconSet') 经游戏解密管线返回 Bitmap，就绪后取 _canvas/_image
           作为裁剪源。3s 内未就绪则并行走一代的 rpgmvp XHR（密钥优先取 $dataSystem.encryptionKey），
           谁先成功用谁；加载中不重复发起。 */
        var iconSetImg = null, iconCache = {}, iconRev = ref(0), iconLoading = false;
        var iconCanvas = null, iconCtx = null; // 裁剪单个图标复用的 32x32 画布（快速滚动列表时不反复创建）
        var ICON_KEY_FALLBACK = 'a7f1bbc90496ca91cfd4c4fd6a33d161';
        function iconLoaded(src, how) {
            if (iconSetImg) return;
            iconSetImg = src; iconCache = {}; iconLoading = false;
            iconRev.value++;
            L('icon set via ' + how + ' ' + src.width + 'x' + src.height);
        }
        function loadIconSet() {
            if (iconSetImg || iconLoading) return;
            iconLoading = true;
            var xhrStarted = false;
            function startXhr() { if (!xhrStarted && !iconSetImg) { xhrStarted = true; loadIconSetXhr(); } }
            try {
                var im = window.ImageManager || (window.TK && TK.$ && TK.$.ImageMrg);
                var bmp = null;
                if (im && typeof im.loadSystem === 'function') { try { bmp = im.loadSystem('IconSet'); } catch (e) {} }
                if (bmp) {
                    var waits = 0;
                    var timer = setInterval(function () {
                        waits++;
                        var ready = false, src = null;
                        try { ready = bmp.isReady ? bmp.isReady() : false; src = bmp._canvas || bmp._image || null; } catch (e) {}
                        if (iconSetImg) { clearInterval(timer); return; }
                        if (ready && src && src.width > 0) { clearInterval(timer); iconLoaded(src, 'game pipeline'); return; }
                        if (waits === 15) startXhr();                   // 3s 未就绪：并行走 XHR
                        if (waits > 150) { clearInterval(timer); startXhr(); } // 30s 放弃管线，由 XHR 收尾
                    }, 200);
                    return;
                }
            } catch (e) { L('icon pipeline err ' + e); }
            startXhr();
        }
        function iconKeyBytes() {
            var hex = '';
            try { hex = (window.$dataSystem && $dataSystem.encryptionKey) || ''; } catch (e) {}
            if (!/^[0-9a-fA-F]{32}$/.test(hex)) hex = ICON_KEY_FALLBACK;
            var out = [];
            for (var j = 0; j < 16; j++) out.push(parseInt(hex.substr(j * 2, 2), 16));
            return out;
        }
        function loadIconSetXhr() {
            function fail(m) { L(m); if (!iconSetImg) iconLoading = false; }
            function loadImg(url) {
                var img = new Image();
                img.onload = function () { iconLoaded(img, 'xhr'); };
                img.onerror = function () { fail('icon img decode err'); };
                img.src = url;
            }
            try {
                var xhr = new XMLHttpRequest();
                xhr.open('GET', 'img/system/IconSet.rpgmvp', true);
                xhr.responseType = 'arraybuffer';
                xhr.onload = function () {
                    try {
                        if (!xhr.response || xhr.response.byteLength <= 32) { loadImg('img/system/IconSet.png'); return; }
                        var body = new Uint8Array(xhr.response, 16);
                        var key = iconKeyBytes();
                        for (var j = 0; j < 16; j++) body[j] ^= key[j];
                        loadImg(URL.createObjectURL(new Blob([body], { type: 'image/png' })));
                    } catch (e) { fail('icon err ' + e); }
                };
                xhr.onerror = function () { loadImg('img/system/IconSet.png'); };
                xhr.send();
            } catch (e) { fail('icon err ' + e); }
        }
        function iconDataUrl(index) {
            if (!iconSetImg || !(index > 0)) return null;
            if (iconCache[index] !== undefined) return iconCache[index];
            var url = null;
            try {
                var x = (index % 16) * 32, y = Math.floor(index / 16) * 32;
                if (x < iconSetImg.width && y < iconSetImg.height) {
                    if (!iconCanvas) { iconCanvas = document.createElement('canvas'); iconCanvas.width = iconCanvas.height = 32; iconCtx = iconCanvas.getContext('2d'); }
                    iconCtx.clearRect(0, 0, 32, 32);
                    iconCtx.drawImage(iconSetImg, x, y, 32, 32, 0, 0, 32, 32);
                    url = iconCanvas.toDataURL(); // 跨源污染画布会抛 SecurityError，吞掉只是不显示图标
                }
            } catch (e) { url = null; }
            iconCache[index] = url;
            return url;
        }
        function iconSrc(index) { iconRev.value; return iconDataUrl(index); }

        /* ==================== 主题（仿 RMCH dark） ==================== */
        var themeOverrides = {
            common: {
                fontSize: '13px', borderRadius: '9px', borderRadiusSmall: '7px',
                primaryColor: '#f2b33d', primaryColorHover: '#ffc65c', primaryColorPressed: '#d99a22', primaryColorSuppl: '#f2b33d',
                infoColor: '#8b8b94', infoColorHover: '#a3a3ab', infoColorPressed: '#74747c',
                successColor: '#f2b33d', successColorHover: '#ffc65c', successColorPressed: '#d99a22',
                warningColor: '#f2b33d', warningColorHover: '#ffc65c', warningColorPressed: '#d99a22',
                errorColor: '#f27373', errorColorHover: '#f78d8d', errorColorPressed: '#d95c5c',
                bodyColor: '#131316', cardColor: '#1b1b1f', modalColor: '#1b1b1f', popoverColor: '#232328',
                tableColor: '#1b1b1f', tableColorHover: 'rgba(242,179,61,0.06)', tableHeaderColor: '#1b1b1f',
                inputColor: '#232328', inputColorDisabled: '#1b1b1f', actionColor: '#232328',
                hoverColor: 'rgba(255,255,255,0.05)', borderColor: 'rgba(255,255,255,0.08)', dividerColor: 'rgba(255,255,255,0.06)',
                textColorBase: '#f4f4f5', textColor1: '#f4f4f5', textColor2: '#c8c8ce', textColor3: '#8b8b94',
                placeholderColor: '#5f5f68', closeIconColor: '#8b8b94', closeColorHover: 'rgba(255,255,255,0.06)',
                boxShadow2: '0 8px 24px rgba(0,0,0,0.5)', boxShadow3: '0 12px 36px rgba(0,0,0,0.6)'
            },
            Card: { paddingMedium: '16px 18px 18px', titleFontSizeMedium: '16px', borderRadius: '18px', borderColor: 'rgba(255,255,255,0.08)' },
            DataTable: { thPaddingSmall: '8px 12px', tdPaddingSmall: '7px 12px', thFontWeight: '500', borderRadius: '0',
                         borderColor: 'rgba(255,255,255,0.045)', tdColor: '#1b1b1f', thColor: '#1b1b1f', tdColorHover: 'rgba(242,179,61,0.06)' },
            Dialog: { borderRadius: '18px', color: '#1b1b1f', iconColorWarning: '#f2b33d' },
            Button: { fontWeight: '550', textColorPrimary: '#1c1405', textColorHoverPrimary: '#1c1405', textColorPressedPrimary: '#1c1405', textColorFocusPrimary: '#1c1405',
                      textColorWarning: '#1c1405', textColorHoverWarning: '#1c1405', textColorPressedWarning: '#1c1405', textColorFocusWarning: '#1c1405' },
            Input: { border: '1px solid transparent' }
        };

        /* ==================== 数据定义 ==================== */
        var KIND_LABELS = { item: '物品', weapon: '武器', armor: '防具', actor: '角色', map: '地图', switch: '开关', variable: '变量' };
        var KIND_ORDER = ['item', 'weapon', 'armor', 'actor', 'map', 'switch', 'variable'];
        if (core.pets) {
            KIND_LABELS.pet = '宠物';
            KIND_ORDER.splice(4, 0, 'pet');
        }
        // 作弊开关：卡片式，点整张卡切换
        var CHEAT_GROUPS = [
            { name: 'battle', title: '战斗', items: [
                { key: 'invincible', label: '无敌', desc: '免伤 · 防即死' },
                { key: 'onehit', label: '一击必杀', desc: '秒杀敌人' },
                { key: 'noskill', label: '免技能消耗', desc: '无消耗 · 无冷却' },
                { key: 'surehit', label: '必中', desc: '无视闪避' },
                { key: 'alwayscrit', label: '必暴击', desc: '每击暴击' },
                { key: 'infitem', label: '道具不消耗', desc: '使用后不减少' }
            ] },
            { name: 'move', title: '移动', items: [
                { key: 'through', label: '穿墙', desc: '无视阻挡' },
                { key: 'noencounter', label: '无遇敌', desc: '不触发战斗' },
                { key: 'dash', label: '常时奔跑', desc: '一直奔跑' }
            ] },
            { name: 'lock', title: '锁定', items: [
                { key: 'lockhp', label: '锁 HP', val: 'lockhpval' },
                { key: 'lockhpmax', label: '锁满 HP', desc: '始终满血' },
                { key: 'lockmp', label: '锁 MP', val: 'lockmpval' },
                { key: 'locktp', label: '锁 TP', val: 'locktpval' }
            ] }
        ];
        // 倍率：预设档位一点即用（替代 1~100 滑条：手机上一格只有约 2px，难以精确），另可自定义
        var RATES = [
            { key: 'expmult', label: '经验倍率', presets: [1, 2, 5, 10, 50, 100], custom: true },
            { key: 'goldmult', label: '金钱倍率', presets: [1, 2, 5, 10, 50, 100], custom: true },
            { key: 'dropmult', label: '掉落倍率', presets: [1, 2, 3, 5, 10], custom: true },
            { key: 'movespeed', label: '移速加成', presets: [0, 0.5, 1, 1.5, 2, 3], plus: true },
            // 整体加速（走路、事件演出、战斗动画都变快），BGM 不变速
            { key: 'gamespeed', label: '游戏速度', presets: [1, 2, 3, 4] }
        ];
        var LOCKS = [
            { key: 'lockhpval', label: 'HP', step: 100 },
            { key: 'lockmpval', label: 'MP', step: 100 },
            { key: 'locktpval', label: 'TP', step: 10 }
        ];
        /* 快捷操作分组。cmd 就是 Java 桥的命令串，经 core.run 走核心同一张命令表（不再另写一份分发）。
           tone: 图标配色（acc 金 / red 危险 / plain 中性）；battle: 仅战斗中可用；confirm: 执行前二次确认；
           closePanel: 切场景类操作，成功后收起面板直接看结果。
           label / confirm 可以是函数（随游戏状态变化：存档槽号、是否独立物品），label 收到 status，
           confirm 返回空值表示这次不用确认 */
        /* 批量发放：YEP 独立物品（gen1 武器/防具）核心只给每种 1 件，文案跟着改，并因为会生成上千份
           进存档的副本、耗时数秒，执行前确认 */
        function giveAllAct(kind, name, cmd, icon) {
            return {
                label: function () { return name + (isIndepKind(kind) ? ' ×1' : ' ×99'); }, cmd: cmd, tone: 'plain', icon: icon,
                confirm: function () {
                    return isIndepKind(kind) ? name.slice(1) + '是独立装备：每种发放 1 件（已持有的跳过），总数不超过持有上限，可能卡顿数秒。继续？' : null;
                }
            };
        }
        /* 存档选槽：0 = 跟随游戏当前所在的槽（每次打开面板重置回 0），点槽位后才固定到所选槽。
           slots 是各槽概况（有无存档、时长），开面板与存/读档后才刷新：isThisGameFile 每次都要
           重新解析全局存档信息，不放进每秒的状态刷新。放在 setup 外，QUICK_GROUPS 的文案函数要读 */
        var slotPick = ref(0), slots = ref([]);
        function pickedSlot() { return slotPick.value || curSlot(); }
        function refreshSlots() { try { slots.value = slotList(); } catch (e) { slots.value = []; } }
        function slotDesc(n) {
            var l = slots.value;
            for (var i = 0; i < l.length; i++) if (l[i].id === n) return l[i].playtime ? '（游戏时长 ' + l[i].playtime + '）' : '';
            return '';
        }
        var QUICK_GROUPS = [
            { title: '战斗', items: [
                { label: '全队回满', cmd: 'recover', tone: 'acc', icon: 'heart' },
                // 与「全队回满」分开：那个故意保留状态；这个回满后再解除异常状态与增益（净化）
                { label: '回满净化', cmd: 'cleanse', tone: 'acc', icon: 'cross' },
                { label: '全灭敌人', cmd: 'kill', tone: 'red', icon: 'sword', battle: true },
                { label: '逃离战斗', cmd: 'escape', tone: 'plain', icon: 'logout', battle: true }
            ] },
            { title: '物资', items: [
                giveAllAct('item', '全物品', 'allitems:99', 'box'),
                giveAllAct('weapon', '全武器', 'allweapons:99', 'sword'),
                giveAllAct('armor', '全防具', 'allarmors:99', 'shield')
            ] },
            // 只作用于队伍里的角色；永久写入存档，执行前确认
            { title: '角色', items: [
                { label: '全队满级', cmd: 'maxlevel', tone: 'acc', icon: 'trend',
                  confirm: '把队伍里所有角色升到最高等级？沿途按职业习得技能，永久写入存档。' },
                { label: '全队学技能', cmd: 'classskills', tone: 'plain', icon: 'book',
                  confirm: '让队伍里所有角色学会当前职业成长表里的全部技能（不看习得等级）？永久写入存档。' }
            ] },
            /* 存读档在打开确认框时锁定命令，确认时复查当前槽和目标槽。 */
            { title: '存档', slots: true, items: [
                { id: 'save', label: function () { return '存档 槽' + pickedSlot(); }, cmd: function () { return 'save:' + pickedSlot(); }, tone: 'acc', icon: 'save',
                  confirm: function () {
                      var n = pickedSlot(), cur = curSlot();
                      if (!hasSave(n)) return null;
                      return '覆盖存档槽 ' + n + slotDesc(n) + '？' + (n !== cur ? ' 当前进度来自槽 ' + cur + '，存到槽 ' + n + ' 相当于另存一份。' : '');
                  } },
                { id: 'load', label: function () { return '读档 槽' + pickedSlot(); }, cmd: function () { return 'load:' + pickedSlot(); }, tone: 'plain', icon: 'archive', closePanel: true,
                  confirm: function () {
                      var n = pickedSlot();
                      // 空槽不弹确认，直接让核心报「没有存档」
                      return hasSave(n) ? '读取存档槽 ' + n + slotDesc(n) + '？当前未保存的进度会丢失。' : null;
                  } },
                { label: '新游戏', cmd: 'newgame', tone: 'red', icon: 'plus', closePanel: true, confirm: '开始新游戏？当前未保存的进度会丢失。' },
                { label: '回标题', cmd: 'repair:title', tone: 'red', icon: 'home', closePanel: true, confirm: '返回标题画面？当前未保存的进度会丢失。' }
            ] },
            { title: '卡死修复', items: [
                { label: '恢复画面', cmd: 'repair:fadein', tone: 'plain', icon: 'sun' },
                { label: '清除图片', cmd: 'repair:clearpics', tone: 'plain', icon: 'image' },
                { label: '中止事件', cmd: 'repair:clearevent', tone: 'plain', icon: 'stop', confirm: '强制中止当前运行的事件？仅在剧情卡死时使用。' },
                { label: '解除移动', cmd: 'repair:clearmove', tone: 'plain', icon: 'nav' },
                { label: '返回地图', cmd: 'repair:tomap', tone: 'plain', icon: 'map', closePanel: true }
            ] }
        ];

        /* ==================== 根组件 ==================== */
        var ModApp = defineComponent({
            name: 'ModApp',
            components: {
                MIcon: MIcon, NConfigProvider: naive.NConfigProvider, NButton: naive.NButton,
                NInputNumber: naive.NInputNumber, NInput: naive.NInput,
                NDataTable: naive.NDataTable, NModal: naive.NModal
            },
            setup: function () {
                var show = ref(false);
                var tab = ref(uiPrefs.tab === 'data' ? 'data' : 'trainer');
                var dataKind = ref(KIND_LABELS[uiPrefs.dataKind] ? uiPrefs.dataKind : 'item'), dataQuery = ref('');
                var selectedKind = ref('item'), detail = ref(null), detailShow = ref(false);
                var detailValue = ref(1), levelDraft = ref(1), varDraft = ref('');
                var detailX = ref(0), detailY = ref(0);
                var onlyActive = ref(!!uiPrefs.onlyActive);
                var bookmarks = ref([]);
                // 属性加点每次点按的增量；负值用于抵消误加（引擎 addParam 本身支持负数）
                var PARAM_STEPS = [-100, 10, 100, 1000, 10000], paramStep = ref(100);
                var goldDraft = ref(99999);
                var confirmShow = ref(false), confirmMsg = ref(''), confirmFn = null;
                var status = ref({ scene: '', battle: false, map: '', gold: '', party: 0, inGame: false, slot: curSlot() });
                var viewH = ref(window.innerHeight || 600);
                // 悬浮球入口由原生 Java 实现（ModFloatingWindow，挂在 DecorView 上，拖动更跟手）；
                // 这里只负责面板开关，并在开关时通知 Java 侧藏/显球。
                var skillPickerShow = ref(false), skillQ = ref(''), skillRev = ref(0);
                var petFilter = ref('全部');
                var listRev = ref(0);
                // 面板没开时不重建列表（quick 操作后无需为不可见的表格花时间）
                function refreshList() { if (!show.value) return; listRev.value++; }

                var darkTheme = naive.darkTheme, zhCN = naive.zhCN;

                /* 表格高度跟随屏幕（横屏手机仅 ~360px 高，固定 430px 会在面板里出现双重滚动） */
                // 列表容器在面板里 flex 撑满剩余高度，打开/切页/尺寸变化后量出实际高度给虚拟滚动用
                var tableBox = ref(null), tableMaxH = ref(240);
                function measureTable() {
                    Vue.nextTick(function () {
                        var el = tableBox.value;
                        if (el && el.clientHeight) tableMaxH.value = Math.max(120, el.clientHeight - 38);
                    });
                }
                window.addEventListener('resize', function () { viewH.value = window.innerHeight || viewH.value; measureTable(); });
                var skillTableMaxH = computed(function () { return Math.max(140, Math.min(360, viewH.value - 260)); });

                /* ---- 实时状态 ---- */
                function refreshStatus() {
                    var s = { scene: '', battle: false, map: '', gold: '', party: 0, inGame: false, slot: curSlot() };
                    try {
                        var sceneName = '';
                        if (window.SceneManager && SceneManager._scene) sceneName = SceneManager._scene.constructor.name;
                        s.battle = inBattle();
                        if (s.battle) s.scene = '战斗中';
                        else if (sceneName === 'Scene_Title') s.scene = '标题画面';
                        else if (sceneName === 'Scene_Map') s.scene = '地图';
                        else s.scene = sceneName ? sceneName.replace('Scene_', '') : '';
                    } catch (e) {}
                    s.inGame = onMap();
                    if (s.inGame && s.scene !== '标题画面') {
                        try { s.gold = String(curGold()); } catch (e) {}
                        try { if (window.$gameParty && window.$gameParty._actors) s.party = ($gameParty._actors || []).length; } catch (e) {}
                        try { if (window.$gameMap && typeof $gameMap.displayName === 'function') { var dn = $gameMap.displayName(); if (dn) s.map = dn; } } catch (e) {}
                    }
                    // 面板是单个大组件：每秒整体替换 status 会让整个面板（含开关/倍率/按钮）重渲染一次，
                    // 只有字段真的变化时才替换
                    var o = status.value;
                    if (o.scene !== s.scene || o.battle !== s.battle || o.map !== s.map || o.gold !== s.gold
                        || o.party !== s.party || o.inGame !== s.inGame || o.slot !== s.slot) status.value = s;
                }

                /* ---- 作弊开关 / 倍率 ---- */
                var activeCount = computed(function () {
                    var n = 0; for (var i = 0; i < BOOL_KEYS.length; i++) if (state[BOOL_KEYS[i]]) n++; return n;
                });
                function cheatDesc(c) {
                    if (!c.val) return c.desc;
                    var v = Number(state[c.val]) || 0;
                    return v > 0 ? '锁定 ' + v : '锁定满值';
                }
                function rateText(r, v) {
                    if (v === undefined) v = Number(state[r.key]) || 0;
                    if (r.plus) return v ? '+' + v : '默认';
                    return '×' + v;
                }
                function rateChanged(r) { return Number(state[r.key]) !== NUM_LIMITS[r.key][2]; }
                function rateIsCustom(r) { return r.presets.indexOf(Number(state[r.key])) < 0; }
                /* 自定倍率框开始输入后 :value 始终跟随 state：NInputNumber 每敲一键就提交，外部 :value 一变
                   （自定值 -> null）它的 watch 会立刻清空显示文本。比如已是 ×15，全选敲 "25"，敲到 "2"
                   时命中预设、框被清空，最后只剩 "5"。标记在首次输入时才打而不是 focus 时：否则一点进框
                   就会显示当前预设值，用户接着敲会拼成 "15" 之类。Naive 失焦时先提交再发 blur，
                   blur 里清标记后再按是否预设决定显示数值还是留空（预设值由上方分段按钮高亮） */
                var rateFocus = ref('');
                function rateInputValue(r) { return (rateFocus.value === r.key || rateIsCustom(r)) ? Number(state[r.key]) : null; }
                // 锁定值：清空输入框即 0 = 锁满（占位符显示"满"）
                function setLock(k, v) { setState(k, (v == null || v === '' || isNaN(v)) ? 0 : v); }
                function toggleCheat(k) { toggleState(k); }
                // 输入框清空/输入中途会发 null：忽略，失焦后输入框自动回显当前值
                function setNum(k, v) { if (v == null || v === '' || isNaN(v)) return; setState(k, v); }
                function allOff() {
                    for (var i = 0; i < BOOL_KEYS.length; i++) setState(BOOL_KEYS[i], false);
                    toast('已关闭全部开关', 'ok');
                }
                function resetRates() {
                    for (var i = 0; i < RATES.length; i++) setState(RATES[i].key, NUM_LIMITS[RATES[i].key][2]);
                    toast('倍率已重置', 'ok');
                }
                function setTab(t) { tab.value = t; saveUiPrefs({ tab: t }); if (t === 'data') { refreshList(); measureTable(); } }
                function setKind(k) {
                    dataKind.value = k; dataQuery.value = ''; saveUiPrefs({ dataKind: k }); refreshList();
                    if (k === 'map') bookmarks.value = getBookmarks();
                }

                /* ---- 确认 ---- */
                function askConfirm(msg, fn) { confirmMsg.value = msg; confirmFn = fn; confirmShow.value = true; }
                function doConfirm() { var f = confirmFn; confirmFn = null; confirmShow.value = false; if (f) f(); }
                function cancelConfirm() { confirmFn = null; confirmShow.value = false; }

                /* ---- 快捷操作 ---- */
                function runQuick(a, cmd) {
                    var result = core.run(cmd);
                    if (result && typeof result.then === 'function') {
                        result.then(function (msg) { finishQuick(a, cmd, msg); });
                        return;
                    }
                    finishQuick(a, cmd, result);
                }
                function finishQuick(a, cmd, result) {
                    var r = report(result);
                    if (a.closePanel && /^ok/.test(r)) showPanel(false);
                    // 读档后「当前槽」换成读的那个，选择回到跟随；存档后该槽的有无/时长变了
                    if (/^load/.test(cmd) && /^ok/.test(r)) slotPick.value = 0;
                    if (/^(save|load)/.test(cmd)) refreshSlots();
                    refreshStatus(); refreshList();
                }
                function pickSlot(n) { slotPick.value = (n === curSlot()) ? 0 : n; }
                function qLabel(a) { return typeof a.label === 'function' ? a.label(status.value) : a.label; }
                function quick(a) {
                    if (a.battle && !status.value.battle) { toast('不在战斗中', 'warn'); return; }
                    var dynamic = typeof a.cmd === 'function';
                    var cmd = dynamic ? a.cmd() : a.cmd;
                    var sourceSlot = dynamic ? curSlot() : null;
                    var msg = typeof a.confirm === 'function' ? a.confirm() : a.confirm;
                    if (!msg) { runQuick(a, cmd); return; }
                    askConfirm(msg, function () {
                        if (dynamic && (curSlot() !== sourceSlot || a.cmd() !== cmd)) {
                            refreshSlots(); refreshStatus();
                            toast('存档槽已变化，请重新确认', 'warn');
                            return;
                        }
                        runQuick(a, cmd);
                    });
                }
                function goldOp(op) {
                    var v = Number(goldDraft.value);
                    if (goldDraft.value == null || !isFinite(v) || v < 0) { toast('请输入有效金额', 'warn'); return; }
                    report(op === 'set' ? A.setGold(v) : A.addGold(v));
                    refreshStatus();
                }

                /* ---- 数据列表 ---- */
                /* 数据页与技能选择器共用的过滤：列表每行显示「#12 名称」，所以「#12」只按 ID 精确匹配；
                   纯数字既按 ID 精确匹配、也照旧按名称包含匹配，ID 命中的那条排到最前。
                   keep 是附加筛选（仅已持有 / 仅 ON），没有搜索词时也生效 */
                function filterEntries(base, query, keep) {
                    var needle = String(query || '').trim().toLowerCase();
                    if (!needle && !keep) return base;
                    var hash = needle.charAt(0) === '#';
                    var idq = hash ? needle.slice(1).trim() : needle;
                    var byId = /^\d+$/.test(idq) ? idq : null;
                    var out = [], head = null;
                    for (var i = 0; i < base.length; i++) {
                        var e = base[i];
                        if (keep && !keep(e)) continue;
                        if (!needle) { out.push(e); continue; }
                        if (byId !== null && String(e.id) === byId) { head = e; continue; }
                        if (!(hash && byId !== null) && (String(e.name || '').toLowerCase().indexOf(needle) !== -1 ||
                            (e.search && e.search.toLowerCase().indexOf(needle) !== -1))) out.push(e);
                    }
                    if (head) out.unshift(head);
                    return out;
                }
                var addPetOpen = ref(false), petLibrary = ref([]), petSearch = ref(''), petForm = ref('normal');
                var petPreview = ref(null), petImage = ref('');
                var petModes = { normal: '普通', variant: '变异（闪光）', random: '原版随机' };
                var petResults = computed(function () {
                    return filterEntries(petLibrary.value, petSearch.value, petForm.value === 'variant' ?
                        function (r) { return r.variant; } : null);
                });
                var petColumns = [
                    { title: '可捕捉宠物', key: 'name', render: function (r) {
                        return h('div', { class: 'rm-cell-name' }, [
                            h('span', { class: 'rm-id' }, '#' + r.id),
                            h('span', { class: 'rm-nm' }, r.name)
                        ]);
                    } },
                    { title: '点击预览', key: 'variant', width: 94, align: 'right', render: function (r) {
                        return h('span', { class: 'rm-pet-link' }, [
                            h('span', { class: 'rm-pill ' + (r.variant ? 'ok' : '') }, r.variant ? '可变异' : '仅普通'),
                            h(MIcon, { name: 'chevron', size: 14 })
                        ]);
                    } }
                ];
                function openPetAdd() {
                    if (!core.pets.mapReady()) return toast('请回到地图再添加宠物', 'warn');
                    petLibrary.value = core.pets.species();
                    petSearch.value = ''; petForm.value = 'normal';
                    addPetOpen.value = true;
                }
                function backPetAdd() {
                    core.pets.discard();
                    petPreview.value = null; petImage.value = '';
                }
                function closePetAdd() {
                    addPetOpen.value = false; backPetAdd();
                }
                function rollPet(id) {
                    var view = core.pets.preview(id, petForm.value);
                    if (view.error) { backPetAdd(); toast(view.error, 'warn'); return; }
                    petPreview.value = view; petImage.value = '';
                    core.pets.portrait(view.token, function (url) {
                        if (petPreview.value && petPreview.value.token === view.token) petImage.value = url;
                    });
                }
                function petRowProps(row) {
                    return { style: 'cursor:pointer', onClick: function () { rollPet(row.id); } };
                }
                function acceptPet() {
                    if (!petPreview.value) return;
                    var r = core.pets.confirm(petPreview.value.token);
                    closePetAdd(); report(r);
                    if (r.indexOf('ok:') === 0) {
                        dataQuery.value = ''; refreshList();
                        var rows = allEntries.value;
                        if (rows.length) detail.value = rows[rows.length - 1];
                        selectedKind.value = 'pet';
                    }
                }
                /* 「仅已持有」类筛选：按类别各取一个最常用的口径；地图没有这个概念 */
                var ONLY_LABELS = { item: '仅持有', weapon: '仅持有', armor: '仅持有', switch: '仅 ON', actor: '仅在队', variable: '非 0' };
                var ONLY_TESTS = {
                    item: function (e) { return e.count > 0; }, weapon: function (e) { return e.count > 0; }, armor: function (e) { return e.count > 0; },
                    'switch': function (e) { return e.value === 'ON'; },
                    actor: function (e) { return !!e.inParty; },
                    variable: function (e) { return e.value !== '0' && e.value !== ''; }
                };
                var onlyLabel = computed(function () { return ONLY_LABELS[dataKind.value] || ''; });
                function toggleOnly() { onlyActive.value = !onlyActive.value; saveUiPrefs({ onlyActive: onlyActive.value }); }
                var allEntries = computed(function () { listRev.value; return getList(dataKind.value); });
                var filtered = computed(function () {
                    var keep = onlyActive.value ? (ONLY_TESTS[dataKind.value] || null) : null;
                    return filterEntries(allEntries.value, dataQuery.value, keep);
                });
                var listCls = computed(function () {
                    if (!detail.value || selectedKind.value !== dataKind.value) return null;
                    return detail.value.id;
                });
                function rowIcon(row) {
                    var src = iconSrc(row.icon);
                    return src ? h('img', { src: src, class: 'rm-icon' }) : h('span', { class: 'rm-icon' });
                }

                var columns = computed(function () {
                    iconRev.value; // 图标集加载后重建，驱动行渲染重跑
                    var cols = [];
                    var kind = dataKind.value;
                    if (kind === 'item' || kind === 'weapon' || kind === 'armor') cols.push({ title: '', key: 'ic', width: 40, render: rowIcon });
                    cols.push({
                        title: '名称', key: 'name',
                        render: function (row) {
                            return h('div', { class: 'rm-cell-name' }, [
                                h('span', { class: 'rm-id' }, '#' + row.id),
                                kind === 'pet' && row.active ? h('span', { class: 'rm-pill ok' }, '出战') : null,
                                h('span', { class: 'rm-nm' }, row.name || '(无名)')
                            ]);
                        }
                    });
                    cols.push({
                        title: kind === 'map' ? '' : kind === 'pet' ? '点击编辑技能' : '值', key: 'value', width: kind === 'map' ? 36 : kind === 'pet' ? 122 : 96, align: 'right',
                        render: function (row) {
                            if (kind === 'map') return h('span', { class: 'rm-chev' }, [h(MIcon, { name: 'chevron', size: 14 })]);
                            if (kind === 'switch') return h('span', { class: 'rm-pill ' + (row.value === 'ON' ? 'ok' : 'off') }, row.value);
                            if (kind === 'actor') {
                                var parts = [];
                                if (row.inParty) parts.push(h('span', { class: 'rm-pill ok' }, '在队'));
                                var lv = String(row.value || '').replace('在队', '').trim();
                                if (lv) parts.push(h('span', { class: 'rm-num' }, lv));
                                return parts.length ? h('span', { class: 'rm-cell-val' }, parts) : h('span', { class: 'rm-num dim' }, '—');
                            }
                            if (row.count != null) return h('span', { class: 'rm-num' + (row.count ? ' acc' : ' dim') }, '×' + row.count);
                            return h('span', { class: 'rm-num' }, row.value === '' ? '—' : row.value);
                        }
                    });
                    return cols;
                });

                /* 技能目录（$dataSkills，gen1 约 4500 条）是静态数据，只在打开选择器时取一次：学/忘一个技能只改变
                   ownedSkills，"已学"标记和按钮由 skillColumns 跟随 skillRev 重绘；也不跟 listRev，关选择器时
                   refreshList 正赶上弹窗离场动画还在渲染，会白白再建一遍整张目录 */
                var skillCatRev = ref(0);
                var skills = computed(function () {
                    skillCatRev.value;
                    return selectedKind.value === 'pet' ? core.pets.catalog(detail.value) : getList('skill');
                });
                var ownedSkills = computed(function () {
                    skillRev.value;
                    if (selectedKind.value === 'pet') return core.pets.owned(detail.value);
                    var e = detail.value; if (!e || selectedKind.value !== 'actor') return [];
                    var a = actorById(e.id, false);
                    return (a && a._skills) ? a._skills.slice() : [];
                });
                var filteredSkills = computed(function () {
                    var mode = selectedKind.value === 'pet' ? petFilter.value : '全部';
                    var keep = mode === '全部' ? null : function (row) {
                        return mode === '已学' ? ownedSkills.value.indexOf(row.id) >= 0 : row.target === mode;
                    };
                    return filterEntries(skills.value, skillQ.value, keep);
                });
                var skillColumns = computed(function () {
                    iconRev.value; skillRev.value; // 依赖图标集与技能变化
                    return [
                        { title: '', key: 'ic', width: 40, render: rowIcon },
                        {
                            title: '技能', key: 'name',
                            render: function (row) {
                                var owned = ownedSkills.value.indexOf(row.id) >= 0;
                                if (row.target) return h('div', { class: 'rm-pet-skill' }, [
                                    h('div', { class: 'rm-cell-name' }, [
                                        h('span', { class: 'rm-id' }, '#' + row.id),
                                        h('span', { class: 'rm-nm' }, row.name),
                                        h('span', { class: 'rm-pill ' + (row.target === '全队' ? 'ok' : 'off') }, row.target)
                                    ]),
                                    h('div', { class: 'rm-pet-effect' }, row.effect || (row.target === '指定' ? '仅共享给指定角色' : '全体队员共享'))
                                ]);
                                return h('div', { class: 'rm-cell-name' }, [
                                    h('span', { class: 'rm-id' }, '#' + row.id),
                                    h('span', { class: 'rm-nm' }, row.name),
                                    owned ? h('span', { class: 'rm-pill ok' }, '已学') : null
                                ]);
                            }
                        },
                        {
                            title: '操作', key: 'v', width: 64, align: 'right',
                            render: function (row) {
                                var owned = ownedSkills.value.indexOf(row.id) >= 0;
                                return h(naive.NButton, {
                                    size: 'tiny', secondary: true,
                                    type: owned ? 'error' : 'primary',
                                    onClick: function () { toggleSkill(row); }
                                }, { default: function () { return owned ? '遗忘' : '学习'; } });
                            }
                        }
                    ];
                });
                function toggleSkill(row) {
                    var sid = row.id;
                    var e = detail.value; if (!e) return;
                    if (selectedKind.value === 'pet') {
                        var learn = ownedSkills.value.indexOf(sid) < 0;
                        var change = function () {
                            report(core.pets.edit(e, sid, learn));
                            skillRev.value++; refreshList();
                        };
                        if (learn) change();
                        else askConfirm('让' + e.name + '遗忘「' + row.name + '」？' +
                            (e.active ? '会同步移除对应角色的共享技能。' : '') +
                            (row.growth ? '该技能在升级表中，以后升级可能重新学会。' : ''), change);
                        return;
                    }
                    var r = ownedSkills.value.indexOf(sid) >= 0 ? A.skillForget(e.id, sid) : A.skillLearn(e.id, sid);
                    if (r.indexOf('ok') !== 0) report(r);
                    skillRev.value++;
                }

                /* ---- 选择/详情 ---- */
                // 操作后详情弹窗不关，原地刷新显示的当前值，方便连续修改
                // 调用方已先 refreshList()：详情类别与当前列表一致时直接读 allEntries（本次重算的结果随后渲染
                // 复用），不再为找一条记录把整个类别再扫一遍；面板未开时 listRev 不递增，只能现查
                function reloadDetail() {
                    var e = detail.value; if (!e) return;
                    var list = (show.value && selectedKind.value === dataKind.value) ? allEntries.value : getList(selectedKind.value);
                    for (var i = 0; i < list.length; i++) if (list[i].id === e.id) { detail.value = list[i]; return; }
                }
                var actorInfo = computed(function () {
                    skillRev.value; listRev.value;
                    var e = detail.value; if (!e || selectedKind.value !== 'actor') return null;
                    var a = actorById(e.id, false);
                    if (!a) {
                        // 未实例化（从未入队/未被事件引用）：不为了看详情去实例化，只读数据库的初始等级，
                        // 让"等级"一栏与输入框默认值对得上；HP/MP 要实例才算得出，不显示
                        var d = actorData(e.id);
                        return d ? { level: actorInitLevel(d) + '（初始）', maxLevel: d.maxLevel || 99, hp: '', mp: '', fresh: true } : null;
                    }
                    var info = { level: a._level, maxLevel: 99, hp: '', mp: '', params: null };
                    try { info.maxLevel = a.maxLevel(); } catch (err) {}
                    try { info.hp = a.hp + '/' + a.mhp; info.mp = a.mp + '/' + a.mmp; } catch (err) {}
                    try { info.params = actorParams(e.id); } catch (err) {}
                    return info;
                });
                function actorData(id) { var da = window.$dataActors; return (da && da[id]) || null; }
                function actorInitLevel(d) { return (d && d.initialLevel) || 1; }
                function selectRow(row) {
                    selectedKind.value = dataKind.value;
                    detail.value = row;
                    var k = dataKind.value;
                    if (k === 'pet') { openSkillPicker(); return; }
                    if (k === 'variable') varDraft.value = String(row.value == null ? '' : row.value);
                    else if (k === 'actor') {
                        // 未实例化的角色默认填初始等级而不是 1：setActorLevel 会先实例化（等级 = initialLevel）
                        // 再 changeLevel，直接点"设等级"填 1 会把初始高等级的角色降回 1 级
                        var a = actorById(row.id, false);
                        levelDraft.value = a ? a._level : actorInitLevel(actorData(row.id));
                    }
                    else if (k === 'map') {
                        // 默认填玩家当前坐标（同图传送即原地；异图常见出生点也多在附近）
                        var p = window.$gamePlayer;
                        detailX.value = p ? (p.x | 0) : 0; detailY.value = p ? (p.y | 0) : 0;
                    }
                    else detailValue.value = row.count != null ? row.count : 1;
                    detailShow.value = true;
                }
                /* 数据表的行回调必须是稳定引用：写成模板内联箭头函数时，根组件每次重渲染（详情弹窗里每敲一个键、
                   status 变化）都会生成新函数，NDataTable 的 treemate 依赖 rowKey，引用一变就对几千行全量重建。
                   rowClass 在表格 body 的渲染里读 listCls.value，依赖由表格自己追踪，选中高亮照常更新 */
                function rowKey(r) { return r.id; }
                function rowClass(r) { return r.id === listCls.value ? 'rm-row-selected' : ''; }
                function rowProps(r) { return { style: 'cursor:pointer', onClick: function () { selectRow(r); } }; }
                function closeDetail() { detailShow.value = false; }
                function afterEdit(r) { report(r); refreshStatus(); refreshList(); reloadDetail(); }
                function doSetItem(op, n) {
                    var e = detail.value; if (!e) return;
                    var k = selectedKind.value, r;
                    if (op === 'set') {
                        var qty = Number(detailValue.value);
                        if (detailValue.value == null || !isFinite(qty) || qty < 0) { toast('请输入有效数量', 'warn'); return; }
                        r = A.setItemCount(k, e.id, qty);
                    } else if (op === 'clear') r = A.setItemCount(k, e.id, 0);
                    else r = A.giveItem(k, e.id, n);
                    afterEdit(r);
                    detailValue.value = itemCount(k, e.id);
                }
                function doSetSwitch(v) { var e = detail.value; if (!e) return; afterEdit(A.setSwitch(e.id, v)); }
                function doSetVar() {
                    var e = detail.value; if (!e) return;
                    var s = String(varDraft.value == null ? '' : varDraft.value).trim();
                    // 纯数字按数值存，其它按原文本存（旧版 parseFloat("12abc") 会把文本截成 12）
                    var num = Number(s);
                    afterEdit(A.setVar(e.id, (s !== '' && isFinite(num)) ? num : s));
                }
                function doActorParty() {
                    var e = detail.value; if (!e) return;
                    afterEdit(e.inParty ? A.partyRemove(e.id) : A.partyAdd(e.id));
                }
                function doActorRecover() { var e = detail.value; if (!e) return; afterEdit(A.actorRecover(e.id)); }
                function doSetLevel() {
                    var e = detail.value; if (!e) return;
                    var lv = Number(levelDraft.value);
                    if (levelDraft.value == null || !isFinite(lv) || lv < 1) { toast('请输入有效等级', 'warn'); return; }
                    afterEdit(A.setActorLevel(e.id, lv));
                    var a = actorById(e.id, false); if (a) levelDraft.value = a._level;
                }
                function doActorMaxLevel() {
                    var e = detail.value; if (!e) return;
                    afterEdit(A.actorMaxLevel(e.id));
                    var a = actorById(e.id, false); if (a) levelDraft.value = a._level;
                }
                function doClassSkills() { var e = detail.value; if (!e) return; afterEdit(A.learnClassSkills(e.id)); skillRev.value++; }
                function doAddParam(pid) { var e = detail.value; if (!e) return; afterEdit(A.addActorParam(e.id, pid, paramStep.value)); }
                function stepText(v) { return (v > 0 ? '+' : '−') + Math.abs(v); }

                /* ---- 传送书签（数据页「地图」类别顶部） ---- */
                function bmAdd() { report(A.addBookmark()); bookmarks.value = getBookmarks(); }
                function bmGo(i) {
                    var r = report(A.gotoBookmark(i));
                    if (r.indexOf('ok') === 0) showPanel(false);
                }
                function bmDel(i) {
                    var b = bookmarks.value[i]; if (!b) return;
                    askConfirm('删除书签「' + b.name + ' (' + b.x + ',' + b.y + ')」？', function () {
                        report(A.removeBookmark(i)); bookmarks.value = getBookmarks();
                    });
                }
                function doTransfer() {
                    var e = detail.value; if (!e) return;
                    var r = A.transfer(e.id, detailX.value | 0, detailY.value | 0);
                    report(r);
                    if (r.indexOf('ok') === 0) { closeDetail(); showPanel(false); }
                }
                function openSkillPicker() {
                    var e = detail.value; if (!e) return;
                    if (selectedKind.value === 'pet') petFilter.value = '全部';
                    else actorById(e.id, true); // 学技能需要实例，此时才实例化
                    detailShow.value = false; skillPickerShow.value = true; skillQ.value = ''; skillRev.value++; skillCatRev.value++;
                }
                function closeSkillPicker() {
                    skillPickerShow.value = false; refreshList();
                    if (selectedKind.value !== 'pet') { reloadDetail(); detailShow.value = true; }
                }

                function showPanel(on) {
                    on = !!on;
                    if (show.value === on) return;
                    show.value = on;
                    core.panelChanged(on); // 通知核心：命令轮询降频 + 原生悬浮球藏/显
                    if (on) {
                        // 每次打开都回到「跟随当前槽」，避免上次选的槽被误覆盖
                        slotPick.value = 0; refreshSlots(); bookmarks.value = getBookmarks();
                        refreshStatus(); refreshList(); measureTable();
                        /* 图标集偶发加载失败（启动竞态）时，开面板自动补一次 */
                        try { if (!iconSetImg) loadIconSet(); } catch (e) {}
                    } else {
                        if (addPetOpen.value) closePetAdd();
                        detailShow.value = false; skillPickerShow.value = false; cancelConfirm();
                    }
                }
                // 交给核心：Java 桥命令 menu/menushow/menuhide 经它开关面板
                core.bindPanel(showPanel);

                setInterval(function () { if (show.value) refreshStatus(); }, 1000);

                return {
                    GAME_NAME: core.GAME_NAME,
                    state: state, CHEAT_GROUPS: CHEAT_GROUPS, RATES: RATES, LOCKS: LOCKS, QUICK_GROUPS: QUICK_GROUPS, KIND_LABELS: KIND_LABELS, KIND_ORDER: KIND_ORDER,
                    show: show, tab: tab, dataKind: dataKind, dataQuery: dataQuery, allEntries: allEntries, filtered: filtered, columns: columns, listCls: listCls, iconSrc: iconSrc,
                    activeCount: activeCount, cheatDesc: cheatDesc, rateText: rateText, rateChanged: rateChanged, rateIsCustom: rateIsCustom, rateFocus: rateFocus, rateInputValue: rateInputValue, setLock: setLock,
                    allOff: allOff, resetRates: resetRates,
                    tableMaxH: tableMaxH, tableBox: tableBox, skillTableMaxH: skillTableMaxH,
                    detail: detail, detailShow: detailShow, selectedKind: selectedKind, detailValue: detailValue,
                    levelDraft: levelDraft, varDraft: varDraft, detailX: detailX, detailY: detailY, goldDraft: goldDraft, actorInfo: actorInfo,
                    confirmShow: confirmShow, confirmMsg: confirmMsg, doConfirm: doConfirm, cancelConfirm: cancelConfirm,
                    status: status,
                    darkTheme: darkTheme, zhCN: zhCN, themeOverrides: themeOverrides,
                    toggleCheat: toggleCheat, setNum: setNum, setTab: setTab, setKind: setKind, quick: quick, qLabel: qLabel, goldOp: goldOp, refreshList: refreshList,
                    rowKey: rowKey, rowClass: rowClass, rowProps: rowProps, closeDetail: closeDetail,
                    doSetItem: doSetItem, doSetSwitch: doSetSwitch, doSetVar: doSetVar,
                    doActorParty: doActorParty, doActorRecover: doActorRecover, doSetLevel: doSetLevel, doTransfer: doTransfer,
                    openSkillPicker: openSkillPicker, closeSkillPicker: closeSkillPicker, skillPickerShow: skillPickerShow, skillQ: skillQ,
                    filteredSkills: filteredSkills, skillColumns: skillColumns, ownedSkills: ownedSkills, petFilter: petFilter,
                    addPetOpen: addPetOpen, petSearch: petSearch, petForm: petForm, petModes: petModes,
                    petPreview: petPreview, petImage: petImage, petResults: petResults, petColumns: petColumns,
                    petRowProps: petRowProps, openPetAdd: openPetAdd, closePetAdd: closePetAdd,
                    backPetAdd: backPetAdd, rollPet: rollPet, acceptPet: acceptPet,
                    showPanel: showPanel,
                    slots: slots, slotPick: slotPick, pickedSlot: pickedSlot, pickSlot: pickSlot,
                    onlyActive: onlyActive, onlyLabel: onlyLabel, toggleOnly: toggleOnly,
                    bookmarks: bookmarks, bmAdd: bmAdd, bmGo: bmGo, bmDel: bmDel,
                    PARAM_STEPS: PARAM_STEPS, paramStep: paramStep, stepText: stepText,
                    doActorMaxLevel: doActorMaxLevel, doClassSkills: doClassSkills, doAddParam: doAddParam
                };
            },
            template: `
            <n-config-provider :theme="darkTheme" :theme-overrides="themeOverrides" :locale="zhCN"
                               style="position:fixed;top:0;left:0;right:0;bottom:0;pointer-events:none;z-index:99990;transform:translate3d(0,0,0);will-change:transform;backface-visibility:hidden;">
              <!-- 悬浮球入口由原生 Java（ModFloatingWindow）实现，见 mod/java -->

              <!-- 面板 -->
              <div v-if="show" class="rm-panel">
                <!-- 头部：标识 + 游戏名 | 下划线页签 | 关闭 -->
                <div class="rm-head">
                  <span class="rm-mark">MOD</span>
                  <span class="rm-name">{{ GAME_NAME }}</span>
                  <nav class="rm-nav" role="tablist">
                    <span class="rm-navi" :class="{act: tab==='trainer'}" role="tab" @click="setTab('trainer')">修改器</span>
                    <span class="rm-navi" :class="{act: tab==='data'}" role="tab" @click="setTab('data')">数据</span>
                  </nav>
                  <span class="rm-x" role="button" aria-label="关闭" @click="showPanel(false)"><MIcon name="close" :size="16"/></span>
                </div>

                <!-- 状态行：纯文本 + 分隔点 -->
                <div class="rm-status">
                  <span v-if="status.battle" class="rm-sc red">战斗中</span>
                  <span v-else-if="status.scene==='标题画面'" class="rm-sc">标题画面</span>
                  <span v-else-if="status.scene" class="rm-sc">{{ status.scene }}</span>
                  <span v-if="status.map" class="rm-si name">{{ status.map }}</span>
                  <span v-if="status.gold" class="rm-si"><MIcon name="coins" :size="11"/>{{ status.gold }}</span>
                  <span v-if="status.party" class="rm-si">{{ status.party }} 人</span>
                  <span v-if="activeCount" class="rm-live">{{ activeCount }} 项生效</span>
                </div>

                <!-- body -->
                <div class="rm-body">
                  <!-- ===== 修改器 ===== -->
                  <template v-if="tab==='trainer'">
                    <div class="rm-h">
                      <span>作弊开关</span>
                      <span v-if="activeCount" class="rm-hl" role="button" @click="allOff">全部关闭</span>
                    </div>
                    <div v-for="g in CHEAT_GROUPS" :key="g.name" class="rm-grp">
                      <div class="rm-gt">{{ g.title }}</div>
                      <div class="rm-opts">
                        <div v-for="c in g.items" :key="c.key" class="rm-opt" :class="{on: state[c.key]}" role="switch" :aria-checked="!!state[c.key]" @click="toggleCheat(c.key)">
                          <span class="rm-opt-tx"><b>{{ c.label }}</b><small>{{ cheatDesc(c) }}</small></span>
                          <span class="rm-sw"></span>
                        </div>
                      </div>
                      <div v-if="g.name==='lock'" class="rm-locks">
                        <label v-for="r in LOCKS" :key="r.key" class="rm-field">
                          <span>{{ r.label }}</span>
                          <n-input-number size="small" :value="Number(state[r.key]) || null" :min="0" :step="r.step" :show-button="false" placeholder="满" @update:value="v => setLock(r.key, v)"/>
                        </label>
                      </div>
                    </div>
                    <div class="rm-note">锁定值留空即锁满，不会超过上限。</div>

                    <div class="rm-h">
                      <span>倍率</span>
                      <span class="rm-hl" role="button" @click="resetRates">重置</span>
                    </div>
                    <div v-for="r in RATES" :key="r.key" class="rm-rate">
                      <div class="rm-rate-h">
                        <span>{{ r.label }}</span>
                        <b :class="{on: rateChanged(r)}">{{ rateText(r) }}</b>
                      </div>
                      <div class="rm-rate-c">
                        <div class="rm-seg">
                          <span v-for="p in r.presets" :key="p" class="rm-segi" :class="{act: Number(state[r.key])===p}" role="button" @click="setNum(r.key, p)">{{ rateText(r, p) }}</span>
                        </div>
                        <n-input-number v-if="r.custom" size="small" class="rm-cust" :class="{act: rateIsCustom(r)}" :value="rateInputValue(r)"
                                        @blur="rateFocus = ''" :min="1" :max="100" :show-button="false" placeholder="自定" @update:value="v => { rateFocus = r.key; setNum(r.key, v); }"/>
                      </div>
                    </div>

                    <div class="rm-h"><span>快捷操作</span></div>
                    <div class="rm-gold">
                      <MIcon name="coins" :size="15"/>
                      <n-input-number v-model:value="goldDraft" :min="0" size="small" :show-button="false" placeholder="金额" style="flex:1;min-width:0;"/>
                      <span class="rm-btn acc" role="button" @click="goldOp('add')">增加</span>
                      <span class="rm-btn" role="button" @click="goldOp('set')">设为</span>
                    </div>
                    <div v-for="g in QUICK_GROUPS" :key="g.title" class="rm-grp">
                      <div class="rm-gt">{{ g.title }}</div>
                      <div v-if="g.slots && slots.length" class="rm-slots" role="radiogroup" aria-label="存档槽">
                        <span v-for="sl in slots" :key="sl.id" class="rm-slot" :class="{act: pickedSlot()===sl.id, cur: sl.cur, empty: !sl.has}"
                              role="radio" :aria-checked="pickedSlot()===sl.id" @click="pickSlot(sl.id)">
                          <b>{{ sl.id }}</b><small>{{ sl.has ? (sl.playtime || '有存档') : '空' }}</small>
                        </span>
                      </div>
                      <div class="rm-acts">
                        <div v-for="a in g.items" :key="a.id || a.cmd" class="rm-act" :class="['t-' + a.tone, {dis: a.battle && !status.battle}]" role="button" @click="quick(a)">
                          <MIcon :name="a.icon" :size="15"/><span>{{ qLabel(a) }}</span>
                        </div>
                      </div>
                    </div>
                  </template>

                  <!-- ===== 游戏数据 ===== -->
                  <template v-else>
                    <div class="rm-kinds">
                      <span v-for="k in KIND_ORDER" :key="k" class="rm-kind" :class="{act: dataKind===k}" role="tab" @click="setKind(k)">{{ KIND_LABELS[k] }}</span>
                    </div>
                    <div v-if="dataKind==='map'" class="rm-bms">
                      <span class="rm-bm add" role="button" @click="bmAdd"><MIcon name="plus" :size="13"/>收藏当前位置</span>
                      <span v-for="(b, i) in bookmarks" :key="b.mapId + '-' + b.x + '-' + b.y" class="rm-bm" role="button" @click="bmGo(i)">
                        <MIcon name="bookmark" :size="12"/><span class="rm-bm-n">{{ b.name }}</span><small>{{ b.x }},{{ b.y }}</small>
                        <span class="rm-bm-x" role="button" aria-label="删除书签" @click.stop="bmDel(i)"><MIcon name="close" :size="11"/></span>
                      </span>
                    </div>
                    <div class="rm-search">
                      <n-input v-model:value="dataQuery" size="small" clearable :placeholder="'搜索' + KIND_LABELS[dataKind] + '名称或 #ID'" style="flex:1;min-width:0;">
                        <template #prefix><MIcon name="search" :size="14"/></template>
                        <template #suffix><span class="rm-count">{{ filtered.length }}<template v-if="dataQuery || (onlyActive && onlyLabel)">/{{ allEntries.length }}</template></span></template>
                      </n-input>
                      <span v-if="onlyLabel" class="rm-btn rm-only" :class="{acc: onlyActive}" role="switch" :aria-checked="onlyActive" @click="toggleOnly">{{ onlyLabel }}</span>
                      <span v-if="dataKind==='pet'" class="rm-btn acc" role="button" @click="openPetAdd">添加宠物</span>
                      <span class="rm-btn sq" role="button" aria-label="刷新" @click="refreshList"><MIcon name="refresh" :size="14"/></span>
                    </div>
                    <div class="rm-table fill" ref="tableBox">
                      <div v-if="dataKind==='pet' && !allEntries.length" class="rm-pet-empty">读档后，在地图上点「添加宠物」获得第一只宠物</div>
                      <n-data-table v-else :columns="columns" :data="filtered" size="small" :bordered="false" :max-height="tableMaxH"
                                    virtual-scroll :row-key="rowKey" :pagination="false" :row-class-name="rowClass" :row-props="rowProps"/>
                    </div>
                  </template>
                </div>
              </div>

              <!-- 详情 modal -->
              <n-modal :show="detailShow" @update:show="v => { if(!v) closeDetail(); }" preset="card" :mask-closable="true" class="rm-modal" style="width:380px;max-width:calc(100vw - 24px);">
                <template #header>
                  <span class="rm-mh">
                    <img v-if="detail && iconSrc(detail.icon)" :src="iconSrc(detail.icon)" class="rm-mh-img"/>
                    <span class="rm-mh-tx"><small>{{ KIND_LABELS[selectedKind] }} · #{{ detail && detail.id }}</small>{{ detail && detail.name }}</span>
                  </span>
                </template>

                <template v-if="detail">
                  <!-- 物品 / 武器 / 防具 -->
                  <div v-if="selectedKind==='item'||selectedKind==='weapon'||selectedKind==='armor'" class="rm-dl">
                    <div class="rm-kv"><span>当前持有</span><b>{{ detail.count != null ? detail.count : detail.value }}</b></div>
                    <div class="rm-seg big">
                      <span class="rm-segi" role="button" @click="doSetItem('add', -1)">−1</span>
                      <span class="rm-segi" role="button" @click="doSetItem('add', 1)">+1</span>
                      <span class="rm-segi" role="button" @click="doSetItem('add', 10)">+10</span>
                      <span class="rm-segi" role="button" @click="doSetItem('add', 99)">+99</span>
                      <span class="rm-segi neg" role="button" @click="doSetItem('clear')">清零</span>
                    </div>
                    <div class="rm-row">
                      <n-input-number v-model:value="detailValue" :min="0" size="small" style="flex:1;min-width:0;" :show-button="false" placeholder="指定数量"/>
                      <span class="rm-btn acc" role="button" @click="doSetItem('set')">设为</span>
                    </div>
                  </div>

                  <!-- 角色 -->
                  <div v-else-if="selectedKind==='actor'" class="rm-dl">
                    <div class="rm-kvs">
                      <div class="rm-kv"><span>状态</span><b :class="{acc: detail.inParty}">{{ detail.inParty ? '在队' : '未在队' }}</b></div>
                      <div class="rm-kv"><span>等级</span><b>{{ actorInfo ? actorInfo.level : '—' }}</b></div>
                      <div v-if="actorInfo && !actorInfo.fresh" class="rm-kv"><span>HP</span><b>{{ actorInfo.hp }}</b></div>
                      <div v-if="actorInfo && !actorInfo.fresh" class="rm-kv"><span>MP</span><b>{{ actorInfo.mp }}</b></div>
                    </div>
                    <div class="rm-row">
                      <span class="rm-btn" :class="detail.inParty ? 'neg' : 'acc'" role="button" style="flex:1;" @click="doActorParty">{{ detail.inParty ? '离队':'入队' }}</span>
                      <span class="rm-btn" role="button" style="flex:1;" @click="doActorRecover">全恢复</span>
                      <span class="rm-btn" role="button" style="flex:1;" @click="openSkillPicker">技能</span>
                    </div>
                    <div class="rm-row">
                      <span class="rm-btn" role="button" style="flex:1;" @click="doActorMaxLevel">满级</span>
                      <span class="rm-btn" role="button" style="flex:1;" @click="doClassSkills">学会职业技能</span>
                    </div>
                    <div class="rm-row">
                      <n-input-number v-model:value="levelDraft" :min="1" :max="actorInfo ? actorInfo.maxLevel : undefined" size="small" style="flex:1;min-width:0;" :show-button="false" :placeholder="'等级 1~' + (actorInfo ? actorInfo.maxLevel : 99)"/>
                      <span class="rm-btn acc" role="button" @click="doSetLevel">设等级</span>
                    </div>
                    <!-- 属性加点：addParam 写进存档，是永久修改 -->
                    <template v-if="actorInfo && actorInfo.params">
                      <div class="rm-sub"><span>属性加点 {{ stepText(paramStep) }}</span><small>永久 · 写入存档</small></div>
                      <div class="rm-seg">
                        <span v-for="v in PARAM_STEPS" :key="v" class="rm-segi" :class="{act: paramStep===v, neg: v < 0}" role="button" @click="paramStep = v">{{ stepText(v) }}</span>
                      </div>
                      <div class="rm-params">
                        <div v-for="p in actorInfo.params" :key="p.id" class="rm-kv rm-pk" role="button" @click="doAddParam(p.id)">
                          <span>{{ p.name }}</span><b>{{ p.value }}</b><i :class="{neg: paramStep < 0}">{{ paramStep < 0 ? '−' : '+' }}</i>
                        </div>
                      </div>
                      <div class="rm-note warn">点能力项即按所选增量永久加点，无法撤销（可用负值抵消）；实际值受上限与状态倍率影响。</div>
                    </template>
                    <div v-else-if="actorInfo && actorInfo.fresh" class="rm-note">该角色尚未登场：入队、设等级或学技能后可加点。</div>
                  </div>

                  <!-- 地图 -->
                  <div v-else-if="selectedKind==='map'" class="rm-dl">
                    <div class="rm-row">
                      <label class="rm-field"><span>X</span><n-input-number v-model:value="detailX" :min="0" size="small" :show-button="false"/></label>
                      <label class="rm-field"><span>Y</span><n-input-number v-model:value="detailY" :min="0" size="small" :show-button="false"/></label>
                    </div>
                    <span class="rm-btn acc wide" role="button" @click="doTransfer">传送到此地图</span>
                    <div class="rm-note">默认填入当前坐标；目标格不可通行时可配合"穿墙"走出。</div>
                  </div>

                  <!-- 开关 -->
                  <div v-else-if="selectedKind==='switch'" class="rm-dl">
                    <div class="rm-opt wide" :class="{on: detail.value==='ON'}" role="switch" @click="doSetSwitch(detail.value!=='ON')">
                      <span class="rm-opt-tx"><b>{{ detail.value==='ON' ? '已开启' : '已关闭' }}</b><small>点击切换</small></span>
                      <span class="rm-sw"></span>
                    </div>
                    <div class="rm-note warn">开关控制剧情与事件进度，修改前建议先存档。</div>
                  </div>

                  <!-- 变量 -->
                  <div v-else-if="selectedKind==='variable'" class="rm-dl">
                    <div class="rm-kv"><span>当前值</span><b>{{ String(detail.value) }}</b></div>
                    <div class="rm-row">
                      <n-input v-model:value="varDraft" size="small" placeholder="数字或文本" style="flex:1;min-width:0;"/>
                      <span class="rm-btn acc" role="button" @click="doSetVar">设置</span>
                    </div>
                  </div>
                </template>
              </n-modal>

              <!-- The preview is a snapshot. Only confirmation adds the exact rolled pet. -->
              <n-modal :show="addPetOpen" @update:show="v => { if(!v) closePetAdd(); }" preset="card" :mask-closable="true" class="rm-modal rm-pet-add" style="width:420px;max-width:calc(100vw - 24px);">
                <template #header>
                  <span class="rm-mh-tx">{{ petPreview ? '宠物预览' : '添加宠物' }}</span>
                </template>
                <div v-if="!petPreview" class="rm-dl">
                  <div class="rm-seg">
                    <span v-for="(label,mode) in petModes" :key="mode" class="rm-segi" :class="{act:petForm===mode}" role="button" @click="petForm=mode">{{ label }}</span>
                  </div>
                  <n-input v-model:value="petSearch" size="small" clearable placeholder="搜索宠物名称或 #ID">
                    <template #prefix><MIcon name="search" :size="14"/></template>
                    <template #suffix><span class="rm-count">{{ petResults.length }}</span></template>
                  </n-input>
                  <div class="rm-table">
                    <n-data-table :columns="petColumns" :data="petResults" size="small" :bordered="false" :max-height="Math.max(88,skillTableMaxH-48)"
                                  virtual-scroll :row-key="rowKey" :row-props="petRowProps" :pagination="false">
                      <template #empty>{{ petForm==='variant' ? '未找到可变异的宠物，试试普通模式' : '没有匹配的宠物' }}</template>
                    </n-data-table>
                  </div>
                </div>
                <div v-else class="rm-dl">
                  <div class="rm-pet-scroll">
                    <div class="rm-pet-head">
                      <div class="rm-pet-art"><img v-if="petImage" :src="petImage" alt="宠物外观"/></div>
                      <div>
                        <span class="rm-pill" :class="{ok:petPreview.variant}">{{ petPreview.variant ? '变异（闪光）' : '普通' }}</span>
                        <strong>{{ petPreview.name }}</strong>
                        <small>#{{ petPreview.id }} · Lv.1 · 可用技能书 {{ petPreview.capacity }} 次</small>
                      </div>
                    </div>
                    <div class="rm-pet-stats">
                      <span v-for="s in petPreview.stats" :key="s.label">{{ s.label }}<b>{{ s.value }}</b></span>
                    </div>
                    <div class="rm-pet-line"><b>初始技能</b><span>{{ petPreview.skills.join('、') || '暂无' }}</span></div>
                    <div v-if="petPreview.growth.length" class="rm-pet-line"><b>升级领悟</b><span>{{ petPreview.growth.join('　') }}</span></div>
                  </div>
                  <div class="rm-row">
                    <span class="rm-btn" role="button" @click="backPetAdd">返回</span>
                    <span class="rm-btn" role="button" @click="rollPet(petPreview.id)">重掷</span>
                    <span class="rm-btn acc" style="flex:1" role="button" @click="acceptPet">确认添加</span>
                  </div>
                </div>
              </n-modal>

              <!-- 技能 picker modal -->
              <n-modal :show="skillPickerShow" @update:show="v => { if(!v) closeSkillPicker(); }" preset="card" :mask-closable="true" class="rm-modal" style="width:380px;max-width:calc(100vw - 24px);">
                <template #header>
                  <span class="rm-mh"><span class="rm-mh-tx"><small>{{ selectedKind==='pet' ? '宠物技能' : '技能' }} · 已学 {{ ownedSkills.length }} 个</small>{{ detail ? detail.name : '' }}</span></span>
                </template>
                <div class="rm-dl">
                  <div v-if="selectedKind==='pet'" class="rm-seg">
                    <span v-for="mode in ['全部','已学','全队','指定']" :key="mode" class="rm-segi" :class="{act:petFilter===mode}" role="button" @click="petFilter=mode">{{ mode }}</span>
                  </div>
                  <n-input v-model:value="skillQ" size="small" clearable :placeholder="selectedKind==='pet' ? '搜索技能名称、效果或 #ID' : '搜索技能名称或 ID'">
                    <template #prefix><MIcon name="search" :size="14"/></template>
                    <template #suffix><span class="rm-count">{{ filteredSkills.length }}</span></template>
                  </n-input>
                  <div class="rm-table">
                    <n-data-table :columns="skillColumns" :data="filteredSkills" size="small" :bordered="false" :max-height="selectedKind==='pet' ? Math.max(95,skillTableMaxH-42) : skillTableMaxH"
                                  virtual-scroll :row-key="rowKey" :pagination="false"/>
                  </div>
                </div>
              </n-modal>

              <!-- 确认 modal -->
              <n-modal :show="confirmShow" @update:show="v => { if(!v) cancelConfirm(); }" preset="dialog" type="warning" title="确认操作"
                       :content="confirmMsg" positive-text="继续" negative-text="取消" @positive-click="doConfirm" @negative-click="cancelConfirm"/>
            </n-config-provider>
            `
        });

        /* ==================== 初始化 ==================== */
        function mount() {
            var host = document.createElement('div');
            host.id = 'rmmod-ui';
            // 纯挂载容器：不设置 positioning/z-index/transform，避免 Vue/Naive 重置 z-index，
            // 也避免 transform 让 fixed 后代相对容器定位。层级由面板/球自身的 fixed + 高 z-index 保证。
            host.style.cssText = 'pointer-events:none;';
            document.body.appendChild(host);
            // 面板样式在 rmmod-ui.css：核心调用 initUi 前已用 <link> 加载完成，挂载即带样式

            var app = Vue.createApp(ModApp);
            app.component('MIcon', MIcon);
            app.mount(host);
            L('vue ui mounted');

            // 触摸拦截：游戏的 TouchInput 在 document 上监听 touchstart/touchmove（passive:false），
            // 只要触点在画布坐标内就 preventDefault，导致 MOD UI 内原生滚动和 click 合成全部失效。
            // 在捕获阶段把来自 MOD UI 的触摸事件拦下（stopPropagation），游戏处理器收不到就不会
            // preventDefault；同时避免点面板时游戏角色跟着走/触发确认。
            ['touchstart', 'touchmove', 'touchcancel'].forEach(function (name) {
                document.body.addEventListener(name, function (e) {
                    if (isModUiTarget(e.target)) e.stopPropagation();
                }, true);
            });
            // touchend 额外 preventDefault：彻底抑制原生 click 合成。否则 pointerup 里补丁派发的 click
            // 刚挂载弹窗，紧随其后的真实 click 会落在弹窗遮罩上把弹窗瞬间关掉。
            document.body.addEventListener('touchend', function (e) {
                if (isModUiTarget(e.target)) { e.stopPropagation(); e.preventDefault(); }
            }, true);

            // 键盘隔离：游戏 Input 在 document 上监听 keydown，会对 Backspace/方向键 preventDefault
            // （输入框里删不了字），且把 Q/W/X/Z/Esc 等映射成游戏按键（搜索时打字会让游戏开菜单/确认）。
            // 在 body 冒泡阶段截停来自 MOD UI 的键盘事件：输入框自身已处理完，游戏的 document 监听收不到。
            ['keydown', 'keyup', 'keypress'].forEach(function (name) {
                document.body.addEventListener(name, function (e) {
                    if (isModUiTarget(e.target)) e.stopPropagation();
                }, false);
            });

            // 鼠标隔离：下方触摸补丁合成的 mousedown/mouseup 会冒泡到 document，被游戏 TouchInput
            // 当成点按（点面板时人物朝面板背后的位置走、触发调查）。这里不能直接截停冒泡——Naive 的
            // 滑条拖动依赖 window 上的事件委托——改为让游戏的按下处理忽略来自 MOD UI 的事件；
            // _onLeftButtonDown/_onRelease 是被绑定监听器内部动态调用的，替换后立即生效。
            (function guardGameMouse() {
                var TI = window.TouchInput;
                if (!TI || TI.__rmGuard) return;
                var skipRelease = false;
                if (typeof TI._onLeftButtonDown === 'function') {
                    var down0 = TI._onLeftButtonDown;
                    TI._onLeftButtonDown = function (event) {
                        if (event && isModUiTarget(event.target)) { skipRelease = true; return; }
                        return down0.apply(this, arguments);
                    };
                }
                if (typeof TI._onRelease === 'function') {
                    var rel0 = TI._onRelease;
                    TI._onRelease = function () {
                        if (skipRelease) { skipRelease = false; return; }
                        return rel0.apply(this, arguments);
                    };
                }
                TI.__rmGuard = true;
            })();

            // 触摸补丁：游戏插件对触摸事件 preventDefault，导致整页真实点按都不合成 click
            // （游戏引擎只听 touch 事件所以自身无恙，但 WebView 的 UI 全部失灵）。
            // 这里在 body 上于 pointerup 时对"未移动的按点"重新派发一次 click（覆盖面板 + 各级 modal），
            // 并把随后到达的真实 click 拦截掉以防双重触发。
            // 另外合成 mousedown/mousemove/mouseup：naive 的滑条等组件靠兼容鼠标事件驱动，
            // 而这套事件已被 touchend preventDefault 抑制；只对触摸指针合成，避免鼠标双触发。
            var shimDown = null, shimLast = null; // shimDown: {id,x,y,t,target,decided: null|'tap'|'h'|'v'}
            function fireMouse(target, type, x, y) {
                if (!target || !target.dispatchEvent) return;
                var syn = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0, view: window });
                syn.__rmShim = true;
                target.dispatchEvent(syn);
            }
            /* 多指：记录按 pointerId 归属，其它手指的按下/抬起不得清掉或拿走面板手指的记录。否则一指按面板、
               另一指碰画布时面板点按会丢；画布手指先抬起还会拿走记录，对画布合成 mousedown/mouseup，
               guardGameMouse 放行后游戏当成一次点按。画布上的按下不动记录；面板上的新按下直接覆盖，
               即使某次 pointerup 没捕获到，残留记录也会被下一次点按顶掉，不会卡死 */
            document.body.addEventListener('pointerdown', function (e) {
                // 只记录 MOD UI 上的按下：游戏画布上的拖动（每秒上百个 pointermove）随即在首个判断处返回
                if (e.pointerType !== 'touch' || !isModUiTarget(e.target)) return;
                shimDown = { id: e.pointerId, x: e.clientX, y: e.clientY, t: Date.now(), target: e.target, decided: null };
            }, true);
            document.body.addEventListener('pointermove', function (e) {
                if (!shimDown || e.pointerType !== 'touch' || e.pointerId !== shimDown.id) return;
                if (!shimDown.decided) {
                    var dx = e.clientX - shimDown.x, dy = e.clientY - shimDown.y;
                    if (Math.abs(dy) > Math.abs(dx) && Math.abs(dy) > 12) shimDown.decided = 'v'; // 纵向滚动，放弃鼠标合成
                    else if (Math.abs(dx) > 12) { shimDown.decided = 'h'; fireMouse(shimDown.target, 'mousedown', e.clientX, e.clientY); fireMouse(e.target, 'mousemove', e.clientX, e.clientY); }
                } else if (shimDown.decided === 'h') {
                    fireMouse(e.target, 'mousemove', e.clientX, e.clientY);
                }
            }, true);
            document.body.addEventListener('pointerup', function (e) {
                var down = shimDown;
                if (!down || e.pointerType !== 'touch' || e.pointerId !== down.id) return;
                shimDown = null;
                var dx = e.clientX - down.x, dy = e.clientY - down.y;
                var still = !down.decided && (dx * dx + dy * dy) < 144 && (Date.now() - down.t) < 800;
                if (still && isModUiTarget(e.target)) {
                    // 静止点按：补全 mousedown/mouseup
                    fireMouse(e.target, 'mousedown', e.clientX, e.clientY);
                    fireMouse(e.target, 'mouseup', e.clientX, e.clientY);
                } else if (down.decided === 'h') {
                    fireMouse(down.target, 'mouseup', e.clientX, e.clientY);
                    return;
                } else return;
                if (!e.target || !e.target.closest) return;
                shimLast = { target: e.target, t: Date.now() };
                var syn = new MouseEvent('click', { bubbles: true, cancelable: true, clientX: e.clientX, clientY: e.clientY, view: window });
                syn.__rmShim = true; // 标记合成事件，避免被下方去重逻辑自己拦掉
                e.target.dispatchEvent(syn);
                var tn = e.target.tagName;
                if (tn === 'INPUT' || tn === 'TEXTAREA') { try { e.target.focus(); } catch (err) {} }
            }, true);
            // 指针被系统取消（如手势被滚动接管）时清掉按下记录，避免下一次点按误判
            // （横向拖滑条中被取消时补一个 mouseup，避免滑条停在"拖动中"状态）
            document.body.addEventListener('pointercancel', function (e) {
                var down = shimDown;
                if (!down || e.pointerId !== down.id) return;
                shimDown = null;
                if (down.decided === 'h') fireMouse(down.target, 'mouseup', e.clientX, e.clientY);
            }, true);
            document.body.addEventListener('click', function (e) {
                if (e.__rmShim) return;
                if (shimLast && e.target === shimLast.target && Date.now() - shimLast.t < 600) {
                    e.stopPropagation(); e.preventDefault();
                }
            }, true);
        }

        try { loadIconSet(); } catch (e) {}
        mount();
    }

    core.provideUi(initUi);
})();
