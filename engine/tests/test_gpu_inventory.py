"""GPU 清单、预检和启动复查应看到同一批卡。"""
import asyncio
import subprocess
import sys
from pathlib import Path
from types import SimpleNamespace

import pytest
from fastapi import HTTPException

from api import main
from api.gpu_inventory import GPU_DETAILS
from api.model_check import MODEL_CHECK


@pytest.fixture
def host(monkeypatch):
    for key in ('NVIDIA_VISIBLE_DEVICES','CUDA_VISIBLE_DEVICES'):
        monkeypatch.delenv(key, raising=False)
    site = dict(gpus='0', port=30030, stack={'gpu':{'model':'RTX 5090'}},
                server={'args':['--tp-size','1']}, gpus_ask_first='2')
    ns = {}
    exec(MODEL_CHECK + GPU_DETAILS.split('\ntry:\n    print(json.dumps(gpu_inventory')[0], ns)
    ns['driver_cuda'] = lambda: '13.2'
    ns['torch_build'] = lambda exe: ('2.14.1+cu130','13.0')
    answers = {
        '--query-gpu=index,uuid,name': '0, GPU-00, NVIDIA H100\n1, GPU-11, NVIDIA RTX 5090\n'
                                      '2, GPU-22, NVIDIA RTX 5090\n3, GPU-33, NVIDIA RTX 5090',
        '--query-compute-apps=gpu_uuid': 'GPU-33\nGPU-33',
        '--query-gpu=uuid,memory.total,memory.used,memory.free,utilization.gpu,driver_version,compute_cap':
            'GPU-11, 32607, 2, 32110, 0, 595.58.03, 12.0\n'
            'GPU-33, 32607, 507, 31605, 0, 595.58.03, 12.0\n'
            'GPU-22, 32607, 50, 32062, [N/A], 595.58.03, 12.0\n'
            'GPU-00, 81920, 0, 81000, 0, 595.58.03, 9.0',
    }
    def query(cmd, **kw):
        assert cmd[0]=='nvidia-smi'
        value = answers[cmd[1]]
        if isinstance(value, Exception):
            raise value
        return value
    monkeypatch.setattr(subprocess,'check_output',query)
    locks = {}
    monkeypatch.setitem(sys.modules,'gpu_lock',SimpleNamespace(
        status=locks.items, resources=lambda i,p:['gpu'+str(i), 'port'+str(p)]))
    return ns, site, Path('driver.py'), answers, locks


def test_distinguish_idle_reserved_busy_and_supported(host):
    ns, site, driver, _, locks = host
    result = ns['gpu_inventory'](site, driver)
    assert [result[k] for k in ('total_gpus','free_gpus','available_gpus')]==[4,3,2]
    other, idle, reserved, busy = result['gpus']
    assert other['sm']=='SM90' and other['supported'] and other['available']
    assert other['memory_total_mib']==81920
    assert idle['available'] and idle['memory_free_mib']==32110 and idle['sm']=='SM120'
    assert reserved['reserved'] and not reserved['available'] and reserved['utilization_pct'] is None
    assert busy['busy'] and busy['compute_processes']==2 and busy['utilization_pct']==0
    assert result['cuda_driver_max']=='13.2' and result['torch_cuda']=='13.0'
    # 修改：H100 和 5090 都可以分配，但不能拼成一组。
    assert ns['select_gpu'](site,driver)['gpu_indices']==[0]
    pair = ns['select_gpu'](site,driver,2)
    assert pair['busy'] and pair['gpu_indices']==[1,3] and pair['supported_gpu_counts']==[1,2]
    for name in ('gpu1','port30031'):
        locks[name] = {}
        assert ns['gpu_inventory'](site, driver)['available_gpus']==1
        assert ns['select_gpu'](site,driver,2)['busy']
        locks.clear()


@pytest.mark.parametrize('mask',['1,3','GPU-11,GPU-33'])
def test_container_range_and_frozen_card(host, monkeypatch, mask):
    ns, site, driver, _, _ = host
    monkeypatch.setenv('NVIDIA_VISIBLE_DEVICES',mask)
    assert [c['index'] for c in ns['gpu_inventory'](site,driver)['gpus']]==[1,3]
    assert ns['select_gpu'](site,driver,2)['busy']
    with pytest.raises(ValueError,match='不能选择'):
        ns['select_gpu'](site,driver,3)
    frozen = ns['allocated_site'](site,[1,3],30031)
    assert ns['fixed_gpu'](frozen,driver)['busy']
    monkeypatch.setenv('CUDA_VISIBLE_DEVICES','0')
    ns['cuda_uuids'] = lambda: {'GPU-11'}
    assert ns['select_gpu'](site,driver)['gpu_indices']==[1]
    with pytest.raises(ValueError,match='不可见'):
        ns['fixed_gpu'](frozen,driver)


