"""新增：在独立目录验证开发、修复和签名绑定。测试不启动模型或使用 GPU。"""
from contextlib import nullcontext
import json
from pathlib import Path
import shutil
import subprocess
import sys

import pytest

from api import development as dev
from api import dev_candidate as code
from api import dev_probe as probe
from api import paa, auto_drive, s3_auto
from api.opencode_stage import StageReviewError

RID = '20261216-api-' + 'a'*24


@pytest.fixture
def job(tmp_path,monkeypatch):
    root = tmp_path/'runs'
    run = root/RID
    model = tmp_path/'model'
    sg = tmp_path/'sglang'
    bundle = run/'S3/api-screening'
    driver = tmp_path/'driver/bin/run.py'
    for location in [model,bundle,run/'S2',driver.parent,driver.parent.parent/'templates/candidate',
                     sg/'python/sglang/srt/layers']:
        location.mkdir(parents=True,exist_ok=True)
    (sg/'python/sglang/srt/layers/test.py').write_text('def forward(x):\n    return x\n')
    for cmd in [['init','-q'],['add','.'],['-c','user.name=fixture','-c','user.email=test@example.invalid',
                      '-c','commit.gpgsign=false','commit','-qm','fixture']]:
        subprocess.run(['git','-C',str(sg),*cmd],capture_output=True,check=True)
    code.dump(model/'config.json',{'model_type':'test','hidden_size':16})
    code.dump(run/'sglang-source.json',dict(state=dict(path=str(sg),clean=True,commit=code.git(sg,'rev-parse','HEAD'))))
    code.dump(run/'site.json',dict(stack=dict(model=dict(path=str(model),config_sha256=code.sha(model/'config.json')),
              gpu=dict(sm='SM120')),sglang=dict(path=str(sg)),gpus='0',gates=dict(hit_gain_bound_min=0.005)))
    (run/'S2/kernels.csv').write_text('name,batch_type,grid_x,grid_y,grid_z,block_x,block_y,block_z,pct_all_gpu\n'
                                       'unit,DECODE,1,1,1,32,1,1,1.8\nignored,PREFILL,2,1,1,32,1,1,2\n')
    code.dump(run/'S2/breakdown.json',dict(coverage_pass=True,coverage_pct=99))
    data={f:code.sha(run/f) for f in ('S2/kernels.csv','S2/breakdown.json')}
    code.dump(run/'state.json',dict(stages=dict(S0={},S1={},S2=dict(evidence=data)),site_sha256=code.sha(run/'site.json')))
    # 修改：模拟和驱动同级的公开目录及仅含外部参考的筛选结果。
    (tmp_path/'knowledge/kb/network').mkdir(parents=True)
    extra = dict(source='lxe-inference-optimization', catalog_size=905, catalog_sha256='0'*64, network=[])
    code.dump(bundle/'summary.json',dict(source_sha256={**data,'site.json':code.sha(run/'site.json')},
                                       kb_release='network-only-v1',supplemental=extra))
    for n in ['kb-lookup','methods','closed']:
        code.dump(bundle/(n+'.json'),dict(rows=[],memory_entries=[]))
    template = driver.parent.parent/'templates/candidate'
    (template/'patch.py').write_text('# example\n')
    (template/'micro.py').write_text('CASE_METADATA = {}\n' + ''.join('def '+n+'(*args): pass\n' for n in code.FUNCTIONS)
                                     + 'def check_results(): pass\n')
    monkeypatch.setenv('PAA_RUNS_ROOT',str(root))
    monkeypatch.setenv('PAA_DRIVER',str(driver))
    monkeypatch.setenv('PAA_OPENCODE_BIN',sys.executable)
    monkeypatch.setattr(dev,'enabled',lambda:True)
    monkeypatch.setattr(probe,'enabled',lambda:True)
    monkeypatch.setattr(dev,'guarded',lambda run:nullcontext())
    monkeypatch.setattr(probe,'guarded',lambda run:nullcontext())
    monkeypatch.setattr(dev,'run_agent',generate)
    monkeypatch.setattr('api.store.DB_PATH',tmp_path/'guard.db')
    return run


