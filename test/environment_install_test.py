import hashlib
import io
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

if __package__:
    from . import environment_scan_test as scan
else:
    import environment_scan_test as scan


SRC = Path(__file__).resolve().parents[1] / 'src'
worker = dict(__name__='environment_worker', ENV_PROFILES=json.loads((SRC / 'environment-profiles.json').read_text()))
for module in ('sg_source', 'inference_env', 'ninja_inventory', 'tuner', 'l3_site', 'discover', 'environment_scan',
               'ssh_busy', 'environment', 'environment_source', 'environment_install'):
    path = SRC / (module + '.py')
    exec(compile(path.read_bytes(), str(path), 'exec'), worker)


class ManagedEnvironmentTest(unittest.TestCase):
    def setUp(self):
        self.home = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        self.enterContext(patch.dict(os.environ, {'HOME': str(self.home)}))
        self.events = []
        self.enterContext(patch.dict(worker, _env_event=lambda **event: self.events.append(event), _env_in_use=lambda _: False))
        self.enterContext(patch.object(sys, 'platform', 'linux'))
        self.enterContext(patch.object(sys, 'version_info', (3, 12, 16)))
        self.source = self.home / 'original'
        self.commit = scan.EnvironmentInventoryTest.checkout(self, self.source)
        python, _ = scan.EnvironmentInventoryTest.environment(self, 'inference', '0.5.19.dev1+g' + self.commit[:10])
        self.req = dict(base='', mode='source', owner='d' * 32, owned=[], protected=[], python=python,
                        sourcePath=str(self.source), nonce='e' * 64, action='plan', delivery='host', files=[])
        self.addCleanup(os.umask, os.umask(0o077))

    def plan(self):
        result = worker['handle'](self.req)
        self.assertTrue(result['ready'], result['issues'])
        self.req['expected'] = {k: result[k] for k in ('id', 'target', 'commit', 'repo', 'packages', 'sourceReady', 'reuse')}
        self.req['owned'] = [dict(id=result['id'], mode='source', nonce=self.req['nonce'], path=result['target'])]
        return result

    def test_source_reuse_and_only_owned_inactive_removal(self):
        plan = self.plan()
        target = Path(plan['target'])
        self.assertFalse(target.parent.exists())
        self.assertEqual(plan['repo'], str(self.source))
        worker['_env_install'](self.req)
        self.assertEqual(self.events[-1], {'ready': True})
        tree = target / 'source'
        self.assertEqual(worker['_sg_git'](tree, 'rev-parse', 'HEAD'), self.commit)
        self.assertFalse((tree / '.git/objects/info/alternates').exists())
        before = (target / '.ready.json').stat().st_mtime_ns
        self.assertTrue(self.plan()['reuse'])
        worker['_env_install'](self.req)
        self.assertEqual((target / '.ready.json').stat().st_mtime_ns, before)
        request = dict(self.req, action='remove', id=plan['id'], path=str(target))
        for change in ({'protected': [str(tree / 'python')]}, {'path': str(self.source)}, {'owned': []},
                       {'owned': [dict(self.req['owned'][0], nonce='f' * 64)]}):
            with self.subTest(change=change), self.assertRaises(ValueError):
                worker['handle'](dict(request, **change))
        with worker['_env_lock'](target), self.assertRaises(ValueError):
            worker['handle'](request)
        with patch.dict(worker, _env_in_use=lambda _: True), self.assertRaises(ValueError):
            worker['handle'](request)
        self.assertTrue(tree.is_dir())
        self.assertEqual(worker['handle'](request), {'removed': True})
        self.assertFalse(target.exists())
        self.assertTrue((self.source / '.git').exists())
        self.assertTrue(Path(self.req['python']).exists())

    def test_stale_plan_and_redirected_install_root_never_written(self):
        plan = self.plan()
        target = Path(plan['target'])
        self.req['expected']['commit'] = '7' * 40
        with self.assertRaisesRegex(ValueError, '计划'):
            worker['_env_install'](self.req)
        target.parent.symlink_to(self.source, target_is_directory=True)
        with self.assertRaises(ValueError):
            worker['handle'](self.req)
        self.assertFalse(target.exists())

    def test_fresh_plan_refuses_old_driver_old_glibc_and_insufficient_disk(self):
        req = dict(self.req, mode='fresh', lock='b' * 64, python='', sourcePath='', downloadBytes=5 * 1024**3,
                   mirror='tsinghua', runtimeVersion='3.12.16', ninja='1.13.2')
        with patch.dict(worker, query=lambda *_: 'CUDA Version: 12.9'), patch('platform.libc_ver', return_value=('glibc', '2.29')), \
                patch('shutil.disk_usage') as disk:
            disk.return_value.free = 500
            result = worker['handle'](req)
        self.assertFalse(result['ready'])
        for issue in ('CUDA 13', 'glibc', '空间'):
            self.assertIn(issue, ' '.join(result['issues']))
        self.assertIn('pypi.tuna.tsinghua.edu.cn', result['origins'])
        self.assertFalse(Path(result['target']).exists())

    def test_interrupted_ssh_transfer_resumes_and_rejects_tampered_bytes(self):
        data = b'package payload'
        item = dict(file='verified.whl', bytes=len(data), sha256=hashlib.sha256(data).hexdigest())
        def send(content):
            with patch.object(sys, 'stdin', io.TextIOWrapper(io.BytesIO(content))):
                return worker['_env_receive'](self.home, item, 3, True, lambda _: None)
        with self.assertRaisesRegex(ValueError, '中断'):
            send(data[:4])
        path = send(data[4:])
        self.assertEqual(self.events[-1], dict(get=3, offset=4))
        self.assertEqual(path.read_bytes(), data)
        self.assertEqual(send(b''), path)
        path.unlink()
        with self.assertRaisesRegex(ValueError, 'SHA-256'):
            send(b'x' * len(data))
        self.assertFalse(path.exists())
        self.assertFalse((self.home / 'verified.whl.part').exists())

    def test_locked_artifacts_cannot_escape_directory_or_download_allowlist(self):
        lock = json.loads((SRC / 'environment-wheels.json').read_text())
        packages = {item['name']: item['version'] for item in lock}
        self.assertEqual(len(packages), len(lock))
        profile = worker['ENV_PROFILES'][0]
        for key, value in dict(profile['packages'], sglang=profile['version']).items():
            self.assertEqual(packages[key], value)
        for item in lock:
            self.assertRegex(item['file'], r'^[A-Za-z0-9_.+\-]+\.whl$')
            self.assertRegex(item['url'], r'^https://(files\.pythonhosted\.org/packages|pypi\.nvidia\.com/cuda-tile)/')
            self.assertTrue(item['url'].endswith('/' + item['file']))
            self.assertRegex(item['sha256'], '^[a-f0-9]{64}$')
            self.assertGreater(item['bytes'], 0)
