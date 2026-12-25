"""L3 preflight and approved site materialization in the private job."""
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import selectors
import shutil
import signal
import socket
import stat
import subprocess
import sys
import time


_SITE_REV = 'baa9befa381511cd4d56f83980951e5a45fffc6d'
_SITE_MAX = 128 * 1024 * 1024


def _site_digest(obj):
    return hashlib.sha256(json.dumps(obj, sort_keys=True, allow_nan=False, separators=(',', ':')).encode()).hexdigest()


def _site_bytes(path, limit=_SITE_MAX):
    with _regular(path) as stream:
        info = os.fstat(stream.fileno())
        if not 0 < info.st_size <= limit:
            raise _Problem(f'{path.name} 为空或超过 {limit // 1024} KiB。')
        data = stream.read(info.st_size + 1)
        if len(data) != info.st_size or info.st_ctime_ns != os.fstat(stream.fileno()).st_ctime_ns:
            raise _Problem('文件在检测期间发生变化，请重新检查。')
        return data


def _site_external(value, blocked):
    path = _absolute(value)
    # The driver expands {root} in every string, including paths.
    if ('{root}' in value or _sensitive(path) or path.resolve(strict=True) != path
            or any(path.is_relative_to(p) or p.is_relative_to(path) for p in blocked)):
        raise _Problem('请使用工作区外、与其他输入分开且不含符号链接或 {root} 的真实路径。')
    return path


def _site_clean(root, commit):
    # Never run status/diff/update-index here. Compare the index and raw checkout
    # to the commit without invoking any clean/smudge filters or textconv tools.
    def git(*args):
        return subprocess.check_output(['git', '-C', root, '-c', 'core.fsmonitor=false',
                                        '-c', 'core.hooksPath=/dev/null', *args],
                                       stdin=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=3,
                                       env=dict(PATH=os.defpath, GIT_CONFIG_NOSYSTEM='1', GIT_CONFIG_GLOBAL=os.devnull,
                                                GIT_ALLOW_PROTOCOL='', GIT_OPTIONAL_LOCKS='0', GIT_NO_LAZY_FETCH='1',
                                                GIT_NO_REPLACE_OBJECTS='1'))

    # The official driver will later use Git diff to pin the launch. Reject local
    # command configuration even when it didn't change any versioned files.
    names = git('config', '--local', '--includes', '--name-only', '--list', '-z').lower().split(b'\0')
    if any(k.startswith((b'filter.', b'diff.', b'core.fsmonitor', b'core.hookspath', b'core.worktree',
                         b'extensions.worktreeconfig')) for k in names):
        raise _Problem('请使用没有自定义 Git 过滤器、钩子或工作树重定向的官方独立检出。')
    if ((root / os.fsdecode(git('rev-parse', '--git-path', 'MERGE_HEAD').strip())).exists()
            or git('ls-files', '--others', '--exclude-standard', '-z')):
        return False
    tree = git('ls-tree', '-r', '-z', commit).split(b'\0')
    index = git('ls-files', '--stage', '-z').split(b'\0')
    if len(tree) != len(index) or len(tree) <= 1:
        return False
    checked = {root}
    for item, staged in zip(tree, index):
        if not item:
            continue
        fields, name = item.split(b'\t', 1)
        mode, kind, oid = fields.split()
        if staged != mode + b' ' + oid + b' 0\t' + name:
            return False
        if name.startswith(b'python/sglang/'):
            continue  # sg_source already compared this entire package to the tree.
        path = root / os.fsdecode(name)
        if path.parent not in checked:
            if path.parent.resolve(strict=True) != path.parent or not path.is_relative_to(root):
                return False
            checked.add(path.parent)
        if kind == b'commit':  # An uninitialized submodule is clean.
            if path.is_symlink() or (path.exists() and (not path.is_dir() or any(path.iterdir()))):
                return False
            continue
        if mode == b'120000':
            data = os.fsencode(os.readlink(path))
            blob = hashlib.sha1(b'blob %d\0' % len(data) + data)
        else:
            with _regular(path) as stream:
                info = os.fstat(stream.fileno())
                if mode != (b'100755' if info.st_mode & stat.S_IXUSR else b'100644'):
                    return False
                blob = hashlib.sha1(b'blob %d\0' % info.st_size)
                hashlib.file_digest(stream, lambda: blob)
        if blob.hexdigest().encode() != oid:
            return False
    return True


