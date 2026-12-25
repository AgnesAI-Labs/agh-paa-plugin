"""审查问题回归：临时数据库和真实拼接脚本；不启动 GPU 或访问实验数据。"""
from __future__ import annotations

import ast
import asyncio
import copy
import hashlib
import json
import math
from pathlib import Path
import subprocess
import sys
import types

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

from api import main, paa, runner, store
from api.paa_s5_api import S5_API_SHARED, S5_API_WORKER
from api.paa_s67 import START_S6
from tools import abandon_candidate, drive_run


@pytest.fixture(autouse=True)  # 修改：本文件全部测试自动使用临时数据库。
def database(tmp_path, monkeypatch):
    if hasattr(store._local, 'conn'):
        store._local.conn.close()
        del store._local.conn
    monkeypatch.setattr(store, 'DB_PATH', tmp_path / 'tasks.db')
    runner._cancel_flags.clear()
    store.init()
    yield
    if hasattr(store._local, 'conn'):
        store._local.conn.close()
        del store._local.conn
    runner._cancel_flags.clear()


def task():
    return store.create(**paa.SUPPORTED_TASK_PROFILE, budget_minutes=120)


def fake_fcntl(monkeypatch):
    stub = types.ModuleType('fcntl')
    stub.LOCK_EX, stub.LOCK_NB = 2, 4
    stub.flock = lambda *_: None
    monkeypatch.setitem(sys.modules, 'fcntl', stub)


def test_s6_host_launches_once_and_preserves_existing_evidence(tmp_path, monkeypatch, capsys):
    """执行整个 S6 host 脚本，验证不会在写状态时失败或重复启动。"""
    rid = '20261209-api-' + 'a' * 24
    run = tmp_path / rid
    run.mkdir()
    (run / 'state.json').write_text(json.dumps({
        'current_cand': 'C', 'cands': {'C': {'stages': {'S5': {'verdict': 'pass'}}}},
    }), encoding='utf-8')
    driver = tmp_path / 'driver.py'
    driver.touch()
    fake_fcntl(monkeypatch)
    launches = []
    monkeypatch.setattr(subprocess, 'Popen', lambda *args, **kwargs: launches.append((args, kwargs)))
    monkeypatch.setattr(sys, 'argv', ['host', str(tmp_path), rid, str(driver), '同意', 'C'])
    exec(START_S6, {'WORKER': 'not executed'})
    assert json.loads(capsys.readouterr().out)['status'] == 'queued'
    status_file = run / 'S6-api/status.json'
    before = status_file.read_bytes()
    assert json.loads(before) == {'status': 'queued', 'step': 'freeze'}
    assert len(launches) == 1
    exec(START_S6, {'WORKER': 'not executed'})
    assert json.loads(capsys.readouterr().out)['reason'] == 'existing_s6_evidence'
    assert status_file.read_bytes() == before
    assert len(launches) == 1


@pytest.mark.parametrize('binding,expected_dispatches', [
    ({'run_id': 'r1', 'required_action': 'confirm_s0_protocol'}, ['s0']),
    ({'run_id': 'another', 'required_action': 'confirm_s0_protocol'}, []),
    ({'run_id': 'r1', 'required_action': 'review_s2_evidence'}, []),
    ({}, []),
])
def test_approval_is_bound_and_consumed(database, monkeypatch, binding, expected_dispatches):
    tid = task()
    store.update(tid, payload_patch={'approval': {'decision': 'approve', **binding}})
    dispatched = []

    def snapshot(*args, **kwargs):
        action = 'review_s0_smoke' if dispatched else 'confirm_s0_protocol'
        return dict(status='needs_human', next_stage='S0', required_action=action,
                    completed_stages=[])

    def dispatch(step, run_id, decision):
        assert store.get(tid)['payload']['approval'] is None
        assert decision == 'approve'
        dispatched.append(step)
        return {'status': 'queued'}

    monkeypatch.setattr(paa, '_read_snapshot', snapshot)
    monkeypatch.setattr(runner, 'dispatch', dispatch)
    monkeypatch.setattr(runner, 'POLL_SECONDS', 0)
    asyncio.run(runner.run_task(tid, resume_run_id='r1'))
    row = store.get(tid)
    assert dispatched == expected_dispatches
    assert row['status'] == 'needs_human'
    if dispatched:
        assert row['payload']['required_action'] == 'review_s0_smoke'
        assert row['payload']['last_approval']['required_action'] == 'confirm_s0_protocol'


