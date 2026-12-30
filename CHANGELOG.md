# 更新日志

## 《再刷一把》安卓 5.2.5 · R33–R35

- R33 优化批量掉落、进战、战斗计算、菜单绘制、图鉴和存读档。游戏逻辑采用 120 Hz 固定步长，屏幕刷新率仍由设备决定。
- R34 增加宠物技能编辑。「掉落倍率」只影响标准掉落判定的概率，单次命中数量沿用游戏规则。
- R35 增加宠物预览、形态选择、重掷和确认添加。保留现有出战宠物。
- [实测数据和测试边界](PlayAgain/docs/RELEASE525.md)区分原版逻辑与 R33 的性能对照，以及 R35 的功能回归。

## v12.1（2026-12-27）—— MOD 面板修复 + ResizeObserver 补丁

来源：`PlayAgain-5.6.2-Menu-Full-r3` 补丁（含 `ResizeObserver-fix-5.6.2`）。

- **ResizeObserver 报错源头修复**：`shared/mod/www/mod/vendor/naive-ui.prod.js` 的 `Ur.handleResize` 改为用
  `Map` 收集最新 entry、`requestAnimationFrame`（兜底 `setTimeout 16ms`）合并后派发，`unregisterHandler` 清理
  pending。修掉 Naive 数据表一帧内尺寸反复变化触发的 `ResizeObserver loop completed with undelivered
  notifications.`（MV 会当致命错误停主循环）。
- **rmmod.js**：存/读档兼容返回 Promise 的 `DataManager.saveGame/loadGame`（进行中加锁，失败不再提前清备份/切场景）；
  槽号/书签/金额/数量命令严格参数校验（`indexArg`/`amountArg`/`stockCommand`，拒绝 `save:2abc`、`item:1:0`、
  `allitems:-5`、`gold:abc` 等）；样式加载失败（超时用 `el.sheet` 判断）提示并可重试，不再无样式硬挂载。
- **rmmod-ui.js**：快捷操作确认框锁定命令与当前槽（确认时槽位变化则中止并提示重新确认）；快捷操作支持异步结果；
  金币空输入不再设为 0；触摸合成仅在静止点按且落在 MOD UI 内时补发鼠标事件/合成 click，拖动滑条只向按下目标发 mouseup。
- **测试**：新增 `tools/tests/menu-resize.cjs`（需要 playwright-core + Chrome），覆盖 resize 反馈与 20 轮表格筛选缩放、
  金币/手势/存档确认/非法参数/面板重开、异步存读档/数量校验/样式恢复三组；旧版 naive-ui 可复现原报错，补丁版全部通过。
- 已用补丁重新打包 `PlayAgain/build/PlayAgain-5.6.2-MOD.apk`（sha256 `fc73d74d…`）并在平板验收面板/数据页/存读档命令。

## v12（2026-12-27）—— 再刷一把 v5.6.2（二改加固包）直装 MOD

新增 `PlayAgain/v562/`：面向第三方二改加固版 v5.6.2（`再刷一把-v5.6.2-release(3).apk`，sha256 `97af843e…`）的
免拆壳直装 MOD 包，产物 `PlayAgain/build/PlayAgain-5.6.2-MOD.apk`，构建 `python PlayAgain/v562/build.py`。
完整技术档案见 [PlayAgain/v562/README.md](PlayAgain/v562/README.md)；制作/排查/验收流程复盘见
[PlayAgain/v562/PROCESS.md](PlayAgain/v562/PROCESS.md)。

- **绕壳**：`RmFactory`（manifest `appComponentFactory` 换成 `com.rmmod.RmFactory`）在壳初始化前用
  `ZipFile` 从安装包抽 `r/**` 载荷 + 内嵌原 4KB 签名块运行时合成 `files/orig.apk`（约 50ms）并把
  `sourceDir` / `LoadedApk.mAppDir` 指过去（`mResDir` 保持安装包以保住资源）；不改 Shell 的 `classes.dex`。
- **绕应用层签名校验**：`instantiateProvider` 里给 `ActivityThread.sPackageManager` 装动态代理（`SigSpoof`），
  `PackageInfo` 返回原证书 / 可解析的 `SigningInfo` / 重定向后的 `ApplicationInfo`，`z3.w.e()` 哈希比对通过。
