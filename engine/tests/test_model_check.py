import json
import subprocess
from pathlib import Path
from types import SimpleNamespace

import pytest

from api.model_check import MODEL_CHECK
from api.paa_s0 import S0_WORKER


@pytest.mark.parametrize("size,occupied,reserved,locked,expected", [
    (2, [0], "", [], (1, 1)),
    (4, [0], "1", [2], (3, 1)),
    (2, [0, 1], "", [], (0, 0)),
    (1, [], "", [], (0, 1)),
])
def test_detect_server_and_select_gpu(monkeypatch, size, occupied, reserved, locked, expected):
    import sys
    env = {}
    exec(MODEL_CHECK, env)
    def query(command, **kwargs):
        # 新增：模拟设备实际报告的硬件信息。
        if command[1].endswith(',compute_cap'):
            return '\n'.join(f'UUID-{i}, 32607, 0, 32607, 0, 595.58.03, 12.0' for i in range(size))
        if '--query-gpu=index,uuid,name' in command:
            return '\n'.join(f'{i}, UUID-{i}, NVIDIA RTX 5090' for i in range(size))
        assert '--query-compute-apps=gpu_uuid' in command
        return '\n'.join(f'UUID-{i}' for i in occupied)
    monkeypatch.setattr(subprocess, 'check_output', query)
    monkeypatch.setitem(sys.modules, 'gpu_lock', SimpleNamespace(
        status=lambda: [(f'gpu{i}', {}) for i in locked],
        resources=lambda i, port: [f'gpu{i}'] + ([f'port{port}'] if port else [])))
    site = dict(gpus='0', gpus_ask_first=reserved, port=30030,
                stack={'gpu': {'model': 'RTX 5090'}}, server={'args': ['--tp-size', '1']})
    gpu = env['select_gpu'](site, Path('driver.py'))
    assert gpu['total_gpus'] == size
    assert (gpu['gpu_index'], gpu['available_gpus']) == expected
    assert gpu['port'] == 30030 + expected[0]
    assert gpu['supported_gpu_counts'] == list(range(1, size - len([x for x in reserved.split(',') if x]) + 1))


def test_missing_and_truncated_shard(tmp_path):
    ns = {}
    exec(MODEL_CHECK, ns)
    (tmp_path / "config.json").write_text(json.dumps({
        "model_type": "qwen3_5", "text_config": {"dtype": "bfloat16"},
    }))
    name = "part.safetensors"
    (tmp_path / "model.safetensors.index.json").write_text(json.dumps({"weight_map": {"a": name}}))
    with pytest.raises(ValueError, match=name):
        ns["check_weights"](tmp_path)
    header = json.dumps({"a": {"data_offsets": [0, 2]}}).encode()
    shard = tmp_path / name
    shard.write_bytes(len(header).to_bytes(8, "little") + header + b"12")
    assert ns["check_weights"](tmp_path) == (1, 2)  # 修改：分片数和实际权重字节数。
    shard.write_bytes(shard.read_bytes()[:-1])
    with pytest.raises(ValueError, match=name):
        ns["check_weights"](tmp_path)


def test_s0_waits_for_gpu_then_retries_only_lock_conflicts():
    import textwrap
    body = S0_WORKER.split("    step = 'smoke'\n", 1)[1].split("    smoke = read(", 1)[0]
    busy = iter([True, False, False])
    results = iter([
        subprocess.CompletedProcess([], 1, stderr="drive.py: ValueError: GPU lock: gpu0 busy"),
        subprocess.CompletedProcess([], 0, stderr=""),
    ])
    states = []
    ns = dict(require_model=lambda site: (4, 18 * 2**30), site={}, status=states.append,
              driver=Path("bin/run.py"), runtime="python", run="run", sys=__import__("sys"),
              fixed_gpu=lambda *_: {"busy": next(busy)}, time=SimpleNamespace(sleep=lambda _: None),
              subprocess=SimpleNamespace(PIPE=-1, run=lambda *a, **kw: next(results)))
    exec(textwrap.dedent(body), ns)
    assert states == ["queued", "queued", "running", "queued", "running"]


def test_selected_count_sets_visible_devices_and_tensor_parallel():
    env = {}
    exec(MODEL_CHECK, env)
    site = dict(gpus='0', port=30030, server={'args': ['--tp-size', '1']})
    for indices in ([1, 3], [0, 1, 2, 3], list(range(8))):
        configured = env['allocated_site'](site, indices, 30031)
        assert configured['gpus'] == ','.join(map(str, indices))
        assert configured['server']['args'] == ['--tp-size', str(len(indices))]
    assert site['server']['args'] == ['--tp-size', '1']


