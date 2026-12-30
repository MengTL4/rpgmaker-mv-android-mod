"""Prepare a local --inject file for a same-page R18 vs R20 WebView comparison."""
import argparse
import json
from pathlib import Path
from statistics import median


def prepare(www):
    core = (www / 'js/rpg_core.js').read_text(encoding='utf-8')
    snap = core.split('Bitmap.snap = ', 1)[1].split('\n};', 1)[0] + '\n}'
    assert 'extract.canvas(renderTexture)' in snap
    old = (www / 'mod/perf525-save.js').read_text(encoding='utf-8')
    # Bind the old fast paths to a private codec. Reject all fallback runs.
    assert 'const links' in old or 'links=' in old
    old = old[:old.index('    if(!String(original)')] + old[old.index('    const fallback={};'):]
    old = old.replace('PA525Save', '__oldSave525')
    return """
window.__pa525Probe=async({result,raf,check})=>{
    const stage=SceneManager._scene;
    const legacy=Object.create(window.JsonEx);
    (function(JsonEx){
""" + old + """
    })(legacy);
    const codecs=[legacy,JsonEx],captures=[(""" + snap + """),Bitmap.snap];
    const measures=result.paired={snap:[[],[]],encode:[[],[]],decode:[[],[]]};
    const ms=()=>performance.now();
    const sample=(name,i,start)=>measures[name][i].push(+(ms()-start).toFixed(2));
    const initial=PA525Save.fallback,prior=PA525Snap.direct;
    for(let r=0;r<16;r++){
        for(const i of [r%2,1-r%2]){
            await raf();
            const start=ms(),b=captures[i](stage);
            sample('snap',i,start);
            check(b.width===Graphics.width && b.height===Graphics.height,'snapshot dimensions');
        }
    }
    check(PA525Snap.direct-prior===16,'snapshot path disabled');
    // Detach live map/event fields so alternating samples have identical input.
    const graph=legacy.parse(legacy.stringify(DataManager.makeSaveContents()));
    const canonical=legacy.stringify(graph);
    check(canonical===JsonEx.stringify(graph),'raw bytes differ');
    check(legacy.stringify(legacy.parse(canonical))===legacy.stringify(JsonEx.parse(canonical)),
        're-encoded save differs');
    for(let r=0;r<10;r++){
        for(const i of [r%2,1-r%2]){
            await raf();
            const codec=codecs[i],start=ms(),data=codec.stringify(graph);
            sample('encode',i,start);
            check(data.length===canonical.length,'graph length changed');
            await raf();
            const t=ms(),copy=codec.parse(data);
            sample('decode',i,t);
            check(copy.armors.length===graph.armors.length && copy.party instanceof Game_Party,
                'invalid deserialization');
        }
    }
    check(!__oldSave525.fallback && __oldSave525.encoded>=10 && __oldSave525.decoded>=10 &&
        PA525Save.fallback===initial,'codec fallback');
    check(SceneManager._scene===stage,'map changed');
    result.checks.paired={chars:canonical.length,old:__oldSave525,live:PA525Save};
};
"""


def summarize(path):
    data = json.loads(path.read_text(encoding='utf-8-sig'))
    if data.get('errors') or data.get('fatal') or not data['checks'].get('paired'):
        raise ValueError(data.get('errors', 'Incomplete pair test'))
    for name, (old, new) in data['paired'].items():
        assert len(old) == len(new) and len(new) >= 10
        faster = sum(b < a for a, b in zip(old, new))
        print(f'{name} R18 {median(old):.2f} ms, installed {median(new):.2f} ms, faster {faster}/{len(new)}')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--r18', type=Path)
    parser.add_argument('--out', type=Path)
    parser.add_argument('--report', type=Path)
    args = parser.parse_args()
    if args.report:
        summarize(args.report)
    elif args.r18 and args.out:
        args.out.write_text(prepare(args.r18), encoding='utf-8')
    else:
        parser.error('Provide --r18 and --out, or --report')
