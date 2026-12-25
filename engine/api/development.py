"""新增：同机 Linux 运行 OpenCode，草稿与实验隔离，审核前不启动服务。"""
from collections import Counter
from contextlib import contextmanager
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import re
import shutil
import signal
import subprocess
import sys
import threading
from tempfile import TemporaryDirectory
import time

from .dev_candidate import (DIMS, DRAFT_FILES, build_package, dump, evidence,
                            git, kernel_rows, read, require, sha)
from .opencode_stage import StageReviewError
from .kb_priority import choose, verify_choice  # 新增：先核对知识包，再进入开发。

ROOT = Path(__file__).resolve().parents[1]
ATTEMPTS = 3
AGENT_IDLE_SECONDS = 10 * 60  # 新增：只限制连续无进展时间。


def enabled():
    # 开发进程只操作同机独立的工作区，远程 SSH 模式维持原复核流程。
    return bool(sys.platform.startswith('linux') and not os.getenv('PAA_SSH_TARGET')
                and os.getenv('PAA_AUTO_DEVELOP', '1') == '1'
                and os.getenv('PAA_DRIVER') and os.getenv('PAA_RUNS_ROOT')
                and shutil.which(os.getenv('PAA_OPENCODE_BIN') or 'opencode'))


def note(value):
    text = re.sub(r'(?i)(?:sk-|ghp_|bearer\s+|(?:api[_-]?key|token|password)[=: ]+)\S+', '[已隐藏]', str(value))
    return re.sub(r'(?:/[a-zA-Z0-9_.-]+){3,}', '[本地路径]', text)[:480]


def progress(run, status, step, attempt, reason='', cid=None, files=()):
    folder = run/'S3/development'
    listing = dict(status=status, step=step, attempt=attempt, max_attempts=ATTEMPTS,
                   candidate=cid, files=list(files), reason=note(reason),
                   updated_at=datetime.now(timezone.utc).isoformat(timespec='seconds'))
    temp = folder/('progress-'+str(os.getpid())+'.tmp')
    dump(temp, listing)
    temp.replace(folder/'progress.json')
    with (folder/'events.jsonl').open('a',encoding='utf-8') as out:
        out.write(json.dumps(listing,ensure_ascii=False)+'\n')


def inputs(run, driver, context, site, source):
    # 仅复制这次冻结提交中已追踪的框架文件，不暴露 .git、权重、题库、配置和密钥目录。
    package = source/'python/sglang'
    index = []
    for name in git(source, 'ls-files', 'python/sglang/srt/layers', 'python/sglang/srt/models',
                    'python/sglang/srt/environ.py').splitlines():
        if not re.fullmatch(r'python/sglang/srt/[\w/-]+\.py',name):
            continue
        path = source/name
        if path.resolve() != path or path.stat().st_size > 1024*1024:
            continue
        rel = path.relative_to(package)
        (context/rel).parent.mkdir(parents=True,exist_ok=True)
        shutil.copyfile(path,context/rel)
        # 修改：清单给出工作区内可直接读取的路径，方案里的源码引用仍相对 context。
        index.append('context/' + rel.as_posix())
    require(index, '未找到可核验的框架源码')
    (context/'files.txt').write_text('\n'.join(index),encoding='utf-8')
    model = site['stack']['model']
    folder = Path(model['path'])
    config = read(folder/'config.json')
    text = config.get('text_config') or config
    quant = (config.get('quantization_config') or {}).get('quantized_layers',{})
    types = Counter((re.sub(r'^.*layers\.\d+\.','',key),v.get('quant_algo'))
                    for key,v in quant.items() if isinstance(v,dict))
    info = dict(model=folder.name, quant=model.get('quant'), gpu=site['stack']['gpu'].get('sm'),
                tp=len(str(site['gpus']).split(',')),
                layer_types=[[k,v,n] for (k,v),n in types.most_common(64)],
                config={k:text.get(k) for k in ('model_type','hidden_size','intermediate_size','num_attention_heads',
                                                'num_key_value_heads','head_dim','num_hidden_layers','dtype')})
    weights = folder/'model.safetensors.index.json'
    if weights.is_file() and not weights.is_symlink():
        entries = read(weights).get('weight_map',{})
        info['checkpoint_examples'] = {k:v for k,v in entries.items() if
            re.fullmatch(r'[\w.-]+',k) and re.fullmatch(r'[\w.-]+\.safetensors',v)
            and ('.layers.0.' in k or '.layers.3.' in k or 'lm_head' in k)}
    dump(context/'model.json',info)
    rows = kernel_rows(run/'S2/kernels.csv')
    top = sorted(rows,key=lambda n:-float(rows[n]['pct_all_gpu']))[:100]
    dump(context/'hotspots.json', [dict(line=i, name=rows[i]['name'][:256],
         **{k:rows[i].get(k) for k in (*DIMS,'batch_type','bs','count','pct_all_gpu','category')}) for i in top])
    bundle = run/'S3/api-screening'
    # 修改：先核对本轮资料，再写开发材料。只传外部参考，旧的私库内容不复制。
    priority = choose(run,driver,site,source)
    extra = read(bundle/'summary.json')['supplemental']
    public = {k:extra[k] for k in ('source','catalog_sha256','catalog_size','network')}
    dump(context/'knowledge.json',dict(supplemental=public))
    dump(context/'priority.json',priority)
    shutil.copyfile(driver.parent.parent/'templates/candidate/patch.py',context/'patch-template.py')
    return priority


