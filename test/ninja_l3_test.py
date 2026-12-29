import os
from pathlib import Path
import shlex
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch


PLUGIN = Path(__file__).resolve().parents[1]
runner = {'__name__': 'ninja_l3_tests'}
for module in ('sg_source', 'inference_env', 'tuner', 'datasets', 'l3_site', 'l3_job'):
    path = PLUGIN / 'src' / (module + '.py')
    exec(compile(path.read_bytes(), str(path), 'exec'), runner)


class NinjaPreflightTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        self.workspace = self.root / 'workspace'
        self.workspace.mkdir(mode=0o700)
        self.system = self.root / 'system'
        self.system.mkdir()
        self.marker = self.root / 'executed'
        self.venv = self.root / 'trusted venv'
        self.ninja = self.venv / 'bin/ninja'
        self.ninja.parent.mkdir(parents=True)
        python = self.ninja.with_name('python')
        python.symlink_to(self.system / 'python3')
        python.write_bytes(b'\x7fELF')
        python.chmod(0o700)
        (self.venv / 'pyvenv.cfg').write_text('version = 3.12.7\n')
        packages = self.venv / 'lib/python3.12/site-packages'
        for name in ('torch', 'numpy', 'transformers'):
            package = packages / name
            package.mkdir(parents=True)
            (package / '__init__.py').write_text('raise RuntimeError()')
            dist = packages / f'{name}-2.0.dist-info'
            dist.mkdir()
            (dist / 'METADATA').write_text(f'Name: {name}\nVersion: 2.0\n')
        (packages / 'torch/version.py').write_text("cuda = '12.8'\n")
        nsys = self.system / 'nsys'
        self.script(nsys, 'exit 1')
        release = 'a' * 64
        self.engine = self.workspace / 'releases' / release / 'engine'
        self.req = dict(action='check', release=release, workspace=str(self.workspace), python=str(python),
                        model=str(self.root / 'model'), nsys=str(nsys), port=30030, gpus='0', runs=str(self.root / 'runs'),
                        driver=str(self.engine / 'drivers/source-override-code/bin/run.py'))
        # Isolate GPU, checkout and model requirements; keep the actual venv and command checks.
        tools = dict(allocated_site=lambda site, *args: site, check_group_memory=lambda *args: None)
        profile = dict(uuids=['gpu'], model='H100', sm='SM90')
        self.enterContext(patch.dict(runner, _SYSTEM_PATH=str(self.system),
                                     sys=SimpleNamespace(platform='linux', version_info=(3, 12)),
                                     l3_model_tools=lambda engine: tools,
                                     _site_sglang=lambda *args: dict(path='/sglang', commit=runner['_SITE_REV']),
                                     _site_dependencies=lambda *_: True,
                                     _site_resources=lambda *args: [0], _site_devices=lambda *args: ([], profile),
                                     _site_model=lambda *args: (dict(python=str(python), server=dict(args=[]),
                                                                    stack=dict(model=dict(quant='FP16'), versions={})), 1, 4),
                                     _site_gsm=lambda *args: dict(tasks='gsm')))

    def script(self, path, body):
        path.write_text(f'#!/bin/sh\n{body}\n')
        path.chmod(0o700)

    def check(self, ok):
        report = runner['l3_handle'](self.req)
        self.assertEqual(report['ready'], ok, report)
        self.assertEqual(bool(report['planHash']), ok)
        row = next(c for c in report['checks'] if c['label'] == 'ninja')
        self.assertEqual(row['ok'], ok, row)
        return row['detail'], report['planHash']

    def test_check_probes_only_selected_bin_without_inheriting_secrets_and_start_binds_identity(self):
        self.script(self.system / 'ninja', 'echo 1.8.0')
        marker = shlex.quote(str(self.marker))
        search = shlex.quote(f'{self.venv}/bin:{self.system}')
        self.script(self.ninja, f'''[ "$#" = 1 ] && [ "$1" = --version ] || exit 1
[ "$PATH" = {search} ] && [ -z "$PRIVATE_VALUE$PYTHONPATH" ] || exit 2
echo checked >> {marker}
echo 1.12.1.git.kitware.jobserver-1''')
        with patch.dict(os.environ, PRIVATE_VALUE='private', PYTHONPATH=str(self.root), PATH=str(self.system)):
            detail, digest = self.check(True)
        self.assertIn(str(self.ninja), detail)
        self.assertIn('1.12.1.git.kitware.jobserver-1', detail)
        start = dict(self.req, action='start', planHash=digest)
        for _ in range(2):
            self.assertEqual(runner['_l3_plan'](start, self.engine)['planHash'], digest)
        self.assertEqual(runner['l3_handle'](dict(self.req, action='status')), {'status': 'idle'})
        self.assertEqual(self.marker.read_text(), 'checked\n')
        self.ninja.unlink()
        self.script(self.ninja, f'echo changed >> {marker}\necho 1.12.1.git.kitware.jobserver-1')
        with self.assertRaisesRegex(ValueError, '已经变化'):
            runner['l3_handle'](start)
        self.assertEqual(self.marker.read_text(), 'checked\n')

    def test_switching_commits_invalidates_approval_and_relabels_framework(self):
        self.script(self.ninja, 'echo 1.12.0')
        plan = runner['l3_plan'](self.req, self.engine)
        self.assertTrue(plan['preview']['sourceOfficial'])
        nightly = '783af667fbfac46de4c3e914122e7f8daf0cb23d'
        with patch.dict(runner, _site_sglang=lambda *_: dict(path='/sglang', commit=nightly)):
            updated = runner['l3_plan'](self.req, self.engine)
            self.assertFalse(updated['preview']['sourceOfficial'])
            self.assertEqual(updated['preview']['sourceCommit'], nightly)
            self.assertIn(nightly, updated['site']['stack']['framework']['version'])
            with self.assertRaisesRegex(ValueError, '已经变化'):
                runner['_l3_plan'](dict(self.req, action='start', planHash=plan['planHash']), self.engine)

    def test_activate_and_reuse_reject_version_drift_but_respect_old_precision(self):
        versions = runner['_site_python'](self.req, ())
        site = dict(sglang=dict(commit=runner['_SITE_REV']), stack=dict(versions=versions))
        verify = runner['_site_verify_versions']
        req = dict(self.req, action='verify')
        versions['python'] = '3.12'
        verify(req, (), site)
        with self.assertRaisesRegex(ValueError, '依赖版本'):
            verify(dict(req, action='activate'), (), site)
        versions['python'] = '3.12.7'
        versions['sglang_kernel'] = '0.4.9'
        for action in ('activate', 'verify'):
            with self.assertRaisesRegex(ValueError, '依赖版本'):
                verify(dict(req, action=action), (), site)

    def test_missing_denied_and_system_path_fallback(self):
        detail, _ = self.check(False)
        self.assertIn(str(self.ninja), detail)
        self.assertIn('安装', detail)
        self.script(self.ninja, 'echo 1.9.0')
        self.ninja.chmod(0o600)
        detail, _ = self.check(False)
        self.assertIn(str(self.ninja), detail)
        self.assertIn('执行权限', detail)
        self.script(self.system / 'ninja', 'echo 1.11.1')
        detail, _ = self.check(True)
        self.assertIn(str(self.system / 'ninja'), detail)
        self.assertIn('1.11.1', detail)

    def test_invalid_environment_or_redirected_executable_never_runs(self):
        command = f'echo bad > {shlex.quote(str(self.marker))}\necho 1.12.0'
        self.script(self.workspace / 'ninja', command)
        self.ninja.symlink_to(self.workspace / 'ninja')
        detail, _ = self.check(False)
        self.assertIn(str(self.ninja), detail)
        self.ninja.unlink()
        self.script(self.ninja, command)
        (self.venv / 'pyvenv.cfg').unlink()
        self.assertFalse(runner['l3_handle'](self.req)['ready'])
        self.assertFalse(self.marker.exists())

    def test_rejects_failed_malformed_or_unbounded_probe_without_echoing_output(self):
        for body, reason in (('echo private >&2; echo 1.11.0; exit 1', '失败'),
                             ('echo 1.11.0; echo private', '有效版本'),
                             ("printf '1.11.%0200d' 0", '过长'),
                             ('exec 1>&-; exec /bin/sleep 10', '超时')):
            with self.subTest(body=body):
                self.script(self.ninja, body)
                detail, _ = self.check(False)
                self.assertIn(str(self.ninja), detail)
                self.assertIn(reason, detail)
                self.assertIn('安装', detail)
                self.assertNotIn('private', detail.replace(str(self.ninja), ''))
