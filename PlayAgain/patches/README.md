# patches/ 补丁清单

构建时整体覆盖到 apktool 解码目录（`cp -r patches/. <解码目录>/`）。
基线原版：`game.apk`（md5 `4563cf23eb1a57af7730b858efc8b612`，v5.2.5 / versionCode 525）。

| 文件 | 改动内容 |
|---|---|
| `AndroidManifest.xml` | 只保留运行必需权限（网络/存储/唤醒锁/振动），并加 `android:debuggable="true"`（WebView CDP 远程调试）。SDK 组件/meta-data 全部删除，条目见 `strip-sdk.txt` 头注释 |
| `strip-sdk.txt` | 外围 SDK 剥离清单，`build.sh` 的 `[3.5/7]` 阶段逐行 `rm -rf`（支持 glob）。**一项都没命中即中止构建**：清单与产物不匹配时静默跳过会让全套 TapTap/广告 SDK 留在包里 |
| `assets/www/index.html` | 整体替换为明文布局版（引用 `js/*.js`，对应解密后的资源；原版引用加密模块 `jfm_data/<sha256>.mjs`），并插入两个 script 标签：游戏脚本最前的 `mod/rmmod.js`（作弊核心；vendor 与面板由它懒加载）与 `rpg_sprites.js` 之后、`plugins.js` 之前的 `mod/hwgoe-shim.js`（HWGOE 垫片，见下） |
| `smali_classes2/com/qihoo/rpgplugin/MainActivity.smali` | ① `createWebsite()` 内插 `invoke-static {p0}, Lcom/rmmod/ModFloatingWindow;->show(Landroid/app/Activity;)V`（同时注册 `window.MOD` 桥）；② `onDestroy()` 内插 `ModFloatingWindow;->hide()`；③ 启动链跳过 TapTap 登录/防沉迷/隐私弹窗（原 `Config.Single_Game` 分支已被整体移除，直接 `createWebsite()`）；④ 去掉广告 SDK 的运行时权限申请 |
| `smali_classes2/com/qihoo/rpgplugin/RmApplication.smali` | `initLD()` 置空（360 LDSdk 设备标识采集已剥离，原为无条件初始化） |
| `smali_classes2/com/qihoo/rpgplugin/plugin/alert/JsAlertHelperImpl.smali` | 广告 SDK（torch）的 `TORCH_Type` 分发删除；含该键的 prompt 一律 `cancel()` 吞掉，其余交回默认处理 |
| `assets/www/js/plugins/TorchSDK.js` | `TorchSDKInit` 置空（不再经 `alert()` 向已剥离的原生层发 `TORCH_Type=init`）；`TorchMap`/`JsonString`/`nativeToJs` 保留 |
| `assets/www/js/plugins/TorchRewardAd.js` | 「看广告换奖励」改为**奖励直发**：不再加载广告，`setTimeout(0)` 后按 `onAdShow → onReward → onAdClose` 时序回调 |

## 不在本目录、但同属补丁层的两处

| 位置 | 改动内容 |
|---|---|
| `mod/www/mod/hwgoe-shim.js` | `HWGOE` 垫片（云存档/服务器时间宿主对象）。游戏本体有 3 处无守卫引用它（`Map069` 滑稽树条件式、公共事件 249/430），缺失时被 Yanfly 的 `try/catch` 静默吞掉 → 功能失效。定义 HWGOE 会让 `Star_Designation`（Scene_Title 初始化时判断 `!window.HWGOE`）跳过 245 行同屏回退逻辑，其中唯一的玩家名牌显示逻辑由垫片单独补回——所以垫片要包装 `Sprite_Character`，须在 `rpg_sprites.js` 之后、`js/plugins.js` 之前加载 |
| `tools/patch/recipes.js`（build.sh 的 `game_patch` 步骤） | 构建期修补 `js/plugins/hc.js`：配方表从「壳注入 wasm 解密 `qingyi/<sha256>`」改为读明文 `data/Recipes.txt`，并补 HTTP/网络错误兜底。不加这一步 `$gameRecipes` 恒为 `null`，玩家点菜单「制作」必进错误画面。锚点硬校验，命不中即中止构建 |

通用 MOD 网页层（rmmod.js / rmmod-ui.js / rmmod-ui.css / vendor/）不在本目录，真源是仓库根 `shared/mod/www/mod/`；本作独有的 `hwgoe-shim.js` 在 `mod/www/mod/`。构建时先后铺到 `assets/www/mod/`。

换游戏版本时入口方法名与行位可能变化（360 壳是 `createWebsite`，其他壳需重新定位 WebView 初始化方法），需按新版重做 diff 与补丁，不能直接复用；`recipes.js` 的锚点同样需要按新版 `hc.js` 复核。
