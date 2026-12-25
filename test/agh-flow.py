"""Executed by agh-agent.test.mjs against an isolated, adapted distribution."""
import json
import asyncio
import os
from pathlib import Path
import sys
import time
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path.cwd()))
from fastapi import HTTPException, Response
from api import agh_flow as flow, agh_runs as runs, agh_remote as remote, auto_drive, paa
from api.opencode_stage import ask_reviewer, StageReviewError
from tools import drive_run

RID = '20261212-api-' + '1' * 24
CID, PACKAGE = 'DEV_' + 'A' * 16, 'a' * 64
FILES = {'plan.json': '{}', 'patch.py': 'def f(): return 1', 'functions.py': 'def g(): return 2'}


class Flow(unittest.TestCase):
    def setUp(self):
        self.enterContext(patch.dict(os.environ, PAA_AGH_BINDING='site', PAA_AUTO_RUN_ID=RID,
                                     PAA_AGH_PYTHON='/env/python', PAA_RUNS_ROOT='/runs', PAA_SSH_TARGET='example',
                                     PAA_DRIVER='/example', PAA_RUN_DIR='/reference'))
        self.addCleanup(runs.forget, RID)
        self.request = paa.PAARunCreate(model='Qwen/Qwen3.5-9B', optimization='autonomous', sourceConsent='yes', attempts=2)
        self.collect = self.enterContext(patch.object(remote, 'collect', return_value={
            'fingerprint': 'site1', 'files': {'context/task.md': 'task'}}))
        self.stage = self.enterContext(patch.object(remote, 'stage', return_value={'cid': CID, 'hash': PACKAGE}))
        self.measure = self.enterContext(patch.object(remote, 'measure'))
        self.publish = self.enterContext(patch.object(remote, 'publish', return_value=CID))

    def test_review(self):
        self.assertEqual(auto_drive.driver_env()['PAA_MANAGED_DRIVE'], '1')
        drive_run.review_smoke('', dict(requests=41, zero_errors=True, output_lengths_ok=True))
        self.assertEqual(ask_reviewer('', 'S3', agent='paa-s3')['reason'], 'evidence')
        with self.assertRaisesRegex(StageReviewError, 'evidence'):
            ask_reviewer('', 'HOLD_TEST')

    def test_only_review_reconnects_before_post_within_original_deadline(self):
        with patch.dict(os.environ, PAA_AGH_DEADLINE='1010'), patch.object(time, 'time', return_value=1000), \
                patch.object(flow.http.client, 'HTTPConnection') as connection, patch.object(time, 'sleep') as sleep:
            client = connection.return_value
            client.connect.side_effect = [ConnectionRefusedError(), ConnectionResetError(), None]
            client.getresponse.side_effect = TimeoutError()
            with self.assertRaisesRegex(StageReviewError, '未正常完成'):
                flow.call('review', 'review')
            self.assertEqual([args[0][0] for args in sleep.call_args_list], [1, 2])
            client.request.assert_called_once()
            self.assertEqual(json.loads(client.request.call_args.args[2])['deadline'], 1010)
            client.reset_mock()
            client.connect.side_effect = ConnectionRefusedError()
            os.environ['PAA_AGH_DEADLINE'] = '1001'
            with self.assertRaisesRegex(StageReviewError, '未提交复核'):
                flow.call('review', 'review')
            client.connect.assert_called_once()
            client.request.assert_not_called()
            self.assertEqual(sleep.call_count, 2)

    def test_diagnostics_survive_repair_but_sensitive_attachments_do_not(self):
        runs.create(RID, self.request)
        first = {**FILES, 'patch.py': '# https://internal.example/forbidden'}
        detail = '\n'.join(f'patch.py:{n} 请检查函数名称。' for n in range(1, 90))
        with patch.object(paa, '_run_paa', return_value={'status': 'invalid', 'reason': detail}):
            with self.assertRaises(remote._InvalidDraft) as caught:
                remote._call('stage', RID, drafts=first)
        self.stage.side_effect = [caught.exception, ValueError('stop')]
        with patch.object(flow, 'call', side_effect=[json.dumps(first), json.dumps(FILES)]) as send:
            with self.assertRaisesRegex(StageReviewError, '轮次上限'):
                flow.develop(RID)
        retry = send.call_args.args[2]
        self.assertIn(detail, retry['context/task.md'])
        self.assertNotIn('draft/patch.py', retry)
        self.assertNotIn('internal.example', str(retry))
        self.assertEqual(retry['draft/functions.py'], FILES['functions.py'])
        self.assertEqual(runs.attempt_drafts(RID, 1)['drafts'], first)
        self.measure.assert_not_called()
        for reason in ('https://internal.example', '/home/operator/file', '', '测' * 22000):
            with patch.object(paa, '_run_paa', return_value={'status': 'invalid', 'reason': reason}):
                with self.assertRaisesRegex(StageReviewError, '保留原稿'):
                    remote._call('stage', RID, drafts=first)

    def test_idle_is_distinct_from_transport_timeout_and_never_extends_the_experiment(self):
        with patch.dict(os.environ, PAA_AGH_DEADLINE='8200'), patch.object(time, 'time', return_value=1000), \
                patch.object(flow.http.client, 'HTTPConnection') as connection:
            response = connection.return_value.getresponse.return_value
            response.status = 408
            response.read.return_value = b'{"reason":"idle"}'
            with self.assertRaises(flow.DeveloperIdle):
                flow.call('develop', 'analyse')
            self.assertEqual(connection.call_args.kwargs['timeout'], 7200)
            connection.return_value.getresponse.side_effect = TimeoutError()
            with self.assertRaisesRegex(StageReviewError, '未正常完成'):
                flow.call('develop', 'analyse')
            with patch.object(paa, '_run_paa', return_value={'status': 'ok', 'value': {'passed': True}}) as send:
                remote._call('measure', RID, drafts=FILES, fingerprint='site1', expected_hash=PACKAGE)
                self.assertGreater(send.call_args.kwargs['timeout'], 2 * 1800)
                os.environ['PAA_AGH_DEADLINE'] = '1200'
                remote._call('measure', RID, drafts=FILES, fingerprint='site1', expected_hash=PACKAGE)
                self.assertEqual(send.call_args.kwargs['timeout'], 200)

    def test_legacy_and_conflict_never_start_research(self):
        with runs.database() as db:
            runs.put(db, RID, dict(binding='site', phase='starting', mode='autonomous',
                                   logs=[], expires=time.time()+3600))
        with patch.object(paa, '_run_paa', side_effect=[{'status': 'legacy'}, {'status': 'prepared'}]):
            self.assertFalse(runs.allow_stage(RID, 's3/review'))
            self.assertTrue(runs.allow_stage(RID, 'pause'))
            flow.review_candidate(RID, lambda rid, channel: 'checked', '')
            self.assertEqual(runs.read(RID)['phase'], 'acceptance')
        with patch.object(paa, '_run_paa', return_value={'status': 'conflict', 'reason': 'bad pins'}):
            with self.assertRaisesRegex(StageReviewError, 'bad pins'):
                flow.prepare(RID)
        self.collect.assert_not_called()

    def test_native_model_reads_source_and_repairs_through_the_private_channel(self):
        self.request.approval = 'auto'
        self.request.executionConsent = 'yes'
        runs.create(RID, self.request)
        self.collect.return_value['files'] = {
            'context/task.md': '先核对 context/srt/layers/example.py',
            'context/knowledge.json': '{}', 'context/priority.json': '{"mode":"explore"}',
            'context/hotspots.json': '[{"line": 2}]', 'context/model.json': '{}',
            'context/patch-template.py': '# template', 'context/files.txt': 'context/srt/layers/example.py',
            'context/srt/layers/example.py': 'def forward(): return 0',
        }
        self.stage.side_effect = [ValueError('wrong dtype'), {'cid': CID, 'hash': PACKAGE}]
        self.measure.return_value = {'passed': True}
        self.assertEqual(flow.develop(RID), CID)
        self.assertEqual(runs.read(RID)['attempt'], 2)
        self.assertEqual(self.measure.call_args.args[2]['patch.py'], 'def f(): return 2')
        self.assertEqual(self.measure.call_count, 1)

    def test_previous_site_is_accepted_only_by_the_bound_account(self):
        with patch.dict(os.environ, PAA_AGH_BINDING='original'):
            runs.create(RID, self.request)
            runs.pause(RID)
        with self.assertRaises(HTTPException):
            runs.resume(RID)
        with patch.dict(os.environ, PAA_AGH_PREVIOUS_BINDING='original'):
            runs.check_retry(RID, self.request)
            runs.resume(RID)
            with runs.restarting(RID):
                pass
            self.assertEqual(runs.describe(dict(run_id=RID))['automation']['phase'], 'starting')
            self.assertEqual(runs.read(RID)['binding'], 'original')
        with self.assertRaises(StageReviewError):
            runs.validate(runs.read(RID))

    def test_consent(self):
        self.request.sourceConsent = 'no'
        with self.assertRaises(StageReviewError):
            runs.create(RID, self.request)
        self.request.optimization = 'reuse'
        with self.assertRaises(StageReviewError):
            runs.create(RID, self.request)
        with self.assertRaises(ValueError):
            paa.PAARunCreate(model=self.request.model, optimization='reuse')
        self.collect.assert_not_called()

    def test_submission_freezes_authorization_before_start(self):
        self.request.auto_capture = True
        receipt = dict(run_id=RID, created=True, candidate_policy='research_only', auto_capture=True)
        with patch.object(paa, '_create_run', return_value=receipt) as create, \
                patch.object(auto_drive, 'start_driver') as start:
            answer = asyncio.run(paa.submit_run(self.request, Response(), 'new-key'))
            self.assertTrue(answer['auto_capture'])
            self.assertEqual(create.call_args.kwargs['request'], {
                **paa.SUPPORTED_TASK_PROFILE, 'model': self.request.model, 'auto_capture': True})
            self.assertTrue(runs.read(RID)['auto_capture'])
            start.assert_called_once()
            receipt['created'] = False
            self.request.auto_capture = False
            with self.assertRaises(HTTPException) as denied:
                asyncio.run(paa.submit_run(self.request, Response(), 'new-key'))
            self.assertEqual(denied.exception.status_code, 409)
            start.assert_called_once()

    def test_frozen_source_cannot_be_downgraded_or_borrowed_from_a_task(self):
        runs.create(RID, self.request)
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp) / RID
            folder.mkdir()
            with patch.dict(os.environ, PAA_SSH_TARGET='', PAA_RUNS_ROOT=tmp), \
                    patch.object(auto_drive, 'prepare_legacy_candidate') as legacy, patch.object(flow, 'develop') as ai:
                for state in ({}, {'candidate_policy': 'research_only', 'auto_capture': True},
                              {'candidate_policy': 'research_only', 'auto_capture': False, 'task_owner': 'other'}):
                    (folder / 'state.json').write_text(json.dumps(state))
                    with self.assertRaises(StageReviewError):
                        flow.prepare(RID)
                legacy.assert_not_called()
                ai.assert_not_called()

    def test_repair_requires_fresh_approval(self):
        runs.create(RID, self.request)
        hashes = []

        def approve(_):
            state = runs.read(RID)
            self.assertEqual(state['phase'], 'approval')
            self.assertEqual(self.measure.call_count, len(hashes))
            self.publish.assert_not_called()
            self.assertEqual(state['drafts'], FILES)
            if hashes:
                with self.assertRaises(StageReviewError):
                    runs.decision(RID, hashes[-1], 'approve')
            hashes.append(state['hash'])
            runs.decision(RID, hashes[-1], 'approve')
            with self.assertRaises(StageReviewError):
                runs.decision(RID, hashes[-1], 'approve')

        self.measure.side_effect = [{'passed': False, 'feedback': 'wrong dtype'}, {'passed': True}]
        with patch.object(flow, 'call', return_value=json.dumps(FILES)) as call, patch.object(time, 'sleep', approve), \
                patch.object(paa, '_run_paa', return_value={'status': 'research', 'auto_capture': False}):
            flow.prepare(RID)
        self.assertEqual(len(set(hashes)), 2)
        self.assertIn('wrong dtype', call.call_args.args[2]['context/task.md'])
        self.publish.assert_called_once_with(RID, 'site1', FILES, PACKAGE)
        self.assertEqual(runs.read(RID)['approved_package'], PACKAGE)
        self.assertEqual([entry['status'] for entry in runs.read(RID)['history']], ['failed', 'passed'])
        self.assertEqual(runs.read(RID)['phase'], 'review')

    def test_resume_rejects_old_approval_and_reuses_attempt(self):
        runs.create(RID, self.request)
        runs.update(RID, 'paused', 'pause', drafts=FILES, hash='stale', pending=True, attempt=2)

        def reject(_):
            with self.assertRaises(StageReviewError):
                runs.decision(RID, 'stale', 'approve')
            runs.decision(RID, runs.read(RID)['hash'], 'reject')

        with patch.object(time, 'sleep', reject), patch.object(flow, 'call') as ai:
            with self.assertRaises(StageReviewError):
                flow.develop(RID)
        ai.assert_not_called()
        self.assertEqual(runs.read(RID)['phase'], 'rejected')
        self.measure.assert_not_called()
        self.publish.assert_not_called()

    def test_retest_of_stopped_candidate_requires_fresh_manual_approval(self):
        runs.create(RID, self.request)
        approvals = []

        def approve(_):
            token = runs.read(RID)['hash']
            if approvals:
                with self.assertRaises(StageReviewError):
                    runs.decision(RID, approvals[-1], 'approve')
            approvals.append(token)
            runs.decision(RID, token, 'approve')

        self.measure.side_effect = [dict(status='probe_timeout', cid=CID, hash=PACKAGE, fingerprint='site1'),
                                    {'passed': True}]
        with patch.object(time, 'sleep', approve), patch.object(flow, 'call', return_value=json.dumps(FILES)) as ai, \
                patch.object(paa, '_run_paa', return_value={'status': 'research', 'auto_capture': False}):
            with self.assertRaisesRegex(StageReviewError, '30 分钟'):
                flow.prepare(RID)
            self.publish.assert_not_called()
            self.assertEqual(runs.read(RID)['history'][0]['status'], 'timeout')
            runs.resume(RID)
            flow.prepare(RID)
        self.assertEqual(len(set(approvals)), 2)
        ai.assert_called_once()
        self.assertEqual(self.measure.call_args_list[0], self.measure.call_args_list[1])
        self.assertEqual(runs.read(RID)['attempt'], 1)
        self.publish.assert_called_once_with(RID, 'site1', FILES, PACKAGE)

    def test_error_exit_freezes_until_successful_restart_and_keeps_original_limit(self):
        clock = self.enterContext(patch.object(time, 'time', return_value=1000))
        runs.create(RID, self.request)
        original = runs.read(RID)['expires']
        clock.return_value += 180
        row = dict(run_id=RID, managed=True, next_stage='S1', status='interrupted', control='resume')
        with patch.object(sys, 'argv', ['drive_run', '--run', RID]), patch.object(paa, '_read_snapshot', return_value=row):
            self.assertEqual(flow.drive(drive_run.main), 6)
        clock.return_value += 90000
        stopped = runs.describe(row.copy())['automation']
        self.assertEqual(stopped['elapsed_minutes'], 3)
        self.assertEqual(stopped['phase'], 'held')
        self.assertTrue(stopped['clock_paused'])
        runs.resume(RID)
        with runs.restarting(RID):
            pass
        clock.return_value += 120
        self.assertEqual(runs.read(RID)['expires'], original + 90000)
        self.assertEqual(runs.describe(row.copy())['automation']['elapsed_minutes'], 5)
        def crash():
            raise RuntimeError('failure')
        with self.assertRaisesRegex(RuntimeError, 'failure'):
            flow.drive(crash)
        clock.return_value += 86400
        stopped = runs.describe(row.copy())['automation']
        self.assertEqual(stopped['elapsed_minutes'], 5)
        self.assertIn('运行器异常', stopped['detail'])
        with runs.restarting(RID):
            pass
        for code in (4, 5, 6, 7, 8):
            with self.subTest(code=code):
                self.assertEqual(flow.drive(lambda: code), code)
                clock.return_value += 600
                self.assertEqual(runs.describe(row.copy())['automation']['elapsed_minutes'], 5)
                with runs.restarting(RID):
                    pass
        clock.return_value = runs.read(RID)['expires']
        with self.assertRaises(HTTPException):
            runs.resume(RID)

    def test_failed_first_launch_stops_budget_through_retry(self):
        clock = self.enterContext(patch.object(time, 'time', return_value=1000))
        runs.create(RID, self.request)
        deadline = runs.read(RID)['expires']
        with patch.object(auto_drive, 'start_driver', side_effect=[HTTPException(503), HTTPException(503), None]):
            for _ in range(2):
                with self.assertRaises(HTTPException):
                    runs.launch(RID, {})
                clock.return_value += 86400
                self.assertEqual(runs.read(RID)['paused_at'], 1000)
            runs.launch(RID, {})
        self.assertNotIn('paused_at', runs.read(RID))
        self.assertEqual(runs.read(RID)['expires'], deadline + 172800)

    def test_only_confirmed_pauses_suspend_budget_across_reload_and_failed_resume(self):
        clock = self.enterContext(patch.object(time, 'time', return_value=1000))
        runs.create(RID, self.request)
        original = runs.read(RID)['expires']
        row = dict(run_id=RID, status='running', control='pause', managed=True, next_stage='S1',
                   candidate_policy='research_only', auto_capture=self.request.auto_capture)
        self.enterContext(patch.object(paa, '_managed_stage_settings', return_value=('/runs', '/driver')))
        self.enterContext(patch.object(paa, '_read_snapshot', side_effect=lambda rid: row.copy()))
        self.enterContext(patch.object(paa, '_stop_driver'))
        control = self.enterContext(patch.object(paa, '_run_paa'))
        start = self.enterContext(patch.object(auto_drive, 'start_driver'))
        clock.return_value += 60
        control.return_value = dict(status='conflict', reason='busy')
        with self.assertRaises(HTTPException):
            paa._control_run(RID, 'pause')
        self.assertNotIn('paused_at', runs.read(RID))
        clock.return_value += 120
        control.return_value = dict(status='paused')
        paa._control_run(RID, 'pause')
        row.update(status='paused', control='resume')
        clock.return_value += 90000
        frozen = runs.describe(row.copy())
        self.assertEqual(frozen['control'], 'resume')
        self.assertTrue(frozen['automation']['clock_paused'])
        self.assertEqual(frozen['automation']['elapsed_minutes'], 3)
        self.assertEqual(runs.read(RID)['expires'], original)
        with self.assertRaises(StageReviewError):
            runs.validate(runs.read(RID))
        with patch.dict(os.environ, PAA_AGH_BINDING='other'), self.assertRaises(HTTPException):
            paa._control_run(RID, 'resume')
        control.return_value = dict(status='conflict', reason='busy')
        with self.assertRaises(HTTPException):
            paa._control_run(RID, 'resume')
        start.assert_not_called()
        control.return_value = dict(status='queued')
        start.side_effect = HTTPException(503, 'failed to start')
        with self.assertRaises(HTTPException):
            paa._control_run(RID, 'resume')
        self.assertEqual(runs.read(RID)['paused_at'], 1180)
        self.assertEqual(runs.read(RID)['expires'], original)
        clock.return_value += 500
        start.side_effect = None
        paa._control_run(RID, 'resume')
        row.update(status='running', control='pause')
        clock.return_value += 120
        self.assertEqual(runs.describe(row.copy())['automation']['elapsed_minutes'], 5)
        self.assertEqual(runs.read(RID)['expires'], original + 90500)
        control.return_value = dict(status='paused')
        paa._control_run(RID, 'pause')
        row.update(status='paused', control='resume')
        clock.return_value += 88
        control.return_value = dict(status='queued')
        paa._control_run(RID, 'resume')
        deadline = original + 90588
        self.assertEqual(runs.read(RID)['expires'], deadline)
        self.assertFalse(runs.describe(row.copy())['automation']['clock_paused'])
        def advance():
            self.assertEqual(int(os.environ['PAA_AGH_DEADLINE']), deadline)
            return 3
        self.assertEqual(flow.drive(advance), 3)
        # A normal human gate is not an error stop.
        clock.return_value = deadline
        self.assertNotIn('control', runs.describe(row.copy()))
        with self.assertRaises(HTTPException):
            paa._control_run(RID, 'resume')

    def test_pause_does_not_revive_an_expired_budget_or_hide_unknown_gpu_work(self):
        runs.create(RID, self.request)
        runs.update(RID, 'measuring', 'GPU', inflight=True)
        runs.pause(RID)
        with self.assertRaisesRegex(HTTPException, '实测未收到'):
            runs.resume(RID)
        runs.forget(RID)
        runs.create(RID, self.request)
        with patch.object(time, 'time', return_value=runs.read(RID)['expires']):
            runs.pause(RID)
            with self.assertRaises(HTTPException):
                runs.resume(RID)
            self.assertEqual(runs.read(RID)['phase'], 'expired')

    def test_expiry_and_binding(self):
        runs.create(RID, self.request)
        runs.update(RID, 'approval', 'waiting', hash='abc', drafts=FILES)
        with patch.dict(os.environ, PAA_AGH_BINDING='different'):
            with self.assertRaises(StageReviewError):
                runs.decision(RID, 'abc', 'approve')
            self.assertNotIn('drafts', runs.describe({'run_id': RID})['automation'])
        with patch.object(time, 'time', return_value=runs.read(RID)['expires']):
            with self.assertRaises(StageReviewError):
                runs.decision(RID, 'abc', 'approve')
            self.assertEqual(flow.drive(lambda: self.fail('expired run was dispatched')), 4)
        self.assertEqual(runs.read(RID)['phase'], 'expired')

    def test_invalid_drafts_bounded_and_unknown_measurements_not_replayed(self):
        runs.create(RID, self.request)
        with patch.object(flow, 'call', return_value='{}'):
            with self.assertRaisesRegex(StageReviewError, '未增加提交次数'):
                flow.develop(RID)
        self.assertEqual(runs.read(RID)['attempt'], 0)
        self.stage.side_effect = ValueError('计划缺少层名')
        with patch.object(flow, 'call', return_value=json.dumps(FILES)) as call:
            for _ in range(2):
                with self.assertRaisesRegex(StageReviewError, '上限'):
                    flow.develop(RID)
        self.assertEqual(call.call_count, 2)
        self.assertEqual([row['status'] for row in runs.read(RID)['history']], ['invalid', 'invalid'])
        runs.update(RID, 'measuring', 'unknown', inflight=True)
        with self.assertRaisesRegex(StageReviewError, '回执'):
            flow.prepare(RID)
        self.measure.assert_not_called()
        self.publish.assert_not_called()


if __name__ == '__main__':
    unittest.main()
