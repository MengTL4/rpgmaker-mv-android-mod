"""Profile in-memory PlayAgain 5.2.5 UI scenarios. Requires the independent APK at its title."""
import argparse
import bisect
from collections import Counter
from copy import copy
from contextlib import nullcontext
import json
from pathlib import Path
import sys
import time

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[1] / 'tools/debug'))
import cdp
from device525 import connect_game, WrongPage

TASKS = """map
Scene_Menu recipes
Scene_Item
Scene_Skill
Scene_Equip
Scene_Status
Scene_Party shop
Scene_Options
Scene_Save
Scene_Load
Scene_GameEnd
Scene_Name save
Scene_EnemyBook
Scene_ActorBook
Scene_StateBook
Scene_EquipInlayBook
Scene_AchievementBook
Scene_PetSystem
Scene_ActorAttributePlusPoints
Scene_ActorAdvanced
Scene_ChangeClothes
Scene_BAExp
Scene_BATeam
Scene_ActorFerryThroughPlunder
Scene_StarSaveWarehouse
Scene_StarWarehouse
Star_Scene_ActorWarehouse
Scene_HangUpOptions
Star_Scene_AutomaticCombat
Star_Scene_AutomaticCombatSkill
Star_Scene_AutomaticCombatSkills
Star_Scene_AutomaticMedication
Star_Scene_GetHpItems
Star_Scene_GetMpItems
Star_Scene_AutomaticSellWeapon
Star_Scene_ForgetSkill""".split()
EXTRA = 'mod battle trade warehouse craft equipChange useItem upgrade broadcast Scene_Debug Scene_Gameover'.split()

def write(path, value):
    path.write_text(json.dumps(value, ensure_ascii=False, indent=1), encoding='utf8')

def coverage(s, out):
    # Collect this in its own run. Precise coverage changes V8 optimization.
    records=s.call('Profiler.takePreciseCoverage',timeout=90)['result']
    rows=[]
    for script in records:
        if '/www/' not in script['url']: continue
        path=script['url'].split('/www/',1)[1]
        funcs=[f for f in script['functions'] if f['ranges']]
        hits=[f for f in funcs if f['ranges'][0]['count']]
        rows.append(dict(file=path,functions=len(funcs),executed=len(hits),
                         missed=[(f['functionName'],f['ranges'][0]['startOffset']) for f in funcs if not f['ranges'][0]['count']]))
    write(out.with_suffix('.coverage.json'), rows)
    return dict(scripts=len(rows), hit=sum(bool(r['executed']) for r in rows),
                plugins=sorted(set(r['file'] for r in rows if r['executed'] and r['file'].startswith('js/plugins/'))))

def analyze(report, profile, origin):
    # CDP profile timestamps are monotonic microseconds. NavigationStart is monotonic seconds.
    report['profileStartMs'] = (profile['startTime'] - origin * 1000000) / 1000
    nodes = {n['id']: n for n in profile['nodes']}
    parent = {child: n['id'] for n in nodes.values() for child in n.get('children', [])}
    stacks = {}
    def stack(node):
        if node not in stacks:
            path = []
            k = node
            while k:
                f = nodes[k]['callFrame']
                name = f['functionName'] or '<anonymous>'
                url = f['url'].split('/')[-1]
                if url:
                    name += ' (' + url + ':' + str(f['lineNumber']+1) + ')'
                if name not in ('(root)', '(idle)', '(program)', '<anonymous>'):
                    path.append(name)
                k = parent.get(k)
            stacks[node] = ' ← '.join(path[:5])
        return stacks[node]
    rows = report['rows']
    start = [r['start'] for r in rows]
    counters = [Counter() for r in rows]
    worst = [Counter() for r in rows]
    ranges = []
    for row in rows:
        gaps = row['gaps'] or [0]
        gap = max(gaps)
        t = row['start'] + sum(gaps[:gaps.index(gap)])
        ranges.append((t, t+gap))
    tick = profile['startTime'] - origin * 1000000
    for node, delta in zip(profile['samples'], profile['timeDeltas']):
        tick += delta
        t = tick / 1000
        i = bisect.bisect_right(start, t)-1
        if i >= 0 and t <= rows[i]['end'] and stack(node):
            counters[i][stack(node)] += 1
            if ranges[i][0] <= t < ranges[i][1]:
                worst[i][stack(node)] += 1
    for row, total, peak in zip(rows, counters, worst):
        row['samples'] = sum(total.values())
        row['hot'] = total.most_common(6)
        row['peakHot'] = peak.most_common(6)
    if rows and not any(counters):
        raise RuntimeError('CPU sample clock mismatch')

