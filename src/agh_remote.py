"""AGH 的 SSH 开发适配器。开发实测不登记阶段，也不能替代 S3 复核或正式 S4。"""
import ast
import hashlib
import json
import math
import os
from pathlib import Path
import re
import runpy
import shutil
import signal
import subprocess
import sys
import tempfile
import time


_DRAFT = ('plan.json', 'patch.py', 'functions.py')
_HEX = r'[0-9a-f]{64}'
_RUN = r'[0-9]{8}-api-[0-9a-f]{24}'
_LIMIT = 65536


def _valid_drafts(drafts):
    if (not isinstance(drafts, dict) or set(drafts) != set(_DRAFT) or
            not all(isinstance(text, str) and 0 < len(text) <= _LIMIT and '\0' not in text
                    and len(text.encode()) <= _LIMIT for text in drafts.values())):
        raise ValueError('仅接受 plan.json、patch.py、functions.py 三份非空 UTF-8 草稿，每份最多 64 KiB。')


def capture(run_id, attempt):
    from . import agh_runs
    from .opencode_stage import StageReviewError
    policy = agh_runs.read(run_id)
    agh_runs.validate(policy)
    if (policy.get('candidate_policy') != 'research_only' or policy.get('auto_capture') is not True
            or policy['phase'] != 'capture_check' or policy.get('capture_result')
            or attempt != policy['attempt'] + 1 or attempt > policy['attempts']):
        raise StageReviewError('本轮没有可用的补采授权。')
    return _call('capture', run_id, attempt=attempt)


def collect(run_id):
    return _call('collect', run_id)


def demand(run_id, attempt, fingerprint, request):
    return _call('demand', run_id, attempt=attempt, fingerprint=fingerprint, request=request)


def stage(run_id, fingerprint, drafts):
    _valid_drafts(drafts)
    return _call('stage', run_id, fingerprint=fingerprint, drafts=drafts)


def measure(run_id, fingerprint, drafts, expected_hash):
    return _call('measure', run_id, fingerprint=fingerprint, drafts=drafts, expected_hash=expected_hash)


def publish(run_id, fingerprint, drafts, expected_hash):
    return _call('publish', run_id, fingerprint=fingerprint, drafts=drafts, expected_hash=expected_hash)


def check_or_repair(run_id, selected):
    # 不让远端回执自证授权；用主机保留的原草稿和复核所选清单重算批准版本。
    from . import agh_runs
    from .dev_candidate import digest
    from .opencode_stage import StageReviewError
    state = agh_runs.read(run_id)
    agh_runs.validate(state)
    if (state['mode'] != 'autonomous' or state.get('candidate') != selected.get('id')
            or state.get('inflight') is not False or not state.get('drafts') or not state.get('fingerprint')):
        raise StageReviewError('没有与当前候选对应的已完成开发实测。')
    expected = digest([state['fingerprint'], selected, state['drafts']])
    if expected != state.get('approved_package'):
        raise StageReviewError('复核候选与本机批准并实测的清单或脚本指纹不一致。')
    return _call('verify', run_id, selected=selected, expected_hash=expected,
                 fingerprint=state['fingerprint'], drafts=state['drafts'])


def _script(request, dev_env):
    # _run_paa 使用 ssh python3 -。请求只走 stdin，不进入 shell、进程参数或环境；
    # 立刻切换至部署时核验的隔离解释器。-c 的内容只有插件本身，不含用户草稿。
    source = Path(__file__).read_text(encoding='utf-8')
    # 与适配器一起发送当前已核验引擎的过滤规则，不从请求或冻结站点读取代码。
    source += f'\n_main({dev_env!r})\n'
    body = json.dumps(request, allow_nan=False, ensure_ascii=True).encode()
    return f'''import os, tempfile
os.umask(0o077)
with tempfile.TemporaryFile() as data:
    data.write({body!r})
    data.seek(0)
    os.dup2(data.fileno(), 0)
    python = {request['python']!r}
    env = {{k:os.environ[k] for k in ('HOME','CUDA_VISIBLE_DEVICES','NVIDIA_VISIBLE_DEVICES',
           'LD_LIBRARY_PATH','CUDA_HOME','LIBRARY_PATH','SCHEME_A_LOCK_DIR') if k in os.environ}}
    env['PATH'] = os.defpath
    os.execve(python, [python, '-I', '-B', '-S', '-X', 'utf8', '-c', {source!r}], env)
'''


def _call(action, run_id, **params):
    from . import paa
    from .dev_s4 import DEV_ENV
    from .opencode_stage import StageReviewError
    if not isinstance(run_id, str) or not re.fullmatch(_RUN, run_id):
        raise StageReviewError('仅支持当前工作区的 API 实验。')
    if not os.getenv('PAA_SSH_TARGET'):
        raise StageReviewError('开发验证需要已核验的 SSH 实验主机。')
    # One numerical preflight and one independent timing run, plus SSH/setup.
    timeout = 3600 if action in ('capture', 'demand') else 2 * 1800 + 120 if action == 'measure' else 120
    if os.getenv('PAA_AGH_DEADLINE'):
        timeout = min(timeout, math.floor(float(os.environ['PAA_AGH_DEADLINE']) - time.time()))
    if timeout <= 8:
        raise StageReviewError('开发验证时间预算已用尽。')
    request = dict(action=action, run_id=run_id, seconds=timeout - 8, **params)
    for key, var in (('driver', 'PAA_DRIVER'), ('python', 'PAA_AGH_PYTHON'), ('root', 'PAA_RUNS_ROOT')):
        path = os.getenv(var, '')
        if not path.startswith('/') or '..' in path.split('/'):
            raise StageReviewError('远端开发环境未完成部署。')
        request[key] = path
    if action in ('measure', 'publish', 'verify'):
        if not isinstance(params['expected_hash'], str) or not re.fullmatch(_HEX, params['expected_hash']):
            raise StageReviewError('缺少候选执行授权指纹。')
        try:
            _valid_drafts(params['drafts'])
        except ValueError as exc:
            raise StageReviewError('授权后草稿不完整。') from exc
    # development.guarded / publish 自行按原顺序取控制锁和推进锁，不能再套一层 GUARD。
    result = paa._run_paa(_script(request, DEV_ENV), [], '远端开发验证未完成，请检查 SSH、驱动和时间预算。', timeout=timeout)
    if result.get('status') == 'invalid' and action == 'stage':
        # 只接收 stage 的完整草稿诊断，异常回执按环境冲突暂停，保留原稿。
        reason = result.get('reason')
        if (not isinstance(reason, str) or not reason.strip() or len(reason.encode()) > _LIMIT
                or _sensitive(reason) or '://' in reason):
            raise StageReviewError('草稿校验回执异常，保留原稿。')
        raise _InvalidDraft(reason)
    if result.get('status') == 'conflict' and action == 'demand':
        raise ValueError(result.get('reason') or '按需补采未通过检查。')
    if result.get('status') != 'ok':
        raise StageReviewError(result.get('reason') or '远端开发状态冲突，已暂停。')
    return result['value']


# 以下逻辑运行在独立的远端进程；只从已部署的 engine 导入控制器和固定的驱动脚本。
class _Conflict(Exception):
    pass


class _InvalidDraft(ValueError):
    pass


def _require(ok, message):
    if not ok:
        raise _Conflict(message)


def _file(path, limit=128 * 1024 * 1024):
    _require(path.resolve() == path and path.is_file() and path.stat().st_size <= limit,
             '证据文件缺失、过大或被重定向。')
    return path


_SECRET = re.compile(r'(?i)-----BEGIN [^\n]*PRIVATE KEY|\b(?:sk-|ghp_|github_pat_)[\w-]{12,}|\bhf_[a-z0-9]{24,}|'
                     r'\b(?:api[_-]?key|access[_-]?token|password|secret)["\x27]?\s*[:=]\s*["\x27]?[^\s"\x27,;]{6,}|'
                     r'\btoken["\x27]?\s*[:=]\s*["\x27][^\s"\x27]{6,}|Bearer\s+\S{8,}|\bAKIA[A-Z0-9]{16}\b|'
                     r'\b[a-z][\w+.-]{1,16}://[^/\s]+:[^/\s]+@')
