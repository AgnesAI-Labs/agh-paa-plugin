"""Interactive SSH worker. All paths and artifacts are bound to the approved plan."""
import tarfile
import urllib.error
import urllib.request


def _env_event(**values):
    print(json.dumps(values, allow_nan=False), flush=True)


class _EnvRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        src, dst = urlsplit(req.full_url), urlsplit(newurl)
        if dst.scheme != 'https' or (src.netloc, dst.netloc) not in {
                ('pypi.nvidia.com', 'pypi.nvidia.cn'), ('github.com', 'release-assets.githubusercontent.com'),
                ('github.com', 'objects.githubusercontent.com')}:
            raise _Problem('依赖下载发生未授权的重定向。')
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def _env_verified(path, item):
    if not os.path.lexists(path):
        return False
    with _regular(path) as stream:
        return (os.fstat(stream.fileno()).st_size == item['bytes']
                and hashlib.file_digest(stream, 'sha256').hexdigest() == item['sha256'])


def _env_receive(folder, item, index, relay, progress):
    path = folder / item['file']
    if _env_verified(path, item):
        return path
    partial = path.with_name(path.name + '.part')
    flags = os.O_WRONLY | os.O_CREAT | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_APPEND
    with os.fdopen(os.open(partial, flags, 0o600), 'ab') as out:
        info = os.fstat(out.fileno())
        if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1 or info.st_uid != os.geteuid():
            raise _Problem('不安全的下载缓存。')
        offset = info.st_size
        if offset >= item['bytes']:
            out.truncate(0)
            offset = 0
        if relay:
            _env_event(get=index, offset=offset)
            stream = sys.stdin.buffer
        else:
            headers = {'Range': f'bytes={offset}-'} if offset else {}
            request = urllib.request.Request(item['url'], headers=headers)
            stream = urllib.request.build_opener(_EnvRedirect()).open(request, timeout=90)
            if stream.status == 200:
                offset = 0
                out.truncate(0)
            elif stream.status != 206 or not stream.headers.get('Content-Range', '').startswith(f'bytes {offset}-'):
                stream.close()
                raise _Problem('下载范围异常，请重新准备环境。')
        try:
            last = offset
            while offset < item['bytes']:
                chunk = stream.read(min(1024 * 1024, item['bytes'] - offset))
                if not chunk:
                    raise _Problem('传输中断，重试将复用已下载的数据。')
                out.write(chunk)
                offset += len(chunk)
                if offset - last >= 32 * 1024**2:
                    progress(offset)
                    last = offset
        finally:
            if not relay:
                stream.close()
    if not _env_verified(partial, item):
        partial.unlink()
        raise _Problem('依赖大小或 SHA-256 校验失败，未安装。')
    partial.replace(path)
    return path


def _env_venv(folder, archive, wheels, lockfd):
    runtime = folder / 'python'
    venv = folder / 'venv'
    python = venv / 'bin/python'
    # Only uncommitted installation outputs are recreated; downloads survive a retry.
    for target in (runtime, venv):
        if os.path.lexists(target):
            shutil.rmtree(_private(target))
    with tempfile.TemporaryDirectory(dir=folder) as stage:
        with tarfile.open(archive, 'r:gz') as source:
            source.extractall(stage, filter='data')
        base = Path(stage) / 'python'
        if not (base / 'include/python3.12/Python.h').is_file():
            raise _Problem('Python 开发包缺少头文件。')
        base.chmod(0o700)
        base.rename(runtime)
    home = folder / 'build'
    home.mkdir(exist_ok=True, mode=0o700)
    _private(home)
    env = dict(PATH=os.defpath, HOME=str(home), TMPDIR=str(home), PYTHONNOUSERSITE='1',
               PIP_CONFIG_FILE=os.devnull, CUDA_VISIBLE_DEVICES='', LC_ALL='C.UTF-8')
    log = folder / 'install.log'
    with os.fdopen(os.open(log, os.O_WRONLY | os.O_CREAT | os.O_APPEND | os.O_NOFOLLOW, 0o600), 'ab') as output:
        def run(exe, *args):
            subprocess.run([exe, '-I', '-B', '-m', *args], env=env, stdin=subprocess.DEVNULL,
                           stdout=output, stderr=subprocess.STDOUT, cwd=home, pass_fds=(lockfd,), timeout=3600, check=True)
        run(runtime / 'bin/python3.12', 'venv', venv)
        # Use pip hash mode for a second check at the point of consumption.
        requirements = home / 'requirements.txt'
        with tempfile.NamedTemporaryFile('w', dir=home, delete=False) as reqs:
            for wheel in wheels:
                reqs.write(f"{wheel['name']}=={wheel['version']} --hash=sha256:{wheel['sha256']}\n")
        Path(reqs.name).replace(requirements)
        run(python, 'pip', '--isolated', '--disable-pip-version-check', 'install', '--no-index', '--no-cache-dir',
            '--only-binary=:all:', '--no-compile', '--require-hashes', '--find-links', folder / 'wheels', '-r', requirements)
        run(python, 'pip', '--isolated', '--disable-pip-version-check', 'check')
    if not os.access(venv / 'bin/ninja', os.X_OK):
        raise _Problem('请检查隔离环境中的 ninja。')


