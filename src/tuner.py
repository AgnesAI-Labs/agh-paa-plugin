"""AGH single-GPU tuning. SSH calls handle(); the installed runner owns the worker."""
from contextlib import contextmanager, nullcontext
import hashlib
import heapq
import json
import math
import os
from pathlib import Path
import re
import selectors
import signal
import socket
import stat
import statistics
import subprocess
import sys
import tempfile
import time


_ACTIVE = ('queued', 'running')
_ID = re.compile('[0-9a-f]{32}')
_TIMEOUT = 900
_BATCH, _INPUT, _OUTPUT, _REPEATS = 4, 256, 64, 3
_CANDIDATES = {
    'L1': (
        ('静态显存 75%', ['--mem-fraction-static', '0.75']),
        ('静态显存 85%', ['--mem-fraction-static', '0.85']),
        ('限制并发 8', ['--max-running-requests', '8']),
    ),
    'L2': (
        ('关闭 CUDA Graph', ['--disable-cuda-graph']),
        ('Triton 注意力', ['--attention-backend', 'triton']),
        ('FlashInfer 注意力', ['--attention-backend', 'flashinfer']),
    ),
}


class _Problem(ValueError):
    """Only these messages may be returned to the client."""


class _BenchmarkFailure(_Problem):
    def __init__(self, output, returncode):
        super().__init__(_failure(output))
        self.diagnostic = _diagnostic(output, returncode)


def _absolute(value):
    if (not isinstance(value, str) or not value.startswith('/') or value.startswith('//')
            or not value.isprintable() or value == '/' or '..' in Path(value).parts
            or str(Path(value)) != value):
        raise _Problem('请使用规范的绝对路径。')
    return Path(value)


def _private(path):
    info = path.lstat()
    if (not stat.S_ISDIR(info.st_mode) or info.st_uid != os.geteuid()
            or info.st_mode & 0o077 or path.resolve(strict=True) != path):
        raise _Problem('调优目录必须是当前用户的私有目录，且不能包含符号链接。')
    return path


def _regular(path):
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    if not stat.S_ISREG(os.fstat(fd).st_mode):
        os.close(fd)
        raise _Problem('需要可读取的普通文件。')
    return os.fdopen(fd, 'rb')


def _document(path):
    with _regular(path) as f:
        data = f.read(2 * 1024 * 1024 + 1)
    if len(data) > 2 * 1024 * 1024:
        raise _Problem('配置或结果文件过大。')
    result = json.loads(data)
    if not isinstance(result, dict):
        raise _Problem('配置或结果文件格式错误。')
    return result


def _inputs(workspace, model, python):
    managed = Path.home() / '.agh/paa'
    if (model.resolve(strict=True) != model or managed in model.parents
            or workspace in model.parents or model in workspace.parents or model == workspace):
        raise _Problem('请选择工作区外、不含符号链接的本地模型。')
    try:
        config = _document(model / 'config.json')
        weights = False
        for item in model.iterdir():
            if item.is_symlink():
                raise _Problem('模型目录不能包含符号链接。')
            if item.suffix == '.safetensors':
                if not item.is_file() or not item.stat().st_size or not os.access(item, os.R_OK):
                    raise _Problem('模型权重文件为空或不可读。')
                weights = True
        if not weights or not isinstance(config.get('model_type'), str) or not config['model_type'].strip():
            raise _Problem('需要包含 model_type 的 config.json 和本地 safetensors 权重。')
    except (OSError, json.JSONDecodeError, UnicodeError, RecursionError):
        raise _Problem('无法读取模型配置或权重。') from None
    target = python.resolve(strict=True)
    for path in (python, target):
        if (workspace in path.parents or managed in path.parents or model in path.parents
                or ':' in str(path) or not re.fullmatch(r'python(?:3(?:\.\d{1,2})?)?', path.name)):
            raise _Problem('请选择工作区和模型目录外的 SGLang Python。')
    with _regular(target) as f:
        if f.read(4) != b'\x7fELF' or not os.access(python, os.X_OK):
            raise _Problem('需要 Linux Python 可执行文件。')


