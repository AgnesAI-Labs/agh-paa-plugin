"""新增：验证原版投影补采授权、适配和防重入，不调用 GPU。"""
import csv
import hashlib
import json
from pathlib import Path
import subprocess
import sys
from types import SimpleNamespace

import pytest

from tools.lt_capture import research


def write(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data), encoding='utf-8')


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


@pytest.fixture
def run(tmp_path):
    run = tmp_path/'run'
    model = run/'model'
    write(model/'config.json', dict(model_type='qwen3_5', text_config=dict(hidden_size=4096, intermediate_size=12288)))
    site = dict(remote_root=str(tmp_path), gpus='0', port=30111, gates=dict(hit_gain_bound_min=0.005),
                stack=dict(gpu=dict(sm='SM120'), model=dict(quant='BF16', path=str(model))),
                quality=dict(rounds_per_arm=1), server=dict(args=[], env={}))
    write(run/'site.json', site)
    write(run/'S2/breakdown.json', dict(mode='nvtx_batch', coverage_pass=True, coverage_pct=98))
    with (run/'S2/kernels.csv').open('w', newline='', encoding='utf-8') as stream:
        rows = csv.writer(stream)
        rows.writerow('name grid_x grid_y grid_z block_x block_y block_z batch_type pct_all_gpu'.split())
        sig = research.signatures()[research.KEY][0]
        for name, phase, share in [('other','DECODE',30), (sig[0],'PREFILL',50), (sig[0],'DECODE',20)]:
            rows.writerow([name, *sig[1:], phase, share])
    return run


def test_only_measured_decode_signatures(run, monkeypatch):
    site = json.loads((run/'site.json').read_bytes())
    assert [row['line'] for row in research.matching_rows(run,site)] == [4]
    assert not research.matching_rows(run,dict(site, gpus='0,1'))
    assert not research.matching_rows(run,dict(site, gates=dict(hit_gain_bound_min=0.21)))
    site['stack']['gpu']['sm'] = 'SM90'
    assert not research.matching_rows(run,site)
    site['stack']['gpu']['sm'] = 'SM120'
    site['stack']['model']['quant'] = 'NVFP4'
    assert not research.matching_rows(run,site)
    monkeypatch.setattr(research,'SIGNATURE_FILE',run/'site.json')
    with pytest.raises(ValueError, match='签名表'):
        research.signatures()


@pytest.fixture
def prepared(run,monkeypatch):
    if sys.platform != 'linux':
        pytest.skip('驱动依赖 Linux 文件锁')
    # 新增：仅在临时目录使用真实驱动的文件锁、启动确认和输入校验。
    monkeypatch.syspath_prepend(str(run))
    from tools.lt_capture import collect
    monkeypatch.setenv('SCHEME_A_LOCK_DIR', str(run/'locks'))
    source = run/'source'
    source.mkdir()
    subprocess.run(['git','init','-q',str(source)],check=True)
    subprocess.run(['git','-C',str(source),'-c','user.name=test','-c','user.email=test@example.invalid',
                    '-c','commit.gpgsign=false','commit','-qm','test','--allow-empty'],check=True)
    site = collect.drive.load(run/'site.json')
    site['sglang'] = dict(path=str(source))
    site.update(python=sys.executable,remote_env=dict(PATH='/cuda:$PATH'))
    write(run/'site.json', site)
    pinned = collect.drive.pin_sglang_source(run,site)
    write(run/'S0/workload.json', dict(requests=[dict(id=1, input_len=2, output_len=3)]))
    write(run/'S0/freeze.json', dict(files={}, workload_sha256=digest(run/'S0/workload.json')))
    evidence = {key:digest(run/key) for key in ('S2/kernels.csv','S2/breakdown.json')}
    write(run/'S2/diagnose-frozen.json', dict(sglang_source=pinned,site_sha256=digest(run/'site.json'),
                                              nsys_window_s=[20,30]))
    write(run/'S3/api-screening/summary.json', dict(source_sha256={**evidence,'site.json':digest(run/'site.json')}))
    write(run/'state.json',dict(candidate_policy='research_only', auto_capture=True, site=str(run/'site.json'),
                                 model_config_sha256=digest(run/'model/config.json'), site_sha256=digest(run/'site.json'),
                                 stages=dict(S0={},S1={},S2=dict(evidence=evidence))))
    return collect


@pytest.mark.parametrize('value', [False,'true',1,None])
def test_explicit_authorization_required(run,prepared,value):
    state = prepared.drive.load(run/'state.json')
    write(run/'state.json',dict(state,auto_capture=value))
    with pytest.raises(ValueError,match='未授权'):
        prepared.prepare(run,automatic=True)


@pytest.mark.parametrize('name',['.api-pause.json','.api-deleted','.api-job.json','launch-confirmation.json',
                                 'S3/lt-capture','S3/agent-candidate-review.json'])
def test_do_not_overwrite_existing_evidence(run,prepared,name):
    write(run/name,dict(original=True))
    with pytest.raises(ValueError):
        prepared.prepare(run,automatic=True)
    assert prepared.drive.load(run/name)==dict(original=True)