def slow_intervals(report, profile, out):
    # Attribute every slow interval, including those outside the single
    # longest callback. A given function counts once per stack, even if a
    # recursive child is currently running. Time in unrelated rows is ignored.
    nodes = {n['id']: n for n in profile['nodes']}
    parent = {c: n['id'] for n in nodes.values() for c in n.get('children', [])}
    cache = {}
    def stack(node):
        if node not in cache:
            frames = []
            current = node
            while current:
                f = nodes[current]['callFrame']
                name = f['functionName'] or '<anonymous>'
                file = f['url'].split('/')[-1]
                if file:
                    name += f" ({file}:{f['lineNumber'] + 1})"
                if name not in ('(root)', '(idle)', '(program)', '<anonymous>'):
                    frames.append(name)
                current = parent.get(current)
            cache[node] = tuple(dict.fromkeys(frames))
        return cache[node]
    spans = []
    for row in report['rows']:
        start = row['start']
        for index, gap in enumerate(row['gaps']):
            if gap > 50:
                spans.append((start, start+gap, row['label'], index+1, gap, Counter(), Counter()))
            start += gap
    starts = [x[0] for x in spans]
    tick = report['profileStartMs']
    for node, delta in zip(profile['samples'], profile['timeDeltas']):
        tick += delta / 1000
        i = bisect.bisect_right(starts, tick)-1
        if i < 0 or tick >= spans[i][1]:
            continue
        frames = stack(node)
        if frames:
            spans[i][5][frames[0]] += 1
            spans[i][6].update(frames)
    total, inclusive, affected = Counter(), Counter(), Counter()
    for *_, leaf, path in spans:
        total.update(leaf)
        inclusive.update(path)
        affected.update(path.keys())
    lines = ['# 全部超过 50 ms 的回调间隔', '',
             f'共 {len(spans)} 次，其中 {sum(x[4] > 100 for x in spans)} 次超过 100 ms。'
             '样本数来自单独的 CPU 采样轮，不能直接当作耗时。每个调用栈中的同一函数只计一次。'
             '缺少样本的间隔也会列出，可能包含系统等待、资源加载或未采集的工作。', '',
             '| 操作 | 回调序号 | 间隔 ms | 活动样本 | 栈顶样本最多的函数 | 主要调用方 |',
             '| --- | ---: | ---: | ---: | --- | --- |']
    for _, _, label, idx, gap, leaf, path in sorted(spans, key=lambda x: -x[4]):
        top = '、'.join(f'{k} ×{v}' for k, v in leaf.most_common(3))
        plugins = [k for k in path if '.js:' in k and not any(
            t in k for t in ('rpg_', 'pixi.js:', 'entry525.js:', 'rmmod.js:', 'suite525.js:'))]
        targets = '、'.join(f'{k} ×{path[k]}' for k in sorted(plugins, key=path.get, reverse=True)[:3])
        lines.append(f'| {label} | {idx} | {gap:.1f} | {sum(leaf.values())} | '
                     f'{top.replace("|", "/")} | {targets.replace("|", "/")} |')
    lines += ['', '## 按函数汇总', '', '| 函数 | 栈顶样本 | 含子调用的样本 | 涉及间隔 |',
              '| --- | ---: | ---: | ---: |']
    for name, count in inclusive.most_common():
        lines.append(f'| {name.replace("|", "/")} | {total[name]} | {count} | {affected[name]} |')
    out.with_suffix('.slow.md').write_text('\n'.join(lines)+'\n', encoding='utf8')

