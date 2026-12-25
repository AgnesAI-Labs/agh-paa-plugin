"""新增：用模拟的实验主机测试自主研究入口、授权和模型指纹，不使用 GPU。"""
import asyncio
import json
import os
from pathlib import Path
import sys

import pytest
from fastapi import HTTPException, Response
from pydantic import ValidationError

from api import auto_drive, dev_candidate, main, paa, runner, s3_auto, store
from test_development import job
from test_gpu_reservations import submit
from test_runner_integration import temp_store


@pytest.mark.parametrize('model', [paa.PAARunCreate, main.TaskCreate])
def test_only_boolean_authorizes_capture(model):
    request = dict(model='Qwen/Qwen3.5-9B', objective='tpot')
    assert model(**request).auto_capture is False
    for invalid in ('true', 'false', 1, 0, None):
        with pytest.raises(ValidationError):
            model(**request, auto_capture=invalid)


# 新增：两个提交入口都不能仅靠策略名字、字符串或数字获得补采授权。
@pytest.mark.parametrize('model', [paa.PAARunCreate, main.TaskCreate])
def test_demand_requires_explicit_consent(model):
    request = dict(model='Qwen/Qwen3.5-9B', objective='tpot')
    assert model(**request, auto_capture=True).capture_policy is None
    assert model(**request, auto_capture=True, capture_policy='on_demand').capture_policy == 'on_demand'
    for bad in ({}, {'auto_capture':False}, {'auto_capture':1}, {'auto_capture':'true'}):
        with pytest.raises(ValidationError):
            model(**request, **bad, capture_policy='on_demand')
    with pytest.raises(ValidationError):
        model(**request, auto_capture=True, capture_policy='unknown')


@pytest.mark.parametrize('policy', [None, 'on_demand'])
def test_capture_policy_frozen_on_submit(submit, monkeypatch, tmp_path, policy):
    monkeypatch.setattr(auto_drive, 'LOG_ROOT', tmp_path/'logs')
    monkeypatch.setattr(auto_drive, 'driver_env', lambda: {})
    started = []
    monkeypatch.setattr(auto_drive, 'start_driver', lambda rid, env: started.append(rid))
    def send(value):
        req = paa.PAARunCreate(model='Qwen/Qwen3.5-9B', auto_capture=True, capture_policy=value)
        return asyncio.run(paa.submit_run(req, Response(), 'same-key'))
    result = send(policy)
    path = Path(os.environ['PAA_RUNS_ROOT'])/result['run_id']/'state.json'
    original = path.read_bytes()
    state = json.loads(original)
    assert result.get('capture_policy') == state.get('capture_policy') == policy
    assert ('capture_policy' in state) == (policy is not None)
    assert send(policy) == result
    with pytest.raises(HTTPException, match='补采授权') as err:
        send(None if policy else 'on_demand')
    assert err.value.status_code == 409 and path.read_bytes() == original and started == [result['run_id']]


def test_non_http_capture_cannot_elevate_policy(temp_store):
    with pytest.raises(HTTPException) as err:
        paa.validate_task_request(dict(paa.SUPPORTED_TASK_PROFILE, capture_policy='on_demand'))
    assert err.value.status_code == 422
    tid = store.create(**paa.SUPPORTED_TASK_PROFILE, budget_minutes=60, auto_capture=True)
    with pytest.raises(ValueError, match='补采'):
        store.update(tid, payload_patch={'capture_policy':'on_demand'})
    assert store.get(tid)['payload'] == {'auto_capture': True}


