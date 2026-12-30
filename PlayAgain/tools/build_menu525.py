"""Update only the menu assets of the verified, readable R33 menu build."""
import hashlib, re, os, subprocess, zipfile
from pathlib import Path
GAME = Path(__file__).resolve().parents[1]
ROOT = GAME.parent
OUT = GAME / 'build/perf525'
SRC = OUT / 'R33/再刷一把.apk'
APK = OUT / 'R35/再刷一把_MOD版.apk'
SIGNATURE = re.compile(r'^META-INF/[^/]+\.(RSA|DSA|EC|MF|SF)$', re.I)
def sha(path):
    with path.open('rb') as f:
        return hashlib.file_digest(f, 'sha256').hexdigest()
def build():
    if sha(SRC) != 'e3fe48b3f75a0d57ecbabf7fd881a475f9fb23b833e094e8cfe7bcc56653f8e6':
        raise ValueError('Expected the released R33 menu build')
    APK.parent.mkdir(exist_ok=True)
    edits={'assets/www/mod/'+name: (ROOT/'shared/mod/www/mod'/name).read_bytes()
           for name in ('rmmod.js','rmmod-ui.js','rmmod-ui.css')}
    edits['assets/www/mod/pets525.js']=(GAME/'mod/www/mod/pets525.js').read_bytes()
    with zipfile.ZipFile(SRC) as src:
        index='assets/www/index.html'
        tag=b'<script src="mod/rmmod.js"></script>'
        data=src.read(index)
        assert data.count(tag)==1 and b'pets525.js' not in data
        edits[index]=data.replace(tag,b'<script src="mod/pets525.js"></script>\n'+tag)
        with zipfile.ZipFile(APK,'w',compression=zipfile.ZIP_DEFLATED,compresslevel=1) as z:
            for obj in src.infolist():
                if SIGNATURE.match(obj.filename) or obj.filename in edits:continue
                z.writestr(obj,src.read(obj))
            for name, data in edits.items():z.writestr(name,data)
    key=os.environ.get('RMMOD_KEYSTORE',ROOT/'tools/keystore/rmmod-debug.keystore')
    log=subprocess.run(['java','-jar',ROOT/'tools/uber-apk-signer.jar','-a',APK,'--ksDebug',key,'--overwrite'],
                       stdout=subprocess.PIPE,stderr=subprocess.STDOUT)
    (APK.parent/'sign.log').write_bytes(log.stdout)
    if log.returncode or b'signature verified' not in log.stdout or b'zipalign verified' not in log.stdout:
        raise RuntimeError('Check R35/sign.log')
    with zipfile.ZipFile(SRC) as src,zipfile.ZipFile(APK) as z:
        def names(f):return {n for n in f.namelist() if not SIGNATURE.match(n)}
        assert names(z)==names(src)|set(edits) and len(set(z.namelist()))==len(z.namelist())
        for name in names(z):
            if z.read(name)!=(edits[name] if name in edits else src.read(name)):
                raise ValueError(name)
    print(APK,sha(APK))
if __name__=='__main__':build()
