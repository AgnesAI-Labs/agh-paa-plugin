"""新增：串联真实 S2 追踪分析、AI 补采交互和草稿校验。仅模拟模型与显卡。"""
import json
import shutil
import subprocess

import pytest

from api import development as dev, research_capture as rc, dev_probe
from api.dev_candidate import read, dump, sha
from api.opencode_stage import StageReviewError
from tools.lt_capture import demand
from test_capture_metrics import capture
from test_development import generate, job, record, selected


@pytest.fixture
def setup(job, capture, monkeypatch):
    root, source = capture
    shutil.copytree(root/'S2',job/'S2',dirs_exist_ok=True)
    (job/'S0').mkdir()
    for file in ('S0/freeze.json','S0/workload.json','S2/diagnose-frozen.json'):
        dump(job/file,{})
    state = read(job/'state.json')
    state.update(auto_capture=True,capture_policy='on_demand',candidate_policy='research_only')
    inputs = state['stages']['S2']['evidence']
    for path in inputs:
        inputs[path] = sha(job/path)
    dump(job/'state.json',state)
    info = job/'S3/api-screening/summary.json'
    data = read(info)
    data['source_sha256'].update(inputs)
    dump(info, data)
    calls = []
    def simulate(run, driver, site, attempt, *, lines):
        calls.append((attempt,lines))
        base = run/'S3/demand'/demand.key('replay',lines)
        folder = base/'DEMAND_NSYS'
        folder.mkdir(parents=True)
        shutil.copyfile(source,folder/'trace.sqlite')
        for name in ('demand-frozen.json','DEMAND_NSYS/P1.json','DEMAND_NSYS/launch.json','DEMAND_NSYS/done.json'):
            dump(base/name,{})
        auth = base/'launch-confirmation-0.json'
        dump(auth,dict(choice='custom',user_response='auto_capture=true on_demand'))
        demand.finish_replay(run, lines, base, auth)
    monkeypatch.setattr(rc,'capture',simulate)
    return job,calls


def ask(workspace, lines, mode='replay'):
    dump(workspace/'draft/capture.json',dict(mode=mode, lines=lines, reason='核对本轮热点耗时分布'))
    return {'write':1, 'read':3}


def test_multiple_captures_in_one_attempt_and_overlap(setup, monkeypatch):
    run,calls = setup
    requests = iter([('latency',[2]),('replay',[2,2]),('replay',[2]),('replay',[3,2]),None])
    def agent(workspace, cli):
        task = (workspace/'context/task.md').read_text(encoding='utf-8')
        assert '本轮允许按需补采' in task
        item = next(requests)
        if item:
            return ask(workspace, item[1],item[0])
        data = read(workspace/'context/captures.json')['captures']
        assert [(c['mode'],c['lines']) for c in data] == [('latency',[2]),('replay',[2]),('replay',[3])]
        assert data[0]['rows'][0]['count'] == 3
        assert str(run) not in json.dumps(data)
        return generate(workspace, cli)
    monkeypatch.setattr(dev,'run_agent',agent)
    cid = dev.develop(run.name)
    assert record(run)['attempt'] == 1 and calls == [(1,[2]),(1,[3])]
    assert read(run/'S3/candidates'/cid/'manifest.json')['demand_sha256'] == sha(run/'S3/development/captures.json')
    assert dev.develop(run.name) == cid
    assert len(list((run/'S3/development').glob('*/1/request-*.json'))) == 4


def test_restart_keeps_data_for_next_request(setup,monkeypatch):
    run,calls = setup
    (run/demand.ORIGINAL).unlink()
    def pause(workspace,cli):
        if not (workspace/'context/captures.json').exists():
            return ask(workspace,[2],'latency')
        raise StageReviewError('中断测试')
    monkeypatch.setattr(dev,'run_agent',pause)
    with pytest.raises(StageReviewError,match='中断测试'):
        dev.develop(run.name)
    assert record(run)['attempt'] == 0
    def resume(workspace,cli):
        rows = read(workspace/'context/captures.json')['captures']
        assert rows[0]['mode'] == 'replay'
        return ask(workspace,[2,3]) if len(rows) == 1 else generate(workspace,cli)
    monkeypatch.setattr(dev,'run_agent',resume)
    assert dev.develop(run.name) and calls == [(1,[2]),(1,[3])]
    assert record(run)['attempt'] == 1