def agent_environment():
    e = {k:v for k,v in os.environ.items() if k in (
        'PATH','LANG','HOME','SSL_CERT_FILE','DEEPSEEK_API_KEY','HTTPS_PROXY','NO_PROXY'
    ) or k.startswith(('XDG_', 'OPENCODE_DISABLE_'))}
    e.update(CUDA_VISIBLE_DEVICES='',OPENCODE_DISABLE_AUTOUPDATE='true',OPENCODE_DISABLE_MODELS_FETCH='true',
             OPENCODE_DISABLE_CLAUDE_CODE='true',OPENCODE_DISABLE_EXTERNAL_SKILLS='true')
    return e


def draft_versions(workspace):
    # 新增：忽略单纯刷新时间戳、重复写入和已有的上一版草稿。
    versions = set()
    # 新增：明确申请补采也是有效的开发进展。
    for name in (*DRAFT_FILES, 'hold.json', 'capture.json'):
        path = workspace/'draft'/name
        try:
            if path.is_file() and path.resolve() == path and 0 < path.stat().st_size <= 65536:
                versions.add((name, sha(path)))
        except FileNotFoundError:
            continue  # 原子替换期间暂时不存在，下一次再看。
    return versions


def wait_for_agent(child, workspace, idle_timeout):
    """新增：第一次读到新资料或草稿内容有变化才续时，不限制单次开发总耗时。"""
    seen = draft_versions(workspace)
    cursor = 0
    deadline = time.monotonic() + idle_timeout
    while True:
        try:
            return child.communicate(timeout=min(5, max(0, deadline - time.monotonic())))
        except subprocess.TimeoutExpired as exc:
            # Linux 的超时输出是累计字节串。只看新增完整行，最终仍由 run_agent 校验整个会话。
            output = exc.output or b''
            end = output.rfind(b'\n', cursor) + 1
            changes = draft_versions(workspace)
            for line in output[cursor:end].splitlines():
                if not line.strip():
                    continue
                event = json.loads(line)
                part = event.get('part', {})
                state = part.get('state', {})
                if (event.get('type') != 'tool_use' or part.get('tool') != 'read'
                        or state.get('status') != 'completed'):
                    continue
                args = state.get('input', {})
                name = args.get('path') or args.get('filePath')
                if isinstance(name, str):
                    path = (workspace/name).resolve()
                    offset = args.get('offset', 1)
                    if (type(offset) is int and offset >= 0
                            and any(root in path.parents for root in (workspace/'context', workspace/'draft'))
                            and path.is_file()):
                        changes.add((path, offset))
            cursor = max(cursor, end)
            if changes - seen:
                seen.update(changes)
                deadline = time.monotonic() + idle_timeout
            elif time.monotonic() >= deadline:
                raise


