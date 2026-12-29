"""First S0 for an installed workspace. Appended to the verified single-file runner."""
import contextlib
import fcntl
import os
import re
import signal
import socket
import subprocess
import sys
from pathlib import Path


def l3_model_tools(engine):
    # The checkout is verified by the host before use. Never add a selected venv,
    # model, dataset or SGLang checkout to the controller's import path.
    sys.path.insert(0, str(engine))
    try:
        from api.model_check import MODEL_CHECK
        from api.gpu_reservations import GPU_RESERVATIONS
    finally:
        sys.path.pop(0)
    tools = {}
    exec(MODEL_CHECK + GPU_RESERVATIONS, tools)
    return tools


def _l3_env(python=None):
    passthrough = ('HOME', 'CUDA_VISIBLE_DEVICES', 'NVIDIA_VISIBLE_DEVICES', 'LD_LIBRARY_PATH',
                   'CUDA_HOME', 'LIBRARY_PATH', 'SCHEME_A_LOCK_DIR')
    env = {name: os.environ[name] for name in passthrough if name in os.environ}
    env.update(PATH=_inference_path(python) if python else _SYSTEM_PATH, PYTHONDONTWRITEBYTECODE='1',
               GIT_CONFIG_COUNT='2', GIT_CONFIG_KEY_0='core.hooksPath', GIT_CONFIG_VALUE_0=os.devnull,
               GIT_CONFIG_KEY_1='core.fsmonitor', GIT_CONFIG_VALUE_1='false',
               PYTHONNOUSERSITE='1', PYTHONUTF8='1', HF_HUB_OFFLINE='1', TRANSFORMERS_OFFLINE='1',
               GIT_CONFIG_GLOBAL=os.devnull, GIT_CONFIG_NOSYSTEM='1', GIT_OPTIONAL_LOCKS='0',
               GIT_TERMINAL_PROMPT='0', GIT_NO_LAZY_FETCH='1', GIT_ALLOW_PROTOCOL='')
    return env


def _l3_executor(job, python):
    def execute(args, *, cwd, timeout):
        # Driver output (including paths, local prompts or exception text) stays on the host.
        log = job / 'worker.log'
        tool = next(Path(value).name for value in args[1:] if str(value).endswith('.py'))
        with os.fdopen(os.open(log, os.O_CREAT | os.O_WRONLY | os.O_APPEND | os.O_NOFOLLOW, 0o600), 'ab') as stream:
            # Only `new` returns a path. Large child outputs never travel over SSH
            # or accumulate in the controller's memory.
            output = subprocess.PIPE if len(args) > 2 and args[2] == 'new' else stream
            # Only inference commands should find tools in the selected venv.
            env = _l3_env(python if str(args[0]) == str(python) else None)
            with subprocess.Popen(args, cwd=cwd, env=env, stdin=subprocess.DEVNULL,
                                  stdout=output, stderr=stream, start_new_session=True) as proc:
                try:
                    out, _ = proc.communicate(timeout=timeout)
                except subprocess.TimeoutExpired:
                    # drive.py handles SIGTERM by stopping its detached SGLang server.
                    proc.terminate()
                    try:
                        proc.communicate(timeout=210)
                    except subprocess.TimeoutExpired:
                        os.killpg(proc.pid, signal.SIGKILL)
                        proc.communicate()
                    raise _Problem(f'{tool} 执行超时，请核对远端进程和日志：{log}') from None
                if out:
                    stream.write(out)
                if proc.returncode:
                    raise _Problem(f'{tool} 执行失败（{proc.returncode}），请查看远端日志：{log}')
                return out.decode('utf8').strip() if out else ''
    return execute


def _l3_plan(req, engine):
    plan = l3_plan(req, engine)
    if not plan['ready']:
        failed = next((item for item in plan['checks'] if not item['ok']), None)
        raise _Problem(f"{failed['label']}：{failed['detail']}" if failed else '当前环境未通过 L3 检测。')
    if plan['planHash'] != req['planHash']:
        raise _Problem('模型、评测输入或服务器环境已经变化，请重新检测并确认。')
    return plan


def _l3_worker(req):
    job = _private(Path.cwd())
    engine = Path(req['driver']).parents[3]
    state = _document(job / 'result.json')
    execute = _l3_executor(job, req['python'])

    def progress(step):
        state.update(status='running', step=step)
        _save(job, state)

    try:
        progress('check')
        plan = _l3_plan(req, engine)
        # Match the single-GPU tuner's cross-workspace exclusion, in addition to
        # the driver's native GPU + port locks at smoke time.
        with contextlib.ExitStack() as locks:
            for uuid in plan['uuids']:
                sock = locks.enter_context(socket.socket(socket.AF_UNIX))
                try:
                    sock.bind('\0agh-sglang-' + uuid)
                except OSError as error:
                    raise _Problem('所选 GPU 正被其他调优任务占用，请稍后重试。') from error
            progress('build')
            site = l3_build(req, engine, job, plan, execute)
            _l3_plan(req, engine)
            run, evidence = l3_smoke(req, engine, job, site, execute, progress)
            state.update(status='review', step='review', site=str(site), reference=str(run), **evidence)
    except (OSError, ValueError, KeyError, TypeError, RuntimeError, ImportError, subprocess.SubprocessError) as error:
        if isinstance(error, ValueError) and not isinstance(error, UnicodeError):
            reason = str(error)[:480]
        else:
            reason = f'初始化未完成（{type(error).__name__}），请核对远端环境和日志。'
        state.update(status='failed', reason=reason)
    _save(job, state)