def test_multigpu_request_reaches_remote_creation(monkeypatch):
    from api import paa
    for key in ('PAA_RUNS_ROOT', 'PAA_DRIVER', 'PAA_SITE_CONFIG'):
        monkeypatch.setenv(key, '/test')
    captured = []
    def remote(script, args, *unused, **kwargs):
        captured.append(json.loads(args[-1]))
        return {'run_id': 'test', 'created': True}
    monkeypatch.setattr(paa, '_run_paa', remote)
    for count in (2, 3, 4, 8):
        request = dict(paa.SUPPORTED_TASK_PROFILE, gpu_num=count)
        paa._create_run(None, request=request)
        assert captured[-1]['gpu_num'] == count


@pytest.mark.parametrize('size,count,free,expected', [(4, 2, 3, 'created'), (4, 4, 3, 'preflight_error'), (8, 8, 8, 'created'), (16, 16, 16, 'created'), (2, 8, 2, 'preflight_error')])
def test_create_run_allocates_exact_count(tmp_path, monkeypatch, capsys, size, count, free, expected):
    import sys
    import shutil
    from api import paa
    monkeypatch.setitem(sys.modules, 'fcntl', SimpleNamespace(LOCK_EX=1, flock=lambda *a: None))
    monkeypatch.setitem(sys.modules, 'gpu_lock', SimpleNamespace(status=lambda: [], resources=lambda i,p: []))
    driver = tmp_path/'driver.py'
    driver.touch()
    root = tmp_path/'runs'
    template = tmp_path/'site.json'
    site = dict(gpus='0',port=30030,stack={'model':{'name':'Qwen3.5-9B'},'gpu':{'model':'RTX 5090'}},
                server={'args':['--tp-size','1']},gates={'primary':[['P1','tpot_tokw']]})
    template.write_text(json.dumps(site))
    def query(command, **kwargs):
        # 新增：模拟设备实际报告的硬件信息。
        if command[1].endswith(',compute_cap'):
            return '\n'.join(f'UUID-{i}, 32607, 0, 32607, 0, 595.58.03, 12.0' for i in range(size))
        if '--query-gpu=index,uuid,name' in command:
            return '\n'.join(f'{i}, UUID-{i}, NVIDIA RTX 5090' for i in range(size))
        return '\n'.join(f'UUID-{i}' for i in range(size-free))
    monkeypatch.setattr(subprocess, 'check_output', query)
    def create(command, **kwargs):
        config = Path(command[command.index('--site')+1])
        selected = json.loads(config.read_bytes())
        assert len(selected['gpus'].split(',')) == count
        assert selected['server']['args'] == ['--tp-size',str(count)]
        run = root/'20261211-api-test'
        run.mkdir()
        shutil.copyfile(config, run/'site.json')
        (run/'state.json').write_text(json.dumps({'site_source':str(config)}))
        return subprocess.CompletedProcess(command,0,stdout=str(run))
    monkeypatch.setattr(subprocess, 'run', create)
    monkeypatch.setattr(sys, 'argv', ['create',str(root),str(driver),str(template),'api-test',json.dumps(dict(paa.SUPPORTED_TASK_PROFILE,gpu_num=count))])
    env = {}
    exec(MODEL_CHECK, env)
    env['require_model'] = lambda site: (4, 18 * 2**30)
    if expected == 'preflight_error':
        with pytest.raises(SystemExit) as stopped:
            exec(paa.CREATE_RUN[len(MODEL_CHECK):], env)
        assert stopped.value.code == 0
    else:
        exec(paa.CREATE_RUN[len(MODEL_CHECK):], env)
    result = json.loads(capsys.readouterr().out)
    assert expected in result
    if expected == 'created':
        selected = json.loads((root/result['run_id']/'site.json').read_bytes())
        indices = list(map(int, selected['gpus'].split(',')))
        profile = dict(model='RTX 5090', count=count, sm='SM120', compute_capability='12.0',
                       memory_total_mib=32607, driver_version='595.58.03', uuids=[f'UUID-{i}' for i in indices])
        assert selected == env['allocated_site'](site, indices, env['gpu_port'](site, indices[0]), profile)
    else:
        assert not list(root.glob('*/state.json'))


def test_count_bytes_once_per_weight_shard(tmp_path):
    # 新增：即使索引声称的大小不正确，也按各分片实际数据长度计算。
    ns={}
    exec(MODEL_CHECK,ns)
    (tmp_path/'model.safetensors.index.json').write_text(json.dumps(dict(
        metadata={'total_size':1},
        weight_map={'a':'one.safetensors','b':'one.safetensors','c':'two.safetensors'})))
    for name,values in [('one',{'a':[0,3],'b':[3,7]}),('two',{'c':[0,5]})]:
        header=json.dumps({k:{'data_offsets':v} for k,v in values.items()}).encode()
        (tmp_path/(name+'.safetensors')).write_bytes(
            len(header).to_bytes(8,'little')+header+b'x'*max(v[1] for v in values.values()))
    assert ns['check_weights'](tmp_path)==(2,12)
