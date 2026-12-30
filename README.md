# RMToolboxM

《再刷一把》安卓 5.2.5 的[更新说明与实测对照](PlayAgain/docs/RELEASE525.md)汇总了后期存档优化、R35 宠物管理和掉落概率调整；另提供[一键转换方案](PlayAgain/docs/CONVERTER525.md)（源码脚本 + 免环境 Go 单文件 `.exe`）。

RPG Maker 手游 MOD 直装工具箱：免 Root，把悬浮修改器（原生 Java 悬浮球 + WebView Vue 面板）注入游戏 APK，重打包签名后直接安装，装完即用。

## 特性

- **免 Root、免悬浮窗权限**：悬浮球挂在游戏 Activity 的内容容器上（避开导航栏与手势返回区），不申请 `SYSTEM_ALERT_WINDOW`，安装即用
- **混合架构**：原生 Java 悬浮球 + 游戏 WebView 内 Vue 3 + Naive UI 面板（修改器 / 游戏数据双 tab，支持搜索、虚拟滚动、图标解密渲染）
- **零启动负担**：UI 懒加载 —— vue/naive-ui（约 1.7MB）与面板脚本/样式只在首次点开面板时注入，作弊核心是纯 ES5、不依赖 UI、启动即生效
- **状态持久化**：作弊开关/倍率写 localStorage 即时恢复，悬浮球位置写 SharedPreferences
- **通用管线**：apktool 反编译 → 补丁覆盖 → 外围 SDK 剥离 → 游戏脚本修补（如 gen1 配方表）→ javac + D8 → dex 自动选号注入 → v1/v2/v3 重签名（固定密钥，可覆盖安装）；所有游戏共用一条管线（`tools/lib/common.sh`）与一份 MOD 源码（`shared/mod/`）
- **功能面板**：战斗（无敌/一击必杀/免耗含冷却/必中/必暴击/道具不消耗）、移动（穿墙/无遇敌/奔跑）、锁值（HP/MP/TP）、倍率（经验/金钱/掉落 ×1~100、游戏速度 ×1~4）、快捷操作（回满/回满净化/全灭/脱战/金币/全物品/全队满级/全队学技能/选槽存读档等）、游戏数据浏览与修改（物品/武器/防具/角色/地图/开关/变量；`#ID` 精确搜索、仅持有筛选、传送书签、角色属性加点）

## 已适配游戏

| 游戏 | 包名 | 版本基线 | 引擎 / 壳 | 目录 |
|---|---|---|---|---|
| 再刷一把 | `com.hjgzs.zsyb` | v5.2.5 (vc525) | RPG Maker MV + 360 加固壳 | [PlayAgain/](PlayAgain/README.md) |
| 再刷一把 v5.6.2（二改加固版） | `com.hjgzs.zsyb` | v5.6.2 (二改) | RPG Maker MV + 二改加固壳（memfd 壳 / 方法抽取 / 网页层 yo7fan 加密 / v1 签名校验） | [PlayAgain/v562/](PlayAgain/v562/README.md) |
| 再刷一把2：金色传说 | `com.hjgzs.zseb` | v0.6.3 (vc63) | RPG Maker MV（魔改）+ 腾讯 X5 内核 + wasm 资源加密 + 四层反篡改 | [PlayAgain2/](PlayAgain2/README.md) |

版本变更见 [CHANGELOG.md](CHANGELOG.md)。各游戏目录内的 README 是完整的技术档案：反篡改破解、X5 内核绕过、渲染管线修复、WebView 兼容性坑等，对同类 RPG Maker 手游的 MOD 制作有参考价值。

## 快速开始

环境：JDK 8+（java/javac）、Node.js（一代资源解密；二代可选，用于 MOD 脚本语法检查）、adb（可选，装机用）；Windows 下用 Git Bash / MSYS 运行脚本，Linux/macOS 直接 bash。Python 3 仅调试脚本需要。

1. **准备 android.jar**（javac 编译用的 Android SDK 平台包，Google 许可限制不能随仓库分发）：

   ```bash
   bash tools/setup-sdk.sh   # 自动从 Google 官方地址下载 platform-31 并提取
   ```
   或手动把 `platforms/android-31/android.jar` 复制为 `tools/sdk/android-12/android.jar`。

2. **放入原版 APK**：自行合法获取游戏安装包，命名为 `<游戏目录>/game.apk`。构建脚本会强制校验 md5（补丁按基线版本的混淆名制作，版本不符会拒绝构建）。

3. **一键构建**（两款游戏均已支持）：

   ```bash
   bash PlayAgain/build.sh             # 产物 PlayAgain/build/PlayAgain-mod.apk
   bash PlayAgain2/build.sh            # 产物 PlayAgain2/build/PlayAgain2-mod.apk
   bash PlayAgain2/build.sh -s <设备序列号>        # 构建后顺便 adb install -r
   bash PlayAgain2/build.sh --fast                 # 复用解码缓存，跳过 apktool d/资源解密（约快一半）
   bash PlayAgain2/build.sh --help                 # 全部参数
   ```

   `bash tools/build.sh <游戏目录> [序列号]` 是 `--fast` 的快捷入口。`--fast` 只缓存"原版解码 + 解密"结果，补丁、剥离、脚本修补、编译、签名每次完整执行，产物与完整构建一致。

   **签名密钥**：首次构建会把 `~/.android/debug.keystore`（没有就新生成一把）复制为 `tools/keystore/rmmod-debug.keystore` 并固定使用（不入库）。证书决定能否覆盖安装、保住存档，请自行备份该文件；也可用环境变量 `RMMOD_KEYSTORE` 指定。