def run_child(command, *, timeout, idle_timeout=None, **options):
    """新增：开发进程单独成组，超时或推进器收到暂停信号时一并清理。"""
    managed = (sys.platform.startswith('linux') and os.getenv('PAA_AUTO_RUN_ID')
               and threading.current_thread() is threading.main_thread())
    def stop(signum, frame):
        raise SystemExit(128 + signum)
    if managed:
        previous = signal.signal(signal.SIGTERM, stop)
    try:
        with subprocess.Popen(command, start_new_session=True, stdin=subprocess.DEVNULL, **options) as child:
            try:
                # 修改：只有 AI 开发启用进展监测。补采与 GPU 测试保留各自的计时规则。
                if idle_timeout is None:
                    out, err = child.communicate(timeout=timeout)
                else:
                    out, err = wait_for_agent(child, options['cwd'], idle_timeout)
            except BaseException:
                try:
                    os.killpg(child.pid, signal.SIGKILL)
                except ProcessLookupError:
                    pass
                child.wait()
                raise
            return subprocess.CompletedProcess(command, child.returncode, out, err)
    finally:
        if managed:
            signal.signal(signal.SIGTERM, previous)


def run_agent(workspace, cli):
    command = [cli,'run','--standalone','--agent','paa-dev','-m','deepseek/deepseek-flash',
               '--format','json','请读取 context/task.md，按要求完成本轮任务并写入 draft。']
    try:
        result = run_child(command, cwd=workspace, env=agent_environment(),
                           stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, encoding='utf-8',
                           timeout=None, idle_timeout=AGENT_IDLE_SECONDS)
    except subprocess.TimeoutExpired as ex:
        # 修改：中断时保留草稿，不把未完成的会话作为校验失败。
        raise StageReviewError(f'AI 连续 {AGENT_IDLE_SECONDS // 60} 分钟未检测到新进展，已暂停并保留草稿') from ex
    if result.returncode:
        raise StageReviewError('开发 Agent 未正常退出，退出码 '+str(result.returncode))
    events = [json.loads(line) for line in result.stdout.splitlines() if line.strip()]
    if not events or events[-1].get('type')!='step_finish' or any(e.get('type')=='error' for e in events):
        raise StageReviewError('OpenCode 开发会话未正常完成，未提交任何候选')
    tools = [e['part']['tool'] for e in events if e.get('type')=='tool_use'
             and e['part'].get('state',{}).get('status')=='completed']
    require('read' in tools and any(x in tools for x in ('edit','write','apply_patch')),
            '没有成功读写文件的工具记录')
    # 新增：核对真正的文件工具记录，不能只凭模型说“已经查过”。
    reads = set()
    for event in events:
        part = event.get('part',{})
        state = part.get('state',{})
        if event.get('type')=='tool_use' and state.get('status')=='completed':
            if part.get('tool') in ('write','edit','apply_patch'):
                break
            if part.get('tool')=='read':
                args = state.get('input',{})
                path = args.get('path') or args.get('filePath')
                if isinstance(path,str):
                    reads.add((workspace/path).resolve())
    # 新增：有补采时，写补丁前同样要读完该轮逐层证据。
    if (workspace/'context/projections.json').exists():
        require((workspace/'context/projections.json').resolve() in reads, '未在写入前读取本轮补采资料')
    # 新增：每次带回新数据后，都要在继续写代码前真正读取结果。
    if (workspace/'context/captures.json').exists():
        require((workspace/'context/captures.json').resolve() in reads, '未在写入前读取按需补采结果')
    require(all((workspace/'context'/n).resolve() in reads for n in ('knowledge.json','priority.json')),
            '未在写入前读取本轮知识库和优先材料')
    return dict(Counter(tools),knowledge_read=True)