# 修改：外部参考进入开发材料，环境变量不能把资料来源切回旧目录。
def test_supplemental_knowledge_in_developer_context(job, tmp_path, monkeypatch):
    monkeypatch.setenv('PERF_AGENT_KB', str(tmp_path/'private'))
    path = job/'S3/api-screening/summary.json'
    summary = code.read(path)
    summary['supplemental']['network'] = [dict(id='lxe:hint', title='仅供参考', summary='检查分页注意力')]
    code.dump(path, summary)
    context = tmp_path/'context'
    context.mkdir()
    site = code.read(job/'site.json')
    priority = dev.inputs(job, tmp_path/'driver/bin/run.py', context, site, Path(site['sglang']['path']))
    assert code.read(context/'knowledge.json') == {'supplemental': summary['supplemental']}
    assert priority == {'mode':'explore'}
    assert code.read(context/'priority.json') == priority


def generate(workspace,cli):
    folder = workspace/'draft'
    code.dump(folder/'plan.json',dict(development_type='dispatch',type_reason='测试专用的模拟算子分发',
              kernel_lines=[2],m_values=[1,2],n=4,k=8,source_lines=[dict(file='srt/layers/test.py',start=1,end=2)]))
    (folder/'patch.py').write_text("import os\nFLAG='CAND_DRAFT'\ndef apply(log):\n"
        "    if os.getenv(FLAG)=='1': log(hit=True, M=1,N=4,K=8)\n")
    meta=dict(id='unit',N=4,K=8,dtype='bf16',weight_dtype='bf16',quant_method='none',reference_kind='fp64',
              source=dict(kind='real_model',weights='checkpoint',checkpoint='example',layer='test'))
    (folder/'functions.py').write_text('CASE_METADATA='+repr(meta)+'\n'+
        'def make_inputs(m):\n    import os\n    return os.getenv("PAA_DEV_MODEL_DIR")\n'
        'def original(x): return x\n'
        'def candidate(x):\n    import patch\n    return patch.apply(x)\n'
        'def candidate_off(x):\n    import patch\n    return patch.apply(x)\n'
        'def reference(x): return x\n')
    return dict(read=1,write=3)


def record(run):
    return code.read(run/'S3/development/progress.json')


def selected(run,cid):
    manifest = run/'S3/candidates'/cid/'manifest.json'
    return dict(id=cid,manifest_sha256=code.sha(manifest),pins=code.read(manifest)['pins'])


# 修改：仅旧任务保留找不到固定包才开发的逻辑。
def test_legacy_dev_takes_over_only_on_missing_package(job,monkeypatch):
    monkeypatch.setattr(paa,'_run_paa',lambda *a,**k:dict(status='conflict',reason='invalid'))
    with pytest.raises(StageReviewError,match='invalid'):
        auto_drive.prepare_legacy_candidate(RID)
    assert not (job/'S3/development').exists()
    monkeypatch.setattr(paa,'_run_paa',lambda *a,**k:dict(status='no_candidate',reason='missing'))
    cid = auto_drive.prepare_legacy_candidate(RID)
    assert cid.startswith('DEV_') and record(job)['step']=='review'
    target=job/'S3/candidates'/cid
    assert 'check_results' in (target/'micro.py').read_text()
    assert 'CAND_'+cid in (target/'patch.py').read_text()
    assert not (job/'S3/candidates.md').exists()
    assert list(code.read(job/'state.json')['stages'])==['S0','S1','S2']
    with pytest.raises(StageReviewError):
        dev.develop(RID)