4. 安装后启动游戏，点悬浮球即可打开 MOD 面板。

## 目录结构

```
RMToolboxM/
├─ shared/mod/          所有游戏共用的 MOD 源码（构建时先铺共享层，再铺游戏目录的 mod/）
│  ├─ java/com/rmmod/     ModFloatingWindow（悬浮球）+ ModBridge（window.MOD 桥）
│  └─ www/mod/            rmmod.js（作弊核心，ES5）+ rmmod-ui.js/.css（面板，懒加载）+ vendor/
├─ PlayAgain/           《再刷一把》专属目录（技术档案见其内 README）
│  ├─ build.sh            一键构建：声明基线 md5 与本作专属步骤（资源解密、JS 补丁）
│  ├─ docs/               5.2.5 更新说明、一键转换说明、性能实测与审阅档案（*525*.md）
│  ├─ converter525/       纯 Go 单文件离线转换器源码（方案 B，原版 APK → R35 优化/MOD版）
│  ├─ patches/            补丁覆盖层（manifest / 入口 smali / index.html / strip-sdk.txt）
│  ├─ mod/                本作独有层（FrameRate525.java / hwgoe-shim.js / pets525.js / perf525*.js）
│  ├─ tools/              构建转换与研发工具
│  │  ├─ convert525.py      源码全链路一键转换（方案 A）
│  │  ├─ pack_converter525.py  打包单文件 Go 转换器（方案 B）
│  │  ├─ decrypt/           资源解密脚本与路径清单
│  │  ├─ patch/             构建期 JS 源码补丁（recipes.js + *525.cjs）
│  │  ├─ perf/              5.2.5 性能压测、CDP 探针、Perfetto 分析与实机验证脚本
│  │  └─ tests/             5.2.5 离线单元测试（test_*525.cjs / test_*525.py）
│  └─ v562/               v5.6.2 二改加固版直装方案（build.py + Java 绕壳/签名伪装）
├─ PlayAgain2/          《再刷一把2：金色传说》专属目录（同构；mod/ 含 hook.js 反反篡改，tools/surgery 为 SDK 剥离脚本）
├─ tools/                通用工具（跨游戏复用）
│  ├─ lib/common.sh       构建管线（所有 build.sh 共用）
│  ├─ build.sh            快速重建入口（= <游戏>/build.sh --fast）
│  ├─ setup-sdk.sh        下载 android.jar
│  ├─ apktool.jar         反编译/重打包
│  ├─ r8.jar              D8 打 dex
│  ├─ uber-apk-signer.jar 签名（v1/v2/v3 + zipalign）
│  ├─ debug/              WebView CDP 调试（cdp.py）、混淆解码（deobf_strings.py）、5.6.2 白屏诊断（white-screen-562/）
│  └─ tests/              桌面回归测试（menu-resize.cjs）
├─ docs/adr/            架构决策记录（ADR）
├─ CONTEXT.md           项目词汇表
├─ CHANGELOG.md         版本更新日志
└─ README.md
```

游戏原版 APK、`decode/` 反编译产物、`build/` 构建产物（含 `--fast` 解码缓存）、签名密钥均不入库（见 .gitignore），每款游戏一个顶层目录，互不干扰。

## 接入新游戏

1. **反编译**：`java -jar tools/apktool.jar d game.apk -o <游戏目录>/decode`

2. **注入入口**：找到入口 Activity（`adb shell dumpsys activity activities | grep topResumedActivity`，或看 manifest），在其初始化 WebView 的方法（qihoo 壳是 `createWebsite`，原生壳一般是 `onCreate`）里加：
   ```smali
   invoke-static {p0}, Lcom/rmmod/ModFloatingWindow;->show(Landroid/app/Activity;)V
   ```
   在 `onDestroy` 里加：
   ```smali
   invoke-static {}, Lcom/rmmod/ModFloatingWindow;->hide()V
   ```

3. **manifest 加调试开关**：application 节点加 `android:debuggable="true"`（run-as 调试和 WebView CDP 都依赖它）。

   还要把 `window.MOD` 桥注册进 WebView（`addJavascriptInterface(new com.rmmod.ModBridge(), "MOD")`，可参照 `PlayAgain/patches/` 里的 MainActivity.smali）。

4. **MOD 源码**：`shared/mod/` 自动生效，无需复制。RPG Maker MV 系游戏一般零改动；游戏名取自补丁 `index.html` 的 `<title>`。只把本作独有的网页层文件放进 `<游戏目录>/mod/www/mod/`（同名文件会覆盖共享层），并在补丁 `index.html` 里于游戏脚本之前引入 `mod/rmmod.js`。非 MV 引擎需要重写 rmmod.js 的数据层。