@contextmanager
def guarded(run):
    import fcntl
    with (run/'.api-control.lock').open('a') as control, (run/'.drive.lock').open('a') as lock:
        fcntl.flock(control, fcntl.LOCK_EX)
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        yield


def publish(run, target, cid, spec, fingerprint, workspace):
    from .dev_s4 import DEV_CHECKS
    ns = {}
    exec(DEV_CHECKS, ns)
    with guarded(run):
        _, source, _, current = evidence(run)
        require(current == fingerprint, '开发期间输入发生变化，拒绝发布')
        for ref in read(target/'implementation-evidence.json'):
            original = source/'python/sglang'/ref['file']
            require(sha(original)==sha(workspace/'context'/ref['file']), '引用的源码内容已变化')
        dest = run/spec['study']
        require(not dest.parent.is_symlink() and not dest.exists(), '候选不能覆盖或重定向')
        dest.parent.mkdir(exist_ok=True)
        with TemporaryDirectory(dir=run/'S3') as tmp:
            pending = Path(tmp)/cid
            shutil.copytree(target,pending)
            pending.rename(dest)
        try:
            ns['verify_dev_pool'](run,cid,spec)
        except Exception:
            dest.rename(target.parent/'rejected')
            raise


def development_dir(run_id):
    if not re.fullmatch(r'\d{8}-api-[0-9a-f]{24}',run_id):
        raise StageReviewError('仅支持 API 实验')
    run = Path(os.environ['PAA_RUNS_ROOT']).resolve()/run_id
    folder = run/'S3/development'
    if not run.is_dir() or folder.resolve()!=folder:
        raise StageReviewError('开发目录不存在或已被重定向')
    return run,folder


def develop(run_id):
    from .task_execution import claim
    run, folder = development_dir(run_id)
    with claim('dev:'+run_id) as acquired:
        if not acquired:
            raise StageReviewError('已有 Agent 正在开发该任务')
        folder.mkdir(mode=0o700,exist_ok=True)
        return work(run,folder)


def used_attempts(folder):
    # 新增：只有进入检查的草稿才使用数字目录。原有的数字目录保持原计数。
    return max((int(p.name) for p in folder.glob('[0-9]*/[1-3]') if p.is_dir()), default=0)


def work(run, folder, previous=None):
    # 修改：首次开发和 GPU 测试退回后的修复使用同一套暂停记录。
    try:
        return _work(run,folder,previous)
    except SystemExit:
        # 新增：推进器收到暂停信号时，进度文件也只显示已经提交检查的次数。
        progress(run,'held','hold',used_attempts(folder),'开发已中断，保留已有草稿')
        raise
    except (OSError,KeyError,ValueError,TypeError,subprocess.SubprocessError,StageReviewError) as exc:
        progress(run,'held','hold',used_attempts(folder),note(exc))
        raise StageReviewError('开发停止，保留现场。'+note(exc)) from exc


