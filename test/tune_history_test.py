import json
import os
from pathlib import Path
import runpy
import tempfile
import unittest


src = Path(__file__).parents[1] / 'src'
runner = runpy.run_path(str(src / 'tuner.py'))
history = runpy.run_path(str(src / 'tune-history.py'), init_globals=runner)


class TuneHistoryTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.workspace = Path(temp.name).resolve()
        self.root = self.workspace / 'tuning'

    def page(self, offset=0):
        return history['handle'](dict(workspace=str(self.workspace), action='list', offset=offset))

    def job(self, index, status='succeeded'):
        folder = self.root / f'{index:032x}'
        folder.mkdir(mode=0o700)
        result = folder / 'result.json'
        result.write_text(json.dumps(dict(id=folder.name, status=status)))
        os.utime(folder, (100, 100))
        return result

    def test_stable_pages_skip_unpublished_jobs_and_links(self):
        self.assertEqual(self.page(), {'jobs': [], 'hasMore': False})
        self.root.mkdir(mode=0o700)
        for number in range(20):
            self.job(number)
        (self.root / ('f' * 32)).mkdir(mode=0o700)
        (self.root / ('e' * 32)).symlink_to(self.root / ('0' * 32))
        self.assertFalse(self.page()['hasMore'])
        self.job(20)
        first, last = self.page(), self.page(20)
        self.assertTrue(first['hasMore'])
        self.assertFalse(last['hasMore'])
        self.assertEqual([job['id'] for job in first['jobs']], [f'{n:032x}' for n in range(20, 0, -1)])
        self.assertEqual([job['id'] for job in last['jobs']], ['0' * 32])
        self.assertEqual(self.page(21), {'jobs': [], 'hasMore': False})

    def test_reports_stopped_worker_without_rewriting_history(self):
        self.root.mkdir(mode=0o700)
        result = self.job(0, 'running')
        self.assertEqual(self.page()['jobs'][0]['status'], 'failed')
        self.assertEqual(json.loads(result.read_text())['status'], 'running')