def summarize(report, out):
    lines = ['# PlayAgain 5.2.5 实机慢帧排序', '',
             f"内存背包 {report['inventory']} 条，完成 {len(report['visits'])} 个不同场景的采样。"
             f"有 {len(report.get('errors',{}))} 组异常。未通过的步骤不能计入覆盖。", '',
             '单位为毫秒。同步耗时只统计触发操作本身，最长间隔含后续异步场景创建、绘制及系统等待。'
             '调用栈按最慢间隔内的非空闲 CPU 样本数排序，采样数不等于耗时。', '',
             '| 操作 | 同步耗时 | 最长间隔 | 超过 50 ms | 主要采样位置 |',
             '| --- | ---: | ---: | ---: | --- |']
    for row in report['rows']:
        row['peak'] = max(row['gaps'] or [0])
    for r in sorted(report['rows'], key=lambda r: -r['peak']):
        hot = r.get('peakHot', [])
        label = r['label'] + (' ⚠' if r.get('error') else '')
        where = hot[0][0].replace('|','/') if hot else ''
        lines.append(f"| {label} | {r.get('sync',0):.1f} | {r['peak']:.1f} | "
                     f"{sum(g>50 for g in r['gaps'])} | {where} |")
    loot=report.get('checks',{}).get('loot')
    if loot and loot.get('bursts'):
        lines+=['','## 固定混合装备掉落','',
                '| 数量 | 倍速 | 入包耗时 ms | 图标 | 动画 | 子精灵 | 武器 / 防具增量 | 动画期间绘制次数/秒 |',
                '| ---: | ---: | ---: | ---: | ---: | ---: | --- | ---: |']
        for b in loot['bursts']:
            lines.append('| '+' | '.join(str(b.get(k,'—')) for k in
                         ['count','speed','gain','icons','animations','cells','added','drawsPerSec'])+' |')
    if loot and 'awards' in loot:
        lines+=['','## 固定掉落实战','',
                f"掉落 {loot.get('events')} 次，发奖 {loot.get('awards')} 次，武器与防具增量 {loot.get('added')}。",
                f"弹出函数各次耗时（毫秒）为 {loot.get('popups')}。"]
    if report.get('errors'):
        lines += ['', '## 未完成的操作', ''] + [f"- {k} {v.splitlines()[0]}" for k,v in report['errors'].items()]
    lines += ['', '## 仍未进入的全局场景', '', '、'.join(report.get('unvisited',[])) or '无']
    out.with_suffix('.md').write_text('\n'.join(lines)+'\n',encoding='utf8')
    write(out.with_suffix('.json'), report)

