"""Run against the installed host engine with isolated model and SSH boundaries."""
import json
import os
from pathlib import Path
import sys
import time
import unittest
from unittest.mock import call, patch

sys.path.insert(0, str(Path.cwd()))
from fastapi import HTTPException
from api import agh_flow as flow, agh_remote as remote, agh_runs as runs, paa
from api.opencode_stage import StageReviewError

RID = '20261223-api-' + 'a' * 24
SITE = 'f' * 64
BASE = dict(model='Qwen/Qwen3.5-9B', optimization='autonomous', sourceConsent='yes', hours=1, attempts=3)
AUTO = dict(BASE, approval='auto', executionConsent='yes')


def drafts(n):
    return {'plan.json': '{}', 'patch.py': f'def project(x): return x * {n}', 'functions.py': 'def ref(x): return x'}


def staged(n):
    return {'cid': f'DEV_{n:016X}', 'hash': f'{n:064x}'}


def automation(rid=RID):
    return runs.describe({'run_id': rid})['automation']


class AutomaticApproval(unittest.TestCase):
    def setUp(self):
        self.enterContext(patch.dict(os.environ, clear=True, PAA_AGH_BINDING='site', PAA_AUTO_RUN_ID=RID,
                                     PAA_AGH_PYTHON='/env/python', PAA_RUNS_ROOT='/runs', PAA_SSH_TARGET='example',
                                     PAA_DRIVER='/example', PAA_RUN_DIR='/reference'))
        self.addCleanup(runs.forget, RID)
        self.policy = {'status': 'research', 'auto_capture': False}
        self.enterContext(patch.object(paa, '_run_paa', return_value=self.policy))
        self.capture = self.enterContext(patch.object(remote, 'capture', return_value=False))
        self.wait = self.enterContext(patch.object(time, 'sleep', side_effect=AssertionError('等待了人工审批')))
        self.model = self.enterContext(patch.object(flow, 'call', return_value=json.dumps(drafts(1))))
        self.collect = self.enterContext(patch.object(remote, 'collect', return_value={
            'fingerprint': SITE, 'files': {'context/task.md': 'task'}}))
        self.stage = self.enterContext(patch.object(remote, 'stage', return_value=staged(1)))
        self.measure = self.enterContext(patch.object(remote, 'measure', return_value={'passed': True}))
        self.publish = self.enterContext(patch.object(remote, 'publish', return_value=staged(1)['cid']))

    def test_repairs_use_feedback_and_only_the_passing_version_reaches_review(self):
        runs.create(RID, paa.PAARunCreate(**AUTO))
        self.model.side_effect = [json.dumps(drafts(n)) for n in (1, 2, 3)]
        self.stage.side_effect = [ValueError('rank mismatch'), staged(2), staged(3)]
        self.publish.return_value = staged(3)['cid']

        def measure(rid, fingerprint, drafts, expected_hash):
            self.publish.assert_not_called()
            return {'passed': expected_hash == staged(3)['hash'], 'feedback': 'wrong dtype'}

        def refuse(rid, channel):
            self.publish.assert_called_once_with(RID, SITE, drafts(3), staged(3)['hash'])
            raise StageReviewError('S3 evidence missing')

        self.measure.side_effect = measure
        with self.assertRaisesRegex(StageReviewError, 'S3 evidence missing'):
            flow.review_candidate(RID, refuse, '')
        self.assertEqual(self.measure.call_args_list, [call(RID, SITE, drafts(n), staged(n)['hash']) for n in (2, 3)])
        state = automation()
        self.assertEqual(state['approval'], 'auto')
        self.assertEqual(state['phase'], 'held')
        history = state['history']
        self.assertEqual([(h['attempt'], h['status']) for h in history], [(1, 'invalid'), (2, 'failed'), (3, 'passed')])
        for n, item in enumerate(history, 1):
            self.assertTrue(item['hasDrafts'])
            self.assertNotIn('drafts', item)
            self.assertEqual(runs.attempt_drafts(RID, n)['drafts'], drafts(n))
        for n, reason in enumerate(('rank mismatch', 'wrong dtype'), 1):
            self.assertIn(reason, history[n - 1]['detail'])
            files = self.model.call_args_list[n].args[2]
            self.assertIn(reason, files['context/task.md'])
            self.assertEqual(files['draft/patch.py'], drafts(n)['patch.py'])
        self.assertFalse(history[0].get('approvedAt'))
        for n in (2, 3):
            item = history[n - 1]
            self.assertEqual(item['candidate'], staged(n)['cid'])
            self.assertRegex(item['digest'], r'^[a-f0-9]{64}$')
            self.assertGreater(item['approvedAt'], 0)
        self.assertNotEqual(history[1]['digest'], history[2]['digest'])
        self.capture.assert_not_called()
        flow.review_candidate(RID, lambda rid, channel: 'checked', '')
        self.assertEqual(self.model.call_count, 3)
        self.assertEqual(self.measure.call_count, 2)
        self.publish.assert_called_once()

    def test_unfinished_writes_never_spend_a_submission_even_on_the_last_version(self):
        runs.create(RID, paa.PAARunCreate(**dict(AUTO, attempts=1)))
        self.model.side_effect = [json.dumps({'hold.json': '{"reason":"证据不足"}'}),
                                  flow.DeveloperIdle('无进展'), StageReviewError('会话取消'), json.dumps(drafts(1))]
        for phase in ('held', 'idle_timeout', 'held'):
            self.assertEqual(flow.drive(lambda: flow.prepare(RID)), 4)
            row = runs.describe(dict(run_id=RID, managed=True, next_stage='S3', status='needs_human'))
            self.assertEqual(row['control'], 'resume')
            self.assertEqual(row['automation']['phase'], phase)
            self.assertEqual(row['automation']['history'], [])
            self.assertEqual(row['automation']['attempt'], 0)
            self.stage.assert_not_called()
            runs.resume(RID)
            self.assertTrue(row['automation']['clock_paused'])
            with runs.restarting(RID):
                pass
        flow.prepare(RID)
        self.assertEqual(automation()['attempt'], 1)
        self.measure.assert_called_once()

    def test_pause_or_expiry_before_submission_does_not_charge_or_send_to_ssh(self):
        runs.create(RID, paa.PAARunCreate(**AUTO))
        def pause(*args, allow_capture):
            self.assertFalse(allow_capture)
            runs.update(RID, 'paused', '已暂停')
            return json.dumps(drafts(1))

        self.model.side_effect = pause
        with self.assertRaises(StageReviewError):
            flow.develop(RID)
        self.assertEqual(automation()['attempt'], 0)
        with patch.object(time, 'time', return_value=time.time()) as clock:
            def expire(*args, allow_capture):
                self.assertFalse(allow_capture)
                clock.return_value += 3600
                return json.dumps(drafts(1))
            self.model.side_effect = expire
            with self.assertRaises(StageReviewError):
                flow.prepare(RID)
            self.assertEqual(automation()['phase'], 'expired')
        self.assertEqual(automation()['history'], [])
        self.stage.assert_not_called()

    def test_interrupted_repair_preserves_previous_draft_and_every_diagnostic(self):
        runs.create(RID, paa.PAARunCreate(**dict(AUTO, attempts=5)))
        reason = 'patch.py:153 存在不允许的动态调用 getattr\npatch.py:252 存在不允许的动态调用 getattr'
        self.stage.side_effect = [ValueError(reason)] * 4 + [staged(5)]
        self.model.side_effect = [json.dumps(drafts(1)), flow.DeveloperIdle('无进展'),
                                  *(json.dumps(drafts(i)) for i in range(2, 6))]
        with self.assertRaises(flow.DeveloperIdle):
            flow.prepare(RID)
        self.assertEqual(automation()['attempt'], 1)
        self.assertEqual(automation()['drafts'], drafts(1))
        self.assertEqual(automation()['history'][0]['status'], 'invalid')
        self.publish.return_value = staged(5)['cid']
        flow.prepare(RID)
        self.assertEqual(automation()['attempt'], 5)
        self.assertEqual(self.model.call_args_list[2].args[2]['draft/patch.py'], drafts(1)['patch.py'])
        self.assertIn(reason, self.model.call_args_list[2].args[2]['context/task.md'])
        self.measure.assert_called_once_with(RID, SITE, drafts(5), staged(5)['hash'])

    def test_only_a_matching_stopped_receipt_unlocks_the_same_version(self):
        runs.create(RID, paa.PAARunCreate(**dict(AUTO, attempts=1)))
        self.measure.side_effect = [dict(status='probe_timeout', fingerprint=SITE, **staged(1)), {'passed': True}]
        self.assertEqual(flow.drive(lambda: flow.prepare(RID)), 4)
        row = runs.describe(dict(run_id=RID, status='paused', next_stage='S3', managed=True))
        self.assertEqual(row['automation']['phase'], 'probe_timeout')
        self.assertEqual(row['control'], 'resume')
        self.assertFalse(row['automation']['inflight'])
        self.publish.assert_not_called()
        self.assertTrue(row['automation']['clock_paused'])
        runs.resume(RID)
        with runs.restarting(RID):
            pass
        self.stage.return_value = staged(2)
        self.stage.side_effect = ValueError('证据不足')
        with self.assertRaisesRegex(StageReviewError, '超时版本重新校验失败'):
            flow.prepare(RID)
        self.stage.side_effect = None
        with self.assertRaisesRegex(StageReviewError, '超时版本'):
            flow.prepare(RID)
        self.measure.assert_called_once()
        self.stage.return_value = staged(1)
        flow.prepare(RID)
        self.assertEqual(automation()['attempt'], 1)
        self.assertEqual(automation()['history'][0]['status'], 'passed')
        self.assertEqual(self.measure.call_args_list[0], self.measure.call_args_list[1])
        self.model.assert_called_once()

    def test_unrelated_timeout_is_not_a_receipt(self):
        runs.create(RID, paa.PAARunCreate(**AUTO))
        self.measure.return_value = dict(status='probe_timeout', fingerprint=SITE, **staged(2))
        with self.assertRaisesRegex(StageReviewError, '回执'):
            flow.prepare(RID)
        self.assertEqual(automation()['history'][0]['status'], 'unknown')
        with self.assertRaises(HTTPException):
            runs.resume(RID)
        self.measure.assert_called_once()
        self.publish.assert_not_called()

    def demand_setup(self):
        self.policy.update(auto_capture=True, capture_policy='on_demand')
        runs.create(RID, paa.PAARunCreate(**AUTO, auto_capture=True, capture_policy='on_demand'))
        self.collect.return_value['allow_capture'] = True
        self.demand = self.enterContext(patch.object(remote, 'demand'))
        self.ask = json.dumps({'capture.json': json.dumps(dict(mode='latency', lines=[2], reason='测尾延迟'))})
        row = dict(line=2, count=2, bs=1, total_ms=.014, mean_us=7, p50_us=5, p95_us=9, max_us=9,
                   ctx_min=512, ctx_p50=512, ctx_max=1024)
        self.receipt = dict(fingerprint='c'*64, actual_mode='replay', collected=[2],
                            captures=json.dumps(dict(captures=[dict(mode='replay', lines=[2], rows=[row])])))

    def test_demand_during_repair_keeps_code_and_feedback_and_charges_only_drafts(self):
        self.demand_setup()
        self.model.side_effect = [json.dumps(drafts(1)), self.ask, self.ask, json.dumps(drafts(2))]
        self.stage.side_effect = [ValueError('wrong dtype'), staged(2)]
        self.publish.return_value = staged(2)['cid']
        self.demand.side_effect = [self.receipt, dict(self.receipt, collected=[])]
        flow.prepare(RID)
        state = automation()
        self.assertEqual(state['attempt'], 2)
        self.assertEqual([r['attempt'] for r in state['capture_history']], [2, 2])
        self.assertEqual([r['status'] for r in state['capture_history']], ['completed', 'reused'])
        self.assertEqual(state['capture_history'][0]['actual_mode'], 'replay')
        self.assertEqual(state['capture_history'][1]['reused'], [2])
        job = self.model.call_args
        self.assertTrue(job.kwargs['allow_capture'])
        self.assertEqual(job.args[2]['context/captures.json'], self.receipt['captures'])
        self.assertEqual(job.args[2]['draft/patch.py'], drafts(1)['patch.py'])
        self.assertIn('wrong dtype', job.args[2]['context/task.md'])
        self.measure.assert_called_once_with(RID, 'c'*64, drafts(2), staged(2)['hash'])

    def test_demand_legacy_grant_and_retry_never_expand(self):
        self.demand_setup()
        with self.assertRaises(HTTPException):
            runs.check_retry(RID, paa.PAARunCreate(**AUTO, auto_capture=True))
        self.policy.pop('capture_policy')
        with self.assertRaises(StageReviewError):
            flow.prepare(RID)
        self.model.assert_not_called()
        self.demand.assert_not_called()

    def test_demand_disconnect_never_replays_or_resumes(self):
        self.demand_setup()
        self.model.return_value = self.ask
        self.demand.side_effect = StageReviewError('SSH 断开')
        self.assertEqual(flow.drive(lambda: flow.prepare(RID)), 4)
        self.assertTrue(automation()['clock_paused'])
        with self.assertRaises(StageReviewError):
            flow.prepare(RID)
        self.demand.assert_called_once()
        with self.assertRaises(HTTPException):
            runs.resume(RID)
        row = runs.describe(dict(run_id=RID, managed=True, next_stage='S3', control='resume'))
        self.assertNotIn('control', row)
        self.assertEqual(row['automation']['capture_history'][0]['status'], 'unknown')
        self.assertEqual(automation()['attempt'], 0)

    def test_demand_duplicate_loop_holds_and_budget_is_not_reset(self):
        self.demand_setup()
        expires = automation()['expires']
        self.model.return_value = self.ask
        self.demand.side_effect = [self.receipt, dict(self.receipt, collected=[]), dict(self.receipt, collected=[])]
        with self.assertRaisesRegex(StageReviewError, '连续申请'):
            flow.prepare(RID)
        self.assertEqual(automation()['attempt'], 0)
        self.assertEqual(automation()['expires'], expires)
        self.measure.assert_not_called()

    def test_demand_rechecks_deadline_and_does_not_accept_mixed_submissions(self):
        self.demand_setup()
        for invalid in [dict(json.loads(self.ask), **drafts(1)), {'capture.json': '{"mode":"replay","lines":[true],"reason":"x"}'}]:
            self.model.return_value = json.dumps(invalid)
            with self.assertRaises(StageReviewError):
                flow.prepare(RID)
        def expire(*args, **kwargs):
            runs.update(RID, 'coding', 'timeout', expires=0)
            return self.ask
        self.model.side_effect = expire
        with self.assertRaises(StageReviewError):
            flow.prepare(RID)
        self.demand.assert_not_called()
        self.assertEqual(automation()['attempt'], 0)

    def test_capture_precedes_coding_and_does_not_consume_an_attempt(self):
        self.policy['auto_capture'] = True
        runs.create(RID, paa.PAARunCreate(**AUTO, auto_capture=True))
        self.capture.return_value = True
        self.collect.return_value['files']['context/projections.json'] = '{"trial":{"eligible":true}}'
        self.stage.side_effect = [ValueError('bad output'), staged(1)]
        flow.prepare(RID)
        self.capture.assert_called_once_with(RID, 1)
        self.assertEqual(automation()['attempt'], 2)
        self.assertEqual(automation()['capture_result'], 'available')
        for item in self.model.call_args_list:
            self.assertIn('context/projections.json', item.args[2])
        self.measure.assert_called_once()
        self.wait.assert_not_called()

    def test_no_match_continues_without_projection_or_patch_authorization(self):
        self.policy['auto_capture'] = True
        runs.create(RID, paa.PAARunCreate(**BASE, auto_capture=True))
        self.wait.side_effect = lambda _: runs.decision(RID, automation()['hash'], 'reject')
        with self.assertRaises(StageReviewError):
            flow.prepare(RID)
        self.capture.assert_called_once_with(RID, 1)
        self.assertEqual(automation()['capture_result'], 'not_applicable')
        self.assertNotIn('context/projections.json', self.model.call_args.args[2])
        self.measure.assert_not_called()

    def test_partial_capture_or_missing_material_holds_without_silent_downgrade(self):
        self.policy['auto_capture'] = True
        runs.create(RID, paa.PAARunCreate(**AUTO, auto_capture=True))
        self.capture.side_effect = [StageReviewError('incomplete'), True]
        for pattern in ('incomplete', '补采记录不符', '补采记录不符'):
            with self.assertRaisesRegex(StageReviewError, pattern):
                flow.prepare(RID)
            self.assertEqual(automation()['phase'], 'held')
        self.assertEqual(self.capture.call_count, 2)
        self.model.assert_not_called()
        self.measure.assert_not_called()

    def test_progress_uses_remote_capture_step_only_while_waiting_for_receipt(self):
        runs.create(RID, paa.PAARunCreate(**AUTO, auto_capture=True))
        row = dict(run_id=RID, managed=True, next_stage='S3', status='needs_human',
                   s3={'development': dict(step='capture', status='running')})
        with patch('api.task_execution.is_active', return_value=True):
            runs.update(RID, 'capture_check', 'check')
            self.assertEqual(runs.describe(row)['automation']['phase'], 'capture')
            row['s3']['development']['step'] = 'capture_analysis'
            self.assertEqual(runs.describe(row)['automation']['phase'], 'capture_analysis')
            runs.update(RID, 'lookup', 'lookup')
            self.assertEqual(runs.describe(row)['automation']['phase'], 'lookup')

    def test_auto_requires_both_grants_and_managed_ssh(self):
        for policy in [dict(BASE, approval='auto'), dict(AUTO, sourceConsent='no')]:
            with self.subTest(policy=policy), self.assertRaises(StageReviewError):
                runs.create(RID, paa.PAARunCreate(**policy))
        for key in ('PAA_AGH_PYTHON', 'PAA_SSH_TARGET'):
            with self.subTest(key=key), patch.dict(os.environ, {key: ''}), self.assertRaises(StageReviewError):
                runs.create(RID, paa.PAARunCreate(**AUTO))
        self.assertNotIn('automation', runs.describe({'run_id': RID}))
        self.collect.assert_not_called()
        self.measure.assert_not_called()

    def test_grant_is_per_run_and_cannot_override_manual_rejection(self):
        other = '20261223-api-' + 'c' * 24
        self.addCleanup(runs.forget, other)
        runs.create(other, paa.PAARunCreate(**AUTO))
        runs.create(RID, paa.PAARunCreate(**BASE))
        self.assertEqual(automation()['approval'], 'manual')
        with self.assertRaises(StageReviewError):
            runs.create(RID, paa.PAARunCreate(**AUTO))
        self.wait.side_effect = lambda _: runs.decision(RID, automation()['hash'], 'reject')
        with self.assertRaises(StageReviewError):
            flow.prepare(RID)
        with self.assertRaises(StageReviewError):
            runs.create(RID, paa.PAARunCreate(**AUTO))
        with self.assertRaises(StageReviewError):
            flow.prepare(RID)
        self.assertEqual(automation()['phase'], 'rejected')
        self.assertEqual(automation()['history'][0]['status'], 'rejected')
        self.measure.assert_not_called()
        self.publish.assert_not_called()

    def test_duplicate_creation_cannot_change_the_policy_or_budget(self):
        runs.create(RID, paa.PAARunCreate(**AUTO))
        for changed in (BASE, dict(AUTO, hours=24), dict(AUTO, attempts=5), dict(AUTO, auto_capture=True)):
            with self.assertRaises(HTTPException) as denied:
                runs.check_retry(RID, paa.PAARunCreate(**changed))
            self.assertEqual(denied.exception.status_code, 409)
        self.assertEqual(automation()['approval'], 'auto')
        self.assertEqual(automation()['hours'], 1)

    def test_malformed_stage_or_measurement_receipts_never_authorize_another_attempt(self):
        runs.create(RID, paa.PAARunCreate(**AUTO))
        self.stage.return_value = dict(staged(1), hash='')
        with self.assertRaises(StageReviewError):
            flow.prepare(RID)
        self.measure.assert_not_called()
        self.stage.return_value = staged(1)
        self.measure.return_value = {'passed': 'false'}
        with self.assertRaises(StageReviewError):
            flow.prepare(RID)
        self.assertEqual(automation()['history'][0]['status'], 'unknown')
        self.measure.assert_called_once()
        self.publish.assert_not_called()

    def test_attempt_budget_cannot_restart_after_a_failed_measurement(self):
        runs.create(RID, paa.PAARunCreate(**dict(AUTO, attempts=1)))
        self.measure.return_value = {'passed': False, 'feedback': 'no speedup'}
        for _ in range(2):
            with self.assertRaises(StageReviewError):
                flow.prepare(RID)
        self.model.assert_called_once()
        self.measure.assert_called_once()
        self.publish.assert_not_called()
        self.assertEqual(automation()['history'][0]['status'], 'failed')

    def test_lost_measurement_receipt_stops_instead_of_repairing_or_replaying(self):
        runs.create(RID, paa.PAARunCreate(**AUTO))
        self.measure.side_effect = StageReviewError('SSH disconnected')
        for _ in range(2):
            with self.assertRaises(StageReviewError):
                flow.prepare(RID)
        with self.assertRaises(HTTPException) as denied:
            runs.resume(RID)
        self.assertEqual(denied.exception.status_code, 409)
        self.assertEqual(automation()['history'][0]['status'], 'unknown')
        self.model.assert_called_once()
        self.measure.assert_called_once()
        self.publish.assert_not_called()

    def test_expiry_during_validation_prevents_gpu_execution(self):
        runs.create(RID, paa.PAARunCreate(**AUTO))
        with patch.object(time, 'time', return_value=time.time()) as clock:
            def expire(*args):
                clock.return_value += 3600
                return staged(1)

            self.stage.side_effect = expire
            with self.assertRaises(StageReviewError):
                flow.prepare(RID)
            self.assertEqual(automation()['phase'], 'expired')
        self.measure.assert_not_called()
        self.publish.assert_not_called()

    def test_changed_binding_blocks_publication_and_hides_code(self):
        runs.create(RID, paa.PAARunCreate(**AUTO))

        def switch_site(*args):
            os.environ['PAA_AGH_BINDING'] = 'another-site'
            return {'passed': True}

        self.measure.side_effect = switch_site
        with self.assertRaises(StageReviewError):
            flow.prepare(RID)
        self.measure.assert_called_once()
        self.publish.assert_not_called()
        self.assertNotIn('drafts', automation())
        with self.assertRaises(HTTPException) as hidden:
            runs.attempt_drafts(RID, 1)
        self.assertEqual(hidden.exception.status_code, 404)


if __name__ == '__main__':
    unittest.main()
