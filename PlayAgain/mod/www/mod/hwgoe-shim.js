/* PlayAgain HWGOE 兼容垫片 —— 在 rpg_sprites.js 之后、js/plugins.js 之前加载（见 patches/assets/www/index.html）
 *
 * 原版 HWGOE 是"联网外挂"宿主对象：登录、云存档、同屏玩家、服务器时间。它由壳侧提供，
 * 外围 SDK（TapTap/云存档/同屏服务器）剥离后就不再存在。游戏本体仍有 3 处**无守卫**地
 * 直接引用它（插件里其余 HWGOE 调用都在注释/说明文字里，不会执行）：
 *   - Map069 事件 51（天之上 · 滑稽树）条件式: HWGOE.server.timestamp() - V[166] >= 21600000
 *   - 公共事件 249「存档不提示」(Map072 武器店购物后调用): HWGOE.save.cloudSaveGame(...)
 *   - 公共事件 430「存档是否成功」: HWGOE.save.saveStatus()
 * Yanfly 的 command355/command111 把脚本异常 try/catch 吞掉，所以症状不是报错而是静默失效
 * （滑稽树永远显示"光辉暗淡"、云存档调用无效）。
 *
 * 这里补最小实现：服务器时间退化为本地时间（滑稽树的 6 小时冷却按设备时钟走），
 * 云存档降级为 no-op（本地存档仍由游戏自身 StorageMrg/DataManager 负责），
 * saveStatus 返回 -1（公共事件 430 里 -1 分支什么都不做，不会弹"云存档失败"）。
 *
 * 副作用及补偿：Star_Designation 在 Scene_Title.prototype.initialize 里（运行期，与 script
 * 加载顺序无关）用 !window.HWGOE 判断"前置插件缺失"，缺失时安装一套本地同屏回退逻辑。
 * 那套逻辑大部分是空转（没有同屏服务器数据），HWGOE 存在时被整体跳过；但其中的
 * Sprite_Character.updateOther 覆写是全工程唯一调用玩家名牌 show() 的地方，而同插件无条件
 * 安装的 Sprite_Character.initialize 建好名牌后立刻 hide()。原版壳从未定义 HWGOE，回退分支
 * 一直在跑、名牌可见；本垫片一定义就把名牌（角色名 + 称号 + 图标）永久藏掉了。
 * 所以下面单独补回那段 show/hide，其余回退逻辑不需要。
 *
 * 加载位置的要求只有两条：早于第一次 Scene_Title 初始化（HWGOE 才会生效），且晚于
 * rpg_sprites.js（下面要包装 Sprite_Character）。放在 plugins.js 之前同时满足两者，
 * 并让这层包装处于 Star_Designation 两层 updateOther 覆写之内，与原回退分支的层次一致。
 */
(function () {
    if (window.HWGOE) return;   // 真机若有真身则绝不覆盖（真身存在时回退分支本就不该装，名牌也交给真身）
    window.HWGOE = {
        save: {
            // 云存档通道随外围 SDK 剥离：保留调用点不抛错。返回 false = 未上传（无云存档能力）
            cloudSaveGame: function () { return false; },
            // -1 = 无云存档能力（公共事件 430 的 -1 分支为空，不打扰玩家）
            saveStatus: function () { return -1; },
            // 必须调用时现读：垫片加载时 $gamePlayer 还是 null，加载期快照永远只能拿到默认值
            latestSavefileId: function () {
                try {
                    if (window.$gamePlayer && $gamePlayer.SaveGameId) return $gamePlayer.SaveGameId;
                    if (window.DataManager && typeof DataManager.lastAccessedSavefileId === 'function') {
                        return DataManager.lastAccessedSavefileId() || 1;
                    }
                } catch (e) { }
                return 1;
            }
        },
        server: {
            // 服务器时间 -> 本地时间
            timestamp: function () { return Date.now(); }
        },
        utils: {
            fileExists: function () { return Promise.resolve(false); }
        },
        map: {
            maxPlayers: function () { return Promise.resolve(0); },
            sameScreenGolbal: function () { return Promise.resolve(false); }
        }
    };

    // 补回 Star_Designation 回退分支里的名牌显隐（ref Star_Designation.js 回退分支的
    // Sprite_Character.updateOther）。语义逐条照搬：玩家名牌常显；载具名牌只在"是玩家当前
    // 乘坐的载具且坐标重合"时显示，不是当前载具则隐藏，是当前载具但坐标未重合时保持原状。
    // 回退分支里按 _nameStatus 前缀重绘 (0,0,180,28) 的那段不搬：那是给同屏他人的 28 高
    // 名牌用的，画在 78 高的本机名牌上位置是错的，且外层无条件覆写已自行处理前缀重绘。
    if (typeof Sprite_Character !== 'function' || typeof Game_Vehicle !== 'function') return;
    var _updateOther = Sprite_Character.prototype.updateOther;
    Sprite_Character.prototype.updateOther = function () {
        _updateOther.apply(this, arguments);
        var n = this._nameSpriteOL, c = this._character;
        if (!n || !window.$gamePlayer) return;
        if (c === $gamePlayer) { n.show(); return; }
        if (c instanceof Game_Vehicle) {
            var v = $gamePlayer.vehicle();
            if (c !== v) n.hide();
            else if (v._realX === $gamePlayer._realX && v._realY === $gamePlayer._realY) n.show();
        }
    };
})();
