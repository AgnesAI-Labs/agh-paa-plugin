"""新增：贯通新任务、S3 补采、开发、复核和 S4 选取，不调用外部模型或显卡。"""
import json
import os
from pathlib import Path
import sys

import pytest

from api import auto_drive, development, dev_probe, paa, research_capture, s3_auto
from api.dev_candidate import read, sha, dump
from api.opencode_stage import StageReviewError
from api.paa_s3 import S3_HOST
from api.paa_s4 import S4_COMMON
from tools.lt_capture import research
from test_development import job, generate, record, selected
from test_profile_hotspots import experiment
from test_lt_s3_evidence import material, trial_material, add_capture


@pytest.fixture
def fresh(job, monkeypatch):
    state = read(job/'state.json')
    state.update(candidate_policy='research_only', auto_capture=False)
    dump(job/'state.json', state)
    monkeypatch.delenv('PAA_SSH_TARGET', raising=False)
    monkeypatch.setattr(auto_drive, 'prepare_legacy_candidate', lambda *_:pytest.fail('不能走旧包'))
    return job


@pytest.mark.skipif(sys.platform != 'linux', reason='真实 S3 锁只在 Linux 上运行')
def test_research_through_review_and_next_stage(fresh, monkeypatch):
    # 新增：用真实驱动检索公开库、生成清单、复核并登记。模拟 AI 回答和显卡执行。
    root = auto_drive.ROOT
    driver = root/'drivers/source-override-code/bin/run.py'
    monkeypatch.setenv('PAA_DRIVER',str(driver))
    (fresh/'S3/api-screening').rename(fresh/'unit-test-screening')
    state = read(fresh/'state.json')
    site = read(root/'config/site.example.json')
    actual = read(fresh/'site.json')
    site.update(remote_root=str(fresh.parent),sglang=actual['sglang'])
    site['stack']['gpu']['sm'] = 'SM120'
    site['stack']['model'].update(actual['stack']['model'])
    dump(fresh/'site.json',site)
    kernels = fresh/'S2/kernels.csv'
    kernels.write_text(kernels.read_text().replace('unit,','paged_attention_decode,'))
    dump(fresh/'S2/breakdown.json',dict(coverage_pass=True,coverage_pct=100,by_category={}))
    state.update(site=str(fresh/'site.json'),site_sha256=sha(fresh/'site.json'),baseline=[],history=[],cands={})
    for stage in ('S0','S1'):
        state['stages'][stage]['evidence'] = {}
    for path in state['stages']['S2']['evidence']:
        state['stages']['S2']['evidence'][path] = sha(fresh/path)
    dump(fresh/'state.json',state)
    dump(fresh/'S3/preference.json', dict(preferred_candidate='LT_SMALL_DENSE'))
    params = [str(fresh.parent),fresh.name,str(driver),'']
    assert paa._run_paa(S3_HOST,['prepare',*params],'初筛失败')['status'] == 'prepared'
    def develop(workspace, cli):
        context = workspace/'context'
        assert read(context/'priority.json') == {'mode':'explore'}
        public = read(context/'knowledge.json')['supplemental']
        assert public['catalog_size'] == 905 and public['network']
        assert not (context/'projections.json').exists()
        return generate(workspace, cli)
    monkeypatch.setattr(development, 'run_agent', develop)
    cid = auto_drive.prepare_candidate(fresh.name)
    assert cid.startswith('DEV_') and record(fresh)['attempt'] == 1
    monkeypatch.setattr(development, 'run_agent', lambda *_:pytest.fail('不重复开发'))
    assert auto_drive.prepare_candidate(fresh.name) == cid
    assert paa._run_paa(S3_HOST,['register',*params],'手工登记失败')['status'] == 'conflict'
    def reviewer(cli, prompt, **kw):
        assert cid in prompt and 'paged_attention_decode' in prompt
        rows = read(fresh/'S3/api-screening/kb-lookup.json')['rows']
        return dict(candidate=cid, decision='PASS', reason='只核对草稿',
                    kernels=[dict(index=i,reason='测试用的逐行反馈') for i in range(len(rows))],
                    memory=[], methods=[], closed=[])
    calls = []
    monkeypatch.setattr(s3_auto, 'ask_reviewer', reviewer)
    monkeypatch.setattr(dev_probe, 'measure', lambda *a:calls.append(a[3].name))
    s3_auto.auto_review_s3(fresh.name, 'test')
    assert calls == [cid]
    ns = {}
    exec(S4_COMMON,ns)
    state = read(fresh/'state.json')
    assert ns['s4_active_id'](fresh,state) == cid
    assert not ns['s4_candidate_available'](fresh,state,'LT_SMALL_DENSE')
    with pytest.raises(ValueError):
        ns['s4_spec'](fresh,'LT_SMALL_DENSE')
    path = next((fresh/'S3/development').glob('*/1/package/manifest.json'))
    path.write_text('{}')
    assert not ns['s4_candidate_available'](fresh,state,cid)


def test_no_legacy_when_agent_unavailable_or_held(fresh,monkeypatch):
    monkeypatch.setattr(development, 'enabled', lambda:False)
    with pytest.raises(StageReviewError, match='不可用'):
        auto_drive.prepare_candidate(fresh.name)
    monkeypatch.setattr(development, 'enabled', lambda:True)
    def hold(workspace, cli):
        dump(workspace/'draft/hold.json',dict(reason='没有可靠的优化点'))
        return {}
    monkeypatch.setattr(development, 'run_agent', hold)
    with pytest.raises(StageReviewError, match='没有可靠'):
        auto_drive.prepare_candidate(fresh.name)
    assert not (fresh/'S3/candidates').exists()


