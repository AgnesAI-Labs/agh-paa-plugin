"""第二轮审查回归：只使用临时数据库、临时文件及受控外部调用。"""
import ast
import asyncio
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import threading
import types

import pytest

from api import main, paa, runner, store
from api.paa_s5_api import S5_API_HOST, S5_API_SHARED, S5_API_WORKER, S5_RESUME_CHECK
from tools.abandon_candidate import ABANDON


@pytest.fixture(autouse=True)
def database(tmp_path, monkeypatch):
    if hasattr(store._local, 'conn'):
        store._local.conn.close()
        del store._local.conn
    monkeypatch.setattr(store, 'DB_PATH', tmp_path/'tasks.db')
    runner._cancel_flags.clear()
    store.init()
    yield
    if hasattr(store._local, 'conn'):
        store._local.conn.close()
        del store._local.conn
    runner._cancel_flags.clear()


@pytest.mark.parametrize('boundary', ['snapshot', 'dispatch'])
@pytest.mark.parametrize('outcome', ['success', 'conflict', 'exception'])
def test_cancel_survives_inflight_work(monkeypatch, boundary, outcome):
    """让实际后台停在异步调用中，再通过真实取消接口取消，最后放回旧结果。"""
    tid = store.create(**paa.SUPPORTED_TASK_PROFILE, budget_minutes=60)
    store.update(tid, status='needs_human', payload_patch={
        'run_id': 'r1', 'required_action': 'confirm_s0_protocol',
        'approval': dict(decision='approve', run_id='r1', required_action='confirm_s0_protocol'),
    })
    entered, release = threading.Event(), threading.Event()
    calls = []

    def pause():
        entered.set()
        assert release.wait(5)
        if outcome == 'exception':
            raise RuntimeError('模拟取消后返回的旧错误')

    def read(*args, **kwargs):
        calls.append('read')
        if boundary == 'snapshot':
            pause()
        return dict(status='needs_human', next_stage='S0', required_action='confirm_s0_protocol')

    def dispatch(*args, **kwargs):
        calls.append('dispatch')
        assert boundary == 'dispatch'
        pause()
        return {'status': 'conflict' if outcome == 'conflict' else 'queued', 'reason': '旧结果'}

    monkeypatch.setattr(paa, '_read_snapshot', read)
    monkeypatch.setattr(runner, 'dispatch', dispatch)
    monkeypatch.setattr(runner, 'POLL_SECONDS', 0)

    async def scenario():
        background = asyncio.create_task(runner.run_task(tid, resume_run_id='r1'))
        try:
            assert await asyncio.to_thread(entered.wait, 5)
            await main.cancel_task(tid)
        finally:
            release.set()
        await asyncio.wait_for(background, 5)
        original = store.get(tid)
        runner._publish(tid, {'status': 'running', 'next_stage': 'S1'}, 'r1')
        runner._publish_human(tid, runner.HumanRequired('x', ['approve'], '旧审批'), {}, 'r1')
        await runner.run_task(tid, resume_run_id='r1')
        assert store.get(tid) == original

    asyncio.run(scenario())
    row = store.get(tid)
    assert row['status'] == 'cancelled'
    assert row['payload']['reason'] == '已取消，停止后续推进'
    assert row['payload']['approval'] is None and row['payload']['options'] == []
    assert calls == (['read'] if boundary == 'snapshot' else ['read', 'dispatch'])


def test_failed_s0_stops_without_dispatch(monkeypatch):
    tid = store.create(**paa.SUPPORTED_TASK_PROFILE, budget_minutes=60)
    snapshot = dict(status='failed', next_stage='S0', completed_stages=[],
                    s0={'worker_step': 'smoke'})
    monkeypatch.setattr(paa, '_read_snapshot', lambda *a, **k: snapshot)
    monkeypatch.setattr(runner, 'dispatch', lambda *a, **k: pytest.fail('失败后不能再次派发'))
    asyncio.run(runner.run_task(tid, resume_run_id='r1'))
    row = store.get(tid)
    assert row['status'] == 'failed' and row['progress'] == 0
    assert 'smoke' in row['payload']['reason'] and row['finished_at']
    assert runner.next_action(snapshot, 'r1') is None