def _source(req, workspace, model):
    if 'sourcePath' not in req and 'sourceHash' not in req and 'sharedPaths' not in req:
        return None
    path = _absolute(req.get('sourcePath'))
    protected = (model, workspace, Path.home() / '.agh/paa')
    root = path.parent if path.name == 'python' else path
    if any(root == other or other in root.parents or root in other.parents for other in protected):
        raise _Problem('SGLang 源码不能与模型、工作区或托管目录重叠。')
    grants = req.get('sharedPaths', '')
    if not isinstance(grants, str) or ('sharedPaths' in req and not grants):
        raise _Problem('SGLang 源码共享路径授权无效，请重新检测并确认。')
    source = sg_source(str(path), shared_paths=grants, blocked=protected)
    if (not source or source['pythonPath'] != str(path) or source['sharedPaths'] != grants
            or source['fingerprint'] != req.get('sourceHash')):
        raise _Problem('SGLang 源码无效或已变化，请重新检测并确认。')
    if not source['benchmark']:
        raise _Problem('SGLang 源码缺少单批基准模块，请重新检测。')
    # Pin physical origins separately from the logical module paths. Resolving
    # both sides in the child would also accept a link swapped after validation.
    parts = source['benchmark'].split('.')
    if path.joinpath(*parts).is_dir():
        parts.append('__main__')
    origins = []
    for index in range(1, len(parts) + 1):
        target = path.joinpath(*parts[:index])
        if index == len(parts):
            target = target.with_suffix('.py')
        elif (target / '__init__.py').is_file():
            target /= '__init__.py'
        origins.append(str(target.resolve(strict=True)))
    source['origins'] = origins
    return source


def _smi(gpu, query):
    try:
        return subprocess.run(['nvidia-smi', '--id=' + str(gpu), '--query-' + query,
                               '--format=csv,noheader,nounits'], check=True, timeout=5,
                              env={'PATH': _SYSTEM_PATH, 'LC_ALL': 'C'}, stdin=subprocess.DEVNULL,
                              stdout=subprocess.PIPE, stderr=subprocess.DEVNULL).stdout.decode('ascii').strip()
    except (OSError, UnicodeError, subprocess.SubprocessError):
        raise _Problem('无法通过 nvidia-smi 确认 GPU 空闲。') from None


def _device(index, row, apps, env):
    fields = [s.strip() for s in row.split(',')]
    if (len(fields) != 6 or fields[0] != str(index)
            or not re.fullmatch(r'GPU-[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}', fields[1])
            or not all(value.isdigit() for value in fields[2:5])
            or fields[5] not in ('Disabled', '[N/A]', 'N/A')):
        raise _Problem('无法确认物理 GPU 身份、负载或 MIG 状态。')
    uuid = fields[1]
    for key in ('CUDA_VISIBLE_DEVICES', 'NVIDIA_VISIBLE_DEVICES'):
        mask = env.get(key)
        if mask is None or (key == 'NVIDIA_VISIBLE_DEVICES' and mask == 'all'):
            continue
        for token in mask.split(','):
            token = token.strip()
            if token in (str(index), uuid):
                break
            if not re.fullmatch(r'\d+|GPU-[a-fA-F0-9-]+', token):
                raise _Problem('远端可见设备范围无效。')
        else:
            raise _Problem('指定 GPU 不在远端可见设备范围内。')
    if not int(fields[2]) or int(fields[3]) > 256 or int(fields[4]) or apps:
        raise _Problem('GPU 非空闲，已停止调优。请检查显存、利用率和计算进程。')
    return uuid


def _idle_gpu(index):
    row = _smi(index, 'gpu=index,uuid,memory.free,memory.used,utilization.gpu,mig.mode.current')
    return _device(index, row, _smi(index, 'compute-apps=pid'), os.environ)


def _save(job, state):
    with tempfile.NamedTemporaryFile(dir=job, delete=False, mode='w', encoding='utf8') as f:
        json.dump(state, f, ensure_ascii=False, allow_nan=False)
    os.replace(f.name, job / 'result.json')