@contextlib.contextmanager
def _l3_lock(folder):
    fd = os.open(folder, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise _Problem('工作区正在执行其他初始化操作。') from None
        yield fd
    finally:
        os.close(fd)


def _l3_spawn(req, root, release, preview):
    if sys.platform != 'linux':
        raise _Problem('首次 S0 需要 Linux GPU 服务器。')
    runner, python = release / 'runner.py', release / 'venv/bin/python3'
    if python.resolve(strict=True) != python or str(python) != req['interpreter']:
        raise _Problem('工作区解释器已变化，请重新初始化。')
    job = root / req['id']
    state = dict(id=job.name, binding=req['binding'], status='queued', step='check', model=req['model'],
                 sourceCommit=preview['sourceCommit'], sourceOfficial=preview['sourceOfficial'],
                 gpus=req['gpus'], port=req['port'], log=str(job / 'worker.log'))
    with _regular(runner) as script:
        if os.fstat(script.fileno()).st_size > 1048576 or hashlib.sha256(script.read()).hexdigest() != req['runnerHash']:
            raise _Problem('工作区运行器已变化，请重新初始化。')
        job.mkdir(mode=0o700)
        with _l3_lock(job) as lock, tempfile.TemporaryFile(dir=job) as request:
            request.write(json.dumps(req).encode())
            request.seek(0)
            _save(job, state)
            _save(root, {'id': job.name})
            # A fresh session outlives SSH. The inherited directory lock is the
            # liveness signal; never infer completion from a recycled PID.
            subprocess.Popen([python, '-I', '-B', '-c',
                              "import json,runpy,sys; runpy.run_path(sys.argv[1])['_l3_worker'](json.load(sys.stdin))",
                              '/proc/self/fd/' + str(script.fileno())], cwd=job, env=_l3_env(),
                             stdin=request, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                             start_new_session=True, pass_fds=(lock, script.fileno()))
    return state


def _l3_review_job(req, job, state):
    if (state['status'] not in ('review', 'sealed') or state.get('seal') != req['seal'] or
            state['id'] != req['id'] or state.get('binding') != req['binding']):
        raise _Problem('S0 状态或配置已变化，请刷新后复核本次实测结果。')
    run = Path(state['reference'])
    site = job / 'site.json'
    if (run.parent != job or not re.fullmatch(r'[0-9]{8}-reference', run.name)
            or run.resolve(strict=True) != run or state['site'] != str(site)):
        raise _Problem('站点模板与本次参考实验不一致，不能启用。')
    if req['action'] == 'activate':
        template = _document(site)
        model = _absolute(state['model'])
        blocked = (Path(req['workspace']), Path.home() / '.agh/paa', model)
        if (_site_sglang(req, Path(req['driver']).parents[3], blocked) != template['sglang']
                or template['stack']['model']['path'] != str(model) or template['gpus'] != state['gpus']
                or template['port'] != state['port'] or template['python'] != req['python']
                or _site_executables(template) != template['executables_sha256']
                or _site_model_identity(model) != template['stack']['model']['input_identity_sha256']):
            raise _Problem('模型、源码或运行环境与冒烟时不一致，请重新检测。')
        _site_verify_versions(req, blocked, template)
        l3_register(req, run, _l3_executor(job, req['python']))
        state.update(status='sealed', step='sealed')
        _save(job, state)
    elif state['status'] != 'sealed' or l3_review(run, True)['seal'] != req['seal']:
        raise _Problem('S0 未登记或证据已变化，请重新初始化。')
    return state


def _l3_dispatch(req):
    action = req['action']
    workspace = _private(_absolute(req['workspace']))
    if not re.fullmatch('[a-f0-9]{64}', req['release']):
        raise _Problem('无效的运行器版本。')
    release = workspace / 'releases' / req['release']
    engine = release / 'engine'
    if str(engine / 'drivers/source-override-code/bin/run.py') != req['driver']:
        raise _Problem('请使用已校验的工作区驱动。')
    if action == 'check':
        plan = l3_plan(req, engine)
        return {key: plan[key] for key in ('ready', 'checks', 'preview', 'planHash')}
    if action == 'start':
        preview = _l3_plan(req, engine)['preview']
    root = workspace / 'bootstrap' / req['release']
    for folder in (root.parent, root):
        if action == 'start':
            folder.mkdir(exist_ok=True, mode=0o700)
        if action == 'status' and not os.path.lexists(folder):
            return {'status': 'idle'}
        _private(folder)
    if action != 'status' and not _ID.fullmatch(req['id']):
        raise _Problem('初始化编号无效。')
    with _l3_lock(root):
        # A previous working site remains pinned while a new reference is tested.
        current = root / 'result.json'
        if action == 'verify':
            ident = req['id']
        elif current.exists():
            ident = _document(current)['id']
        elif action == 'start':
            return _l3_spawn(req, root, release, preview)
        else:
            return {'status': 'idle'}
        if not _ID.fullmatch(ident):
            raise _Problem('工作区初始化记录无效。')
        job = root / ident
        state = _status(job)
        if action == 'start':
            if state['status'] in _ACTIVE:
                raise _Problem('已有 S0 正在运行，请刷新查看进度。')
            return _l3_spawn(req, root, release, preview)
        if action == 'status':
            if state['status'] in ('review', 'sealed') and state['binding'] != req['binding']:
                return dict(status='failed', reason='服务器配置已变更，请重新检测并执行首次 S0。')
            return state
        if action in ('activate', 'verify'):
            return _l3_review_job(req, job, state)
        raise _Problem('未知的 L3 初始化操作。')


def l3_handle(req):
    try:
        return _l3_dispatch(req)
    except _Problem:
        raise
    except (OSError, RuntimeError, KeyError, TypeError, ImportError, subprocess.SubprocessError) as error:
        raise _Problem('无法读取 L3 工作区或证据，请核对权限、部署版本与初始化进度。') from error
