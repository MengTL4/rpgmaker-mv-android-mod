# 再刷一把 v5.6.2（二改加固版）MOD 制作流程复盘

> 这份文档记录 **实际是怎么一步步做出来的**：用过什么命令、试过哪些死路、最后为什么能成。
> 方案本身的结构说明见 [README.md](README.md)；以后换包/换版本或排查同类加固包时可以照着这份流程走。

## 0. 一句话结论

二改 v5.6.2 有两层签名校验 + 一层网页层加密。做法是：**不动壳的 dex**，用自定义
`AppComponentFactory` 在壳初始化前塞一个「运行时合成的原签名源 APK」绕过壳校验，装
`ActivityManager` PM 代理绕应用层 `z3.w.e()`，**apksigner 只签 v2/v3（不能有 v1 签名）** 绕过网页层
native 的 `META-INF` 证书校验，最后运行时 `evaluateJavascript` 把共享 `rmmod.js` 注入游戏 WebView。
产物：`PlayAgain/build/PlayAgain-5.6.2-MOD.apk`。

## 1. 环境与工具清单

| 东西 | 位置/说明 |
|---|---|
| 原包 | 仓库根 `再刷一把-v5.6.2-release(3).apk`，sha256 `97af843e72a46a99bb366b6530cdb237ac4c3c22a972351cba5eb9de3b6df3f1` |
| JDK | `javac`/`java`（`-source 8 -target 8`） |
| android.jar | `tools/sdk/android-12/android.jar` |
| D8 | `tools/r8.jar`（`java -cp tools/r8.jar com.android.tools.r8.D8 --min-api 24 --lib ... --output ...`） |
| 签名 | `tools/keystore/rmmod-debug.keystore`（PKCS12，别名为 `androiddebugkey`，storepass/keypass 都是 `android`） |
| apksigner | Android SDK build-tools：`E:/Path/AndroidSDK/build-tools/34.0.0/lib/apksigner.jar`（`java -jar` 直接跑）+ 同目录 `zipalign.exe` |
| 测试平板 | OnePlus/OPPO OPD2404，3000x2120，density 2.625，Android 16（SDK 36），已 root（`su`），adb 序列号示例 `c6efd952` |
| 临时分析目录 | `PlayAgain/build/w562/s/`（gitignore 的草稿目录，里面留着当时的探针、脚本、截图与 dump） |

Git Bash / MSYS 下操作 adb 设备路径前先 `export MSYS_NO_PATHCONV=1`，否则 `/data/local/tmp/...` 会被改写成 Windows 路径。
OPPO 系统会拦截 `adb install`（弹 InstallGuideActivity 60 秒取消），统一用：
`adb -s c6efd952 shell 'su -c "pm install -r /data/local/tmp/x.apk"'`。
启动/点击前平板要亮屏解锁（`input keyevent KEYCODE_WAKEUP`、`wm dismiss-keyguard`）。二改提示弹窗的「确定」按钮在
3000x2120 下坐标约 `(2080, 1194)`。

## 2. 摸清原包结构（逆向阶段）

### 2.1 先看 zip 组成

```python
import zipfile, collections
z = zipfile.ZipFile("再刷一把-v5.6.2-release(3).apk")
print(len(z.namelist()))  # 4262 条目，576MB
# 只统计顶层目录：
# assets/img 290MB  assets/audio 84MB  assets/arm64_v8a(tbs core) 51MB
# assets/yo7fan 678 个文件 43MB  assets/armeabi_v7a 42MB  assets/fonts 13MB
# r/** 484 个条目 40MB（壳的加密 payload）  lib/ 三个 so
# AndroidManifest.xml 6100B  classes.dex 3092B（只有 stub）  resources.arsc
```

关键发现：
- 没有 `assets/www`、`META-INF/*.RSA`（**原包没有 v1 签名**，只有 v2/v3 签名块）。
- `assets/yo7fan/<128 字符>` 是加密的网页资源；`assets/a3hva7.h` 1408B 是配置/密钥类数据。
- 真实游戏 dex 不在 zip 里，在 `r/**` 里。