def _site_sglang(req, engine, blocked):
    lock = _document(engine / 'config/sglang.lock.json')
    if lock['commit'] != _SITE_REV or lock['tag'] != 'v0.5.22':
        raise _Problem('引擎版本锁不符，请重新初始化工作区。')
    if not req.get('sourcePath') or not req.get('sourceHash'):
        raise _Problem('安装版不能作为 L3 原版。请检出官方 SGLang v0.5.22，填写源码路径并重新检测、确认指纹。')
    path = _site_external(req['sourcePath'], blocked)
    grants = req.get('sharedPaths', '')
    source = sg_source(str(path), shared_paths=grants, blocked=blocked)
    if not source or source['commit'] != _SITE_REV or source['dirty'] is not False:
        raise _Problem('请检查系统 Git，并使用干净的官方 SGLang v0.5.22（baa9befa3815）检出，不能使用修改版或已安装包。')
    root = _site_external(source['root'], blocked)
    if (source['fingerprint'] != req['sourceHash'] or source['sharedPaths'] != grants or source['links']['external']
            or Path(source['pythonPath']) != root / 'python' or path not in (root, root / 'python')):
        raise _Problem('源码指纹或导入路径不符。请使用独立官方检出，移除外部共享链接后重新检测、确认。')
    if not _site_clean(root, _SITE_REV):
        raise _Problem('请使用无暂存、未跟踪文件、未完成合并或工作树改动的官方 v0.5.22 检出。')
    return dict(path=str(root), pythonpath=source['pythonPath'], commit=_SITE_REV, fingerprint=source['fingerprint'])


def _site_python(req, blocked):
    if not req.get('python'):
        raise _Problem('请在服务器环境中指定已有 SGLang 虚拟环境的 bin/python 并重新检测。')
    python = _absolute(req['python'])
    root = _site_external(str(python.parent.parent), blocked)
    binary = _site_external(str(python.resolve(strict=True)), blocked)
    if (python.parent.name != 'bin' or python.parent.is_symlink() or ':' in str(python)
            or not all(re.fullmatch(r'python(?:3(?:\.\d{1,2})?)?', p.name) for p in (python, binary))
            or not os.access(python, os.X_OK)):
        raise _Problem('请选择可执行的 Linux 虚拟环境 bin/python。')
    with _regular(binary) as stream:
        if stream.read(4) != b'\x7fELF':
            raise _Problem('请选择 Linux Python 二进制程序，不支持启动脚本。')
    cfg = _site_bytes(root / 'pyvenv.cfg', 16384).decode('utf8')
    version = re.search(r'(?m)^version(?:_info)?\s*=\s*(3\.\d+)\b', cfg)
    if not version:
        raise _Problem('请检查虚拟环境 pyvenv.cfg 中的 Python 版本。')
    folder = root / 'lib' / ('python' + version[1]) / 'site-packages'
    versions = dict(python=version[1])
    distributions = {'torch': 'torch', 'numpy': 'numpy', 'transformers': 'transformers',
                     'flashinfer_python': 'flashinfer', 'sgl_kernel': 'sglang_kernel'}
    for item in folder.glob('*.dist-info'):
        name = item.name.partition('-')[0].lower()
        if name not in distributions or item.is_symlink():
            continue
        with _regular(item / 'METADATA') as stream:
            header = stream.read(4096).decode('ascii', 'replace')
        package = re.search(r'(?im)^Name: ([\w.-]+)\r?$', header)
        value = re.search(rf'(?m)^Version: ({_SG_VERSION})\r?$', header)
        if package and package[1].lower().replace('-', '_') == name and value:
            versions[distributions[name]] = value[1]
    missing = [p for p in ('torch', 'numpy', 'transformers') if p not in versions or not _sg_file(folder / p / '__init__.py', True)]
    if missing:
        raise _Problem('请在选定虚拟环境安装完整的包（含版本元数据）：' + '、'.join(missing))
    # Read the build literals without importing packages or running the interpreter.
    text = _site_bytes(folder / 'torch/version.py', 65536).decode('utf8')
    cuda = re.search(r'''(?m)^cuda(?:\s*:[^=\n]+)?\s*=\s*['"](\d+\.\d+)['"]''', text)
    build = re.search(rf'''(?m)^__version__(?:\s*:[^=\n]+)?\s*=\s*['"]({_SG_VERSION})['"]''', text)
    if build:
        versions['torch'] = build[1]
    if not cuda or '+cpu' in versions['torch']:
        raise _Problem('请为所选虚拟环境安装与 NVIDIA 驱动兼容的 CUDA 版 PyTorch。')
    versions['cuda'] = cuda[1]
    return versions


