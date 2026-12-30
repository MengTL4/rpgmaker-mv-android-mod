"""Keep the 5.2.5 performance tests on the local Android game page."""
import http.client
import json
import re
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'tools/debug'))
import cdp

GAME = 'file:///android_asset/www/index.html'


class WrongPage(RuntimeError):
    pass


def endpoint(tabs, port):
    hits = [t for t in tabs if t.get('type') == 'page' and t.get('url') == GAME]
    if len(hits) != 1 or not re.fullmatch(r'[A-Za-z0-9_-]+', hits[0].get('id') or ''):
        raise WrongPage('没有唯一匹配的 5.2.5 本地游戏页面')
    # Construct the loopback address instead of trusting a host from JSON.
    return f"ws://127.0.0.1:{port}/devtools/page/{hits[0]['id']}"


class GameSession(cdp.Session):
    def call(self, method, params=None, timeout=30):
        if method in ('Runtime.evaluate', 'Page.reload'):
            frame = super().call('Page.getFrameTree', timeout=5)['frameTree']['frame']
            if frame.get('url') != GAME or frame.get('unreachableUrl'):
                raise WrongPage('游戏页面已改变，停止测试')
            params = dict(params or {})
            if method == 'Runtime.evaluate':
                # A navigation may finish between the two CDP requests.
                # Keep the expression's completion value (including Promises).
                params['expression'] = (
                    'if (location.href !== ' + json.dumps(GAME) +
                    ') throw Error("Game page changed");\n' + params['expression'])
            elif frame.get('loaderId'):
                params['loaderId'] = frame['loaderId']
        return super().call(method, params, timeout)


def connect_game(port):
    # Direct HTTP to the ADB forward only, without proxies or redirects.
    conn = http.client.HTTPConnection('127.0.0.1', port, timeout=5)
    try:
        conn.request('GET', '/json/list')
        res = conn.getresponse()
        if res.status != 200:
            raise WrongPage('无法读取本地游戏的 WebView 列表')
        url = endpoint(json.load(res), port)
    finally:
        conn.close()
    session = GameSession(url)
    try:
        frame = session.call('Page.getFrameTree')['frameTree']['frame']
        if frame.get('url') != GAME or frame.get('unreachableUrl'):
            raise WrongPage('游戏入口不匹配')
        # The benchmark needs local assets only. Scoped to this CDP session.
        session.call('Network.enable')
        session.call('Network.setBlockedURLs', {'urls': ['http://*', 'https://*']})
        return session
    except Exception:
        session.close()
        raise