def draft_with_capture(run, driver, site, workspace, cli, trial, frozen, fingerprint, attempt, step, message):
    """新增：同一版草稿可以多次申请不同数据。请求本身不提交代码，也不占修复次数。"""
    from .research_capture import fulfill
    context, draft = workspace/'context', workspace/'draft'
    request = draft/'capture.json'
    duplicate = False
    sequence = 0
    while True:
        instruction = message
        if 'demand_sha256' in frozen:
            instruction += '\n先读 context/captures.json 核对已有补采结果，再提交草稿。'
        if duplicate:
            instruction += '\n所需数据已全部提供，不要重复申请。证据仍不足时说明原因并暂停。'
        (context/'task.md').write_text(instruction, encoding='utf-8')
        before = draft_versions(workspace)
        usage = run_agent(workspace, cli)
        if not request.exists() and not request.is_symlink():
            return usage
        require(request.resolve() == request and request.is_file() and request.stat().st_size <= 4096,
                '按需补采请求文件无效')
        data = read(request)
        request.unlink()
        require(not (draft/'hold.json').exists() and before == draft_versions(workspace),
                '申请补采时不能同时提交新草稿或暂停')
        with guarded(run):
            require(evidence(run)[-1] == fingerprint, '申请补采时实验输入已变化')
        # 只把白名单中的需求交给采集器。下一次会话沿用本轮材料和上一版草稿。
        changed = fulfill(run, driver, site, context, frozen, data, attempt)
        sequence += 1
        dump(trial/f'request-{sequence}.json',dict(mode=data['mode'], lines=data['lines'],
             reason=note(data['reason']), reused=not changed, tools=usage))
        require(changed or not duplicate, '连续申请已提供的补采数据，已暂停，未重复占卡')
        duplicate = not changed
        with guarded(run):
            require(evidence(run)[-1] == fingerprint, '补采后实验输入已变化')
        progress(run,'running',step,attempt,'已提供补采结果，继续本轮开发')