def collect(s, a):
    def ev(source, timeout=60):
        r = cdp.evaluate(s,source,timeout=timeout)
        if 'exceptionDetails' in r:
            error = r['exceptionDetails']
            raise RuntimeError(error.get('exception',{}).get('description',error['text']))
        return r['result'].get('value')
    def wait(expr):
        for i in range(170):
            try:
                if ev(expr): return
            except WrongPage:
                raise
            except Exception:
                pass
            time.sleep(.2)
        raise RuntimeError('等待场景超时')
    title = """(()=>{
        const scene=window.SceneManager?._scene;
        if(scene?.constructor.name==='Scene_Splash_Screen'){
            scene._splash_data[0]=scene._splash_img.length;
            scene._splash_data[1]=0;scene._splash_sprite.opacity=0;
        }
        return scene?.constructor.name==='Scene_Title' && scene.isActive();
    })()"""
    no_menu = getattr(a, 'no_menu', False)
    if no_menu:
        title = f"""({title}) && !['MOD','__RMMOD_LOADED','__RMMOD_CORE'].some(k=>k in window)
            && !document.querySelector('.rm-panel,script[src*="rmmod"]')
            && window.PA525Simulation?.ready && SceneManager._deltaTime===1/120
            && !!window.PA525Display && !!window.HWGOEA"""
    else:
        title = f"({title}) && !!window.__RMMOD_LOADED"
    if ev("!['Scene_Title','Scene_Splash_Screen',undefined].includes(window.SceneManager?._scene?.constructor?.name)"):
        raise RuntimeError('请先返回独立包标题界面，测试不会退出当前游戏')
    wait(title)
    try:
        scripts=ev("Array.from(document.scripts,s=>s.src.split('/www/').pop()).filter(Boolean)")
        if a.coverage:
            s.call('Profiler.enable')
            s.call('Profiler.startPreciseCoverage',{'callCount':False,'detailed':False})
        if a.inject:
            ev(a.inject.read_text(encoding='utf8')+'\n//# sourceURL='+a.inject.name)
        hooks=ev("({core:PA525Perf.installed.length, extra:window.PA525UI||null, speed:window.__RMMOD_CORE?.reactiveState(c=>c).gamespeed??1})")
        ev("""(raw=>{
            window.__suiteGuard525=true;
            StorageManager.save=()=>true;
            StorageManager.remove=StorageManager.backup=StorageManager.cleanBackup=()=>{};
            ConfigManager.save=()=>{};
            const json=pako.inflate(atob(LZString.decompressFromBase64(raw)),{to:'string'});
            DataManager.createGameObjects();
            DataManager.extractSaveContents(JsonEx.parse(json));
            $gameSystem.setAutosave(false);
            $gameParty.clearHangUpData();
            $gameSystem.onAfterLoad();
            Scene_Load.prototype.reloadMapIfUpdated.call({});
            SceneManager.goto(Scene_Map);
        })("""+json.dumps(a.save.read_text(encoding='utf-8-sig').strip())+')')
        wait("SceneManager._scene instanceof Scene_Map && SceneManager._scene.isActive()")
        time.sleep(2.2)
        if a.extra:
            ev('('+(HERE/'inventory525.js').read_text(encoding='utf8')+')('+str(a.extra)+',()=>{})')
        loadout=ev('('+(HERE/'skills525.js').read_text(encoding='utf8')+')()') if a.skills else None
        scenes = ev("""Object.getOwnPropertyNames(window).filter(k=>
            /^(Star_)?Scene_/.test(k) && window[k]?.prototype instanceof Scene_Base)""")
        src=(HERE/'suite525.js').read_text(encoding='utf8')
        if a.tasks and 'skillCheck' in a.tasks:
            ev('window.skillCheck525=('+ (HERE/'verify_skills525.js').read_text(encoding='utf8')+');true\n//# sourceURL=verify_skills525.js')
        if a.tasks and 'entryCheck' in a.tasks:
            ev('window.entryCheck525=('+ (HERE/'verify_entry525.js').read_text(encoding='utf8')+');true\n//# sourceURL=verify_entry525.js')
        if a.tasks and any(k in ('loot','lootBattle','lootCheck') for k in a.tasks):
            ev('window.loot525=('+ (HERE/'loot525.js').read_text(encoding='utf8')+');true\n//# sourceURL=loot525.js')
        if a.profile:
            s.call('Performance.enable')
            origin=next(m['value'] for m in s.call('Performance.getMetrics')['metrics'] if m['name']=='NavigationStart')
            s.call('Profiler.enable')
            s.call('Profiler.setSamplingInterval',{'interval':750})
            s.call('Profiler.start')
        trace=bool(getattr(a,'trace',False))
        if trace:
            from trace525 import capture
            ev('window.__pipeline525=('+ (HERE/'trace525.js').read_text(encoding='utf8')+');true')
        try:
            options=dict(tasks=a.tasks or TASKS,trace=trace)
            with capture(a.serial,a.out) if trace else nullcontext():
                r=ev('('+src+')('+json.dumps(options)+')\n//# sourceURL=suite525.js',240)
        finally:
            if a.profile:
                profile=s.call('Profiler.stop',timeout=100)['profile']
                a.out.with_suffix('.cpuprofile').write_text(json.dumps(profile),encoding='utf8')
                s.call('Profiler.disable')
                s.call('Performance.disable')
        r['hooks']=hooks
        if loadout:r['loadout']=loadout
        if a.coverage:
            r['coverage']=coverage(s,a.out)
            s.call('Profiler.stopPreciseCoverage')
            s.call('Profiler.disable')
            r['coverage']['notObserved']=sorted(set(k for k in scripts if k.startswith('js/plugins/')) -
                                                 set(r['coverage']['plugins']))
        r['requested']=a.tasks or TASKS
        r['unvisited']=sorted(set(scenes)-set(r['visits']))
        r['missing']=sorted(set(r['requested'])-set(r.get('completed', [])))
        r['heapMiB']=round(s.call('Runtime.getHeapUsage')['usedSize']/1048576,2)
        if a.profile:
            analyze(r,profile,origin)
            slow_intervals(r,profile,a.out)
        summarize(r,a.out)
        print(len(r['visits']),'scenes',len(r['rows']),'steps',r['inventory'],'items',r['hooks'])
        for row in sorted(r['rows'],key=lambda x:-x['peak'])[:10]:
            print(row['label'],row['peak'])
        if r.get('errors') or r['missing'] or r.get('fatal'):
            raise RuntimeError(str(r.get('errors'))[:600]+' missing '+str(r['missing']))
    finally:
        if ev('!!window.__suiteGuard525'):
            s.call('Page.reload')
            time.sleep(.8)
            wait(title)

