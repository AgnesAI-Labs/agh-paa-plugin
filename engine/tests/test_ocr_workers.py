"""阶段结束语义和入口参数的隔离回归，不调用真实 GPU。"""
import ast
from contextlib import nullcontext
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import types

import pytest

from api.paa_s5_api import S5_AB_DRIVER, S5_API_WORKER
from api.paa_s4 import S4_COMMON, S4_WORKER
from tools import drive_run


def write(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value,ensure_ascii=False),encoding='utf-8')


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


@pytest.mark.parametrize('case',['pass','gate_fail','crash','cleanup_error','incomplete','changed'])
def test_ab_completion_requires_clean_finish(tmp_path,monkeypatch,case):
    run=tmp_path/'run';work=run/'S5-api';stage=run/'cand/C/S5'
    work.mkdir(parents=True)
    write(stage/'ab-frozen.json',{'sessions':[['O0','O']]})
    for name in ('P1.json','P2.json'):
        write(stage/'O0'/name,{'rows':[]})
    write(stage/'O0/done.json',{'files':{n:sha(stage/'O0'/n) for n in ('P1.json','P2.json')}})
    if case=='incomplete':(stage/'O0/done.json').unlink()
    if case=='changed':write(stage/'O0/P1.json',{'changed':True})
    monkeypatch.setitem(sys.modules,'fcntl',types.SimpleNamespace(LOCK_EX=1,flock=lambda *a:None))
    drive=types.ModuleType('drive');gpu=types.ModuleType('gpu_lock')
    drive.session=lambda *a,**k:None
    drive.plan=lambda _:dict(destination=stage,site={'gpus':[0],'port':1},sessions=[('O0','O')])
    drive.lock=lambda _:nullcontext()
    drive.contract=lambda _:None
    drive.consume_launch_confirmation=lambda _:None
    gpu.hold=lambda *a,**k:nullcontext()
    stopped=[]
    def stop():
        stopped.append(True)
        if case=='cleanup_error':raise RuntimeError('cleanup failed')
    drive.runtime=lambda _:types.SimpleNamespace(Workload=lambda _:None,stop=stop)
    def ab(*args):
        stats={'overall':'性能未通过' if case=='gate_fail' else '性能通过'}
        write(stage/'statistics.json',stats)
        if case=='gate_fail':
            write(stage/'analysis.json',stats)
            raise ValueError('performance gates not passed; stop and report')
        if case=='crash':raise RuntimeError('unexpected exit')
    drive.ab=ab
    monkeypatch.setitem(sys.modules,'drive',drive)
    monkeypatch.setitem(sys.modules,'gpu_lock',gpu)
    monkeypatch.setattr(sys,'argv',['worker',str(run),str(work),'C'])
    if case in ('pass','gate_fail'):
        exec(S5_AB_DRIVER,{})
        receipt=json.loads((work/'ab-completion.json').read_text(encoding='utf-8'))
        assert receipt['verdict']==('性能通过' if case=='pass' else '性能未通过')
        assert receipt['statistics_sha256']==sha(stage/'statistics.json')
    else:
        with pytest.raises((OSError,RuntimeError,ValueError)):
            exec(S5_AB_DRIVER,{})
        assert not (work/'ab-completion.json').exists()
    assert stopped==[True]