def test_resume_cannot_reset_limit_after_failed_probes(fresh,monkeypatch):
    monkeypatch.setattr(dev_probe,'measure',lambda *args:'精度失败')
    first = auto_drive.prepare_candidate(fresh.name)
    for attempt in (1,2):
        assert record(fresh)['attempt'] == attempt
        assert not dev_probe.check_or_repair(fresh.name,selected(fresh,first))
        first = auto_drive.prepare_candidate(fresh.name)
    with pytest.raises(StageReviewError, match='上限'):
        dev_probe.check_or_repair(fresh.name,selected(fresh,first))
    with pytest.raises(StageReviewError, match='上限'):
        auto_drive.prepare_candidate(fresh.name)
    assert len(list((fresh/'S3/development').glob('probe-*/rejected/manifest.json'))) == 3
    assert 'S3' not in read(fresh/'state.json')['stages']


@pytest.fixture
def diagnostic(trial_material, monkeypatch):
    load, old, model = trial_material
    run = load.__globals__['run']
    (run/'S3/development').mkdir()
    site = read(run/'site.json')
    site['gpus'] = '0'
    site['stack']['gpu'] = {'sm':'SM120'}
    site['stack']['model']['quant'] = 'BF16'
    dump(run/'site.json', site)
    dump(model/'config.json',dict(model_type='qwen3_5',hidden_size=4096,intermediate_size=12288))
    dump(run/'S2/breakdown.json',dict(coverage_pass=True, coverage_pct=99, mode='nvtx_batch'))
    state = dict(candidate_policy='research_only',auto_capture=True)
    calls = []
    def simulate(*args):
        calls.append(True)
        add_capture(load, confirmed=197)
        dest = run/'S3/lt-capture'
        auth = dest/'launch-confirmation-0.json'
        dump(auth,dict(choice='custom',user_response='auto_capture=true'))
        report = read(dest/'report.json')
        report['inputs'] = {k:v for k,v in report['inputs'].items() if not k.startswith('S3/candidates/')}
        report['artifacts'][auth.name] = sha(auth)
        report['signature_sha256'] = research.SIGNATURE_SHA256
        dump(dest/'report.json',report)
        dump(dest/'complete.json',dict(report_sha256=sha(dest/'report.json')))
        old.rename(run.parent/'unused')
    monkeypatch.setattr(research_capture,'capture',simulate)
    return run,site,state,calls


def test_capture_authorization_and_reuse(diagnostic):
    run,site,state,calls = diagnostic
    def collect():
        return research_capture.ensure_capture(run,None,site,state,1)
    for value in (False, None, 'true', 1):
        state['auto_capture'] = value
        assert collect() is None
    state['auto_capture'] = True
    site['stack']['gpu']['sm'] = 'SM90'
    assert collect() is None and not calls
    site['stack']['gpu']['sm'] = 'SM120'
    info = collect()
    assert info['trial']['eligible'] and info['confirmed_pct'] == 19.7
    assert info['s2_lines'] == [dict(line=2,signature=0)]
    assert collect() == info and calls == [True]
    assert str(run.parent) not in json.dumps(info)
    (run/'S3/lt-capture/LT_LAYER_NSYS/P1.json').write_text('{}')
    with pytest.raises(ValueError, match='指纹变化'):
        collect()
    assert len(calls) == 1


def test_partial_capture_never_restarts(diagnostic):
    run,site,state,calls = diagnostic
    (run/'S3/lt-capture').mkdir()
    with pytest.raises(ValueError,match='未完成'):
        research_capture.ensure_capture(run,None,site,state,1)
    assert not calls


def test_developer_must_receive_verified_capture(fresh,monkeypatch):
    state = read(fresh/'state.json')
    state['auto_capture'] = True
    dump(fresh/'state.json',state)
    def capture(*args):
        report = fresh/'S3/lt-capture/report.json'
        report.parent.mkdir()
        dump(report,{'test':True})
        result = dict(report_sha256=sha(report),confirmed_pct=19.7)
        dump(fresh/'S3/development/projections.json',result)
        return result
    def develop(workspace,cli):
        assert read(workspace/'context/projections.json')['confirmed_pct'] == 19.7
        assert 'projections.json' in (workspace/'context/task.md').read_text(encoding='utf-8')
        return generate(workspace,cli)
    monkeypatch.setattr(research_capture, 'ensure_capture', capture)
    monkeypatch.setattr(development, 'run_agent', develop)
    cid = auto_drive.prepare_candidate(fresh.name)
    spec = read(fresh/'S3/candidates'/cid/'manifest.json')
    assert spec['capture_sha256'] == sha(fresh/'S3/development/projections.json')
    dump(fresh/'S3/lt-capture/report.json',{})
    with pytest.raises(StageReviewError,match='补采结果已变化'):
        auto_drive.prepare_candidate(fresh.name)


@pytest.mark.parametrize('old', ['LT_SMALL_DENSE','NVFP4_BA64'])
def test_matching_old_patch_never_installed(experiment,old):
    # 同样的签名在旧任务中命中真实固定包，新任务仍必须走自主研究。
    fresh = experiment(old)
    dump(fresh/'state.json', dict(read(fresh/'state.json'),candidate_policy='research_only'))
    assert auto_drive.prepare_candidate(fresh.name) == 'knowledge'
    assert not (fresh/'S3/candidates').exists()