def _status(job):
    import fcntl
    _private(job)
    path = job / 'result.json'
    state = _document(path)
    if state.get('id') != job.name or 'status' not in state:
        raise _Problem('调优记录无效。')
    if state['status'] in _ACTIVE:
        # The launcher hands this open-file-description lock to the worker. No PID reuse.
        fd = os.open(job, os.O_DIRECTORY | os.O_NOFOLLOW)
        try:
            try:
                fcntl.flock(fd, fcntl.LOCK_SH | fcntl.LOCK_NB)
            except BlockingIOError:
                return state
            state = _document(path)  # worker may have finished between read and lock
            if state['status'] in _ACTIVE:
                state.update(status='failed', reason='执行器意外退出，未完成调优。', best=None)
        finally:
            os.close(fd)
    return state


def _requests(req, workspace):
    if not any(key in req for key in ('datasetId', 'samples', 'datasetName')):
        return None
    if 'datasetName' in req:
        name = req['datasetName']
        if not isinstance(name, str) or not name.strip() or len(name) > 180:
            raise _Problem('数据集名称无效。')
    return dataset_rows(workspace, req.get('datasetId'), req.get('samples'))


def _score(data):
    # one_batch writes only measured sweeps to JSONL; stdout also contains warmup.
    rates = []
    try:
        for line in data.splitlines():
            row = json.loads(line)
            if (row['run_name'], row['batch_size'], row['input_len'], row['output_len']) != (
                    'agh', _BATCH, _INPUT, _OUTPUT):
                raise ValueError
            rate, latency = row['overall_throughput'], row['total_latency']
            if (not all(type(x) in (float, int) and math.isfinite(x) and x > 0 for x in (rate, latency))
                    or not math.isclose(rate * latency, _BATCH * (_INPUT + _OUTPUT), rel_tol=1e-6)):
                raise ValueError
            rates.append(rate)
        if len(rates) != _REPEATS:
            raise ValueError
    except (KeyError, TypeError, ValueError, OverflowError, RecursionError):
        raise _Problem('SGLang 未返回完整、可比的基准数据，请检查版本和可用显存。') from None
    return statistics.median(rates)


def _replay_score(data, replay):
    try:
        stats = json.loads(data)
        samples, inputs, elapsed = stats['samples'], stats['inputs'], stats['elapsed_ns']
        digest = stats['digest']
        if (type(samples) is not int or samples != replay['samples']
                or type(inputs) is not int or inputs < samples
                or not re.fullmatch('[0-9a-f]{64}', digest)
                or not isinstance(elapsed, list) or len(elapsed) != _REPEATS
                or any(type(ns) is not int or not 0 < ns <= _TIMEOUT * 10**9 for ns in elapsed)):
            raise ValueError
        rate = (inputs + samples * _OUTPUT) * 10**9 / statistics.median(elapsed)
    except (KeyError, TypeError, ValueError, OverflowError, RecursionError):
        raise _Problem('SGLang 未返回完整的数据集回放指标。') from None
    # A model's chat template may depend on time. Never compare different token streams.
    if replay.setdefault('baseline', (digest, inputs)) != (digest, inputs):
        raise _Problem('分词结果与默认基准不一致，无法比较。')
    return rate


_IPC_LIMIT = 107  # Linux sockaddr_un.sun_path, excluding the terminating NUL.
_IPC_ERROR = 'SGLang 进程间通信路径过长（Linux 最多 107 字节）。请检查远端 /tmp 是否可用。'


@contextmanager
def _ipc_directory():
    # SGLang creates filesystem-backed ZeroMQ endpoints via NamedTemporaryFile.
    # Never fall back to a long job path or a shared, user-controlled TMPDIR.
    try:
        directory = tempfile.TemporaryDirectory(dir='/tmp', prefix='paa-')
    except OSError:
        raise _Problem('无法在远端 /tmp 创建私有通信目录，请检查权限和剩余空间。') from None
    with directory as path:
        try:
            with tempfile.NamedTemporaryFile(dir=path) as probe:
                if len(os.fsencode(probe.name)) > _IPC_LIMIT:
                    raise _Problem(_IPC_ERROR)
        except OSError:
            raise _Problem('无法在远端 /tmp 创建私有通信目录，请检查权限和剩余空间。') from None
        yield path