def test_failed_probe_requires_new_approval(job,monkeypatch):
    first = dev.develop(RID)
    def retry(workspace,cli):
        task = (workspace/'context/task.md').read_text(encoding='utf-8')
        assert 'probe failed' in task
        patch = workspace/'draft/patch.py'
        patch.write_text(patch.read_text()+'# second\n')
        return dict(read=1,edit=1)
    monkeypatch.setattr(dev,'run_agent',retry)
    monkeypatch.setattr(probe,'measure',lambda *args:'probe failed')
    assert probe.check_or_repair(RID,selected(job,first)) is False
    second = record(job)['candidate']
    assert second!=first and record(job)['attempt']==2
    assert not (job/'S3/candidates'/first).exists()
    assert len(list((job/'S3/development').glob('probe-*/rejected/patch.py')))==1
    monkeypatch.setattr(probe,'measure',lambda *args:None)
    assert probe.check_or_repair(RID,selected(job,second)) is True


def test_repair_limits_and_audit(job,monkeypatch):
    def fail(workspace,cli):
        generate(workspace,cli)
        (workspace/'draft/patch.py').write_text('import subprocess\nFLAG="CAND_DRAFT"')
        return {}
    monkeypatch.setattr(dev,'run_agent',fail)
    with pytest.raises(StageReviewError,match='上限'):
        dev.develop(RID)
    assert len(list((job/'S3/development').rglob('knowledge-draft.json')))==dev.ATTEMPTS
    assert record(job)['status']=='held' and not (job/'S3/candidates').exists()


@pytest.mark.parametrize('error',['stale','source','pause','hold','wrong_row','missing_file'])
def test_does_not_publish_invalid_results(job,monkeypatch,error):
    def altered(workspace,cli):
        generate(workspace,cli)
        draft = workspace/'draft'
        if error=='stale':
            (job/'S2/kernels.csv').write_text('changed')
        if error=='source':
            (workspace/'context/srt/layers/test.py').write_text('a\nb\n')
        if error=='pause':
            code.dump(job/'.api-pause.json',dict(status='paused'))
        if error=='hold':
            code.dump(draft/'hold.json',dict(reason='缺少证据'))
        if error=='wrong_row':
            plan = code.read(draft/'plan.json')
            plan.update(kernel_lines=[3])
            code.dump(draft/'plan.json',plan)
        if error=='missing_file':
            (draft/'patch.py').unlink()
        return {}
    monkeypatch.setattr(dev,'run_agent',altered)
    with pytest.raises(StageReviewError):
        dev.develop(RID)
    assert not list((job/'S3/candidates').glob('*'))
    assert record(job)['status']=='held'


def test_review_is_not_registration_until_pretest(job,monkeypatch):
    cid=dev.develop(RID)
    calls=[]
    def call(script,params,*args,**kw):
        mode=params[0]
        calls.append(mode)
        if mode=='auto-inputs':
            return dict(status='ready', data={'candidates':[selected(job,cid)]}, digest='fixture')
        if mode=='auto-check':
            return dict(status='checked',selected=selected(job,cid))
        return dict(status='registered')
    monkeypatch.setattr(paa,'_run_paa',call)
    monkeypatch.setattr(s3_auto,'ask_reviewer',lambda *a,**k:dict(reason='review',candidate=cid))
    monkeypatch.setattr(probe,'measure',lambda *a:calls.append('measured'))
    s3_auto.auto_review_s3(RID,'cli')
    assert calls==['auto-inputs','auto-check','measured','auto-apply']
    assert record(job)['status']=='ready'


def test_legacy_s3_can_be_resumed_without_fake_log(job,monkeypatch):
    monkeypatch.setattr(paa,'_run_paa',lambda *a,**k:[dict(run_id=RID,managed=True,status='needs_human',
        next_stage='S3',required_action='review_s3_candidates',s3=dict(blocked=True,reason='missing'))])
    assert paa._read_snapshot(RID)['control']=='resume'
    assert not (job/'S3/development').exists()


def test_agent_environment_excludes_server_secrets(monkeypatch):
    monkeypatch.setenv('PAA_SSH_KEY','local-only')
    monkeypatch.setenv('PRIVATE_API_KEY','private')
    assert not {'PAA_SSH_KEY','PRIVATE_API_KEY'} & dev.agent_environment().keys()