def _site_nsys(req, blocked):
    value = req.get('nsys') or shutil.which('nsys', path=_SYSTEM_PATH)
    if not value:
        raise _Problem('请安装 NVIDIA Nsight Systems，并填写 nsys 可执行文件的绝对路径。')
    path = _absolute(value)
    binary = _site_external(str(path.resolve(strict=True)), blocked)
    if path.name != 'nsys' or '{root}' in value or not _sg_file(binary) or not os.access(binary, os.X_OK):
        raise _Problem('请填写可执行的 NVIDIA Nsight Systems nsys 绝对路径。')
    return str(path)


def _site_executable(target):
    info = target.stat()
    return str(target), info.st_dev, info.st_ino, info.st_size, info.st_ctime_ns


def _ninja_version(binary, search):
    env = dict(PATH=search, PYTHONNOUSERSITE='1', PYTHONDONTWRITEBYTECODE='1')
    deadline = time.monotonic() + 3
    output = bytearray()
    with _regular(binary) as stream, selectors.DefaultSelector() as poll:
        # On Linux execute the checked file, not a later replacement at the same path.
        fd = stream.fileno()
        executable = Path(f'/proc/self/fd/{fd}') if os.uname().sysname == 'Linux' else binary
        if executable.resolve(strict=True) != binary:
            raise _Problem('检查期间路径发生变化')
        with subprocess.Popen([binary, '--version'], executable=executable, pass_fds=(fd,),
                              env=env, cwd='/', start_new_session=True, stdin=subprocess.DEVNULL,
                              stdout=subprocess.PIPE, stderr=subprocess.DEVNULL) as proc:
            try:
                poll.register(proc.stdout, selectors.EVENT_READ)
                while poll.select(deadline - time.monotonic()):
                    block = os.read(proc.stdout.fileno(), 129 - len(output))
                    if not block:
                        break
                    output.extend(block)
                    if len(output) > 128:
                        raise _Problem('版本输出过长')
                else:
                    raise _Problem('查询版本超时')
                if proc.wait(timeout=deadline - time.monotonic()):
                    raise _Problem('查询版本失败')
            except subprocess.TimeoutExpired:
                raise _Problem('查询版本超时') from None
            finally:
                if proc.returncode is None:
                    try:
                        os.killpg(proc.pid, signal.SIGKILL)
                    except ProcessLookupError:
                        pass
                    except PermissionError:
                        # Darwin can report EPERM for an already exiting group.
                        # Only accept that race if the child actually terminated.
                        proc.wait(timeout=0.1)
    if not re.fullmatch(rb'\d+\.\d+(?:[.+_-][A-Za-z0-9]+)*\r?\n?', output):
        raise _Problem('未返回有效版本号')
    return output.decode('ascii').strip()


