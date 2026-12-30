# 《再刷一把》(Play Again) MOD 直装包

> 本文件是 **v5.2.5 一代**（360 加固壳）的方案档案。仓库根目录的 `再刷一把-v5.6.2-release(3).apk` 是第三方二改加固版，
> 结构/校验/网页层完全不同，直装方案见 [v562/README.md](v562/README.md)（`python PlayAgain/v562/build.py` 构建）。

## 游戏信息

安卓 5.2.5 的 [R35 菜单版](docs/MENU525.md) 可在「数据 → 宠物」添加普通或变异宠物、预览和重掷属性、编辑技能。「掉落倍率」沿用 R34 的概率算法，每次命中的数量遵循游戏规则。原 R33 无菜单安装包保持不变。如需从原版 5.2.5 APK 直接一键转换为优化版（无菜单）或优化+MOD版（含源码全链路脚本与免环境单文件 `.exe` 转换器），见 [docs/CONVERTER525.md](docs/CONVERTER525.md)。

安卓原版 5.2.5 的[后期存档优化与平板实测](docs/PERF525.md)已更新至 R33。[完整读档、怪物图鉴、状态与自动战斗技能页](docs/LOAD525.md)记录了分段耗时、按需初始化和逐项一致性检查。[存档、装备、战后补给和菜单回图实测](docs/RETURN525.md)包含四轮平板验证与复测命令。[多版本实机对照表](build/perf525/pipeline/r25/rounds.html)可按重复卡顿、最新峰值和变化量排序。[画布和文字绘制实测](docs/CANVAS525.md)包括装备说明、列表、纹理上传和多轮卡顿排序。[全链路实测](docs/PIPELINE525.md)包含状态图集误写修复、Perfetto 时间线、内存回收和 GPU 采样。[R21 审阅](docs/REVIEW525-R21.md)包括技能页重绘、换装对比和冷却修正。历次优化包含进战筛选、伤害与命中判断、动态 TP 和角色缩放、装备预览深复制、多技能与被动、挂机选招、冷却、存读档、进战、换装对比、装备说明绘制和贴图优化，以及批量掉落、回图、装备、商店、120 Hz 主循环、WebGL 绘制、独立包构建和自动回归命令。普通构建也会加载十六份优化脚本。独立包使用新包名，可与 5.6.2 共存。[脚本审查与 45 条历史建议核对](docs/REVIEW525-R18.md)列出核实结果和仍需测试的路径。使用 [suite525.py](tools/perf/suite525.py) 的 `--matrix` 默认追加 3,000 件防具用于大背包测试，可连续测常规后期档、大背包、慢帧调用栈、插件覆盖、地图拾取、集中掉落和实战发奖。使用 `--extra 3000 --skills` 同时增加独立防具、战技、魔法和被动。进战、选招及存档兼容性分别使用 `--tasks entryCheck`、`--tasks skillCheck` 和 `--tasks saveCheck`，从标题界面分别执行。使用 `--tasks compareCheck tooltipCheck` 检验换装预览和说明文字像素。

