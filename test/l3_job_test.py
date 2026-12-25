import json
import os
from pathlib import Path
import sys
import tempfile
import unittest


PLUGIN = Path(__file__).resolve().parents[1]
MODULES = ('sg_source.py', 'inference_env.py', 'tuner.py', 'datasets.py', 'l3_site.py', 'l3_smoke.py', 'l3_job.py')
RUNNER = {}
exec('\n'.join((PLUGIN / 'src' / name).read_text() for name in MODULES), RUNNER)


class JobTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.workspace = Path(temp.name).resolve()
        release = 'a' * 64
        self.root = self.workspace / 'bootstrap' / release
        driver = self.workspace / 'releases' / release / 'engine/drivers/source-override-code/bin/run.py'
        self.req = dict(l3=True, workspace=str(self.workspace), release=release, driver=str(driver),
                        binding='b' * 64, id='c' * 32, seal='d' * 64)

    def handle(self, action, **kwargs):
        return RUNNER['handle'](dict(self.req, action=action, **kwargs))

    def create(self, status):
        job = self.root / self.req['id']
        for directory in (self.root.parent, self.root, job):
            directory.mkdir(mode=0o700)
        RUNNER['_save'](self.root, {'id': job.name})
        RUNNER['_save'](job, dict(status=status, id=job.name, binding=self.req['binding'], seal=self.req['seal'],
                                  site=str(job / 'site.json'), reference=str(job / '20261231-reference')))
        return job

    def test_status_is_read_only_and_a_crashed_worker_does_not_poll_forever(self):
        self.assertEqual(self.handle('status'), {'status': 'idle'})
        self.assertFalse(self.root.parent.exists())
        job = self.create('running')
        with RUNNER['_l3_lock'](job):
            self.assertEqual(self.handle('status')['status'], 'running')
            with self.assertRaisesRegex(ValueError, 'S0 状态'):
                self.handle('activate')
        self.assertEqual(self.handle('status')['status'], 'failed')
        self.assertEqual(json.loads((job / 'result.json').read_bytes())['status'], 'running')

    def test_rejects_swapped_folder_and_stale_review_before_registering(self):
        job = self.create('review')
        for changed in [dict(id='0' * 32), dict(seal='f' * 64), dict(binding='1' * 64)]:
            with self.subTest(changed=changed), self.assertRaisesRegex(ValueError, 'S0 状态'):
                self.handle('activate', **changed)
        self.assertEqual(self.handle('status', binding='0' * 64)['status'], 'failed')
        (job / '20261231-reference').symlink_to(self.workspace, target_is_directory=True)
        with self.assertRaisesRegex(ValueError, '站点模板'):
            self.handle('activate')
        self.assertEqual(self.handle('status')['status'], 'review')
        self.assertFalse((job / 'worker.log').exists())

    def test_rejects_cross_workspace_record_and_tampered_active_reference(self):
        job = self.create('sealed')
        (job / '20261231-reference').mkdir()
        RUNNER['_save'](self.root, {'id': '../' + job.name})
        with self.assertRaisesRegex(ValueError, '工作区初始化记录无效'):
            self.handle('status')
        # Deep requests must check the saved ID even when the latest pointer changed.
        with self.assertRaisesRegex(ValueError, r'S0 校验失败：state\.json'):
            self.handle('verify')

    def test_smoke_child_uses_selected_venv_even_with_a_system_ninja(self):
        job = self.create('running')
        python = job / 'inference venv/bin/python'
        python.parent.mkdir(parents=True)
        python.symlink_to(sys.executable)
        system = job / 'system'
        system.mkdir()
        for folder, version in ((system, '1.8'), (python.parent, '1.12')):
            ninja = folder / 'ninja'
            ninja.write_text(f'#!/bin/sh\necho {version}\n')
            ninja.chmod(0o700)
        program = job / 'drive.py'
        program.write_text('import subprocess; subprocess.run(["ninja", "--version"], check=True)')
        execute = RUNNER['_l3_executor'](job, str(python))
        previous = RUNNER['_SYSTEM_PATH']
        try:
            RUNNER['_SYSTEM_PATH'] = str(system)
            execute([python, program, 'smoke'], cwd=job, timeout=3)
            execute([sys.executable, program, 'launch-confirm'], cwd=job, timeout=3)
        finally:
            RUNNER['_SYSTEM_PATH'] = previous
        self.assertEqual((job / 'worker.log').read_text().splitlines(), ['1.12', '1.8'])

    def test_tool_errors_do_not_send_remote_output_to_the_client(self):
        job = self.create('running')
        execute = RUNNER['_l3_executor'](job, sys.executable)
        program = job / 'failure.py'
        program.write_text('import sys; print("private output", file=sys.stderr); sys.exit(5)')
        with self.assertRaisesRegex(ValueError, 'failure.py') as failure:
            execute([sys.executable, '-I', '-B', program], cwd=job, timeout=3)
        self.assertNotIn('private output', str(failure.exception))
        self.assertIn('private output', (job / 'worker.log').read_text())
        self.assertFalse(os.stat(job / 'worker.log').st_mode & 0o077)