_PATH = re.compile(r'(?i)(?<![\w./])(?:/(?:mnt\d*|root|home|users|opt|etc|tmp|srv|usr|var|private|proc|sys|dev|run|data|models|workspace|storage|work|app)\b|/[a-z0-9_.-]+/|[a-z]:[\\/])[^\s"\x27,\\)]*')


def _boolean_flag_positions(text):
    # 只认构造函数里明确声明为 bool 的 secret 参数。
    if re.search(r'\r(?!\n)', text):  # 换行位置无法可靠比对时仍按原规则拦截。
        return set()
    try:
        tree = ast.parse(text)
    except (SyntaxError, ValueError, RecursionError):
        return set()

    lines = text.split('\n')
    offsets = [0]
    for line in lines:
        offsets.append(offsets[-1] + len(line) + 1)
    allowed = set()
    for fn in ast.walk(tree):
        if not isinstance(fn, ast.FunctionDef) or fn.name != '__init__':
            continue
        args = fn.args.posonlyargs + fn.args.args + fn.args.kwonlyargs
        if not any(arg.arg == 'secret' and isinstance(arg.annotation, ast.Name)
                   and arg.annotation.id == 'bool' for arg in args):
            continue
        # 只认独立的布尔赋值或父类传参。带引号、注释、拼接等均不豁免。
        for stmt in fn.body:
            if not isinstance(stmt, (ast.Assign, ast.Expr)) or stmt.lineno != stmt.end_lineno:
                continue
            line = lines[stmt.lineno - 1]
            if re.fullmatch(r'self\.secret[ \t]*=[ \t]*secret|'
                            r'super\(\)\.__init__\([ \t]*default,[ \t]*secret[ \t]*=[ \t]*secret[ \t]*\)',
                            line.strip()):
                allowed.add(offsets[stmt.lineno - 1] + line.index('secret'))
    return allowed


def _clean(text, *, srt_source=False):
    if _SECRET.search(text):
        # 逐个检查命中位置，其他任何一处可疑内容都必须拦截。
        allowed = _boolean_flag_positions(text) if srt_source else set()
        if not allowed or any(m.start() not in allowed for m in _SECRET.finditer(text)):
            raise _Conflict('开发材料包含疑似凭据，已停止传输。')
    return _PATH.sub('[本地路径]', text)


# 隔离含疑似凭据、网络地址或系统路径的原稿附件，避免从下一轮材料回传。
def _sensitive(text):
    return bool(_SECRET.search(text) or _PATH.search(text) or re.search(
        r'(?i)\b(?:token|access[_-]?token|api[_-]?key|password|secret)["\x27]?\s*[:=]\s*["\x27]?[^\s"\x27,;]{6,}|https?://',
        text))


def _diagnostics(error):
    # 只报告已知接口的固定字段，不转发异常里的任意内容。
    if isinstance(error, KeyError) and error.args in (('n',), ('k',)):
        return 'plan.json 必须有小写正整数 n、k，只有 CASE_METADATA 使用大写 N、K。'
    # Only the engine's fixed, located static diagnostics may cross as multiple
    # lines. Never send multiple lines of a GPU log, traceback or parser input.
    lines = str(error).splitlines()
    if lines and all(re.fullmatch(r'(?:patch|functions)\.py:[1-9]\d* .+', line) for line in lines):
        return _error_list(_feedback(line) for line in lines)
    return _feedback(error)


def _feedback(error):
    # 不传输异常堆栈、命令行、环境或原始日志。
    text = str(error).strip().splitlines()
    last = text[-1] if text else ''
    if not last or _SECRET.search(last) or '://' in last:
        return '开发校验失败，请检查补丁、真实权重读取以及五个微基准函数。'
    return re.sub(r'(?<![\w.])/(?:[^\s"\x27,)]*)', '[本地路径]', _clean(last))[:480]


def _capture_proof(run, binding, captured):
    from api.dev_candidate import read, sha, digest
    dest, summary = run / 'S3/lt-capture', run / 'S3/development/projections.json'
    if not captured:
        _require(not os.path.lexists(dest) and not os.path.lexists(summary), '存在未确认的补采资料，请核对现场。')
        return digest([binding, False])
    report = _file(dest / 'report.json')
    report_sha = sha(report)
    _require(read(_file(dest / 'complete.json'))['report_sha256'] == report_sha
             and read(_file(summary, 1024 * 1024))['report_sha256'] == report_sha, '补采报告与完成记录不符。')
    # ensure_capture 已逐字节校验原始轨迹。后续只核对文件身份，避免每次传草稿都重读数 GB。
    data = read(report)
    identities = {}
    for folder, entries in ((run, data['inputs']), (dest, data['artifacts'])):
        for name in entries:
            path = folder / name
            _require(path.is_relative_to(folder) and path.resolve() == path and path.is_file(), '补采证据缺失或重定向。')
            stat = path.stat()
            identities[str(path.relative_to(run))] = [stat.st_dev, stat.st_ino, stat.st_size, stat.st_ctime_ns]
    return digest([binding, report_sha, sha(summary), sha(_file(run / 'S0/workload.json')), identities])


def _capture(req, run, driver, runner, records):
    from api import development, research_capture
    from api.dev_candidate import read
    attempt = req['attempt']
    _require(type(attempt) is int and 1 <= attempt <= 5, '补采轮次无效。')
    pin = records / 'capture.json'
    folder = run / 'S3/development'
    with development.guarded(run):
        site, _, _, _, binding = _state(run, driver, runner, preparing=True)
        state = read(run / 'state.json')
        _require(state.get('candidate_policy') == 'research_only' and state.get('auto_capture') is True,
                 '本次实验未授权自动补采。')
        if os.path.lexists(pin):
            return _confirmed_capture(run, binding)
        folder.mkdir(mode=0o700, exist_ok=True)
        _require(not any(p.is_symlink() for p in folder.iterdir()), '开发记录不可重定向。')
    # collect.py 自己依次取得控制锁、推进锁和 GPU 锁。外层 run 目录锁仍排斥其他开发操作。
    env = {'PATH': runner['_inference_path'](site['python'])}
    material = research_capture.ensure_capture(run, driver, dict(site, remote_env=env), state, attempt)
    captured = material is not None
    with development.guarded(run):
        _require(_state(run, driver, runner, preparing=True)[-1] == binding, '补采期间冻结输入发生变化。')
        if captured:
            _require(read(_file(folder / 'projections.json', 1024 * 1024)) == material, '补采期间摘要发生变化。')
        proof = _capture_proof(run, binding, captured)
        records.mkdir(mode=0o700, exist_ok=True)
        with pin.open('x', encoding='utf-8') as stream:
            json.dump(dict(captured=captured, proof=proof), stream)
        return captured


def _confirmed_capture(run, binding):
    from api.dev_candidate import read
    receipt = read(_file(run / '.agh-development/capture.json', _LIMIT))
    captured = receipt['captured']
    _require(type(captured) is bool and receipt['proof'] == _capture_proof(run, binding, captured),
             '补采证据与本轮核验记录不符。')
    return captured