def test_approve_endpoint_records_scope(database, monkeypatch):
    tid = task()
    store.update(tid, status='needs_human', payload_patch={
        'run_id': 'r1', 'required_action': 'confirm_s0_protocol',
    })
    monkeypatch.setattr(main.asyncio, 'create_task', lambda coro: coro.close())
    asyncio.run(main.approve_task(tid, 'approve', '已核对'))
    assert store.get(tid)['payload']['approval'] == {
        'run_id': 'r1', 'required_action': 'confirm_s0_protocol',
        'decision': 'approve', 'note': '已核对',
    }


@pytest.mark.parametrize('override', [
    {'model': 'Qwen/Qwen3-8B'}, {'objective': 'ttft'},
    {'objective': 'throughput'}, {'gpu_num': 0}, {'base_image': 'custom:latest'},
])
def test_unsupported_submission_creates_nothing(database, monkeypatch, override):
    def forbidden(*args, **kwargs):
        pytest.fail('不支持的请求不应创建任务或调用远端')

    monkeypatch.setattr(paa, '_run_paa', forbidden)
    monkeypatch.setattr(store, 'create', forbidden)
    with TestClient(main.app) as client:
        response = client.post('/v1/tasks', json={**paa.SUPPORTED_TASK_PROFILE, **override})
    assert response.status_code == 422
    assert store.list_recent() == []


def test_supported_submission_reaches_creation_with_same_parameters(database, monkeypatch):
    for name in ('PAA_RUNS_ROOT', 'PAA_DRIVER', 'PAA_SITE_CONFIG'):
        monkeypatch.setenv(name, '/' + name.lower())
    captured = []

    def remote(script, args, *rest, **kwargs):
        captured.append((script, args))
        return {'run_id': 'r1', 'created': True}

    monkeypatch.setattr(paa, '_run_paa', remote)
    monkeypatch.setattr(paa, '_read_snapshot', lambda *a, **k: {
        'status': 'needs_human', 'required_action': 'confirm_s0_protocol',
        'next_stage': 'S0', 'completed_stages': [],
    })
    tid = task()
    asyncio.run(runner.run_task(tid))
    assert len(captured) == 1
    assert captured[0][0] == paa.CREATE_RUN
    assert json.loads(captured[0][1][-1]) == paa.SUPPORTED_TASK_PROFILE
    assert store.get(tid)['status'] == 'needs_human'


@pytest.mark.parametrize('mismatch', ['model', 'gpu', 'tp', 'objective'])
def test_remote_create_rejects_mismatched_template_before_writing(tmp_path, monkeypatch, mismatch):
    """验证真实 CREATE_RUN 脚本的边界，不允许错误模板创建 run。"""
    fake_fcntl(monkeypatch)
    driver = tmp_path / 'driver.py'
    driver.touch()
    site = {'stack': {'model': {'name': 'Qwen3.5-9B'}}, 'gpus': '0',
            'server': {'args': ['--tp-size', '1']},
            'gates': {'primary': [['P1', 'tpot_tokw'], ['P2', 'e2e_mean']]}}
    if mismatch == 'model':
        site['stack']['model']['name'] = 'Qwen3-8B'
    elif mismatch == 'gpu':
        site['gpus'] = '0,1'
    elif mismatch == 'tp':
        site['server']['args'] = ['--tp-size', '2']
    else:
        site['gates']['primary'] = [['P1', 'ttft_p50']]
    template = tmp_path / 'site.json'
    template.write_text(json.dumps(site), encoding='utf-8')
    root = tmp_path / 'runs'
    monkeypatch.setattr(sys, 'argv', ['create', str(root), str(driver), str(template),
                                    'api-test', json.dumps(paa.SUPPORTED_TASK_PROFILE)])
    with pytest.raises(ValueError, match='does not match'):
        exec(paa.CREATE_RUN, {})
    assert not root.exists()


def test_s4_dispatch_uses_selected_candidate_without_faking_active_candidate(monkeypatch):
    for name in ('PAA_RUNS_ROOT', 'PAA_RUN_DIR', 'PAA_DRIVER'):
        monkeypatch.setenv(name, '/test')
    monkeypatch.setattr(paa, '_read_snapshot', lambda *a, **k: {
        'candidate': None, 's4': {'eligible_candidate': 'SELECTED'},
    })
    captured = []
    monkeypatch.setattr(paa, '_run_paa', lambda script, args, *a, **k:
                        captured.append(args) or {'status': 'queued'})
    assert runner.dispatch('s4', 'r1')['status'] == 'queued'
    assert captured[0][4] == 'SELECTED'
    assert runner._current_candidate('r1') is None


def test_cancel_waiting_task_updates_database_without_a_worker(database):
    tid = task()
    store.update(tid, status='needs_human', payload_patch={
        'run_id': 'r1', 'required_action': 'accept_baseline', 'approval': {'decision': 'continue'},
    })
    response = asyncio.run(main.cancel_task(tid))
    assert response.status.value == 'cancelled'
    row = store.get(tid)
    assert row['status'] == 'cancelled' and row['finished_at']
    assert row['payload']['approval'] is None
    assert tid not in runner._cancel_flags


