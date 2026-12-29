"""L3 preflight and approved site materialization in the private job."""
import fcntl
import hashlib
from itertools import islice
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
        raise _Problem('请使用没有自定义 Git 过滤器、钩子或工作树重定向的独立检出。')
    if (git('rev-parse', '--verify', 'HEAD^{commit}').strip() != commit.encode()
            or (root / os.fsdecode(git('rev-parse', '--git-path', 'MERGE_HEAD').strip())).exists()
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
                if hasattr(hashlib, 'file_digest'):
                    hashlib.file_digest(stream, lambda: blob)
                else:  # Read-only inventory may run on Python 3.9 or 3.10.
                    for chunk in iter(lambda: stream.read(131072), b''):
                        blob.update(chunk)
        if blob.hexdigest().encode() != oid:
            return False
    return True


def _site_sglang(req, engine, blocked):
    lock = _document(engine / 'config/sglang.lock.json')
    if lock['commit'] != _SITE_REV or lock['tag'] != 'v0.5.22':
        raise _Problem('引擎版本锁不符，请重新初始化工作区。')
    if not req.get('sourcePath') or not req.get('sourceHash'):
        raise _Problem('安装版不能作为 L3 原版。请填写干净的 SGLang Git 源码路径，重新检测并确认指纹。')
    path = _site_external(req['sourcePath'], blocked)
    grants = req.get('sharedPaths', '')
    source = sg_source(str(path), shared_paths=grants, blocked=blocked)
    if not source or not re.fullmatch('[a-f0-9]{40}', source['commit']) or source['dirty'] is not False:
        raise _Problem('请检查系统 Git，并使用有完整提交记录的干净 SGLang 源码。')
    root = _site_external(source['root'], blocked)
    if (source['fingerprint'] != req['sourceHash'] or source['sharedPaths'] != grants or source['links']['external']
            or Path(source['pythonPath']) != root / 'python' or path not in (root, root / 'python')):
        raise _Problem('源码指纹或导入路径不符。请使用独立检出，移除外部共享链接后重新检测、确认。')
    if not _site_clean(root, source['commit']):
        raise _Problem('请使用无暂存、未跟踪文件、未完成合并或工作树改动的 SGLang 检出。')
    return dict(path=str(root), pythonpath=source['pythonPath'], commit=source['commit'], fingerprint=source['fingerprint'])


_SITE_DISTRIBUTIONS = {'torch': 'torch', 'numpy': 'numpy', 'transformers': 'transformers',
                       'flashinfer_python': 'flashinfer', 'sgl_kernel': 'sglang_kernel',
                       'sglang_kernel': 'sglang_kernel'}


def _site_distribution(name):
    return _SITE_DISTRIBUTIONS.get(re.sub(r'[-_.]+', '_', name.lower()))


def _site_unknown_version(name):
    return _Problem(f'无法确认虚拟环境中的 {name} 版本，请检查安装和版本元数据。')


class _SiteProblems(_Problem):
    def __init__(self, issues):
        self.issues = list(dict.fromkeys(issues))
        super().__init__('\n'.join(self.issues))


def _site_python_version(root):
    cfg = root / 'pyvenv.cfg'
    if cfg.exists():
        text = _site_bytes(cfg, 16384).decode('utf8')
        version = re.search(r'(?m)^version(?:_info)?[ \t]*=[ \t]*(3\.\d{1,2}(?:\.\d{1,3})?)(?:\.final\.0)?[ \t\r]*$', text)
        if version:
            return version[1]
    else:
        # Conda prefixes have no pyvenv.cfg. Use the one installed interpreter
        # record, not a pkgs cache, a directory name, or a host Python.
        metadata = root / 'conda-meta'
        if metadata.is_dir() and not metadata.is_symlink():
            records = []
            for i, item in enumerate(islice(metadata.iterdir(), 8193)):
                if i == 8192:
                    raise _Problem('推理环境中的文件过多，无法完整检查版本。')
                if re.fullmatch(r'python-3\.\d+\.\d+-.+\.json', item.name):
                    records.append(item)
            if len(records) == 1:
                try:
                    record = json.loads(_site_bytes(records[0], 2 << 20))
                except (ValueError, RecursionError):
                    record = None
                version = record.get('version') if isinstance(record, dict) else None
                if (isinstance(version, str) and re.fullmatch(r'3\.\d{1,2}\.\d{1,3}', version)
                        and record.get('name') == 'python' and records[0].name.startswith(f'python-{version}-')):
                    return version
    raise _Problem('无法确认 Python 版本，请检查 pyvenv.cfg 或 Conda 的 Python 安装记录。')


def _site_missing(name):
    return f'推理环境缺少 {name}，请安装完整的包和版本元数据。'


def _site_python(req, blocked, issues=None):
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
    version = _site_python_version(root)
    abi = '.'.join(version.split('.')[:2])
    folder = root / 'lib' / ('python' + abi) / 'site-packages'
    if folder.resolve(strict=True) != folder or (re.fullmatch(r'python3\.\d+', binary.name) and binary.name != 'python' + abi):
        raise _Problem('推理解释器与 site-packages 路径或版本不符。')
    versions = dict(python=version)
    for index, item in enumerate(islice(folder.iterdir(), 8193)):
        if index == 8192:
            raise _Problem('推理环境中的文件过多，无法完整检查版本。')
        if not item.name.endswith('.dist-info'):
            continue
        name = item.name.partition('-')[0]
        key = _site_distribution(name)
        if not key:
            continue
        if key in versions or item.is_symlink():
            versions[key] = ''
            continue
        try:
            with _regular(item / 'METADATA') as stream:
                header = stream.read(4096).decode('ascii', 'replace')
        except (OSError, _Problem):
            versions[key] = ''
            continue
        header = re.split(r'\r?\n\r?\n', header, maxsplit=1)[0]
        package = re.findall(r'(?im)^Name: ([\w.-]+)\r?$', header)
        value = re.findall(rf'(?im)^Version: ({_SG_VERSION})\r?$', header)
        if len(package) != 1 or _site_distribution(package[0]) != key or len(value) != 1:
            versions[key] = ''
        else:
            versions[key] = value[0]
    modules = dict(torch='torch', numpy='numpy', transformers='transformers')
    if 'flashinfer' in versions:
        modules['flashinfer'] = 'flashinfer'
    if 'sglang_kernel' in versions:
        modules['sglang_kernel'] = 'sgl_kernel'
    problems = []
    for name, module in modules.items():
        if name not in versions:
            problems.append(_site_missing(name))
        elif not versions[name] or (folder / module).is_symlink() or not _sg_file(folder / module / '__init__.py', True):
            versions[name] = ''
            problems.append(str(_site_unknown_version(name)))
    # Read the build literals without importing packages or running the interpreter.
    if versions.get('torch'):
        try:
            text = _site_bytes(folder / 'torch/version.py', 65536).decode('utf8')
        except (OSError, UnicodeError, _Problem):
            text = ''
        cuda = re.search(r'''(?m)^cuda(?:\s*:[^=\n]+)?\s*=\s*['"](\d+\.\d+)['"]''', text)
        build = re.search(rf'''(?m)^__version__(?:\s*:[^=\n]+)?\s*=\s*['"]({_SG_VERSION})['"]''', text)
        if build:
            if versions['torch'] not in (build[1], build[1].partition('+')[0]):
                problems.append(str(_site_unknown_version('torch')))
                versions['torch'] = ''
            else:
                versions['torch'] = build[1]
        if not cuda or '+cpu' in versions['torch']:
            problems.append('请为所选虚拟环境安装与 NVIDIA 驱动兼容的 CUDA 版 PyTorch。')
        else:
            versions['cuda'] = cuda[1]
    if issues is not None:
        issues.extend(problems)
    elif problems:
        raise _SiteProblems(problems)
    return versions


def _site_release(value):
    # Only final and post releases. Never truncate an unknown pre/dev suffix to
    # a stable release, or confuse a CUDA local label with a public version.
    if not isinstance(value, str) or len(value) > 64:
        return None
    match = re.fullmatch(r'([0-9]+(?:\.[0-9]+){0,3})(?:\.post([0-9]+))?'
                         r'(?:\+([a-z0-9]+(?:[-_.][a-z0-9]+)*))?', value.lower())
    if not match:
        return None
    release = tuple(map(int, match[1].split('.')))
    public = release + (0,) * (4 - len(release)) + (int(match[2] or -1),)
    local = ()
    if match[3]:
        local = tuple(int(x) if x.isdigit() else x for x in re.split(r'[-_.]', match[3]))
    return public, len(release), local


def _site_unsupported(name):
    return _Problem(f'SGLang 的 python/pyproject.toml 使用了暂不支持的 {name} 版本要求。')


def _site_requirement(name, spec, installed):
    if not isinstance(spec, str):
        raise _site_unsupported(name)
    if installed is None:
        raise _Problem(_site_missing(name))
    actual = _site_release(installed)
    if not actual:
        raise _site_unknown_version(name)
    current, precision, local = actual
    if not spec and name == 'numpy':
        return
    for clause in spec.split(','):
        match = re.fullmatch(r'(==|!=|>=|<=|>|<|~=)\s*(\S+)', clause.strip())
        if not match:
            raise _site_unsupported(name)
        op, raw = match.groups()
        prefix = raw.endswith('.*')
        target = _site_release(raw.removesuffix('.*'))
        if not target:
            raise _site_unsupported(name)
        want, width, label = target
        if ((prefix or label) and op not in ('==', '!=') or prefix and (label or want[-1] != -1)
                or op == '~=' and width < 2):
            raise _site_unsupported(name)
        # Some venvs only record major.minor. Do not assume patch zero when
        # the result could depend on the missing component.
        if name == 'Python' and precision == 2 and current[:2] == want[:2]:
            if (width > 2 and (prefix or current != want) or want[-1] != -1
                    or not prefix and op not in ('>=', '<', '~=')):
                raise _site_unsupported(name)
        if op in ('==', '!='):
            same = current[:width] == want[:width] if prefix else current == want and (not label or local == label)
            ok = same == (op == '==')
        elif op == '~=':
            ok = current >= want and current[:width - 1] == want[:width - 1]
        elif op == '>':
            # PEP 440 excludes a post release of the same base from >X.
            ok = current > want and (want[-1] != -1 or current[:-1] != want[:-1])
        elif op == '>=':
            ok = current >= want
        elif op == '<=':
            ok = current <= want
        else:
            ok = current < want
        if not ok:
            raise _Problem(f'SGLang 要求 {name}{op}{raw}，当前版本为 {installed}。请切换到匹配的虚拟环境。')


def _site_project(source):
    try:
        import tomllib
    except ImportError:
        raise _Problem('当前 Python 无法解析依赖声明，请准备 Python 3.12 工作区后重新检测。') from None

    # A clean checkout can still contain ignored files. Bind the exact bytes
    # parsed here to the selected commit, not to HEAD or a generated manifest.
    try:
        root = Path(source['path'])
        if not re.fullmatch(r'[0-9a-f]{40}', source['commit']) or (root / 'python').is_symlink():
            raise ValueError
        data = _site_bytes(root / 'python/pyproject.toml', 256 * 1024)
        blob = hashlib.sha1(b'blob %d\0' % len(data))
        blob.update(data)
        if _sg_git(root, 'rev-parse', '--verify', source['commit'] + ':python/pyproject.toml') != blob.hexdigest():
            raise ValueError
        project = tomllib.loads(data.decode('utf8'))['project']
        deps = project['dependencies']
        dynamic = project.get('dynamic', [])
        if (project['name'].lower() != 'sglang' or not isinstance(deps, list)
                or not all(isinstance(dep, str) for dep in deps) or not isinstance(dynamic, list)
                or 'dependencies' in dynamic or 'requires-python' in dynamic):
            raise ValueError
        return project
    except (OSError, ValueError, KeyError, TypeError, AttributeError, RecursionError, OverflowError):
        raise _Problem('无法读取 SGLang 的 python/pyproject.toml，请检查源码和项目依赖声明。') from None


def _site_conflicts(project, versions):
    issues = []

    def check(name, spec, key):
        if spec is None or (not spec and key != 'numpy'):
            issues.append(f'SGLang 的 python/pyproject.toml 缺少 {name} 的版本要求。')
            return
        if versions.get(key) == '':
            issues.append(str(_site_unknown_version(key)))
            return
        try:
            _site_requirement(name, spec, versions.get(key))
        except _Problem as exc:
            issues.append(str(exc))

    if len(project['dependencies']) > 1024:
        return ['无法读取 SGLang 的 python/pyproject.toml，请检查源码和项目依赖声明。']
    check('Python', project.get('requires-python'), 'python')
    required = {'torch': 'torch', 'transformers': 'transformers', 'flashinfer': 'flashinfer-python',
                'sglang_kernel': 'sglang-kernel'}
    for dep in project['dependencies']:
        dep = dep.strip()
        name = re.match(r'[A-Za-z0-9_.-]+', dep)
        key = _site_distribution(name[0]) if name else None
        if not key:
            continue
        required.pop(key, None)
        spec = dep[name.end():].strip()
        if key == 'flashinfer':
            extra = re.match(r'\[cu([0-9]{2})\]\s*', spec)
            if extra:
                check('CUDA', '==' + extra[1] + '.*', 'cuda')
                spec = spec[extra.end():]
        check(name[0].lower(), spec, key)
    for name in required.values():
        issues.append(f'SGLang 的 python/pyproject.toml 缺少 {name} 的版本要求。')
    return list(dict.fromkeys(issues))


def _site_dependencies(source, versions):
    problems = _site_conflicts(_site_project(source), versions)
    if problems:
        raise _SiteProblems(problems)
    return True


def _site_verify_versions(req, blocked, site):
    current = _site_python(req, blocked)
    recorded = site['stack']['versions']
    # Older official seals recorded only Python major.minor and did not
    # recognize the renamed sglang-kernel distribution. Preserve their precision.
    if site['sglang']['commit'] == _SITE_REV and req['action'] == 'verify':
        if recorded['python'].count('.') == 1:
            current['python'] = '.'.join(current['python'].split('.')[:2])
        if 'sglang_kernel' not in recorded:
            current.pop('sglang_kernel', None)
    if any(current.get(k) != recorded.get(k) for k in current.keys() | {'flashinfer', 'sglang_kernel'}):
        raise _Problem('推理环境依赖版本与原 S0 不一致。')


def _site_nsight_path():
    for parent in (Path('/opt/nvidia'), Path('/opt')):
        try:
            folders = sorted((p for p in islice(parent.iterdir(), 256)
                              if p.name.startswith('nsight-systems')), reverse=True)
        except OSError:
            continue
        for folder in folders:
            for subdir in ('bin', 'target-linux-x64'):
                path = folder / subdir / 'nsys'
                if path.is_file() and os.access(path, os.X_OK):
                    return str(path)
    return ''


def _site_nsys(req, blocked):
    value = req.get('nsys') or shutil.which('nsys', path=_SYSTEM_PATH) or _site_nsight_path()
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


def _site_ninja_version(binary, search):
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
            version = _site_ninja_version(binary, search)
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
        except _SiteProblems as exc:
            for detail in exc.issues:
                if not any(c['detail'] == detail for c in checks):
                    checks.append(dict(label=label, ok=False, detail=detail))
            return None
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
    source = check('SGLang 源码', lambda: _site_sglang(req, engine, external),
                   lambda s: ' · '.join(('v0.5.22' if s['commit'] == _SITE_REV else 'Git', s['commit'][:12], s['path'])),
                   '请检查 Git 检出、工作树及读取权限。')
    problems = []
    versions = check('推理虚拟环境', lambda: _site_python(req, external, problems),
                     lambda v: ' · '.join(f'{k} {x}' for k, x in v.items() if x) + '（只读检查）',
                     '请检查 bin/python、虚拟环境的版本记录及 CUDA 版 PyTorch、NumPy、Transformers。')
    for detail in problems:
        checks.append(dict(label='推理依赖', ok=False, detail=detail))
    if source and versions:
        check('依赖兼容性', lambda: _site_dependencies(source, versions),
              lambda _: '关键依赖符合源码声明，实际启动由 S0 验证。',
              '无法读取 SGLang 的 python/pyproject.toml，请检查源码和项目依赖声明。')
    if versions and not problems:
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
    official = source['commit'] == _SITE_REV
    if not official:
        site['stack']['framework'] = dict(name='sglang', version='git ' + source['commit'])
    site['stack']['versions'].update(versions)
    site['executables_sha256'] = _site_executables(site)
    preview = dict(model=req['model'], quant=site['stack']['model']['quant'], gpus=req['gpus'], port=req['port'],
                   python=site['python'], sourcePath=source['path'], nsys=nsys, datasetId=_DATASET_GSM,
                   sourceCommit=source['commit'], sourceOfficial=official,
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
