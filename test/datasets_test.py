import base64
import hashlib
import json
import os
from pathlib import Path
import stat
import tempfile
import unittest


PLUGIN = Path(__file__).resolve().parents[1]
GSM = PLUGIN / 'assets/gsm8k'
runner = {'__name__': 'datasets_tests'}
for module in ('sg_source', 'inference_env', 'tuner', 'datasets'):
    path = PLUGIN / 'src' / (module + '.py')
    exec(compile(path.read_bytes(), str(path), 'exec'), runner)


def canonical(rows):
    return json.dumps(rows, ensure_ascii=False, separators=(',', ':')).encode()


def deployment(data, plan=b''):
    return dict(datasetId=hashlib.sha256(data).hexdigest(), payload=base64.b64encode(data).decode(),
                plan=base64.b64encode(plan).decode())


class DatasetTests(unittest.TestCase):
    def setUp(self):
        self.workspace = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        self.root = self.workspace / 'datasets'
        self.rows = [{'prompt': '  客户咨询\n请问何时到货？  '}, {'messages': [
            {'role': 'system', 'content': '只回答业务问题。'}, {'role': 'user', 'content': '订单 42'},
            {'role': 'assistant', 'content': '已发货'}, {'role': 'user', 'content': '到哪了？'}]}]
        self.request = deployment(canonical(self.rows))
        self.ident = self.request['datasetId']
        self.folder = self.root / self.ident
        self.tasks = self.folder / 'full-tasks.json'

    def call(self, action, **kwargs):
        return runner['handle'](dict(datasets=True, workspace=str(self.workspace), action=action, **kwargs))

    def read(self, ident, limit=1):
        return runner['dataset_rows'](self.workspace, ident, limit)

    def test_status_is_read_only_and_never_lists_unrequested_data(self):
        self.assertEqual(self.call('status', ids=[self.ident]), {'ids': []})
        with self.assertRaisesRegex(runner['_Problem'], '同步'):
            self.read(self.ident)
        self.assertFalse(self.root.exists())
        self.call('deploy', **self.request)
        other = deployment(b'[{"prompt":"private"}]')
        self.call('deploy', **other)
        self.assertEqual(self.call('status', ids=['0' * 64, self.ident, self.ident]), {'ids': [self.ident]})
        self.assertEqual(self.call('status', ids=[]), {'ids': []})
        for invalid in ('../' + self.ident, self.ident.upper(), self.ident + '\n', '', None, {}):
            with self.subTest(invalid=invalid):
                with self.assertRaises(runner['_Problem']):
                    self.call('status', ids=[invalid])
                with self.assertRaises(runner['_Problem']):
                    self.call('deploy', **dict(self.request, datasetId=invalid))
                with self.assertRaises(runner['_Problem']):
                    self.read(invalid)

    def test_duplicate_deploy_reuses_private_files_and_replay_preserves_text_and_order(self):
        self.assertEqual(self.call('deploy', **self.request), dict(id=self.ident, reused=False))
        before = self.tasks.stat()
        self.assertEqual(stat.S_IMODE(before.st_mode), 0o600)
        for directory in (self.root, self.folder):
            self.assertEqual(stat.S_IMODE(directory.stat().st_mode), 0o700)
        self.assertEqual(list(self.folder.iterdir()), [self.tasks])
        self.assertEqual(self.tasks.read_bytes(), canonical(self.rows))
        self.assertEqual(self.call('deploy', **self.request), dict(id=self.ident, reused=True))
        after = self.tasks.stat()
        self.assertEqual((before.st_ino, before.st_ctime_ns), (after.st_ino, after.st_ctime_ns))
        self.assertEqual(self.read(self.ident), self.rows[:1])
        self.assertEqual(self.read(self.ident, 2), self.rows)
        for limit in (0, -1, 3, True, 1.0, '1', None):
            with self.subTest(limit=limit), self.assertRaises(runner['_Problem']):
                self.read(self.ident, limit)

    def test_builtin_requires_original_bytes_and_replays_only_question_plus_suffix(self):
        tasks = (GSM / 'full-tasks.json').read_bytes()
        plan = (GSM / 'plan.json').read_bytes()
        request = deployment(tasks, plan)
        ident = request['datasetId']
        for incorrect in (deployment(tasks), deployment(tasks, plan + b' '),
                          dict(deployment(tasks + b' ', plan), datasetId=ident), deployment(tasks + b' ', plan)):
            with self.assertRaises(runner['_Problem']):
                self.call('deploy', **incorrect)
        self.assertFalse(self.root.exists())
        self.call('deploy', **request)
        self.assertEqual((self.root / ident / 'full-tasks.json').read_bytes(), tasks)
        protocol = self.root / ident / 'plan.json'
        self.assertEqual(protocol.read_bytes(), plan)
        self.assertEqual(self.call('status', ids=[ident]), {'ids': [ident]})
        questions = json.loads(tasks)
        suffix = json.loads(plan)['prompt_suffix']
        prompts = self.read(ident, 1319)
        self.assertEqual(prompts[0], {'prompt': questions[0]['question'] + suffix})
        self.assertEqual(prompts[-1], {'prompt': questions[-1]['question'] + suffix})
        with self.assertRaises(runner['_Problem']):
            self.read(ident, 1320)
        protocol.write_bytes(plan + b' ')
        self.assertEqual(self.call('status', ids=[ident]), {'ids': []})
        with self.assertRaises(runner['_Problem']):
            self.read(ident)
        with self.assertRaises(runner['_Problem']):
            self.call('deploy', **request)
        self.assertEqual(protocol.read_bytes(), plan + b' ')

    def test_rejects_malformed_rows_even_when_hash_matches_and_bad_row_is_last(self):
        invalid = [None, 42, {}, {'prompt': False}, {'prompt': '\t\n\ufeff'}, {'prompt': 'x\0y'},
                   {'prompt': 'ok', 'opaque': True}, {'prompt': 'ok', 'messages': []}, {'messages': []},
                   {'messages': [{'role': 'assistant', 'content': 'answer'}]},
                   {'messages': [{'role': 'user', 'content': ' '}]},
                   {'messages': [{'role': 'user', 'content': 5}]},
                   {'messages': [{'role': 'user', 'content': 'ok', 'code': 'not data'}]},
                   {'messages': [{'role': 'tool', 'content': 'x'}, {'role': 'user', 'content': 'ok'}]}]
        for row in invalid:
            with self.subTest(row=row), self.assertRaisesRegex(runner['_Problem'], '第 3 条'):
                self.call('deploy', **deployment(canonical([*self.rows, row])))
        for data in (b'[]', b'{}', b'\xff', b'[{"prompt":"a","prompt":"b"}]',
                     b'[{"prompt":"\\ud800"}]', canonical(self.rows) + b'\n', b'[' * 2000):
            with self.subTest(data=data), self.assertRaises(runner['_Problem']):
                self.call('deploy', **deployment(data))
        self.assertFalse(self.root.exists())

    def test_count_and_size_limits_and_duplicate_prompts(self):
        row = {'prompt': 'repeat'}
        request = deployment(canonical([row] * 10000))
        self.call('deploy', **request)
        self.assertEqual(self.read(request['datasetId'], 10000), [row] * 10000)
        with self.assertRaisesRegex(runner['_Problem'], '10000'):
            self.call('deploy', **deployment(canonical([row] * 10001)))
        # A one-byte overrun may still fit the same padded base64 envelope.
        with self.assertRaisesRegex(runner['_Problem'], '大小'):
            self.call('deploy', **dict(self.request, payload='A' * (4 * ((8 * 1024 * 1024 + 2) // 3))))
        with self.tasks_for(request).open('r+b') as stream:
            stream.truncate(8 * 1024 * 1024 + 1)
        self.assertEqual(self.call('status', ids=[request['datasetId']]), {'ids': []})

    def tasks_for(self, request):
        return self.root / request['datasetId'] / 'full-tasks.json'

    def test_invalid_redeployment_never_replaces_or_discloses_data(self):
        self.call('deploy', **self.request)
        for change in (dict(payload='AA!'), dict(payload=''), dict(payload=deployment(b'private')['payload']),
                       dict(plan='e30=')):
            with self.subTest(change=change), self.assertRaises(runner['_Problem']):
                self.call('deploy', **dict(self.request, **change))
        self.assertEqual(self.tasks.read_bytes(), canonical(self.rows))
        other = deployment(b'[{"prompt":"second"}]')
        self.call('deploy', **other)
        self.tasks.write_bytes(b'[{"prompt":"private changed data"}]')
        self.assertEqual(self.call('status', ids=[self.ident, other['datasetId']]), {'ids': [other['datasetId']]})
        with self.assertRaises(runner['_Problem']) as failed:
            self.read(self.ident)
        self.assertNotIn('private', str(failed.exception))
        self.assertNotIn(str(self.workspace), str(failed.exception))
        with self.assertRaises(runner['_Problem']):
            self.call('deploy', **self.request)
        self.assertEqual(self.tasks.read_bytes(), b'[{"prompt":"private changed data"}]')
        self.tasks.unlink()
        with self.assertRaises(runner['_Problem']):
            self.call('deploy', **self.request)
        self.assertFalse(self.tasks.exists())

    def test_rejects_extra_files_links_nonregular_files_and_permissions(self):
        self.call('deploy', **self.request)

        def blocked():
            with self.assertRaises(runner['_Problem']):
                self.read(self.ident)
            with self.assertRaises(runner['_Problem']):
                self.call('deploy', **self.request)

        extra = self.folder / 'grading.py'
        extra.write_text('raise RuntimeError()')
        blocked()
        extra.unlink()
        self.tasks.chmod(0o644)
        blocked()
        self.tasks.chmod(0o600)
        outside = self.workspace / 'outside'
        outside.hardlink_to(self.tasks)
        blocked()
        outside.unlink()
        self.tasks.rename(outside)
        self.tasks.symlink_to(outside)
        blocked()
        self.tasks.unlink()
        os.mkfifo(self.tasks, mode=0o600)
        blocked()
        self.tasks.unlink()
        outside.rename(self.tasks)
        for directory in (self.folder, self.root):
            directory.chmod(0o755)
            blocked()
            directory.chmod(0o700)
            directory.rename(outside)
            directory.symlink_to(outside, target_is_directory=True)
            blocked()
            directory.unlink()
            outside.rename(directory)
        self.assertEqual(self.read(self.ident, 2), self.rows)