- **白屏根因（v1 签名）**：二改的网页层 native（memfd `libmongodb.so`）会从 `/proc/self/maps` 找到
  `…/base.apk`，当作 ZIP 扫描 `META-INF/` 的 v1 签名证书；`uber-apk-signer` 默认附加 v1 调试签名 → native
  静默拒绝加载页面 → 白屏。改为 Android `apksigner` **只签 v2/v3（关闭 v1）**（与官方原包一致），页面正常加载。
- **MOD 注入**：`RmMod` 在 `instantiateActivity` 拿 MainActivity → 挂共享 `ModFloatingWindow` 原生球；
  页面是 `loadDataWithBaseURL` 内联 HTML，`addJavascriptInterface` 对已加载页面无效（实测 `window.MOD` 未定义），
  改为 `evaluateJavascript` 注入 JS shim（`window.MOD.takeCommand/log/setBallVisible`）+ 共享 `rmmod.js`，
  命令/球显隐通过短探针轮询同步；面板 UI 资源打进 `assets/mod/`，由 WebView 直接以 `file:///android_asset/mod/`
  相对路径懒加载（壳的拦截对未知路径返回 null 后回落系统 asset 处理，实测可用）。
- **调试**：WebView CDP 仅当 `files/rm_debug_cdp` 存在时开启（TBS 构造函数会关掉全局调试开关）。
- **平板验收（OPD2404 Android 16，卸载重装冷启动）**：标题画面 + MOD 球；面板修改器/数据双 tab 正常（物品 1153 条）；
  CDP 实测 `newgame`→`Scene_Map`、`goldadd:500`→500、`item:1:5`→5、`invincible` 开时 `gainHp(-100)` 不掉血/关时正常掉血；
  logcat 无 `VerifyError`/`FATAL`。
- 另：调试期间用到的 Frida / root 读 `/proc/<pid>/mem` 等工具与测试包已从平板清理，平板现装最终 MOD 包。

## v11（2026-12-10）—— 去重重构 + bug 修复 + 新功能（MOD 面板版本 v10）

本轮先用多 agent 审查全仓（每条 bug 由两名独立审查者对照引擎源码复核），再分组实施。
JS 侧的每项改动都在桌面 Chrome 里跑一代网页层实测过（为壳的 `HWGOEA`/`MOD` 原生接口写了模拟对象）；
二代网页层加密、无法在桌面运行，新增代码一律做了存在性守卫。**尚未真机验收**，见文末。

### 结构与可维护性

- **共享源码去重**：两款游戏逐字相同的 Java、rmmod.js、vendor 合并到 `shared/mod/`；游戏目录只留独有文件
  （一代 `hwgoe-shim.js`、二代 `hook.js`）。rmmod.js 的游戏名改读补丁 `index.html` 的 `<title>`。
- **rmmod.js 拆分**：作弊核心 `rmmod.js`（纯 ES5，启动即加载）+ 面板 `rmmod-ui.js` + 样式 `rmmod-ui.css`
  （首次开面板才加载）。核心与 UI 只通过 `window.__RMMOD_CORE` 交互，Java 桥命令与面板按钮共用一张命令表
  `COMMANDS`，原有桥命令全部保留。删除未使用的组件/图标等死代码。
- **构建管线只剩一份**：`tools/lib/common.sh`；`PlayAgain*/build.sh` 只声明基线 md5 和专属步骤。
- **调试脚本合并**：4 个 CDP 脚本合并为零依赖的 `tools/debug/cdp.py`（`--adb` 自动找 socket 并 forward）。
- 二代手术脚本 `tools/surgery/*.py` 去掉写死的旧仓库路径，改用 `--decode/--patches` 参数。

### 构建

- 修复：apktool / 签名 / adb 安装失败被管道吞掉仍打印"完成"；残留的旧 `game-unsigned.apk` 会被继续签名。
- 修复：README 示例 `build.sh game.apk <序列号>` 必然失败（相对路径按仓库根解析）。新增 `-s <序列号>`、`--help`。
- **签名密钥固定**为 `tools/keystore/rmmod-debug.keystore`（不入库；首次从 `~/.android/debug.keystore` 复制，
  证书 `ffe5b266…` 与此前构建一致）。此前密钥随机器/Android Studio 安装状态变化，会导致无法覆盖安装、只能卸载丢档。
  **请备份这个文件。**
- dex 注入改由 apktool 原生带入（去掉 Python 解压重压整包与 Python 依赖）；新增 `--fast` 解码缓存；
  构建前 `node --check` MOD 脚本；兼容 Linux/macOS。
