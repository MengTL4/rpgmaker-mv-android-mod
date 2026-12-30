# 安卓一代 5.2.5 · 画布与文字绘制

[R24 安装包](../build/perf525/PlayAgain-5.2.5-perf-r24.apk) · [三版时间线与多轮排序](../build/perf525/pipeline/r23/r24.html) · [R23 安装包](../build/perf525/PlayAgain-5.2.5-perf-r23.apk) · [R22 与 R23 时间线](../build/perf525/pipeline/r23/index.html) · [上一轮图集修复](PIPELINE525.md)

一加 OPD2404，系统 WebView 138，PIXI 4.5.4。无线调试只负责启动和取回结果。计时在平板上完成。使用同一份后期存档的内存副本，普通背包 279 条，压力测试追加 3,000 件防具。四名出战成员共 1,422 项技能，含 770 项被动。测试脚本在标题页进入隔离的内存测试，结束重载。脚本和存档均未打进 APK。

## R24 文字绘制和实机结果

CPU 栈指向 `Bitmap.drawText` 的 `textAlign` 写入。83 步中有 2,677 次传入 `undefined`，在这台平板的 Canvas 2D 上没有改变对齐方式，但每次都会触发无效值处理。[构建补丁](../tools/patch/align525.cjs)只在原版 5.2.5 的核心文件校验通过后改一行。未传入对齐方式时直接继承画布状态，显式传入的值仍走引擎原路径。补丁可反向还原，未改个人备份。

[实机检查](../tools/perf/verify_align525.js)中，缺省写入降至零，显式左对齐 107 次、右对齐 1,988 次、居中 336 次不变。五种原始对齐、两个文字方向和九种传参方式，共 90 组文字像素摘要和状态相同。每批 512 次缺省参数绘制，三批中位数从 11.0 降为 2.2 ms。该局部测试不含屏幕合成。独立 CPU 采样中，`set textAlign` 栈顶样本从 R23 候选的 205 / 8,771 变为 R24 的 1 / 8,928，样本数不能当成毫秒数。

### 综合路线

每版取三轮相同次序的 83 步，均未开启 CPU 采样、系统追踪或读回像素。包含地图、对话、菜单、物品、技能、换装、图鉴和商店。下表的同步时间是测试直接触发操作的累计耗时，不包含所有后续绘制。回调间隔是 WebView 的时间口径。

| 指标 | R22 | R23 | R24 |
|---|---:|---:|---:|
| 同步累计中位数，ms | 1,793.6 | 1,748.1 | 1,559.5 |
| 三轮回调间隔 P95，ms | 67.1 / 67.3 / 68.5 | 65.8 / 70.5 / 71.7 | 60.4 / 64.7 / 63.6 |
| 超过 50 ms 的次数 | 35 / 33 / 37 | 37 / 39 / 35 | 28 / 33 / 34 |
| 超过 100 ms 的次数 | 2 / 2 / 2 | 2 / 2 / 2 | 1 / 0 / 1 |

R22 与 R24 三轮都超过 50 ms 的步骤从 28 个减至 20 个。选中装备槽的最高间隔中位数从 106.7 降至 86.3 ms，打开商店从 98.8 降至 91.7 ms。卸下装备从 60.1 增至 88.2 ms。把打开候选列表、卸下和重新装备三步合起来看，同步累计中位数从 215.6 降到 145.9 ms。[独立采样](../build/perf525/pipeline/r23/pProfile.slow.md)仍在卸装时观察到属性解析和预览复制。

另取 [R22](../build/perf525/pipeline/r23/a2.timeline.md)、[R23](../build/perf525/pipeline/r23/prod2.timeline.md)、[R24](../build/perf525/pipeline/r23/p2.timeline.md) 各一轮系统追踪。三轮呈现间隔 P95 都是 60 ms，超过 50 ms 的呈现间隔依次为 31、30、32 次。R22 到 R24，主线程执行时间从 5,396.79 降为 4,874.61 ms，回收时间从 670.79 降为 592.62 ms，全机 GPU 忙碌率从 16.81% 变为 17.37%。平板放手后仍可降至 50 Hz。没有更改最低刷新率、锁频或引入后台服务。

### 全场景回归范围

[压力档的 39 个场景、177 步](../build/perf525/pipeline/r23/ui-24.md)中，R22 与 R24 的 55 组检查一致。超过 50 ms 的回调从 55 次变为 57 次，超过 100 ms 从 8 次变为 6 次。最慢的两步是构造约 1,516 万字符的存档和解析该存档，间隔分别为 312.9 和 162.7 ms，未计磁盘写入。自动战斗技能界面打开用了 128.8 ms。单次场景结果会受回收、资源首次加载和调度影响。