def _state(run, driver, runner, selected=None, *, preparing=False):
    from api.dev_candidate import evidence, read, sha, digest
    for name in ('state.json', 'site.json', 'sglang-source.json', 'S2/kernels.csv', 'S2/breakdown.json',
                 'S3/api-screening/summary.json', 'S3/api-screening/kb-lookup.json',
                 'S3/api-screening/methods.json', 'S3/api-screening/closed.json'):
        _file(run / name)
    stage = run / 'S3'
    for path in (stage / 'api-screening').glob('*.json'):
        _file(path)
    pool = stage / 'candidates'
    _require(pool.resolve() == pool and not any(os.path.lexists(stage / name) for name in
             ('agent-candidate-review.json', 'candidates.md', 'kb-lookup.json', 'methods.json', 'closed.json')),
             '已有复核材料或候选目录异常，请先处理现有记录。')
    expected = [selected] if selected else []
    _require(([path.name for path in pool.iterdir()] if pool.exists() else []) == expected,
             '候选清单发生变化，停止开发或登记。')
    state, site = read(run / 'state.json'), read(run / 'site.json')
    _require(not state.get('task_owner') and state.get('candidate_policy') in (None, 'research_only'),
             '实验归属或候选策略异常。')
    development = stage / 'development'
    _require(development.resolve() == development, '开发记录不可重定向。')
    _require(sha(run / 'site.json') == state['site_sha256'], '冻结站点内容已变化。')
    minimum, ratio = site['gates']['hit_gain_bound_min'], site['gates']['ref_err_ratio']
    _require(type(minimum) in (int, float) and 0 <= minimum <= 1 and type(ratio) in (int, float)
             and math.isfinite(ratio) and ratio > 0, '冻结的实测门槛无效。')
    _require(not state.get('current_cand') and not state.get('cands'), '已有候选实验，不能重复开发。')
    source = Path(site['sglang']['path'])
    pinned = read(run / 'sglang-source.json')['state']
    _require(source.resolve() == source and Path(site['sglang']['pythonpath']) == source / 'python'
             and Path(pinned['path']) == source,
             '框架源码路径与冻结配置不一致。')
    # git status 之前拒绝过滤器、钩子、重定向和隐藏的工作树改动。
    info = runner['sg_source'](str(source))
    _require(info and info['dirty'] is False and not info['links']['external']
             and pinned.get('clean') is True and info['commit'] == site['sglang']['commit'] == pinned['commit']
             and info['fingerprint'] == site['sglang']['fingerprint']
             and runner['_site_clean'](source, info['commit']), 'SGLang 源码提交、指纹或工作树发生变化。')
    model = site['stack']['model']
    folder = Path(model['path'])
    _require(folder.resolve() == folder and not site.get('remote_env'), '模型路径或开发环境不安全。')
    _file(folder / 'config.json')
    if os.path.lexists(folder / 'model.safetensors.index.json'):
        _file(folder / 'model.safetensors.index.json')
    identity = runner['_site_model_identity'](folder)
    _require(identity == model.get('input_identity_sha256', identity)
             and runner['_site_executables'](site) == site['executables_sha256'], '模型文件或推理解释器发生变化。')
    current, source, frozen, original = evidence(run)
    _require(current == site, '开发期间站点发生变化。')
    tools = [driver, driver.with_name('shape_scan.py'), driver.with_name('gpu_lock.py'),
             driver.parents[1] / 'templates/candidate/micro.py']
    binding = digest([run.name, original, identity, info['fingerprint'], sha(run / 'sglang-source.json'),
                      [sha(_file(p)) for p in tools]])
    if state.get('candidate_policy') == 'research_only':
        allowed = state.get('auto_capture')
        _require(type(allowed) is bool, '实验补采授权无效。')
        binding = digest([binding, 'research_only', allowed])
        if 'capture_policy' in state:
            _require(allowed and state['capture_policy'] == 'on_demand', '按需补采授权无效。')
            binding = digest([binding, state['capture_policy']])
        if not preparing:
            if allowed:
                if _confirmed_capture(run, binding):
                    frozen['capture_sha256'] = sha(development / 'projections.json')
                    binding = digest([binding, frozen['capture_sha256']])
            else:
                _capture_proof(run, binding, False)
            summary = development / 'captures.json'
            root = stage / 'demand'
            _require(summary.resolve() == summary and root.resolve() == root, '补采记录不可重定向。')
            if os.path.lexists(summary):
                from api.dev_s4 import verify_demand_capture
                frozen['demand_sha256'] = sha(_file(summary, 1024 * 1024))
                verify_demand_capture(run, state, frozen)
                items = read(summary)['captures']
                _require({p.name for p in root.iterdir()} == {i['key'] for i in items}, '补采存在未完成的记录。')
                # The initial import hashes full traces. Bind their identities too,
                # so staging and measurement need not re-read GB of binary data.
                traces = {run / ('S2/DIAG_NSYS/trace.sqlite' if i['mode'] == 'latency' else
                                 'S3/demand/' + i['key'] + '/DEMAND_NSYS/trace.sqlite') for i in items}
                stats = [p.stat() for p in sorted(traces)]
                binding = digest([binding, frozen['demand_sha256'],
                                  [(s.st_dev, s.st_ino, s.st_size, s.st_ctime_ns) for s in stats]])
            else:
                _require(not root.exists() or not any(root.iterdir()), '补采未完成或摘要丢失，保留现场。')
    return site, source, frozen, original, binding


def _context(work, run, driver, state, export):
    from api import development
    from api.dev_candidate import digest
    site, source, frozen, _, binding = state
    context = work / 'context'
    context.mkdir()
    priority = development.inputs(run, driver, context, site, source)
    from tools.lt_capture import demand
    policy = development.read(run / 'state.json')
    if policy.get('candidate_policy') == 'research_only':
        _require(priority == {'mode': 'explore'}, '自主研究不允许移植或复用已有补丁。')
    task = _file(driver.parents[3] / 'docs/paa-development.md', 65536).read_text(encoding='utf-8')
    (context / 'task.md').write_text(task, encoding='utf-8')
    files, hashes = {}, {}
    # 不是遍历整个目录：只接受 inputs 根据 git ls-files 生成的源码列表和固定的摘要。
    names = ['files.txt', 'task.md', 'model.json', 'hotspots.json', 'knowledge.json', 'priority.json', 'patch-template.py']
    if 'capture_sha256' in frozen:
        summary = context / 'projections.json'
        shutil.copyfile(_file(run / 'S3/development/projections.json', 1024 * 1024), summary)
        _require(development.sha(summary) == frozen['capture_sha256'], '逐层补采摘要已变化。')
        names.append(summary.name)
    if 'demand_sha256' in frozen:
        from api.research_capture import load_captures
        pinned = frozen['demand_sha256']
        if export:
            load_captures(run, context, frozen)
            _require(frozen['demand_sha256'] == pinned, '按需补采摘要发生变化。')
        else:
            shutil.copyfile(_file(run / 'S3/development/captures.json', 1024 * 1024), context / 'captures.json')
        _require(development.sha(context / 'captures.json') == pinned, '按需补采摘要发生变化。')
        names.append('captures.json')
    tracked = _file(context / 'files.txt', 1024 * 1024).read_text(encoding='utf-8').splitlines()
    _require(0 < len(tracked) <= 4096 and all(re.fullmatch(
        r'context/srt/(?:(?:layers|models)/(?:[\w-]+/)*[\w-]+|environ)\.py', name) for name in tracked), '源码清单异常或过大。')
    total = 0
    names.extend(path.removeprefix('context/') for path in tracked)
    for name in names:
        raw = _file(context / name, 1024 * 1024).read_bytes()
        total += len(raw)
        _require(total <= 32 * 1024 * 1024 and b'\0' not in raw, '开发上下文过大或包含非文本资料。')
        hashes[name] = hashlib.sha256(raw).hexdigest()
        if export:
            files['context/' + name] = _clean(raw.decode('utf-8'), srt_source=name.startswith('srt/'))
    eligible = (demand.authorized(policy) and str(site['gpus']).isdigit()
                and development.read(run / 'S2/breakdown.json').get('mode') == 'nvtx_batch')
    return digest([binding, hashes]), priority, files, eligible