- 一代不再把无用的 `_unknown/`（原壳 wasm 解密器残留，约 100KB）打进包。
- 二代 `verify_refs.py` 现在也识别按文件/glob 删除的类，区分 FATAL 与孤儿：当前 **0 个 FATAL**，38 个
  `ce/` 孤儿类（静态不可达，可在后续版本加入 `strip-sdk.txt`）。
- 验证：重构后两款游戏的产物与重构前逐条目 CRC 对比，除预期改动外完全一致（含 MOD dex）。

### Bug 修复（修改器）

- **一代武器/防具（YEP 独立物品）**：持有数恒显示 0；「设为 N」会无限叠加；「全武器/全防具 ×99」会生成约 49 万件
  深拷贝卡死并撑爆存档。现在按真实数量增减，全武器/防具改为每种 1 件、受 999 上限约束并二次确认；
  批量发放期间暂停 YEP_ElementCore 的逐件重解析（全武器从预计 100 秒以上降到约 0.3 秒）。
- **快速存/读档写死槽 1**：一代按角色分槽（`$gamePlayer.SaveGameId`），会覆盖别的角色存档。现跟随当前槽，并新增选槽。
- 「全灭敌人」对免疫即死的敌人（木桩等）无效且虚报击杀、下一回合复活 → 可正常击杀，真杀不掉如实提示。
- 作弊钩子在插件加载完之前安装，可能被别名插件包住后重复生效（掉落倍率偶发变平方）→ 等页面加载完再装 + 防重入。
- 「中止事件」总提示成功、NPC 被永久锁定、残留对话 → 修正。
- 「逃离战斗」改走引擎中止流程；战斗中禁止读档/新游戏。
- 自定义倍率输入框打字中途被清空；未入队角色「设等级」默认 1 级会把角色降级；多指触摸丢点按或误点游戏画面。
- 一代数据页筛到只剩几行时，ResizeObserver 通知被游戏当成致命错误，整局卡死。
- 一代战斗中加点/满级/净化不立即生效（krz_state_re 能力值缓存）。
- 数据表行回调改为稳定函数：详情里每次按键不再重建几千行的表格索引；学/忘技能不再重建 5000 条技能目录。

### Bug 修复（其他）

- **一代玩家头顶名牌消失**（v10 的 HWGOE 垫片引入的回归）→ 垫片补回名牌显隐逻辑，截图与原版一致。
- 悬浮球挂在 DecorView 上，贴右边可能被导航栏盖住且位置被记住 → 改挂内容容器；老位置自动挪回可见区。
- 手势导航下贴边拖球被系统返回手势抢走、弹出退出确认 → 球区域排除出返回手势（Android 10+）。
- 一代分屏/折叠屏/改字体时 Activity 重建、游戏回到标题丢进度 → 补全 configChanges（不含 density）。
- 二代 hook.js 清扫每 150ms 重复赋值并刷 logcat → 只处理一次。
- 安全：删除 JS 桥上逆向期遗留的 `saveFile`（任意写文件，二代会在同一 WebView 加载 http 页面）等无用接口。
- 悬浮球支持无障碍（TalkBack 可朗读、双击打开）。

### 新功能

- **游戏速度 ×1~×4**（地图、事件、战斗整体加速；BGM 不变速；按键不会重复触发）
- **必中 / 必暴击 / 道具不消耗** 开关；**免技能消耗**扩展到 HP 消耗与技能冷却/预热（YEP 插件存在时）
- **存档选槽**（显示各槽有无存档与游戏时长，覆盖前确认）
- **传送书签**（收藏当前位置，一键传回，最多 20 条，不写入存档）
- **全队满级 / 全队学职业技能**，角色详情的「满级」「学会职业技能」「属性加点」（加点为永久修改）
- **回满净化**（回满并解除异常状态与增减益）
- 数据页 **`#ID` 精确搜索**与**仅持有 / 仅 ON / 仅在队 / 非 0** 筛选

所有新开关均可通过 Java 桥命令触发（`surehit` / `alwayscrit` / `infitem` / `gamespeed:<n>` / `save:<槽>` /
`bmadd` / `bmgo:<序号>` / `maxlevel[:角色]` / `classskills[:角色]` / `param:<角色>:<0~7>:<增量>` / `cleanse`）。

### 待真机验收

桌面实测覆盖一代网页层；以下需在设备上确认：悬浮球新挂载点与手势排除（Java）、一代 configChanges、
二代全部 MOD 功能（hook.js 镜像下的新钩子）、游戏速度在低端机上的表现。
