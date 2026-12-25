"""新增：任务控制回归测试。真实进程部分只在 Linux 临时目录内执行。"""
import os
import json
import subprocess
from pathlib import Path

import pytest
from fastapi import HTTPException

from api import auto_drive, paa
from api.run_control import CONTROL, GUARD, LAUNCH, OBSERVE


@pytest.mark.parametrize('stage',[f'S{i}' for i in range(8)])
def test_pause_and_resume_routes(monkeypatch, tmp_path, stage):
    rid='20261213-api-'+'a'*24
    calls=[]
    monkeypatch.setenv('PAA_RUNS_ROOT',str(tmp_path))
    monkeypatch.setenv('PAA_DRIVER','test-driver')
    monkeypatch.setattr(paa,'_stop_driver',lambda rid:calls.append('stop'))
    monkeypatch.setattr(auto_drive,'driver_env',lambda:{})
    monkeypatch.setattr(auto_drive,'start_driver',lambda rid,env,resume:calls.append(('launch',resume)))
    row={'next_stage':stage,'control':'pause'}
    monkeypatch.setattr(paa,'_read_snapshot',lambda rid:row)

    def remote(script,args,*a,**kw):
        assert args[1]==rid and args[3]==stage
        compile(script,'controller','exec')
        calls.append(args[2])
        return {'status':'paused' if args[2]=='pause' else 'queued'}
    monkeypatch.setattr(paa,'_run_paa',remote)
    assert paa._control_run(rid,'pause')['status']=='paused'
    row['control']='resume'
    with pytest.raises(HTTPException) as conflict:
        paa._control_run(rid,'pause')
    assert conflict.value.status_code==409
    assert paa._control_run(rid,'resume')['status']=='queued'
    assert calls==['pause','stop','stop','resume',('launch',True)]


def test_buttons():
    js=Path('api/console/console.js').read_text(encoding='utf8')
    source=js[js.index('function nextStart('):]
    source=source[:source.index('\n}')+2]
    source+="""
for (let i=0;i<8;i++) {
  const r={next_stage:"S"+i,control:"pause",status:"running"};
  if(nextStart(r).url!=="/pause") throw Error("pause");
  r.control="resume";
  if(nextStart(r).url!=="/resume") throw Error("resume");
}
"""
    import shutil
    if not shutil.which('node'):
        pytest.skip('需要 Node')
    subprocess.run(['node','-'],input=source,encoding='utf8',check=True)


@pytest.mark.skipif(not Path('/proc/self').is_dir(),reason='需要 Linux 进程目录')
def test_linux_control():
    assert 'OK' in run_tests()


# 新增：临时目录与普通子进程模拟测量，测试期间不访问模型或 GPU。
import hashlib, json, os, signal, subprocess, sys, tempfile, time
from pathlib import Path

# 新增：使用合法的小权重和真实配置加载路径。老任务只有卡型号、卡数。
def write_site(run, count=1, legacy=False):
    model = run/'TestModel'
    model.mkdir()
    config = dict(model_type='test', dtype='bfloat16', vocab_size=120000, max_position_embeddings=2048)
    (model/'config.json').write_text(json.dumps(config))
    (model/'tokenizer.json').write_text('{}')
    (model/'chat_template.jinja').write_text('test')
    size = 4 * 2**20
    header = json.dumps({'x':{'data_offsets':[0,size]}}).encode()
    with (model/'model.safetensors').open('wb') as stream:
        stream.write(len(header).to_bytes(8,'little') + header)
        stream.truncate(8 + len(header) + size)
    gpu = dict(model='RTX 5090', count=count)
    if not legacy:
        gpu.update(sm='SM120', compute_capability='12.0', memory_total_mib=32607,
                   driver_version='595.58.03', uuids=[f'GPU-0{i}' for i in range(count)])
    site = dict(gpus=','.join(map(str,range(count))), port=31000, workload=dict(ctx=2048),
                stack=dict(gpu=gpu, model=dict(name=model.name, path=str(model), quant='BF16')),
                server=dict(args=['--model-path',str(model),'--tp',str(count),'--mem-fraction-static','0.85']))
    path = run/'site.json'
    path.write_text(json.dumps(site))
    return hashlib.sha256(path.read_bytes()).hexdigest()


