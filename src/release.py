"""One SSH request. Only a fresh, verified staging tree may run bundled validators."""
import base64
import binascii
import fcntl
import hashlib
import io
import json
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess
import sys
import tarfile
import tempfile
import zlib


DRIVERS = ('source-override-code', 'source-override-code-all-metrics')
IDENTITY = ('owner', 'release', 'engineHash', 'runnerHash')
SNAPSHOT = 'drivers/knowledge/kb/network/lxe-inference-optimization/'
CATALOG_SHA256 = '6d1bad95395f9d5ab66ad96293d7bf36061d3a223bb23ca2352e0c6e1c014320'
# Detached commit and SHA-256 of `sha256sum` records sorted by tracked path.
# Unlike a Git status check this includes ignored additions, even under hidden paths.
CHECKOUT = ('bea1b8e51c6f3073152bdcf9f7d63eff3e814504',
            'a984e2a84a0f5b88f0de8e0dcbb93c9606714c557e2552e9543228696a7968d6')
ENGINE_LIMIT = 16 * 1024 * 1024
RUNNER_LIMIT = 1024 * 1024
CORRUPT = '部署内容或权限已变化，已保留原版本。请检查远端工作区。'
UNSAFE = '工作区必须是当前用户私有的真实目录（权限 0700），不能是符号链接。'
BAD_CATALOG = '公开经验目录与发布快照不符。'
BAD_ENGINE = '内置引擎包无效。请重新安装插件。'


class ReleaseError(ValueError):
    pass


def require(ok, message=CORRUPT):
    if not ok:
        raise ReleaseError(message)


def private_directory(path, create=False):
    if create:
        path.mkdir(mode=0o700, exist_ok=True)
    try:
        info = path.lstat()
    except FileNotFoundError:
        return False
    require(stat.S_ISDIR(info.st_mode) and info.st_uid == os.geteuid()
            and stat.S_IMODE(info.st_mode) == 0o700, UNSAFE)
    return True


def digest(data):
    return hashlib.sha256(data).hexdigest()


def decode(value, limit):
    require(isinstance(value, str) and len(value) <= 4 * ((limit + 2) // 3), '部署包大小超出限制。')
    try:
        data = base64.b64decode(value, validate=True)
    except (ValueError, binascii.Error):
        raise ReleaseError('部署包编码无效。') from None
    require(0 < len(data) <= limit, '部署包为空或超出限制。')
    return data


def read_file(path, limit, *, checksum=False):
    with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK), 'rb') as stream:
        info = os.fstat(stream.fileno())
        require(stat.S_ISREG(info.st_mode) and info.st_uid == os.geteuid()
                and info.st_nlink == 1 and info.st_size <= limit)
        if checksum and info.st_size > 256 * 1024:
            return hashlib.file_digest(stream, 'sha256').hexdigest()
        data = stream.read(limit + 1)
        require(len(data) == info.st_size)
        return digest(data) if checksum else data


def engine_files(image):
    # The packaged checkout is a tar of '.', including the shallow Git object database.
    # Never apply archive permissions, links, devices, or extended attributes.
    total = 0
    with tarfile.open(fileobj=io.BytesIO(image), mode='r:gz') as tar:
        for number, entry in enumerate(tar):
            name = entry.name.removeprefix('./')
            total += entry.size
            require(number < 4096 and 0 <= entry.size <= ENGINE_LIMIT
                    and total <= 64 * 1024 * 1024, BAD_ENGINE)
            if name in ('', '.') and entry.isdir():
                continue
            parts = name.split('/')
            require(len(parts) <= 24 and not any(p in ('', '.', '..') for p in parts)
                    and '\\' not in name and not entry.issparse(), BAD_ENGINE)
            if entry.isdir():
                yield name, None, 0o700
            else:
                require(entry.type in (tarfile.REGTYPE, tarfile.AREGTYPE), BAD_ENGINE)
                with tar.extractfile(entry) as stream:
                    yield name, stream.read(), 0o700 if entry.mode & 0o100 else 0o600