@pytest.mark.parametrize('key,value',[('NVIDIA_VISIBLE_DEVICES','none'),('NVIDIA_VISIBLE_DEVICES','void'),
                                      ('CUDA_VISIBLE_DEVICES','-1'),('CUDA_VISIBLE_DEVICES','')])
def test_hidden_gpus_are_never_allocated(host,monkeypatch,key,value):
    ns, site, driver, answers, _ = host
    monkeypatch.setenv(key,value)
    answers.clear()
    assert ns['gpu_inventory'](site,driver)['total_gpus']==0
    with pytest.raises(ValueError,match='可见 0'):
        ns['select_gpu'](site,driver)


@pytest.mark.parametrize('value',['GPU-', 'MIG-bad', '99'])
def test_ambiguous_or_invalid_assignment_fails_closed(host,monkeypatch,value):
    ns, site, driver, _, _ = host
    monkeypatch.setenv('NVIDIA_VISIBLE_DEVICES',value)
    with pytest.raises(ValueError):
        ns['select_gpu'](site,driver)


def test_optional_capability_is_not_faked(host):
    ns, site, driver, answers, _ = host
    query = next(s for s in answers if s.endswith('compute_cap'))
    answers[query.rsplit(',',1)[0]] = '\n'.join(line.rsplit(',',1)[0] for line in answers[query].splitlines())
    answers[query] = subprocess.CalledProcessError(1,['nvidia-smi'])
    data = ns['gpu_inventory'](site,driver)
    assert all(c['sm'] is None and c['compute_capability'] is None for c in data['gpus'])
    assert data['gpus'][0]['memory_total_mib']==81920
    assert data['available_gpus']==0
    with pytest.raises(ValueError,match='架构'):
        ns['select_gpu'](site,driver)


# 新增：隔离其他测试的环境变量，核对有无实验根目录时的两组查询参数。
@pytest.mark.parametrize('root', ['', '/runs'])
def test_gpu_route_uses_target_and_reports_probe_failures(monkeypatch, root):
    monkeypatch.setenv('PAA_RUNS_ROOT', root)
    assert '/v1/gpus' in main.app.openapi()['paths']
    monkeypatch.delenv('PAA_SITE_CONFIG',raising=False)
    with pytest.raises(HTTPException) as err:
        asyncio.run(main.gpu_inventory())
    assert err.value.status_code==503
    monkeypatch.setenv('PAA_SITE_CONFIG','site')
    monkeypatch.setenv('PAA_DRIVER','driver')
    def probe(script,args,*a,**kw):
        assert args==['site','driver']+([root] if root else []) and script.startswith(MODEL_CHECK)
        compile(script,'gpu-probe','exec')
        return {'error':'无法查询 GPU'}
    monkeypatch.setattr(main.paa,'_run_paa',probe)
    with pytest.raises(HTTPException) as err:
        asyncio.run(main.gpu_inventory())
    assert err.value.status_code==503 and '无法查询 GPU' in err.value.detail


# 新增：覆盖跨机型选卡、硬件变化和断点启动检查。
def test_freeze_h100_and_check_identity_on_resume(host, tmp_path):
    import json
    from api.run_control import LAUNCH
    ns,site,driver,answers,_ = host
    site['stack'].update(model={'name':'test'}, versions={'driver':'old'})
    site['stack']['gpu']['l2_mib']=96
    gpu = ns['select_gpu'](site,driver)
    frozen = ns['allocated_site'](site,gpu['gpu_indices'],gpu['port'],gpu['gpu_profile'])
    profile = frozen['stack']['gpu']
    assert profile['model']=='H100' and profile['sm']=='SM90' and profile['uuids']==['GPU-00']
    assert 'l2_mib' not in profile and frozen['stack']['versions']['driver']=='595.58.03'
    assert not ns['fixed_gpu'](frozen,driver)['busy']
    (tmp_path/'site.json').write_text(json.dumps(frozen))
    worker = {}
    exec(LAUNCH,worker)
    worker['check_job_gpu'](tmp_path)
    for key in answers:
        answers[key]=answers[key].replace('GPU-00','GPU-99')
    with pytest.raises(ValueError,match='不一致'):
        worker['check_job_gpu'](tmp_path)
    with pytest.raises(ValueError,match='不一致'):
        ns['fixed_gpu'](frozen,driver)


