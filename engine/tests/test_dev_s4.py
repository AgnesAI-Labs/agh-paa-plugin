"""开发候选的装载、审核绑定和实测门槛。只使用临时文件与 CPU，不调用模型或 GPU。"""
import hashlib
import json
from pathlib import Path
import runpy
import sys
import types

import pytest

from api.paa_s4 import S4_COMMON, S4_WORKER

CID = 'DEV_0011223344556677'
ROOT = 'S3/candidates/' + CID


def write(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data) if not isinstance(data, str) else data, encoding='utf8')


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def read(path):
    return json.loads(path.read_bytes())


@pytest.fixture
def pool(tmp_path):
    run = tmp_path/'run'
    model = tmp_path/'model'
    write(model/'config.json', {'model_type': 'unit'})
    write(run/'site.json', dict(stack=dict(model=dict(path=str(model))), gates={'ref_err_ratio': 1.1}))
    write(run/'sglang-source.json', {'state': dict(commit='c'*40, clean=True)})
    write(run/'S2/kernels.csv', 'synthetic')
    package = run/ROOT
    write(package/'patch.py', f'FLAG="CAND_{CID}"\ndef apply(log):\n    log(hit=True)\ndef helper():\n    return 7\n')
    write(package/'micro.py', 'from patch import helper\n')
    write(package/'signature-map.json', {})
    write(package/'implementation-evidence.json', [])
    pins = {ROOT+'/'+p.name: sha(p) for p in package.iterdir()}
    spec = dict(study=ROOT, flag='CAND_'+CID, reference_patch=ROOT+'/patch.py',
                signature_map=ROOT+'/signature-map.json', pins=pins, op_signature='test',
                development_type='dispatch', type_reason='test', type_checks=[], kb_refs=[],
                m_values=[2], n=512, k=128, kernel_sha256=sha(run/'S2/kernels.csv'),
                site_sha256=sha(run/'site.json'), model_config_sha256=sha(model/'config.json'),
                base_commit='c'*40)
    write(package/'manifest.json', spec)
    audit = dict(candidates=[dict(id=CID, pins=pins, manifest_sha256=sha(package/'manifest.json'))],
                 input_sha256='d'*64, decision=dict(decision='PASS', candidate=CID, digest='d'*64))
    write(run/'S3/agent-candidate-review.json', audit)
    write(run/'S3/candidates.md', '# '+CID)
    state = dict(site_sha256=spec['site_sha256'], cands={}, stages=dict(
        S2=dict(evidence={'S2/kernels.csv': spec['kernel_sha256']}),
        S3=dict(evidence={p: sha(run/p) for p in ('S3/candidates.md', 'S3/agent-candidate-review.json')})))
    write(run/'state.json', state)
    return run


def change_spec(run, **changes):
    package = run/ROOT
    spec = dict(read(package/'manifest.json'), **changes)
    write(package/'manifest.json', spec)
    return spec


def worker(run, monkeypatch):
    # 新增：真实 worker 脚本只初始化，以临时驱动替代正式运行入口。
    driver = run/'bin/run.py'
    write(driver.with_name('shape_scan.py'), '# fixture')
    monkeypatch.setitem(sys.modules, 'fcntl', types.ModuleType('fcntl'))
    monkeypatch.setattr(sys, 'argv', ['worker', str(run), str(driver), str(run), CID, 'test'])
    ns = {'__name__': 'cpu_fixture'}
    exec(S4_WORKER, ns)
    ns['paa'] = lambda *args: None
    ns['cand'].mkdir(parents=True)
    ns['install_candidate'](dict(op_share=0.2))
    ns['check_dev_install']()
    return ns


def test_registered_digest_binds_the_only_executable_package(pool):
    ns = {}
    exec(S4_COMMON, ns)
    state = read(pool/'state.json')
    assert ns['s4_candidate_available'](pool, state, CID)
    audit_path = pool/'S3/agent-candidate-review.json'
    audit = read(audit_path)
    audit['decision']['decision'] = 'HOLD'
    write(audit_path, audit)
    assert not ns['s4_candidate_available'](pool, state, CID)
    state['stages']['S3']['evidence']['S3/agent-candidate-review.json'] = sha(audit_path)
    assert not ns['s4_candidate_available'](pool, state, CID)