def layout(root, req, image, runner, install, checkout):
    # Derive the expected tree from authenticated inputs even on status. A writable
    # remote manifest is not itself a trust anchor. No archive member is extracted
    # on status, and no existing release is ever repaired or updated in place.
    files = {}

    def put(name, data=None, mode=0o600, expected=None):
        if name in files:
            require(data is None and files[name] is None, BAD_ENGINE)
            return
        parent = name.rpartition('/')[0]
        if parent:
            put(parent)
        path = root / name
        if data is None:
            files[name] = None
            if install:
                path.mkdir(mode=0o700)
        elif isinstance(data, Path):
            with data.open('rb') as source:
                files[name] = (mode, os.fstat(source.fileno()).st_size, hashlib.file_digest(source, 'sha256').hexdigest())
            if install:
                with data.open('rb') as source, os.fdopen(os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, mode), 'wb') as stream:
                    shutil.copyfileobj(source, stream)
        else:
            sha = digest(data)
            require(expected is None or sha == expected, '部署包与所选版本的 SHA-256 不符。')
            files[name] = (mode, len(data), sha)
            if install:
                with os.fdopen(os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, mode), 'wb') as stream:
                    stream.write(data)

    put('engine.tar.gz', image, expected=req['engineHash'])
    put('runner.py', runner, expected=req['runnerHash'])
    revision, checkout_sha256 = checkout
    records = {}
    for name, data, mode in engine_files(image):
        put('engine/' + name, data, mode)
        if name in ('.git/HEAD', '.git/shallow'):
            require(data == (revision + '\n').encode(), BAD_ENGINE)
        if data is None or name.startswith('.git/'):
            continue
        sha = files['engine/' + name][2]
        records[name] = sha
        if name == SNAPSHOT + 'catalog.jsonl':
            require(sha == CATALOG_SHA256, BAD_CATALOG)
            ids = [json.loads(line)['network_id'] for line in io.BytesIO(data) if line.strip()]
            require(len(ids) == len(set(ids)) == 905 and all(i.startswith('lxe:') for i in ids), BAD_CATALOG)
    checksum = hashlib.sha256()
    for name in sorted(records):
        checksum.update(f'{records[name]}  {name}\n'.encode())
    # Pins sources.json, snapshot metadata, both driver toolsets and lookup scripts.
    require(checksum.hexdigest() == checkout_sha256, BAD_ENGINE)
    for name, entry in files.items():
        if entry is None and name.startswith('engine/') and not name.startswith('engine/.git/'):
            require(any(path.startswith(name[7:] + '/') for path in records) or name == 'engine/.git', BAD_ENGINE)
    require(all(files.get('engine/.git/' + p) for p in ('HEAD', 'index', 'config', 'shallow')), BAD_ENGINE)

    # Minimal PEP 405 venv: the stdlib stays in the base installation. No symlinks,
    # activation scripts pointing at staging, pip, user site or dependency downloads.
    base = Path(sys._base_executable).resolve(strict=True)
    cfg = (f'home = {base.parent}\ninclude-system-site-packages = false\n'
           f'version = {sys.version.split()[0]}\nexecutable = {base}\n')
    put('venv/pyvenv.cfg', cfg.encode())
    put('venv/lib/python3.12/site-packages')
    put('venv/bin/python3', base, 0o700)
    manifest = {k: req[k] for k in IDENTITY}
    manifest['files'] = files
    body = json.dumps(manifest, sort_keys=True, separators=(',', ':')).encode()
    put('manifest.json', body)
    manifest_hash = files['manifest.json'][2]
    require(not req.get('manifestHash') or req['manifestHash'] == manifest_hash)
    verify_tree(root, files)
    return manifest_hash