def test_same_model_with_different_capacities_cannot_be_combined(host):
    ns,site,driver,answers,_ = host
    query = next(s for s in answers if s.endswith('compute_cap'))
    answers[query]=answers[query].replace('GPU-33, 32607','GPU-33, 24576')
    with pytest.raises(ValueError, match='不能选择'):
        ns['select_gpu'](site,driver,2)


def test_homogeneous_pair_selected_instead_of_mixing_cards(host):
    ns,site,driver,answers,_ = host
    answers['--query-compute-apps=gpu_uuid']=''
    pair = ns['select_gpu'](site,driver,2)
    assert not pair['busy'] and pair['gpu_indices']==[1,3]
    assert pair['gpu_profile']['uuids']==['GPU-11','GPU-33']


def test_gpu_mismatch_precedes_queued_status(host,tmp_path,capsys):
    # 新增：设备被换掉时，不能留下虚假的「已排队」状态。
    import json
    from api.run_control import LAUNCH
    ns,site,driver,_,_ = host
    (tmp_path/'site.json').write_text(json.dumps(site))
    with pytest.raises(SystemExit):
        exec(LAUNCH,dict(_control_dir=tmp_path,_pos=2,sys=sys,json=json))
    assert json.loads(capsys.readouterr().out)['status']=='conflict'
    assert not (tmp_path/'.api-job.json').exists()


def test_connected_task_uses_server_count_not_offline_limit(monkeypatch):
    # 新增：模拟 16 卡主机，旧接口按实际卡数接单，超出时透传预检原因。
    monkeypatch.setenv('PAA_SITE_CONFIG','site')
    monkeypatch.setenv('PAA_DRIVER','driver')
    saved = []
    async def preflight(model,count):
        return dict(ready=count<=16,reason='最多 16 张')
    async def noop(task_id):
        pass
    monkeypatch.setattr(main.paa,'model_preflight',preflight)
    monkeypatch.setattr(main.store,'create',lambda **kw:saved.append(kw['gpu_num']) or 'test')
    monkeypatch.setattr(main.runner,'run_task',noop)
    request = main.TaskCreate(model='Qwen/Qwen3.5-9B',objective='tpot',gpu_num=16)
    assert asyncio.run(main.create_task(request)).task_id=='test'
    with pytest.raises(HTTPException) as err:
        asyncio.run(main.create_task(request.model_copy(update={'gpu_num':17})))
    assert err.value.status_code==422 and err.value.detail=='最多 16 张'
    monkeypatch.delenv('PAA_DRIVER')
    with pytest.raises(HTTPException) as err:
        asyncio.run(main.create_task(request))
    assert err.value.status_code==422 and saved==[16]


# 新增：按服务器真实启动比例校验每张卡。只改变空闲显存，不改变显卡型号。
def test_memory_and_free_count_checked_per_card(host):
    ns,site,driver,answers,_ = host
    site['server']['args'] += ['--mem-fraction-static','0.85']
    answers['--query-compute-apps=gpu_uuid']=''
    key = next(k for k in answers if k.endswith('compute_cap'))
    answers[key] = answers[key].replace('GPU-11, 32607, 2, 32110','GPU-11, 32607, 2, 20000')
    # 第一张卡空闲不足，第二张卡够用。不能让充裕的显卡掩盖另一张的不足。
    site['gpus']='1'
    answers['--query-gpu=index,uuid,name']=answers['--query-gpu=index,uuid,name'].split('\n',1)[1]
    assert ns['select_gpu'](site,driver,1,18*2**30)['gpu_indices']==[3]
    with pytest.raises(ValueError,match='显存不足'):
        ns['select_gpu'](site,driver,2,36*2**30)
    assert ns['select_gpu'](site,driver,2,30*2**30)['gpu_indices']==[1,3]
    answers['--query-compute-apps=gpu_uuid']='GPU-33'
    with pytest.raises(ValueError,match='空闲卡'):
        ns['select_gpu'](site,driver,2,30*2**30)