def test_ab_exit_42_cannot_register_performance_failure(tmp_path):
    run=tmp_path/'run';work=run/'S5-api';stage=run/'cand/C/S5'
    work.mkdir(parents=True)
    write(stage/'statistics.json',{'overall':'性能未通过'})
    calls=[];statuses=[]
    function=next(n for n in ast.parse(S5_API_WORKER).body if isinstance(n,ast.FunctionDef) and n.name=='main')
    def read(path):
        assert path==run/'site.json', 'must reject exit before reading statistics'
        return {'python':'isolated'}
    ns=dict(run=run,work=work,stage=stage,driver=tmp_path/'bin/run.py',S5_ID='C',AB_DRIVER='fake',
            sys=types.SimpleNamespace(argv=['worker'],executable='isolated'),
            os=__import__('os'),fcntl=types.SimpleNamespace(LOCK_EX=1,flock=lambda *a:None),
            status=lambda *a:statuses.append(a),read_json=read,write_new=write,
            freeze_inputs=lambda site:({},[1,2]),confirm_launch=lambda _:None,
            subprocess=types.SimpleNamespace(run=lambda *a,**k:calls.append(a) or types.SimpleNamespace(returncode=42)),
            stress_summary=lambda:pytest.fail('no summary after abnormal exit'))
    exec(compile(ast.Module(body=[function],type_ignores=[]),'<worker>','exec'),ns)
    with pytest.raises(RuntimeError,match='exit 42'):ns['main']()
    assert len(calls)==1 and statuses[-1]==('failed','ab')


def test_s4_initialization_failure_updates_the_host_directory(tmp_path,monkeypatch):
    run=tmp_path/'r';work=run/'S4-api/C'
    work.mkdir(parents=True)
    write(work/'status.json',{'status':'queued','step':'setup'})
    write(run/'state.json',{'site_sha256':'new'})
    monkeypatch.setitem(sys.modules,'fcntl',types.ModuleType('fcntl'))
    monkeypatch.setattr(sys,'argv',['worker',str(run),'driver',str(run),'CC','yes',str(work)])
    with pytest.raises(FileNotFoundError):exec(S4_WORKER,{})
    assert json.loads((work/'status.json').read_text())=={'status':'failed','step':'setup'}


def test_s4_input_cannot_overlap_output(tmp_path):
    write(tmp_path/'state.json',{'site_sha256':'new'})
    names=['cand/CC/patch.py','cand/CC/micro.py','S3/map.json']
    for name in names:write(tmp_path/name,{'input':True})
    write(tmp_path/'S3/candidates/CC/manifest.json',dict(
        study='S3',reference_patch=names[0],signature_map=names[-1],flag='CAND_CC',op_signature='x',
        pins={name:sha(tmp_path/name) for name in names},m_values=[1],n=1,k=1))
    ns={};exec(S4_COMMON,ns)
    before=(tmp_path/names[0]).read_bytes()
    with pytest.raises(ValueError,match='overlaps'):ns['s4_spec'](tmp_path,'CC')
    assert (tmp_path/names[0]).read_bytes()==before


@pytest.mark.parametrize('value',['nan','inf','-inf','0','-1'])
@pytest.mark.parametrize('option',['--poll','--max-hours'])
def test_driver_rejects_invalid_time(monkeypatch,option,value):
    monkeypatch.setattr(sys,'argv',['driver','--run','r',option+'='+value])
    monkeypatch.setattr(drive_run,'apply_defaults',lambda:pytest.fail('invalid input reached execution'))
    with pytest.raises(SystemExit) as result:drive_run.main()
    assert result.value.code==2


@pytest.mark.parametrize('status,expected,count',[('failed',6,0),('pending',5,21)])
def test_driver_failure_and_repeated_queue(monkeypatch,status,expected,count):
    monkeypatch.setattr(sys,'argv',['driver','--run','r','--poll','1'])
    monkeypatch.setattr(drive_run,'apply_defaults',lambda:{})
    monkeypatch.setattr(drive_run,'worker_tail',lambda _: 'isolated log')
    monkeypatch.setattr(drive_run.time,'sleep',lambda _:None)
    monkeypatch.setattr(drive_run.paa,'_read_snapshot',lambda *a,**k:dict(status=status,next_stage='S0'))
    calls=[]
    monkeypatch.setattr(drive_run.runner,'dispatch',lambda *a,**k:calls.append(a) or {'status':'queued'})
    assert drive_run.main()==expected
    assert len(calls)==count