### 2.2 stub classes.dex 反编译

用 jadx（`PlayAgain/build/w562/x/jadx`）解 `classes.dex`：

```java
public class Ltxlln extends Application {
    static { System.loadLibrary("xjyikb"); }
    protected void attachBaseContext(Context base) {
        super.attachBaseContext(base);
        aodhduir(base); aeboccrh(); xfhoadzr(base);   // 三个 native 初始化壳
    }
    public void onCreate() {
        super.onCreate();
        gmosllef("app_start"); qhtxdnyv();
    }
}
```

manifest 原 `android:appComponentFactory="androidx.core.app.CoreComponentFactory"`（stub dex 里也带了它的实现，
只是普通包装，可被替换）。`android:extractNativeLibs=true`，application 是 `com.fueaul.Ltxlln`。

### 2.3 壳的运行机制（前面几轮会话 + 本次 Frida/内存 dump 结论）

- `libxjyikb.so` 初始化后：解密 `r/**` 载荷 → 在内存里拼出真实 dex（约 5.4MB）→ 用 `InMemoryDexClassLoader`
  加载并挂到 `PathClassLoader` 的 `DexPathList` → 替换真实 Application。
- 壳自身还有两个 memfd 模块（`/proc/self/maps` 里是 `/memfd:ksleofkc-…`、`/memfd:stkydpup-…`）：
  - `stkydpup` 里能看到 `art::ClassLinker::LoadClass/DefineClass` 相关字符串，是**方法抽取**的还原钩子：
    内存 dex 里约 6484 个方法体是空 nop，类加载时再填回真代码；
  - 壳会校验 `sourceDir` APK 的签名块、扫 `/proc/self/status`/maps 反调试；失败时直接
    `kill(pid,9)`（主线程 `stkydpup+0x38268` 附近）或辅助线程 `_exit(1)`（`stkydpup+0xe0844`）/`raise`。
- **坑：Frida 一附身，壳会检测到并关闭（或破坏）方法还原**。之后任何新加载的、被抽取过方法的类都会
  `VerifyError: Verifier rejected class … Can flow through to end of code area`（或原生 `GetMethodID` 报
  `NoSuchMethodError: …JsBridge;.`）。所以后期不要用 Frida 做 Java 层 hook，改用：
  1) 自己的代码放在 `classes2.dex` 里做**进程内探针**（最可靠，不受检测影响）；
  2) root 读 `/proc/<pid>/mem`（Go 工具 `memscan`，见 §3）；
  3) `WebView.setWebContentsDebuggingEnabled(true)` + `tools/debug/cdp.py`。
- 二改新增的网页层：`X5WebView`（`com.tq77ai3el.f15omzkj5.view.X5WebView`，继承 TBS WebView；本机 `isX5=false`
  时内部用 `com.tencent.smtt.sdk.WebView$a extends android.webkit.WebView`）声明了一组 native 方法：
  - `tjk1h8jdqm3ao(AssetManager)`：由 `MainActivity.p()` 调用，加载入口页（解密入口 HTML → `loadDataWithBaseURL`
    → 创建/注册 `JsBridge`）
  - `pm0c1o64ewcegy(String, Context, AssetManager)`：`WebViewClient.shouldInterceptRequest` 里被调用，
    按请求路径从 `assets/yo7fan` 解密返回 `WebResourceResponse`
  - `xdlg9flfbais9t/vrzjrdzgs3/amowzzwyvgn2/q6kmji29zt1`：存档/设备指纹辅助
  - native 实现藏在 memfd 伪装的 `libmongodb.so` 里（`App.a("mongodb")` 通过 `/proc/self/fd` 指纹加载，
    之前已经从 `/proc/<pid>/fd` 抓到完整文件 `PlayAgain/build/w562/s/fd/memfd_kwqtwmoq.so`）。
