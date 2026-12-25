"""新增：按需补采只模拟推理服务和统计，使用真实锁、驱动回放和启动确认。"""
import runpy
import subprocess
import sys
from types import SimpleNamespace

import pytest

from test_research_collect import digest, prepared, run, write


@pytest.mark.parametrize('change', [
    {}, {'capture_policy':'once'}, {'capture_policy':'on_demand','auto_capture':1},
    {'capture_policy':'on_demand','candidate_policy':'legacy'},
])
def test_demand_never_inherits_old_capture_permission(run,prepared,change):
    state = prepared.drive.load(run/'state.json')
    write(run/'state.json', dict(state, **change))
    with pytest.raises(ValueError,match='授权'):
        prepared.prepare(run,automatic=True,demand_lines=[2])
    if not change:
        assert prepared.prepare(run,automatic=True)[0]['stage'] == 'lt-capture'


@pytest.fixture
def allowed(run,prepared,monkeypatch):
    c = prepared
    site = c.drive.load(run/'site.json')
    write(run/'site.json',dict(site,nsys='mock-nsys'))
    pin = digest(run/'site.json')
    for name in ('state.json','S2/diagnose-frozen.json'):
        data = c.drive.load(run/name)
        data['site_sha256'] = pin
        if name == 'state.json':
            data['capture_policy'] = 'on_demand'
        write(run/name,data)
    summary = run/'S3/api-screening/summary.json'
    info = c.drive.load(summary)
    info['source_sha256']['site.json'] = pin
    write(summary,info)
    monkeypatch.setattr(sys,'argv',['collect','--run',str(run),'--research','--demand-lines','4','2'])
    return c


def test_reordered_or_overlapping_lines_cannot_repeat_gpu_work(run,allowed):
    folder = run/'S3/demand'/allowed.demand.key('replay',[2])
    write(folder/'report.json',dict(mode='replay',lines=[2]))
    write(folder/'complete.json',dict(report_sha256=digest(folder/'report.json')))
    with pytest.raises(ValueError,match='复用'):
        allowed.prepare(run,automatic=True,demand_lines=[4,2])
    assert allowed.prepare(run,automatic=True,demand_lines=[4])[0]['demand_lines'] == [4]


def test_demand_must_be_new_valid_research(run,allowed):
    with pytest.raises(ValueError):
        allowed.prepare(run,demand_lines=[2])
    with pytest.raises(ValueError):
        allowed.prepare(run,automatic=True,demand_lines=[3])  # PREFILL
    write(run/'S3/candidates/DEV_1/manifest.json',{})
    with pytest.raises(ValueError,match='候选'):
        allowed.main()
    assert not (run/'launch-confirmation.json').exists()


@pytest.fixture
def simulator(run,allowed,monkeypatch):
    # 新增：保留 drive.trace 的采样标记、会话结束记录和真实的文件指纹。
    c = allowed
    dest = run/'S3/demand'/c.demand.key('replay',[2,4])
    original = subprocess.run
    def no_compile(cmd,*args,**kwargs):
        assert cmd[0] != 'nvcc'
        return original(cmd,*args,**kwargs)
    monkeypatch.setattr(subprocess,'run',no_compile)
    monkeypatch.setattr(c.drive,'agent_source',lambda:dict(commit='mock'))
    calls = []
    def launch(folder,dirs,observers,prefix,sglang_source):
        assert folder == dest/'DEMAND_NSYS' and not dirs
        assert rt.BIN == c.HERE and observers == ('SCHEME_A_NVTX',)
        assert '--trace=cuda,nvtx' in prefix
        write(folder/'launch.json',dict(cand=dirs, observers=observers,sglang_source=sglang_source))
        (folder/'trace.nsys-rep').touch()
        (folder/'trace.sqlite').write_bytes(b'simulated')
        calls.append('launch')
    def replay(workload,tag,speed,hooks):
        assert [sec for sec,_ in hooks] == [20,30]
        for _,hook in hooks:
            hook()
        return dict(tag=tag,speed=speed,rows=[dict(req,completion_tokens=req['output_len']) for req in workload.reqs])
    def workload(path):
        assert path == run/'S0/workload.json'
        return SimpleNamespace(reqs=c.drive.load(path)['requests'],ids=lambda _:[])
    rt = SimpleNamespace(launch=launch,replay=replay,Workload=workload,prewarm=lambda *_:None,
                         stream=lambda *_:None,stop=lambda:None)
    monkeypatch.setattr(c.drive,'runtime',lambda _:rt)
    def finish(root,lines,folder,used):
        assert root == run and folder == dest and lines == [2,4]
        assert used == dest/'launch-confirmation-0.json'
        assert 'auto_capture=true' in c.drive.load(used)['user_response']
        assert c.drive.load(dest/'demand-frozen.json')['sessions'] == [['DEMAND_NSYS','O']]
        assert not (dest/'markers.so').exists()
        calls.append('finish')
    monkeypatch.setattr(c.demand,'finish_replay',finish)
    return dest,calls


def test_demand_replays_once(run,allowed,simulator):
    dest,calls = simulator
    allowed.main()
    assert not dest.exists() and not calls
    sys.argv.append('--capture')
    with allowed.gpu_lock.hold('0',30111,wait=False), pytest.raises(ValueError,match='GPU lock'):
        allowed.main()
    assert not dest.exists() and not (run/'launch-confirmation.json').exists()
    allowed.main()
    assert calls == ['launch','finish']
    sys.argv[-3:-1] = ['2','4']
    with pytest.raises(ValueError):
        allowed.main()
    assert calls == ['launch','finish'] and not (run/'launch-confirmation.json').exists()


@pytest.mark.parametrize('issue',['trace','incomplete','workload','changed'])
def test_demand_invalid_result_cannot_be_replayed(run,allowed,simulator,issue,monkeypatch):
    dest,calls = simulator
    trace = allowed.drive.trace
    def corrupt(*args):
        db = trace(*args)
        if issue == 'trace':
            db.write_bytes(b'')
        elif issue == 'workload':
            write(run/'S0/workload.json',dict(requests=[]))
        else:
            replay = db.parent/'P1.json'
            write(replay,dict(tag='DEMAND_NSYS',speed=1,rows=[]))
            if issue == 'incomplete':
                done = allowed.drive.load(db.parent/'done.json')
                done['files']['P1.json'] = digest(replay)
                write(db.parent/'done.json',done)
        return db
    monkeypatch.setattr(allowed.drive,'trace',corrupt)
    sys.argv.append('--capture')
    for _ in range(2):
        with pytest.raises(ValueError):
            allowed.main()
    assert calls == ['launch'] and (dest/'launch-confirmation-0.json').is_file()


def test_demand_server_keeps_batch_sync_without_projection_hook(monkeypatch,tmp_path):
    # 新增：按需回放只安装批次 NVTX 和同步保护。
    from tools.lt_capture import server
    monkeypatch.setenv('SCHEME_A_NVTX','1')
    monkeypatch.setattr(sys,'path',list(sys.path))
    calls = []
    monkeypatch.setattr(runpy,'run_path',lambda *a,**kw:calls.append(kw['run_name']))
    monkeypatch.setattr(server,'install',lambda _:calls.append('projection'))
    monkeypatch.setattr(server,'install_trace_sync',lambda _:calls.append('sync'))
    server.install_observers(tmp_path/'DEMAND_NSYS')
    assert calls == ['paa_batch_observer','sync']
    calls.clear()
    server.install_observers(tmp_path/'LT_LAYER_NSYS')
    assert calls == ['projection','paa_batch_observer','sync']