def verify_tree(root, expected):
    # Git refreshes the stat cache in its index. Upstream driver invocations also
    # generate bytecode; permit only regular cache files, never symlinks or tools.
    count = 0

    def visit(folder, prefix, cache=False):
        nonlocal count
        with os.scandir(folder) as children:
            for child in children:
                count += 1
                require(count <= 12000)
                name = prefix + child.name
                info = child.stat(follow_symlinks=False)
                require(info.st_uid == os.geteuid() and not info.st_mode & 0o022)
                if cache:
                    require(child.name.endswith('.pyc') and stat.S_ISREG(info.st_mode) and info.st_nlink == 1)
                    continue
                if name not in expected and name.startswith('engine/drivers/') and child.name == '__pycache__':
                    require(stat.S_ISDIR(info.st_mode))
                    visit(child.path, name + '/', True)
                    continue
                require(name in expected)
                record = expected.pop(name)
                if record is None:
                    require(stat.S_ISDIR(info.st_mode) and stat.S_IMODE(info.st_mode) == 0o700)
                    visit(child.path, name + '/')
                else:
                    require(stat.S_ISREG(info.st_mode) and info.st_nlink == 1)
                    if name == 'engine/.git/index':
                        require(0 < info.st_size <= ENGINE_LIMIT)
                        continue
                    mode, size, sha = record
                    require(stat.S_IMODE(info.st_mode) == mode and info.st_size == size
                            and read_file(child.path, size, checksum=True) == sha)

    visit(root, '')
    require(not expected)


def command(args, cwd, error, silent=True):
    # Do not inherit Python search paths, Git overrides, filters or credentials.
    env = dict(PATH=os.defpath, GIT_CONFIG_NOSYSTEM='1', GIT_CONFIG_GLOBAL=os.devnull,
               GIT_OPTIONAL_LOCKS='0', GIT_TERMINAL_PROMPT='0')
    try:
        result = subprocess.run(args, cwd=cwd, env=env, stdin=subprocess.DEVNULL,
                                stdout=subprocess.DEVNULL if silent else subprocess.PIPE,
                                stderr=subprocess.DEVNULL, timeout=15)
    except (OSError, subprocess.TimeoutExpired):
        raise ReleaseError(error) from None
    require(result.returncode == 0 and not result.stdout, error)


def check_git(root, fresh):
    engine = root / 'engine'
    git = ['git', '-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false']
    command(git + ['rev-parse', '--verify', 'HEAD^{commit}'], engine, '需要 Git 和完整的内置引擎提交。')
    bins = ['drivers/' + name + '/bin' for name in DRIVERS]
    command(git + ['ls-files', '--error-unmatch', '--', *(d + '/run.py' for d in bins)], engine, CORRUPT)
    if fresh:
        command(git + ['status', '--porcelain', '--untracked-files=all', '--', *bins], engine,
                '内置驱动与 Git 提交不一致。', silent=False)


def validate_staging(root):
    python = root / 'venv/bin/python3'
    command([python, '-I', '-B', '-c', 'import sys, pathlib, json, fcntl, subprocess; '
             'assert sys.prefix != sys.base_prefix and pathlib.Path(sys.prefix).samefile("venv"); '
             'compile(pathlib.Path("runner.py").read_bytes(), "runner.py", "exec")'], root,
            '无法启动隔离的 Python 3.12 或解析调优程序。请检查运行环境。')
    command([python, '-I', '-B', '-S', '-c',
             'import pathlib, sys; [compile(pathlib.Path(p).read_bytes(), p, "exec") for p in sys.argv[1:]]',
             'engine/drivers/knowledge/lookup.py', 'engine/drivers/knowledge/kb_network.py',
             'engine/api/research_capture.py', 'engine/tools/lt_capture/research.py', 'engine/tools/lt_capture/collect.py',
             *(f'engine/drivers/{driver}/{tool}' for driver in DRIVERS for tool in
               ('bin/run.py', 'bin/drive.py', 'bin/kb.py', 'bin/kb_draft.py', 'kb/tools/kb_validate.py'))],
            root, '无法解析公开经验查询程序或内置驱动。')