def _env_install(req):
    os.umask(0o077)
    plan = _env_plan(req)
    if not plan['ready']:
        raise _Problem('；'.join(plan['issues']))
    if any(plan[k] != v for k, v in req['expected'].items()):
        raise _Problem('准备计划已变化，请重新检测。')
    root = _env_root(Path(plan['base']), req['owner'], True)
    folder = root / plan['id']
    with _env_lock(root):
        if not os.path.lexists(folder):
            with tempfile.TemporaryDirectory(dir=root) as tmp:
                stage = Path(tmp) / 'new'
                stage.mkdir(mode=0o700)
                (stage / '.owner.json').write_text(json.dumps(dict(id=plan['id'], nonce=req['nonce'],
                                                         mode=req['mode'], path=str(folder))))
                stage.rename(folder)
        _env_receipt(folder, dict(plan, nonce=req['nonce']))
        with _env_lock(folder) as lockfd:
            if _env_in_use(folder):
                raise _Problem('环境仍在使用或归属不符，不能删除。')
            ready = folder / '.ready.json'
            reuse = os.path.lexists(ready)
            if reuse != plan['reuse'] or os.path.lexists(folder / 'source') != plan['sourceReady']:
                raise _Problem('准备计划已变化，请重新检测。')
            files = req['files']
            _env_event(step='source', progress=4)
            if files and files[0]['file'] == 'source.pack' and not reuse:
                _env_receive(folder, files[0], 0, True, lambda n: None)
            tree = prepare_source(folder, plan['commit'], plan['repo'], req['delivery'])
            info = sg_source(str(tree))
            if not info or info['commit'] != plan['commit'] or info['dirty'] is not False or info['links']['external']:
                raise _Problem('准备后的源码未通过提交与指纹校验。')
            source = dict(path=str(tree), commit=plan['commit'])
            if req['mode'] == 'fresh' and not reuse:
                # The runtime always travels from AGH; the wheels can also come directly from HTTPS.
                cache = folder / 'wheels'
                cache.mkdir(mode=0o700, exist_ok=True)
                _private(cache)
                count = sum(f['bytes'] for f in files)
                done = 0
                wheels = []
                for i, item in enumerate(files):
                    def progress(n):
                        _env_event(step='download', progress=8 + 67 * (done + n) // count, name=item['file'])
                    if item['file'] == 'inference-python.tar.gz':
                        archive = _env_receive(folder, item, i, req['delivery'] == 'host', progress)
                    elif item['file'].endswith('.whl'):
                        progress(0)
                        _env_receive(cache, item, i, req['delivery'] == 'host', progress)
                        wheels.append(item)
                    done += item['bytes']
                _env_event(step='install', progress=76)
                _env_venv(folder, archive, wheels, lockfd)
            _env_event(step='verify', progress=96)
            versions = _site_python(plan, (Path.home() / '.agh/paa',))
            _site_dependencies(source, versions)
            receipt = dict(commit=plan['commit'], python=plan['python'], versions=versions, fingerprint=info['fingerprint'])
            if reuse:
                if _document(ready) != receipt:
                    raise _Problem('已准备的环境发生变化，请重新检测，不会覆盖现有文件。')
            else:
                with tempfile.NamedTemporaryFile('w', dir=folder, delete=False) as stream:
                    json.dump(receipt, stream)
                Path(stream.name).replace(ready)
            _env_event(ready=True)


def install_environment(req):
    try:
        _env_install(req)
    except (ValueError, OSError, subprocess.SubprocessError, tarfile.TarError, RuntimeError, EOFError) as exc:
        if isinstance(exc, _Problem) or type(exc) is ValueError and re.match('[一-龥]', str(exc)):
            message = str(exc)[:360]
        elif isinstance(exc, urllib.error.URLError):
            message = '远端下载失败，请切换镜像或由 AGH 主机传输。'
        elif isinstance(exc, subprocess.SubprocessError):
            message = '安装失败，请检查目标目录中的 install.log。重试会复用已校验文件。'
        else:
            message = '环境准备未完成，请检查权限、磁盘和网络后重试。'
        _env_event(error=message)
