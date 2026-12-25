"""多模型接入、补丁选择与包完整性回归。"""
import hashlib
import json
from pathlib import Path

import pytest

from api import auto_drive, paa
from api.candidate_profiles import COMPATIBILITY, PROFILES
from api.model_check import MODEL_CHECK


@pytest.fixture
def host(tmp_path):
    ns = {}
    exec(MODEL_CHECK + COMPATIBILITY, ns)
    d = tmp_path/'Other-27B'
    d.mkdir()
    cfg = dict(model_type='qwen3_5', text_config=dict(num_attention_heads=24, num_key_value_heads=4,
               hidden_size=5120, intermediate_size=17408, vocab_size=200000, max_position_embeddings=131072),
               quantization_config=dict(quant_method='modelopt', quant_algo='NVFP4'))
    (d/'config.json').write_text(json.dumps(cfg))
    (d/'tokenizer.json').write_text('{}')
    (d/'chat_template.jinja').write_text('test')
    header = json.dumps({'x': {'data_offsets':[0,2]}}).encode()
    (d/'model.safetensors').write_bytes(len(header).to_bytes(8,'little')+header+b'xx')
    template = dict(stack=dict(model=dict(name='base', path=str(tmp_path/'base'), quant='BF16'),
                              gpu=dict(model='RTX 5090',count=1)), workload={'ctx':131072}, gpus='0',
                    server=dict(args=['--model-path',str(tmp_path/'base'),'--trust-remote-code',
                                      '--served-model-name','base','--tp','1']))
    return ns, d, template


def test_derive_and_freeze_single_file(host):
    ns, d, template = host
    site = ns['allocated_site'](ns['model_site'](template,d.name,2), [2,3], 31035)
    args = site['server']['args']
    assert site['gpus']=='2,3' and args[args.index('--tp')+1]=='2'
    assert 'modelopt_fp4' in args and '--trust-remote-code' not in args
    assert site['stack']['model']['quant']=='NVFP4' and ns['require_model'](site)==(1,2)  # 修改：文件头不计入权重大小。
    assert template['stack']['model']['name']=='base'
    (d/'config.json').write_bytes((d/'config.json').read_bytes()+b' ')
    with pytest.raises(ValueError, match='冻结'):
        ns['require_model'](site)


# 修改：允许服务器完整路径，仍拒绝相对路径、目录跳转和无效标识。
@pytest.mark.parametrize('name',['../Other-27B','/mnt/../Other-27B','Qwen/../Other-27B','a\\b','.', ''])
def test_reject_invalid_model_reference(host,name):
    ns, d, template = host
    with pytest.raises(ValueError):
        ns['model_site'](template,name,2)


# 新增：预检、两个提单入口和实验主机使用同一目录格式。
@pytest.mark.parametrize('value', ['Qwen/Qwen3.5-9B', 'Other-27B', '/data/.cache/模型 1/Other-27B/'])
def test_model_reference_formats(host, value):
    ns, _, _ = host
    assert paa.PAARunCreate(model=value).model == value
    assert paa.validate_task_request(dict(paa.SUPPORTED_TASK_PROFILE, model=value))['model'] == value
    assert ns['model_leaf'](value) == value.rstrip('/').split('/')[-1]


@pytest.mark.parametrize('value', ['relative/path', '/', '/a/../b', '/a/./b', '//a/b', '/a/{root}/b', '/a/\nb'])
def test_reject_unsafe_model_paths(host, value):
    from fastapi import HTTPException
    ns, _, _ = host
    with pytest.raises(ValueError):
        paa.PAARunCreate(model=value)
    with pytest.raises(HTTPException):
        paa.validate_task_request(dict(paa.SUPPORTED_TASK_PROFILE, model=value))
    with pytest.raises(ValueError):
        ns['model_leaf'](value)