def provision(req, workspace, root, runs, install, checkout):
    home = Path.home()
    require(home.is_absolute() and '..' not in home.parts and not home.is_symlink(), UNSAFE)
    for path in (home / '.agh', workspace.parent, workspace):
        if not private_directory(path, install):
            raise ReleaseError('当前版本尚未部署。')
    lock = os.open(workspace, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        if install:
            try:
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                raise ReleaseError('正在部署其他版本，请稍后重试。') from None
            image = decode(req.get('engine'), ENGINE_LIMIT)
            source = req.get('runner')
            require(isinstance(source, str) and 0 < len(source) <= RUNNER_LIMIT, '调优程序无效。')
            runner = source.encode()
            require(len(runner) <= RUNNER_LIMIT, '部署包无效。')
        if not private_directory(root.parent, install):
            raise ReleaseError('当前版本尚未部署。')
        if private_directory(root):
            require(private_directory(runs.parent) and private_directory(runs))
            if not install:
                image = read_file(root / 'engine.tar.gz', ENGINE_LIMIT)
                runner = read_file(root / 'runner.py', RUNNER_LIMIT)
            manifest = layout(root, req, image, runner, False, checkout)
            check_git(root, False)
            return manifest, True
        require(install, '当前版本尚未部署。')
        with tempfile.TemporaryDirectory(prefix='.stage-', dir=root.parent) as temp:
            stage = Path(temp) / 'release'
            stage.mkdir(mode=0o700)
            manifest = layout(stage, req, image, runner, True, checkout)
            check_git(stage, True)
            validate_staging(stage)
            private_directory(runs.parent, True)
            private_directory(runs, True)
            require(not private_directory(root))
            stage.rename(root)
        return manifest, False
    finally:
        os.close(lock)


def handle(req, *, status_checkout=None):
    require(req.get('action') in ('status', 'install'), '未知部署操作。')
    install = req['action'] == 'install'
    # Only the appended S0 verifier can supply a historical pin, never a request field.
    if status_checkout is not None:
        require(not install and 'manifestHash' in req)
    allowed = {'action', *IDENTITY}
    allowed.update(('engine', 'runner') if install else ('manifestHash',))
    require(req.keys() <= allowed, '部署请求包含未知字段。')
    for key in (*IDENTITY, *(['manifestHash'] if 'manifestHash' in req else [])):
        value = req.get(key)
        require(isinstance(value, str) and re.fullmatch('[0-9a-f]{32}' if key == 'owner' else '[0-9a-f]{64}', value),
                '部署标识无效。')
    workspace = Path.home() / '.agh/paa' / req['owner']
    root = workspace / 'releases' / req['release']
    runs = workspace / 'runs' / req['release']
    checks = []
    result = dict(ready=False, workspace=str(workspace), release=req['release'], checks=checks, reused=False,
                  driver=str(root / 'engine/drivers' / DRIVERS[0] / 'bin/run.py'), runs=str(runs),
                  runner=str(root / 'runner.py'), interpreter=str(root / 'venv/bin/python3'))
    try:
        require(sys.version_info[:2] == (3, 12) and sys.platform in ('linux', 'darwin'), '部署需要 Python 3.12。')
        require(shutil.which('git', path=os.defpath), '请先安装 Git。')
        manifest, reused = provision(req, workspace, root, runs, install,
                                     CHECKOUT if status_checkout is None else status_checkout)
    except ReleaseError as exc:
        detail = str(exc)
    except (tarfile.TarError, zlib.error, EOFError, UnicodeError, NotImplementedError):
        detail = '部署包格式无效或内容不完整。'
    except OSError:
        detail = '无法访问部署文件。请检查远端目录权限、可用空间和文件完整性。'
    else:
        checks.append(dict(label='版本与驱动', ok=True, detail='已核对引擎、Git 提交与两套驱动。'))
        checks.append(dict(label='公开经验', ok=True, detail='已核对 905 条公开经验、来源信息与离线查询程序。'))
        checks.append(dict(label='调优程序', ok=True, detail='已核对隔离的 Python 3.12 与调优程序。'))
        result.update(ready=True, manifestHash=manifest, reused=reused)
        return result
    if install:
        raise ValueError(detail)
    checks.append(dict(label='远端部署', ok=False, detail=detail))
    return result
