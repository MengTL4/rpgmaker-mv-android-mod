# 《再刷一把》v5.6.2（二改加固版）MOD 直装包

> 制作/排查/验收的完整流程与踩坑记录见 [PROCESS.md](PROCESS.md)。换包或以后忘了怎么排查时先看它。

## 概览

- 基线：`再刷一把-v5.6.2-release(3).apk`（`com.hjgzs.zsyb`，sha256 `97af843e…6df3f1`，576MB）
- 与原版包（v5.2.5 一代直装方案）不同，这是第三方 **二改 + 加固** 的包：标准重打包（改 smali / 改 manifest / 换资源）会被壳杀掉或白屏。本目录实现**免拆壳、零外部文件、装完即用**的直装 MOD 包。
- 产物：`PlayAgain/build/PlayAgain-5.6.2-MOD.apk`（由 `python PlayAgain/v562/build.py` 生成）
- 复用 `shared/mod/` 的通用 MOD：`ModFloatingWindow`（原生悬浮球）+ `ModBridge`（命令队列）+ `rmmod.js` / `rmmod-ui.js` / `rmmod-ui.css` + vendor（Vue3 + Naive UI）

## 原包结构（逆向结论）

1. **壳**：manifest `application` 是 stub `com.fueaul.Ltxlln`，`static { System.loadLibrary("xjyikb") }`；
   `attachBaseContext` 里 `aodhduir/aeboccrh/xfhoadzr` 三个 native 做初始化，把加密藏在 `r/**`（484 个条目、40MB、
   原压缩方式：deflate/stored 混合）里的真实 dex 解密进内存（`InMemoryDexClassLoader`），挂进 PathClassLoader 的
   DexPathList，再替换成真实 Application。壳自身还有 `libksleofkc`、`libstkydpup` 两个 memfd 模块，
   含反调试 / 源包校验（读 sourceDir APK 的签名块）/ 方法抽取（约 6484 个方法在内存 dex 里是 nop，运行时按类加载还原）。
2. **应用层签名校验**：`z3.w.e(Context)` 读 `PackageManager.getPackageInfo(pkg, GET_SIGNING_CERTIFICATES).signingInfo`
   的签名证书，SHA-256 与硬编码 `8F:A2:4A:08:…:C0:3D:91` 比对；在 `App.onCreate`（失败 `System.exit(2)`）、
   `BaseActivity.onResume`、`MainActivity.onCreate` 都有调用。
3. **网页层加密（二改新增）**：游戏网页资源不在 `assets/www`，而是 678 个文件塞在 `assets/yo7fan/<128字符>`，
   另有 `assets/a3hva7.h`（1408B 配置）；native 库以 memfd 形式加载（伪装成 `libmongodb.so`，`App.a("mongodb")`
   按 `/proc/self/fd` 指纹加载）。`X5WebView`（TBS SDK，isX5=false 时内部回落系统 WebView）声明了一组 native 方法：
   - `tjk1h8jdqm3ao(AssetManager)`：页面入口，读加密入口 HTML → `loadDataWithBaseURL` → 创建 `JsBridge` 并注册
   - `pm0c1o64ewcegy(String, Context, AssetManager)`：`WebViewClient.shouldInterceptRequest` 里按请求路径
     从 `assets/yo7fan` 解密返回 `WebResourceResponse`
   - `xdlg9flfbais9t` / `vrzjrdzgs3` / `amowzzwyvgn2` / `q6kmji29zt1`：存档加解密 / 设备指纹等辅助方法
4. **二改弹窗**：首次启动弹「请从群文件链接进行下载…」提示（`MainActivity.n()`），与破解无关。

## 绕过方案（三条线全绕开，不动原壳）

### 1. 壳的源包校验 → 运行时合成「源 APK」（`RmFactory`）

manifest 的 `android:appComponentFactory` 改成 `com.rmmod.RmFactory`（在 `classes2.dex`）。
`ActivityThread` 在建 Application 前会回调 `AppComponentFactory.instantiateClassLoader(cl, ai)`，此时：

- 从真实安装的 `base.apk`（`ai.sourceDir`）用 `ZipFile` 读出全部 `r/**` 载荷条目（保持原压缩方式）和
  内嵌资产 `assets/rm_sigblock.bin`（原包 4096 字节 v2/v3 签名块，构建时从原包提取），重新打包写进
  `files/orig.apk`，再把原签名块插回中央目录前并修正 EOCD 的 CD 偏移；`files/orig.stamp` 记录源 APK
  `length:mtime`，升级后自动重建。耗时约 50ms（40MB）。
- 把 `ApplicationInfo.sourceDir/publicSourceDir`、`LoadedApk.mAppDir/mApplicationInfo/bind.appInfo`
  指向 `files/orig.apk`。**`LoadedApk.mResDir` 保持指向真实安装包**（资源/Assets 从安装包读，合成包不含
  `resources.arsc`）；`getPackageResourcePath()` 因此仍返回 base.apk，实测不影响网页层。
