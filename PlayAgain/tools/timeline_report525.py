"""Create a standalone offline viewer from one or more .timeline.json files."""
import argparse
import json
from pathlib import Path
from statistics import median


def repeated(before, after):
    """Pair identical test steps, including separate visits with the same name."""
    from compare_suite525 import read, same_steps, logical_checks, counts
    sets = [[read(path) for path in group] for group in (before, after)]
    if min(map(len, sets)) < 2:
        raise ValueError('每版至少提供两轮无追踪测试')
    ref = sets[0][0]
    expected = logical_checks(ref)
    for group in sets:
        for run in group:
            if any(field in run for field in ('pipeline','profileStartMs','coverage','bitmaps','canvasStats','alignments')):
                raise ValueError('请提供无追踪、无采样和无读回的计时轮')
            if not same_steps(ref, run) or logical_checks(run) != expected:
                raise ValueError('路线、档案配置或检查项不一致，不能合并计时')
    def summarize(group, index):
        peaks = [run['rows'][index]['peak'] for run in group]
        return dict(peaks=peaks, peak=median(peaks), hits=sum(x > 50 for x in peaks))
    rows = []
    for index, row in enumerate(ref['rows']):
        old, new = (summarize(group, index) for group in sets)
        rows.append(dict(step=index+1, label=row['label'], old=old, new=new))
    return dict(rows=rows, counts=[[counts(run) for run in group] for group in sets])