def _site_ninja(req, blocked):
    search = _inference_path(req['python'])
    path = shutil.which('ninja', path=search)
    if not path:
        denied = shutil.which('ninja', mode=os.F_OK, path=search)
        if denied:
            raise _Problem(f'ninja 不可执行，请修复执行权限或重新安装：{denied}')
        raise _Problem(f"未找到 ninja，请在推理虚拟环境安装 ninja：{Path(req['python']).with_name('ninja')}")
    try:
        binary = _site_external(str(Path(path).resolve(strict=True)), blocked)
        if not _sg_file(binary) or not os.access(binary, os.X_OK):
            raise _Problem('不是可读、可执行的普通文件')
        identity = _site_executable(binary)
        detail = path
        # Start and the worker rebuild the digest before trusting the executable.
        # Only the explicitly approved check may run the version probe.
        if req.get('action') == 'check':
            version = _ninja_version(binary, search)
            if Path(path).resolve(strict=True) != binary or _site_executable(binary) != identity:
                raise _Problem('检查期间文件发生变化')
            detail = f'{path} · {version}'
        return (path, identity), detail
    except (_Problem, OSError, RuntimeError, subprocess.SubprocessError) as exc:
        reason = str(exc) if isinstance(exc, _Problem) else '无法执行 ninja --version'
        raise _Problem(f'{reason}，请检查路径和权限或在推理虚拟环境重新安装 ninja：{path}') from None


def _site_executables(site):
    return _site_digest({name: _site_executable(Path(site[name]).resolve(strict=True))
                         for name in ('python', 'nsys')})


def _site_model_identity(model):
    # Check all top-level inputs, not just config.json. Bind large weights to their
    # file identity; the engine separately validates their index, headers and sizes.
    files = {}
    for path in model.iterdir():
        info = path.lstat()
        if stat.S_ISDIR(info.st_mode):
            continue
        if not stat.S_ISREG(info.st_mode):
            raise _Problem('模型目录不能包含链接或特殊文件，请使用真实的本地模型副本。')
        if path.suffix in ('.json', '.model', '.jinja', '.txt', '.safetensors'):
            if not os.access(path, os.R_OK):
                raise _Problem('模型文件不可读，请检查模型目录权限。')
            files[path.name] = (info.st_dev, info.st_ino, info.st_size, info.st_ctime_ns)
    if not any(name in files and files[name][2] for name in ('tokenizer.json', 'tokenizer.model')):
        raise _Problem('请补齐本地 tokenizer.json 或 tokenizer.model。')
    if 'chat_template.jinja' not in files or not _site_bytes(model / 'chat_template.jinja', 2**21).decode('utf8').strip():
        raise _Problem('生成 GSM8K 输入必须提供模型生产模板 chat_template.jinja。')
    return _site_digest(files)


def _site_model(req, engine, tools, blocked):
    model = _site_external(req['model'], blocked)
    identity = _site_model_identity(model)
    _document(model / 'config.json')
    index = model / 'model.safetensors.index.json'
    if index.exists() and (not index.is_file() or index.stat().st_size > _SITE_MAX):
        raise _Problem('请检查模型权重分片索引。')
    template = _document(engine / 'config/site.example.json')
    # Keep only the shipped protocol and launch defaults. Even an exact match to
    # the example model must go through the engine's custom-path reconstruction.
    template['stack']['model'] = dict(path=str(model), name=None)
    template['stack']['versions'] = {}
    template['stack'].pop('gpu')
    template['quality'] = {k: template['quality'][k] for k in ('max_new_tokens', 'concurrency', 'rounds_per_arm')}
    template.update(remote_root=req['workspace'], remote_env={}, python=req['python'], gpus=req['gpus'])
    site = tools['model_site'](template, str(model), len(req['gpus'].split(',')))
    count, weight_bytes = tools['require_model'](site)
    site['stack']['model']['input_identity_sha256'] = identity
    return site, count, weight_bytes