5. **构建**：复制 `PlayAgain2/build.sh`，改 `GAME_ID`/`GAME_LABEL`/`KNOWN_MD5`；需要额外步骤时定义 `game_after_decode`（解码后，如资源解密）/ `game_patch`（补丁后，如修补游戏脚本）两个钩子函数，见 `tools/lib/common.sh` 文件头。补丁沉淀为 `patches/` 覆盖层，要删除的文件写进 `patches/strip-sdk.txt`。

## 调试

```bash
# WebView CDP（游戏运行中；--adb 自动找 webview_devtools_remote_<pid> 并 adb forward，零第三方依赖）：
python tools/debug/cdp.py --adb --pkg <包名> eval "任意 JS 表达式"
python tools/debug/cdp.py --adb targets              # 列出可调试页面
python tools/debug/cdp.py --adb inject probe.js --reload --wait 20 --then "JSON.stringify(window.__LOG)"

# 截图（免拉取）：
adb exec-out screencap -p > shot.png
```

注意：带加固壳的游戏（360/qihoo 等）冷启动要 30~40 秒，验证截图别太早。

## 技术要点

- 注入 Java 不能用 androidx：`javac -source 8 -target 8 -bootclasspath tools/sdk/android-12/android.jar`，产物用 D8 合成 dex
- dex 注入自动选号：MOD dex 放到解码目录根的下一个空号 `classesN.dex`（按 `smali`/`smali_classesN` 推算；一代 classes3.dex，二代 classes5.dex），apktool 回编译时原样带入，游戏自有 dex 不动
- MOD UI 懒加载：`index.html` 只挂 `hook.js`（二代）/`rmmod.js`；首次点开面板时 rmmod.js 依次注入 vue → naive-ui → rmmod-ui.js → rmmod-ui.css，不拖游戏冷启动。核心与 UI 只通过 `window.__RMMOD_CORE` 交互；Java 桥命令与面板按钮共用核心里同一张命令表 `COMMANDS`（命令串 `name:arg1:arg2`）
- 作弊钩子在全部插件加载完（`document.readyState === 'complete'`）后安装，沿原型链找到方法实际定义层打补丁，倍率类钩子带防重入，避免被插件别名包装后重复生效
- 本地桌面调试：RPG Maker MV 网页层可直接在桌面 Chrome 里跑（需为壳的原生接口如 `HWGOEA`/`MOD` 写模拟对象），适合在无设备时验证 rmmod.js 改动
- RPG Maker MV 游戏逻辑全在 `assets/www` 的 JS 里，MOD 主要工作在 JS 层；资源 `.rpgmvp`/`.rpgmvo` 为 XOR 加密

## 二代特殊机制备忘（详见 [PlayAgain2/README.md](PlayAgain2/README.md)）

- **加密资源**：二代把 www 主体加密进 `core.pak`/`plugins.pak`/`data.pak`（wasm AES 解密），且 bundle-loader 经 `new Function` 创建四层反篡改看门狗（console 原生性/CDP 堆栈/window 黑名单/键数假名）—— hook.js 包装 `Function` + `setInterval`/`setTimeout` 按特征拦截（**不包装 `window.eval`**：替换会破坏直接求值语义，Yanfly 参数 `eval("this.standardPadding()*2")` 开局对话必崩）
- **TK.$ 命名空间**：MV 全局被改名搬进 `TK.$`（getter 箭头函数调用返回真身；管理器是类本体），hook.js 用 `defineProperty` getter 镜像回 window 标准名，共享 rmmod.js 零改动
- **自动启动**：重签包上壳的启动触发器不发生，hook.js 守卫调用 `TK.$.SceneMrg.run(window.Scene_Boot)`
- **渲染终局**：`ce/u1.b()` 插 return-void 跳过 X5 初始化强制系统内核 fallback（X5 proxy 模式 rAF 节流 1.5~3fps 且 canvas 合成提交缺失；系统内核 + 原版硬件层 60fps 全通），再加热切换 WebGL 渲染器（39→60fps）
- **闪退修复**：重签名致 TapSDK 静默登录 `signature not match`，壳重试耗尽后 `exit()` —— `ll$l` 的 `onFail`/`onCancel` 插 return-void；webview 仅登录成功回调才显示 —— `onResume` 守卫强制调 `V()`

## 免责声明

- 本项目仅供学习与研究 Android 应用结构、RPG Maker 引擎及 WebView 相关技术之用。
- 仓库不包含任何游戏本体、游戏资源或其解密产物；请通过官方渠道支持正版并自行获取游戏安装包。
- 修改、重打包游戏可能违反其用户协议，由此产生的一切后果由使用者自行承担；**请勿传播修改后的游戏安装包**。
- 本项目与相关游戏的开发商、发行商无任何关联。如有侵权，请联系删除。

## License

[MIT](LICENSE)。`tools/` 内第三方构建工具（apktool / R8 / uber-apk-signer）与 `shared/mod/www/mod/vendor/` 内前端库（Vue / Naive UI）的版权归各自作者所有，遵循其原始许可证。