def _work(run, folder, previous):
    driver = Path(os.environ['PAA_DRIVER']).resolve()
    template = driver.parent.parent/'templates/candidate/micro.py'
    cli = shutil.which(os.getenv('PAA_OPENCODE_BIN') or 'opencode')
    with guarded(run):
        site, source, frozen, fingerprint = evidence(run)
        # 修改：新任务恢复时只复核本轮已生成的草稿，不重复开发或选择旧包。
        state = read(run/'state.json')
        research = state.get('candidate_policy') == 'research_only'
        pending = list((run/'S3/candidates').glob('*/manifest.json'))
        if pending:
            if not research or len(pending) != 1 or previous:
                raise StageReviewError('已有候选，先复核现有材料')
            from .dev_s4 import DEV_CHECKS
            checks = {}
            exec(DEV_CHECKS, checks)
            cid = pending[0].parent.name
            checks['verify_dev_pool'](run,cid,read(pending[0]))
            record = read(folder/'progress.json')
            require(record.get('candidate') == cid, '已有草稿与当前开发记录不一致')
            return cid
        # 新增：续跑不重置开发次数，补采本身不算一次开发。
        used = used_attempts(folder) if research else 0
        require(used < ATTEMPTS, '达到自主开发尝试上限，保留原版')
    progress(run,'running','analysis',used+1)
    session = folder/str(time.time_ns())
    session.mkdir()
    task = (ROOT/'docs/paa-development.md').read_text(encoding='utf8')
    with TemporaryDirectory(prefix='paa-dev-') as tmp:
        workspace = Path(tmp)
        context, draft = workspace/'context', workspace/'draft'
        roles = workspace/'.opencode/agents'
        roles.mkdir(parents=True)
        shutil.copyfile(ROOT/'.opencode/agents/paa-dev.md',roles/'paa-dev.md')
        context.mkdir()
        draft.mkdir()
        progress(run,'running','lookup',used+1)
        priority = inputs(run,driver,context,site,source)
        if research:
            # 新增：只研究原版热点，满足授权和适用条件时先补齐逐层数据。
            require(priority == {'mode':'explore'}, '自主研究不接受移植或复用已有补丁')
            from .research_capture import ensure_capture, load_captures
            from tools.lt_capture import demand
            # 新增：只有获本轮按需授权且具备批次记录的单卡实验才向 AI 开放申请。
            load_captures(run, context, frozen)
            if (demand.authorized(state) and str(site['gpus']).isdigit()
                    and read(run/'S2/breakdown.json').get('mode') == 'nvtx_batch'):
                task += '\n本轮允许按需补采。可按下文规则单独提交 draft/capture.json。'
            material = ensure_capture(run, driver, site, state, used+1)
            if material is not None:
                dump(context/'projections.json',material)
                frozen['capture_sha256'] = sha(context/'projections.json')
                task += ('\n写草稿前，必须先读取 context/projections.json。按配对的层、形状和签名核实目标。'
                         '若 trial.eligible 不成立，改查其他热点。不得把补采占比视作原版收益。')

        dump(session/'selection.json',{k:v for k,v in priority.items() if k not in ('files','guidance')})
        reason, offset = '', used
        if previous:
            # 新增：只把失败的开发输入和精简报错交还，正式记录不可覆盖。
            rejected, reason, offset = previous
            require(offset >= used, '开发次数记录不一致')
            for name in DRAFT_FILES:
                shutil.copyfile(rejected/name,draft/name)
        for attempt in range(offset+1,ATTEMPTS+1):
            with guarded(run):
                require(evidence(run)[-1]==fingerprint, '当前任务已变化')
            # 修改：先留在未完成目录，超时、暂停、证据不足均不占用草稿名额。
            trial = session/('pending-'+str(attempt))
            trial.mkdir()
            message = task + ('\n上一版未通过开发校验。请先读取 draft 中的上一版代码，保留原需求，修正以下问题。\n'+reason if reason else '')
            # 新增：区分代码移植、思路借鉴和自主开发。
            step = {'port':'port','idea':'idea','explore':'coding'}[priority['mode']]
            progress(run,'running','repair' if reason else step,attempt,reason or priority.get('id',''))
            try:
                # 修改：处理补采请求后再继续同一版开发，仍由后续独立检查决定是否接受。
                usage = draft_with_capture(run,driver,site,workspace,cli,trial,frozen,fingerprint,attempt,
                                           'repair' if reason else step,message)
                dump(trial/'tools.json',usage)
            finally:
                for name in (*DRAFT_FILES,'hold.json'):
                    path = draft/name
                    if path.is_file() and path.resolve()==path and path.stat().st_size <= 65536:
                        shutil.copyfile(path,trial/name)
            if (trial/'hold.json').exists():
                raise StageReviewError('无可靠候选。'+note(read(trial/'hold.json')['reason']))
            # 新增：再次确认没有暂停或换掉输入，再把草稿计入三次上限。
            with guarded(run):
                require(evidence(run)[-1]==fingerprint, '当前任务已变化')
                trial = trial.rename(session/str(attempt))
            progress(run,'running','check',attempt,files=[n for n in DRAFT_FILES if (trial/n).is_file()])
            try:
                target = trial/'package'
                cid,spec = build_package(run,workspace,target,frozen,template,priority=priority,source=source)
            except (ValueError,KeyError,TypeError,AttributeError,SyntaxError,FileNotFoundError) as exc:
                reason = note(str(exc) or type(exc).__name__)
                dump(trial/'knowledge-draft.json',dict(result='draft_rejected',reason=reason,attempt=attempt))
                if attempt == ATTEMPTS:
                    raise StageReviewError('达到草稿修复上限。'+reason) from exc
                continue
            verify_choice(priority,driver,run)  # 修改：核对初筛时使用的知识包。
            publish(run,target,cid,spec,fingerprint,workspace)
            progress(run,'running','review',attempt,cid=cid,files=sorted(q.name for q in target.iterdir()))
            return cid


def review_progress(run_id, error=None):
    if not enabled() or not re.fullmatch(r'\d{8}-api-[0-9a-f]{24}',run_id):
        return
    run,folder = development_dir(run_id)
    path = folder/'progress.json'
    if path.is_file():
        item = read(path)
        progress(run,'held' if error else 'ready','hold' if error else 'ready',
                 item['attempt'],error or '候选已复核，等待 S4 实测',item.get('candidate'),item['files'])
