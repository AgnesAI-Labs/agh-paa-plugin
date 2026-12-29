"""Read-only planning and owner-bound lifecycle for the isolated inference trees."""
import platform
import tempfile


def _env_base(req):
    base = _absolute(req['base'] or str(Path.home()))
    if (_sensitive(base) or base.resolve(strict=True) != base or not base.is_dir()
            or ':' in str(base) or '{root}' in str(base) or len(str(base)) > 350
            or not os.access(base, os.W_OK | os.X_OK)):
        raise _Problem('请选择可写、不含链接的现有数据盘目录。')
    # A world-writable ancestor can redirect a later installation or cleanup.
    for part in (base, *base.parents):
        info = part.stat()
        if info.st_uid not in (0, os.geteuid()) or (info.st_mode & 0o022 and not info.st_mode & stat.S_ISVTX):
            raise _Problem('请使用当前用户或管理员控制的目录，避免其他用户替换安装路径。')
    return base


def _env_root(base, owner, create=False):
    if not re.fullmatch('[a-f0-9]{32}', owner):
        raise _Problem('无效的工作区标识。')
    root = base / ('agh-paa-envs-' + owner)
    if create:
        root.mkdir(mode=0o700, exist_ok=True)
    if os.path.lexists(root):
        _private(root)
    return root


def _env_receipt(path, item):
    _private(path)
    expected = dict(id=item['id'], nonce=item['nonce'], mode=item['mode'], path=str(path))
    if _document(path / '.owner.json') != expected:
        raise _Problem('环境归属不符，已停止操作。')
    return expected


def _env_active(path, req):
    paths = req['protected']
    if req.get('sitePath') and Path(req['sitePath']).is_file():
        site = _document(Path(req['sitePath']))
        sg = site.get('sglang', {})
        paths = [*paths, site.get('python'), sg.get('path'), sg.get('pythonpath')]
    return any(value and (Path(value).is_relative_to(path) or Path(value).resolve().is_relative_to(path)) for value in paths)


def _env_managed(req, root):
    rows = []
    for item in req['owned']:
        if not re.fullmatch('[a-f0-9]{64}', item['id']):
            continue
        path = root / item['id']
        if path != Path(item['path']) or not os.path.lexists(path):
            continue
        _env_receipt(path, item)
        rows.append(dict(id=item['id'], mode=item['mode'], path=str(path), active=_env_active(path, req)))
    return rows


def _env_source(req, profile):
    repo = _environment_repo(req['sourcePath'])
    if repo:
        _site_external(repo, (Path.home() / '.agh/paa',))
    if req['mode'] == 'source':
        versions = _site_python(req, (Path.home() / '.agh/paa',))
        commit, version = environment_revision(req['python'], repo)
        if not re.fullmatch('[0-9a-f]{40}', commit or ''):
            raise _Problem('无法确认安装包对应的唯一提交。请选择包含该提交的 Git 仓库，或使用全新环境。')
        conflicts = _environment_profile_conflicts(commit, versions)
        if conflicts:
            raise _SiteProblems(conflicts)
        packages = ['SGLang ' + version, *(f'{k} {v}' for k, v in versions.items())]
    else:
        commit = profile['commit']
        packages = ['CPython ' + req['runtimeVersion'], 'SGLang ' + profile['version'],
                    *(f'{k} {v}' for k, v in profile['packages'].items()), 'ninja ' + req['ninja']]
    if repo and _sg_git(Path(repo), 'rev-parse', '--verify', commit + '^{commit}') != commit:
        repo = ''
    return repo, commit, packages