def test_unknown_memory_and_wrong_group_rejected(host):
    ns,site,driver,answers,_ = host
    with pytest.raises(ValueError,match='空闲卡'):
        ns['select_gpu'](site,driver,2,10*2**30)
    key = next(k for k in answers if k.endswith('compute_cap'))
    answers[key] = answers[key].replace('32607','[N/A]').replace('81000','N/A')
    assert ns['gpu_inventory'](site,driver)['available_gpus']==0
    with pytest.raises(ValueError,match='显存'):
        ns['select_gpu'](site,driver,1,2**30)


def test_unchanged_gpu_with_less_memory_checked_before_smoke(host):
    ns,site,driver,answers,_ = host
    site['stack']['model']={'name':'test'}
    chosen=ns['select_gpu'](site,driver,1,18*2**30)
    frozen=ns['allocated_site'](site,[0],site['port'],chosen['gpu_profile'])
    key = next(k for k in answers if k.endswith('compute_cap'))
    answers[key] = answers[key].replace('81000','8100')
    with pytest.raises(ValueError,match='显存不足'):
        ns['fixed_gpu'](frozen,driver,18*2**30)


@pytest.mark.parametrize('ready,busy',[(False,False),(True,True)])
def test_old_endpoint_rejects_before_saving_task(monkeypatch,ready,busy):
    monkeypatch.setenv('PAA_SITE_CONFIG','site')
    monkeypatch.setenv('PAA_DRIVER','driver')
    async def preflight(model,count):
        return dict(ready=ready,busy=busy,reason='显存不足')
    monkeypatch.setattr(main.paa,'model_preflight',preflight)
    monkeypatch.setattr(main.store,'create',lambda **kw:pytest.fail('不应创建任务'))
    request = main.TaskCreate(model='Qwen/Qwen3.5-9B',objective='tpot',gpu_num=2)
    with pytest.raises(HTTPException) as err:
        asyncio.run(main.create_task(request))
    assert err.value.status_code==(409 if busy else 422)


def test_explicit_preflight_checks_memory_but_allows_choosing_more_cards(host,tmp_path,monkeypatch):
    # 新增：用小权重文件和模拟空闲显存覆盖用户先选模型、再填写卡数的路径。
    import contextlib,io,json
    ns,site,driver,answers,_ = host
    d=tmp_path/'TestModel'
    d.mkdir()
    config=dict(model_type='test',dtype='bfloat16',vocab_size=120000,max_position_embeddings=2048)
    (d/'config.json').write_text(json.dumps(config))
    (d/'tokenizer.json').write_text('{}')
    (d/'chat_template.jinja').write_text('test')
    payload=3*2**20
    header=json.dumps({'t':{'data_offsets':[0,payload]}}).encode()
    with (d/'model.safetensors').open('wb') as f:
        f.write(len(header).to_bytes(8,'little')+header)
        f.truncate(8+len(header)+payload)
    site['stack']['model']=dict(name=d.name,quant='BF16',path=str(d))
    site['server']['args'] += ['--model-path',str(d)]
    site['workload']=dict(ctx=2048)
    template=tmp_path/'site.json'
    template.write_text(json.dumps(site))
    monkeypatch.setenv('PAA_SITE_CONFIG',str(template))
    monkeypatch.setenv('PAA_DRIVER',str(driver))
    monkeypatch.setenv('NVIDIA_VISIBLE_DEVICES','1,3')
    answers['--query-compute-apps=gpu_uuid']=''
    key=next(k for k in answers if k.endswith('compute_cap'))
    answers[key]=answers[key].replace('32110','2').replace('31605','2')
    def local(script,args,*other,**kw):
        result=io.StringIO()
        with monkeypatch.context() as m,contextlib.redirect_stdout(result):
            m.setattr(sys,'argv',['preflight',*args])
            exec(script,{})
        return json.loads(result.getvalue())
    monkeypatch.setattr(main.paa,'_run_paa',local)
    def check(n):
        return asyncio.run(main.paa.model_preflight(d.name,n))
    assert check(None)['ready']
    rejected=check(1)
    assert not rejected['ready'] and '显存' in rejected['reason']
    assert check(2)['gpu_indices']==[1,3]
    answers['--query-compute-apps=gpu_uuid']='GPU-33'
    assert not check(2)['ready']