@pytest.mark.parametrize('statement',['import triton.language as tl','from triton import language as tl'])
def test_gpu_memory_load_requires_kernel_checks(statement):
    # 新增：允许读取 GPU 内存，同时拒绝用分发类型跳过安全检查。
    patch = statement+'\nimport triton\n@triton.jit\ndef kernel(x):\n    return tl.load(x)\n'
    code.check_module(patch,'patch.py')
    checks = {}
    exec(probe.DEV_CHECKS,checks)
    for kind in ('new_kernel','modify_kernel'):
        checks['check_dev_type'](patch,kind)
    with pytest.raises(ValueError,match='访存'):
        checks['check_dev_type'](patch,'dispatch')
    for name in ('torch','other'):
        with pytest.raises(ValueError,match='系统或文件操作'):
            code.check_module(patch+'\n'+name+'.load(x)','patch.py')


def test_review_attachment_does_not_send_local_config():
    example = 'fixture'
    doc = s3_auto._review_material(dict(site={'password':example},script='/opt/service/model',
                                      candidates=[dict(id='example',secret=example)]))
    assert doc == dict(script='[本地路径]',candidates=[dict(id='example')])


def test_review_holds_before_registering_or_measuring(job,monkeypatch):
    cid=dev.develop(RID)
    def call(script,params,*args,**kw):
        assert params[0]=='auto-inputs'
        return dict(status='ready',data={'candidates':[selected(job,cid)]},digest='example')
    def hold(*args,**kwargs):
        raise StageReviewError('无法确认生产调用点')
    monkeypatch.setattr(paa,'_run_paa',call)
    monkeypatch.setattr(s3_auto,'ask_reviewer',hold)
    monkeypatch.setattr(probe,'measure',lambda *a:pytest.fail('未复核通过不能占卡'))
    with pytest.raises(StageReviewError,match='无法确认'):
        s3_auto.auto_review_s3(RID,'cli')
    assert record(job)['status']=='held' and record(job)['candidate']==cid
    assert not (job/'S3/agent-candidate-review.json').exists()


def test_private_hits_never_reach_developer(job, monkeypatch):
    # 修改：混入旧命中时，在请求开发模型之前停止。
    code.dump(job/'S3/api-screening/kb-lookup.json',dict(rows=[dict(hits=[dict(id='old',where='entries')])]))
    monkeypatch.setattr(dev,'run_agent',lambda *a:pytest.fail('不能发送私有命中'))
    with pytest.raises(StageReviewError,match='非公开知识条目'):
        dev.develop(RID)


def test_feedback_retains_failed_shapes_and_frozen_ratio(tmp_path):
    result=tmp_path/'probe.json'
    ref=dict(passed=False,err_original=0.001,err_candidate=0.002)
    code.dump(result,dict(reference=dict(passed=False,err_ratio=1.1,failed_m=[2,4]),
                          switch_off=dict(passed=True,failed_m=[]),
                          rows=[dict(M=2,numerical=dict(eager=dict(reference=ref)))]))
    message=probe.probe_feedback(result,'private')
    assert all(word in message for word in ['[2, 4]','1.1','0.001','0.002']) and 'private' not in message


@pytest.mark.skipif(not sys.platform.startswith('linux'),reason='仅 Linux 同机开发')
def test_dev_process_timeout_stops_group(tmp_path,monkeypatch):
    import signal
    monkeypatch.setenv('PAA_AUTO_RUN_ID',RID)
    initial = signal.getsignal(signal.SIGTERM)
    flag = tmp_path/'finished'
    with pytest.raises(subprocess.TimeoutExpired):
        dev.run_child([sys.executable,'-c','import time; time.sleep(30)'],timeout=0.2)
    assert signal.getsignal(signal.SIGTERM)==initial
    child = dev.run_child([sys.executable,'-c','from pathlib import Path; Path("finished").touch()'],
                          timeout=5,cwd=tmp_path)
    assert child.returncode==0 and flag.is_file()
