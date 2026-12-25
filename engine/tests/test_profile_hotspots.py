"""新增：用仓库真实固定包在临时实验目录检查 S3 安装、回退和冲突。"""
import csv
import hashlib
import json
import sys

import pytest

from api import auto_drive, development
from api.candidate_profiles import PROFILES
from api.opencode_stage import StageReviewError


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


@pytest.fixture
def experiment(tmp_path, monkeypatch):
    # 只替换示例模型的配置指纹，保留真实的候选清单、签名映射、卡数和架构约束。
    run = tmp_path/('20261216-api-'+'d'*24)
    (run/'S2').mkdir(parents=True)
    (run/'S3').mkdir()
    model = tmp_path/'model'
    model.mkdir()
    monkeypatch.delenv('PAA_SSH_TARGET', raising=False)
    monkeypatch.setenv('PAA_RUNS_ROOT', str(tmp_path))
    monkeypatch.setenv('PYTHONUTF8','1')
    monkeypatch.setattr(development,'enabled',lambda: True)
    monkeypatch.setattr(development,'develop',lambda rid: 'knowledge' if rid==run.name else pytest.fail(rid))

    def setup(cid='LT_SMALL_DENSE', pct=1, batch='DECODE', miss=False, legacy=False, coverage=99):
        profile = PROFILES[cid]
        config = model/'config.json'
        config.write_text(json.dumps(dict(model_type=profile['architecture'],text_config=profile['dimensions'])))
        script = auto_drive.INSTALL_INPUTS.replace(profile['config_sha256'],sha(config))
        if sys.platform=='win32':
            # Windows 只替代 Linux 文件锁，其他逻辑仍由真实子进程执行。
            script = ("import sys,types\nsys.modules['fcntl']=types.SimpleNamespace("
                      "LOCK_EX=2,LOCK_NB=4,flock=lambda *args:None)\n") + script
        monkeypatch.setattr(auto_drive,'INSTALL_INPUTS',script)
        site = dict(stack=dict(model=dict(path=str(model),config_sha256=sha(config),quant=profile['quant']),
                               gpu=dict(sm=profile['gpu_arch'][0])),
                    gpus=','.join(map(str,range(profile['tp'][0]))),gates=dict(hit_gain_bound_min=0.01))
        (run/'site.json').write_text(json.dumps(site))
        (run/'sglang-source.json').write_text(json.dumps(dict(state=dict(commit=profile['commit'],clean=True))))
        folder = auto_drive.ROOT/'delivery'/(cid.lower().replace('_','-')+'-inputs')
        signatures = json.loads((folder/'signature-map.json').read_bytes())
        row = next(iter(signatures.values()))[0]
        if miss:
            row[1] += 1
        with (run/'S2/kernels.csv').open('w',encoding='utf8',newline='') as out:
            writer = csv.writer(out)
            writer.writerow('name,grid_x,grid_y,grid_z,block_x,block_y,block_z,batch_type,pct_all_gpu'.split(','))
            writer.writerow([*row,batch,pct])
        (run/'S2/breakdown.json').write_text(json.dumps(dict(coverage_pass=True,coverage_pct=coverage)))
        hashes = {name:sha(run/name) for name in ('S2/kernels.csv','S2/breakdown.json')}
        site_hash = sha(run/'site.json')
        state = dict(stages=dict(S0={}, S1={}, S2=dict(evidence=hashes)),site_sha256=site_hash)
        (run/'state.json').write_text(json.dumps(state))
        if not legacy:
            bundle = run/'S3/api-screening'
            bundle.mkdir()
            (bundle/'summary.json').write_text(json.dumps(dict(source_sha256={**hashes,'site.json':site_hash})))
        return run
    return setup


@pytest.mark.parametrize('cid',['LT_SMALL_DENSE','NVFP4_BA64'])
def test_matching_frozen_profile_at_gate(experiment,cid):
    run = experiment(cid)
    assert auto_drive.prepare_candidate(run.name) is None
    assert (run/'S3/candidates'/cid/'manifest.json').is_file()


@pytest.mark.parametrize('changes',[dict(miss=True),dict(pct=0),dict(pct=0.99),dict(batch='PREFILL')])
def test_no_effective_profile_uses_knowledge_without_install(experiment,changes):
    run = experiment(**changes)
    assert auto_drive.prepare_candidate(run.name)=='knowledge'
    assert not (run/'S3/candidates').exists()


@pytest.mark.parametrize('reason',['S2/kernels.csv','S2/breakdown.json','S3/api-screening/summary.json','coverage'])
def test_bad_evidence_never_starts_development(experiment,reason):
    run = experiment(miss=True,coverage=94 if reason=='coverage' else 99)
    if reason!='coverage':
        (run/reason).write_text('{}')
    with pytest.raises(StageReviewError, match='校验失败'):
        auto_drive.prepare_candidate(run.name)
    assert not (run/'S3/candidates').exists()


@pytest.mark.parametrize('cid',['MANUAL','LT_SMALL_DENSE'])
def test_existing_candidate_is_not_replaced_on_miss(experiment,cid):
    run = experiment(miss=True)
    path = run/'S3/candidates'/cid/'manifest.json'
    path.parent.mkdir(parents=True)
    path.write_text('{}')
    assert auto_drive.prepare_candidate(run.name) is None
    assert list((run/'S3/candidates').iterdir()) == [path.parent]
    assert path.read_text()=='{}'


def test_partial_fixed_candidate_is_not_treated_as_a_miss(experiment):
    run = experiment(miss=True)
    path = run/'S3/candidates/LT_SMALL_DENSE/patch.py'
    path.parent.mkdir(parents=True)
    path.write_text('# partial')
    with pytest.raises(StageReviewError,match='不完整'):
        auto_drive.prepare_candidate(run.name)
    assert path.read_text()=='# partial'


def test_legacy_without_screening_keeps_original_install(experiment):
    run = experiment(legacy=True,miss=True)
    assert auto_drive.prepare_candidate(run.name) is None
    assert (run/'S3/candidates/LT_SMALL_DENSE/manifest.json').is_file()