# Log messages, paths, and even source lines may contain prompts or credentials.
# Retain only recognized exception types, fixed fragments and known frame locations.
_EXCEPTION = re.compile(rb'\b(ZMQError|RuntimeError|ValueError|TypeError|AssertionError|KeyError|'
                        rb'AttributeError|ImportError|ModuleNotFoundError|OSError|FileNotFoundError|'
                        rb'PermissionError|OutOfMemoryError|NotImplementedError|CalledProcessError|'
                        rb'TimeoutError|ChildProcessError|MemoryError|ConnectionError)(?=:|$)', re.M)
_FRAME = re.compile(rb'File "[^"\r\n]*/(engine|server_args|network|tokenizer_manager|scheduler|'
                    rb'model_runner|model_config|detokenizer_manager|socket|one_batch|bench_one_batch)'
                    rb'\.py", line ([1-9]\d{0,5})\b')


def _diagnostic(output, returncode):
    summary = [f'exit {returncode}' if returncode > 0 else f'signal {-returncode}']
    types = list(dict.fromkeys(_EXCEPTION.findall(output)))
    summary.extend(item.decode('ascii') for item in types[-3:])
    for fragment in (b'sockaddr_un.sun_path', b'IPC_PATH_MAX_LEN', b'CUDA out of memory',
                     b'CUDA error: invalid device ordinal', b'no kernel image is available',
                     b'No space left on device', b'Permission denied', b'undefined symbol',
                     b'No module named', b'unrecognized arguments', b'AGH_REPLAY_CONTEXT',
                     b'AGH_REPLAY_TOKENS', b'AGH_REPLAY_RESULT'):
        if fragment in output:
            summary.append(fragment.decode('ascii'))
            break
    frames = _FRAME.findall(output)[-3:]
    summary.extend(f'{file.decode("ascii")}.py:{line.decode("ascii")}' for file, line in frames)
    return ' · '.join(summary)


def _failure(output):
    text = output.lower()
    if b'sockaddr_un.sun_path' in text or b'ipc_path_max_len' in text or (
            b'ipc path' in text and b'is longer than' in text):
        return _IPC_ERROR
    if b'agh_replay_context' in text:
        return '无法确认模型上下文长度，或样本加输出超过上下文限制。未截断输入。'
    if b'agh_replay_tokens' in text:
        return '本地分词器或对话模板无法处理所选样本。'
    if b'agh_replay_result' in text:
        return '回放请求未完整执行、命中前缀缓存或返回的令牌数不符。'
    if b'no space left on device' in text:
        return '服务器空间不足，请检查工作区、/tmp 和共享内存的剩余空间。'
    if b'no kernel image is available' in text:
        return 'CUDA 内核不支持当前显卡架构，请检查 PyTorch 和 SGLang 内核版本。'
    if b'undefined symbol' in text:
        return '无法加载原生扩展，请检查推理环境中 PyTorch、CUDA 和扩展包的版本是否匹配。'
    if b'out of memory' in text or b'not enough memory' in text:
        return '显存不足，请选择较小模型或更大显存的空闲 GPU。'
    if b'no module named' in text or b'importerror' in text:
        return '找不到 SGLang 单批基准模块或依赖，请检查 Python 环境和版本。'
    if b'unrecognized arguments' in text or b'invalid choice' in text:
        return '当前 SGLang 版本不支持该组参数。'
    if b'trust_remote_code' in text:
        return '模型需要自定义代码，出于安全考虑不执行。'
    return 'SGLang 离线基准失败，请检查模型、CUDA 依赖和后端兼容性。'