def test_abandon_reaches_execution_channel(monkeypatch):
    monkeypatch.setenv('PAA_RUNS_ROOT', '/runs')
    captured = []
    monkeypatch.setattr(paa, '_run_paa', lambda script, args, *a, **k:
                        captured.append(args) or {'status': 'abandoned'})
    assert abandon_candidate.abandon('r1', 'C', '没有收益')['status'] == 'abandoned'
    assert captured == [['/runs', 'r1', 'C', '没有收益', '']]


def test_idle_failure_keeps_actual_stage_context(database, monkeypatch):
    tid = task()
    monkeypatch.setattr(paa, '_read_snapshot', lambda *a, **k: {
        'status': 'pending', 'next_stage': None, 'completed_stages': ['S0', 'S1'],
    })
    monkeypatch.setattr(runner, 'IDLE_LIMIT', 0)
    asyncio.run(runner.run_task(tid, resume_run_id='r1'))
    reason = store.get(tid)['payload']['reason']
    assert '流程停滞' in reason and "['S0', 'S1']" in reason
    assert 'NameError' not in reason


def test_worker_logs_survive_real_json_channel(tmp_path, monkeypatch):
    monkeypatch.delenv('PAA_SSH_TARGET', raising=False)
    monkeypatch.setenv('PAA_RUNS_ROOT', str(tmp_path))
    folder = tmp_path / 'r1/S5-api'
    folder.mkdir(parents=True)
    (folder / 'worker.log').write_text('旧行\n中文错误 "quoted"\nlast line\n', encoding='utf-8')
    result = drive_run.worker_tail('r1', 2)
    assert '日志读取失败' not in result
    assert 'S5-api/worker.log' in result and 'last line' in result
    assert '旧行' not in result


def s5_namespace(tmp_path, changed=False):
    """抽取真实 worker 中的函数，固定外部依赖以测试冻结行为。"""
    run = tmp_path / 'run'
    (run / 'S2').mkdir(parents=True)
    work = run / 'S5-api'
    work.mkdir()
    site = {'gates': {'primary': [['P1', 'tpot_tokw'], ['P2', 'e2e_mean']],
                      'ni': [['ttft_p50', 0.01]]}}
    (run / 'site.json').write_text(json.dumps(site), encoding='utf-8')
    digest = hashlib.sha256((run / 'site.json').read_bytes()).hexdigest()
    (run / 'state.json').write_text(json.dumps({'site_sha256': digest}), encoding='utf-8')
    (run / 'S2/diagnose-frozen.json').write_text(json.dumps({
        'site_sha256': digest, 'nsys_window_s': [400, 600],
    }), encoding='utf-8')
    selected = copy.deepcopy(site['gates'])
    if changed:
        selected['primary'] = [['P1', 'tpot_tokw']]
    ns = dict(run=run, work=work, stage=run/'cand/C/S5', math=math,
              pin_sglang_source=lambda *a: {'commit': 'pinned'},
              gates_revision_files=lambda *a: {}, effective_gates=lambda *a: selected)
    exec(S5_API_SHARED, ns)
    tree = ast.parse(S5_API_WORKER)
    function = next(n for n in tree.body if isinstance(n, ast.FunctionDef) and n.name == 'freeze_inputs')
    exec(compile(ast.Module(body=[function], type_ignores=[]), '<S5 freeze>', 'exec'), ns)
    return ns, site


def test_s5_keeps_both_primary_gates_and_writes_no_revision(tmp_path):
    ns, site = s5_namespace(tmp_path)
    before = (ns['run'] / 'site.json').read_bytes()
    ns['freeze_inputs'](site)
    plan = json.loads((ns['work'] / 'plan.json').read_text(encoding='utf-8'))
    assert plan['gates'] == site['gates']
    assert plan['p2_role'] == 'frozen_site'
    assert (ns['run'] / 'site.json').read_bytes() == before
    assert not list(ns['run'].glob('freeze/gates-revision-*.json'))


def test_s5_rejects_changed_gates_without_rewriting_evidence(tmp_path):
    ns, site = s5_namespace(tmp_path, changed=True)
    with pytest.raises(ValueError, match='explicit review'):
        ns['freeze_inputs'](site)
    assert not (ns['work'] / 'plan.json').exists()


def test_s5_api_rejects_stress_only_request():
    with TestClient(main.app) as client:
        response = client.post('/v1/paa/runs/20261209-api-'+'a'*24+'/s5', json={
            'launch_config': 'frozen_site', 'p2_role': 'stress_only', 'confirmation': '同意',
        })
    assert response.status_code == 422
