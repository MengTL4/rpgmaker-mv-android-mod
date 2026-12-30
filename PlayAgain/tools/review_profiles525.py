"""Rank sampled paths in the 5.2.5 WebView. Aggregate inclusive samples once per stack."""
import argparse
from collections import Counter
import json
from pathlib import Path
import re

PATTERNS = {
    "9.0.1":r'ElementCore.*gainItem|processElementNotetags|perf525-loot.js:36',
    "9.0.2":r'makeItem$|registerNewItem|convertPrefixSuffix|gainIndependentItem',
    "9.0.3":r'AchievementSystem.*gainItem',
    "9.0.4":r'numIndependentItems|Game_Party\.(weapons|armors)$|independentItemSort',
    "9.0.5":r'isElite$',
    "9.1.1":r'createCellSprites|updateAllCellSprites|updateAnimationSprites|updateCellSprite',
    "9.1.2":r'CollapseShatter|setupColShatter|MOG_CollapseEffects',
    "9.1.3":r'ToneChanger|ToneFilter|applyFilter',
    "9.1.4":r'updateTreasureIcons|MOG_TreasurePopup',
    "9.1.5":r'_requestImage',
    "9.2.1":r'iteratePassiveSkill|paramBaseBoost|isEquipWtypeOk|stateResistSet|attackStates',
    "9.2.2":r'typestates|onRespondStateEffects',
    "9.2.3":r'evalDamageFormula|YEP_LifeSteal',
    "9.2.4":r'Cooldown|Warmup',
    "9.2.5":r'YEP_ElementCore|AnimatedSVEnemies|YEP_ItemCore|Star_SkilsShare|AB_EnemyBook|Star_StateBook|DropShield',
    "9.3.1":r'Star_ItemArrangement|Star_ItemTop',
    "9.3.2":r'OnekeyWPSell|doSell',
    "9.3.3":r'AB_EnemyBook',
    "9.3.4":r'drawHMPU|HangUp_Inter',
    "9.3.5":r'ElementCore|Sprite_Animation',
    "9.4.1":r'loadGlobalInfo|isThisGameFile|Window_SaveInfo',
    "9.4.2":r'Star_NewMapXy|Star_Inter\.update',
    "9.4.3":r'checkBossHPnoteTag|Sprite_BossHP\.refreshFace',
    "9.4.4":r'checkWordWrap|textWidthExCheck2|convertExtraEscapeCharacters',
    "9.4.5":r'ElementCore|Sprite_Animation|Window_Message|Game_Interpreter',
    "9.5.1":r'YEP_X_ExtMesPack|convertExtraEscapeCharacters',
    "9.5.2":r'zbxz|PHX_',
    "9.5.3":r'/Pack\.js:',
    "9.5.4":r'Star_SkilsShare',
    "9.5.5":r'toGroup|toLocaleString|BattleVictoryActorSub',
    "10.0.1":r'EnemyBook.*initialize|createEnemyBook',
    "10.0.2":r'Window_Message\.initialize|createSubWindows|createMessageWindow',
    "10.0.3":r'Sprite_ItemHelp|ItemQuality|HelpExtend',
    "10.1.1":r'Bitmap.snap|snapForBattleBackground|snapForHangUp|executeTransitionEffect',
    "10.1.2":r'Bitmap\.blur',
    "10.1.3":r'TRShatter|setupTrasition|loadTRPreData',
    "10.2.1":r'snapForBackground|readPixels',
    "10.2.2":r'texImage2D|texSubImage2D|updateTexture|Texture.upload',
    "10.2.3":r'ImageCache|Bitmap._onLoad|Bitmap._requestImage',
    "10.3.1":r'dsPassiveSkill.*Scene_Battle.start',
    "10.3.2":r'\.skills$|\.addedSkills$|\.allTraits$|\.paramBaseBoost$|\.makeSpeed$',
    "10.3.3":r'SvPngFd|dsPassiveSkill.*Sprite_Actor.updateFrame|perf525-read.js:239',
    "10.4.1":r'textColor|getPixel|Window_BattleSide',
    "10.4.2":r'toLocaleString|toGroup',
    "10.4.3":r'Window_EnemyVisualSelect|createVisualSelectWindow',
}


def profile(path):
    trace=json.loads(path.read_text(encoding='utf-8-sig'))
    nodes={v['id']:v for v in trace['nodes']}
    parents={i:k for k,v in nodes.items() for i in v.get('children',[])}
    counts=Counter(trace['samples'])
    hits=Counter()
    cache={}
    patterns=[(k,re.compile(p)) for k,p in PATTERNS.items()]
    for i,n in counts.items():
        keys=set()
        while i:
            f=nodes[i]['callFrame']
            if i not in cache:
                name='/'+f['url'].split('/')[-1]+':'+str(f['lineNumber']+1)+' '+f['functionName']
                cache[i]={k for k,p in patterns if p.search(name)}
            keys.update(cache[i])
            i=parents.get(i)
        for k in keys:hits[k]+=n
    return hits


if __name__=='__main__':
    cli=argparse.ArgumentParser(description=__doc__)
    cli.add_argument('traces',nargs='+',type=Path)
    cli.add_argument('--out',type=Path,required=True)
    args=cli.parse_args()
    out={}
    for path in args.traces:
        out[path.stem]=profile(path)
    args.out.write_text(json.dumps({k:[v[k] for v in out.values()] for k in PATTERNS},indent=1),encoding='utf8')
