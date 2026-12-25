"""Run the installed host's real standalone worker launcher without a GPU."""
from contextlib import redirect_stdout
import fcntl
import hashlib
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path.cwd()))
from api.run_control import CONTROL, LAUNCH
from api.paa import S0_WORKER, S1_WORKER, S4_WORKER, S5_API_WORKER, S6_WORKER
from api.paa_s5 import S5_PROGRESS
from api.paa_s67 import S67_PROGRESS, START_S6


class StagePath(unittest.TestCase):
    def test_frozen_interpreter_wins_over_ssh_path(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory(prefix='PAA stage ')))
        python = root / 'serving/bin/python'
        python.parent.mkdir(parents=True)
        python.symlink_to(sys.executable)
        ninja = python.with_name('ninja')
        ninja.write_text('#!/bin/sh\necho 1.13.1-venv\n')
        ninja.chmod(0o700)
        run = root / ('20261212-api-' + '1' * 24)
        run.mkdir()
        site = run / 'site.json'
        site.write_text(json.dumps({'python': str(python)}))
        (run / 'state.json').write_text(json.dumps({'site_sha256': hashlib.sha256(site.read_bytes()).hexdigest()}))
        ns = {}
        exec(LAUNCH, ns)
        code = '''import os, subprocess, sys
assert os.environ['PAA_JOB_TOKEN']
subprocess.run([sys.argv[2], '-c', 'import subprocess; subprocess.run(["ninja", "--version"], check=True)'], check=True)
'''
        argv = [sys.executable, '-u', '-c', code, str(run), str(python)]
        for stage in ('S0', 'S1', 'S2', 'S4', 'S5', 'S6'):
            with self.subTest(stage=stage), ns['launch_stage'](stage, argv, stdout=subprocess.PIPE) as worker:
                out, _ = worker.communicate(timeout=5)
                self.assertEqual(worker.returncode, 0)
                self.assertEqual(out.strip(), b'1.13.1-venv')
                self.assertFalse((run / '.api-job.json').exists())
                self.assertNotIn(str(python.parent), os.environ['PATH'].split(':'))
        site.write_text(json.dumps({'python': '/untrusted/python'}))
        with self.assertRaisesRegex(ValueError, '任务配置已变化'):
            ns['launch_stage']('S0', argv)
        self.assertFalse((run / '.api-job.json').exists())


    def test_restore_uses_fixed_workers_and_carries_only_interrupted_round_time(self):
        for stage, worker, old, label in [
            ('S0', S0_WORKER, '1001b252cefdc568642b2f38b82a30f4b114dbaf28af59d97b9675a2b4313421', None),
            ('S1', S1_WORKER, hashlib.sha256(S1_WORKER.encode()).hexdigest(), 'AA0'),
            ('S4', S4_WORKER, 'b7fd167c212b814ab7add79051eb086e6f1a6d63b8964e631646ce0f615f8e4f', None),
            ('S4', S4_WORKER, 'd0b639f91bd7166d7be0132517bfdb798ad2e5dcf2aa55b65d49f920b2abb646', None),
            ('S5', S5_API_WORKER, 'b977ae9e978da54c83ba7153a5fc01addb5cbc2ce8ad825d7012c8cbd6310ff2', 'O1'),
            ('S5', S5_API_WORKER, 'f012486aca5e670835de323f9182160ae364c04c111f3cfc547e760b25c82f6b', 'O1'),
            ('S6', S6_WORKER, '13946076cf32d9959ba29f801b3116d2e4d2d0a3e009ddcf69caf5710bb14d8c', 'qQ1'),
            ('S6', S6_WORKER, '3c737e696e14ab9dec418014b2092c689a50ca5ea803685b01c8f8443dccf840', 'qQ1'),
        ]:
            with self.subTest(stage=stage), tempfile.TemporaryDirectory() as tmp:
                self.check_clock(Path(tmp).resolve(), stage, worker, old, label)

    def check_clock(self, root, stage, worker, digest, label):
        run = root / ('20261212-api-' + '1' * 24)
        driver = str(root / 'bin/run.py')
        cid = 'DEV_1111111111111111'
        folder = run / stage if stage in ('S0', 'S1') else run / 'cand' / cid / stage
        folder.mkdir(parents=True)
        (run / ('.api-' + stage.lower() + '.lock')).touch()
        site = run / 'site.json'
        site.write_text(json.dumps(dict(python='/venv/bin/python', gpus='0', port=30030)))
        state = dict(site_sha256=hashlib.sha256(site.read_bytes()).hexdigest(), current_cand=cid, stages={})
        (run / 'state.json').write_text(json.dumps(state))
        args = [driver, 'confirm', cid]
        if stage == 'S0':
            args = [str(run), driver, 'confirm']
        if stage == 'S4':
            args = [driver, str(run), cid, 'confirm', str(run / 'S4-api')]
        job = run / '.api-job.json'
        record = dict(stage=stage, args=args, token='a'*32, digest='0'*64)
        job.write_text(json.dumps(record))
        marker = run / '.api-pause.json'
        marker.write_text(json.dumps(dict(stage=stage, status='paused', at=1120)))
        if label:
            name = dict(S1='aa', S5='ab', S6='quality')[stage]
            (folder / f'{name}-frozen.json').write_text(json.dumps(dict(sessions=[[label, 0]])))
            launch = folder / label / 'launch.json'
            launch.parent.mkdir()
            launch.write_text('{\"startup_s\": 10}')
            os.utime(launch, (1000, 1000))
        ns = {'workers': {stage: worker}}
        with patch.object(sys, 'argv', ['-', str(root), run.name, 'resume', stage, driver, str(run)]):
            exec(CONTROL.split('try:\n    print(json.dumps(control()))')[0], ns)
        ns.update(check_resume_gpu=lambda *args: None, owners=lambda token: [], reserve_gpus=Mock())
        def observe():
            item = dict(next_stage=stage, candidate=cid, status='running', **{stage.lower(): dict(status='running')})
            ns['control_status'](run, item)
            return item[stage.lower()].get('round_elapsed_minutes')
        with self.assertRaisesRegex(ValueError, '已保留断点'):
            ns['control']()
        self.assertTrue(marker.exists())
        ns['reserve_gpus'].assert_not_called()
        record['digest'] = digest
        job.write_text(json.dumps(record))
        if label:
            self.assertEqual(observe(), 2)
        with patch.object(subprocess, 'Popen') as start:
            self.assertEqual(ns['control']()['status'], 'queued')
            os.close(start.call_args.kwargs['pass_fds'][0])
            self.assertTrue(start.call_args.args[0][3].startswith(worker))
        if stage == 'S0':
            ns['reserve_gpus'].assert_called_once_with(run, [0], 30030, s0_locked=True)
        self.assertFalse(marker.exists())
        self.assertEqual(json.loads(job.read_bytes())['digest'], hashlib.sha256(worker.encode()).hexdigest())
        if label:
            self.assertFalse(launch.exists())
            launch.parent.mkdir()
            launch.write_text('{\"startup_s\": 0}')
            os.utime(launch, (10000, 10000))
            ns['owners'] = lambda token: [True]
            with patch('time.time', return_value=10050):
                self.assertEqual(observe(), 3)  # 130 s + 50 s, not the 8,880 s pause
            ns['owners'] = lambda token: []
            interrupted = dict(next_stage=stage, candidate=cid, status='running',
                               **{stage.lower(): dict(status='running', round_elapsed_minutes=91)})
            ns['control_status'](run, interrupted)
            self.assertEqual(interrupted['status'], 'interrupted')
            self.assertNotIn('round_elapsed_minutes', interrupted[stage.lower()])
            marker.write_text(json.dumps(dict(stage=stage, status='paused', at=10050)))
            self.assertEqual(observe(), 3)
            (launch.parent / 'done.json').touch()
            self.assertIsNone(observe())


