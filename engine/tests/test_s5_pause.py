"""用真实子进程验证测量边界暂停和恢复；GPU 运行时使用本地替身。"""
import json
import os
from pathlib import Path
import subprocess
import sys

from api.paa_s5_api import S5_AB_DRIVER, S5_API_PROGRESS


def prepare_process_case(tmp_path):
    work = tmp_path/'work'
    work.mkdir()
    stage = tmp_path/'stage'
    stage.mkdir()
    (stage/'ab-frozen.json').write_text('{}')
    (tmp_path/'pause-after-first').touch()
    (tmp_path/'fcntl.py').write_text('LOCK_EX=1\ndef flock(*args): pass\n')
    (tmp_path/'gpu_lock.py').write_text("""
from contextlib import contextmanager
from pathlib import Path
import os
@contextmanager
def hold(*args, **kwargs):
    p=Path(os.environ['CASE'])/'gpu-held'
    p.touch()
    try: yield
    finally: p.unlink()
""")
    (tmp_path/'drive.py').write_text("""
from pathlib import Path
from contextlib import nullcontext
from types import SimpleNamespace
import hashlib,json,os
root=Path(os.environ['CASE']);stage=root/'stage'
def plan(args):
    return dict(destination=stage,site={'gpus':'0','port':1},sessions=[('O0','O'),('Q0','Q')])
def lock(run): return nullcontext()
def contract(p): pass
def consume_launch_confirmation(p): pass
def runtime(p):
    return SimpleNamespace(Workload=lambda p:None,stop=lambda:(root/'stopped').touch())
# 修改：参数与真实 drive.session 一致。
def session(rt,p,label,arm,action,observers=(),prefix=()):
    d=stage/label
    if (d/'done.json').exists(): return
    d.mkdir()
    (d/'launch.json').write_text(json.dumps({'argv':['--max-running-requests','16']}))
    (d/'server.log').write_text('max_total_num_tokens=144256, max_running_requests=16')
    action(d)
    for name in ('P1.json','P2.json'):(d/name).write_text(json.dumps({'pid':os.getpid()}))
    (d/'done.json').write_text(json.dumps({'files':{n:hashlib.sha256((d/n).read_bytes()).hexdigest() for n in ('P1.json','P2.json')}}))
    with (root/'executed').open('a') as f:f.write(label+'\\n')
    if label=='O0' and (root/'pause-after-first').exists():
        (root/'work/pause-request.json').write_text('{}')
def ab(rt,p,workload):
    for label,arm in p['sessions']:session(rt,p,label,arm,lambda directory: None)
    (stage/'statistics.json').write_text(json.dumps({'overall':'性能通过'}))
""",encoding='utf-8')
    env=dict(os.environ, CASE=str(tmp_path), PYTHONPATH=str(tmp_path), PYTHONIOENCODING='utf-8')
    command=[sys.executable,'-c',S5_AB_DRIVER,str(tmp_path),str(work),'C']
    return command, env, work, stage


def test_process_stops_at_boundary_and_resumes_without_rewriting(tmp_path):
    command, env, work, stage = prepare_process_case(tmp_path)
    first=subprocess.run(command,env=env,capture_output=True,text=True,encoding='utf-8',timeout=20)
    assert first.returncode==75, first.stderr
    assert not (tmp_path/'gpu-held').exists()
    assert (tmp_path/'stopped').exists()
    assert not (stage/'Q0').exists()
    before={p.name:p.read_bytes() for p in (stage/'O0').iterdir()}
    (work/'pause-request.json').unlink()
    (tmp_path/'pause-after-first').unlink()
    second=subprocess.run(command,env=env,capture_output=True,text=True,encoding='utf-8',timeout=20)
    assert second.returncode==0, second.stderr
    assert before=={p.name:p.read_bytes() for p in (stage/'O0').iterdir()}
    assert (tmp_path/'executed').read_text().splitlines()==['O0','Q0']
    assert (work/'ab-completion.json').exists()
    assert not (tmp_path/'gpu-held').exists()
    assert json.loads((stage/'O0/P1.json').read_bytes())['pid'] != json.loads((stage/'Q0/P1.json').read_bytes())['pid']


def test_progress_shows_pending_pause_then_paused(tmp_path):
    work=tmp_path/'S5-api'
    work.mkdir()
    (work/'pause-capability.json').write_text('{}')
    (work/'pause-request.json').write_text('{}')
    ns={'flock_owner':lambda *a:123,'write_lock_owners':lambda:[]}
    exec(S5_API_PROGRESS,ns)
    read=lambda p:json.loads((tmp_path/p).read_bytes())
    for state,expected in [('running','pausing'),('paused','paused')]:
        (work/'status.json').write_text(json.dumps({'status':state,'step':'ab'}))
        result=ns['s5_api_progress'](tmp_path,read,{'status':'running','required_action':None},'C')
        assert result['status']==expected


