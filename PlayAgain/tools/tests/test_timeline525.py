"""The timing report should reject non-equivalent inputs."""
import json
import sys
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'perf'))
from timeline_report525 import repeated


class Checks(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name)
        self.a = self.make('a', 50, 51)
        self.b = self.make('b', 40, 110)

    def make(self, name, first, second, **change):
        rows = [dict(label='Menu.open', scene='Scene_Menu', gaps=[g], peak=g)
                for g in (first, second)]
        value = dict(rows=rows, inventory=3279, checks={'gold': 10})
        value.update(change)
        path = self.path / name
        path.write_text(json.dumps(value), encoding='utf8')
        return path

    def test_duplicate_labels_and_threshold(self):
        stats = repeated([self.a,self.b], [self.b,self.a])
        self.assertEqual(stats['rows'][0]['new']['hits'], 0)
        self.assertEqual(stats['rows'][1]['old']['hits'], 2)
        self.assertEqual(stats['rows'][1]['new']['peak'], 80.5)
        self.assertEqual(stats['counts'][0], [[1,0],[1,1]])

    def test_exclude_changed_or_instrumented(self):
        for change in [dict(pipeline={}), dict(profileStartMs=0), dict(canvasStats={}),
                       dict(alignments={}), dict(checks={'gold':11}), dict(inventory=279),
                       dict(errors=['failed']), dict(missing=['shop']), dict(rows=[])]:
            bad = self.make('bad', 30, 31, **change)
            with self.subTest(change=change), self.assertRaises(ValueError):
                repeated([self.a,self.b], [self.b,bad])
        with self.assertRaises(ValueError):
            repeated([self.a], [self.a,self.b])


if __name__ == '__main__':
    unittest.main()