def _site_resources(req, tools):
    indices = [int(i) for i in req['gpus'].split(',')]
    if (not indices or len(set(indices)) != len(indices) or min(indices) < 0
            or ','.join(map(str, indices)) != req['gpus']):
        raise _Problem('请选择不重复的物理 GPU 编号。')
    port = req['port']
    if type(port) is not int or not 1024 <= port <= 65535:
        raise _Problem('请选择 1024 至 65535 的空闲服务端口。')
    for marker in Path(req['runs']).glob('????????-api-*/.api-gpu-reservation.json'):
        if marker.is_symlink() or marker.parent.is_symlink():
            continue
        if not marker.is_file() or marker.stat().st_size > 2**21:
            raise _Problem('任务目录中的 GPU 预留记录无效，请检查已有任务。')
    pending, ports = tools['pending_gpus'](req['runs'])
    if pending.intersection(indices) or port in ports:
        raise _Problem('所选 GPU 或端口已被待启动的 S0 预留，请等待或重新选择。')
    # gpu_lock.status() would create the lock directory and open every lock for
    # append. Probe only the requested resources, without taking an execution lock.
    lock_dir = Path(os.getenv('SCHEME_A_LOCK_DIR', '/var/tmp/scheme-a-locks'))
    for resource in [*(f'gpu{i}' for i in indices), f'port{port}']:
        try:
            with _regular(lock_dir / (resource + '.lock')) as stream:
                fcntl.flock(stream, fcntl.LOCK_SH | fcntl.LOCK_NB)
        except FileNotFoundError:
            continue
        except BlockingIOError:
            raise _Problem(f'{resource} 已被实验锁定，请等待或重新选择。') from None
    try:
        with socket.socket() as sock:
            sock.bind(('127.0.0.1', port))
    except OSError:
        raise _Problem(f'无法绑定 127.0.0.1:{port}，请选择其他空闲端口。') from None
    return indices


def _site_devices(tools, indices):
    # The engine invokes nvidia-smi by name. A selected venv must not be able to
    # supply it during inspection, even if the host has no NVIDIA utilities.
    previous = os.environ.get('PATH')
    os.environ['PATH'] = _SYSTEM_PATH
    try:
        return _site_inventory(tools, indices)
    finally:
        if previous is None:
            del os.environ['PATH']
        else:
            os.environ['PATH'] = previous


def _site_inventory(tools, indices):
    # gpu_devices intersects the NVIDIA mask and real CUDA driver UUIDs (including
    # reordered devices). Never substitute a different idle card or an ordinal.
    devices = {c['index']: c for c in tools['gpu_devices']()}
    if any(i not in devices for i in indices):
        raise _Problem('所选 GPU 不可见，请核对物理编号、容器分配和 CUDA_VISIBLE_DEVICES。')
    cards = [devices[i] for i in indices]
    profile = tools['gpu_profile'](cards)
    if not profile['driver_version'] or len(set(profile['uuids'])) != len(indices):
        raise _Problem('无法确定驱动版本或 GPU 唯一标识，请检查 nvidia-smi。')
    query = tools['gpu_query']
    mig = {(idx, uid): mode for idx, uid, mode in query('--query-gpu=index,uuid,mig.mode.current')}
    apps = {uid for uid, in query('--query-compute-apps=gpu_uuid')}
    if any(not re.fullmatch(r'GPU-[a-fA-F0-9-]+', uid) for uid in apps):
        raise _Problem('无法识别 GPU 计算进程，请检查 nvidia-smi 输出。')
    for card in cards:
        idx, uid = str(card['index']), card['uuid']
        row = [idx, uid, card['memory_free_mib'], card['memory_used_mib'], card['utilization_pct'], mig.get((idx, uid))]
        _device(idx, ','.join(map(str, row)), uid in apps, os.environ)
    return cards, profile


def _site_gsm(req, engine):
    if req.get('datasetId') != _DATASET_GSM:
        raise _Problem('L3 仅支持内置 GSM8K-1319 数据集。')
    workspace = _absolute(req['workspace'])
    tasks, suffix = _dataset_source(workspace, _DATASET_GSM)
    root = workspace / 'datasets' / _DATASET_GSM
    grading = _site_bytes(engine / 'benchmarks/gsm8k/grading.py')
    grader = {}
    exec(grading, grader)
    for i, task in enumerate(tasks, 1):
        if (not isinstance(task, dict) or not isinstance(task.get('question'), str) or not task['question'].strip()
                or not isinstance(task.get('answer'), str) or grader['grade'](task['answer']) is None):
            raise _Problem(f'GSM8K 第 {i} 题缺少 question 或完整 answer（含 #### 数值）。')
    return dict(root=str(root), tasks=_DATASET_GSM, plan=_DATASET_PLAN,
                suffix=suffix, grader=hashlib.sha256(grading).hexdigest(),
                outputTasks=hashlib.sha256((json.dumps(tasks, ensure_ascii=False) + '\n').encode()).hexdigest())