# 新增：全局列表漏报时，只有本任务持有正确文件的写锁才算在运行。
def test_inherited_s5_lock_during_pause(tmp_path):
    work = tmp_path/'S5-api'
    work.mkdir()
    (work/'status.json').write_text('{"status":"running","step":"ab"}')
    (work/'pause-capability.json').touch()
    lock = tmp_path/'.api-s5.lock'
    lock.touch()
    process = tmp_path/'proc/123'
    (process/'fd').mkdir(parents=True)
    (process/'fdinfo').mkdir()
    os.link(lock, process/'fd/3')
    info = process/'fdinfo/3'
    info.write_text('lock: 1: FLOCK ADVISORY WRITE 0 00:173:123 0 EOF')
    cmd = process/'cmdline'
    cmd.write_bytes(b'python\0' + bytes(tmp_path) + b'\0')
    ns = {'flock_owner': lambda *args: None, 'write_lock_owners': dict}
    exec(S5_API_PROGRESS, ns)
    check = ns['s5_worker_locked']
    ns['s5_worker_locked'] = lambda run: check(run, tmp_path/'proc')

    def status():
        return ns['s5_api_progress'](tmp_path, lambda p: json.loads((tmp_path/p).read_bytes()),
                                     {'status': 'pending'}, 'C')['status']

    assert status() == 'running'
    (work/'pause-request.json').touch()
    assert status() == 'pausing'
    cmd.write_bytes(bytes(tmp_path) + b'-other\0')
    assert status() == 'needs_human'
    cmd.write_bytes(bytes(tmp_path) + b'\0')
    info.write_text('lock: 1: FLOCK ADVISORY READ 0 00:173:123 0 EOF')
    assert status() == 'needs_human'
    info.write_text('lock: 1: FLOCK ADVISORY WRITE 0 00:173:123 0 EOF')
    (process/'fd/3').unlink()
    (process/'fd/3').touch()
    assert status() == 'needs_human'
    cmd.unlink()
    assert status() == 'needs_human'


def test_pause_and_resume_http_routes(monkeypatch):
    from fastapi.testclient import TestClient
    from api import main, paa
    for name in ('PAA_RUNS_ROOT','PAA_DRIVER'):
        monkeypatch.setenv(name,'/test')
    calls=[]
    def remote(script,args,*rest,**kwargs):
        calls.append(args)
        return {'status':'pausing' if len(args)==2 else 'queued'}
    monkeypatch.setattr(paa,'_run_paa',remote)
    rid='20261211-api-'+'a'*24
    with TestClient(main.app) as client:
        # 旧路由已移除；通用入口仍能处理没有通用断点的旧任务。
        base=f'/v1/paa/runs/{rid}'
        row=dict(managed=True,next_stage='S5',status='running',s5={'pause_supported':True})
        monkeypatch.setattr(paa,'_read_snapshot',lambda rid:row)
        for suffix in ('/s5/pause','/s5/resume'):
            assert client.post(base+suffix).status_code==404
        assert client.post(base+'/resume').status_code==409
        assert not calls
        response=client.post(base+'/pause')
        assert response.status_code==200
        assert response.json()['status']=='pausing'
        row.update(status='paused',required_action='resume_s5')
        response=client.post(base+'/resume')
        assert response.status_code==202
        assert calls[-1][0]=='resume'
        row.update(status='failed',required_action=None)
        assert client.post(base+'/resume').status_code==409
        assert len(calls)==2


def test_failed_spawn_allows_review_but_gate_failure_does_not(tmp_path):
    work=tmp_path/'S5-api'
    work.mkdir()
    ns={}
    exec(S5_API_PROGRESS,ns)
    for step,expected in [('start_worker','review_s5_interruption'),('performance_gate',None)]:
        (work/'status.json').write_text(json.dumps({'status':'failed','step':step}))
        result=ns['s5_api_progress'](tmp_path,lambda p:json.loads((tmp_path/p).read_bytes()),{'status':'pending'},'C')
        assert result['required_action']==expected