def test_same_request_twice_after_result_pauses_instead_of_looping(setup,monkeypatch):
    run,calls = setup
    monkeypatch.setattr(dev,'run_agent',lambda w,c:ask(w,[2]))
    with pytest.raises(StageReviewError,match='连续申请'):
        dev.develop(run.name)
    assert calls == [(1,[2])] and record(run)['attempt'] == 0
    trace = next((run/'S3/demand').glob('*/DEMAND_NSYS/trace.sqlite'))
    trace.write_bytes(b'changed')
    with pytest.raises(StageReviewError,match='原始记录已变化'):
        dev.develop(run.name)
    assert calls == [(1,[2])]


@pytest.mark.parametrize('change',['legacy','off','line','bool','untrusted','hold','partial','stale','mode'])
def test_bad_requests_do_not_trigger_replay_or_charge(setup,monkeypatch,change):
    run,calls = setup
    state = read(run/'state.json')
    if change == 'legacy':
        state.pop('capture_policy')
    if change == 'off':
        state['auto_capture'] = False
    dump(run/'state.json',state)
    if change == 'partial':
        (run/'S3/demand'/demand.key('replay',[2])).mkdir(parents=True)
    def agent(workspace,cli):
        data = dict(mode='replay',lines=[2],reason='核对耗时')
        if change == 'line': data['lines'] = [999]
        if change == 'bool': data['lines'] = [True]
        if change == 'untrusted': data['command'] = 'unapproved'
        if change == 'mode': data['mode'] = 'unknown'
        if change == 'hold': dump(workspace/'draft/hold.json',{'reason':'暂停'})
        if change == 'stale': (run/'S2/kernels.csv').write_text('changed')
        dump(workspace/'draft/capture.json',data)
        return {}
    monkeypatch.setattr(dev,'run_agent',agent)
    with pytest.raises(StageReviewError):
        dev.develop(run.name)
    assert not calls and record(run)['attempt'] == 0 and not (run/'S3/candidates').exists()


def test_request_after_probe_failure_retains_previous_draft(setup,monkeypatch):
    run,calls = setup
    first = dev.develop(run.name)
    def repair(workspace, cli):
        patch = workspace/'draft/patch.py'
        assert patch.exists()
        if not (workspace/'context/captures.json').is_file():
            return ask(workspace,[3])
        patch.write_text(patch.read_text()+'# new\n')
        return {'edit':1}
    monkeypatch.setattr(dev_probe,'measure',lambda *a:'精度失败')
    monkeypatch.setattr(dev,'run_agent',repair)
    assert dev_probe.check_or_repair(run.name,selected(run,first)) is False
    assert calls == [(2,[3])] and record(run)['attempt'] == 2


def test_agent_reads_requested_results_before_writing(tmp_path,monkeypatch):
    context = tmp_path/'context'
    context.mkdir()
    dump(context/'captures.json',{})
    def event(tool,path):
        return dict(type='tool_use',part=dict(tool=tool,state=dict(status='completed',input={'path':path})))
    events = [event('read','context/knowledge.json'),event('read','context/priority.json'),
              event('write','draft/plan.json'),dict(type='step_finish')]
    monkeypatch.setattr(dev,'run_child',lambda *a,**k:subprocess.CompletedProcess([],0,'\n'.join(map(json.dumps,events))))
    with pytest.raises(ValueError,match='按需补采'):
        dev.run_agent(tmp_path,'cli')
    events.insert(2,event('read','context/captures.json'))
    assert dev.run_agent(tmp_path,'cli')['knowledge_read']
