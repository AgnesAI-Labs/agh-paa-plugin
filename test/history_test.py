"""Exercise the private HTTP launcher against the shipped engine and real SQLite files."""
from contextlib import closing, contextmanager
import hashlib
from http.client import HTTPConnection
import json
import os
from pathlib import Path
import runpy
import sqlite3
import subprocess
import sys
import tarfile
import tempfile
import unittest


PLUGIN = Path(__file__).resolve().parents[1]
RUNS = '/v1/paa/runs'


def rid(i):
    return f'20261224-api-{i:024x}'


def save(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    raw = json.dumps(value).encode()
    path.write_bytes(raw)
    return hashlib.sha256(raw).hexdigest()


class HistoryTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.base = Path(temp.name).resolve()
        self.engine = self.base / 'current'
        self.runs = self.base / '旧实验'
        self.data = self.base / 'site/data'
        self.data.mkdir(parents=True)
        with tarfile.open(PLUGIN / 'dist/engine.tar.gz') as image:
            for entry in image:
                if entry.isfile() and entry.name.startswith(('./api/', './delivery/')):
                    image.extract(entry, self.engine, filter='data')
        (self.engine / 'data').symlink_to(self.data, target_is_directory=True)
        self.launcher = '\n'.join((PLUGIN / f'src/{module}.py').read_text(encoding='utf8')
                                  for module in ('host_busy', 'history', 'serve'))

    @contextmanager
    def server(self, archive=True, reference=''):
        env = {key: value for key, value in os.environ.items() if not key.startswith('PAA_')}
        env.update(PAA_ARCHIVE='1' if archive else '0', PAA_RUNS_ROOT=str(self.runs),
                   PAA_RUN_DIR=str(reference), PYTHONUTF8='1', PYTHONDONTWRITEBYTECODE='1')
        command = [sys.executable, '-I', '-B', '-X', 'utf8', '-c', self.launcher]
        with subprocess.Popen(command, cwd=self.engine, env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE) as child:
            try:
                ready = json.load(child.stdout)
                with closing(HTTPConnection('127.0.0.1', ready['port'], timeout=5)) as client:
                    def request(path, status=200, method='GET'):
                        client.request(method, path, headers={'Authorization': 'Bearer ' + ready['token']})
                        response = client.getresponse()
                        body = response.read()
                        self.assertEqual(response.status, status, (path, body[:300]))
                        return json.loads(body) if response.getheader('Content-Type') == 'application/json' else body
                    yield request
            finally:
                child.stdin.close()
                child.wait(timeout=6)

    def run_record(self, index):
        run = self.runs / rid(index)
        save(run / 'state.json', dict(name='实验', cands={}, stages={}))
        save(run / 'site.json', dict(stack=dict(model=dict(name='model'))))
        return run

    def tasks(self, status):
        db = sqlite3.connect(self.data / 'tasks.db')
        self.addCleanup(db.close)
        db.execute('PRAGMA journal_mode=WAL')
        db.executescript(runpy.run_path(str(self.engine / 'api/store.py'))['SCHEMA'])
        payload = json.dumps(dict(run_id=rid(1), auto_capture=True, approval='private', image_ref='image'))
        with db:
            db.executemany('INSERT INTO tasks VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)', [
                (f't_{i:012x}', status, 'queued', 0, 'model', 'tpot', 1, 'image', 10, 1, 1, None, None, payload)
                for i in range(101)])

    def check_pages(self, request):
        first = request(RUNS)
        self.assertTrue(first['hasMore'])
        last = request(RUNS + '?offset=20')
        self.assertNotIn('hasMore', last)
        expected = [rid(2)] + [rid(i) for i in reversed(range(21)) if i != 2]
        self.assertEqual([r['run_id'] for r in first['runs'] + last['runs']], expected)
        self.assertTrue(first['runs'][0]['managed'])
        self.assertEqual(request(RUNS + '?offset=21'), {'runs': []})
        request(RUNS + '?offset=-1', 422)
        tasks = request('/v1/tasks?limit=100')
        self.assertTrue(tasks['hasMore'])
        tail = request('/v1/tasks?limit=100&offset=100')
        self.assertNotIn('hasMore', tail)
        self.assertEqual([row['task_id'] for row in tasks['tasks'] + tail['tasks']],
                         [f't_{i:012x}' for i in range(101)])
        self.assertNotIn('payload', tasks['tasks'][0])
        request('/v1/tasks?limit=101', 422)

    def test_pages_skip_deleted_and_redirected_runs_and_keep_one_configured_reference(self):
        for i in range(22):
            self.run_record(i)
        (self.runs / rid(21) / '.api-deleted').touch()
        (self.runs / rid(99)).symlink_to(self.runs / rid(1), target_is_directory=True)
        self.tasks('queued')  # Deliberately leave committed tasks in the WAL during archive reads.
        with self.server(reference=self.runs / rid(2)) as request:
            self.check_pages(request)
            request(RUNS + '/' + rid(99), 404)
            task = request('/internal/task/t_000000000000')
            self.assertEqual((task['status'], task['run_id'], task['auto_capture']), ('queued', rid(1), True))
            self.assertNotIn('approval', task)
            report = request('/v1/tasks/t_000000000000/report')
            self.assertEqual(report['image_ref'], 'image')
            self.assertNotIn('approval', report)
        with self.server(archive=False, reference=self.runs / rid(2)) as request:
            self.check_pages(request)

    def test_archive_preserves_sealed_delivery_and_automation_without_writing_or_starting_drivers(self):
        run = self.run_record(1)
        candidate = 'LT_SMALL_DENSE'
        delivery = self.engine / 'delivery/official-v0522-lt-small-dense'
        manifest = json.loads((delivery / 'manifest.json').read_bytes())
        source_name = f'cand/{candidate}/sglang-source.json'
        source_hash = save(run / source_name, {'state': manifest['candidate_source']})
        save(run / 'sglang-source.json', {'state': dict(clean=True, commit=manifest['commit'])})
        report_name = f'cand/{candidate}/report.md'
        markdown = b'# Sealed report'
        (run / report_name).write_bytes(markdown)
        stages = dict(S4=dict(evidence={source_name: source_hash}), S5=dict(verdict='pass'),
                      S6=dict(verdict='pass'), S7=dict(evidence={report_name: hashlib.sha256(markdown).hexdigest()}))
        save(run / 'state.json', dict(name='实验', cands={candidate: dict(result='pass', stages=stages)},
                                     stages=dict(S0={}, S1={}, S2={}, S3={})))
        save(run / 'S3/api-screening/summary.json', dict(kernel_count=7, facts=['private']))
        state = dict(mode='autonomous', phase='done', binding='private', logs=['核验通过'],
                     history=[dict(attempt=1, hasDrafts=True)])
        drafts = {'patch.py': 'raise RuntimeError()'}
        with closing(sqlite3.connect(self.data / 'agh-automation.db')) as db, db:
            db.execute('CREATE TABLE automation(run TEXT PRIMARY KEY,state TEXT)')
            db.execute('CREATE TABLE attempt_files(run TEXT,attempt INTEGER,drafts TEXT)')
            db.execute('INSERT INTO automation VALUES(?,?)', (run.name, json.dumps(state)))
            db.execute('INSERT INTO attempt_files VALUES(?,1,?)', (run.name, json.dumps(drafts)))
        self.tasks('queued')

        def snapshot():
            return {path: (path.stat().st_mtime_ns, hashlib.sha256(path.read_bytes()).digest())
                    for root in (self.runs, self.data) for path in root.rglob('*') if path.is_file()}

        before = snapshot()
        url = RUNS + '/' + run.name
        with self.server() as request:
            request(url + '/resume', 405, 'POST')
            request(url, 405, 'DELETE')
            request('/internal/busy', 404)
            request('/v1/models', 404)
            self.assertEqual(request(url)['automation']['logs'], state['logs'])
            detail = request(url + '/report')
            self.assertNotIn('private', json.dumps(detail))
            self.assertNotIn('control', detail)
            self.assertEqual(detail['evidence']['s3_screening'], {'kernel_count': 7})
            self.assertEqual(request(f'/internal/attempt/{run.name}/1')['drafts'], drafts)
            self.assertEqual(request(url + '/s7/report'), markdown)
            self.assertEqual(request(url + '/s7/patch'), (delivery / 'lt-small-dense.patch').read_bytes())
            self.assertEqual(snapshot(), before)
            (run / report_name).write_bytes(b'changed')
            request(url + '/s7/report', 404)
            (run / source_name).write_text('{}')
            request(url + '/s7/patch', 409)

    def test_missing_databases_and_redirected_root(self):
        self.run_record(1)
        actual = self.runs.rename(self.base / 'unrelated')
        self.runs.symlink_to(actual, target_is_directory=True)
        with self.server() as request:
            self.assertEqual(request('/v1/tasks'), {'tasks': []})
            request('/internal/task/t_000000000001', 404)
            request(RUNS, 404)
            request(RUNS + '/' + rid(1), 404)
        self.assertEqual(list(self.data.iterdir()), [])