def run_tests():
    # 修改：仅替换系统探测，原有 Linux 进程、文件锁和恢复流程仍完整执行。
    fake_host = """
import os, sys, subprocess, types
os.environ.pop('CUDA_VISIBLE_DEVICES',None)
os.environ['NVIDIA_VISIBLE_DEVICES']='all'
sys.modules['gpu_lock']=types.SimpleNamespace(status=lambda:[],resources=lambda i,p:[])
def gpu_query_output(cmd,**kwargs):
    assert cmd[0]=='nvidia-smi'
    if cmd[1]=='--query-gpu=index,uuid,name':
        return '0, GPU-00, NVIDIA GeForce RTX 5090'
    if cmd[1]=='--query-compute-apps=gpu_uuid':
        return ''
    return 'GPU-00, 32607, 10, 32597, 0, 595.58.03, 12.0'
subprocess.check_output=gpu_query_output
"""
    with tempfile.TemporaryDirectory() as temp:
        root=Path(temp)
        binary=root/'bin/run.py'
        binary.parent.mkdir()
        binary.touch()
        worker="""from pathlib import Path
import time,sys,subprocess
run=Path(sys.argv[1])
if (run/'resume').exists():
    (run/'finished').touch()
else:
    p=subprocess.Popen([sys.executable,'-c','import time;time.sleep(45)'],start_new_session=True)
    (run/'ready').write_text(str(p.pid))
    time.sleep(45)
"""
        workers={f'S{i}':worker for i in range(8)}
        def ctl(command):
            result=subprocess.run([sys.executable,'-',str(root),rid,command,name,str(binary),str(root)],
                                  input=fake_host+"workers="+repr(workers)+"\n"+CONTROL,text=True,capture_output=True,timeout=12)
            assert result.returncode==0,result.stderr
            return json.loads(result.stdout)
        def wait(test):
            for _ in range(200):
                if test():
                    return
                time.sleep(.02)
            raise AssertionError((name,'等待超时'))
        context={}
        exec(LAUNCH+OBSERVE,context)
        for i in range(9):
            name='S'+str(i%8)
            rid='20261213-api-'+str(i)*24
            run=root/rid
            run.mkdir()
            digest=write_site(run,legacy=True)
            (run/'state.json').write_text(json.dumps(dict(stages={},site_sha256=digest,current_cand='TEST')))
            if i in (3,7):
                assert ctl('pause')['status']=='paused'
                test=subprocess.run([sys.executable,'-',str(root),rid],input='_pos=2\n'+GUARD+'raise AssertionError()',capture_output=True,text=True)
                assert json.loads(test.stdout)['status']=='conflict'
                assert ctl('resume')['status']=='queued'
                continue
            dest=run/name if i<4 or i==8 else run/'cand/TEST'/('S4-smoke' if i==4 else name)
            dest.mkdir(parents=True)
            (run/('.api-'+name.lower()+'.lock')).touch()
            args=[str(binary),'ok']
            if name=='S0': args.insert(0,str(root))
            if i==4: args=[str(binary),str(run),'TEST','ok',str(run/'S4-api')]
            if i==5: args.append('start')
            if i==6: args.append('TEST')
            (dest/'ab-frozen.json').write_text(json.dumps(dict(sessions=[['A','O'],['B','Q']])))
            (dest/'A').mkdir()
            (dest/'B').mkdir()
            (dest/'A/output').write_bytes(b'{}')
            (dest/'A/done.json').write_text(json.dumps(dict(files=dict(output=hashlib.sha256(b'{}').hexdigest()))))
            job=run/'.api-job.json'
            proc=context['launch_stage'](name,[sys.executable,'-u','-c',worker,str(run),*args],start_new_session=True,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
            wait(lambda:(run/'ready').exists())
            row=dict(status='running',next_stage=name)
            context['control_status'](run,row)
            assert row['control']=='pause'
            if i==8:
                proc.kill()
                os.kill(int((run/'ready').read_text()),signal.SIGKILL)
                proc.wait()
                wait(lambda:not list(context['owners'](json.loads(job.read_bytes())['token'])))
                context['control_status'](run,row)
                assert row['status']=='interrupted',row
            else:
                assert ctl('pause')['status']=='paused'
                proc.wait(timeout=2)
                assert not list(context['owners'](json.loads(job.read_bytes())['token']))
            (run/'resume').touch()
            if i==5:
                (dest/'A/output').write_bytes(b'changed')
                assert ctl('resume')['status']=='conflict'
                assert (dest/'B').exists()
                (dest/'A/output').write_bytes(b'{}')
            result=ctl('resume')
            assert result['status']=='queued',result
            wait(lambda:(run/'finished').exists() and not job.exists())
            assert (dest/'A/output').read_bytes()==b'{}' and not (dest/'B').exists()
            assert list((run/'.api-interrupted').rglob('B'))
        return 'S0-S7 pause/resume, crash, child cleanup, evidence validation OK'



# 新增：跨平台执行控制脚本，只模拟 nvidia-smi 输出和系统锁状态。
@pytest.fixture
def resume_host(monkeypatch, tmp_path):
    from types import SimpleNamespace
    import contextlib, io
    from api import store

    monkeypatch.setattr(store,'DB_PATH',tmp_path/'tasks.db')
    monkeypatch.setenv('PAA_RUNS_ROOT',str(tmp_path))
    monkeypatch.setenv('PAA_DRIVER',str(tmp_path/'run.py'))
    monkeypatch.setenv('NVIDIA_VISIBLE_DEVICES','all')
    monkeypatch.delenv('CUDA_VISIBLE_DEVICES',raising=False)
    monkeypatch.setattr(sys,'path',sys.path.copy())
    if os.name=='nt':
        monkeypatch.setitem(sys.modules,'fcntl',SimpleNamespace(LOCK_EX=1,LOCK_NB=2,flock=lambda *a:None))
    locks = {}
    monkeypatch.setitem(sys.modules,'gpu_lock',SimpleNamespace(
        status=locks.items, resources=lambda i,p:['gpu'+str(i),'port'+str(p)]))
    host = SimpleNamespace(locks=locks, busy='', free='32597', uid='GPU-00')
    def query(cmd, **kw):
        assert cmd[0]=='nvidia-smi'
        ids = [host.uid,'GPU-01','GPU-02','GPU-03']
        if cmd[1]=='--query-gpu=index,uuid,name':
            return '\n'.join(f'{i}, {uid}, NVIDIA GeForce RTX 5090' for i,uid in enumerate(ids))
        if cmd[1]=='--query-compute-apps=gpu_uuid':
            return host.busy
        return '\n'.join(f'{uid}, 32607, 10, {host.free if i==3 else 32597}, 0, 595.58.03, 12.0'
                         for i,uid in enumerate(ids))
    monkeypatch.setattr(subprocess,'check_output',query)
    def remote(script,args,*unused,**kw):
        output=io.StringIO()
        with monkeypatch.context() as m,contextlib.redirect_stdout(output):
            m.setattr(sys,'argv',['ctl',*args])
            exec(script,{})
        return json.loads(output.getvalue())
    monkeypatch.setattr(paa,'_run_paa',remote)
    monkeypatch.setattr(paa,'_stop_driver',lambda rid:None)
    monkeypatch.setattr(auto_drive,'driver_env',lambda:{})
    host.launched=[]
    monkeypatch.setattr(auto_drive,'start_driver',lambda rid,env,resume:host.launched.append(rid))
    return host


# 新增：执行整个控制脚本，模拟阶段交接时没有运行中的 worker。
@pytest.mark.parametrize('stage,action,mode,blocked',[
    ('S0','confirm_s0_protocol','paused',True),
    ('S1',None,'paused',True),
    ('S1',None,'finished_record',True),
    ('S2',None,'interrupted',True),
    ('S4','choose_candidate','paused',True),
    ('S5','resume_s5','paused',True),
    ('S6',None,'paused',True),
    ('S1','accept_baseline','paused',False),
    ('S5','review_api_s5','paused',False),  # 新增：复核已有追踪不读取显卡。
    ('S3',None,'paused',False),
    ('S7',None,'paused',False),
])
def test_resume_between_stages_checks_gpu_before_unpausing(tmp_path,monkeypatch,stage,action,mode,blocked,resume_host):
    rid='20261215-api-'+'b'*24
    run=tmp_path/rid
    run.mkdir()
    marker=run/'.api-pause.json'
    job=run/'.api-job.json'
    if mode!='interrupted':
        marker.write_bytes(b'{"status":"paused"}')
    if mode=='finished_record':
        job.write_text(json.dumps(dict(stage='S0',token='a'*32)))
    # 修改：复用完整模型和显卡环境，设备不可见时仍要保留暂停状态。
    digest=write_site(run)
    (run/'state.json').write_text(json.dumps(dict(stages={'S0':{}},site_sha256=digest)))
    row={'next_stage':stage,'control':'resume','required_action':None,stage.lower():{'required_action':action}}
    monkeypatch.setenv('NVIDIA_VISIBLE_DEVICES','none')
    monkeypatch.setattr(paa,'_read_snapshot',lambda rid:row)
    launched=resume_host.launched
    if blocked:
        with pytest.raises(HTTPException) as error:
            paa._control_run(rid,'resume')
        assert error.value.status_code==409 and '不可见' in error.value.detail
        assert not launched and marker.exists()==(mode!='interrupted')
        assert job.exists()==(mode=='finished_record')
        monkeypatch.setenv('NVIDIA_VISIBLE_DEVICES','all')
        resume_host.uid='GPU-99'
        with pytest.raises(HTTPException) as error:
            paa._control_run(rid,'resume')
        assert error.value.status_code==409 and '不一致' in error.value.detail
        assert not launched and marker.exists()==(mode!='interrupted')
        resume_host.uid='GPU-00'
    assert paa._control_run(rid,'resume')['status']=='queued'
    assert launched==[rid] and not marker.exists() and not job.exists()


# 新增：四卡中任意一张不可用时，半轮目录、完成记录和暂停标记一律保留。
@pytest.mark.parametrize('with_record',[False,True])
@pytest.mark.parametrize('problem,reason',[
    ('low','显存不足'), ('unknown','无法确认'), ('busy','占用'),
    ('gpu_lock','占用'), ('port_lock','占用'), ('gpu_reservation','预留'), ('port_reservation','预留'),
])
def test_resume_rejects_unavailable_original_gpu(tmp_path,monkeypatch,resume_host,with_record,problem,reason):
    rid='20261215-api-'+'c'*24
    run=tmp_path/rid
    run.mkdir()
    digest=write_site(run,count=4)
    state=dict(stages={},site_sha256=digest,current_cand='TEST')
    (run/'state.json').write_text(json.dumps(state))
    marker=run/'.api-pause.json'
    marker.write_bytes(b'{"status":"paused"}')
    job=run/'.api-job.json'
    if with_record:
        record=dict(stage='S5',token='d'*32,args=[str((tmp_path/'run.py').resolve()),'ok','start'],
                    digest=hashlib.sha256(paa.S5_API_WORKER.encode()).hexdigest())
        job.write_text(json.dumps(record))
        stage=run/'cand/TEST/S5'
        (stage/'O0').mkdir(parents=True)
        (stage/'ab-frozen.json').write_text(json.dumps(dict(sessions=[['O0','O']])))
        (stage/'O0/partial').write_bytes(b'partial')
        (run/'.api-s5.lock').touch()
    if problem=='low':
        resume_host.free='1'
    elif problem=='unknown':
        resume_host.free='[N/A]'
    elif problem=='busy':
        resume_host.busy='GPU-03'
    elif problem in ('gpu_lock','port_lock'):
        resume_host.locks['gpu3' if problem=='gpu_lock' else 'port31000']={'pid':1}
    else:
        other=tmp_path/('20261215-api-'+'d'*24)
        other.mkdir()
        reservation=dict(indices=[3],port=31001) if problem=='gpu_reservation' else dict(indices=[4],port=31000)
        (other/'.api-gpu-reservation.json').write_text(json.dumps(reservation))
    monkeypatch.setattr(paa,'_read_snapshot',lambda rid:dict(next_stage='S5',control='resume'))
    monkeypatch.setattr(subprocess,'Popen',lambda *a,**k:pytest.fail('检查未通过时不能启动 worker'))
    with pytest.raises(HTTPException) as error:
        paa._control_run(rid,'resume')
    assert error.value.status_code==409 and reason in error.value.detail
    assert not resume_host.launched and marker.read_bytes()==b'{"status":"paused"}'
    assert not (run/'.api-interrupted').exists()
    if with_record:
        assert json.loads(job.read_bytes())==record and (stage/'O0/partial').read_bytes()==b'partial'


# 新增：暂停前尚未启动测量时，释放本任务的短期预留。
def test_pause_releases_own_reservation(tmp_path,monkeypatch,resume_host):
    rid='20261215-api-'+'e'*24
    run=tmp_path/rid
    run.mkdir()
    (run/'state.json').write_text('{}')
    reservation=run/'.api-gpu-reservation.json'
    reservation.write_text(json.dumps(dict(indices=[0],port=31000)))
    monkeypatch.setattr(paa,'_read_snapshot',lambda rid:dict(next_stage='S0',control='pause'))
    assert paa._control_run(rid,'pause')['status']=='paused'
    assert not reservation.exists() and (run/'.api-pause.json').exists()