def _env_plan(req):
    base = _env_base(req)
    root = _env_root(base, req['owner'])
    managed = _env_managed(req, root)
    fresh = req['mode'] == 'fresh'
    profile = ENV_PROFILES[0]
    issues = []
    if sys.platform != 'linux' or sys.version_info[:2] != (3, 12):
        issues.append('请先准备远端工作区 Python 3.12。')
    if not shutil.which('git', path=os.defpath):
        issues.append('请先安装 Git。')
    if fresh:
        libc, version = platform.libc_ver()
        if (platform.machine() != 'x86_64' or libc != 'glibc' or not re.fullmatch(r'\d+\.\d+', version)
                or tuple(map(int, version.split('.'))) < tuple(map(int, profile['glibc'].split('.')))):
            issues.append('全新环境需要 Linux x86_64 和 glibc 2.34 或更高版本。')
        cuda = re.search(r'CUDA Version:\s*(\d+)\.', query('nvidia-smi') or '')
        if not cuda or int(cuda[1]) < int(profile['cuda']):
            issues.append('未检测到支持 CUDA 13 的 NVIDIA 驱动，请联系管理员。不会修改系统驱动。')
    try:
        repo, commit, packages = _env_source(req, profile)
    except (_Problem, OSError, subprocess.SubprocessError) as exc:
        repo, commit, packages = '', '', []
        issues.append(str(exc) if isinstance(exc, _Problem) else '无法读取源码或推理虚拟环境。')
    identity = _site_digest([req['mode'], commit, req['lock'] if fresh else req['python']])
    target = root / identity
    if os.path.lexists(target) and not any(m['id'] == identity for m in managed):
        issues.append('目标目录已存在但不属于当前用户，未覆盖。')
    owned = any(m['id'] == identity for m in managed)
    reuse = owned and os.path.lexists(target / '.ready.json')
    source_ready = owned and os.path.lexists(target / 'source')
    if reuse and not source_ready:
        issues.append('已准备的环境发生变化，请重新检测，不会覆盖现有文件。')
    if owned and _env_active(target, req):
        issues.append('正在使用此环境，请直接复用，不能重新安装或删除。')
    free = shutil.disk_usage(base).free
    # Space for a checkout plus the compressed wheels, staging and unpacked binaries.
    required = 0 if source_ready else 1024**3
    if fresh and not reuse:
        # Only already downloaded bytes reduce the budget, not the size of a failed venv.
        cached = 0
        if owned and os.path.lexists(target / 'wheels'):
            cache = _private(target / 'wheels')
            with os.scandir(cache) as entries:
                cached = sum(e.stat(follow_symlinks=False).st_size for e in islice(entries, 512)
                             if e.is_file(follow_symlinks=False) and e.name.endswith(('.whl', '.whl.part')))
        required += req['downloadBytes'] * 4 - min(cached, req['downloadBytes'])
    if free < required:
        issues.append('磁盘可用空间不足。')
    origins = [repo or 'https://github.com/sgl-project/sglang.git']
    if fresh:
        origins.extend(['https://github.com/astral-sh/python-build-standalone/releases',
                        'pypi.tuna.tsinghua.edu.cn' if req['mirror'] == 'tsinghua' else 'files.pythonhosted.org',
                        'pypi.nvidia.com / pypi.nvidia.cn'])
    if reuse:
        origins = [str(target)]
    return dict(mode=req['mode'], base=str(base), target=str(target), id=identity, repo=repo, commit=commit,
                python=str(target / 'venv/bin/python') if fresh else req['python'], sourcePath=str(target / 'source'),
                packages=packages, origins=origins, requiredBytes=required, freeBytes=free, issues=issues,
                ready=not issues, managed=managed, reuse=reuse, sourceReady=source_ready)


def _env_in_use(path):
    # Protect manually started processes as well as the controller's own task locks.
    prefix = os.fsencode(str(path) + '/')
    for entry in os.scandir('/proc'):
        if not entry.name.isdigit() or entry.name == str(os.getpid()):
            continue
        try:
            if entry.stat().st_uid != os.geteuid():
                continue
            proc = Path(entry.path)
            if any(os.fsencode(os.readlink(proc / key)).startswith(prefix) for key in ('exe', 'cwd')):
                return True
            for name in ('cmdline', 'environ'):
                with (proc / name).open('rb') as stream:
                    if prefix in stream.read(131072):
                        return True
        except (FileNotFoundError, ProcessLookupError):
            continue
        except PermissionError:
            # Kernel threads and non-dumpable processes may not expose procfs.
            continue
    return False


def _env_remove(req):
    root = _env_root(_env_base(req), req['owner'])
    path = root / req['id']
    row = next((m for m in _env_managed(req, root) if m['id'] == req['id']), None)
    if not row or row['path'] != req['path'] or row['active'] or not shutil.rmtree.avoids_symlink_attacks:
        raise _Problem('环境仍在使用或归属不符，不能删除。')
    with _env_lock(path):
        if _env_in_use(path) or _busy(str(Path.home() / '.agh/paa' / req['owner'])):
            raise _Problem('环境仍在使用或归属不符，不能删除。')
        shutil.rmtree(path)
    return dict(removed=True)


@contextmanager
def _env_lock(path):
    fd = os.open(path, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise _Problem('环境准备任务正在运行。') from None
        yield fd
    finally:
        os.close(fd)


def handle(req):
    if req['action'] == 'remove':
        return _env_remove(req)
    return _env_plan(req)
