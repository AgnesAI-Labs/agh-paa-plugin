"""新增：查找源码和开发计数的回归用例，不启动模型或使用 GPU。"""
import pytest

from api import development as dev, dev_probe
from api.dev_candidate import read, dump
from api.opencode_stage import StageReviewError
from test_development import generate, job, record, selected


@pytest.fixture
def research(job):
    dump(job/'state.json', dict(read(job/'state.json'), candidate_policy='research_only'))
    return job


def test_source_list_is_directly_readable(research, monkeypatch):
    def run(workspace, cli):
        context = workspace/'context'
        paths = (context/'files.txt').read_text(encoding='utf-8').splitlines()
        assert paths == ['context/srt/layers/test.py']
        assert (workspace/paths[0]).is_file()
        task = (context/'task.md').read_text(encoding='utf-8')
        assert 'context/srt/layers/linear.py' in task and 'srt/layers/linear.py' in task
        return generate(workspace, cli)
    monkeypatch.setattr(dev, 'run_agent', run)
    cid = dev.develop(research.name)
    refs = read(research/'S3/candidates'/cid/'implementation-evidence.json')
    assert refs[0]['file'] == 'srt/layers/test.py'


@pytest.mark.parametrize('stop', ['hold', 'timeout', 'pause'])
def test_unfinished_session_keeps_draft_and_budget(research, monkeypatch, stop):
    def interrupt(workspace, cli):
        usage = generate(workspace, cli)
        if stop == 'hold':
            dump(workspace/'draft/hold.json', {'reason':'暂时缺少调用点'})
        elif stop == 'pause':
            dump(research/'.api-pause.json', {'status':'paused'})
        else:
            raise StageReviewError('无进展，已暂停')
        return usage
    monkeypatch.setattr(dev, 'run_agent', interrupt)
    with pytest.raises(StageReviewError):
        dev.develop(research.name)
    folder = research/'S3/development'
    assert record(research)['attempt'] == 0 and record(research)['status'] == 'held'
    assert len(list(folder.rglob('patch.py'))) == 1
    assert not (research/'S3/candidates').exists()
    (research/'.api-pause.json').unlink(missing_ok=True)
    monkeypatch.setattr(dev, 'run_agent', generate)
    assert dev.develop(research.name).startswith('DEV_')
    assert record(research)['attempt'] == 1


def test_driver_stop_keeps_used_count(research, monkeypatch):
    # 新增：真实暂停信号在 run_child 中会转换成 SystemExit，必须继续传给推进器。
    def stop(workspace, cli):
        generate(workspace, cli)
        raise SystemExit(143)
    monkeypatch.setattr(dev, 'run_agent', stop)
    with pytest.raises(SystemExit) as stopped:
        dev.develop(research.name)
    assert stopped.value.code == 143
    assert record(research)['attempt'] == 0 and record(research)['status'] == 'held'
    assert list((research/'S3/development').glob('*/pending-1/patch.py'))


def test_rejected_then_interrupted_and_resume(research, monkeypatch):
    def run(workspace, cli):
        patch = workspace/'draft/patch.py'
        if patch.exists():
            raise StageReviewError('无进展')
        usage = generate(workspace, cli)
        patch.write_text('import subprocess\nFLAG="CAND_DRAFT"')
        return usage
    monkeypatch.setattr(dev, 'run_agent', run)
    with pytest.raises(StageReviewError, match='无进展'):
        dev.develop(research.name)
    assert record(research)['attempt'] == 1
    monkeypatch.setattr(dev, 'run_agent', generate)
    assert dev.develop(research.name)
    assert record(research)['attempt'] == 2


def test_interrupted_repair_after_probe(research, monkeypatch):
    first = dev.develop(research.name)
    monkeypatch.setattr(dev_probe, 'measure', lambda *args:'精度失败')
    def stop(*args):
        raise StageReviewError('无进展')
    monkeypatch.setattr(dev, 'run_agent', stop)
    with pytest.raises(StageReviewError, match='无进展'):
        dev_probe.check_or_repair(research.name, selected(research, first))
    assert record(research)['attempt'] == 1 and record(research)['status'] == 'held'
    monkeypatch.setattr(dev, 'run_agent', generate)
    assert dev.develop(research.name)
    assert record(research)['attempt'] == 2