@pytest.mark.skipif(Path('/').anchor != '/', reason='实验服务器使用 Linux 目录')
def test_absolute_path_outside_template_and_links(host, tmp_path):
    ns, original, template = host
    other = tmp_path/'用户模型 1'/'base'
    other.parent.mkdir()
    original.rename(other)
    site = ns['model_site'](template, str(other)+'/', 1)
    args = site['server']['args']
    assert args[args.index('--model-path')+1] == str(other)
    assert '--trust-remote-code' not in args
    assert site['stack']['model']['quant'] == 'NVFP4'
    assert ns['require_model'](site) == (1, 2)
    assert site['stack']['model']['custom_path'] is True
    assert ns['model_site'](template, site['stack']['model']['path'], 1) == site
    assert template['stack']['model']['path'] == str(tmp_path/'base')
    link = tmp_path/'alias'
    link.symlink_to(other.parent, target_is_directory=True)
    with pytest.raises(ValueError, match='符号链接'):
        ns['model_site'](template, str(link/'base'), 1)
    with pytest.raises(ValueError, match='未找到'):
        ns['model_site'](template, str(tmp_path/'missing'), 1)
    (other/'tokenizer.json').rename(tmp_path/'original.json')
    (other/'tokenizer.json').symlink_to(tmp_path/'original.json')
    with pytest.raises(ValueError, match='符号链接'):
        ns['model_site'](template, str(other), 1)


# 新增：预置模型沿用原规则，手填目录在恢复时重新核验上级链接。
@pytest.mark.skipif(Path('/').anchor != '/', reason='实验服务器使用 Linux 目录')
def test_catalog_and_custom_path_recheck(host, tmp_path):
    ns, original, template = host
    parent = tmp_path/'weights'
    parent.mkdir()
    real = parent/original.name
    original.rename(real)
    alias = tmp_path/'catalog'
    alias.symlink_to(parent, target_is_directory=True)
    template['stack']['model']['path'] = str(alias/'base')
    selected = ns['model_site'](template, original.name, 1)
    assert 'custom_path' not in selected['stack']['model']
    assert ns['require_model'](selected) == (1, 2)
    custom = ns['model_site'](template, str(real), 1)
    moved = parent.rename(tmp_path/'moved')
    parent.symlink_to(moved, target_is_directory=True)
    with pytest.raises(ValueError, match='符号链接'):
        ns['require_model'](custom)


def test_reject_incompatible_tp_and_short_context(host):
    ns, d, template = host
    with pytest.raises(ValueError,match='头数'):
        ns['model_site'](template,d.name,5)
    template['workload']['ctx'] *= 2
    with pytest.raises(ValueError,match='上下文'):
        ns['model_site'](template,d.name,2)


def test_match_by_configuration_and_source(host):
    ns, d, template = host
    site = ns['allocated_site'](ns['model_site'](template,d.name,2),[2,3],31035)
    rule = ns['profiles']['NVFP4_BA64']
    rule['config_sha256'] = hashlib.sha256((d/'config.json').read_bytes()).hexdigest()
    base = dict(clean=True,commit=rule['commit'])
    match = ns['compatible_candidates']
    assert match(site,base)==['NVFP4_BA64']
    # 新增：架构优先于商品名，未知架构不能误配。
    for sm in ('SM80','SM90',None):
        site['stack']['gpu']['sm']=sm
        assert not match(site,base)
    site['stack']['gpu'].update(model='另一款显卡',sm='SM120')
    assert match(site,base)==['NVFP4_BA64']
    assert not match(site,dict(base,clean=False))
    assert not match(site,dict(base,commit='changed'))
    assert not match(dict(site,gpus='2'),base)
    site['stack']['model']['quant']='BF16'
    assert not match(site,base)


# 新增：预检只提前提示，不放宽 S3 的架构、模型、卡数和源码判断。
def test_preflight_advice_matches_s3_rules(host, tmp_path):
    from api.candidate_profiles import PATCH_ADVICE
    ns, d, template = host
    exec(PATCH_ADVICE, ns)
    rule = ns['profiles']['NVFP4_BA64']
    rule['config_sha256'] = hashlib.sha256((d/'config.json').read_bytes()).hexdigest()
    base = dict(clean=True, commit=rule['commit'])
    (tmp_path/'sglang-source.json').write_text(json.dumps(dict(state=base)))
    site = ns['allocated_site'](ns['model_site'](template,d.name,2), [0,1], 31000)
    site['stack']['gpu']['sm'] = 'SM120'
    for count in (1,2,4):
        choice = ns['allocated_site'](site, list(range(count)), 31000)
        advice = ns['patch_advice'](choice, tmp_path)
        assert advice['patch_gpu_counts']==[2]
        assert bool(advice['patch_warning']) == (count!=2)
        assert bool(ns['compatible_candidates'](choice,base)) == (count==2)
        assert choice['gpus']==','.join(map(str,range(count)))
    site['stack']['gpu']['sm']='SM90'
    assert ns['patch_advice'](site,tmp_path)['patch_gpu_counts']==[]
    assert ns['patch_advice'](site,None)['patch_warning']