- 包名 `com.hjgzs.zsyb`，RPG Maker MV/MZ 混合引擎 + qihoo 风格插件壳（非真加固，dex 明文），入口 Activity `com.qihoo.rpgplugin.MainActivity`
- 游戏逻辑全部在 `assets/www`；图片/音频 `.rpgmvp/.rpgmvo` XOR 加密（引擎自解），密钥 `a7f1bbc90496ca91cfd4c4fd6a33d161`
- **脚本与数据加密**：`www/jfm_data/<sha256(路径)>`（全部 JS 模块，含入口 `index.html` 引用的 `.mjs`）与 `www/qingyi/<sha256>`（226 个 data/*.json），由壳内 `X5WebView$1`（WebViewClient）拦截请求按需解密
- **登录门**：`Config.Single_Game=true` 时 MainActivity 走 TapTap 全链（`TapLoginHelper.init` → 登录监听 → 防沉迷 → 登录检查，失败 `finish()`）；模拟器 / TapTap 未登录设备上表现为启动即闪退
- 测试设备：OPD2404 平板（2120x3000 @420dpi）、MuMu 模拟器（Android 15 x86_64）

## 重打包必须处理的两件事（踩坑记录 2026-09-04）

1. **登录门**：`patches/` 里 `Config.smali` 把 `Single_Game` 改 `false`，跳过 TapTap 链直接 `createWebsite()`。**丢失此补丁的后果**：MuMu 上 TapTap 未登录 → 启动 1 秒内静默退出（无 crash 日志，进程自杀）；平板上因 TapTap 已登录而不暴露
2. **资源解密**：重打包后改走明文 index.html，不能依赖壳的运行时解密。build.sh 检测到加密布局（有 `jfm_data` 无 `js/`）时，**自动由 `tools/decrypt/decrypt.js` 解码** `jfm_data→js/`、`qingyi→data/`（按 `tools/decrypt/resource-map.json` 的 digest→路径清单命名），并删除 `jfm_data/qingyi`，不再依赖本地 `decode/` 缓存。

   解密算法（已验证可从原版 apk 单独复现，无需运行时抓取）：`jfm_data`/`qingyi` 文件名 = sha256(URL)；`key = digest[48:64]` 逐字节 ^ `0xb6`，`iv = digest[0:16]`，AES-128-GCM，authTag = 密文末尾 16 字节。`resource-map.json`（仅字符串路径，可入库）由 `tools/decrypt/gen-map.js` 从"apk 密文 + 正确命名的 decode/www"生成；**换游戏版本需重跑 `gen-map.js` 重新生成清单**并同步更新 `patches/` 的 smali diff。构建需 `node`（仅 stdlib，无 npm 依赖）。

## 目录内容

| 路径 | 说明 |
|---|---|
| `game.apk` | 原版包（补丁基线，md5 `4563cf23...`，v5.2.5；不入库） |
| `build.sh` | 一键构建：原版 APK → 成品，全自动 |
| `docs/` | 5.2.5 专项文档（更新说明 `RELEASE525.md`、一键转换 `CONVERTER525.md`、菜单 `MENU525.md`、性能实测与审阅档案） |
| `converter525/` | 纯 Go 单文件离线转换器源码（方案 B，构建产物 `assets/` 不入库） |
| `patches/` | 补丁覆盖层（manifest / 入口 smali / index.html / strip-sdk.txt），逐项说明见其内 README |
| `mod/` | 本作独有层：`java/com/rmmod/FrameRate525.java` 与 `www/mod/`（`hwgoe-shim.js`、`pets525.js` 及 16 份 `perf525*.js`）。通用 MOD 在仓库根 `shared/mod/` |
| `build/` | 产物 `PlayAgain-mod.apk`；`--fast` 时另有解码缓存 `cache-<md5>/`（均不入库） |
| `tools/` | `convert525.py` / `pack_converter525.py`（一键转换与打包）、`decrypt/`（自动解码与清单）、`patch/`（构建期 JS 补丁）、`perf/`（压测/CDP 探针/Perfetto 分析）、`tests/`（离线回归测试） |
| `v562/` | v5.6.2 二改加固版直装方案（`build.py` + Java 绕壳/签名伪装） |
| `decrypt/` `extract/` `original-dex/` | 早期逆向/结构分析产物（一次性研究用，不入库；密码算法已沉淀进 `tools/decrypt/` 与 README） |
| `backup-save/` `backup-tablet-save/` | 手机/平板测试存档备份（不入库） |

## 架构（混合方案：原生球 + WebView 面板）

- **悬浮球**：`ModFloatingWindow` 挂在 MainActivity 的内容容器 `android.R.id.content` 上（免 `SYSTEM_ALERT_WINDOW` 权限；不覆盖导航栏，Android 10+ 球区域排除出系统返回手势）。**静态**球：与面板同色系的石墨圆底 + 金色描边 + 金色 "MOD" 字样，圆形轮廓阴影，无动画。拖动在原生层（LayoutParams 固定左上角无 margin，位置完全用 translation 表示），松手吸附左/右边缘；位置存 SharedPreferences `rmmod_prefs`（ball_side/ball_y），屏幕尺寸变化（旋转/分屏）时按新尺寸重新摆放，始终在屏内。系统 ACTION_CANCEL 不视为点击
- **面板**：游戏 WebView 内 `rmmod.js` 注入 Vue3 + Naive UI（darkTheme，本地 vendor），修改器 / 数据两个页签（头部下划线页签），右侧贴边悬浮、上下撑满。视觉为石墨中性色 + 单一金色强调，层级靠明度区分、不叠描边；样式全部集中在 `rmmod-ui.css`（`:root` 上 `--rm-*` 设计令牌 + `rm-*` 类），模板不写内联样式。**懒加载**：`index.html` 只挂作弊核心 `rmmod.js`（纯 ES5），首次点球开面板时才依次注入 vue → naive → `rmmod-ui.js` → `rmmod-ui.css`，不拖游戏启动
- **桥**：`window.MOD = ModBridge`（`addJavascriptInterface`）。JS 每 150ms（面板打开/页面不可见时 600ms）`takeCommand()` 拉原生命令（球点击 → `queue("menu")` → 命令表 `COMMANDS.menu` 开面板，面板按钮也走同一张表）；`setBallVisible` 开面板时藏球；`log` → `Log.i("RMMOD")`。桥只暴露这三个接口（v11 删除了逆向期遗留的 `saveFile` 等）
- **入口补丁**：`decode/smali_classes2/com/qihoo/rpgplugin/MainActivity.smali`
  - `createWebsite()` 第 260 行：`invoke-static {p0}, Lcom/rmmod/ModFloatingWindow;->show(Landroid/app/Activity;)V`
  - `onDestroy()` 第 958 行：`invoke-static {}, Lcom/rmmod/ModFloatingWindow;->hide()V`
- manifest 已加 `android:debuggable="true"`（run-as + WebView CDP 调试依赖）

## 功能清单

- 作弊开关（两列开关项：名称 + 一句话说明 + 开关，点整项切换，开启为金色态；组标题显示已开数量，一键全部关闭）：战斗（无敌/一击必杀/免技能消耗，均只作用于我方）、移动（穿墙/无遇敌/常时奔跑）、锁定（HP/满HP/MP/TP）
- 倍率档位：经验/金钱 ×1/2/5/10/50/100、掉落 ×1/2/3/5/10，另可自定义 1~100，分段控件呈现（替代原 1~100 滑条：手机上一格约 2px 难以精确，且拖动依赖合成鼠标事件）；移速加成 默认/+0.5/+1/+1.5/+2/+3（更大会跳格）
- 锁值步进：锁HP值/锁MP值（步进 100）、锁TP值（步进 10），不超过上限
- 快捷操作（分组）：金币增加/设为任意值；战斗（全队回满/全灭敌人/逃离战斗，非战斗时禁用）；物资（全物品/武器/防具×99，物品不含重要/隐藏物品）；存档（存/读槽1、新游戏、回标题，覆盖与丢进度操作二次确认）；卡死修复（恢复画面/清除图片/中止事件/解除强制移动/返回地图）
- 数据 tab：物品/武器/防具/角色/地图/开关/变量 分类 + 搜索 + 刷新 + naive-ui 虚拟滚动（1152 条目），图标解密渲染，表格高度随屏幕自适应；详情弹窗操作后不关闭、原地刷新（物品 +1/+10/+99/-1/清零，角色显示等级/HP/MP 且等级默认当前值）
- 作弊状态持久化：localStorage `rmmod-cheats`（setState 防抖写回，启动恢复并做取值校验）；面板页签/数据分类/折叠状态存 `rmmod-ui`
- 悬浮球位置持久化：`rmmod_prefs`（SharedPreferences）
  - 注意：`rmmod_prefs.xml` 里 `expmult:` 等带冒号旧键是**早期原生菜单版本的遗留孤儿数据**，现代码不读不写，无害

## WebView 内四大坑与修复（通用经验）

1. **游戏清零内联 z-index**（`Graphics._modifyExistingElements`）→ MOD 层级全部用样式表 `!important` 声明：`#rmmod-ui > .n-config-provider` z-99990、`.rm-panel` z-2147483002、`n-modal` 容器 z-100000。**mask 绝不能跟着抬**，否则遮罩反过来盖住弹窗卡片
2. **游戏在 document 捕获阶段对触摸 preventDefault**（`TouchInput`）→ MOD UI 的 touchstart/move/cancel 在捕获阶段 `stopPropagation`；touchend 再 `preventDefault`（防真实 click 落到刚打开的弹窗遮罩上瞬间关闭）。面板滑条靠兼容鼠标事件 → pointermove 合成 mousedown/mousemove/mouseup，并做**手势方向仲裁**（纵向滚动放弃鼠标合成，防误拖滑条，合成 click 带 `__rmShim` 标记 + 去重）
3. **弹窗卡片钉死在左上角**：面板容器的 `transform: translateZ(0)` 使 modal 容器成为 fixed 后代的包含块 → MOD 容器一律不加 transform
4. **球/按钮点不到（click 被杀）**：原生球不依赖 click（`onTouch` UP 直接 `queue("menu")`）；HTML 层按钮用 pointerup 重派发兜底
5. **面板操作漏到游戏**（v9 修复）：合成的 mousedown 冒泡到 document 被 `TouchInput` 当成地图点击（人物朝面板背后走）→ 包装 `TouchInput._onLeftButtonDown/_onRelease` 忽略来自 MOD UI 的事件（不能截停冒泡：Naive 滑条依赖 window 上的事件委托）；游戏 `Input` 对 Backspace/方向键 preventDefault 且把 Q/W/X/Z 映射成游戏键 → body 冒泡阶段截停来自 MOD UI 的键盘事件

## v9 功能修复（相对 v8，按原版 MV 语义校验）

- **无遇敌效果相反**：旧版让 `makeEncounterCount` 返回 0，但该方法是给 `_encounterCount` 赋值而非返回值，计数器不再重置 → 几乎每步遇敌。改为 `canEncounter/executeEncounter` 返回 false
- **无敌连敌人一起无敌**：`gainHp` 钩子不分敌我，开无敌后打不动敌人。改为只保护我方，并在 `makeDamageValue` 源头归零、挡掉即死状态
- **免技能消耗敌我不分**：同上，只作用于我方；一击必杀不再秒混乱时被打的队友
- **设等级按差值算**：`changeLevel(level)` 参数是目标等级，旧版传 `目标-当前`，设 50 级得到 49 级，再设一次变 1 级
- **全灭敌人无效**：原版没有 `BattleManager._enemies`，改用 `$gameTroop.aliveMembers()`；战斗判定改用 `$gameParty.inBattle()`（`_phase` 战后不清空），并播放倒下效果
- **数量"设为 0"变成 1**、**变量 `12abc` 被截成 12**、**非战斗时"全灭敌人"也提示成功**、**存档不调 `onBeforeSave`/读档不调 `onAfterLoad`**、**全物品发放空名占位条目** 等一并修复
- **性能**：作弊钩子读原始配置对象（不走 Vue 响应式 Proxy）、直接生成包装函数透传 `arguments`（不再每次调用分配 arguments 对象），每帧对所有角色调用的移动/通行钩子开销降到约 1/60；触摸补丁只跟踪 MOD UI 上的按下，游戏画布上的拖动不再逐事件做 DOM 查询；状态栏无变化不触发整面板重渲染；图标裁剪复用同一画布
- 页面重载时若面板开着，原生球会永久隐藏 → 启动即恢复球显示（v11 起 `ModBridge.log` 只写 logcat，不再缓存）

## v10 修复（2026-11-08，重打包后游戏功能失效两类）

两个 bug 都是「原版靠壳/服务器提供的东西，重打包后不存在，而游戏代码没有守卫」——症状分别是**必崩**和**静默失效**。

### 1) 点菜单「制作」必崩（RecipeCrafting / `js/plugins/hc.js`）

- **根因**：配方表加密放在 `www/qingyi/<sha256(路径)>`，由壳内 `X5WebView$1` 拦截请求后注入 wasm 胶水（`window.digest_path`/`decrypt_ciphertext`），插件再调**壳侧宿主函数** `decryptGameData()` 解密。重打包走明文布局后：`qingyi/` 已被 `tools/decrypt/decrypt.js` 解到 `data/Recipes.txt` 并删除（原路径 404），`decryptGameData` 也只在壳的 `shouldInterceptRequest` 特判里存在。
- **为什么没被发现**：`loadRecipeFile()` 的 `onload` 是 `async function` 且**没有 `onerror`**，两处失败都被静默吞掉 → `$gameRecipes` 恒为 `null` → 玩家点菜单「制作」时 `Window_RecipeList.resetRecipes()` 里 `$gameRecipes.length` 抛 `TypeError` → `SceneManager` 停摆进 "Game has encountered a bug" 全屏错误（`_stopped=true`，除重启无解）。
- **修复**：构建期补丁 `tools/patch/recipes.js`（build.sh `[3.6/7]` 阶段，锚点硬校验、命不中即中止构建）把加载改成读明文 `data/Recipes.txt`，删掉 `decryptGameData` 调用，并补 HTTP 异常/网络错误两条兜底（`$gameRecipes` 退化为 `[0]`，窗口不再崩）。
- **实测**：修复前进制作场景 → `TypeError: Cannot read properties of null (reading 'length') at Window_RecipeList.resetRecipes (hc.js:490)`；修复后 `Scene_Crafting` 正常打开，学会配方后列表列出 太阳药水/雄狮合剂/… 共 9 条（炼金术页）。

### 2) `HWGOE` 缺失导致联网功能静默失效

- **根因**：`HWGOE`（云存档/同屏玩家/服务器时间的宿主对象）随外围 SDK 剥离后不存在，但游戏本体仍有 3 处**无守卫**引用：`Map069` 事件 51（天之上·滑稽树）条件式 `HWGOE.server.timestamp() - V[166] >= 21600000`、公共事件 249「存档不提示」（`Map072` 武器店购物后调用）`HWGOE.save.cloudSaveGame(...)`、公共事件 430「存档是否成功」`HWGOE.save.saveStatus()`（`Star_Warehouse`/`Star_PetSynthesis` 里的云存档调用都在注释中，v11 更正）。
- **为什么没报错**：Yanfly 的 `command355`/`command111` 把脚本异常 `try/catch` 掉。症状是滑稽树永远显示「光辉暗淡了些」、云存档调用无效。
- **修复**：`mod/www/mod/hwgoe-shim.js`（由 `index.html` 在 `rpg_sprites.js` 之后、`js/plugins.js` **之前**引入）：`server.timestamp()` → 本地时间（滑稽树 6h 冷却按设备时钟走），`save.cloudSaveGame()` → no-op（本地存档仍由游戏自身负责），`save.saveStatus()` → `-1`（公共事件 430 的 `-1` 分支为空，不弹「云存档失败」）。顺带让 `Star_Designation` 的 `!window.HWGOE` 判定（在 Scene_Title 初始化时做）为假，跳过那 245 行没有服务器数据可用的同屏回退逻辑，游戏走原版 `Scene_Map`。
- **v11 回归修复**：该回退分支里的 `Sprite_Character.updateOther` 覆写恰好是全游戏唯一让玩家头顶名牌（角色名 + 称号 + 图标）显示的地方，跳过后名牌永久隐藏。垫片现单独补回这段显隐逻辑（玩家名牌常显，载具名牌仅在乘坐且坐标重合时显示），其余同屏回退仍不安装；桌面实测截图与「无垫片」原版一致。

### 3) 构建脚本加硬（同批）

- `javac` 失败不再被 `| grep ... || true` 吞掉，编译失败直接中止（v11 起管线统一在 `tools/lib/common.sh`）
- `strip-sdk.txt` 逐行去 `\r` 防 CRLF 签出；并且**一项都没命中就中止构建**（换行/路径/版本漂移会让外围 SDK 原封不动留在包里，此前是静默跳过）
- gen1 剥离清单补 `MainActivity$4$$ExternalSyntheticLambda0.smali`（其字段类型是被删的 `MainActivity$4`，当前静态不可达但属隐患）

## 性能（实测，作为"不换原生控件框架"的依据）

- 面板打开 17ms；首渲染仅一次 140ms 长任务；列表滚动 57FPS、零长任务；内存 117MB
- 结论：WebView + Vue 面板流畅度足够，交互能力（搜索/虚拟列表/图标）反而更强，保持混合方案

## 构建 / 调试

```bash
# 一键构建（推荐）：原版 game.apk 进 → build/PlayAgain-mod.apk 出，全自动
bash PlayAgain/build.sh [--fast] [-s 序列号] [原版APK路径]

# 快速重建：复用解码+解密缓存，其余步骤完整执行（= build.sh --fast）
bash tools/build.sh PlayAgain [序列号]

# CDP 调试（游戏运行中；--adb 自动找 webview_devtools_remote_<pid> 并 adb forward）
python ../tools/debug/cdp.py --adb --pkg com.hjgzs.zsyb eval "任意 JS 表达式"
```

注意：360 壳冷启动 30~40 秒，启动后截图别太早。

## 验收记录（2026-09-01，无线调试冒烟测试）

悬浮球显示/位置记忆 → 点球开面板 → 标题无图标 → 分组开关与倍率滑条渲染 → 数据 tab 1152 条加载 + 滚动 + 图标 → 关面板球回收 → localStorage 持久化（17 项完整状态写回）—— **全部通过**。

## 验收记录（2026-09-04，MuMu 闪退修复回归）

- **根因**：9/4 重跑 build.sh 重建时，旧 decode 树里的两个关键处理没沉淀进 patches/ —— ① `Config.Single_Game=false`（跳过 TapTap 登录链）；② 解密资源 `www/{js,data}`。MuMu 上 TapTap 未登录 → 登录检查失败 `finish()` → 启动 1 秒闪退（无 crash 日志）；平板因 TapTap 已登录 + 旧构建而未暴露
- **修复**：`Config.smali` 入 patches/；build.sh 增加解密资源换入步骤；两者均已文档化
- **回归**：MuMu（pm clear 全新数据）：进标题画面 ✓ 悬浮球 ✓ 面板 v8 完整渲染 ✓；平板（install -r 保留存档）：进标题 ✓ 悬浮球位置记忆 ✓ 面板 ✓ —— **全部通过**

## 验收记录（2026-09-04，外围 SDK 剥离）

双设备（平板 + MuMu）安装 `build/PlayAgain-mod.apk`（md5 `64bde54e...`），冷启动 + CDP 运行时抽查：

- **冷启动直达**：CDP 确认 `document.title=MOD_LOADED`、`scene=Scene_Title`（直达标题，无隐私弹窗/登录门）
- **奖励直发**：`window.showRewardAd` 运行时为**直发补丁**（`TorchMapMapper.put` + `setTimeout` 直接触发回调）——"看广告换奖励"点了即发
- **logcat**：无 `NoClassDefFoundError`/`VerifyError`/SDK 报错；进程存活
- **已知限制**：游戏模式拦截 adb 触摸注入，"看广告换奖励 / 悬浮球+面板"的字面点击需真实手指（自动化到运行时链路为止）

## 验收记录（2026-11-08，v10 配方表 / HWGOE 修复）

平板 OPD2403（Android 16）安装 `build/PlayAgain-mod.apk`（md5 `12c73af4...`）：

- **冷启动**：直达标题画面，`RMMOD mod v9 ready` + `cheat hooks installed (x16)`，logcat 无缺类/未捕获异常
- **MOD 面板**：原生悬浮球点开 → 修改器页正常（持久化状态恢复 2 项生效）
- **制作**：CDP 走玩家路径（`Scene_Menu` → `commandWindow.callHandler('crafting')`）→ `Scene_Crafting` 打开、`listWindow` 建成、`ErrorPrinter` 为空、`SceneManager._stopped=false`；学会配方后列表 9 条正常渲染 —— **修复前必现 TypeError 错误画面**
- **HWGOE**：`typeof HWGOE === 'object'`、`save.saveStatus() === -1`、滑稽树条件式由 `ReferenceError` 变为可求值（`true`）
- **gen2（再刷一把2）**：未受影响（无 `hc.js`、无 `HWGOE` 引用），复测冷启动直达标题 + 面板可用