- 应用层签名校验：`z3.w.e(Context)`（`App.onCreate` 失败 `System.exit(2)`；`BaseActivity.onResume`、
  `MainActivity.onCreate` 也调）读 `PackageManager.getPackageInfo(pkg, GET_SIGNING_CERTIFICATES).signingInfo`
  证书 DER 的 SHA-256，比对 `8F:A2:4A:08:…:C0:3D:91`（原包证书 DER 存在 `PlayAgain/v562/SigSpoof.java` 的 `CERT_HEX`）。
- 二改弹窗文字「请从群文件链接进行下载…」在dex里也是加密字符串，和破解无关，点确定就行。

## 3. 这次白屏排查的完整思路（重点踩坑）

> 现象：绕完壳 + 应用层签名后，App 不死、能弹二改提示框，点掉后**白屏**，logcat 没有任何 FATAL。

按顺序试过/排除了：

1. **合成源 APK 是否内容不全**：P19/P20 先用构建期生成的 `synth_a.apk`（只有 r/** + 原 4KB 签名块）当
   `files/orig.apk`，后来在 RmFactory 里运行时生成（`files/orig.apk`，读真实安装包 r/** + `assets/rm_sigblock.bin`）。
   壳通过、App 起来——但白屏。
2. **mResDir 被改坏？** 曾经 patch `LoadedApk.mResDir → orig.apk`，合成包没 `resources.arsc` 会
   `Resources$NotFoundException`；把 `mResDir` 留回真实安装包后资源正常。后来用**完整原包**同时当
   `sourceDir` 和 `mResDir` 实验（P21）依然白屏 → 排除 APK 内容/路径问题。
3. **Frida 追踪导致误判**：原生钩子（hook `AAssetManager_open`/`open`/`openat`）附身后壳会关闭方法还原，
   随后 `tjk1h8jdqm3ao` 里抛 `NoSuchMethodError: no non-static method "L…/JsBridge;."`——这不是干净环境下的错误，
   不能信。放弃 Frida。
4. **写一个进程内探针**（`classes2.dex` 里的 `RmProbe`，从 `RmFactory.instantiateActivity` 拿 Activity，
   Handler postDelayed 在 t6s/t11s 反射检查 MainActivity 字段 `A`（X5WebView）、遍历视图树找内部
   `android.webkit.WebView`、`evaluateJavascript` 读 `location.href/document.title/body`）：
   - 干净运行下页面是 `about:blank`、`body=0`（说明 `tjk1h8jdqm3ao` 压根没调 `loadDataWithBaseURL`）；
   - 直接反射调用 `pm0c1o64ewcegy("js/main.js", act, assets)` **返回正常 WebResourceResponse**，
     读 `getData()` 得到 `// main.js…` 真 JS；`js/plugins.js`、`js/rpg_core.js`、`data/System.json`、
     `img/system/Window.png` 全部解密正确 → **解密密钥/资源都没问题，问题只在 tjk 为什么提前返回**；
   - 反射调 `loadDataWithBaseURL("http://localhost:8080/", "<html>…", …)` 工作正常 → WebView 本身没坏。
5. **看 native 到底在干嘛**：进程内探针读 `/proc/self/mem` 被 SELinux 拒绝（EACCES），于是写了个 Go 工具
   `PlayAgain/build/w562/s/memscan.go`（`GOOS=linux GOARCH=arm64 CGO_ENABLED=0 go build`），push 到
   `/data/local/tmp/memscan` 用 `su` 跑（root 可以读 `/proc/<pid>/mem`）：
   ```
   su -c "/data/local/tmp/memscan <pid> tjk1h8jdqm3ao"
   # 在 libc_malloc 堆里找到 native 解密出来的字符串池，dump 出来看到：
   #   getInstance, audio/ogg, image/png, text/plain, =utf-8;base64,
   #   /proc/self/maps, /base.apk, getNextEntry, closeEntry, META-INF/, getEncoded, available,
   #   a3hva7.h, text/html, javascript:, tjk1h8jdqm3ao, pm0c1o64ewcegy, isDebugBuild, /dev/urandom,
   #   CLASSES.DEX, RPGSAVE01, setMessage, setCancelable, ...
   ```
   **线索**：native 读 `/proc/self/maps` 找 `…/base.apk` → 当 ZIP 打开 → 扫 `META-INF/`（v1 签名证书）→
   `getEncoded()` 取证书字节。原包是 v2/v3-only 签名（没有 `META-INF/*.RSA`），而 `uber-apk-signer` 默认给
   我们的包加了 v1 签名 `META-INF/ANDROIDD.RSA`（调试证书）→ native 校验不通过 → `tjk1h8jdqm3ao` 静默返回
   空字符串且不加载页面 → 白屏。
6. **验证**：P32 换成 Android SDK 的 `apksigner`，显式 `--v1-signing-enabled false --v2-signing-enabled true
   --v3-signing-enabled true`（产物里没有任何 `META-INF/*.RSA/.SF`）→ 安装后点掉弹窗，标题画面正常出现，
   `JsBridge` 存档日志出现。**根因确认**。

## 4. 最终绕过方案的实现要点（代码在 PlayAgain/v562/）

### 4.1 RmFactory.java（`android:appComponentFactory` → `com.rmmod.RmFactory`）

`ActivityThread` 的启动顺序：`createApplication → AppComponentFactory.instantiateClassLoader(cl, ai) →
instantiateApplication → attachBaseContext（壳初始化）→ installContentProviders → instantiateProvider →
Application.onCreate`。利用这个顺序：

- `instantiateClassLoader`（壳初始化前，此时 `ai.sourceDir` 还是真实安装包）：
  1. `files/orig.apk` 不存在或 `files/orig.stamp` 与当前 base.apk 的 `length:lastModified` 不一致就重建：
     用 `ZipFile` 打开真实安装包，遍历复制 `r/**` 条目（保持原 STORED/DEFLATE 方法），同时读内嵌资产
     `assets/rm_sigblock.bin`（4096 字节原包签名块，构建时从原包提取）；然后用 `ZipOutputStream` 写临时
     文件，再用 `RandomAccessFile` 找到 EOCD、把签名块插到中央目录前并修正 EOCD 的 CD 偏移（算法见源码
     `insertSignBlock`）。耗时约 50ms。
  2. 把 `ai.sourceDir/publicSourceDir`、`LoadedApk.mAppDir`、`LoadedApk.mApplicationInfo.sourceDir`、
     `mBoundApplication.appInfo.sourceDir` 改成 `files/orig.apk`。**不要动 `mResDir`**（保持安装包，资源/Assets
     才正常）。
- `instantiateProvider`：调 `SigSpoof.install(sPkg, sFake)`。
  **时机很重要**：更早装 PM 代理（例如在 `instantiateClassLoader` 里）会干扰壳初始化（壳 ~29ms 后就查 PM，
  直接被杀）；`instantiateProvider` 在壳初始化之后、`Application.onCreate`（`z3.w.e()` 检查）之前，刚好。
- `instantiateActivity`：拿到 `MainActivity` 实例后交给 `RmMod.onMainActivity(activity)`。

### 4.2 SigSpoof.java（绕过 `z3.w.e()`）

- 反射取 `android.app.ActivityThread` 的静态 `IPackageManager` 字段（`sPackageManager`），包一层
  `java.lang.reflect.Proxy`（`Handler` 把 `method.invoke(real, args)` 转发给真实 PM，`InvocationTargetException`
  剥掉再抛）。`Proxy.isProxyClass` 判断防止重复安装。
- 返回对象是 `PackageInfo` / `PackageInfo[]` / `ApplicationInfo` / `ApplicationInfo[]` 且包名是
  `com.hjgzs.zsyb` 时 patch：
  - `PackageInfo.signatures = [new Signature(originCertDer)]`
  - `PackageInfo.signingInfo`：**不能直接反射改隐藏字段**（非 debuggable 的 App 隐藏 API 被拦），
    用 `Parcel.obtain()` 写入手工格式再 `SigningInfo.CREATOR.createFromParcel(p)`：
    `writeInt(0)`(isUnknown=false) `writeInt(1)`(signatures 数组长度) `writeInt(1)`(元素存在)
    `writeByteArray(orig.toByteArray())` `writeInt(2)`(schemeVersion) `writeInt(-1)`(publicKeys=null)
    `writeInt(-1)`(pastSigningCerts=null)，`setDataPosition(0)` 后创建并 `signingInfo` 字段 set 回去。
  - `applicationInfo.sourceDir/publicSourceDir = fake`
- 原证书 DER 十六进制是构建时从原包签名块里用 `getcert.py`（见 `PlayAgain/build/w562/s/`）解析出来的，
  和 `z3.w.f5588b` 的 SHA-256 对得上。

### 4.3 RmMod.java（MOD 菜单注入）

- `onMainActivity(act)`：记录当前 Activity，主线程 `Handler` 每 250ms 轮询 `tick()`：
  1. `android.R.id.content` 有子 View 后（说明 setContentView 完成）调用
     `ModFloatingWindow.show(act)` 挂共享原生悬浮球（`shared/mod/java/com/rmmod/ModFloatingWindow.java`）。
  2. 遍历 `decorView` 找到第一个 `android.webkit.WebView`（实际是 `com.tencent.smtt.sdk.WebView$a`）。
  3. 取 `ModBridge` 命令：`new ModBridge().takeCommand()`（共享类，`ModFloatingWindow` 点击时 `queue("menu")`），
     有命令就 `wv.evaluateJavascript("window.__rmPushCmd&&window.__rmPushCmd(\"menu\")")`。
  4. 探针 `PROBE_JS`（一次 `evaluateJavascript` 返回 JSON 字符串）：
     - `'w'`：`document.readyState!=='complete'` 或 `Game_Battler/Game_Party/Game_Actor/Game_Enemy` 未就绪；
     - `'i'`：就绪且 `!window.__RMMOD_LOADED` → 调 `injectCore()`；
     - `'h'`/`'s'`：核心已加载，`window.__rmBallVisible===false` → `setBallVisible(false)`，否则 `true`。
- `injectCore()`：
  - 读 APK 资产 `assets/mod/rmmod.js` 缓存字符串；
  - 注入 `SHIM_JS + "\n(function(){try{\n" + rmmod.js + "\n}catch(e){console.log('RMMOD CORE_ERR '+...)};})();"`
  - `SHIM_JS` 定义 `window.MOD = { takeCommand(){ return q.shift() }, log(m){ console.log('[RMMOD] '+m) },
    setBallVisible(v){ window.__rmBallVisible = !!v } }`；
  - 为什么不用 `addJavascriptInterface`：页面由壳 native 在 `MainActivity.p()` 里
    `loadDataWithBaseURL` 加载，页面加载得比我们找到 WebView 还早（`addJavascriptInterface` 对已加载的页面
    不生效，实测 `typeof window.MOD === 'undefined'`）；初次也试过把 core 塞进 `window.MOD` 前先 reload，
    reload `data:` URL 不可靠，最后用 evaluateJavascript + shim 方案，完全确定。
- 面板 UI 资源（`rmmod-ui.js`、`rmmod-ui.css`、`vendor/vue.global.prod.js`、`vendor/naive-ui.prod.js`）打进
  APK 的 `assets/mod/`，`rmmod.js` 懒加载时 `loadScript('mod/vendor/…')` 相对于页面 base
  `file:///android_asset/` → 壳的 `d4.d.shouldInterceptRequest` 先调 native `pm()` 返回 null（不在 yo7fan
  映射里）→ 回落系统 WebView 默认 asset 处理 → 从安装包 assets 读到。实测 UI 加载正常。
- 调试开关：默认不开 WebView CDP；当 `files/rm_debug_cdp` 文件存在时，在找到 WebView 之后调用
  `WebView.setWebContentsDebuggingEnabled(true)`（必须在 X5WebView 构造之后，因为其构造函数里调了
  `setWebContentsDebuggingEnabled(false)` 覆盖掉全局开关）。

## 5. 构建流程（`PlayAgain/v562/build.py`）

```bash
python PlayAgain/v562/build.py                 # 默认原包在仓库根
# 或 python PlayAgain/v562/build.py <另一个原版apk>
```
脚本步骤（约 1 分钟，取决于磁盘）：
1. 读原包 `AndroidManifest.xml`，只做字符串池里 `androidx.core.app.CoreComponentFactory` →
   `com.rmmod.RmFactory` 的替换（字符串池重建，UTF-8 长度前缀两处都要写，保持 AXML 结构不变；不加 debuggable）。
2. 解析原包 ZIP 尾部，从中央目录前提取 4096 字节 APK Signing Block（校验 `APK Sig Block 42` magic 与
   size 首尾相等）→ 作为 `assets/rm_sigblock.bin` 打进包。
3. `javac -source 8 -target 8 -encoding UTF-8 -cp tools/sdk/android-12/android.jar` 编译
   `PlayAgain/v562/{SigSpoof,RmFactory,RmMod}.java` + `shared/mod/java/com/rmmod/{ModBridge,ModFloatingWindow}.java`，
   再用 D8 生成 `classes2.dex`（当前约 34KB）。
4. 重组 zip：原包全部条目原样保留（跳过 `META-INF/*.RSA/.SF/MANIFEST.MF`），替换 AndroidManifest.xml，
   追加 `classes2.dex`、`assets/rm_sigblock.bin`、`assets/mod/*`（rmmod.js / rmmod-ui.js / rmmod-ui.css /
   vendor/vue.global.prod.js / vendor/naive-ui.prod.js）。
5. `zipalign -p -f 4` 对齐（Android SDK build-tools）。
6. `java -jar <build-tools>/lib/apksigner.jar sign --ks tools/keystore/rmmod-debug.keystore
   --ks-pass pass:android --key-pass pass:android --v1-signing-enabled false --v2-signing-enabled true
   --v3-signing-enabled true --out PlayAgain/build/PlayAgain-5.6.2-MOD.apk <aligned.apk>`。
7. 断言产物没有 v1 签名文件、必需条目齐全。

> 为什么不用 `tools/uber-apk-signer.jar`（v5.2.5 管线的 `sign_apk`）：它默认会加 v1 签名，**这里会白屏**。
> 也不要加 `android:debuggable="true"`（没必要，且壳/二改可能有额外检测；v5.2.5 那套 CDP 调试现在用
> `files/rm_debug_cdp` 开关替代）。

## 6. 安装与验收流程（平板）

```bash
export MSYS_NO_PATHCONV=1
S=PlayAgain/build/w562/s          # 截图/日志草稿目录
adb -s c6efd952 shell 'am force-stop com.hjgzs.zsyb'
adb -s c6efd952 push PlayAgain/build/PlayAgain-5.6.2-MOD.apk /data/local/tmp/final562.apk
# 覆盖安装（同一调试密钥可保留数据；换密钥才需要先 uninstall）
adb -s c6efd952 shell 'su -c "pm install -r /data/local/tmp/final562.apk"'
adb -s c6efd952 logcat -c
adb -s c6efd952 shell 'am start -n com.hjgzs.zsyb/com.tq77ai3el.f15omzkj5.MainActivity'
sleep 14      # 冷启动 + 壳 ~6-10s
adb -s c6efd952 shell input tap 2080 1194   # 点掉二改提示框「确定」
sleep 8
adb -s c6efd952 exec-out screencap -p > $S/check.png
PID=$(adb -s c6efd952 shell pidof com.hjgzs.zsyb | tr -d '\r')
adb -s c6efd952 logcat -d -v brief --pid=$PID | grep -a -E "RMSPOOF|RMMOD|FATAL EXCEPTION|VerifyError"
```
期望日志：
```
I/RMSPOOF: built source apk 40381385 bytes in ~50ms
I/RMSPOOF: RmFactory: pkg=com.hjgzs.zsyb sourceDir=…/files/orig.apk fake=…/files/orig.apk
I/RMSPOOF: installed over android.content.pm.IPackageManager$Stub$Proxy pkg=com.hjgzs.zsyb fake=…
I/RMMOD  : RmMod: polling started / ball shown / webview com.tencent.smtt.sdk.WebView$a / injecting core (…)
```
画面：加载画面（猫+「奇怪的游戏启动了！」）→ 标题画面（PlayAgain），左侧金色 MOD 球。
点球坐标（3000x2120）约 `(65, 558)` → 面板从右侧滑出（修改器/数据）；「数据」tab 在 `(2790,86)`，
关闭 X 在 `(2920,86)`（关掉后球恢复显示）。

### 6.1 用 CDP 做运行时验证（作弊功能）

WebView 调试要显式开：
```bash
adb -s c6efd952 shell 'su -c "D=/data/user/0/com.hjgzs.zsyb/files; U=\$(stat -c %u \$D); \
  echo 1 > \$D/rm_debug_cdp; chown \$U:\$U \$D/rm_debug_cdp"'
adb -s c6efd952 shell 'am force-stop com.hjgzs.zsyb; am start -n com.hjgzs.zsyb/com.tq77ai3el.f15omzkj5.MainActivity'
# 等冷启动后点掉弹窗 (2080,1194)，再等 6-10s
python tools/debug/cdp.py --adb --serial c6efd952 --pkg com.hjgzs.zsyb targets
python tools/debug/cdp.py --adb --serial c6efd952 --pkg com.hjgzs.zsyb eval "document.title"   # MOD_LOADED
python tools/debug/cdp.py --adb --serial c6efd952 --pkg com.hjgzs.zsyb eval "window.__RMMOD_CORE.run('newgame')"
python tools/debug/cdp.py --adb --serial c6efd952 --pkg com.hjgzs.zsyb eval \
  "(function(){var c=window.__RMMOD_CORE;c.run('goldadd:500');return \$gameParty.gold()})()"   # 500
python tools/debug/cdp.py --adb --serial c6efd952 --pkg com.hjgzs.zsyb eval \
  "(function(){var a=\$gameActors.actor(1);c=window.__RMMOD_CORE;c.run('invincible');a.setHp(a.mhp);a.gainHp(-100);return a.hp})()" # 不掉血
# 验证完记得移除：su -c "rm -f /data/user/0/com.hjgzs.zsyb/files/rm_debug_cdp"
```
注意：OPPO 系统会拦截 adb 注入触摸到游戏画面（标题菜单点不动），所以游戏内玩法验证走 CDP 调方法；
原生悬浮球和 MOD 面板（WebView 的 DOM）用 adb tap 是能点的。

## 7. 排障速查

| 症状 | 可能原因 / 怎么看 |
|---|---|
| 打开就闪退，logcat 有 `RMSPOOF` 后进程没了 | 壳的源包校验没过：看 `built source apk` 有没有；`files/orig.apk` 是否 >1MB；`assets/rm_sigblock.bin` 是否是真原包签名块；有没有误改 `sourceDir` 以外影响壳的东西 |
| 进程停在 `RmFactory:` 日志不再往下 | PM 代理装早了（必须在 `instantiateProvider`，不要在 `instantiateClassLoader` 里装）；或有 Frida 附身 |
| App 正常但 `System.exit(2)`（`App.onCreate` 附近） | `z3.w.e()` 没过：看 `SigSpoof` 是否 install（日志 `installed over …`）、`signingInfo` Parcel 格式、原证书 DER 是否正确 |
| 白屏、`about:blank`、但 `pm("js/main.js",…)` 能返回真 JS | 就是网页层 native 的 `META-INF` v1 签名校验：确认产物**没有** `META-INF/*.RSA/.SF`（`apksigner --v1-signing-enabled false`） |
| 白屏 + `Resources$NotFoundException` | 动过 `LoadedApk.mResDir`，把它改回真实安装包 |
| 面板打不开/球点了没反应 | 看 logcat `RMMOD`：是否 `injecting core`；CDP 里 `typeof window.MOD` / `window.__RMMOD_LOADED`；`assets/mod/*` 是否打进了包；球到 `ModBridge.takeCommand` 是否被 RmMod 轮询取走 |
| 面板打开但没样式/脚本 404 | `assets/mod/…` 资源缺失或文件名错；壳的 `shouldInterceptRequest` 对未知 `file:///android_asset/…` 会回落 asset |
| logcat 出现 `VerifyError: Verifier rejected class …` | 多半是 Frida 附身后壳关闭了方法还原；干净重启 App 再看。**不要用 Frida hook Java 层** |
| `adb install` 卡 60 秒失败 | OPPO InstallGuideActivity 拦截，改用 `su -c "pm install -r /data/local/tmp/x.apk"` |

## 8. 清理与回滚

- 平板测试残留清理（本次做过的）：
  `su -c "rm -f /data/local/tmp/p*.apk /data/local/tmp/final562.apk /data/local/tmp/orig562.apk /data/local/tmp/memscan /data/local/tmp/rmfrida"`；
  `su -c "rm -f /data/user/0/com.hjgzs.zsyb/files/rm_debug_cdp"`；
  杀 frida：`su -c "pkill -9 rmfrida"`。
- 恢复官方原版：`adb shell su -c "pm uninstall com.hjgzs.zsyb"`，再
  `adb push 再刷一把-v5.6.2-release(3).apk /data/local/tmp/orig562.apk` +
  `su -c "pm install /data/local/tmp/orig562.apk"`（官方包签名不同，必须先卸载）。
- 草稿目录 `PlayAgain/build/w562/s/` 里有一些一次性脚本（`axml_patch2.py`、`assemble3.py`、`getcert.py`、
  `memscan.go`、`run_agent_tcp*.py`、各类探针 JS、截图）。正式流程只需要 `PlayAgain/v562/` + `shared/mod/`；
  下次做新版本/同类加固包，可以拿 `memscan.go`、`axml_patch2.py`、`assemble3.py` 当工具参考。

## 9. 换版本时要改什么

1. 原包变了先重跑 §2.1/2.2：确认壳结构、`r/**` 是否仍是载荷、`assets/yo7fan` 网页层是否换了加密/native 库。
2. 若应用层证书哈希变了：从新包签名块提取证书 DER，更新 `SigSpoof.CERT_HEX`；若 `z3.w` 的检查方式变了（比如
   改成直接读 APK 文件），要相应调整（参考 §3 的白屏排查法，用 `memscan` 看 native 字符串池找线索）。
3. 若网页层 native 的校验变了：先看 `memscan` 字符串池里有没有 `/proc/self/maps`、`base.apk`、`META-INF/`、
   `getEncoded` 之类字符串；签名方案保持 v2/v3-only 最稳。
4. 更新 `build.py` 里的 `ORIG_SHA256`；重新编译即可（RmFactory/SigSpoof/RmMod 对版本不敏感，除非游戏 Activity
   类名变了——`instantiateActivity` 里用 `endsWith("MainActivity")` 匹配，新包入口改了就改这里；
   `RmMod` 找 WebView 是遍历视图树找第一个 `android.webkit.WebView`，与具体壳类名无关）。
5. 新版本验收按 §6（装、冷启动、弹窗、标题、MOD 球、面板数据页、CDP 命令）。