def l3_plan(req, engine):
    checks = []

    def check(label, operation, success, failure):
        try:
            value = operation()
            detail = success(value)
        except (ValueError, OSError, TypeError, KeyError, AttributeError, IndexError, RuntimeError,
                OverflowError, subprocess.SubprocessError) as exc:
            # Do not return exception payloads from the filesystem or JSON parser.
            if isinstance(exc, _Problem) or (type(exc) is ValueError and re.match('[一-龥]', str(exc))):
                failure = str(exc)[:300]
            checks.append(dict(label=label, ok=False, detail=failure))
            return None
        checks.append(dict(label=label, ok=True, detail=detail))
        return value

    tools = l3_model_tools(engine)
    linux = sys.platform == 'linux' and sys.version_info[:2] == (3, 12)
    checks.append(dict(label='实验主机', ok=linux, detail='Linux · Python 3.12' if linux else '需要 Linux 和 Python 3.12 工作区。'))
    blocked = (Path(req['workspace']), Path.home() / '.agh/paa')
    external = (*blocked, Path(req['model']))
    source = check('官方 SGLang', lambda: _site_sglang(req, engine, external),
                   lambda s: 'v0.5.22 · ' + s['path'], '请检查官方 Git 检出、工作树及读取权限。')
    versions = check('推理虚拟环境', lambda: _site_python(req, external),
                     lambda v: ' · '.join(f'{k} {x}' for k, x in v.items()) + '（只读检查）',
                     '请检查 bin/python、pyvenv.cfg 及虚拟环境中的 CUDA 版 PyTorch、NumPy、Transformers。')
    if versions:
        ninja = check('ninja', lambda: _site_ninja(req, external), lambda result: result[1],
                      '请在推理虚拟环境安装 ninja，并检查 bin/ninja 的执行权限。')
    nsys = check('Nsight Systems', lambda: _site_nsys(req, external), str, '请安装 Nsight Systems 并指定可执行的 nsys 路径。')
    model = check('模型与负载协议', lambda: _site_model(req, engine, tools, blocked),
                  lambda m: f"{m[0]['stack']['model']['quant']} · {m[1]} 个权重文件 · {m[2]/2**30:.2f} GiB",
                  '请检查模型配置、safetensors 权重、分词器和生产模板 chat_template.jinja。')
    gsm = check('内置 GSM8K-1319', lambda: _site_gsm(req, engine),
                lambda _: '原始题库和提示词协议已校验，1319 道题的参考答案均可评分。',
                '无法校验内置 GSM8K-1319，请检查服务器上的数据集和运行器。')
    indices = check('GPU 预留与服务端口', lambda: _site_resources(req, tools),
                    lambda _: f"GPU {req['gpus']} · 127.0.0.1:{req['port']} 可用，未占用资源。",
                    '请检查卡号、端口、任务目录和 GPU 锁目录权限。')
    if indices:
        devices = check('物理 GPU', lambda: _site_devices(tools, indices),
                        lambda d: f"{d[1]['model']} × {len(indices)} · {d[1]['sm']} · 空闲",
                        '请检查 nvidia-smi、设备分配、显存、MIG 和计算进程。')
        if model and devices:
            cards, profile = devices
            site = tools['allocated_site'](model[0], indices, req['port'], profile)
            check('静态显存预算', lambda: tools['check_group_memory'](site, [cards], len(indices), model[2]),
                  lambda _: '所选每张卡满足权重预算；缓存与实际加载由 S0 验证。', '请释放显存或增加同型号 GPU。')
    if not all(item['ok'] for item in checks):
        return dict(ready=False, checks=checks, preview={}, planHash='')
    site.update(sglang=source, nsys=nsys)
    site['stack']['versions'].update(versions)
    site['executables_sha256'] = _site_executables(site)
    preview = dict(model=req['model'], quant=site['stack']['model']['quant'], gpus=req['gpus'], port=req['port'],
                   python=site['python'], sourcePath=source['path'], nsys=nsys, datasetId=_DATASET_GSM,
                   benchmark='GSM8K (1319) · 512 tokens · 关闭思考模式', serverArgs=site['server']['args'])
    identity = dict(site=site, gsm=gsm, release=req['release'], runs=req['runs'], ninja=ninja[0])
    return dict(ready=True, checks=checks, planHash=_site_digest(identity), preview=preview,
                site=site, gsm=gsm, uuids=profile['uuids'])