- 壳看到 `sourceDir` 是一个带原签名的合法 APK（`r/**` 内容与原包一致），所有 native 校验通过。

### 2. 应用层签名校验 → PackageManager 动态代理（`SigSpoof`）

`RmFactory.instantiateProvider`（壳初始化完毕之后、`Application.onCreate` 之前）把
`ActivityThread.sPackageManager`（静态 `IPackageManager`）换成 `java.lang.reflect.Proxy`，转发所有调用给真实
PM，仅当返回 `PackageInfo` / `PackageInfo[]` / `ApplicationInfo` / `ApplicationInfo[]` 属于本包时，改写为：

- `signatures = [原证书 DER]`；`signingInfo` 用公开的 `SigningInfo.CREATOR.createFromParcel` 从手写 Parcel
  构造（`isUnknown=false`、单签名、schemeVersion=2、publicKeys/pastCerts 为 null）；
- `applicationInfo.sourceDir/publicSourceDir = files/orig.apk`。

这样 `z3.w.e()` 拿到的证书哈希与原版一致；`instantiateProvider` 时机很关键——更早安装代理会被壳的初始化流程干扰导致被杀。

### 3. 网页层 native 的 v1 签名校验 → 只签 v2/v3（**白屏根因**）

网页层 native（libmongodb）的字符串池（运行时解密后在堆里）含：
`/proc/self/maps`、`/base.apk`、`getNextEntry`、`closeEntry`、`META-INF/`、`getEncoded`、`available`、`a3hva7.h` 等。
它会从 `/proc/self/maps` 找到映射中的 `…/base.apk` 路径，当成 ZIP 打开扫描 `META-INF/` 下的 v1 签名证书并校验。
原包是 **v2/v3-only 签名（没有 `META-INF/*.RSA`）**，所以原版能过；而 `uber-apk-signer` 默认会附加 v1 签名
（`META-INF/ANDROIDD.RSA` 调试证书），native 读到后校验不通过 → `tjk1h8jdqm3ao` 静默返回空串、不加载页面 → **白屏**（无崩溃、无日志）。

解决：构建用 Android `apksigner` **关闭 v1**（`--v1-signing-enabled false --v2-signing-enabled true
--v3-signing-enabled true`），产物与官方一致无 `META-INF/*.RSA` → 页面正常加载（`file:///android_asset/`，
`WebViewClient` 拦截后由 `pm0c1o64ewcegy` 按需解密 yo7fan 资源，`pm("js/main.js")` 等返回正确内容）。
构建脚本最后会断言产物没有 v1 签名文件。

> 反向教训：白屏排查时容易怀疑 `sourceDir` / `mResDir` / `assets` 路径或合成包内容。实测把完整原包同时设为
> `sourceDir` 与 `mResDir` 仍然白屏；用 in-app 探针直接调用 native 才定位到 `pm()` 解密一切正常、只有 `tjk()` 提前返回，
> 进而从 native 内存字符串池找到 `/proc/self/maps` + `META-INF/` 的 v1 证书校验。另外壳会检测 Frida（附身即关闭
> 方法还原钩子，后续类全部 `VerifyError`），所以原生追踪只能用 root 读 `/proc/<pid>/mem` 或进程内探针。

### 4. MOD 注入（`RmMod`，不改游戏 dex）

包里没有可改的明文 `index.html`（入口 HTML 也是加密的），所以注入全部在运行时完成：

- `RmFactory.instantiateActivity` 拦截到 `MainActivity` 实例后交给 `RmMod.onMainActivity`；
- 主线程 250ms 轮询：`android.R.id.content` 有子 View 后 `ModFloatingWindow.show(activity)` 挂原生球；
- 从视图树找到内部系统 WebView（`com.tencent.smtt.sdk.WebView$a extends android.webkit.WebView`）；
- 网页为 `loadDataWithBaseURL` 的内联页面，`addJavascriptInterface` 对已加载页面不生效（实测 `window.MOD`
  undefined），因此改用 **evaluateJavascript 注入 + JS shim**：
  - 注入一段 shim 定义 `window.MOD = { takeCommand(), log(), setBallVisible() }`（`takeCommand` 读内存队列，
    `log` 走 `console.log` → 壳的 `onConsoleMessage`，`setBallVisible` 写 `window.__rmBallVisible`）；
  - 再注入共享 `rmmod.js`（assets/mod/rmmod.js，67K 字符）；页面就绪条件 `readyState==='complete'` +
    `Game_Battler/Game_Party/Game_Actor/Game_Enemy`（和一代核心一致）；
  - 每 250ms 用一条短 `evaluateJavascript` 探针轮询页面状态：`w`=未就绪 / `i`=需注入 / `h`/`s`=面板隐藏或显示球；
  - 悬浮球点击 → `ModBridge.queue("menu")` → 轮询取出后 `evaluateJavascript("__rmPushCmd('menu')")` 推给页面；
    `setBallVisible` 同步通过探针读回，Java 侧调用 `ModFloatingWindow.setBallVisible`。