class GraphCoverage(unittest.TestCase):
    def setUp(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        run = self.run_dir = root / ('20261225-api-' + 'd' * 24)
        cid = 'DEV_9876543210ABCDEF'
        driver = str(root / 'bin/run.py')
        work = run / 'S4-api' / cid
        cand = run / 'cand' / cid
        session = self.session = cand / 'S4-smoke/smoke'
        for folder in (work, session, run/'S3/candidates'/cid):
            folder.mkdir(parents=True)
        (run/'.api-s4.lock').touch()
        (run/'S3/candidates'/cid/'manifest.json').write_text('{}')
        (work/'status.json').write_text('{"status":"failed","step":"smoke"}')
        (work/'worker.log').write_text(f'candidate smoke lacks eager/Graph coverage of {cid} on every rank')
        site = run/'site.json'
        site.write_text(json.dumps(dict(python='/bin/python', gpus='0')))
        site_sha = hashlib.sha256(site.read_bytes()).hexdigest()
        (run/'state.json').write_text(json.dumps(dict(site_sha256=site_sha, current_cand=cid,
                                                       stages={}, cands={cid: {'stages': {}}})))
        (cand/'patch.py').write_text('pass')
        (session.parent/'smoke-frozen.json').write_text(json.dumps(dict(stage='smoke', candidate=cid,
            sessions=[['smoke', 'O']], site_sha256=site_sha, files={str(cand/'patch.py'): hashlib.sha256(b'pass').hexdigest()})))
        (session/'summary.json').write_text(json.dumps(dict(zero_errors=True, output_lengths_ok=True, requests=41)))
        (session/'hit-hooks-432.json').write_text('{"status":"installed"}')
        shape = dict(M=2, N=256, K=128)
        self.eager = session/f'coverage-{cid}-432.jsonl'
        self.eager.write_text(json.dumps(dict(shape, capturing=False, device=0)))
        self.graph = dict(replays=7, calls_per_replay=[dict(hit=True, calls=3, shape=shape)])
        self.hits = dict(schema=1, candidate=cid, device=0, pid=432, eager=[],
                         graphs={'target:DecodeCudaGraphRunner@a:2': self.graph})
        self.source = session/f'hits-{cid}-432-dev0.json'
        self.freeze()
        args = [driver, str(run), cid, 'confirm', str(work)]
        record = dict(stage='S4', args=args, token='c'*32, digest=hashlib.sha256(S4_WORKER.encode()).hexdigest())
        (run/'.api-job.json').write_text(json.dumps(record))
        ns = self.ns = {'workers': {'S4': S4_WORKER}}
        with patch.object(sys, 'argv', ['-', str(root), run.name, 'resume', 'S4', driver, str(run)]):
            exec(CONTROL.split('try:\n    print(json.dumps(control()))')[0], ns)
        ns.update(check_resume_gpu=lambda *args: None, owners=lambda token: [])

    def freeze(self):
        self.source.write_text(json.dumps(self.hits))
        files = {p.name: hashlib.sha256(p.read_bytes()).hexdigest()
                 for p in self.session.glob('*.json') if p.name != 'done.json'}
        (self.session/'done.json').write_text(json.dumps(dict(files=files)))

    def observe(self):
        item = dict(next_stage='S4', status='failed')
        self.ns['control_status'](self.run_dir, item)
        return item.get('control')

    def test_only_resume_transcribes_a_proven_graph_without_changing_frozen_files(self):
        before = {p: p.read_bytes() for p in self.session.iterdir()}
        self.assertEqual(self.observe(), 'resume')
        self.assertEqual(set(before), set(self.session.iterdir()))
        with patch.object(subprocess, 'Popen') as start:
            self.assertEqual(self.ns['control']()['status'], 'queued')
            os.close(start.call_args.kwargs['pass_fds'][0])
            self.assertTrue(start.call_args.args[0][3].startswith(S4_WORKER))
        self.assertEqual(before, {p: p.read_bytes() for p in before})
        output, = set(self.session.iterdir()) - set(before)
        proof = json.loads(output.read_bytes())
        self.assertTrue(proof['capturing'])
        self.assertEqual(proof['hit_calls'], 21)
        self.assertEqual(proof['source_sha256'], hashlib.sha256(before[self.source]).hexdigest())
        saved, = (self.run_dir/'.api-interrupted').glob('*/done.json')
        self.assertEqual(saved.read_bytes(), before[self.session/'done.json'])

    def test_no_recovery_when_ambiguous_unreplayed_or_changed_after_inspection(self):
        self.graph['replays'] = 0
        self.freeze()
        self.assertIsNone(self.observe())
        self.graph['replays'] = 1
        self.hits['graphs']['target:DecodeCudaGraphRunner@b:2'] = self.graph
        self.freeze()
        self.assertIsNone(self.observe())
        self.hits['graphs'].pop('target:DecodeCudaGraphRunner@b:2')
        self.freeze()
        self.assertEqual(self.observe(), 'resume')
        self.source.write_bytes(self.source.read_bytes()+b' ')
        self.assertIsNone(self.observe())
        with self.assertRaisesRegex(ValueError, '发生变化'):
            self.ns['control']()
        self.assertEqual(list(self.session.glob('coverage-*')), [self.eager])


class S6Recovery(unittest.TestCase):
    failed = b'{"status":"failed","step":"start_worker"}'
    cid = 'DEV_1111111111111111'

    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory(prefix='S6 stage '))).resolve()
        self.run_dir = self.root / ('20261212-api-' + '1' * 24)
        self.run_dir.mkdir()
        self.driver = self.root / 'run.py'
        self.driver.touch()
        self.work = self.run_dir / 'S6-api'
        self.dest = self.run_dir / 'cand' / self.cid / 'S6'
        self.lock = self.run_dir / '.api-s6.lock'
        self.site = self.run_dir / 'site.json'
        self.stages = {'S5': {'verdict': 'pass'}}
        self.freeze(sys.executable)
        self.ns = {}
        exec(S5_PROGRESS + S67_PROGRESS, self.ns)

    def freeze(self, python):
        self.site.write_text(json.dumps({'python': str(python)}))
        state = dict(site_sha256=hashlib.sha256(self.site.read_bytes()).hexdigest(),
                     current_cand=self.cid, cands={self.cid: dict(stages=self.stages)})
        (self.run_dir / 'state.json').write_text(json.dumps(state))

    def empty_failure(self):
        self.work.mkdir(parents=True)
        (self.work / 'status.json').write_bytes(self.failed)
        (self.work / 'worker.log').touch()

    def progress(self):
        def read(name):
            return json.loads((self.run_dir / name).read_bytes())
        result = self.ns['s6_progress'](self.run_dir, read, {}, self.cid)
        return result['status'], result['worker_step']

    def start(self, expected='conflict'):
        argv = ['-', str(self.root), self.run_dir.name, str(self.driver), 'confirm', self.cid]
        with patch.object(sys, 'argv', argv), patch.object(subprocess, 'Popen') as spawn, redirect_stdout(io.StringIO()) as out:
            try:
                exec(START_S6, {'WORKER': S6_WORKER})
            except SystemExit as exc:
                self.assertIsNone(exc.code)
        result = json.loads(out.getvalue())
        self.assertEqual(result['status'], expected, result)
        if expected == 'queued':
            spawn.assert_called_once()
            self.assertTrue(spawn.call_args.args[0][3].startswith(S6_WORKER))
        else:
            spawn.assert_not_called()
            self.assertFalse(list(self.run_dir.glob('.s6-start-failed-*')))
        return result

    def test_progress_is_read_only_and_retry_archives_only_the_current_candidate(self):
        manifest = self.run_dir / 'S3/candidates' / self.cid / 'manifest.json'
        manifest.parent.mkdir(parents=True)
        manifest.touch()
        previous = self.work / 'OTHER' / 'worker.log'
        previous.parent.mkdir(parents=True)
        previous.write_bytes(b'previous measurement')
        self.work /= self.cid
        self.empty_failure()
        inode = self.work.stat().st_ino
        self.assertEqual(self.progress(), ('pending', None))
        self.assertFalse(self.lock.exists())
        self.assertEqual((self.work / 'status.json').read_bytes(), self.failed)
        self.start('queued')
        archive, = self.run_dir.glob('.s6-start-failed-*')
        self.assertEqual(archive.stat().st_ino, inode)
        self.assertEqual((archive / 'status.json').read_bytes(), self.failed)
        self.assertEqual((archive / 'worker.log').read_bytes(), b'')
        self.assertEqual(previous.read_bytes(), b'previous measurement')
        self.assertEqual(json.loads((self.work / 'status.json').read_bytes()), dict(status='queued', step='freeze'))
        job = json.loads((self.run_dir / '.api-job.json').read_bytes())
        self.assertEqual(job['args'], [str(self.driver), 'confirm', self.cid])
        self.assertEqual(job['digest'], hashlib.sha256(S6_WORKER.encode()).hexdigest())

    def test_preflight_leaves_no_queue_or_archive(self):
        invalid = self.root / 'not executable'
        invalid.touch()
        for python in ('relative/python', self.root / 'missing', invalid, self.root):
            with self.subTest(python=python):
                self.freeze(python)
                self.assertIn('启动前检查', self.start()['reason'])
                self.assertFalse(self.work.exists())
        self.empty_failure()
        self.freeze(sys.executable)
        self.site.write_bytes(self.site.read_bytes() + b' ')
        self.assertIn('启动前检查', self.start()['reason'])
        self.freeze(sys.executable)
        self.driver.unlink()
        self.assertIn('启动前检查', self.start()['reason'])
        self.assertFalse((self.run_dir / '.api-job.json').exists())
        self.assertEqual((self.work / 'status.json').read_bytes(), self.failed)
        self.driver.touch()
        self.start('queued')

    def test_lock_or_existing_job_prevents_retry(self):
        self.empty_failure()
        with self.lock.open('a') as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            # /proc/locks is Linux-only. Supply its observation on macOS too.
            info = self.lock.stat()
            key = os.major(info.st_dev), os.minor(info.st_dev), info.st_ino
            self.ns['write_lock_owners'] = lambda: {key: os.getpid()}
            self.assertEqual(self.progress(), ('failed', 'start_worker'))
            self.start('already_running')
        self.ns['write_lock_owners'] = lambda: {}
        for name in ('.api-job.json', '.api-job.tmp', '.api-pause.json', '.api-deleted'):
            with self.subTest(name=name):
                marker = self.run_dir / name
                marker.symlink_to('missing')
                self.assertEqual(self.progress(), ('failed', 'start_worker'))
                self.start()
                self.assertTrue(marker.is_symlink())
                marker.unlink()
        job = self.run_dir / '.api-job.json'
        job.write_bytes(b'original checkpoint')
        self.start()
        self.assertEqual(job.read_bytes(), b'original checkpoint')

    def test_rejects_measurements_unknown_files_and_nonempty_logs(self):
        self.empty_failure()
        self.assertEqual(self.progress(), ('pending', None))
        self.dest.mkdir(parents=True)
        result = self.dest / 'analysis.json'
        result.write_bytes(b'original result')
        self.assertEqual(self.progress(), ('failed', 'start_worker'))
        self.start()
        self.assertEqual(result.read_bytes(), b'original result')
        result.unlink()
        self.dest.rmdir()
        unknown = self.work / 'status.tmp'
        unknown.touch()
        self.start()
        unknown.unlink()
        log = self.work / 'worker.log'
        log.write_bytes(b'started')
        self.start()
        self.assertEqual(log.read_bytes(), b'started')
        log.write_bytes(b'')
        for marker in (self.failed + b' ', b'{"status":"failed","step":"quality"}'):
            (self.work / 'status.json').write_bytes(marker)
            self.assertEqual(self.progress()[0], 'failed')
            self.start()
        self.stages['S6'] = {'verdict': 'fail'}
        self.freeze(sys.executable)
        self.assertEqual(self.start('already_completed')['verdict'], 'fail')

    def test_rejects_linked_work_records_and_destinations(self):
        self.work.symlink_to(self.work)
        self.start()
        self.work.unlink()
        self.empty_failure()
        self.dest.parent.mkdir(parents=True)
        self.dest.symlink_to('missing')
        self.start()
        self.dest.unlink()
        for name in ('status.json', 'worker.log'):
            with self.subTest(name=name):
                original = self.work / name
                link = self.root / name
                link.hardlink_to(original)
                self.start()
                original.unlink()
                original.symlink_to(link)
                self.start()
                original.unlink()
                link.rename(original)
        elsewhere = self.work.rename(self.root / 'elsewhere')
        self.work.symlink_to(elsewhere)
        self.start()
        self.assertEqual((elsewhere / 'status.json').read_bytes(), self.failed)


unittest.main()