def test_repinning_modified_source_cannot_bypass_s3(pool):
    ns = {}
    exec(S4_COMMON, ns)
    path = ROOT+'/patch.py'
    write(pool/path, '# replaced')
    pins = read(pool/ROOT/'manifest.json')['pins']
    pins[path] = sha(pool/path)
    change_spec(pool, pins=pins)
    assert not ns['s4_candidate_available'](pool, read(pool/'state.json'), CID)


@pytest.mark.parametrize('field,bad', [
    ('base_commit', '0'*40), ('kernel_sha256', '0'*64), ('model_config_sha256', '0'*64),
    ('site_sha256', '0'*64), ('flag', 'CAND_SOMETHING_ELSE'), ('development_type', 'bogus'),
    ('m_values', [1, 1]), ('type_checks', [{'result': 'passed'}]), ('waivers', {'hit_share': 'ignored'}),
])
def test_pool_rejects_invalid_contract(pool, field, bad):
    ns = {}
    exec(S4_COMMON, ns)
    spec = change_spec(pool, **{field: bad})
    with pytest.raises(ValueError):
        ns['verify_dev_pool'](pool, CID, spec)


def test_wrapper_rechecks_code_and_hides_control_secrets(pool, monkeypatch):
    ns = worker(pool, monkeypatch)
    script = ns['cand']/'patch.py'
    # 新增：只在被测字典中模拟凭据，不影响测试进程或本机环境。
    example = 'unit'
    env = {'DEEPSEEK_API_KEY': example, 'PAA_SSH_KEY': example, 'OPENCODE_CONFIG': example,
           'CUDA_HOME': '/cuda', 'PAA_JOB_TOKEN': 'process-id', 'PAA_DEV_MODEL_DIR': 'model'}
    monkeypatch.setattr(ns['os'], 'environ', env)
    clean = ns['dev_environment']({})
    assert set(clean) == {'CUDA_HOME', 'PAA_JOB_TOKEN', 'PAA_DEV_MODEL_DIR'}
    with pytest.raises(ValueError):
        ns['dev_environment']({'server': {'env': {'DEEPSEEK_API_KEY': example}}})
    patch = runpy.run_path(str(script))
    assert patch['helper']() == 7 and env == clean
    events = []
    patch['apply'](lambda **event: events.append(event))
    assert events == [{'hit': True}]
    write(pool/ROOT/'patch.py', '# replace')
    with pytest.raises(RuntimeError, match='输入已变化'):
        runpy.run_path(str(script))


def test_resume_refuses_tampered_micro_or_wrapper(pool, monkeypatch):
    ns = worker(pool, monkeypatch)
    for file in ('patch.py', 'micro.py'):
        path = ns['cand']/file
        old = path.read_bytes()
        path.write_bytes(b'# different')
        with pytest.raises(ValueError, match='被替换'):
            ns['check_dev_install']()
        path.write_bytes(old)


def micro_result(ns, output):
    freeze = output.with_suffix('.json.freeze.json')
    meta = dict(N=512, K=128, reference_kind='fp64',
                source=dict(kind='real_model', weights='checkpoint', checkpoint='unit', layer='test'))
    write(freeze, dict(kind='micro_freeze', case_metadata=meta, script_sha256=sha(ns['cand']/'micro.py'),
                       scanner_sha256=sha(ns['driver'].with_name('shape_scan.py'))))
    precision = dict(original_dtype='bf16', candidate_dtype='bf16',
                     reference=dict(kind='fp64', passed=True, err_original=0.1, err_candidate=0.1))
    rounds, reps, warmup = (7, 16, 5) if output.name == 'micro.json' else (1, 1, 1)
    timing = dict(original={'median_us': 2, 'samples_us': [2]*rounds},
                  candidate={'median_us': 1, 'samples_us': [1]*rounds}, speedup=2)
    row = dict(M=2, switch_off={'bit_exact': True}, timing=dict(hot=timing, cold=timing),
               numerical=dict(eager=precision, cold=precision, hot=precision))
    write(output, dict(kind='candidate_micro', fixture_identity_smoke=False, metadata=meta, rows=[row],
                       timing=dict(rounds=rounds, reps=reps, warmup=warmup),
                       reference=dict(kind='fp64', passed=True, err_ratio=1.1), switch_off=dict(passed=True),
                       freeze=dict(path=str(freeze), sha256=sha(freeze))))