def _demand(req, run, driver, runner, work):
    from api import development, research_capture
    from tools.lt_capture import demand
    attempt, request = req['attempt'], req['request']
    _require(type(attempt) is int and 1 <= attempt <= 5, '补采轮次无效。')
    with development.guarded(run):
        state = _state(run, driver, runner)
        site, _, frozen, original, _ = state
        fingerprint, _, _, eligible = _context(work, run, driver, state, False)
        _require(eligible and req['fingerprint'] == fingerprint, '未授权按需补采或当前证据已变化。')
        context = work / 'context'
        summary = context / 'captures.json'
        prior = development.read(summary)['captures'] if summary.exists() else []
        actual = request['mode']
        if actual == 'latency' and not (run / demand.ORIGINAL).exists():
            actual = 'replay'
        covered = {line for item in prior if item['mode'] == actual for line in item['lines']}
        missing = sorted(set(demand.validate_lines(run, request['lines'])) - covered)
    # collect.py takes the control and GPU locks itself; retain the outer run lock.
    env = {'PATH': runner['_inference_path'](site['python'])}
    changed = research_capture.fulfill(run, driver, dict(site, remote_env=env), context, frozen, request, attempt)
    with development.guarded(run):
        current = _state(run, driver, runner)
        _require(current[3] == original and current[2] == frozen, '补采期间冻结输入或摘要发生变化。')
        after = work / 'after'
        after.mkdir()
        updated, _, _, allowed = _context(after, run, driver, current, False)
        receipt = _file(after / 'context/captures.json', 1024 * 1024)
        items = development.read(receipt)['captures']
        _require(allowed and changed is bool(missing) and items[:len(prior)] == prior
                 and len(items) == len(prior) + int(changed) and (not changed or
                 (items[-1]['lines'] == missing and items[-1]['mode'] == actual))
                 and (changed or fingerprint == updated), '补采报告与申请不符。')
        return dict(fingerprint=updated, actual_mode=actual, collected=missing,
                    captures=_clean(receipt.read_text(encoding='utf-8')))


def _check_access(tree, name, errors):
    # 上游允许 import os，但 os.environ 和 os.path 不能成为读取其他变量或遍历文件的入口。
    parents = {child: node for node in ast.walk(tree) for child in ast.iter_child_nodes(node)}
    for node, parent in parents.items():
        if isinstance(node, ast.Attribute) and node.attr in (
                'os', 'sys', 'subprocess', 'importlib', 'builtins', 'getenvb', 'environb', 'write', 'write_bytes',
                'open', 'open_file', 'read_text', 'read_bytes', 'save_file', 'save_model', 'download_url_to_file'):
            errors.append(f'{name}:{node.lineno} 禁止访问系统模块、读写文件或使用网络。')
        if isinstance(node, (ast.Import, ast.ImportFrom)):
            for alias in node.names:
                module = (node.module + '.' if isinstance(node, ast.ImportFrom) and node.module else '') + alias.name
                if module.startswith('os.') or set(module.split('.')) & {
                        'subprocess', 'multiprocessing', 'cpp_extension', 'ctypes', 'hub', 'importlib', 'sys'}:
                    errors.append(f'{name}:{node.lineno} 草稿包含不允许的模块访问。')
        if isinstance(node, ast.Name) and node.id == 'os':
            if not isinstance(parent, ast.Attribute):
                errors.append(f'{name}:{node.lineno} 禁止传递系统模块。')
                continue
            call = parents.get(parent)
            if parent.attr == 'path' and isinstance(call, ast.Attribute) and call.attr == 'join':
                continue
            if parent.attr == 'environ' and isinstance(call, ast.Attribute) and call.attr == 'get':
                call = parents.get(call)
            elif parent.attr != 'getenv':
                errors.append(f'{name}:{node.lineno} 只能读取补丁开关或模型位置、拼接路径。')
                continue
            if not isinstance(call, ast.Call) or not call.args or not (
                    isinstance(call.args[0], ast.Name) and call.args[0].id == 'FLAG'
                    or isinstance(call.args[0], ast.Constant) and call.args[0].value in ('CAND_DRAFT', 'PAA_DEV_MODEL_DIR')):
                errors.append(f'{name}:{node.lineno} 只能读取补丁开关或模型位置。')


# 内核若随 run 返回而销毁，可能使正在录制的图失效。
def _jit_errors(tree, errors):
    modules, decorators = set(), set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            modules.update(a.asname or 'triton' for a in node.names if a.name == 'triton')
        elif isinstance(node, ast.ImportFrom) and node.module == 'triton':
            decorators.update(a.asname or 'jit' for a in node.names if a.name == 'jit')

    def is_jit(expr):
        return ((isinstance(expr, ast.Attribute) and expr.attr == 'jit'
                 and isinstance(expr.value, ast.Name) and expr.value.id in modules)
                or (isinstance(expr, ast.Name) and expr.id in decorators))

    for fn in tree.body:
        if not isinstance(fn, ast.FunctionDef) or fn.name != 'run':
            continue
        for node in (child for stmt in fn.body for child in ast.walk(stmt)):
            if ((isinstance(node, ast.FunctionDef) and any(is_jit(d) for d in node.decorator_list))
                    or (isinstance(node, ast.Call) and is_jit(node.func))):
                errors.append(f'patch.py:{node.lineno} 在 run 内新建 Triton 内核有显卡录制失效风险。'
                              '请把导入和内核定义移到模块顶层复用，保留录制和原计时。')


# 只收集固定规则生成的提示，不在错误清单里拼接草稿、文件路径或异常栈。
def _plan_errors(text, run, work, site, priority, errors):
    from api.dev_candidate import kernel_rows, signature
    try:
        plan = json.loads(text)
    except (ValueError, RecursionError):
        plan = None
    if not isinstance(plan, dict):
        errors.append('plan.json 必须是有效的 JSON 对象。')
        return {}
    if set(plan) & {'waivers', 'type_checks', 'passed', 'speedup', 'pins', 'score'}:
        errors.append('plan.json 不能填写验收结论、实测分数、豁免或文件指纹。')
    if priority.get('mode') == 'explore' and plan.get('knowledge'):
        errors.append('plan.json 当前未选中可引用的知识条目，不能填写 knowledge。')
    if plan.get('development_type') not in ('dispatch', 'modify_kernel', 'new_kernel'):
        errors.append('plan.json development_type 须为 dispatch、modify_kernel 或 new_kernel。')
    if priority.get('mode') != 'explore':
        use = plan.get('knowledge')
        if not (isinstance(use, dict) and use.get('id') == priority['id']
                and isinstance(use.get('reason'), str) and use['reason'].strip()):
            errors.append('plan.json knowledge 须说明实际采用的知识条目 id 及依据 reason。')
    reason = plan.get('type_reason')
    if not isinstance(reason, str) or not 8 <= len(reason.strip()) <= 8192:
        errors.append('plan.json type_reason 需要 8 至 8192 字的依据。')
    def dim(n):
        return type(n) is int and 0 < n <= 1048576
    if not all(dim(plan.get(k)) for k in ('n','k')):
        errors.append('plan.json 必须有小写正整数 n、k，最大 1048576。CASE_METADATA 用大写 N、K。')
    sizes = plan.get('m_values')
    if not (isinstance(sizes, list) and 1 <= len(sizes) <= 64 and all(map(dim, sizes))
            and sorted(set(sizes)) == sizes):
        errors.append('plan.json m_values 须为 1 至 64 个去重升序的正整数，最大 1048576。')

    # 行号只对照已冻结的本轮解码表，缺少表格不归责于草稿。
    idx = plan.get('kernel_lines')
    rows = kernel_rows(_file(run/'S2/kernels.csv'))
    if not (isinstance(idx, list) and 1 <= len(idx) <= 64 and all(type(i) is int and i in rows for i in idx)):
        errors.append('plan.json kernel_lines 必须引用本轮解码阶段的真实行号，限 1 至 64 项。')
    else:
        sigs = {tuple(signature(rows[i])) for i in idx}
        share = sum(float(row['pct_all_gpu']) for row in rows.values() if tuple(signature(row)) in sigs)/100
        if not 0 < share <= 1 or share < site['gates']['hit_gain_bound_min']:
            errors.append('plan.json kernel_lines 所选签名不足以达到本轮最低收益上界。')
    refs = plan.get('source_lines')
    if not isinstance(refs, list) or not 1 <= len(refs) <= 6:
        errors.append('plan.json source_lines 须提供 1 至 6 处真实源码定位。')
        return plan
    # 只有清单内的文件可以读取。已列出但实际缺失或重定向，停止并保留此稿。
    tracked = set(_file(work/'context/files.txt', 1024*1024).read_text(encoding='utf8').splitlines())
    _require(tracked and all(re.fullmatch(r'context/srt/(?:(?:layers|models)/(?:[\w-]+/)*[\w-]+|environ)\.py', f)
                             for f in tracked), '源码清单缺失或异常，保留原稿。')
    for i, ref in enumerate(refs):
        where = f'plan.json source_lines[{i}]'
        name = ref.get('file') if isinstance(ref, dict) else None
        if not isinstance(name, str) or 'context/'+name not in tracked:
            errors.append(where + ' 只能引用本轮 files.txt 列出的 srt 源码。')
            continue
        path = _file(work/'context'/name, 1024*1024)
        first, last = ref.get('start'), ref.get('end')
        if not (type(first) is type(last) is int and 1 <= first <= last and last-first < 80
                and last <= len(path.read_text(encoding='utf8').splitlines())):
            errors.append(where + ' 引用行号越界或超过 80 行。')
    return plan