PAGE = """<!doctype html>
<html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>再刷一把 · 长帧分析</title>
<style>
*{box-sizing:border-box}body{margin:auto;max-width:1150px;background:#10161d;color:#edf2f7;font:15px/1.65 system-ui,"Microsoft YaHei",sans-serif;padding:32px 4%;font-variant-numeric:tabular-nums}
h1{font-size:30px;letter-spacing:.03em;margin:4px 0}small,p{color:#adbdce}small{letter-spacing:.08em}
section{border:1px solid #314051;border-radius:14px;padding:20px;background:#19232e;margin:22px 0}
h2{margin:0 0 12px;font-size:19px}.scroll{overflow:auto}table{white-space:nowrap;width:100%;border-collapse:collapse;text-align:right}
tr{border-bottom:1px solid #2c3c4c}th,td{padding:10px 8px}th{font-weight:400;color:#adbdce}td:first-child,th:first-child{text-align:left}
button,select{color:inherit;background:#233344;border:1px solid #3a5164;border-radius:7px;padding:8px;font:inherit;cursor:pointer}
button:hover,button:focus,button.chosen{background:#164944;color:#91f2d5;border-color:#50caa7}
.chosen{color:#76e6c5}p{margin:9px 0 0;font-size:13px}strong{font-size:20px;color:#76e6c5}
#bars{display:flex;align-items:end;height:164px;gap:3px;border-bottom:1px solid #8091a3}
#bars button{flex:1;min-width:1px;border:none;border-radius:3px 3px 0 0;background:#68b3ed;padding:0}
#repeat select{max-width:100%}#repeat .scroll{max-height:440px;margin-top:14px}
#repeat th{position:sticky;top:0;background:#19232e}
#ranking td:first-child{font:13px monospace}#ranking td:last-child{font-weight:bold}
#bars button.chosen{background:#ffc474}#bars button:hover{background:#76e6c5}
.axis,.row{display:flex;justify-content:space-between;align-items:center;gap:12px}
.axis{font-size:12px;color:#adbdce}.row{margin-top:12px;flex-wrap:wrap}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(265px,1fr));gap:24px}
.meter{display:grid;grid-template-columns:100px 1fr 60px;gap:10px;align-items:center;font-size:14px;margin:10px 0}
.meter div{background:#2e4052;border-radius:6px}.meter i{height:9px;border-radius:6px;display:block;background:#76e6c5}
.meter span{text-align:right}.grid>div+div i{background:#68b3ed}h3{font-size:16px;margin:17px 0 6px}
@media(max-width:600px){body{padding:18px 12px}section{padding:12px}h1{font-size:23px}#bars{gap:1px}}
</style>
<small>PLAY AGAIN　/　ANDROID 5.2.5　/　OPD2404</small>
<h1>游戏卡顿发生在哪一段</h1>
<p>点击下方测试名称切换时间线。每条记录来自同一台平板，计时在设备上完成。</p>
<section class="scroll"><table><thead><tr><th>测试</th><th>时长 s</th><th>纹理源 百万像素</th><th>上传 ms</th>
<th>全机 GPU</th><th>GC ms</th><th>显示 P95 ms</th><th>显示超 50 ms</th></tr></thead><tbody id="runs"></tbody></table>
<p>显示间隔取自游戏图层匹配到的 SurfaceFlinger 合成帧。GPU 忙碌率取自全机驱动。纹理源只统计有宽高的上传调用，未换算成带宽。</p></section>
<section><h2 id="run"></h2><div id="bars"></div><div class="axis"><span>最早出现</span><span>按出现顺序，每柱代表一个长间隔</span><span>最晚出现</span></div>
<div class="row"><select id="pick" aria-label="选择超过 50 毫秒的回调间隔"></select><strong id="gap"></strong></div>
<div id="detail"></div><div id="stages"></div><p id="note"></p></section>
<p>柱形图仅列测试步骤中超过 50 ms 的 WebView 回调间隔。各行按该间隔长度缩放。GC 与命令等待可能发生在更新、上传或绘制内部，各行不可相加。回调和系统呈现是不同的计时点。随机战斗的动作和资源会变化，采样本身也有开销。</p>
<section id="repeat" hidden><div class="row"><h2 id="repeatTitle">多轮复现的卡顿</h2>
<select id="sort" aria-label="按指标排序"><option>新版频繁超过 50 ms</option><option>改善最多</option><option>变慢最多</option><option>按操作顺序</option></select></div>
<p id="totals"></p><p id="frequency"></p><p>独立的无追踪计时轮。每步取相邻回调的最长间隔，差值按两组中位数相减，负值表示缩短。相同名称的操作按步骤编号区分。</p>
<div class="scroll"><table><thead><tr><th>步骤与操作</th><th>旧版各轮 ms</th><th>新版各轮 ms</th><th>新版超 50 ms</th><th>差值 ms</th></tr></thead>
<tbody id="ranking"></tbody></table></div></section>
<script>
const data=__DATA__, $=id=>document.getElementById(id);
const num=x=>Number.isFinite(x)?x.toFixed(1):'—';
const put=(node,type,v)=>{let e=document.createElement(type);e.textContent=v;node.append(e);return e};
for(const [title,r] of Object.entries(data)){
 let tr=put($('runs'),'tr',''),b=put(put(tr,'td',''),'button',title);
 b.onclick=()=>select(title,r,b);
 for(let v of [num(r.ms/1000),num(r.pixelsMP),num(r.uploadMs),num(r.gpuBusy)+'%',num(r.costs.gc),num(r.presentP95),r.presentGt50])put(tr,'td',v)
}
function select(title,r,button){
 for(const b of $('runs').querySelectorAll('button'))b.classList.toggle('chosen',b===button);
 let rows=r.slow.slice().sort((a,b)=>a.at-b.at),max=Math.max(1,...rows.map(x=>x.gap));
 $('run').textContent=title+'　·　'+rows.length+' 个长回调间隔';
 $('bars').replaceChildren();$('pick').replaceChildren();
 $('note').textContent='首尾时钟偏差 '+r.drift+' ms，主线程小回收 '+(r.events.MinorGC||0)+' 次，大回收 '+(r.events.MajorGC||0)+' 次。';
 if(r.rssRange)$('note').textContent+=' 本轮渲染器进程 RSS 采样范围 '+r.rssRange.join('–')+' MiB。';
 function focus(i){
  $('pick').selectedIndex=i;
  Array.from($('bars').children).forEach((b,j)=>b.classList.toggle('chosen',j===i));
  let x=rows[i],d=$('detail');d.replaceChildren();d.className='grid';
  $('gap').textContent=x?num(x.gap)+' ms':'';
  $('stages').textContent=x?Object.entries(x.stages).map(([k,n])=>k+' × '+n).join('　'):'';
  if(!x)return;
  $('stages').textContent+='　同期全机 GPU 采样 '+num(x.gpuPercent)+'%　·　绘制调用 '+x.draws+' 次　·　纹理上传 '+x.uploads+' 次';
  for(const [name,cols] of [['引擎与绘制',{sync:'触发操作',change:'场景切换',logic:'逻辑更新',render:'绘制提交',uploadMs:'其中纹理上传'}],
    ['WebView 主线程',{Running:'占用 CPU',queue:'等待调度',gc:'V8 回收',wait:'等待命令',read:'读回像素'}]]){
    let c=put(d,'div','');put(c,'h3',name+'　·　ms');
    for(const [k,label] of Object.entries(cols)){
     let line=put(c,'div','');line.className='meter';put(line,'label',label);
     put(put(line,'div',''),'i','').style.width=Math.min(100,100*x[k]/x.gap)+'%';put(line,'span',num(x[k]));
    }
  }
 }
 rows.forEach((x,i)=>{
  let label=(x.at/1000).toFixed(2)+' s　'+x.task+'　'+num(x.gap)+' ms';
  put($('pick'),'option',label);
  let b=put($('bars'),'button','');b.title=label;b.ariaLabel=label;b.style.height=(x.gap/max*97)+'%';b.onclick=()=>focus(i);
 });
 $('pick').onchange=()=>focus($('pick').selectedIndex);focus(rows.findIndex(x=>x.gap===max));
}
$('runs').querySelector('button').click();
const repeats=__REPEATS__;
if(repeats){
 $('repeat').hidden=false;
 if(repeats.versions)$('repeatTitle').textContent+='　·　'+repeats.versions.join(' → ');
 const totals=group=>group.map(x=>x[0]+' / '+x[1]).join('、');
 $('totals').textContent='各轮超过 50 / 100 ms 的回调间隔次数　旧版 '+totals(repeats.counts[0])+'　新版 '+totals(repeats.counts[1])+'。';
 const recurring=key=>repeats.rows.filter(row=>row[key].hits===row[key].peaks.length).length;
 $('frequency').textContent='共 '+repeats.rows.length+' 步。每轮都超过 50 ms 的步骤，旧版 '+recurring('old')+' 个，新版 '+recurring('new')+' 个。';
 const delta=x=>x.new.peak-x.old.peak;
 function rank(){
  let t=$('ranking');t.replaceChildren();
  const cmp=[(a,b)=>b.new.hits-a.new.hits || b.new.peak-a.new.peak,
      (a,b)=>delta(a)-delta(b),(a,b)=>delta(b)-delta(a),(a,b)=>a.step-b.step];
  for(const row of repeats.rows.slice().sort(cmp[$('sort').selectedIndex])){
   const tr=put(t,'tr',''),d=delta(row);
   put(tr,'td',row.step+'　'+row.label);
   for(const v of [row.old,row.new])put(tr,'td',v.peaks.map(num).join(' / '));
   put(tr,'td',row.new.hits+' / '+row.new.peaks.length);
   put(tr,'td',(d>0?'+':'')+num(d)).style.color=d<0?'#76e6c5':'#ffc474';
  }
  t.parentNode.scrollTop=0;
 }
 $('sort').onchange=rank;rank();
}
</script></html>"""

if __name__ == '__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('output',type=Path)
    parser.add_argument('runs',nargs='+',help='label=prefix (relative to output)')
    parser.add_argument('--before', nargs='+', type=Path, help='Untraced old suite JSONs')
    parser.add_argument('--after', nargs='+', type=Path, help='Untraced new suite JSONs')
    parser.add_argument('--versions', nargs=2, metavar=('OLD','NEW'), help='Names of the two untraced builds')
    args=parser.parse_args()
    data={}
    for item in args.runs:
        title,stem=item.split('=',1)
        data[title]=json.loads((args.output.parent/(stem+'.timeline.json')).read_text(encoding='utf8'))
    repeat = repeated(args.before or [], args.after or []) if args.before or args.after else None
    if repeat and args.versions:
        repeat['versions'] = args.versions
    def js(value):
        return json.dumps(value).replace('<','\\u003c')
    args.output.write_text(PAGE.replace('__REPEATS__',js(repeat)).replace('__DATA__',js(data)),encoding='utf8')