# v0.5.22 moved the CLI to benchmark.one_batch. Both variants sweep the Cartesian
# product of lengths/batches after warmup, so repeats do not reload the model.
_BENCH = '''import importlib.util, runpy, numpy
numpy.random.seed(42)
old = "sglang.bench_one_batch"
module = old if importlib.util.find_spec(old) else "sglang.benchmark.one_batch"
runpy.run_module(module, run_name="__main__", alter_sys=True)
'''


# Resolve the complete entry point before running any package initializer. A
# private link exposes only sglang (not its siblings) to multiprocessing spawn.
_PIN_SOURCE = '''import runpy, sys
from importlib.machinery import FileFinder, SourceFileLoader
from pathlib import Path

root, module = Path(sys.argv.pop(1)), sys.argv.pop(1)
sys.path.insert(0, str(Path.cwd() / "source"))
specs = {}

def pin(name, package):
    path = root.joinpath(*name.split("."))
    spec = FileFinder(str(path.parent), (SourceFileLoader, [".py"])).find_spec(name)
    if name in sys.modules or not spec or (spec.submodule_search_locations is not None) != package:
        raise ImportError(name)
    expected = path / "__init__.py" if package else path.with_suffix(".py")
    if spec.origin is None and name != "sglang":  # namespace package
        expected = path
    if Path(spec.origin or path) != expected or expected.resolve(strict=True) != Path(sys.argv.pop(1)):
        raise ImportError(name)
    specs[name] = spec

pin("sglang", True)
if module == "sglang.benchmark.one_batch":
    pin("sglang.benchmark", True)
package = root.joinpath(*module.split(".")).is_dir()
pin(module, package)
if package:
    pin(module + ".__main__", False)

class Selected:
    @staticmethod
    def find_spec(fullname, path, target=None):
        return specs.get(fullname)

sys.meta_path.insert(0, Selected)
'''

_SOURCE_BENCH = _PIN_SOURCE + '''
import numpy
numpy.random.seed(42)
runpy.run_module(module, run_name="__main__", alter_sys=True)
'''


# The selected interpreter receives only a fixed program, model and benchmark
# settings on argv. Its stdin is a private snapshot, never executable source.
_REPLAY = '''import hashlib, json, sys, time
from sglang import Engine
from transformers import AutoTokenizer

model, result, options = sys.argv[1:4]
batch_size, output_size, repeats = map(int, sys.argv[4:])
tokenizer = AutoTokenizer.from_pretrained(model, trust_remote_code=False, local_files_only=True)

def encode(row):
    try:
        if "prompt" in row:
            ids = tokenizer.encode(row["prompt"], padding=False, truncation=False)
        else:
            ids = tokenizer.apply_chat_template(row["messages"], tokenize=True, add_generation_prompt=True,
                                                padding=False, truncation=False, return_dict=False)
    except (ValueError, TypeError, KeyError, AttributeError):
        sys.exit("AGH_REPLAY_TOKENS")
    if not isinstance(ids, list) or not ids or any(type(i) is not int or i < 0 for i in ids):
        sys.exit("AGH_REPLAY_TOKENS")
    return ids

prompts = [encode(row) for row in json.load(sys.stdin.buffer)]
digest = hashlib.sha256()
for ids in prompts:
    digest.update(json.dumps(ids).encode())
batches = [prompts[i:i+batch_size] for i in range(0, len(prompts), batch_size)]

def run(batch):
    params = dict(temperature=0, ignore_eos=True, max_new_tokens=output_size)
    start = time.perf_counter_ns()
    outputs = engine.generate(input_ids=batch, sampling_params=params)
    elapsed = time.perf_counter_ns() - start
    if isinstance(outputs, dict):
        outputs = [outputs]
    if not isinstance(outputs, list) or len(outputs) != len(batch):
        sys.exit("AGH_REPLAY_RESULT")
    for ids, item in zip(batch, outputs):
        meta = item.get("meta_info")
        generated = item.get("output_ids")
        reason = meta.get("finish_reason") if isinstance(meta, dict) else None
        if (item.get("error") or not isinstance(reason, dict) or reason.get("type") != "length"
                or reason.get("length", output_size) != output_size or meta.get("error")
                or type(meta.get("prompt_tokens")) is not int or meta["prompt_tokens"] != len(ids)
                or type(meta.get("completion_tokens")) is not int or meta["completion_tokens"] != output_size
                or meta.get("cached_tokens", 0) != 0
                or not isinstance(generated, list) or len(generated) != output_size
                or any(type(i) is not int or i < 0 for i in generated)):
            sys.exit("AGH_REPLAY_RESULT")
    return elapsed

engine = Engine(model_path=model, device="cuda", load_format="safetensors", random_seed=42,
                trust_remote_code=False, disable_radix_cache=True, **json.loads(options))
try:
    manager = engine.tokenizer_manager
    context = getattr(getattr(manager, "model_config", None), "context_len", None)
    if context is None:
        context = getattr(manager, "context_len", None)
    if type(context) is not int or max(map(len, prompts)) + output_size > context:
        sys.exit("AGH_REPLAY_CONTEXT")
    run(batches[0])
    elapsed = [sum(run(batch) for batch in batches) for _ in range(repeats)]
finally:
    engine.shutdown()
with open(result, "x") as stream:
    json.dump(dict(samples=len(prompts), inputs=sum(map(len, prompts)), digest=digest.hexdigest(),
                   elapsed_ns=elapsed), stream)
'''