# 只核对静态可确定的直接调用。遇到重绑定、装饰器或参数展开，留给实际验证。
def _call_errors(patch, functions, errors):
    import inspect
    defs = {n.name: n for n in patch.body if isinstance(n, ast.FunctionDef)}
    # 模块内局部变量不能当成 patch 对外可调用的函数。只匹配当前函数中无歧义的显式导入。
    def scope(body):
        stack = list(reversed(body))
        while stack:
            node = stack.pop()
            yield node
            if not isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef, ast.Lambda)):
                stack.extend(reversed(list(ast.iter_child_nodes(node))))

    def bound(nodes):
        from collections import Counter
        names = Counter()
        for node in nodes:
            if isinstance(node, (ast.ClassDef, ast.FunctionDef, ast.AsyncFunctionDef)):
                names[node.name] += 1
            elif isinstance(node, ast.Name) and isinstance(node.ctx, (ast.Store, ast.Del)):
                names[node.id] += 1
            elif isinstance(node, ast.alias):
                names[node.asname or node.name.split('.')[0]] += 1
        return names

    bindings = bound(scope(patch.body))
    if '__getattr__' in bindings or '*' in bindings:
        return
    for fn in functions:
        imports = {}
        for stmt in fn.body:
            if isinstance(stmt, ast.Import):
                imports.update({a.asname or 'patch':None for a in stmt.names if a.name == 'patch'})
            elif isinstance(stmt, ast.ImportFrom) and stmt.module == 'patch' and not stmt.level:
                imports.update({a.asname or a.name:a.name for a in stmt.names})
        if not imports:
            continue
        local = bound(scope(fn.body))
        for arg in ast.walk(fn.args):
            if isinstance(arg, ast.arg):
                local[arg.arg] += 1
        for node in scope(fn.body):
            if not isinstance(node, ast.Call):
                continue
            call = node.func
            if isinstance(call, ast.Attribute) and isinstance(call.value, ast.Name):
                alias = call.value.id
                if alias not in imports or imports[alias] is not None:
                    continue
                name = call.attr
            elif isinstance(call, ast.Name) and imports.get(call.id):
                alias, name = call.id, imports[call.id]
            else:
                continue
            if local[alias] != 1:
                continue

            loc = f'functions.py:{node.lineno} {fn.name} '
            if name not in bindings:
                errors.append(loc + '调用的函数在 patch.py 中未定义，请核对函数名。')
                continue
            target = defs.get(name)
            if (not target or bindings[name] != 1 or target.decorator_list
                    or any(isinstance(v, ast.Starred) for v in node.args) or any(k.arg is None for k in node.keywords)):
                continue
            # 仅用语法树里的形参模拟 Python 参数绑定，不求值默认表达式，也不执行草稿。
            p, args = inspect.Parameter, target.args
            positional = args.posonlyargs + args.args
            params = [p(a.arg, p.POSITIONAL_ONLY if a in args.posonlyargs else p.POSITIONAL_OR_KEYWORD,
                        default=p.empty if i < len(positional)-len(args.defaults) else None)
                      for i,a in enumerate(positional)]
            if args.vararg:
                params.append(p(args.vararg.arg, p.VAR_POSITIONAL))
            params.extend(p(a.arg, p.KEYWORD_ONLY, default=p.empty if d is None else None)
                          for a,d in zip(args.kwonlyargs, args.kw_defaults))
            if args.kwarg:
                params.append(p(args.kwarg.arg, p.VAR_KEYWORD))
            try:
                inspect.Signature(params).bind(*node.args, **{k.arg:None for k in node.keywords})
            except TypeError:
                errors.append(loc + f'调用参数与 patch.py:{target.lineno} 的函数定义不符。')


# 逐文件调用原引擎的安全检查。某一文件语法不通时，继续检查其余文件。
def _module(text, name, errors):
    from api.dev_candidate import check_module
    try:
        tree = check_module(text, name)
    except SyntaxError as exc:
        # Older pinned engines raise SyntaxError rather than a located ValueError.
        errors.append(f'{name}:{exc.lineno or 1} 语法错误，请检查第 {exc.offset or 1} 列附近')
        return None
    except RecursionError:
        errors.append(name + ' 结构嵌套过深，无法完成静态检查。')
        return None
    except ValueError as error:
        lines = str(error).splitlines()
        if not lines or not all(re.fullmatch(re.escape(name)+r':[1-9]\d* .+', s) for s in lines):
            errors.append(name + ' 无法完成静态解析。')
            return None
        errors.extend(_feedback(s) for s in lines)
        if any('语法错误' in s for s in lines):
            return None
        # 安全检查已拒绝的文件仍可解析结构，只在内存中查看语法树。
        tree = ast.parse(text, name)
    _check_access(tree, name, errors)
    return tree


def _patch_errors(tree, text, plan, checks, errors):
    from api.dev_candidate import records_dispatch
    try:
        checks['check_dev_type'](text, plan.get('development_type'))
    except ValueError:
        errors.append('plan.json development_type 与 patch.py 的 Triton 内核不符，不能填 dispatch。')
    flags = [n.value for n in tree.body if isinstance(n, ast.Assign)
             and any(isinstance(t, ast.Name) and t.id == 'FLAG' for t in n.targets)]
    if len(flags) != 1 or not isinstance(flags[0], ast.Constant) or flags[0].value != 'CAND_DRAFT':
        errors.append('patch.py 须定义唯一的 FLAG = "CAND_DRAFT"。')
    if not any(isinstance(n, ast.FunctionDef) and n.name == 'apply' and len(n.args.args) == 1 for n in tree.body):
        errors.append('patch.py 缺少 apply(log)。')
    if 'os.getenv' not in text and 'os.environ' not in text:
        errors.append('patch.py 缺少补丁开关检查。')
    if not records_dispatch(tree):
        errors.append('patch.py 须用 apply(log) 的回调记录每次命中及未命中的 hit/M/N/K。')
    _jit_errors(tree, errors)