@pytest.mark.parametrize('allowed', [False, True])
def test_authorization_frozen_on_submit(submit, monkeypatch, tmp_path, allowed):
    # 通过控制台提交入口创建，模拟推进器，不触发真实实验。
    monkeypatch.setattr(auto_drive, 'LOG_ROOT', tmp_path/'logs')
    monkeypatch.setattr(auto_drive, 'driver_env', lambda: {})
    started = []
    monkeypatch.setattr(auto_drive, 'start_driver', lambda rid, env: started.append(rid))
    request = paa.PAARunCreate(model='Qwen/Qwen3.5-9B', auto_capture=allowed)
    def send(value):
        return asyncio.run(paa.submit_run(request.model_copy(update={'auto_capture':value}), Response(), 'same-key'))
    result = send(allowed)
    assert 'patch_warning' not in result and 'patch_gpu_counts' not in result
    assert result['candidate_policy'] == 'research_only' and result['auto_capture'] is allowed
    path = Path(os.environ['PAA_RUNS_ROOT'])/result['run_id']/'state.json'
    original = path.read_bytes()
    state = json.loads(original)
    assert state['candidate_policy'] == 'research_only' and state['auto_capture'] is allowed
    assert send(allowed) == result
    with pytest.raises(HTTPException, match='补采授权') as err:
        send(not allowed)
    assert err.value.status_code == 409 and path.read_bytes() == original and started == [result['run_id']]

    # 旧任务即使使用相同提交编号，也不应补写新策略或授权。
    state.pop('candidate_policy')
    state.pop('auto_capture')
    path.write_text(json.dumps(state))
    original = path.read_bytes()
    legacy = send(False)
    assert legacy['candidate_policy'] is None and legacy['auto_capture'] is False
    assert path.read_bytes() == original and started == [result['run_id']]


def test_preset_config_frozen_and_checked(submit, tmp_path):
    model = tmp_path/'Qwen3.5-9B'
    model.mkdir()
    config = model/'config.json'
    config.write_text(json.dumps(dict(model_type='qwen3_5', dtype='bfloat16',
                                      vocab_size=150000, max_position_embeddings=8192)))
    (model/'tokenizer.json').write_text('{}')
    (model/'chat_template.jinja').write_text('test')
    template = Path(os.environ['PAA_SITE_CONFIG'])
    site = json.loads(template.read_bytes())
    site['stack']['model'].update(path=str(model), quant='BF16')
    site['workload'] = {'ctx': 1024}
    template.write_text(json.dumps(site))
    run = submit('preset')
    state = json.loads((run/'state.json').read_bytes())
    assert state['model_config_sha256'] == dev_candidate.sha(config)
    assert 'config_sha256' not in json.loads((run/'site.json').read_bytes())['stack']['model']
    assert state['auto_capture'] is False


def test_dev_checks_both_model_fingerprints(job):
    # 原模板不声明指纹时必须使用创建任务时保存的指纹，不能信任当前文件。
    read, dump, sha = dev_candidate.read, dev_candidate.dump, dev_candidate.sha
    site, state = read(job/'site.json'), read(job/'state.json')
    original = site['stack']['model'].pop('config_sha256')
    state['model_config_sha256'] = original
    dump(job/'site.json', site)
    state['site_sha256'] = sha(job/'site.json')
    dump(job/'state.json', state)
    path = job/'S3/api-screening/summary.json'
    summary = read(path)
    summary['source_sha256']['site.json'] = state['site_sha256']
    dump(path, summary)
    assert dev_candidate.evidence(job)[2]['model_config_sha256'] == original
    config = Path(site['stack']['model']['path'])/'config.json'
    config.write_text('{}')
    with pytest.raises(ValueError, match='模型配置'):
        dev_candidate.evidence(job)


