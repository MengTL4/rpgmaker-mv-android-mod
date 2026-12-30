"""Offline tests. Do not open a browser or contact a device."""
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'perf'))
import device525 as d


class TestDevice525(unittest.TestCase):
    def test_target(self):
        page = dict(url=d.GAME, id='ABC123', type='page', title=d.GAME,
                    webSocketDebuggerUrl='ws://example.invalid/ignored')
        self.assertEqual(d.endpoint([page], 4871), 'ws://127.0.0.1:4871/devtools/page/ABC123')
        for group in ([], [page, page], [dict(page, type='worker')], [dict(page, id='../foreign')],
                      [dict(page, url='https://example.invalid/android_asset/www/index.html')],
                      [dict(page, url=d.GAME+'?redirect')]):
            with self.assertRaises(d.WrongPage):
                d.endpoint(group, 4871)

    def test_navigation(self):
        page = {'url': d.GAME, 'loaderId': 'old'}
        session = object.__new__(d.GameSession)
        with patch.object(d.cdp.Session, 'call', return_value={'frameTree': {'frame': page}}) as send:
            d.cdp.evaluate(session, 'Promise.resolve(42)')
            expr = send.call_args.args[1]['expression']
            self.assertIn(d.GAME, expr)
            self.assertTrue(expr.endswith('Promise.resolve(42)'))
            session.call('Page.reload')
            self.assertEqual(send.call_args.args[1]['loaderId'], 'old')
            for url in ['about:blank', 'https://example.invalid/', 'file:///other/index.html']:
                page['url'] = url
                for method in ('Runtime.evaluate', 'Page.reload'):
                    send.reset_mock()
                    with self.assertRaises(d.WrongPage):
                        session.call(method, {'expression': 'forbidden()'})
                    send.assert_called_once_with('Page.getFrameTree', timeout=5)


if __name__ == '__main__':
    unittest.main()
