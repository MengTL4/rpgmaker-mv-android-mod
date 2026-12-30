"""Join Perfetto and WebView in device time. Pass one or more suite525 prefixes."""
import argparse
from collections import Counter, defaultdict
import json
from pathlib import Path
from statistics import median
from perfetto.trace_processor import TraceProcessor


def quantile(values, p):
    data = sorted(values)
    return round(data[int((len(data)-1)*p)], 2) if data else None


def overlap(start, end, spans):
    # Merge nested GC intervals before summing, including partial-frame work.
    total = 0
    pos = start
    for a, b in spans:
        if a >= end:
            break
        if b > pos:
            total += max(0, min(b, end) - max(a, pos))
            pos = b
    return round(total, 2)


def analyze(prefix, db):
    def query(sql):
        return [tuple(vars(row).values()) for row in db.query(sql)]

    d = json.loads(prefix.with_suffix('.json').read_text(encoding='utf-8-sig'))
    if d.get('errors') or d.get('fatal') or d['missing']:
        raise ValueError('Incomplete suite')
    pipe = d['pipeline']
    marks = query("""SELECT s.name,s.ts,t.utid FROM slice s JOIN thread_track t ON t.id=s.track_id
        WHERE s.name IN ('PA525-begin','PA525-finish') ORDER BY s.ts""")
    if len(marks)!=2 or marks[0][0]!='PA525-begin' or marks[0][2]!=marks[1][2]:
        raise ValueError('Missing game markers or overwritten trace')
    (_, begin, tid), (_, finish, _) = marks
    start, end = pipe['start'], pipe['end']
    drift = abs((finish-begin)/1e6 - (end-start))
    if drift > .5:
        raise ValueError('Clock mismatch')
    def ms(t):
        return (t-begin)/1e6 + start
    stats = dict(query("""SELECT name,SUM(value) FROM stats WHERE value>0 AND
        (severity!='info' OR name IN ('traced_chunks_discarded','traced_buf_bytes_overwritten',
        'ftrace_cpu_overrun','traced_buf_chunks_discarded')) GROUP BY name"""))
    if any(stats.get(k) for k in ('traced_buf_bytes_overwritten','ftrace_cpu_overrun','traced_buf_chunks_discarded')):
        raise ValueError('Lost trace data: '+str(stats))
    spans = defaultdict(list)
    cpu = Counter()
    for t, dur, state, core in query(f"""SELECT ts,dur,state,cpu FROM thread_state
        WHERE utid={tid} AND dur>0 AND ts<{finish} AND ts+dur>{begin} ORDER BY ts"""):
        a, b = max(start, ms(t)), min(end, ms(t+dur))
        spans['queue' if state in ('R','R+') else state].append((a,b))
        if state=='Running':
            cpu[core] += b-a
    if not cpu:
        raise ValueError('Missing WebView scheduling data')
    events = Counter()
    for t, dur, name in query(f"""SELECT s.ts,s.dur,s.name FROM slice s
        JOIN thread_track t ON s.track_id=t.id WHERE t.utid={tid}
        AND s.dur>0 AND s.ts < {finish} AND s.ts+s.dur>{begin}
        AND s.name IN ('MinorGC','MajorGC','V8.GCIncrementalMarking',
            'CommandBufferProxyImpl::WaitForGetOffset','GLES2::ReadPixels') ORDER BY s.ts"""):
        label = 'wait' if 'CommandBuffer' in name else 'read' if 'ReadPixels' in name else 'gc'
        events[name]+=1
        spans[label].append((ms(t),ms(t+dur)))
    gpu = query(f"""SELECT ts,extract_arg(arg_set_id,'busy_time') AS busy,
        extract_arg(arg_set_id,'total_time') AS total FROM ftrace_event WHERE name='kgsl_pwrstats'
        AND ts BETWEEN {begin} AND {finish} ORDER BY ts""")
    total = sum(row[2] for row in gpu)
    busy = sum(row[1] for row in gpu)
    gpu_ms = [(ms(t),used,period) for t,used,period in gpu if period>0]
    def nearby_gpu(a,b):
        # KGSL periods need not coincide with frame boundaries. Use whole
        # samples whose end falls in the selected interval, never impute 0.
        matches=[(u,v) for t,u,v in gpu_ms if a<t<=b]
        if not matches:
            return None
        return round(100*sum(u for u,v in matches)/sum(v for u,v in matches),1)
    rss=query(f"""SELECT c.ts,c.value FROM counter c JOIN process_counter_track p ON p.id=c.track_id
        JOIN thread t ON t.upid=p.upid WHERE t.utid={tid} AND p.name='mem.rss'
        AND c.ts BETWEEN {begin} AND {finish} ORDER BY c.ts""")
    rss_mib=[round(v/1048576,1) for t,v in rss]
    heap=query(f"""SELECT extract_arg(s.arg_set_id,'debug.usedHeapSizeBefore') AS pre,
        extract_arg(s.arg_set_id,'debug.usedHeapSizeAfter') AS post FROM slice s
        JOIN thread_track t ON t.id=s.track_id WHERE t.utid={tid}
        AND s.ts BETWEEN {begin} AND {finish} AND s.name='MajorGC' ORDER BY s.ts""")
    major_heap=[[round(a/1048576,1),round(b/1048576,1)] for a,b in heap if a and b]
    present = query(f"""SELECT sf.ts+sf.dur AS shown, a.jank_type FROM actual_frame_timeline_slice a
        JOIN actual_frame_timeline_slice sf USING(display_frame_token)
        JOIN process p ON sf.upid=p.upid WHERE sf.layer_name IS NULL AND sf.dur>0
        AND p.name='/system/bin/surfaceflinger' AND a.layer_name LIKE '%com.hjgzs.z525/%'
        AND a.present_type!='Dropped Frame' AND sf.ts+sf.dur BETWEEN {begin} AND {finish}
        ORDER BY shown""")
    stamps = sorted(set(t for t,_ in present))
    gaps = [(b-a)/1e6 for a,b in zip(stamps,stamps[1:])]
    if len(gaps)<2:
        raise ValueError('No presentation data')
    frames=pipe['frames']
    if not frames:
        raise ValueError('No instrumented engine callbacks')
    slow=[]
    measured=('Running','queue','gc','wait','read')
    for row in d['rows']:
        a=row['start']
        for i,gap in enumerate(row['gaps']):
            b=a+gap if i+1<len(row['gaps']) else row['end']
            if gap>50:
                group=[f for f in frames if f['t']<b and f['end']>a]
                record=dict(task=row['label'],at=round(a-start,1),gap=gap,
                    sync=round(row['sync'],1) if not i else 0)
                record.update({k:overlap(a,b,spans[k]) for k in measured})
                record.update({k:round(sum(f[k] for f in group),2) for k in
                    ('change','logic','render','uploads','uploadMs','draws')})
                record['stages']=dict(Counter(n for n,t,u in pipe['stages'] if t<b and u>a))
                record['gpuPercent']=nearby_gpu(a,b)
                slow.append(record)
            a=b
    slow.sort(key=lambda r:-r['gap'])
    return dict(name=prefix.name,ms=round(end-start,2),drift=round(drift,4),stats=stats,
        rssRange=[min(rss_mib),max(rss_mib)] if rss_mib else None,majorHeapMiB=major_heap,
        callbacks=len(frames),presented=len(stamps),presentP95=quantile(gaps,.95),
        presentMedian=median(gaps),presentMax=round(max(gaps),1),presentGt50=sum(g>50 for g in gaps),
        jank=dict(Counter(k for t,k in present)),gpuBusy=round(100*busy/total,2) if total else None,
        gpuCoverage=round(total/(1000*(end-start)),3),cpuMs={k:round(v,1) for k,v in sorted(cpu.items())},
        costs={k:overlap(start,end,spans[k]) for k in measured},events=dict(events),
        p95={k:quantile([f[k] for f in frames],.95) for k in ('draws','logic','render','uploadMs')},
        uploadMs=round(sum(f['uploadMs'] for f in frames),2),
        pixelsMP=round(sum(f['pixels'] for f in frames)/1e6,2),
        stages=[[n,round(b-a,1)] for n,a,b in pipe['stages'] if n!='potion'],slow=slow)