def test_prepare_validates_all_input_files(monkeypatch):
    monkeypatch.setenv('PAA_RUNS_ROOT','unused')
    calls = []
    def capture(code,*args):
        calls.append(code)
        return {'status':'prepared'}
    monkeypatch.setattr(paa,'_run_paa',capture)
    # 修改：仅旧任务沿用预置补丁的完整包校验。
    auto_drive.prepare_legacy_candidate('test')
    assert len(calls)==1 and all(cid in calls[0] for cid in PROFILES)
    for cid,rule in PROFILES.items():
        folder = Path(auto_drive.ROOT)/'delivery'/(cid.lower().replace('_','-')+'-inputs')
        manifest = json.loads((folder/'manifest.json').read_bytes())
        assert manifest['flag']=='CAND_'+cid
        assert rule['tp']
        for key in ('patch.py','micro.py'):
            compile((folder/key).read_bytes(),key,'exec')
        for item in json.loads((folder/'implementation-evidence.json').read_bytes()):
            assert hashlib.sha256(item['text'].encode()).hexdigest()==item['sha256']


def test_s4_reuses_frozen_environment_and_archives_only_incomplete_micro(tmp_path):
    # 新增：执行与 S4 同一段启动逻辑，拦截 GPU 命令检查环境、断点与完成结果。
    import os
    import sys
    from types import SimpleNamespace
    from api.paa_s4 import S4_WORKER

    cand = tmp_path/'cand'/'TEST'
    cand.mkdir(parents=True)
    driver = tmp_path/'run.py'
    script = cand/'micro.py'
    scanner = tmp_path/'shape_scan.py'
    script.write_bytes(b'candidate')
    scanner.write_bytes(b'scanner')
    def sha(p):
        return hashlib.sha256(p.read_bytes()).hexdigest()
    freeze = cand/'micro.json.freeze.json'
    record = dict(kind='micro_freeze', script_sha256=sha(script), scanner_sha256=sha(scanner))
    freeze.write_text(json.dumps(record))
    calls = []
    def run(cmd, **kw):
        calls.append(kw['env'])
        assert not freeze.exists()
        (cand/'micro.json').write_text(json.dumps(dict(reference=dict(passed=True),
            switch_off=dict(passed=True), rows=[dict(M=1, timing=dict(cold=dict(speedup=1.2)))])))
    ns = dict(os=os, sys=sys, run=tmp_path, cand=cand, driver=driver, work=tmp_path,
              sha=sha, read=lambda p:json.loads(p.read_bytes()), status=lambda *args:None,
              subprocess=SimpleNamespace(run=run))
    exec(S4_WORKER[S4_WORKER.index('def microbench_family'):S4_WORKER.index('def microbench(site)')],ns)
    site = dict(python='py', gpus='2,3', gates={'ref_err_ratio':1.1}, sglang={'pythonpath':'source'},
                remote_env={'CUDA_HOME':'frozen-cuda', 'FLASHINFER_WORKSPACE_BASE':'frozen-cache'})
    scanner.write_bytes(b'changed')
    with pytest.raises(ValueError, match='脚本已变化'):
        ns['microbench_family'](site,[1])
    assert freeze.exists() and not calls
    scanner.write_bytes(b'scanner')
    assert ns['microbench_family'](site,[1])==1.2
    assert ns['microbench_family'](site,[1])==1.2
    assert len(calls)==1 and all(calls[0][k]==v for k,v in site['remote_env'].items())
    assert json.loads(next((tmp_path/'.api-interrupted').rglob(freeze.name)).read_bytes())==record