def test_resume_routes_to_distinct_mode_and_keeps_review_reason(monkeypatch):
    for key in ('PAA_RUNS_ROOT', 'PAA_DRIVER', 'PAA_RUN_DIR'):
        monkeypatch.setenv(key, '/isolated')
    captured = []
    monkeypatch.setattr(paa, '_run_paa', lambda script, args, *a, **k:
                        captured.append(args) or {'status': 'queued'})
    runner.dispatch('s5_resume', 'r1', 'accept')
    assert captured[0][0] == 'resume'
    tid = store.create(**paa.SUPPORTED_TASK_PROFILE, budget_minutes=60)
    action = 'review_s5_interruption'
    store.update(tid, payload_patch={'approval': dict(decision='accept', run_id='r1', required_action=action)})
    monkeypatch.setattr(paa, '_read_snapshot', lambda *a, **k:
                        dict(status='needs_human', next_stage='S5', required_action=action))
    monkeypatch.setattr(runner, 'dispatch', lambda *a, **k:
                        dict(status='needs_human', required_action=action, reason='Q0 未完成，保留现场'))
    asyncio.run(runner.run_task(tid, resume_run_id='r1'))
    row = store.get(tid)
    assert row['status'] == 'needs_human'
    assert row['payload']['reason'] == 'Q0 未完成，保留现场'
    assert row['payload']['approval'] is None


def write(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False), encoding='utf-8')


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


@pytest.fixture
def resume_case(tmp_path, monkeypatch):
    run = tmp_path/('20261209-api-'+'b'*24)
    work, stage = run/'S5-api', run/'cand/C/S5'
    # 新增：用真实的小权重文件验证旧 S5 入口，只模拟 GPU 驱动。
    model = tmp_path/'model'
    write(model/'config.json', dict(model_type='test', dtype='bfloat16', vocab_size=120000, max_position_embeddings=2048))
    write(model/'tokenizer.json', {})
    (model/'chat_template.jinja').touch()
    header = json.dumps({'x':{'data_offsets':[0,2]}}).encode()
    (model/'model.safetensors').write_bytes(len(header).to_bytes(8,'little')+header+b'xx')
    site = dict(gates={'primary': [['P2', 'e2e_mean']]}, gpus='0', port=31000, workload=dict(ctx=2048),
                stack=dict(gpu=dict(model='RTX 5090'), model=dict(name=model.name, path=str(model), quant='BF16')),
                server=dict(args=['--model-path',str(model),'--tp','1']))
    monkeypatch.setenv('NVIDIA_VISIBLE_DEVICES','all')
    monkeypatch.delenv('CUDA_VISIBLE_DEVICES', raising=False)
    monkeypatch.setattr(sys, 'path', sys.path.copy())
    monkeypatch.setitem(sys.modules, 'gpu_lock', types.SimpleNamespace(status=lambda:[],resources=lambda i,p:[]))
    def query(cmd, **kwargs):
        assert cmd[0] == 'nvidia-smi'
        if cmd[1]=='--query-gpu=index,uuid,name':
            return '0, GPU-00, NVIDIA GeForce RTX 5090'
        if cmd[1]=='--query-compute-apps=gpu_uuid':
            return ''
        return 'GPU-00, 32607, 10, 32597, 0, 595.58.03, 12.0'
    monkeypatch.setattr(subprocess, 'check_output', query)
    write(run/'site.json', site)
    write(run/'state.json', dict(current_cand='C', site_sha256=sha(run/'site.json'),
                                cands={'C': {'gate_profile': 'kernel', 'stages': {'S4': {}}}}))
    trace = run/'S2/diagnose-frozen.json'
    write(trace, dict(site_sha256=sha(run/'site.json'), nsys_window_s=[400, 600]))
    write(work/'plan.json', dict(source={'commit': 'fixed'}, p2_role='frozen_site',
                               gates=site['gates'], s2_trace_plan_sha256=sha(trace), trace_window_s=[400, 460]))
    write(stage/'ab-frozen.json', {'sessions': [['O0', 'O'], ['Q0', 'Q']]})
    write(work/'status.json', {'status': 'queued', 'step': 'ab'})
    (work/'worker.log').write_text('original log', encoding='utf-8')
    for name in ('P1.json', 'P2.json'):
        write(stage/'O0'/name, {'rows': []})
    write(stage/'O0/done.json', {'files': {name: sha(stage/'O0'/name) for name in ('P1.json', 'P2.json')}})
    common, drive = types.ModuleType('common'), types.ModuleType('drive')
    common.effective_gates = lambda run, gates, plan: gates
    common.gates_revision_files = lambda run: []
    common.pin_sglang_source = lambda *a: {'commit': 'fixed'}
    drive.plan = lambda a: {'sessions': [('O0', 'O'), ('Q0', 'Q')]}
    contracts = []
    drive.contract = lambda p: contracts.append(p)
    monkeypatch.setitem(sys.modules, 'common', common)
    monkeypatch.setitem(sys.modules, 'drive', drive)
    ns = {}
    exec(S5_API_SHARED + S5_RESUME_CHECK, ns)
    driver = tmp_path/'driver.py'
    driver.touch()
    return run, work, stage, driver, ns, contracts