# 分别检查测试文件的结构、形状、权重和函数，不依赖方案的其他字段都正确。
def _function_errors(tree, text, plan, model, errors):
    from api.dev_candidate import FUNCTIONS
    functions, seen, meta = {}, set(), {}
    for n in tree.body:
        loc = f'functions.py:{n.lineno} '
        if isinstance(n, ast.FunctionDef) and n.name in FUNCTIONS and not n.decorator_list:
            key = n.name
            functions[key] = n
        elif (isinstance(n, ast.Assign) and len(n.targets) == 1
              and isinstance(n.targets[0], ast.Name) and n.targets[0].id == 'CASE_METADATA'):
            key = 'CASE_METADATA'
            try:
                value = ast.literal_eval(n.value)
            except (ValueError, TypeError, RecursionError, OverflowError):
                value = None
            if not isinstance(value, dict):
                errors.append(loc + 'CASE_METADATA 必须是字典字面量。')
            else:
                meta = value
                if any(key not in meta or (type(plan.get(key.lower())) is int and meta[key] != plan[key.lower()])
                       for key in ('N','K')):
                    errors.append(loc + 'CASE_METADATA 的 N、K 必须与方案一致。')
                src = meta.get('source')
                if not (isinstance(src, dict) and src.get('kind') == 'real_model'
                        and src.get('weights') == 'checkpoint' and src.get('checkpoint') == Path(model['path']).name
                        and isinstance(src.get('layer'), str) and src['layer'].strip()):
                    errors.append(loc + 'source 须指定真实模型名 checkpoint、真实层 layer、real_model 和 checkpoint 权重。')
                for field in ('id','dtype','weight_dtype','quant_method'):
                    if not isinstance(meta.get(field), str) or not meta[field].strip():
                        errors.append(loc + 'CASE_METADATA 缺少有效的 ' + field + '。')
                if meta.get('reference_kind') not in ('fp64','fp32','dequant_fp64','dequant_fp64+unquantized',
                                                       'bitwise','fp64_long'):
                    errors.append(loc + 'reference_kind 缺少适用的高精度参考。')
        else:
            errors.append(loc + '顶层只填写 CASE_METADATA 和五个函数，导入放函数内。')
            continue
        if key in seen:
            errors.append(loc + key + ' 重复定义。')
        seen.add(key)
    for key in ('CASE_METADATA', *FUNCTIONS):
        if key not in seen:
            errors.append('functions.py 缺少 ' + key + '。')
    if 'NotImplementedError' in text:
        errors.append('functions.py 须实现测试函数，不能保留 NotImplementedError。')
    if 'make_inputs' in functions:
        nodes = list(ast.walk(functions['make_inputs']))
        if not any(isinstance(n, ast.Constant) and n.value == 'PAA_DEV_MODEL_DIR' for n in nodes):
            errors.append('functions.py make_inputs 必须读取 PAA_DEV_MODEL_DIR。')
        if not (any((isinstance(n, ast.ImportFrom) and (n.module or '').startswith('safetensors')) or
                    (isinstance(n, ast.Import) and any(a.name.startswith('safetensors') for a in n.names))
                    for n in nodes) and any(isinstance(n, ast.Call) and
                    getattr(n.func, 'attr', getattr(n.func, 'id', '')) in ('safe_open','load_file') for n in nodes)):
            errors.append('functions.py make_inputs 必须用 safetensors 加载真实权重。')
    for name in ('candidate','candidate_off'):
        if name in functions and not any(isinstance(n, ast.Import) and any(a.name == 'patch' for a in n.names)
                or isinstance(n, ast.ImportFrom) and n.module == 'patch' for n in ast.walk(functions[name])):
            errors.append('functions.py ' + name + ' 必须导入并调用实际补丁。')
    return meta, functions.values()


# 用完整的静态诊断反馈，不把普通异常、程序日志或显卡回执混进来。
def _preflight(drafts, run, work, site, priority, checks):
    errors = []
    for name,text in drafts.items():
        if _sensitive(text) or (name.endswith('.py') and any(
                re.match(r'^\s*#.*coding[:=]', line) for line in text.splitlines()[:2])):
            errors.append(name + ' 不能包含系统路径、凭据、网络地址或自定义源码编码。')
    plan = _plan_errors(drafts['plan.json'], run, work, site, priority, errors)
    patch = _module(drafts['patch.py'], 'patch.py', errors)
    functions = _module(drafts['functions.py'], 'functions.py', errors)
    if patch is not None:
        _patch_errors(patch, drafts['patch.py'], plan, checks, errors)
    if functions is not None:
        meta, defs = _function_errors(functions, drafts['functions.py'], plan, site['stack']['model'], errors)
        if patch is not None:
            _call_errors(patch, defs, errors)
    if errors:
        raise _InvalidDraft(_error_list(errors))
    return meta


def _error_list(errors):
    # 普通清单逐条保留。超长重复错误按相同规则合并行号，极端输入按整条提示限量。
    lines = list(dict.fromkeys(errors))
    text = '\n'.join(lines)
    if len(text.encode()) <= _LIMIT:
        return text
    groups = {}
    for line in lines:
        match = re.fullmatch(r'((?:patch|functions)\.py):(\d+) (.+)', line)
        if match:
            groups.setdefault((match[1],match[3]), []).append(match[2])
        else:
            groups.setdefault(('',line), [])
    result, size = [], 0
    for (name,reason), locations in groups.items():
        prefix = name + ':' + ','.join(locations) + ' ' if locations else ''
        row = prefix + reason
        if size + len(row.encode()) > _LIMIT - 128:
            row = f'{name} 共 {len(locations)} 处，行号过多，仅列首处 {locations[0]}。' + reason if locations else reason
        size += len(row.encode()) + 1
        if size > _LIMIT - 128:
            result.append('诊断过多，未列全，请先修复以上问题。')
            break
        result.append(row)
    return '\n'.join(result)


def _build(run, driver, work, state, priority, fingerprint, drafts):
    from api import development
    from api.dev_candidate import build_package, digest, dump, sha
    from api.dev_s4 import DEV_CHECKS
    site, source, frozen, _, _ = state
    draft, target = work / 'draft', work / 'package'
    draft.mkdir()
    template = driver.parents[1] / 'templates/candidate/micro.py'
    try:
        _valid_drafts(drafts)
    except ValueError as exc:
        raise _InvalidDraft(str(exc)) from exc
    # 模板缺失或接口损坏是环境故障，不应浪费下一轮草稿。
    try:
        body = _file(template).read_text(encoding='utf8')
        from api.dev_candidate import FUNCTIONS
        tree = ast.parse(body, 'micro.py')
        compile(tree, 'micro.py', 'exec')
        names = {n.name for n in tree.body if isinstance(n, ast.FunctionDef)}
        names.update(n.targets[0].id for n in tree.body if isinstance(n, ast.Assign)
                     and isinstance(n.targets[0], ast.Name))
        _require({'CASE_METADATA', *FUNCTIONS} <= names, '驱动模板接口不一致，保留原稿。')
    except (OSError, SyntaxError, ValueError, RecursionError) as exc:
        raise _Conflict('测试模板无法读取或解析，保留原稿。') from exc
    checks = {}
    exec(DEV_CHECKS, checks)
    meta = _preflight(drafts, run, work, site, priority, checks)
    for name in _DRAFT:
        (draft / name).write_text(drafts[name], encoding='utf-8')
    try:
        # 原引擎继续独立检查并生成真实候选，禁止用预检直接放行。
        cid, spec = build_package(run, work, target, frozen, template, priority=priority, source=source)
    except OSError as exc:
        raise _Conflict('打包材料读写失败，保留原稿。') from exc
    except ValueError as exc:
        if str(exc) == '驱动模板接口不一致':
            raise _Conflict('驱动模板接口不一致，保留原稿。') from exc
        raise _InvalidDraft(_diagnostics(exc)) from exc
    # build_package 按目录枚举顺序生成 pins；不同临时目录中的清单必须逐字节一致。
    spec['pins'] = dict(sorted(spec['pins'].items()))
    dump(target / 'manifest.json', spec)
    development.verify_choice(priority, driver)
    checks['verify_kb_source'](run, driver, spec)
    selected = dict(id=cid, manifest_sha256=sha(target / 'manifest.json'), pins=spec['pins'])
    approval = digest([fingerprint, selected, drafts])
    return selected, approval, spec, meta