def _site_quality(folder, site, gsm, vocab):
    if folder.resolve(strict=True) != folder:
        raise _Problem('评测目录不能指向其他位置。')
    inputs, tasks, grader = (folder / n for n in ('full-inputs.json', 'full-tasks.json', 'grading.py'))
    data = _site_bytes(inputs)
    sha = hashlib.sha256(data).hexdigest()
    provenance = _document(folder / 'provenance.json')
    model = site['stack']['model']['path']
    expected = dict(model=model, chat_template=str(Path(model) / 'chat_template.jinja'),
                    tasks_source=str(Path(gsm['root']) / 'full-tasks.json'), tasks_sha256=gsm['tasks'],
                    input_sha256=sha, prompt_suffix=gsm['suffix'], n_tasks=1319,
                    max_new_tokens=site['quality']['max_new_tokens'], ctx=site['workload']['ctx'])
    if (any(provenance.get(k) != v for k, v in expected.items()) or provenance.get('enable_thinking') is not False
            or provenance.get('template_check_default_vs_production') not in ('identical', 'DIFFERS')
            or hashlib.sha256(_site_bytes(tasks)).hexdigest() != gsm['outputTasks']
            or hashlib.sha256(_site_bytes(grader)).hexdigest() != gsm['grader']):
        raise _Problem('GSM8K 输入、题目、模板、评分程序或生成记录与确认的协议不一致。')
    rows = json.loads(data)
    if (not isinstance(rows, list) or len(rows) != 1319
            or any(not isinstance(row, list) or not row or len(row) + expected['max_new_tokens'] > 4096
                   or any(type(token) is not int or not 0 <= token < vocab for token in row) for row in rows)
            or max(map(len, rows)) != provenance.get('max_prompt_tokens')):
        raise _Problem('GSM8K 编码数量、词元范围或上下文长度不符合协议。')
    return dict(site['quality'], inputs=str(inputs), tasks=str(tasks), grader=str(grader), input_sha256=sha)


def l3_build(req, engine, job, plan, execute):
    site, gsm = plan['site'], plan['gsm']
    model = Path(site['stack']['model']['path'])
    if (not plan['ready'] or site['python'] != req['python'] or str(model) != req['model']
            or model.resolve(strict=True) != model or job.resolve(strict=True) != job
            or _site_model_identity(model) != site['stack']['model']['input_identity_sha256']
            or _site_executables(site) != site['executables_sha256'] or _site_gsm(req, engine) != gsm):
        raise _Problem('评测输入路径或模型已变化，请重新检查并确认。')
    folder = job / 'quality'
    folder.mkdir(mode=0o700)
    execute([site['python'], '-I', '-B', engine / 'benchmarks/gsm8k/build_inputs.py',
             '--src', gsm['root'], '--model', model, '--out', folder], cwd=engine, timeout=300)
    if (model.resolve(strict=True) != model or _site_model_identity(model) != site['stack']['model']['input_identity_sha256']
            or _site_gsm(req, engine) != gsm):
        raise _Problem('模型或 GSM8K 原始文件在生成期间变化，请重新检查。')
    vocab = l3_model_tools(engine)['model_info'](model)['vocab_size']
    quality = _site_quality(folder, site, gsm, vocab)
    path = job / 'site.json'
    with path.open('x', encoding='utf8') as stream:
        json.dump(dict(site, quality=quality), stream, ensure_ascii=False, allow_nan=False, indent=1)
        stream.write('\n')
    return path