R23 出现过存档长度多 4 个字符。[分字段测量](../tools/perf/measure_save525.js)在相同路线复现 15,164,926 与 15,164,922 的差异。地图事件 3、5、12、22 的 `_animationCount` 各相差一个数字长度。两轮中分别使用同一份对象与 MV 原编码器逐字比对，且读回后按 MV 的引用及稀疏数组规则复核，均通过。保留跨轮长度检查，未把差异从报告里删掉。

[普通后期档](../build/perf525/pipeline/r23/normal-24.md)以 R23 为对照，39 场景、175 步、55 组检查相同。超过 50 ms 的回调从 50 次降至 38 次，超过 100 ms 的从 5 次降至 1 次。敌人图鉴仍有 117.3 ms 的停顿。[额外 33 步](../build/perf525/pipeline/r23/extra-24.md)覆盖买卖、仓库、制作、用药、强化、属性对比、提示框文字和掉落，R23 与 R24 的 8 组检查一致。

[固定随机种子的掉落](../build/perf525/pipeline/r23/loot-trace-24.md)单独从同一份档案启动。交易后再测会改变新装备的编号。8、32 和 96 件一倍速，以及 96 件四倍速，R22 与 R24 的装备、随机调用、动画帧相同。R24 在 96 件一倍和四倍时，生成阶段最长回调间隔分别为 73.8 和 67.5 ms，运动阶段为 28.4 和 26.9 ms。第一次生成 8 件时有 110.8 ms 的间隔，其中纹理上传调用 28 ms。另一轮未追踪时首次生成有 158.7 ms 的间隔。

### 四倍速连战

[各组计时和阶段](../build/perf525/pipeline/r23/battles-24.md)中，prod4 和 prod4b 为 R22，fights 为 R23，battle24 和 battle24b 为 R24。每组四场，敌群 394，独立重载，无系统追踪。R22 和 R24 各两组均完成八场胜利、发奖和回图。R24 普通后期档及压力档均通过同帧编码及读回检查。

| 版本 | 总时长 s | 动作应用 | 超过 50 ms | 超过 100 ms | 两组最慢回调 ms | 两组进战均时 ms |
|---|---:|---:|---:|---:|---:|---:|
| R22 | 101.95 | 1,033 | 82 | 9 | 135.4 / 150.1 | 470.0 / 457.0 |
| R24 | 98.30 | 959 | 99 | 5 | 239.4 / 132.1 | 471.5 / 474.2 |

战斗随机，不能按总秒数计算提速。R24 的中等停顿更多，极端峰值也更大。第一组 239.4 ms 间隔结束时处于地图，第二组没有复现。应继续跟踪回图时的资源加载及主线程等候，并在相同掉落与固定战斗事件下复测。未改变形态、技能和伤害计算。

## R23 画布分配

[ItemQuality 和列表绘制优化](../mod/www/mod/perf525-canvas.js)保留提示框的四个独立皮肤窗口。文字由另一张精灵绘制，这四层自己的内容页原本全部透明。现在第一次读取公开的 `contents` 时才分配它们的画布，外部直接替换内容也会恢复显示。窗口没有选区时跳过空光标。只有已缓存并就绪的品质皮肤才合并构造期间重复的绘制。

物品、技能、换装、商店买入和卖出窗口只尝试复用自己上次创建的同尺寸画布。需要确认纹理还未上传，画布仍为脏状态，且支持完整的上下文重置。贴图已使用、上下文丢失、尺寸变化或外部替换会走原有创建路径。试验过在纹理上传后也立即清空重用。虽然分配更少，但三轮综合路线超过 50 ms 的间隔达到 40、41、46 次，因此去掉了这个做法。

| 83 步综合路线 | R22 | R23 |
|---|---:|---:|
| 创建画布次数 | 1,212 | 690 |
| 新建画布标称面积，百万像素 | 94.03 | 69.66 |
| 追踪轮主线程 GC，ms | 670.79 | 565.88 |
| 追踪轮上传调用累计，ms | 259.1 | 284.6 |
| 追踪轮显示间隔 P95，ms | 60 | 60 |
| 三轮无追踪超过 50 ms 的回调次数 | 35 / 33 / 37 | 37 / 39 / 35 |
| 三轮无追踪超过 100 ms 的回调次数 | 2 / 2 / 2 | 2 / 2 / 2 |

画布计数单独运行，标称面积未换算成内存。上表区分 WebView 帧回调与 SurfaceFlinger 呈现。综合路线没有证明 R23 普遍改善长帧。离屏读取像素也单独执行。共核对 64 次列表绘制的像素摘要、窗口帧、字体和透明度，以及 4 种品质背景、空白内容和补绘文字。R22 与 R23 一致。另有 15 项实机边界检查，涵盖裁剪、变换、状态栈、提交 GPU 后的重建、替换、空光标转为有效选区等。

