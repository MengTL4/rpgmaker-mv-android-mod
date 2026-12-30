# 再刷一把 5.2.5 全链路实测 · R22

[离线查看长帧](../build/perf525/pipeline/index.html) · [正式 APK](../build/perf525/PlayAgain-5.2.5-perf-r22.apk) · [八场连战](../build/perf525/pipeline/battles.md) · [回归记录](PERF525.md)

## 这一版修了什么

一加 OPD2404，SM8650，Adreno 750，Android 16，系统 WebView 138，PIXI 4.5.4。游戏渲染缓冲区 1280 × 720，WebGL 上下文已使用高性能偏好和低延迟提交。测试使用 R21 的同一份后期档副本，内存中增加 3,000 件防具，每人增加主动和被动各 160 个。全程四倍速连战，敌群 394，不写进度槽。

平板报告 WebGL 最大纹理边长为 4,096。`Pack.js` 为超大图集创建 32 × 32 的私有位图。随后 `krz_iconsetimprove.js` 将同一字段改为共享的 512 × 3,200 分页图集。下一次轮换状态时，Pack 按原计划清空目标并写入一格图标，实际写到了共享页上。

独立插桩的 R21 单场捕获到 750 次误清空。另一组两场共提交这张图集 146 次，占记录到的纹理源面积约 65%。[R22 修复](../mod/www/mod/perf525-atlas.js)仅在相应插件链、超限替代和分图路径同时生效时跳过多余复制。YEP 继续更新回合和计数。krz 继续选页、裁剪。非分图和未超限路径保留。

正式包的[图标对照](../tools/perf/verify_atlas525.js)和一场战斗合计 768 次受保护的更新，回合层执行 768 次，共享图集清空和复制写入均为零。原版启用第 1、2 页，另两页只在离屏精灵上加载，18 个边界和重复图标比较源矩形及像素。[离线测试](../tools/tests/test_atlas525.cjs)用实际插件代码验证 25,600 次切换。此处以原图为准，旧版误清空后的空白图标不作为正确结果。

## 设备时间线

每次测量独立重载。下表按 R21 → R22 排列。连战各两场，掉落包含 8、32、96 件和四倍速 96 件，菜单路线包含地图、移动、对话、技能、装备、图鉴和商店。表中显示间隔按匹配的 SurfaceFlinger 合成帧统计，和无追踪连战中的 WebView 回调间隔口径不同。

| 路线 | 纹理源面积 百万像素 | 上传调用累计 ms | 显示 P95 ms | 显示间隔超过 50 ms | 全机 GPU 忙碌率 |
|---|---:|---:|---:|---:|---:|
| [连战](../build/perf525/pipeline/prodbattle.timeline.md) | 329.70 → 128.98 | 427.5 → 550.2 | 60 → 40 | 54 → 45 | 18.74% → 18.86% |
| [掉落](../build/perf525/pipeline/prodloot.timeline.md) | 49.64 → 13.60 | 103.3 → 91.5 | 20 → 20 | 8 → 9 | 25.81% → 25.86% |
| [菜单与地图](../build/perf525/pipeline/prodmenu.timeline.md) | 55.74 → 55.12 | 151.1 → 156.3 | 60 → 60 | 23 → 19 | 16.93% → 17.07% |

连战两轮时长分别为 23.83 和 26.09 秒，随机动作、贴图首次加载和命令队列等待不同。正式包本轮等待命令的时间从 176.25 增到 290.82 ms。临时加载同一修复的另一轮为 149.39 ms。确认消除了共享页误写，无法仅凭源面积推断总线传输或固定帧率收益。计时脚本和 Perfetto 配置均留在电脑端。

## 剩余停顿

- R22 的 137.7 ms 战斗长帧中，渲染器主线程实际执行 135.94 ms，等待调度约 0.45 ms。场景切换 120.1 ms，含连续 32 次恢复用药，绘制时间为零。进战一次 116.7 ms 的间隔里有 26.39 ms 的 V8 回收工作。阶段耗时与线程状态、GC 存在重叠。
- 两场连战主线程约 95.9% 的执行时间落在 CPU 2–4，逻辑更新 P95 为 25.9 ms，绘制提交 P95 为 3.7 ms。全机 GPU 平均忙碌率约 19%，局部上传和同步仍会卡住主线程。未改调度、锁频、温控或驱动。
- [固定掉落](../build/perf525/pipeline/loot-comparison.md)核对装备、奖励、动画和随机调用。R22 的 96 件一倍速生成间隔为 77.2 ms，触发操作占 64.1 ms，后续动画峰值 29.7 ms。四倍速分别为 75.8 和 35.5 ms。
- [界面回归](../build/perf525/pipeline/ui-comparison.md)覆盖 39 个场景、177 步、55 组检查，逻辑一致。超过 50 ms 的间隔从 60 降到 55 次，超过 100 ms 的从 5 增至 8 次。另一次 59 步菜单追踪中，R22 的渲染器主线程有 19 次大回收。R21 独立分配采样见 917 次 Bitmap 画布创建，其中商店出售窗口 23 次、技能列表 9 次。下一轮适合从这些窗口的重复分配和上传等待开始，先核对清屏、透明度、字形和纹理生命周期。
- 游戏日志确认请求 120 Hz，系统高刷上限 120 Hz，静止时系统显示模式实际为 50 Hz。未修改最小刷新率或保留后台进程。短时追踪不足以说明长时间发热和内存泄漏。

## 复测

需使用独立包标题画面、本地可信存档副本和 Python 的 perfetto 包。跟踪只在游戏页面执行。测试连接使用回环地址，校验主框架并在该次调试会话中阻止 HTTP 和 HTTPS 请求。避免和其他录制同时运行。命令从仓库根目录执行。

```powershell
$t = "PlayAgain/tools"
$out = "PlayAgain/build/perf525/pipeline"
python "$t/suite525.py" <后期存档> --serial <设备> --out "$out/trial" --extra 3000 --skills --trace --tasks battle battle
python "$t/analyze_trace525.py" "$out/trial"
python "$t/timeline_report525.py" "$out/trial.html" "复测=trial"
python "$t/suite525.py" <后期存档> --serial <设备> --out "$out/icons" --extra 3000 --skills --inject "$t/verify_atlas525.js" --tasks probe battle
node "$t/test_atlas525.cjs" <提取的www目录>
```

其他路线可分别使用 `--tasks lootCheck` 或 `--tasks map Scene_Menu Scene_Skill Scene_Equip equipChange Scene_EnemyBook shop Scene_Menu`。记录最长 90 秒，建议分段。原始系统追踪会包含设备进程和调度信息，仅保留在本机。离线查看器仅嵌入聚合统计及长帧数据。

首尾 performance.mark 与 Perfetto 对齐，七份追踪的时长偏差均低于 0.05 ms。可选 ftrace 事件存在未启用提示，系统也报告部分追踪块被丢弃。两端标记、调度、V8、游戏帧、GPU 驱动统计和显示合成数据均实际可读，未报告环形缓冲区覆盖。GPU 忙碌率取自 KGSL 计数器，单帧只展示结束时间落在该区间的采样。RSS 包含整个渲染器进程。GC 仅统计主线程 MinorGC、MajorGC 和增量标记重叠去重后的时间。