def matrix(s, args):
    # Separate passes ensure V8 instrumentation cannot skew the timing baseline.
    failed=[]
    for name,count,profile,coverage,extended in [
            ('normal',0,False,False,False),('large',args.extra,False,False,False),
            ('cpu',args.extra,True,False,False),('coverage',0,False,True,True),
            ('loot',args.extra,False,False,False),('lootBattle',args.extra,False,False,False)]:
        job=copy(args)
        job.out=args.out.with_name(args.out.name+'-'+name)
        job.extra,job.profile,job.coverage=count,profile,coverage
        if extended: job.tasks=['map','mod','battle']+TASKS[1:]+EXTRA[2:]
        if name=='loot': job.tasks=['lootMap','loot']
        elif name=='lootBattle': job.tasks=[name]
        try:
            print('Running',name,flush=True)
            collect(s,job)
        except WrongPage:
            raise
        except RuntimeError as err:
            failed.append((name,str(err)))
    if failed:raise RuntimeError(str(failed))

if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('save',type=Path)
    p.add_argument('--serial',required=True)
    p.add_argument('--out',type=Path,required=True,help='output prefix')
    p.add_argument('--extra',type=int,help='extra armor instances (default 3000 for matrix, otherwise 0)')
    p.add_argument('--skills',action='store_true',help='add 160 active and 160 passive skills per actor in memory')
    p.add_argument('--no-menu', action='store_true', help='Run normal game UI checks against the standalone menu-free APK')
    p.add_argument('--port',type=int,default=4867)
    mode=p.add_mutually_exclusive_group()
    mode.add_argument('--trace',action='store_true',help='Record a short, isolated Android Perfetto trace and engine timers')
    mode.add_argument('--profile',action='store_true')
    mode.add_argument('--coverage',action='store_true',help='V8 function coverage, separate from performance timings')
    mode.add_argument('--matrix',action='store_true',help='normal, large inventory, CPU, extended coverage, loot bursts and battle')
    p.add_argument('--tasks',nargs='+',choices=TASKS+EXTRA+['verify','loot','lootBattle','lootCheck','lootMap','entryCheck','skillCheck','saveCheck','compareCheck','tooltipCheck','probe'])
    p.add_argument('--extended',action='store_true',help='include one battle and additional in-memory transactions')
    p.add_argument('--inject',type=Path,help='Optional trusted local JS candidate on the test page')
    args=p.parse_args()
    if args.no_menu and (args.matrix or args.extended or args.inject or
            set(args.tasks or []) & {'mod','battle','loot','lootBattle','lootCheck'}):
        p.error('Use the normal UI tasks for --no-menu and check_perf525.py --no-menu for battles')
    if args.extra is None:args.extra=3000 if args.matrix else 0
    if args.matrix and (args.extended or args.tasks):
        p.error('--matrix selects its own tasks')
    if args.extended:
        if args.tasks:p.error('use either --tasks or --extended')
        args.tasks=['map','mod','battle']+TASKS[1:]+EXTRA[2:]
    if args.extra<0:p.error('--extra must be >= 0')
    args.out.parent.mkdir(parents=True,exist_ok=True)
    cdp.adb_forward(args.port,args.serial,'com.hjgzs.p525' if args.no_menu else 'com.hjgzs.z525')
    try:
        session=connect_game(args.port)
        try:
            if args.matrix:matrix(session,args)
            else:collect(session,args)
        finally:
            session.close()
    finally:
        cdp.adb_cmd(args.serial,'forward','--remove','tcp:%d'%args.port)