- 面板 UI 资源放在 APK 的 `assets/mod/`（`rmmod.js`、`rmmod-ui.js`、`rmmod-ui.css`、`vendor/vue.global.prod.js`、
  `vendor/naive-ui.prod.js`）。核心懒加载 `mod/vendor/…` 是相对 `file:///android_asset/` 的请求：
  先走壳的 `d4.d.shouldInterceptRequest` → `pm()` 返回 null（不在 yo7fan 映射里）→ 回落系统 WebView 默认
  asset 处理 → 从安装包 assets 直接读到（实测 UI 首次打开正常加载）。
- 调试：`WebView.setWebContentsDebuggingEnabled(true)` 被 TBS 构造函数覆盖成 false，且默认不开放；
  仅当 `files/rm_debug_cdp` 标记文件存在时才在找到 WebView 后重新开启，便于 `tools/debug/cdp.py --adb` 验证。

## 文件说明（PlayAgain/v562/）

| 文件 | 作用 |
|---|---|
| `RmFactory.java` | AppComponentFactory：合成 `files/orig.apk`、重定向 sourceDir、注册 RmMod/SigSpoof |
| `SigSpoof.java` | PackageManager 动态代理：伪造原证书签名 / SigningInfo / ApplicationInfo |
| `RmMod.java` | 运行时悬浮球 + WebView 注入（shim/rmmod.js/命令推送/球显隐） |
| `build.py` | 一键构建：改 manifest 字符串（`android:appComponentFactory`）、提取原 4KB 签名块、javac+D8 生成 classes2.dex、原样保留其他条目重组 zip、zipalign、apksigner v2/v3-only 签名、断言校验 |

构建依赖：JDK（javac/java）、`tools/r8.jar`、`tools/sdk/android-12/android.jar`、
`tools/keystore/rmmod-debug.keystore`（口令 `android`）、Android SDK build-tools 的 `apksigner.jar` 与 `zipalign`
（脚本会自动找 `ANDROID_HOME` / `E:/Path/AndroidSDK` / 常见路径，也可设 `ANDROID_HOME`）。

```bash
python PlayAgain/v562/build.py            # 产物 PlayAgain/build/PlayAgain-5.6.2-MOD.apk
```

## 功能（与共享 MOD 一致）

- 作弊开关：无敌、一击必杀、免技能消耗、必中、必暴击、道具不消耗、穿墙、无遇敌、常时奔跑、锁 HP/满 HP/锁 MP/锁 TP
- 倍率/数值：经验/金钱/掉落倍率、移动速度、游戏速度、锁值步进等（localStorage 持久化）
- 快捷操作：回满/净化、金币增加/设值、物品/武器/防具发放、存读档（选槽）、新游戏、回标题、回地图、卡死修复等
- 数据页：物品/武器/防具/角色/地图/开关/变量，1153 条目，图标解密渲染、搜索、仅持有、角色属性等
- 原生悬浮球：拖动吸边、位置持久化、面板打开时隐藏、关闭恢复

## 验收记录（2026-12-27，OPD2404 平板 Android 16）

- **冷启动**（卸载重装全新数据）：`built source apk 40381385 bytes in 52ms` → 壳校验通过（`installed over IPackageManager$Stub$Proxy`）
  → 弹窗点「确定」→ 进入游戏加载画面与标题画面；logcat 无 `VerifyError`/`FATAL`（唯一 FATAL 来自系统 `com.oplus.cosa`，与本包无关）
- **MOD 入口**：标题画面左侧原生 MOD 球正常显示；点击打开面板（修改器 / 数据 双 tab 完整渲染，无样式缺失）
- **数据页**：物品列表 1153 条、图标正常、分类切换正常
- **CDP 实测**（临时创建 `files/rm_debug_cdp` 后）：`newgame` → `Scene_Map`；`goldadd:500` → `$gameParty.gold()==500`；
  `item:1:5` → `$gameParty.numItems($dataItems[1])==5`；`invincible` 开时 `gainHp(-100)` 不掉血、关时掉血（485→385）
- 关闭面板后悬浮球恢复显示；重启后恢复正常（无持久化脏状态）
- 已知限制：与一代相同，OPPO 系统会拦截 adb 注入的触摸到游戏画面（标题菜单点不动），游戏内操作自动化用 CDP 调方法验证；
  真机手指操作不受影响

## 清理说明

- 构建/调试产物都在 `PlayAgain/build/`（不入库），平板上的测试包、frida-server、/proc 读取工具已删除；
  平板当前安装的是本目录构建的最终 MOD 包 `PlayAgain-5.6.2-MOD.apk`。
- 需要恢复官方原版时：`adb shell su -c "pm uninstall com.hjgzs.zsyb"` 后重新安装仓库根目录的
  `再刷一把-v5.6.2-release(3).apk` 即可。