def test_repeated_pause_requests_and_statistics_cutoff(tmp_path, monkeypatch, capsys):
    import types
    from api.paa_s5_api import S5_PAUSE_HOST
    rid='20261211-api-'+'b'*24
    run=tmp_path/rid
    work=run/'S5-api'
    work.mkdir(parents=True)
    (run/'state.json').write_text(json.dumps({'current_cand':'C'}))
    (work/'pause-capability.json').write_text('{}')
    (work/'status.json').write_text(json.dumps({'status':'running','step':'ab'}))
    def flock(file, mode):
        if mode==3:raise BlockingIOError()
    monkeypatch.setitem(sys.modules,'fcntl',types.SimpleNamespace(LOCK_EX=1,LOCK_NB=2,flock=flock))
    monkeypatch.setattr(sys,'argv',['pause',str(tmp_path),rid])
    for _ in range(2):
        exec(S5_PAUSE_HOST,{})
        assert json.loads(capsys.readouterr().out)['status']=='pausing'
    original=(work/'pause-request.json').read_bytes()
    (work/'status.json').write_text(json.dumps({'status':'running','step':'statistics'}))
    exec(S5_PAUSE_HOST,{})
    assert json.loads(capsys.readouterr().out)['status']=='conflict'
    assert (work/'pause-request.json').read_bytes()==original


def test_pause_exits_gpu_queue_and_later_restarts(tmp_path):
    import time
    command, env, work, stage = prepare_process_case(tmp_path)
    (tmp_path/'pause-after-first').unlink()
    confirmation = tmp_path/'launch-confirmation.json'
    confirmation.write_text('{}')
    driver=tmp_path/'drive.py'
    driver.write_text(driver.read_text(encoding='utf-8').replace(
        'def consume_launch_confirmation(p): pass',
        "def consume_launch_confirmation(p): (root/'launch-confirmation.json').unlink()"),encoding='utf-8')
    occupied=tmp_path/'other-task-holds-gpu'
    occupied.write_text('another task')
    (tmp_path/'gpu_lock.py').write_text("""
from contextlib import contextmanager
from pathlib import Path
import os,time
@contextmanager
def hold(*args, wait=True, **kwargs):
    root=Path(os.environ['CASE'])
    while (root/'other-task-holds-gpu').exists():
        (root/'waiting').touch()
        if not wait:raise ValueError('GPU lock: gpu0 busy (held by another task)')
        time.sleep(0.1)
    held=root/'gpu-held';held.touch()
    try:yield
    finally:held.unlink()
""")
    process=subprocess.Popen(command,env=env,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True,encoding='utf-8')
    try:
        deadline=time.monotonic()+10
        while not (tmp_path/'waiting').exists() and process.poll() is None and time.monotonic()<deadline:
            time.sleep(0.02)
        assert (tmp_path/'waiting').exists()
        (work/'pause-request.json').write_text('{}')
        stdout,stderr=process.communicate(timeout=5)
        assert process.returncode==75,stderr
        assert occupied.read_text()=='another task'
        assert not confirmation.exists()
        assert not (tmp_path/'executed').exists()
        assert not (tmp_path/'gpu-held').exists()
        assert not (work/'ab-completion.json').exists()
    finally:
        if process.poll() is None:
            process.kill();process.communicate()
    # 模拟之后资源释放、恢复入口重新签发启动确认。
    occupied.unlink()
    (work/'pause-request.json').unlink()
    confirmation.write_text('{}')
    result=subprocess.run(command,env=env,capture_output=True,text=True,encoding='utf-8',timeout=20)
    assert result.returncode==0,result.stderr
    assert (tmp_path/'executed').read_text().splitlines()==['O0','Q0']
    assert (work/'ab-completion.json').exists()
    assert not (tmp_path/'gpu-held').exists()


def test_queue_does_not_retry_unrelated_errors_or_measurement_errors(tmp_path):
    import ast
    from contextlib import contextmanager, ExitStack
    from types import SimpleNamespace
    import re
    import pytest
    function=next(n for n in ast.parse(S5_AB_DRIVER).body if isinstance(n,ast.FunctionDef) and n.name=='interruptible_gpu_hold')
    ns=dict(contextmanager=contextmanager,ExitStack=ExitStack,work=tmp_path,sys=sys,re=re,
            time=SimpleNamespace(sleep=lambda _:pytest.fail('unexpected retry')))
    @contextmanager
    def broken(*a,**k):
        raise ValueError('invalid GPU configuration')
        yield
    ns['gpu_lock']=SimpleNamespace(hold=broken)
    exec(compile(ast.Module(body=[function],type_ignores=[]),'queue','exec'),ns)
    with pytest.raises(ValueError,match='invalid GPU configuration'):
        with ns['interruptible_gpu_hold']({'gpus':'0','port':1},{}):pass
    released=[]
    @contextmanager
    def acquired(*a,**k):
        try:yield
        finally:released.append(True)
    ns['gpu_lock'].hold=acquired
    with pytest.raises(ValueError,match='GPU lock: gpu0 busy'):
        with ns['interruptible_gpu_hold']({'gpus':'0','port':1},{}):
            raise ValueError('GPU lock: gpu0 busy from measurement')
    assert released==[True]