def _engine_options(flags):
    if not flags:
        return {}
    if not any(flags == approved for group in _CANDIDATES.values() for _, approved in group):
        raise _Problem('未批准的调优参数。')
    option = flags[0][2:].replace('-', '_')
    cast = {'mem_fraction_static': float, 'max_running_requests': int}.get(option, str)
    return {option: True if len(flags) == 1 else cast(flags[1])}


def _benchmark(job, scratch, python, uuid, model, flags, source=None, replay=None):
    env = {'PATH': _inference_path(python), 'HOME': scratch,
           'CUDA_VISIBLE_DEVICES': uuid, 'HF_HUB_OFFLINE': '1',
           'TRANSFORMERS_OFFLINE': '1', 'HF_HUB_DISABLE_TELEMETRY': '1', 'PYTHONDONTWRITEBYTECODE': '1'}
    with (
        (_ipc_directory() if replay else nullcontext(scratch)) as tmpdir,
        tempfile.TemporaryDirectory(dir=scratch) as cwd,
        (tempfile.TemporaryFile(dir=cwd) if replay else nullcontext(subprocess.DEVNULL)) as stdin,
    ):
        env['TMPDIR'] = tmpdir
        result = Path(cwd) / 'result.jsonl'
        command = [python, '-I', '-B']
        program = _REPLAY if replay else _BENCH
        if source:
            mount = Path(cwd) / 'source'
            mount.mkdir()
            (mount / 'sglang').symlink_to(Path(source['pythonPath']) / 'sglang')
            program = _PIN_SOURCE + _REPLAY if replay else _SOURCE_BENCH
            command.extend(['-X', 'pycache_prefix=' + cwd, '-c', program,
                            source['pythonPath'], source['benchmark'], *source['origins']])
        else:
            command.extend(['-c', program])
        if replay:
            stdin.write(replay['payload'])
            stdin.seek(0)
            command.extend([model, str(result), json.dumps(_engine_options(flags)),
                            str(_BATCH), str(_OUTPUT), str(_REPEATS)])
        else:
            command.extend(['--device', 'cuda', '--model-path', model,
                            '--load-format', 'safetensors', '--random-seed', '42', '--run-name', 'agh',
                            '--result-filename', str(result), '--batch-size', *([str(_BATCH)] * _REPEATS),
                            '--input-len', str(_INPUT), '--output-len', str(_OUTPUT), *flags])
        deadline = time.monotonic() + _TIMEOUT
        tail = b''
        with selectors.DefaultSelector() as poll, subprocess.Popen(
                command, env=env, cwd=cwd, start_new_session=True, stdin=stdin,
                stdout=subprocess.PIPE, stderr=subprocess.STDOUT) as proc:
            try:
                poll.register(proc.stdout, selectors.EVENT_READ)
                while True:
                    if (job / 'cancel').exists():
                        raise _Problem('已取消调优。')
                    if time.monotonic() >= deadline:
                        raise _Problem('单组基准超过 15 分钟，已终止。')
                    if poll.select(0.5):
                        block = os.read(proc.stdout.fileno(), 32768)
                        if block:
                            tail = (tail + block)[-16384:]
                            continue
                        poll.unregister(proc.stdout)
                    if proc.poll() is not None:
                        break
            finally:
                if proc.returncode is None:
                    try:
                        os.killpg(proc.pid, signal.SIGKILL)
                    except ProcessLookupError:
                        pass
            if proc.returncode:
                raise _BenchmarkFailure(tail, proc.returncode)
        if not result.is_file():
            raise _Problem('SGLang 未生成基准结果，请检查版本。')
        with _regular(result) as f:
            data = f.read(65536)
            return _replay_score(data, replay) if replay else _score(data)


