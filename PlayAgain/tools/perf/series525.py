"""Compare untraced UI runs on the same route without exporting any game or save data."""
import argparse
import json
from pathlib import Path
from statistics import median
from compare_suite525 import counts, logical_checks, read, same_steps


def series(spec):
    label, *entries = spec
    runs, titles, checks, numbers = [], [], [], []
    if len(entries) < 2:
        raise ValueError("每条路线至少提供两个版本")
    for item in entries:
        title, path = item.split("=", 1)
        data = read(path)
        if any(k in data for k in ("pipeline", "profileStartMs", "coverage", "bitmaps", "canvasStats", "alignments")):
            raise ValueError(f"需单独计时 {title}")
        if runs and not same_steps(runs[0], data):
            raise ValueError(f"路线、档案或场景不同 {title}")
        cur = logical_checks(data)
        if not runs:
            ref = cur
        checks.append(sorted(k for k in set(cur) | set(ref) if k not in cur or k not in ref or cur[k] != ref[k]))
        numbers.append(counts(data))
        titles.append(title)
        runs.append(data)
    rows = []
    for i, step in enumerate(runs[0]["rows"]):
        peaks = [d["rows"][i]["peak"] for d in runs]
        rows.append([i + 1, step["label"], peaks, median(peaks), sum(v > 50 for v in peaks)])
    return dict(label=label, titles=titles, checks=checks, numbers=numbers, rows=rows,
                scenes=len(runs[0]["visits"]), inventory=runs[0]["inventory"], groups=len(ref))


