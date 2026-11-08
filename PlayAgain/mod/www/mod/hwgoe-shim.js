/* PlayAgain HWGOE 兼容垫片 —— 必须在 js/plugins.js 之前加载（见 patches/assets/www/index.html）
 *
 * 原版 HWGOE 是"联网外挂"宿主对象：登录、云存档、同屏玩家、服务器时间。它由壳侧提供，
 * 外围 SDK（TapTap/云存档/同屏服务器）剥离后就不再存在。但游戏本体仍有 4 处**无守卫**地
 * 直接引用它：
 *   - Map069 事件 51（天之上 · 滑稽树）条件式: HWGOE.server.timestamp() - V[166] >= 21600000
 *   - 公共事件 249「存档不提示」(Map072 武器店购物后调用): HWGOE.save.cloudSaveGame(...)
 *   - 公共事件 430「存档是否成功」: HWGOE.save.saveStatus()
 *   - 插件 Star_Warehouse / Star_PetSynthesis 的云存档调用
 * Yanfly 的 command355/command111 把脚本异常 try/catch 吞掉，所以症状不是报错而是静默失效
 * （滑稽树永远显示"光辉暗淡"、云存档调用无效）。
 *
 * 这里补最小实现：服务器时间退化为本地时间（滑稽树的 6 小时冷却按设备时钟走），
 * 云存档降级为 no-op（本地存档仍由游戏自身 StorageMrg/DataManager 负责），
 * saveStatus 返回 -1（公共事件 430 里 -1 分支什么都不做，不会弹"云存档失败"）。
 *
 * 顺带作用：Star_Designation 用 !window.HWGOE 判断"前置插件缺失"，从而安装一整套本地同屏
 * 回退逻辑（Scene_Map 的 initialize/start/stop/update 覆写 + updatePlayer/createOtherPlayer）。
 * 那套逻辑没有同屏服务器数据可用，属死代码；HWGOE 存在时自然跳过，游戏走原版 Scene_Map。
 */
(function () {
    if (window.HWGOE) return;   // 真机若有真身则绝不覆盖
    var lastId = 1;
    try { if (window.$gamePlayer && $gamePlayer.SaveGameId) lastId = $gamePlayer.SaveGameId; } catch (e) { }
    window.HWGOE = {
        save: {
            // 云存档通道随外围 SDK 剥离：保留调用点不抛错。返回 false = 未上传（无云存档能力）
            cloudSaveGame: function (id) { if (id) lastId = id; return false; },
            // -1 = 无云存档能力（公共事件 430 的 -1 分支为空，不打扰玩家）
            saveStatus: function () { return -1; },
            latestSavefileId: function () { return lastId; }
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
})();
