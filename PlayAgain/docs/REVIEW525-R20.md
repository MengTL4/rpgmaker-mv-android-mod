# 5.2.5 安卓版 R19、R20 审阅和验收

适用包为 `com.hjgzs.z525`。本轮沿用 [R18 的覆盖记录和 45 条历史建议](REVIEW525-R18.md)，对平板 CPU 采样中仍有成本的代码做定向复核。[实测总表](PERF525.md)单独列出不带 CPU 采样的连战成绩。

## 审阅范围

Pi 使用 Cindy 的 `deepseek/deepseek-flash`，推理设置为 `max`。四个并行主题是战斗显示、快照、被动和存读档。只输入对应源码片段，无工具权限，未发送玩家存档。初次存读档请求达到供应商长度上限，没有可用正文。拆分后解码组一次回复也无有效审阅，重跑后纳入下列五份。五份均核对了模型、供应商、结束状态和首尾标记。标记只能说明输入两端传到了模型。

| 审阅记录 | 核实方法和处理 |
| --- | --- |
| [战斗显示](../build/perf525/pi19/hud.md) | 四倍速下同一绘制周期会执行多次模拟更新。只在角色动作图和战斗 TP 侧栏判断时复用技能筛选，保留实际消耗、数值、附加技能、队员顺序和装备套装读取。 |
| [地图快照](../build/perf525/pi19/snap.md) | 关闭地图时第二张图仍有 2,959 个非零像素。挂机范围界面会使用它。保留捕获时机、原有图层和模糊处理，减少整屏复制。 |
| [属性、费用、冷却](../build/perf525/pi19/passive.md) | 确认加点插件仍调用 `Star.ActorAttributePlusPoints.Game_Actor_paramBaseBoost`。属性倍率仍逐条叠加，冷却、装备条件和被动不跨回合保留。R20 跳过与当前属性无关的攻魔互换判断和非正装备值的倍率查询。 |
| [存档编码](../build/perf525/pi19/encoder.md) | 模型建议跨存档延续 ID、每层只增加一次深度。查对 `rpg_core.js` 第 8942、9028、9046、9059 行，原版每次从 1 开始且每层增加两次。保留该语义。重复引用共用临时记录，不向角色写入缓存。 |
| [读档解码](../build/perf525/pi19/decode2.md) | 对照原版 `_decode`，没有把编码的深度限制套在解码上。按深度优先顺序恢复别名和循环，遇到向前引用或不支持的结构交回原版。此时部分树已经改写，原版须从原字符串重新解析，有二次解析成本。 |

### 明确的限制

- [显示筛选](../mod/www/mod/perf525-read.js)按角色和实际绘制序号隔离，检查技能 ID 顺序和技能表引用，刷新角色时清空。在一次绘制内直接给原本没有相关标签的技能新加标签且不触发刷新，显示可能到下一次绘制更新。技能数值、行动和直接查询仍即时生效。已存在的标签值、额外技能、装备及状态实时读取。
- [截图](../mod/www/mod/perf525-snap.js)只适用于已识别的 PIXI 4 WebGL 活动场景。保留一次同步 GPU 读回。尺寸、接口或渲染器不匹配时沿用原路径。首帧贴图上传、回图和自动用药仍可能产生尖峰。
- [技能共享补丁](../tools/patch/share525.cjs)在一个队员的循环内复用列表，可能触发学习或遗忘的分支结束后重新取表。保留原插件的遍历下标、判定顺序和中途列表变更。[属性补丁](../tools/patch/cost525.cjs)只调整已核对的原插件版本。两个构建补丁都能还原原脚本并检查其 SHA-256。
- [存读档](../mod/www/mod/perf525-save.js)保留 MV 格式，仍同步执行 JSON 编解码。对照只处理内存数据。合成的 3,000 件独立防具会共享一部分嵌套数据，在一份样本里有 214,425 个别名引用。真实掉落装备的属性、备注、前后缀或引用结构可能不同。

## 差分和实测