def test_measured_numbers_override_passed_text(pool, monkeypatch):
    ns = worker(pool, monkeypatch)
    output = ns['cand']/'micro.json'
    site = read(pool/'site.json')
    micro_result(ns, output)
    good = ns['validate_dev_micro'](site, output)
    assert good['rows'][0]['M'] == 2
    for key, bad in [('fixture_identity_smoke', True), ('rows.0.switch_off.bit_exact', False),
                     ('rows.0.numerical.cold.reference.err_candidate', 0.9),
                     ('rows.0.timing.hot.speedup', 9), ('metadata.K', 129), ('freeze.sha256', '0'*64)]:
        data = json.loads(json.dumps(good))
        parts = key.split('.')
        row = data
        for step in parts[:-1]:
            row = row[int(step)] if step.isdigit() else row[step]
        row[parts[-1]] = bad
        write(output, data)
        with pytest.raises(ValueError):
            ns['validate_dev_micro'](site, output)


@pytest.mark.parametrize('kind', ['new_kernel', 'modify_kernel'])
def test_kernel_memory_check_uses_separate_files(pool, monkeypatch, kind):
    ns = worker(pool, monkeypatch)
    site = dict(read(pool/'site.json'), python='test', gpus='0', sglang={'pythonpath': '/unit'})
    ns['spec']['development_type'] = kind
    ns['check_dev_install'] = lambda: None
    ns['shutil'] = types.SimpleNamespace(which=lambda *a, **kw: '/bin/compute-sanitizer')
    def fake(cmd, **kw):
        assert '--error-exitcode' in cmd and kw['check']
        assert str(ns['cand']/'memcheck.json') in cmd and str(ns['cand']/'micro.json') not in cmd
        write(Path(cmd[cmd.index('--log-file')+1]), '========= ERROR SUMMARY: 0 errors')
        micro_result(ns, ns['cand']/'memcheck.json')
    ns['subprocess'] = types.SimpleNamespace(run=fake)
    ns['dev_memcheck'](site)
    ns['subprocess'] = None  # 已完成的 memcheck 恢复时不重测。
    ns['dev_memcheck'](site)
    write(ns['cand']/'memcheck.log', '========= ERROR SUMMARY: 1 error')
    with pytest.raises(ValueError, match='零错误'):
        ns['dev_memcheck'](site)


def test_only_measured_hits_allowed(pool, monkeypatch):
    ns = worker(pool, monkeypatch)
    micro_result(ns, ns['cand']/'micro.json')
    hits = dict(hit_calls=20, calls=22, rows=[dict(hit=20, shape=dict(M=2, N=512, K=128))])
    checks = ns['dev_results'](hits, ns['cand']/'report.json')
    assert '20/22' in checks[1]['result']
    hits['rows'][0]['shape']['M'] = 3
    with pytest.raises(ValueError, match='真实命中'):
        ns['dev_results'](hits, ns['cand']/'report.json')


def test_s5_s6_environment_and_code_seal(pool, monkeypatch):
    from api.dev_s4 import DEV_RUNTIME
    from api.paa_s5_api import S5_API_WORKER
    from api.paa_s67 import S6_WORKER
    assert all(DEV_RUNTIME in source for source in (S5_API_WORKER, S6_WORKER))
    ns = worker(pool, monkeypatch)
    exec(DEV_RUNTIME, ns)
    state = read(pool/'state.json')
    names = [ROOT+'/'+f for f in ('manifest.json', 'patch.py', 'micro.py')] + [f'cand/{CID}/patch.py']
    evidence = {k: sha(pool/k) for k in names}
    state['cands'][CID] = dict(stages={'S4': {'evidence': evidence}})
    write(pool/'state.json', state)
    example = 'unit'
    env = dict(XDG_DATA_HOME='state', PAA_SSH_KEY=example, DEEPSEEK_API_KEY=example, PATH='tools')
    monkeypatch.setattr(ns['os'], 'environ', env)
    ns['prepare_dev_runtime'](pool, CID)
    assert env == {'PATH': 'tools'}
    write(pool/names[-1], '# replaced')
    with pytest.raises(ValueError, match='已登记'):
        ns['prepare_dev_runtime'](pool, CID)