# 修改：旧队列只有布尔值，不能因新版程序接手自动扩大授权。
@pytest.mark.parametrize('policy', [None, 'on_demand'])
@pytest.mark.parametrize('available', [False, True])
def test_task_uses_path_or_stops_without_fallback(temp_store, monkeypatch, available, policy):
    monkeypatch.delenv('PAA_OPENCODE_BIN', raising=False)
    monkeypatch.delenv('PAA_DRIVER', raising=False)
    monkeypatch.setattr(runner.shutil, 'which', lambda name: sys.executable if available else None)
    events = []
    rid = '20261223-api-' + '1'*24
    def create(key, *, request):
        assert request['auto_capture'] is True
        assert request.get('capture_policy') == policy
        assert ('capture_policy' in request) == (policy is not None)
        return dict(run_id=rid, created=True)
    snapshots = iter([dict(status='needs_human', next_stage='S3', required_action='review_s3_candidates',
                           candidate_policy='research_only', completed_stages=['S0', 'S1', 'S2']),
                      dict(status='candidate_closed', candidate_result='fail')])
    monkeypatch.setattr(paa, '_create_run', create)
    monkeypatch.setattr(paa, '_read_snapshot', lambda *a, **kw: next(snapshots))
    # 新增：自动处理中的 S3 不能提前发出人工审批通知。
    updates = []
    save = store.update
    def observe(task_id, **kw):
        updates.append(kw.get('status'))
        return save(task_id, **kw)
    monkeypatch.setattr(store, 'update', observe)
    monkeypatch.setattr(auto_drive, 'prepare_candidate', lambda run: events.append(run))
    monkeypatch.setattr(s3_auto, 'auto_review_s3', lambda run, cli: events.append(cli))
    async def launch():
        before = asyncio.all_tasks()
        result = await main.create_task(main.TaskCreate(**paa.SUPPORTED_TASK_PROFILE,
                                                      auto_capture=True, capture_policy=policy))
        await asyncio.gather(*(asyncio.all_tasks()-before))
        return store.get(result.task_id)
    row = asyncio.run(launch())
    assert row['payload'].get('capture_policy') == policy
    if available:
        assert events == [rid, sys.executable]
        assert 'needs_human' not in updates
        assert row['status'] == 'succeeded_no_gain'
    else:
        assert not events and row['status'] == 'needs_human'
        assert 'OpenCode' in row['payload']['reason']



def test_tasks_owner_cannot_be_taken_over_by_console(submit,monkeypatch):
    # 由任务入口创建后，即使用同一编号也不能切换到控制台的自动推进。
    key = 't_101010101010'
    request = dict(paa.SUPPORTED_TASK_PROFILE, task_managed=True)
    rid = paa._create_run(key,request=request)['run_id']
    run = Path(os.environ['PAA_RUNS_ROOT'])/rid
    assert dev_candidate.read(run/'state.json')['task_owner'] == key
    with pytest.raises(HTTPException,match='另一任务入口'):
        paa._create_run(key,request=paa.SUPPORTED_TASK_PROFILE)
    data = dict(run_id=rid, task_managed=True, candidate_policy='research_only', managed=True,
                control='resume', next_stage='S3', status='needs_human', required_action='review_s3_candidates')
    monkeypatch.setattr(paa,'_run_paa',lambda *a,**k:[data.copy()])
    assert 'control' not in paa._query_runs('',str(run.parent),rid,'status',1)[0]
    monkeypatch.setattr(paa,'_read_snapshot',lambda *a,**kw:data)
    with pytest.raises(HTTPException,match='原任务入口'):
        paa._control_run(rid,'resume')


def test_cancel_during_development_skips_probe(temp_store,monkeypatch):
    monkeypatch.setenv('PAA_OPENCODE_BIN',sys.executable)
    tid = store.create(**paa.SUPPORTED_TASK_PROFILE,budget_minutes=60)
    rid = '20261223-api-' + '1'*24
    state = dict(status='needs_human',next_stage='S3',required_action='review_s3_candidates',
                 candidate_policy='research_only',completed_stages=['S0','S1','S2'])
    monkeypatch.setattr(paa,'_read_snapshot',lambda *a,**kw:state)
    monkeypatch.setattr(auto_drive,'prepare_candidate',lambda _:asyncio.run(main.cancel_task(tid)))
    monkeypatch.setattr(s3_auto,'auto_review_s3',lambda *a:pytest.fail('取消后不得启动新的测试'))
    asyncio.run(runner.run_task(tid,resume_run_id=rid))
    assert store.get(tid)['status'] == 'cancelled'