- [原插件差分](../tools/tests/test_passive525.cjs)覆盖 64 组队伍变化、2,048 组属性和 2,232 次学习或遗忘事件，结果相同。两者在该测试中的列表读取次数分别为 66,345 和 9,849。这里的对照为原插件和补丁版。
- [实机重复测试](../build/perf525/r20-stats.md)以 R19 为对照。每轮调用一次场景切换中的技能共享逻辑，暂时阻止创建场景，再取四人八项属性和每人十组血蓝比例。10 轮结果逐项一致。同步耗时中位数分别为 14.70 → 9.60 ms 和 43.55 → 40.55 ms。计时不包括新场景的构造和绘制。
- [相同纹理逐像素检查](../build/perf525/pixels20k.json)取两张地图快照、挂机范围图和一张菜单快照，每张 1280 × 720，3,686,400 个像素的差异数为 0。[读档测试](../tools/tests/test_save525.cjs)覆盖原型、稀疏数组、特殊数值、循环引用、向前引用、重复序列化和过深对象。
- [战斗采样](../build/perf525/combat20k.slow.md)包含每次超过 50 ms 的间隔和各函数出现次数。R18、R19、R20 两场采样中战斗阶段的最大间隔依次为 332.2、266.7、143.0 ms。R20 的 143.0 ms 发生在挂机插件结束战斗的调用期间，包含恢复、技能和属性查询。统计受随机战斗和分析工具影响。仅看 R20 两次开战函数本身，分别为 73.3 和 100.7 ms。[相同流程对比](../build/perf525/r20-combat-profile.md)可查看整个进战时长。

### 同一 WebView 中交替测量

在安装好的 R20 页面中注入提取自 R18 的截图函数和独立的 R18 存读档函数，交替先后顺序。[原始数据](../build/perf525/paired20.json)中存档副本经过一次读回以隔离地图的实时字段，随后固定在 15,145,698 个字符。两版编码逐字符相同，读回后重写相同，均无回退。下表统计函数调用的同步耗时中位数。

| 测试 | R18 ms | R20 ms | R20 较快的配对数 |
| --- | ---: | ---: | ---: |
| 地图截图 | 11.75 | 9.70 | 12 / 16 |
| 编码 | 268.75 | 271.40 | 4 / 10 |
| 解码 | 324.00 | 290.45 | 7 / 10 |

初期在未读回的对象图上交替测试六次，编码中位数从 260.75 降至 218.10 ms。最终对照未复现这个优势，因此只能确认减少了临时引用记录的分配，无法确认编码稳定加速。

## 复测方法

用独立包在标题界面测试。每次命令结束都会重新加载页面。下列命令在仓库根目录运行，`$save` 是后期存档文件路径，`$serial` 是连接设备的序列号。新加的 `probe` 只执行明确注入的本地脚本，不打进 APK。

```powershell
$t = 'PlayAgain/tools'
$out = 'PlayAgain/build/perf525'
python "$t/suite525.py" $save --serial $serial --extra 3000 --skills --inject "$t/verify_snap525.js" --tasks probe --out "$out/recheck-pixels"
python "$t/suite525.py" $save --serial $serial --extra 3000 --skills --inject "$t/verify_stats525.js" --tasks probe --out "$out/recheck-stats"
python "$t/suite525.py" $save --serial $serial --extra 3000 --skills --profile --inject "$t/entry525.js" --tasks battle battle --out "$out/recheck-combat"
node "$t/test_passive525.cjs" "$out/audit20"
node "$t/test_reads525.cjs" "$out/audit20"
node "$t/test_save525.cjs" "$out/audit20"
node "$t/test_snap525.cjs" "$out/audit20"
node "$t/test_broadcast525.cjs" "$out/audit20"
python "$t/bench_pair525.py" --r18 "$out/audit18" --out "$out/paired-recheck.js"
python "$t/suite525.py" $save --serial $serial --extra 3000 --skills --inject "$out/paired-recheck.js" --tasks probe --out "$out/paired-recheck"
python "$t/bench_pair525.py" --report "$out/paired-recheck.json"
```

每次添加 `--profile` 后，新增的 `.slow.md` 按发生时间将 CPU 样本分配到对应的慢间隔。递归函数在同一调用栈中只计算一次。测速度、采集调用栈、V8 覆盖率分别运行。普通计时用 `.md` 和 `.json`，不把采样次数折算成耗时。