def test_no_old_candidate_and_no_real_gpu(run,prepared,monkeypatch):
    c = prepared
    # 新增：只替代编译、启动与追踪。使用真实锁、合同、确认及防重复校验。
    original = subprocess.run
    def fake_compile(cmd,*args,**kwargs):
        if cmd[0]=='nvcc':
            Path(cmd[-1]).write_bytes(b'mock')
            return
        return original(cmd,*args,**kwargs)
    def fake_trace(rt,p,label,arm,workload):
        assert not p['candidate'] and arm=='O'
        for name in ('trace.sqlite','launch.json','done.json','layers-1.jsonl'):
            write(p['destination']/label/name,{})
        write(p['destination']/label/'P1.json',dict(rows=[dict(id=1,input_len=2,output_len=3,completion_tokens=3)]))
    monkeypatch.setattr(subprocess,'run',fake_compile)
    monkeypatch.setattr(c.drive,'agent_source',lambda:dict(commit='test'))
    monkeypatch.setattr(c.drive,'runtime',lambda _:SimpleNamespace(Workload=lambda p:p,stop=lambda:None))
    monkeypatch.setattr(c.drive,'trace',fake_trace)
    stats = dict(total_ns=100,matched_ns=11,confirmed_ns=10,unmatched_ns=1,
                 rows=[dict(layer=0,projection='mlp.down_proj',m=4,n=4096,k=12288,
                            signature=0,graph=True,count=2,ns=10)])
    monkeypatch.setattr(c,'analyze',lambda *args:stats)
    monkeypatch.setattr(sys,'argv',['collect','--run',str(run),'--research'])
    c.main()
    dest = run/'S3/lt-capture'
    assert not dest.exists() and not (run/'launch-confirmation.json').exists()
    sys.argv.append('--capture')
    with c.gpu_lock.hold('0',30111,wait=False), pytest.raises(ValueError,match='GPU lock'):
        c.main()
    assert not dest.exists() and not (run/'launch-confirmation.json').exists()
    # 新增：从开发入口传到真实脚本，回读脚本生成的授权、冻结资料和报告。
    from api import research_capture, run_control
    header = {'model.language_model.layers.0.'+layer+'.weight':dict(shape=[4096,k],dtype='BF16')
              for layer,k in [('linear_attn.out_proj',4096),('mlp.down_proj',12288)]}
    raw = json.dumps(header).encode()
    (run/'model/part.safetensors').write_bytes(len(raw).to_bytes(8,'little')+raw)
    write(run/'model/model.safetensors.index.json',dict(weight_map=dict.fromkeys(header,'part.safetensors')))
    (run/'S3/development').mkdir()
    monkeypatch.setattr(run_control,'RESUME_GPU_CHECK','\ndef check_resume_gpu(*args): pass\n')
    monkeypatch.setenv('OPENAI_API_KEY','fake')
    def child(command,**options):
        assert command[-2:] == ['--research','--capture']
        assert 'OPENAI_API_KEY' not in options['env']
        assert '$PATH' not in options['env']['PATH'] and options['env']['PATH'].startswith('/cuda:')
        monkeypatch.setattr(sys,'argv',command[2:])
        c.main()
        return SimpleNamespace(returncode=0)
    monkeypatch.setattr(research_capture,'run_child',child)
    driver = research_capture.ROOT/'drivers/source-override-code/bin/run.py'
    site = c.drive.load(run/'site.json')
    state = c.drive.load(run/'state.json')
    result = research_capture.ensure_capture(run,driver,site,state,1)
    assert result['trial']['eligible'] and result['trial']['replay_count']==1
    assert research_capture.ensure_capture(run,driver,site,state,2) == result
    report = c.drive.load(dest/'report.json')
    assert len(report['inputs'])==7 and not (run/'S3/candidates').exists()
    assert report['signature_sha256']==research.SIGNATURE_SHA256
    assert 'auto_capture=true' in c.drive.load(dest/'launch-confirmation-0.json')['user_response']
    assert report['artifacts']['launch-confirmation-0.json']==digest(dest/'launch-confirmation-0.json')
    assert not (run/'launch-confirmation.json').exists()
    with pytest.raises(ValueError):
        c.main()


def test_capture_filters_git_config_as_a_group(run, monkeypatch):
    # 新增：通过补采入口调用真实 Git，确认临时配置不会残缺或泄露。
    from api import research_capture, run_control
    write(run/'state.json', {})
    (run/'S3/development').mkdir(parents=True)
    monkeypatch.setattr(run_control, 'RESUME_GPU_CHECK', '\ndef check_resume_gpu(*args): pass\n')
    config = dict(GIT_CONFIG_COUNT='2', GIT_CONFIG_KEY_0='paa.first', GIT_CONFIG_VALUE_0='a',
                  GIT_CONFIG_KEY_1='paa.second', GIT_CONFIG_VALUE_1='b')
    for key, value in config.items():
        monkeypatch.setenv(key, value)

    def child(command, **options):
        env = options['env']
        result = subprocess.run(['git', 'config', '--list'], cwd=run, env=env,
                                stdout=subprocess.DEVNULL, check=True)
        assert config.keys().isdisjoint(env)
        return result

    monkeypatch.setattr(research_capture, 'run_child', child)
    driver = research_capture.ROOT/'drivers/source-override-code/bin/run.py'
    research_capture.capture(run, driver, {'python': sys.executable}, 1)
