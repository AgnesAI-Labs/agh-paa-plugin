"""OCR 有效问题回归；所有状态、文件和进程均使用隔离数据。"""
import ast
import asyncio
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import threading
import time

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

from api import main, paa, runner, store, task_execution
from api.paa_s1 import S1_HOST


@pytest.fixture(autouse=True)
def database(tmp_path, monkeypatch):
    local = threading.local()
    monkeypatch.setattr(store, '_local', local)
    monkeypatch.setattr(store, 'DB_PATH', tmp_path/'tasks.db')
    store.init()
    yield
    if hasattr(local, 'conn'):
        local.conn.close()


def task():
    return store.create(**paa.SUPPORTED_TASK_PROFILE, budget_minutes=1)


def test_duplicate_approval_and_direct_runner_are_blocked(monkeypatch):
    tid = task()
    store.update(tid, status='needs_human', payload_patch={'run_id':'r', 'required_action':'confirm_s0_protocol'})
    entered, release = threading.Event(), threading.Event()
    dispatches = []
    snapshot = dict(status='needs_human', next_stage='S0', required_action='confirm_s0_protocol')
    monkeypatch.setattr(paa, '_read_snapshot', lambda *a, **k: snapshot)
    def dispatch(*args):
        dispatches.append(args)
        entered.set()
        assert release.wait(5)
        return {'status':'queued'}
    monkeypatch.setattr(runner, 'dispatch', dispatch)
    monkeypatch.setattr(runner, 'POLL_SECONDS', 0)

    async def scenario():
        before = set(asyncio.all_tasks())
        try:
            await main.approve_task(tid, 'approve', 'test')
            assert await asyncio.to_thread(entered.wait, 3)
            assert store.get(tid)['status'] == 'running'
            with pytest.raises(HTTPException) as error:
                await main.approve_task(tid, 'approve', 'duplicate')
            assert error.value.status_code == 409
            await runner.run_task(tid, resume_run_id='r')
        finally:
            release.set()
        await asyncio.wait_for(asyncio.gather(*(set(asyncio.all_tasks())-before)), 5)
    asyncio.run(scenario())
    assert len(dispatches) == 1


def test_execution_lock_crosses_processes_and_releases():
    tid = task()
    code = ('from pathlib import Path; from api import store,task_execution; import sys; '
            'store.DB_PATH=Path(sys.argv[1]); print(task_execution.is_active(sys.argv[2]))')
    def probe():
        return subprocess.check_output([sys.executable,'-c',code,str(store.DB_PATH),tid], text=True).strip()
    with task_execution.claim(tid) as held:
        assert held
        assert probe() == 'True'
        store.update(tid,status='running')
        store.init()
        assert store.get(tid)['status'] == 'running'
    assert probe() == 'False'
    store.init()
    row = store.get(tid)
    assert row['status'] == 'failed' and row['finished_at'] is not None


def test_cancelled_create_keeps_remote_id_without_resurrection(monkeypatch):
    tid = task()
    entered, release = threading.Event(), threading.Event()
    def create(*a, **k):
        entered.set()
        assert release.wait(5)
        return {'run_id':'created-remotely'}
    monkeypatch.setattr(paa,'_create_run',create)
    monkeypatch.setattr(paa,'_read_snapshot',lambda *a,**k:pytest.fail('cancelled run must not advance'))
    async def scenario():
        running=asyncio.create_task(runner.run_task(tid))
        try:
            assert await asyncio.to_thread(entered.wait,3)
            await main.cancel_task(tid)
        finally:
            release.set()
        await asyncio.wait_for(running,5)
    asyncio.run(scenario())
    row=store.get(tid)
    assert row['status']=='cancelled'
    assert row['payload']['run_id']=='created-remotely'
    assert row['payload']['reason']=='已取消，停止后续推进'
    store.attach_run(tid,'different')
    assert store.get(tid)['payload']['run_id']=='created-remotely'


