"""Compare identical UI suites and rank hotspots in isolated CPU measurements."""
import argparse
from collections import Counter
import json
from pathlib import Path

def read(file):
    data=json.loads(Path(file).read_text(encoding='utf8'))
    if data.get('missing') or data.get('errors') or data.get('fatal'):
        raise ValueError(f'Incomplete suite {file}')
    return data

def same_steps(a,b):
    return (a['inventory']==b['inventory'] and a.get('loadout')==b.get('loadout') and
            [(r['label'],r['scene']) for r in a['rows']]==[(r['label'],r['scene']) for r in b['rows']])

def counts(data):
    gaps=[v for r in data['rows'] for v in r['gaps']]
    return [sum(v>t for v in gaps) for t in (50,100)]

def logical_checks(data):
    # Performance counters and the allocated cell count are expected to change.
    # Keep all equipment JSON, RNG counts, animation ids and reward operations.
    checks=dict(data['checks'])
    if 'loot' in checks:
        loot=checks['loot']
        measurements={'optimizations','held','returned','tileReuse','uploads','fragments','popups'}
        keep={key:value for key,value in loot.items() if key not in measurements}
        keep['bursts']=[{k:v for k,v in burst.items() if k not in ('cells','gain','drawsPerSec','visible')}
                        for burst in loot['bursts']]
        if 'popups' in loot:
            keep['popupCount']=len(loot['popups'])
        checks['loot']=keep
    return checks

def entry_comparison(a,b):
    def times(data):
        spans=[row for row in data['rows'] if row['label']=='Battle.enter']
        phases=data.get('entry',[])
        if not spans or len(spans)!=len(phases):return []
        values=[]
        for r,phase in zip(spans,phases):
            def duration(*labels):
                return sum(ms for t,ms,label,parent in phase['events'] if label in labels)
            values.append([r['end']-r['start'],r['peak'],sum(g>50 for g in r['gaps']),
                duration('map.terminate'),duration('scene.create','scene.isReady'),duration('scene.start'),
                len(phase.get('loads',[]))])
        return values
    old,new=times(a),times(b)
    if not old or len(old)!=len(new):return []
    result=['','## 进战分段','',
        '按旧版 → 新版列出每场数据。总耗时从请求进战到场景激活并完成规定的回调次数。创建包含分段初始化在就绪检查中执行的工作。图片加载统计本场战斗内触发的 Bitmap 加载完成事件，包括战斗中使用的技能和特效。','',
        '| 场次 | 总耗时 ms | 最长帧 ms | 超过 50 ms | 离开地图 ms | 创建 ms | 开战 ms | 图片加载次数 |',
        '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |']
    for i,(x,y) in enumerate(zip(old,new),1):
        fields=[f'{m} → {n}' if j in (2,6) else f'{m:.1f} → {n:.1f}' for j,(m,n) in enumerate(zip(x,y))]
        result.append(f'| {i} | '+' | '.join(fields)+' |')
    return result

def report(a,b,cpu=None):
    if not same_steps(a,b):
        raise ValueError('Inventory, skill fixture, step order or observed scenes differ')
    if cpu and not same_steps(b,cpu):
        raise ValueError('CPU trace is from another scenario')
    old,new=logical_checks(a),logical_checks(b)
    delta=[k for k in sorted(set(old)|set(new)) if old.get(k)!=new.get(k)]
    before,after=counts(a),counts(b)
    lines=['# 再刷一把界面性能对照','',
           f"背包 {a['inventory']} 条，{len(b['visits'])} 个场景，{len(b['rows'])} 个计时步骤。",
           f"超过 50 ms 的回调间隔从 {before[0]} 次变为 {after[0]} 次。超过 100 ms 的间隔从 {before[1]} 次变为 {after[1]} 次。",
           '两轮有差异的检查项为 '+'、'.join(delta) if delta else f"两轮 {len(new)} 组逻辑检查一致。",'',
           '表中时间为步骤内相邻帧回调的最大间隔，含触发操作及后续绘制。差值为新版减去旧版。单轮结果受随机内容、内存回收和系统调度影响。']
    lines+=entry_comparison(a,b)
    if 'loot' in old and 'loot' in new:
        lines+=['','掉落检查排除耗时、绘制频率、动画结束时的可见数量、子精灵分配与缓存统计。']
        bursts=new['loot']['bursts']
        if bursts and all('equipment' in b for b in bursts):
            lines+=['固定种子的对照还检查装备完整数据、随机数调用次数和动画编号。']
        if bursts:
            lines+=['','| 数量与倍速 | 旧入包 ms | 新入包 ms | 旧动画格 | 新动画格 |','| --- | ---: | ---: | ---: | ---: |']
            for x,y in zip(a['checks']['loot']['bursts'],b['checks']['loot']['bursts']):
                lines.append(f"| {y['count']} 件 ×{y['speed']} | {x['gain']:.1f} | {y['gain']:.1f} | {x['cells']} | {y['cells']} |")
    if cpu:
        lines.extend(['','## 多个慢步骤共用的调用栈','',
             '仅使用独立采样轮中最长帧超过 50 ms 的步骤。汇总各步骤最长帧的前六条非空闲调用栈，按采样次数排序。采样次数不等于毫秒。','',
             '| 采样次数 | 涉及步骤数 | 栈顶和调用者 |','| ---: | ---: | --- |'])
        hits=Counter()
        labels={}
        for r in cpu['rows']:
            if r['peak']<=50:continue
            for stack,n in r.get('peakHot',[]):
                key=' ← '.join(stack.split(' ← ')[:2]).replace('|','/')
                hits[key]+=n
                labels.setdefault(key,set()).add(r['label'])
        for k,n in hits.most_common(24):lines.append(f'| {n} | {len(labels[k])} | {k} |')
    lines+=['','## 全部计时步骤','',
            '| 操作 | 旧版 ms | 新版 ms | 差值 ms |','| --- | ---: | ---: | ---: |']
    for x,y in sorted(zip(a['rows'],b['rows']),key=lambda xy:-xy[1]['peak']):
        lines.append(f"| {x['label']} | {x['peak']:.1f} | {y['peak']:.1f} | {y['peak']-x['peak']:+.1f} |")
    return '\n'.join(lines)+'\n',delta

if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('before')
    p.add_argument('after')
    p.add_argument('--cpu',help='profiled run of the same steps')
    p.add_argument('--out',type=Path,required=True)
    a=p.parse_args()
    md,diffs=report(read(a.before),read(a.after),read(a.cpu) if a.cpu else None)
    a.out.write_text(md,encoding='utf8')
    if diffs:raise SystemExit('Different checks: '+str(diffs))