def _finish(state):
    valid = [trial for trial in state['trials'] if trial['throughput'] is not None]
    baseline = state['trials'][0]['throughput']
    if baseline is None or len(valid) < 2:
        state.update(status='failed', reason='基准失败或无可比候选，未生成建议。')
        return
    winner = max(valid, key=lambda trial: trial['throughput'])
    gain = round(100 * (winner['throughput'] / baseline - 1), 2)
    state.update(status='succeeded', reason='部分候选失败，仅比较有效结果。' if len(valid) < len(state['trials']) else '',
                 best=dict(label=winner['label'], flags=winner['flags'], throughput=winner['throughput'], gainPct=gain))


def _worker(directory, python, uuid):
    job = _private(Path(directory))
    state = _document(job / 'result.json')
    state['status'] = 'running'
    try:
        # Reverify after handoff, then keep one immutable input for every candidate.
        replay = None
        if not (job / 'cancel').exists():
            rows = _requests(state, job.parent.parent)
            if rows is not None:
                replay = dict(samples=state['samples'], payload=json.dumps(rows, ensure_ascii=False).encode())
                del rows
        with tempfile.TemporaryDirectory(dir=job) as scratch:
            for label, flags in (('默认基准', []), *_CANDIDATES[state['level']]):
                if state['trials']:
                    time.sleep(2)  # let the previous CUDA context and utilization sample expire
                if (job / 'cancel').exists():
                    break
                if _idle_gpu(state['gpu']) != uuid:
                    raise _Problem('GPU 物理标识发生变化，已停止。')
                if (job / 'cancel').exists():
                    break
                source = _source(state, job.parent.parent, Path(state['model']))
                trial = dict(label=label, flags=flags, throughput=None, error='')
                state['trials'].append(trial)
                _save(job, state)
                try:
                    rate = _benchmark(job, scratch, python, uuid, state['model'], flags, source, replay)
                except _Problem as error:
                    rate = None
                    trial['error'] = str(error)
                    if isinstance(error, _BenchmarkFailure):
                        trial['diagnostic'] = error.diagnostic
                if source:
                    _source(state, job.parent.parent, Path(state['model']))
                trial['throughput'] = rate
                _save(job, state)
                if (job / 'cancel').exists() or (not flags and trial['error']):
                    break
        if (job / 'cancel').exists():
            state.update(status='cancelled', reason='已取消调优。')
        else:
            _finish(state)
    except _Problem as error:
        state.update(status='failed', reason=str(error))
    except (OSError, subprocess.SubprocessError):
        state.update(status='failed', reason='无法启动 SGLang 或读写调优结果。')
    _save(job, state)