def test_resume_does_not_reset_budget(monkeypatch):
    tid=task()
    store.update(tid,started_at=time.time()-10000)
    monkeypatch.setattr(paa,'_read_snapshot',lambda *a,**k:dict(status='pending',next_stage='S0'))
    monkeypatch.setattr(runner,'dispatch',lambda *a,**k:pytest.fail('expired budget must not dispatch'))
    asyncio.run(runner.run_task(tid,resume_run_id='r'))
    assert '超过预算' in store.get(tid)['payload']['reason']


@pytest.mark.parametrize('limit',[-1,0,101,10**30])
def test_invalid_list_limit_returns_422(limit):
    with TestClient(main.app) as client:
        assert client.get('/v1/tasks',params={'limit':limit}).status_code==422


def write(path,value):
    path.parent.mkdir(parents=True,exist_ok=True)
    path.write_text(json.dumps(value),encoding='utf-8')


def test_bad_run_isolated_and_configured_deleted_run_hidden(tmp_path,monkeypatch,capsys):
    good=tmp_path/('20261209-api-'+'a'*24)
    bad=tmp_path/('20261209-api-'+'b'*24)
    write(good/'state.json',dict(name='good',stages={},cands={}))
    write(good/'site.json',{'stack':{'model':{'name':'Qwen'}}})
    bad.mkdir()
    (bad/'state.json').write_text('broken',encoding='utf-8')
    monkeypatch.setattr(sys,'argv',['query',str(bad),str(tmp_path),'','status','20'])
    exec(paa.READ_SNAPSHOT,{})
    rows=json.loads(capsys.readouterr().out)
    assert len(rows)==2
    assert next(r for r in rows if r['run_id']==good.name)['model']=='Qwen'
    assert next(r for r in rows if r['run_id']==bad.name)['read_error']=='JSONDecodeError'
    (bad/'.api-deleted').touch()
    exec(paa.READ_SNAPSHOT,{})
    assert [r['run_id'] for r in json.loads(capsys.readouterr().out)]==[good.name]


def test_configured_managed_lookup_uses_deletion_check(monkeypatch):
    rid='20261209-api-'+'a'*24
    monkeypatch.setenv('PAA_RUN_DIR','/runs/'+rid)
    monkeypatch.setenv('PAA_RUNS_ROOT','/runs')
    monkeypatch.setenv('PAA_SSH_TARGET','isolated')
    calls=[]
    monkeypatch.setattr(paa,'_query_runs',lambda *args:calls.append(args) or [])
    with pytest.raises(HTTPException) as error:
        paa._read_snapshot(rid)
    assert error.value.status_code==404
    assert calls[0][:3]==('','/runs',rid)


def test_failed_review_write_is_retryable(tmp_path,monkeypatch):
    stage=tmp_path/'S1'
    stage.mkdir()
    aa=stage/'aa.json';quality=stage/'quality_aa.json';receipt=stage/'review.json'
    write(aa,{'abort':False,'s_gate':0,'phases':{}})
    write(quality,{})
    write(tmp_path/'site.json',{'gates':{'aa_max_sd':1}})
    function=next(n for n in ast.parse(S1_HOST).body if isinstance(n,ast.FunctionDef) and n.name=='review')
    results=[]
    ns=dict(Path=Path,json=json,hashlib=hashlib,os=os,sys=sys,subprocess=subprocess,
            stage=stage,run=tmp_path,driver=tmp_path/'driver.py',aa_file=aa,quality_file=quality,
            review_file=receipt,read=lambda p:json.loads(p.read_text()),
            outcome=lambda *a,**k:results.append((a,k)))
    exec(compile(ast.Module(body=[function],type_ignores=[]),'<review>','exec'),ns)
    original=json.dump
    def broken(value,output,**kwargs):
        output.write('{')
        raise OSError('disk failed')
    monkeypatch.setattr(json,'dump',broken)
    args=({'stages':{}},'stop',hashlib.sha256(aa.read_bytes()).hexdigest(),'test','test')
    with pytest.raises(OSError):ns['review'](*args)
    assert not receipt.exists()
    assert not list(stage.glob('.review-*'))
    monkeypatch.setattr(json,'dump',original)
    ns['review'](*args)
    assert json.loads(receipt.read_text())['decision']=='stop'