@pytest.mark.parametrize('damage', ['none', 'partial', 'changed_result', 'missing_phase',
                                   'changed_site', 'changed_plan', 'statistics', 'pending_confirmation', 'contract'])
def test_resume_validates_before_launch(resume_case, monkeypatch, damage):
    run, work, stage, driver, ns, contracts = resume_case
    if damage == 'partial':
        write(stage/'Q0/P1.json', {'partial': True})
    elif damage == 'changed_result':
        write(stage/'O0/P1.json', {'changed': True})
    elif damage == 'missing_phase':
        write(stage/'O0/done.json', {'files': {'P1.json': sha(stage/'O0/P1.json')}})
    elif damage == 'changed_site':
        write(run/'site.json', {'gates': {}})
    elif damage == 'changed_plan':
        plan = json.loads((work/'plan.json').read_text(encoding='utf-8'))
        plan['gates'] = {}
        write(work/'plan.json', plan)
    elif damage == 'statistics':
        write(stage/'statistics.json', {'overall': '性能通过'})
    elif damage == 'pending_confirmation':
        write(run/'launch-confirmation.json', {})
    elif damage == 'contract':
        def reject(p):
            raise ValueError('measurement contract changed')
        monkeypatch.setattr(sys.modules['drive'], 'contract', reject)
    before = {str(p): p.read_bytes() for p in run.rglob('*') if p.is_file()}
    if damage == 'none':
        assert ns['resume_inputs'](run, driver, 'C', work, stage) == ({'commit': 'fixed'}, [400, 460])
        assert len(contracts) == 1
    else:
        with pytest.raises(ValueError):
            ns['resume_inputs'](run, driver, 'C', work, stage)
    assert {str(p): p.read_bytes() for p in run.rglob('*') if p.is_file()} == before


@pytest.mark.parametrize('partial', [False, True, 'busy'])
def test_resume_host_preserves_logs_and_only_launches_safe_case(resume_case, monkeypatch, capsys, partial):
    run, work, stage, driver, ns, contracts = resume_case
    # 新增：旧版入口同样拒绝原卡被占用，并保留已有证据。
    if partial == 'busy':
        sys.modules['gpu_lock'].status = lambda: [('gpu0', {})]
        sys.modules['gpu_lock'].resources = lambda i,p: ['gpu'+str(i)]
    if partial is True:
        write(stage/'Q0/P1.json', {})
    fcntl = types.ModuleType('fcntl')
    fcntl.LOCK_EX, fcntl.LOCK_NB = 2, 4
    fcntl.flock = lambda *a: None
    monkeypatch.setitem(sys.modules, 'fcntl', fcntl)
    launches = []
    monkeypatch.setattr(subprocess, 'Popen', lambda *a, **k: launches.append((a, k)))
    monkeypatch.setattr(sys, 'argv', ['host', 'resume', str(run.parent), run.name, str(driver), '批准恢复', ''])
    before = {p: p.read_bytes() for p in run.rglob('*') if p.is_file()}
    exec(S5_API_HOST, {'WORKER': S5_API_WORKER})
    result = json.loads(capsys.readouterr().out)
    assert result['status'] == ('conflict' if partial == 'busy' else 'needs_human' if partial else 'queued')
    if partial == 'busy':
        assert '占用' in result['reason']
    assert len(launches) == (0 if partial else 1)
    if launches:
        assert launches[0][0][0][-1] == 'resume'
        assert len(list(work.glob('worker-resume-*.log'))) == 1
    for path, content in before.items():
        assert path.read_bytes() == content


def test_embedded_scripts_compile():
    for script in (S5_API_HOST, S5_API_WORKER, ABANDON):
        compile(script, '<remote-script>', 'exec')


def test_resume_accepts_frozen_two_percent_revision(resume_case, monkeypatch):
    run, work, stage, driver, ns, contracts = resume_case
    revised = {'primary': [['P2', 'e2e_mean']], 'ni': [['ttft_p50', 0.02]]}
    saved = json.loads((work/'plan.json').read_bytes())
    saved['gates'] = revised
    write(work/'plan.json', saved)
    monkeypatch.setattr(sys.modules['common'], 'effective_gates', lambda *a: revised)
    assert ns['resume_inputs'](run, driver, 'C', work, stage) == ({'commit': 'fixed'}, [400, 460])
    monkeypatch.setattr(sys.modules['common'], 'effective_gates', lambda *a: dict(revised, ni=[['ttft_p50', 0.03]]))
    with pytest.raises(ValueError):
        ns['resume_inputs'](run, driver, 'C', work, stage)