def report(r):
    lines=['# R21 起的设备时间线 · '+r['name'],'',
        f"时长 {r['ms']} ms，首尾对时偏差 {r['drift']} ms。游戏回调 {r['callbacks']} 次，"
        f"匹配到显示合成帧 {r['presented']} 个。呈现间隔中位数 {r['presentMedian']:.2f} ms，"
        f"P95 {r['presentP95']} ms，最长 {r['presentMax']} ms，超过 50 ms 共 {r['presentGt50']} 次。",'',
        f"纹理源面积合计 {r['pixelsMP']} 百万像素，上传调用累计 {r['uploadMs']} ms。"
        f"全机 KGSL 采样忙碌率 {r['gpuBusy']}%，计数器覆盖时长与区间之比 {r['gpuCoverage']}。"
        "纹理只计可取得宽高的源面积，不代表总线传输量。",'',
        f"主线程小回收 {r['events'].get('MinorGC',0)} 次、大回收 {r['events'].get('MajorGC',0)} 次。"
        f"两者与增量标记合并去重后 {r['costs']['gc']} ms。",'',
        f"渲染器进程 RSS 采样范围 {r['rssRange']} MiB。各 CPU 核上的主线程执行毫秒数为 "
        +'、'.join(f"CPU {k} 为 {v}" for k,v in r['cpuMs'].items())+'。','',
        '以下是测试步骤内超过 50 ms 的 WebView 回调间隔，按时长排序。单位为毫秒。'
        '执行指渲染器主线程被分配 CPU 的时间，就绪指可运行但等待调度。'
        '更新含绘制前的场景逻辑，切换含场景创建和销毁，操作指测试驱动的同步调用。'
        'GC、命令等待、纹理上传和其他列可能重叠。阶段耗时按相交引擎帧汇总。','',
        '| 操作 | 起点 | 间隔 | 执行 | 就绪 | GC | 命令等待 | 操作耗时 | 切换 | 更新 | 绘制 | 上传 | 事件 |',
        '|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|']
    for row in r['slow']:
        nums=[row[k] for k in ('task','at','gap','Running','queue','gc','wait','sync','change','logic','render','uploadMs')]
        lines.append('| '+' | '.join(map(str,nums))+' | '+'、'.join(f'{k} ×{v}' for k,v in row['stages'].items())+' |')
    lines+=['','Perfetto 诊断计数如下。个别可选事件不可用，事件计数仅代表实际记录到的样本。','',
            '`'+json.dumps(r['stats'])+'`','']
    return '\n'.join(lines)


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('prefix',type=Path,nargs='+')
    for p in parser.parse_args().prefix:
        with TraceProcessor(trace=str(p.with_suffix('.pftrace'))) as processor:
            summary=analyze(p,processor)
        p.with_suffix('.timeline.json').write_text(json.dumps(summary,indent=1),encoding='utf8')
        p.with_suffix('.timeline.md').write_text(report(summary),encoding='utf8')
        print(p.name,summary['pixelsMP'],summary['uploadMs'],summary['gpuBusy'],summary['costs'],
              summary['presentGt50'],len(summary['slow']))