PAGE = """<!doctype html>
<html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>再刷一把 · 多轮卡顿对照</title>
<style>
*{box-sizing:border-box}body{margin:0 auto;max-width:1270px;background:#101820;color:#e8eff5;padding:30px 4%;font:15px/1.6 system-ui,"Microsoft YaHei",sans-serif}
h1{font-size:clamp(25px,5vw,36px);line-height:1.22;margin:6px 0 15px}p,small{color:#afbeca}small{letter-spacing:2px}
button,select,input{background:#223441;border:1px solid #425766;color:inherit;border-radius:8px;padding:9px 12px;font:inherit;max-width:100%}
button,select{cursor:pointer}button:hover,button[aria-pressed=true]{background:#8ce0ce;color:#102127}
nav,header,#stats{display:flex;flex-wrap:wrap;gap:9px}header{align-items:center;margin:22px 0 14px}#stats>div{flex:1;min-width:103px;border-top:2px solid #68b9ac;padding:10px 13px;background:#1b2b36;border-radius:4px}
strong{font-size:23px;display:block;font-variant-numeric:tabular-nums}#check{color:#8ce0ce;overflow-wrap:anywhere}#check.bad{color:#ffd18a}
.scroll{overflow:auto;max-height:66vh;border:1px solid #334856;border-radius:10px}table{border-collapse:collapse;white-space:nowrap;width:100%;font-variant-numeric:tabular-nums}
td,th{text-align:right;border-bottom:1px solid #324451;padding:9px 12px}th{position:sticky;top:0;color:#b9d4e3;background:#213440}
tr:nth-child(even){background:#15242d}td:nth-child(2),th:nth-child(2){text-align:left}td:nth-child(2){max-width:36vw;white-space:normal;overflow-wrap:anywhere}
td.warm{background:#53402b;color:#ffe0b8}td.hot{background:#653638;color:#ffdbd8}td.fast{color:#81dece}b{color:#8ce0ce}
@media(max-width:560px){td,th{padding:7px}table{font-size:13px}#stats>div{min-width:90px;padding:7px}strong{font-size:19px}}
</style>
<small>PLAYAGAIN　/　ANDROID 5.2.5</small><h1>多轮卡顿对照</h1>
<nav id="tabs"></nav>
<p id="desc"></p><div id="stats"></div><p id="check"></p>
<header><input id="q" type="search" placeholder="筛选操作名，如 商店" aria-label="筛选操作名">
<select id="sort" aria-label="排序"><option>多轮重复卡顿优先</option><option>最新一轮最慢优先</option><option>改善最多优先</option><option>变慢最多优先</option><option>测试顺序</option></select><span id="hits"></span></header>
<div class="scroll"><table><thead id="head"></thead><tbody id="body"></tbody></table></div>
<p>单元格为每步最慢的 WebView 回调间隔，单位为毫秒。橙色超过 50 ms，红色超过 100 ms。差值用最后一轮减去第一轮。出现次数按每轮该步骤是否超过 50 ms 统计。一次操作可能出现多个长帧。</p>
<p>不同轮次的系统调度、动画进度和内存回收会影响计时。结果用于筛查反复出现的慢操作，无法直接换算屏幕帧率。saveLength 表示两个运行时刻生成的存档字符串长度不同，需要另做同一帧的原版对照。</p>
<script>
const data=__DATA__, el=id=>document.getElementById(id);
const terms={
 'Save.deserialize':'完整存档解码','Save.serialize':'完整存档编码','Menu.formation':'调整队形',
 'Trade.buyWeapon':'购买武器','Trade.sellWeapon':'出售武器','Trade.sellTab':'出售页','Trade.exit':'离开交易',
 'Equip.slot':'装备槽位','Equip.compare':'装备对比','Loot.enter':'进入掉落测试','Loot.settle':'战利品结算',
 'Shop.buy':'商店购买','Shop.bulk':'批量出售','Use.choose':'选择物品','Item.sort1':'物品排序'
};
const pages={Status:'状态',EnemyBook:'怪物图鉴',ActorBook:'角色图鉴',AchievementBook:'成就',
 Skill:'技能',HangUpOptions:'挂机设置',Shop:'商店',Item:'背包',Equip:'装备',Menu:'菜单',Party:'队伍',
 Save:'存档页',Load:'读档页',Options:'选项',PetSystem:'宠物',Crafting:'合成',Name:'命名',
 StarSaveWarehouse:'仓库存入',StarWarehouse:'仓库',ActorWarehouse:'角色仓库',AutomaticCombatSkill:'自动战斗技能',
 AutomaticCombatSkills:'自动战斗技能列表',GetHpItems:'回血物品',GetMpItems:'回蓝物品'};
const actions={open:'打开',back:'返回',nextActor:'下一位',prevActor:'上一位',browse:'浏览'};
function display(name){
 if(terms[name])return terms[name];
 const pair=name.replace(/^(Star_)?Scene_/,'').split('.');
 if(name.startsWith('Loot.')&&pair.length===3)
  return pair[1].replace('x',' 件 ×')+'　'+(pair[2]==='spawn'?'生成战利品':'掉落动画');
 if(pair.length===2 && name.includes('Scene_') && pages[pair[0]] && actions[pair[1]])
  return pages[pair[0]]+' · '+actions[pair[1]];
 return name;
}
let active=0;
function add(p,t,text){const n=document.createElement(t);p.append(n);if(text!==undefined)n.textContent=text;return n}
function openGroup(i){
 active=i;const d=data[i];
 Array.from(el('tabs').children).forEach((b,j)=>b.setAttribute('aria-pressed',i===j));
 el('q').value='';el('stats').replaceChildren();el('head').replaceChildren();
 el('desc').textContent=d.inventory+' 条背包记录 · '+d.scenes+' 个场景 · '+d.rows.length+' 步。各轮超过 50 / 100 ms 的回调次数如下。';
 const diffs=[];
 d.titles.forEach((t,j)=>{
  const box=add(el('stats'),'div',t);add(box,'strong',d.numbers[j].join(' / '));
  if(d.checks[j].length)diffs.push(t+'　'+d.checks[j].join('、'));
 });
 el('check').className=diffs.length?'bad':'';
 el('check').textContent=diffs.length?'与首轮有差异的检查项　'+diffs.join('　·　'):'各轮 '+d.groups+' 组逻辑检查均与首轮一致';
 const tr=add(el('head'),'tr');
 for(const t of ['序号','操作',...d.titles,'出现次数','差值'])add(tr,'th',t);
 render();
}
function render(){
 const d=data[active],needle=el('q').value.trim().toLowerCase();
 const diff=x=>x[2].at(-1)-x[2][0];
 const order=[(a,b)=>b[4]-a[4]||b[3]-a[3],(a,b)=>b[2].at(-1)-a[2].at(-1),(a,b)=>diff(a)-diff(b),(a,b)=>diff(b)-diff(a),(a,b)=>a[0]-b[0]];
 const items=d.rows.filter(x=>(x[1]+' '+display(x[1])).toLowerCase().includes(needle)).sort(order[el('sort').selectedIndex]);
 el('body').replaceChildren();el('hits').textContent=items.length+' 步';
 for(const x of items){
  const tr=add(el('body'),'tr');add(tr,'td',x[0]);add(tr,'td',display(x[1])).title=x[1];
  for(const v of x[2])add(tr,'td',v.toFixed(1)).className=v>100?'hot':v>50?'warm':'';
  add(tr,'td',x[4]+' / '+x[2].length);
  const delta=diff(x);add(tr,'td',(delta>0?'+':'')+delta.toFixed(1)).className=delta<0?'fast':'';
 }
 document.querySelector('.scroll').scrollTop=0;
}
data.forEach((d,i)=>add(el('tabs'),'button',d.label).onclick=()=>openGroup(i));
el('q').oninput=render;el('sort').onchange=render;openGroup(0);
</script></html>"""


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    parser.add_argument("--group", action="append", nargs="+", required=True, help="路线名 旧版=文件 新版=文件 …")
    args = parser.parse_args()
    payload = json.dumps([series(g) for g in args.group]).replace("<", "\\u003c")
    args.output.write_text(PAGE.replace("__DATA__", payload), encoding="utf8")
