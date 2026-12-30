# 《再刷一把》v5.2.5 → R35 一键转换方案（方案 A + 方案 B）

本仓库提供两套将**原版《再刷一把》v5.2.5（MD5 `4563cf23eb1a57af7730b858efc8b612`）**直接转换为 **R35 优化版（无菜单，`com.hjgzs.p525`）** 与 **R35 优化+MOD版（带修改器菜单，`com.hjgzs.z525`）** 的转换工具：

- **方案 A（`PlayAgain/tools/convert525.py`）**：源码全链路一键构建脚本，面向开发者与开源仓库用户，纯源码零原版二进制，不依赖历史中间包（如 `R33.apk`）。
- **方案 B（`PlayAgain/build/converter525/再刷一把525转换器_R35.exe`）**：纯 Go 编译的单文件独立 Windows 转换器（约 6.8 MB），内置零原版代码的 `BSDIFF40` 二进制差分补丁包，玩家电脑**免装 Java / Node / Python**，拖入原版 5.2.5 APK **2~3 秒**即可离线生成可直接安装的签名 APK。

两套方案产出的 APK 所有非签名条目（DEX、清单、资源、395 个脚本/数据、16 个性能脚本、3,370 个媒体资源）**逐字节一致**，均沿用同一把 R35 公共调试签名（证书 SHA-256：`ffe5b266f29101f9c2035299f1b5ef386a23b0d1a522570134d4792587ce0a94`），可直接覆盖已安装的 R33/R35 且保留存档，并与原版 `com.hjgzs.zsyb` 独立共存。

---

## 方案 A：源码全链路一键转换脚本

### 依赖
- Python 3.10+、Java (JDK 8+，含 `java`/`javac`)、Node.js
- 仓库 `tools/` 下的 `apktool.jar`、`r8.jar`、`uber-apk-signer.jar`、`sdk/android-12/android.jar`

### 用法
```bash
# 默认读取 PlayAgain/game.apk，一次生成优化版 + 优化+MOD版
python PlayAgain/tools/convert525.py

# 指定原版 APK 路径，只生成优化版（无菜单，com.hjgzs.p525）
python PlayAgain/tools/convert525.py /path/to/原版5.2.5.apk --mode opt

# 只生成优化+MOD版（带修改器菜单，com.hjgzs.z525）
python PlayAgain/tools/convert525.py /path/to/原版5.2.5.apk --mode mod

# 自定义输出目录、自定义包名，并在构建后直接 adb 安装
python PlayAgain/tools/convert525.py PlayAgain/game.apk \
    --mode both \
    --out-dir PlayAgain/build/convert525 \
    --pkg-opt com.hjgzs.p525 \
    --pkg-mod com.hjgzs.z525 \
    --install <设备序列号>
```

### 产物（默认在 `PlayAgain/build/convert525/`）
- `再刷一把_R35_优化版.apk`（`com.hjgzs.p525`，桌面名「再刷一把」）
- `再刷一把_R35_MOD版.apk`（`com.hjgzs.z525`，桌面名「再刷一把」）
- `build-report.json`（包含 SHA-256、证书指纹与包信息）

---

## 方案 B：玩家端免环境单文件 `.exe` 转换器

### 玩家如何使用
1. 准备好**原版《再刷一把》v5.2.5 安装包**（约 420 MiB，MD5 `4563cf23eb1a57af7730b858efc8b612`）。
2. 直接把原版 APK **拖拽到 `再刷一把525转换器_R35.exe` 图标上**（或与原版 APK 放在同一文件夹后双击运行）。
3. 按窗口提示选择：
   - `[1]` 优化版（无菜单，`com.hjgzs.p525`）
   - `[2]` 优化+MOD版（带菜单，`com.hjgzs.z525`）
   - `[3]` 两个版本都生成（默认）
4. 等待 **2~3 秒**，成品 APK 会直接生成在原版 APK 同目录下，传到手机安装即可。

也支持命令行静默运行：
```bash
再刷一把525转换器_R35.exe --mode opt --out-dir ./out 原版5.2.5.apk
再刷一把525转换器_R35.exe --mode mod --out-dir ./out 原版5.2.5.apk
再刷一把525转换器_R35.exe --mode both --out-dir ./out 原版5.2.5.apk
```

### 开发者如何重新打包 `.exe`（例如更新到 R36 时）
`pack_converter525.py` 会自动调用方案 A 源码管线编译最新产物 → 用 Go `bsdiffgen` 生成零原版代码的 `BSDIFF40` 差分补丁并反向校验 → 打包 `patch525.bin` → 编译单文件 Go 可执行程序：

```bash
# 编译 Windows x64 单文件 .exe（默认输出到 PlayAgain/build/converter525/再刷一把525转换器_R35.exe）
python PlayAgain/tools/pack_converter525.py

# 更新版本号标签（例如 R36）
python PlayAgain/tools/pack_converter525.py --version R36

# 也可交叉编译为 Linux / 安卓 Termux (arm64) 独立可执行文件
python PlayAgain/tools/pack_converter525.py --goos linux --goarch arm64
```

### 原理与安全/合规说明
- **零原版游戏代码**：内嵌补丁包 `patch525.bin`（约 2.39 MB）中不包含原版 `classes.dex` / `classes2.dex`、原版游戏 JS/JSON 或任何图片/音频资源；`classes.dex`、`classes2.dex`（MOD/优化双版）与 8 个修补 JS 均以标准 `BSDIFF40` 二进制差分形式存储，转换时基于玩家本地的原版 APK 还原并逐一校验 SHA-256。
- **零依赖极速处理**：Go 标准库实现 AES-128-GCM 离线解密、4,412 个未改动条目原始 ZIP 压缩流直拷、4 字节 `zipalign` 对齐（`resources.arsc` 保持 `STORED`）以及 APK Signature Scheme v1（JAR PKCS#7）+ v2（`APK Sig Block 42`）双签名，已通过 Android SDK `apksigner verify`、`zipalign -c -v 4`、`uber-apk-signer --onlyVerify` 与 `aapt2 dump badging` 校验。
- **密钥隔离**：构建期临时导出的 `PlayAgain/converter525/assets/`（含 `patch525.bin`、`sign_cert.der`、`sign_key.der`）已加入 `.gitignore`，不会提交到 Git 仓库。对外公开发布 `.exe` 时，应注明其内置的是专用于玩家版本覆盖升级的公共调试签名密钥。
