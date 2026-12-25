"""新增：模拟 GPU 开发测试超时和原候选续测，无需显卡或等待。"""
import subprocess
import sys

import pytest

from api import development, dev_probe
from api.dev_candidate import dump, read, sha
from api.opencode_stage import StageReviewError
from test_development import job, record, selected


def test_probe_timeout_preserves_candidate_for_resume(job, monkeypatch):
    # 新增：补齐测试驱动需要的站点设置，仍用真实的候选生成和指纹核验。
    site = read(job/'site.json')
    site['python'] = sys.executable
    site['sglang']['pythonpath'] = site['sglang']['path']
    site['gates']['ref_err_ratio'] = 1.1
    dump(job/'site.json', site)
    state = read(job/'state.json')
    state.update(candidate_policy='research_only', site_sha256=sha(job/'site.json'))
    dump(job/'state.json', state)
    summary = job/'S3/api-screening/summary.json'
    data = read(summary)
    data['source_sha256']['site.json'] = state['site_sha256']
    dump(summary, data)
    cid = development.develop(job.name)
    candidate = selected(job, cid)
    monkeypatch.setattr(development, 'run_agent', lambda *_: pytest.fail('超时后不能重复开发'))
    monkeypatch.setattr(dev_probe, 'DEV_WORKER', """
def check_resume_gpu(*args): pass
def dev_environment(site): return {}
def validate_dev_micro(*args): pass
""")
    calls = []

    def simulate(command, *, timeout, cwd, **kwargs):
        calls.append(cwd)
        assert timeout == 1800
        if len(calls) == 1:
            raise subprocess.TimeoutExpired(command, timeout)
        return subprocess.CompletedProcess(command, 0)

    monkeypatch.setattr(dev_probe, 'run_child', simulate)
    with pytest.raises(StageReviewError, match='GPU.*30 分钟') as error:
        dev_probe.check_or_repair(job.name, candidate)
    development.review_progress(job.name, str(error.value))
    assert record(job)['status'] == 'held'
    assert development.develop(job.name) == cid
    assert selected(job, cid) == candidate
    assert dev_probe.check_or_repair(job.name, candidate)
    assert record(job)['attempt'] == 1
    assert len(set(calls)) == 2 and all((p/'probe.log').exists() for p in calls)