def _performance(run, driver, trial, package, site, spec, meta):
    from api.dev_candidate import read, sha
    from api.dev_s4 import DEV_WORKER
    from api.paa_s4 import S4_COMMON
    ns = dict(driver=driver, cand=trial, N=spec['n'], K=spec['k'], M_VALUES=spec['m_values'], read=read, sha=sha)
    exec(S4_COMMON + DEV_WORKER, ns)
    files = {}
    for name in ('micro.py', 'patch.py', 'probe.json', 'probe.json.freeze.json', 'micro.json', 'micro.json.freeze.json'):
        files[name] = sha(_file(trial / name, 16 * 1024 * 1024))
    for name in ('micro.py', 'patch.py'):
        _require(files[name] == spec['pins'][spec['study'] + '/' + name], '实测脚本与批准的候选不符。')
    for name in ('probe.json', 'micro.json'):
        result = ns['validate_dev_micro'](site, trial / name)
        _require(result['metadata'] == meta and result['environment']['device'] == 'cuda:0'
                 and result['environment']['cuda'] and result['environment']['gpu'], '实测层或 CUDA 设备证据不符。')
    rows = ns['matched_kernel_rows'](run / 'S2/kernels.csv', package / 'signature-map.json', spec)
    share = sum(row['pct_gpu'] for row in rows) / 100
    _require(0 < share <= 1, '签名归属与本轮 S2 不符。')
    # 与 S4 相同：所有声明形状中最小的冷缓存加速比。这里只能给出命中率为 100% 的上界。
    slowest = min(result['rows'], key=lambda row: row['timing']['cold']['speedup'])
    speedup = slowest['timing']['cold']['speedup']
    bound = share * (1 - 1 / speedup)
    minimum = site['gates']['hit_gain_bound_min']
    feedback = (f"M={slowest['M']}，最低冷缓存加速比 {speedup:.4f} 倍，"
                f'全命中收益上界 {bound:.4%}，门槛 {minimum:.4%}。')
    return files, dict(passed=speedup > 1 and bound >= minimum, feedback=feedback)


def _layer_shards(folder, layer):
    # 预检已经用原版 check_weights 核对过全部分片头；这里把所声明层绑定到确切的真实分片。
    index = folder / 'model.safetensors.index.json'
    if index.exists():
        weights = json.loads(_file(index).read_bytes())['weight_map']
    else:
        path = folder / 'model.safetensors'
        with path.open('rb') as stream:
            size = int.from_bytes(stream.read(8), 'little')
            _require(0 < size <= min(100_000_000, path.stat().st_size - 8), '模型分片头发生变化。')
            weights = dict.fromkeys(json.loads(stream.read(size)), path.name)
    return {name for key, name in weights.items() if key != '__metadata__' and
            (key == layer or key.startswith(layer + '.')) and Path(name).name == name and name.endswith('.safetensors')}


def _timed_run(command, env, trial, shards):
    # 独立观测完整计时期间的分片打开事件，排除只声明真实权重、实际却完全不读权重的适配器。
    # 在预检结束后才开始监听，避免把驱动读取分片头误算为候选读取。
    import ctypes
    from api import development, dev_probe
    lib = ctypes.CDLL(None)
    opened = 0x20  # Linux IN_OPEN
    fd = lib.inotify_init1(os.O_CLOEXEC | os.O_NONBLOCK)
    _require(fd >= 0, '无法监听模型分片的访问，请检查 Linux inotify 配额。')
    try:
        for path in shards:
            _require(lib.inotify_add_watch(fd, os.fsencode(path), opened) >= 0, '无法核验真实层权重访问。')
        with (trial / 'micro.log').open('xb') as log:
            process = development.run_child(command, env=env, cwd=trial, stdout=log, stderr=log,
                                            timeout=dev_probe.PROBE_TIMEOUT_SECONDS)
        try:
            event = os.read(fd, 4096)
        except BlockingIOError:
            event = b''
        return process, bool(int.from_bytes(event[4:8], sys.byteorder) & opened)
    finally:
        os.close(fd)


class _ProbeTimeout(Exception):
    """Only a GPU child whose process group has already been stopped and waited for."""


def _capture_failure(path):
    # 只识别驱动已退出时的固定错误，不回传日志、路径、地址或草稿内容。
    if not path.is_file() or path.is_symlink() or path.stat().st_size > 16 * 1024 * 1024:
        return None
    with _file(path).open('rb') as log:
        log.seek(max(0, path.stat().st_size - 16384))
        tail = log.read().decode('utf-8', errors='replace').strip()
    if any(word in tail.lower() for word in ('out of memory', 'busy', 'locked', 'timeout', 'killed')):
        return None
    if ('CompiledKernel.__del__' in tail and
            'RuntimeError: Triton Error [CUDA]: operation not permitted when stream is capturing' in tail and
            tail.endswith('micro.py: CUDA error: operation failed due to a previous error during capture')):
        return ('显卡录制失败：Triton 在 CUDA Graph 录制期间尝试卸载内核。'
                '若在 run 内定义了 @triton.jit，请移至 patch.py 模块顶层并复用，禁止关闭录制或改变计时。')
    return None


def _probe(run, driver, trial, package, site, spec, meta, runner):
    from api import dev_probe
    from api.dev_candidate import read, sha
    from api.dev_s4 import DEV_WORKER
    from api.opencode_stage import StageReviewError
    # _state rejects remote_env. Supply the same PATH to both child processes
    # without changing the controller's environment or the frozen site.
    path = runner['_inference_path'](site['python'])
    try:
        failure = dev_probe.measure(run, driver, dict(site, remote_env={'PATH': path}), package, spec, trial)
    except StageReviewError as exc:
        if isinstance(exc.__cause__, subprocess.TimeoutExpired) and exc.__cause__.timeout == dev_probe.PROBE_TIMEOUT_SECONDS:
            raise _ProbeTimeout from exc
        raise
    if failure:
        # 预检有明确的录制报错时保留原因，其他反馈照旧。
        return _capture_failure(trial / 'probe.log') or _feedback(failure)
    folder = Path(site['stack']['model']['path'])
    shards = _layer_shards(folder, meta['source']['layer'])
    if not shards:
        return 'CASE_METADATA.source.layer 必须是本轮权重索引中的完整层名或张量名。'
    for name in ('patch.py', 'micro.py'):
        _require(sha(_file(trial / name)) == spec['pins'][spec['study'] + '/' + name], '预检后候选脚本发生变化。')
    _require({p.name for p in trial.iterdir()} == {'patch.py', 'micro.py', 'probe.log', 'probe.json', 'probe.json.freeze.json'},
             '开发预检目录包含未预期的文件。')
    # 一轮预检只排查数值和调用错误，不能作为性能结论。重用驱动的锁、计时器与校验器。
    ns = dict(os=os)
    exec(DEV_WORKER, ns)
    env = ns['dev_environment'](site)
    env.update(PATH=path, PAA_DEV_MODEL_DIR=site['stack']['model']['path'],
               PYTHONPATH=os.pathsep.join((str(driver.parent), site['sglang']['pythonpath'])))
    result = trial / 'micro.json'
    command = [sys.executable, str(driver.with_name('gpu_lock.py')), 'run', '--gpus', site['gpus'], '--no-wait', '--',
               site['python'], str(trial / 'micro.py'), str(result), '--scanner', str(driver.with_name('shape_scan.py')),
               '--m-values', *map(str, spec['m_values']), '--ref-err-ratio', str(site['gates']['ref_err_ratio']),
               '--rounds', '7', '--reps', '16', '--warmup', '5']
    try:
        process, accessed = _timed_run(command, env, trial, (folder / name for name in shards))
    except subprocess.TimeoutExpired as exc:
        raise _ProbeTimeout from exc
    # 只把已退出、已读到真实权重、明确录制失败且无结果的本次测量判为失败。
    # 超时、失联、显卡锁冲突、证据异常等仍按原逻辑停住，不重试。
    if process.returncode == 1 and accessed and not os.path.lexists(result):
        failure = _capture_failure(trial / 'micro.log')
        if failure:
            return failure
    if process.returncode == 2 and result.is_file() and not result.is_symlink():
        data = read(_file(result, 16 * 1024 * 1024))
        if data['reference']['passed'] is False or data['switch_off']['passed'] is False:
            return _feedback(dev_probe.probe_feedback(result, ''))
    _require(not process.returncode, '完整微基准未正常完成，请检查 GPU、锁和驱动日志。')
    if not accessed:
        return '未观测到微基准读取声明层对应的真实权重分片，请检查 make_inputs 和层名。'
    return None