def _start(req, workspace, job):
    if sys.platform != 'linux':
        raise _Problem('自动调优仅支持 Linux。')
    import fcntl
    gpu, level = req.get('gpu'), req.get('level')
    if type(gpu) is not int or gpu < 0 or level not in ('L1', 'L2'):
        raise _Problem('请选择单个物理 GPU 编号和 L1 或 L2。')
    release = req.get('release')
    if not isinstance(release, str) or not re.fullmatch(r'[A-Za-z0-9][\w.-]{0,127}', release):
        raise _Problem('执行器版本无效。')
    base = _private(workspace / 'releases' / release)
    runner, interpreter = base / 'runner.py', base / 'venv/bin/python3'
    if (req.get('runner') != str(runner) or req.get('interpreter') != str(interpreter)
            or interpreter.resolve(strict=True) != interpreter or not interpreter.is_file()):
        raise _Problem('请重新安装并校验调优执行器。')
    model, python = _absolute(req.get('model')), _absolute(req.get('python'))
    _inputs(workspace, model, python)
    selected = _source(req, workspace, model)
    _requests(req, workspace)
    with _regular(runner) as source, socket.socket(socket.AF_UNIX) as lock:
        if (os.fstat(source.fileno()).st_size > 1024 * 1024
                or hashlib.sha256(source.read()).hexdigest() != req.get('runnerSha256')):
            raise _Problem('执行器校验失败，请重新安装。')
        uuid = _idle_gpu(gpu)
        try:
            # Abstract socket: cross-workspace exclusion, released even on worker death.
            lock.bind('\0agh-sglang-' + uuid)
        except OSError:
            raise _Problem('GPU 已被其他调优任务锁定，无法独占。') from None
        job.parent.mkdir(mode=0o700, exist_ok=True)
        _private(job.parent)
        job.mkdir(mode=0o700)
        fd = os.open(job, os.O_DIRECTORY | os.O_NOFOLLOW)
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
            state = dict(id=job.name, status='queued', model=str(model), gpu=gpu,
                         level=level, reason='', trials=[], best=None)
            if 'datasetId' in req:
                state.update(datasetId=req['datasetId'], samples=req['samples'])
                if 'datasetName' in req:
                    state['datasetName'] = req['datasetName']
            if selected:
                state.update(sourcePath=selected['pythonPath'], sourceHash=selected['fingerprint'])
                if selected['sharedPaths']:
                    state['sharedPaths'] = selected['sharedPaths']
            _save(job, state)
            try:
                subprocess.Popen([str(interpreter), '-I', '-B', '-c',
                                  "import runpy,sys; runpy.run_path(sys.argv[1])['_worker'](*sys.argv[2:])",
                                  '/proc/self/fd/' + str(source.fileno()), str(job), str(python), uuid],
                                 pass_fds=(source.fileno(), fd, lock.fileno()), cwd=job,
                                 start_new_session=True, stdin=subprocess.DEVNULL,
                                 stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            except OSError:
                state.update(status='failed', reason='无法启动独立执行器，请重新初始化。')
                _save(job, state)
            return state
        finally:
            os.close(fd)


def handle(req):
    if req.get('datasets'):
        return dataset_handle(req)
    if req.get('l3'):
        return l3_handle(req)
    try:
        workspace = _private(_absolute(req.get('workspace')))
        root = workspace / 'tuning'
        action = req.get('action')
        if action == 'list':
            if not root.exists() and not root.is_symlink():
                return {'jobs': []}
            entries = ((p.lstat().st_mtime_ns, p) for p in _private(root).iterdir()
                       if _ID.fullmatch(p.name) and not p.is_symlink() and p.is_dir())
            return {'jobs': [_status(p) for _, p in heapq.nlargest(20, entries) if (p / 'result.json').is_file()]}
        ident = req.get('id')
        if not isinstance(ident, str) or not _ID.fullmatch(ident):
            raise _Problem('调优任务编号无效。')
        job = root / ident
        if action == 'start':
            return _start(req, workspace, job)
        if action not in ('status', 'cancel'):
            raise _Problem('不支持的调优操作。')
        _private(root)
        state = _status(job)
        if action == 'cancel' and state['status'] in _ACTIVE:
            try:
                os.close(os.open(job / 'cancel', os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600))
            except FileExistsError:
                pass
            state['reason'] = '已请求取消，等待执行器停止。'
        return state
    except _Problem:
        raise
    except (OSError, ValueError, RuntimeError, KeyError):
        raise _Problem('调优任务、文件或路径无效，请检查远端工作区和权限。') from None