## 连续切换装备说明

[专项测试](../tools/perf/bench_canvas525.js)进入装备界面，循环显示四人已穿戴的装备，共切换 96 次。每次走实际的定位和说明绘制函数，记录物品 ID、长宽、位置和窗口层数。它只测说明本身，不包含换装属性比较。下表的同步耗时仅计 96 次调用，系统追踪还包括打开装备界面。

| 指标 | R22 | R23 |
|---|---:|---:|
| 两轮无追踪同步累计，ms | 1,071 / 1,022 | 844 / 857 |
| 一轮追踪同步累计，ms | 989 | 737 |
| 追踪轮可计量纹理源面积，百万像素 | 82.53 | 41.25 |
| 上传调用累计，ms | 146.5 | 39.7 |
| 主线程大回收次数 | 29 | 22 |
| 主线程 GC 合并时长，ms | 1,188.22 | 968.83 |
| 显示间隔 P95，ms | 40 | 20 |
| 超过 50 ms 的显示间隔 | 4 | 2 |

独立追踪各一轮。[旧版时间线](../build/perf525/pipeline/r23/tipA2.timeline.md)与[新版时间线](../build/perf525/pipeline/r23/tipProd2.timeline.md)的全机 GPU 忙碌率为 20.78% 和 20.73%。上传调用计时包含队列等待。两轮无追踪的 192 个说明操作回调间隔中，P95 分别为 39.94 / 32.37 ms 和 36.31 / 38.05 ms，波动仍在。

R24 同路线[复测](../build/perf525/pipeline/r23/tip24.timeline.md)的 96 次切换数据相同，累计同步 771 ms，纹理源 40.69 百万像素，上传累计 48.3 ms，显示间隔 P95 为 20 ms，超过 50 ms 的显示间隔有 3 次。

R23 的安装文件 SHA-256 为 `4cf7a78f0086ea7821270b0fcd0efb94ef230a52b81dc6914641545564788de7`。

## 复测方法

在已安装独立包的标题页执行。无线调试时指定实际连接序列号。系统追踪环境见[全链路实测](PIPELINE525.md)。`--inject` 只加载本地可信探针。输出前缀每次单独指定，保持原有报告。

```powershell
$route = 'map Scene_Menu Scene_Item Scene_Skill Scene_Equip equipChange Scene_EnemyBook shop Scene_Menu'.Split(' ')
$params = @('<本地存档副本>', '--serial', '<序列号>', '--extra', '3000', '--skills')
python PlayAgain/tools/perf/suite525.py @params --out trial/menu1 --tasks @route
python PlayAgain/tools/perf/suite525.py @params --out trial/menuTrace --trace --tasks @route
python PlayAgain/tools/perf/suite525.py @params --out trial/tips --inject PlayAgain/tools/perf/bench_canvas525.js --tasks probe
python PlayAgain/tools/perf/suite525.py @params --out trial/paint --inject PlayAgain/tools/perf/verify_canvas525.js --tasks probe @route
python PlayAgain/tools/perf/suite525.py @params --out trial/align --inject PlayAgain/tools/perf/verify_align525.js --tasks probe @route
python PlayAgain/tools/perf/suite525.py @params --out trial/edge --inject PlayAgain/tools/perf/test_canvas525.js --tasks probe
python PlayAgain/tools/perf/suite525.py @params --out trial/alloc --inject PlayAgain/tools/perf/measure_bitmaps525.js --tasks probe @route
python PlayAgain/tools/perf/suite525.py @params --out trial/check --inject PlayAgain/tools/perf/measure_save525.js --tasks probe map Scene_Menu recipes Scene_Item Scene_Skill Scene_Equip Scene_Status Scene_Party shop Scene_Options Scene_Save Scene_Load Scene_GameEnd Scene_Name saveCheck
```

重新生成本轮交互报告可在仓库根目录运行以下命令。多轮对照会检查背包、技能配置、场景、操作顺序和逻辑输出，并排除追踪、读回及 CPU 采样轮。

```powershell
$dir = 'PlayAgain/build/perf525/pipeline/r23'
python PlayAgain/tools/perf/timeline_report525.py "$dir/r24.html" 'R24 背包及商店=p2' 'R22 背包及商店=a2' 'R23 背包及商店=prod2' 'R24 连换说明=tip24' 'R22 连换说明=tipA2' 'R23 连换说明=tipProd2' 'R24 掉落=lootTrace24' 'R22 掉落=../prodloot' --versions R22 R24 --before "$dir/a1.json" "$dir/a3.json" "$dir/a4.json" --after "$dir/p1.json" "$dir/p3.json" "$dir/p4.json"
```