def _publish(run, package, cid, spec, original, work):
    from api import development
    if development.read(run / 'state.json').get('candidate_policy') == 'research_only':
        # 仅归档已经通过独立实测的这一版。AGH 的开发轮数与上游每个发布会话的包序号无关。
        folder = run / 'S3/development'
        _require(folder.resolve() == folder, '开发记录不可重定向。')
        session = folder / str(time.time_ns())
        session.mkdir(mode=0o700, parents=True)
        target = session / '1/package'
        shutil.copytree(package, target)
        package = target
    development.publish(run, package, cid, spec, original, work)


def _operation(req, run, driver, runner, work):
    from api import development
    from api.dev_candidate import read
    from api.paa_s4 import S4_COMMON
    action = req['action']
    verify = action == 'verify'
    chosen = req['selected']['id'] if verify else None
    if verify:
        _require(re.fullmatch(r'DEV_[A-F0-9]{16}', chosen), '开发候选编号不符。')
    records = run / '.agh-development'
    _require(records.resolve() == records, '开发回执目录不可重定向。')
    if action == 'capture':
        return _capture(req, run, driver, runner, records)
    if action == 'demand':
        return _demand(req, run, driver, runner, work)
    with development.guarded(run):
        state = _state(run, driver, runner, chosen)
        site, _, _, original, _ = state
        fingerprint, priority, files, eligible = _context(work, run, driver, state, action == 'collect')
        if action == 'collect':
            return dict(fingerprint=fingerprint, files=files, allow_capture=eligible)
        _require(req['fingerprint'] == fingerprint, '开发证据已变化，必须重新分析并授权。')
        drafts, expected = req['drafts'], req.get('expected_hash')
        selected, approval, spec, meta = _build(run, driver, work, state, priority, fingerprint, drafts)
        cid, package = selected['id'], work / 'package'
        if action == 'stage':
            return dict(cid=cid, hash=approval)
        _require(approval == expected, '开发证据或可执行代码与授权指纹不符。')
        trial = records / cid
        _require(trial.resolve() == trial, '实测目录不可重定向。')
        receipt_file = trial / 'receipt.json'
        if verify:
            _require(selected == req['selected'], '复核版本与已测候选不一致。')
            for name in (*selected['pins'], spec['study'] + '/manifest.json'):
                _file(run / name, 4 * 1024 * 1024)
            checks = {}
            exec(S4_COMMON, checks)
            published = checks['s4_spec'](run, cid)
            _require(published.pop('manifest_sha256') == selected['manifest_sha256']
                     and published.pop('manifest_path') == spec['study'] + '/manifest.json' and published == spec,
                     '发布清单与实测版本不一致。')
        if action in ('publish', 'verify') or receipt_file.exists():
            receipt = read(_file(receipt_file, _LIMIT))
            proof, outcome = _performance(run, driver, trial, package, site, spec, meta)
            _require(outcome['passed'] and receipt == dict(fingerprint=fingerprint, hash=approval,
                     selected=selected, proof=proof), '开发实测回执与授权版本不符。')
            if verify:
                return True
            if action == 'measure':
                return outcome
        else:
            _require(action == 'measure', '只支持已批准的开发实测。')
            records.mkdir(mode=0o700, exist_ok=True)
            trial.mkdir(mode=0o700)
    if action == 'publish':
        # publish 内部重新取控制锁和推进锁，重新检查原始指纹并原子安装，绝不自行登记 S3。
        _publish(run, package, cid, spec, original, work)
        return cid
    saved = False
    try:
        failure = _probe(run, driver, trial, package, site, spec, meta, runner)
        with development.guarded(run):
            _require(_state(run, driver, runner)[-1] == state[-1], '开发实测期间冻结输入发生变化。')
            development.verify_choice(priority, driver)
            if failure:
                return dict(passed=False, feedback=failure)
            proof, outcome = _performance(run, driver, trial, package, site, spec, meta)
            if outcome['passed']:
                with receipt_file.open('x', encoding='utf-8') as stream:
                    json.dump(dict(fingerprint=fingerprint, hash=approval, selected=selected, proof=proof), stream)
                saved = True
            return outcome
    except _ProbeTimeout:
        # A stopped child is not a failed accuracy check. Keep immutable input
        # and logs separate from the successful-receipt namespace.
        archived = records / f'{cid}-timeout-{time.time_ns()}'
        trial.rename(archived)
        saved = True
        shutil.copytree(package, archived / 'package')
        return dict(status='probe_timeout', cid=cid, hash=approval, fingerprint=fingerprint)
    finally:
        if not saved:
            shutil.rmtree(trial)


def _remote(req, dev_env):
    import fcntl
    _require(re.fullmatch(_RUN, req['run_id']), '实验编号无效。')
    driver, root = Path(req['driver']), Path(req['root'])
    engine = driver.parents[3]
    _require(driver == engine / 'drivers/source-override-code/bin/run.py' and driver.resolve() == driver
             and root.resolve() == root and Path(sys.executable) == Path(req['python']), '远端部署路径异常。')
    run = root / req['run_id']
    _require(run.resolve() == run and run.is_dir() and run.stat().st_uid == os.getuid(), '实验不存在或已被重定向。')
    for name in ('.api-control.lock', '.drive.lock'):
        if os.path.lexists(run / name):
            _file(run / name)
    sys.path.insert(0, str(engine))
    runner = runpy.run_path(str(_file(engine.parent / 'runner.py', 1024 * 1024)))
    from api.opencode_stage import StageReviewError
    if req['action'] in ('capture', 'demand', 'measure'):
        from api import dev_s4
        # 旧引擎只过滤 Git 临时配置的 KEY，留下无效的 COUNT 和 VALUE。
        # 在 dev_probe 导入 DEV_WORKER 前，仅为本次 SSH 进程更新 dev_secret；
        # 自动/按需补采、预检和计时共用它，控制器仍保留完整的 Git 防护。
        if dev_s4.DEV_ENV != dev_env:
            dev_s4.DEV_WORKER += '\n' + dev_env
    # 独立的开发锁跨越 GPU 测量和 publish。测量时释放控制锁，暂停/删除后不再生成通过回执。
    fd = os.open(run, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        with tempfile.TemporaryDirectory(prefix='agh-paa-dev-') as tmp:
            work = Path(tmp).resolve()
            home = work / 'home'
            home.mkdir(mode=0o700)
            env = runner['_l3_env']()
            env.update(HOME=str(home), TMPDIR=str(home), GIT_NO_REPLACE_OBJECTS='1')
            os.environ.clear()
            os.environ.update(env)
            try:
                return _operation(req, run, driver, runner, work)
            except _InvalidDraft as exc:
                if req['action'] == 'stage':
                    raise
                raise _Conflict('草稿与已批准的候选不再一致。') from exc
            except (ValueError, StageReviewError) as exc:
                raise _Conflict(_feedback(exc)) from exc
    finally:
        os.close(fd)


def _stop(signum, frame):
    raise TimeoutError('开发操作已超时或中断。')


def _main(dev_env):
    request = json.load(sys.stdin)
    for sig in (signal.SIGALRM, signal.SIGHUP, signal.SIGTERM):
        signal.signal(sig, _stop)
    signal.alarm(request['seconds'])
    try:
        response = dict(status='ok', value=_remote(request, dev_env))
    except _InvalidDraft as error:
        response = dict(status='invalid', reason=str(error))
    except _Conflict as error:
        response = dict(status='conflict', reason=str(error))
    except BlockingIOError:
        response = dict(status='conflict', reason='已有开发或阶段操作正在执行。')
    except (TimeoutError, subprocess.TimeoutExpired):
        response = dict(status='unknown' if request['action'] == 'demand' else 'conflict', reason='开发操作已超时或中断。')
    except (OSError, KeyError, IndexError, TypeError, AttributeError, RuntimeError, subprocess.CalledProcessError):
        response = dict(status='unknown' if request['action'] == 'demand' else 'conflict',
                        reason='远端开发证据不完整或环境异常，请核对部署与实验状态。')
    print(json.dumps(response, ensure_ascii=False, allow_nan=False))
