"""新增：校验开发草稿并构建 S3 候选。API 不导入或执行模型提交的代码。"""
import ast
import csv
import hashlib
import json
import re
import subprocess
from pathlib import Path

from .opencode_stage import StageReviewError

FUNCTIONS = ('make_inputs', 'original', 'candidate', 'candidate_off', 'reference')
DIMS = ('grid_x', 'grid_y', 'grid_z', 'block_x', 'block_y', 'block_z')
DRAFT_FILES = ('plan.json', 'patch.py', 'functions.py')


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def read(path):
    return json.loads(path.read_bytes())


def dump(path, value):
    path.write_text(json.dumps(value, ensure_ascii=False, allow_nan=False, indent=2) + '\n', encoding='utf-8')


def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True).encode()).hexdigest()


def require(ok, reason):
    if not ok:
        raise ValueError(reason)


def git(root, *args):
    return subprocess.check_output(
        ['git', '--no-optional-locks', '-C', str(root), *args],
        timeout=30, stderr=subprocess.DEVNULL, text=True, encoding='utf-8',
    ).strip()


def evidence(run):
    """只取冻结的任务事实，发布前重新核对。"""
    state, site = read(run/'state.json'), read(run/'site.json')
    # 新增：每次准备开发、测试或发布前复查任务是否仍由原入口推进。
    owner = state.get('task_owner')
    if owner:
        from .store import get
        task = get(owner)
        require(task and task['status'] == 'running' and task['payload'].get('run_id') == run.name,
                '任务已停止或与当前实验不匹配')
    base = read(run/'sglang-source.json')['state']
    stage = run/'S3'
    bundle = stage/'api-screening'
    if any((run/name).exists() for name in ('.api-pause.json', '.api-deleted', '.api-job.json')):
        raise StageReviewError('任务暂停、已删除或仍有阶段进程，保留草稿')
    stages = state['stages']
    require(all(k in stages for k in ('S0', 'S1', 'S2')) and 'S3' not in stages, 'S3 状态已变化')
    require(not stage.is_symlink() and not bundle.is_symlink(), '筛选目录不可重定向')
    inputs = {name: sha(run/name) for name in ('S2/kernels.csv', 'S2/breakdown.json', 'site.json')}
    require(inputs['site.json'] == state['site_sha256'] and all(
        stages['S2']['evidence'].get(k) == v for k, v in inputs.items() if k.startswith('S2/')),
        '站点或 S2 原始数据已变化')
    summary = read(bundle/'summary.json')
    profile = read(run/'S2/breakdown.json')
    require(summary['source_sha256'] == inputs and profile.get('coverage_pass') is True
            and 95 <= profile['coverage_pct'] <= 100, 'S2 证据不足或初筛已过期')
    model = site['stack']['model']
    config = Path(model['path'])/'config.json'
    # 修改：预置模型从创建时的任务记录取指纹。已有模板指纹和任务指纹均须通过。
    require(not config.is_symlink() and config.is_file(), '模型配置已变化')
    config_sha = sha(config)
    require(model.get('config_sha256', state.get('model_config_sha256')) == config_sha
            and state.get('model_config_sha256', config_sha) == config_sha, '模型配置已变化')
    root = Path(base['path']).resolve()
    require(base.get('clean') is True and not base.get('merge_in_progress')
            and root == Path(site['sglang']['path']).resolve()
            and git(root, 'rev-parse', 'HEAD') == base['commit']
            and not git(root, 'status', '--porcelain'), '原版源码工作树或提交发生变化')
    frozen = dict(site_sha256=state['site_sha256'], base_commit=base['commit'],
                  model_config_sha256=config_sha, kernel_sha256=inputs['S2/kernels.csv'])
    fingerprint = digest([frozen, inputs, {q.name: sha(q) for q in bundle.glob('*.json')}])
    return site, root, frozen, fingerprint


def kernel_rows(path):
    with path.open(encoding='utf-8', newline='') as stream:
        return {i: row for i, row in enumerate(csv.DictReader(stream), 2)
                if row['batch_type'].startswith('DECODE') and float(row['pct_all_gpu']) > 0}


def signature(row):
    return [row['name'], *(int(row[k]) for k in DIMS)]


def check_module(text, name):
    # 新增：静态检查拒绝明显越权，不替代独立执行环境和正式复核。
    # 修改：语法错误只传位置，不回显草稿中的代码或字符串。
    try:
        tree = ast.parse(text, filename=name)
        compile(tree, name, 'exec')
    except SyntaxError as exc:
        raise ValueError(f'{name}:{exc.lineno or 1} 语法错误，请检查第 {exc.offset or 1} 列附近') from None
    allowed = {'torch','triton','sglang','math','functools','os','typing','safetensors','flashinfer','einops'}
    if name == 'functions.py':
        allowed.add('patch')
    # 新增：Triton 用 load 读取显存，不能把它和反序列化文件混为一谈。
    tl_names = {a.asname for n in ast.walk(tree) if isinstance(n, ast.Import)
                for a in n.names if a.name == 'triton.language' and a.asname}
    tl_names.update(a.asname or a.name for n in ast.walk(tree)
                    if isinstance(n, ast.ImportFrom) and n.module == 'triton'
                    for a in n.names if a.name == 'language')
    # 修改：一次列出同一文件里的问题。只显示规则中的固定名称，避免把用户数据带入反馈。
    errors = set()
    for n in ast.walk(tree):
        if isinstance(n, (ast.Import, ast.ImportFrom)):
            paths = [n.module] if isinstance(n, ast.ImportFrom) else [a.name for a in n.names]
            if getattr(n, 'level', 0):
                errors.add((n.lineno, '存在不允许的模块导入，不能使用相对导入'))
            if not all(v and v.split('.')[0] in allowed for v in paths):
                errors.add((n.lineno, '存在不允许的模块导入，请核对允许的模块列表'))
            if any(a.name == '*' for a in n.names):
                errors.add((n.lineno, '存在不允许的模块导入，不能使用 *'))
            if 'os' in paths and (not isinstance(n, ast.Import) or any(a.asname for a in n.names)):
                errors.add((n.lineno, '只接受 import os，不能使用别名或 from 导入'))
        if isinstance(n, ast.Name):
            if n.id.startswith('__'):
                errors.add((n.lineno, '存在不允许的动态调用，不能使用双下划线开头的名称'))
            elif n.id in {'open','eval','exec','compile','input','globals','locals','vars','getattr',
                          'setattr','delattr','breakpoint','exit','quit'}:
                errors.add((n.lineno, '存在不允许的动态调用 ' + n.id))
        if isinstance(n, ast.Attribute):
            if n.attr == 'load' and isinstance(n.value, ast.Name) and n.value.id in tl_names:
                continue
            if n.attr.startswith('__'):
                errors.add((n.lineno, '存在不允许的系统或文件操作，不能访问双下划线开头的属性'))
            elif n.attr in {
                'system','popen','spawn','subprocess','save','load','load_library','load_inline','hub',
                'multiprocessing','cpp_extension','write_text','write_bytes','unlink','mkdir','remove',
                'rmtree','chdir','execv','fork','ctypes','import_module',
            }:
                errors.add((n.lineno, '存在不允许的系统或文件操作 ' + n.attr))
            elif isinstance(n.value, ast.Name) and n.value.id == 'os' and n.attr not in ('getenv','environ','path'):
                errors.add((n.lineno, 'os 只能读取开关、模型位置或拼接路径，请使用 getenv、environ 或 path'))
        if isinstance(n, ast.Constant) and isinstance(n.value, str):
            if re.search(r'(?i)https?://|/mnt/|/home/|/root/|/proc/|/etc/|\.\./|sk-[a-z0-9_-]{12,}', n.value):
                errors.add((n.lineno, '禁止硬编码服务器路径、凭据或网络地址'))
    if errors:
        raise ValueError('\n'.join(f'{name}:{line} {reason}' for line, reason in sorted(errors)))
    return tree


def build_micro(text, template, plan, flag):
    """只替换模板的数据适配和五个函数。计时、误差和输出校验来自可信驱动。"""
    tree = check_module(text, 'functions.py')
    parts = {}
    for node in tree.body:
        if isinstance(node, ast.FunctionDef) and node.name in FUNCTIONS and not node.decorator_list:
            key = node.name
        elif (isinstance(node, ast.Assign) and len(node.targets) == 1
              and isinstance(node.targets[0], ast.Name) and node.targets[0].id == 'CASE_METADATA'):
            key = 'CASE_METADATA'
            meta = ast.literal_eval(node.value)
            require(isinstance(meta,dict) and (meta.get('N'),meta.get('K')) == (plan['n'],plan['k']),
                    'CASE_METADATA 的 N、K 必须与方案一致')
            src = meta['source']
            require(src['kind']=='real_model' and src['weights']=='checkpoint' and all(
                isinstance(v,str) and v.strip() for v in (src['layer'],src['checkpoint'],meta['id'],
                                                          meta['dtype'],meta['weight_dtype'],meta['quant_method'])),
                '必须指定真实权重和模型层')
            require(meta['reference_kind'] in ('fp64','fp32','dequant_fp64','dequant_fp64+unquantized',
                                               'bitwise','fp64_long'), '缺少适用的高精度参考')
        else:
            raise ValueError('functions.py 顶层只填写字典和五个函数，导入放函数内')
        require(key not in parts, '函数或元数据重复')
        parts[key] = ast.get_source_segment(text, node)
    require(set(parts)=={'CASE_METADATA',*FUNCTIONS} and 'PAA_DEV_MODEL_DIR' in text
            and 'NotImplementedError' not in text, '须实现五个函数并从 PAA_DEV_MODEL_DIR 加载真实层')
    require('patch' in parts['candidate'] and 'patch' in parts['candidate_off'],
            'candidate 和 candidate_off 必须调用真实补丁')
    # 新增：知识包可能在每次调用时读取开关。测试开、关两条路径后恢复原环境，
    # 避免同一进程里把关闭状态的基线误当作优化实现来计时。
    for name in ('candidate','candidate_off'):
        switch = "os.environ[key] = '1'" if name=='candidate' else "os.environ.pop(key, None)"
        parts[name] += f"""

_paa_{name} = {name}
def {name}(*args):
    import os
    key = {flag!r}
    old = os.environ.get(key)
    try:
        {switch}
        return _paa_{name}(*args)
    finally:
        if old is None:
            os.environ.pop(key, None)
        else:
            os.environ[key] = old
"""
    body = template.read_text(encoding='utf-8')
    lines = body.splitlines(keepends=True)
    replaced = set()
    for node in reversed(ast.parse(body).body):
        key = node.name if isinstance(node, ast.FunctionDef) else (
            node.targets[0].id if isinstance(node, ast.Assign) and isinstance(node.targets[0], ast.Name) else None)
        if key in parts:
            lines[node.lineno-1:node.end_lineno] = [parts[key] + '\n']
            replaced.add(key)
    require(replaced == set(parts), '驱动模板接口不一致')
    result = ''.join(lines)
    compile(result, 'micro.py', 'exec')
    return result


def records_dispatch(module):
    """新增：支持知识包把 apply(log) 的回调缓存为模块变量，仍要求逐次记录全部字段。"""
    callbacks = {'log'}
    for func in module.body:
        if not (isinstance(func,ast.FunctionDef) and func.name=='apply' and len(func.args.args)==1
                and func.args.args[0].arg=='log'):
            continue
        names = {key for n in func.body if isinstance(n,ast.Global) for key in n.names}
        for n in func.body:
            if (isinstance(n,ast.Assign) and isinstance(n.value,ast.Name) and n.value.id=='log'
                    and len(n.targets)==1 and isinstance(n.targets[0],ast.Name) and n.targets[0].id in names):
                callbacks.add(n.targets[0].id)
    return any(isinstance(n,ast.Call) and isinstance(n.func,ast.Name) and n.func.id in callbacks
               and {'hit','M','N','K'} <= {a.arg for a in n.keywords} for n in ast.walk(module))


def build_package(run, workspace, target, frozen, template, *, priority=None, source=None):
    """从本轮数据重新计算签名、源码片段和内容指纹。"""
    draft, context = workspace/'draft', workspace/'context'
    for name in DRAFT_FILES:
        f = draft/name
        require(f.is_file() and not f.is_symlink() and f.resolve().parent == draft.resolve()
                and 0 < f.stat().st_size <= 65536, '缺少或超出限制的草稿文件 '+name)
    plan = read(draft/'plan.json')
    kind = plan['development_type']
    require(kind in ('dispatch','modify_kernel','new_kernel') and isinstance(plan.get('type_reason'),str)
            and 8 <= len(plan['type_reason'].strip()) <= 8192, '需要有效的开发类型和 8 至 8192 字的依据')
    sizes = plan['m_values']
    require(isinstance(sizes,list) and 1 <= len(sizes) <= 64 and
            all(type(k) is int and 0 < k <= 1048576 for k in [*sizes,plan['n'],plan['k']])
            and sorted(set(sizes)) == sizes, '必须声明有效、去重并升序的 M/N/K')
    idx = plan['kernel_lines']
    rows = kernel_rows(run/'S2/kernels.csv')
    require(isinstance(idx,list) and 0 < len(idx) <= 64 and all(type(i) is int and i in rows for i in idx),
            '必须引用本轮解码阶段真实行号')
    sigs = {tuple(signature(rows[i])) for i in idx}
    share = sum(float(row['pct_all_gpu']) for row in rows.values() if tuple(signature(row)) in sigs)/100
    require(0 < share <= 1 and share >= read(run/'site.json')['gates']['hit_gain_bound_min'],
            '所选签名不足以达到本轮最低收益上界')
    refs = plan['source_lines']
    require(isinstance(refs,list) and 1 <= len(refs) <= 6, '须提供 1 至 6 处真实源码定位')
    evidence_files = []
    for ref in refs:
        filename = ref['file']
        require(isinstance(filename,str) and re.fullmatch(r'srt/(?:[\w-]+/)*[\w-]+\.py',filename),
                '只能引用 context 内的框架源码')
        path = context/filename
        start, end = ref['start'], ref['end']
        lines = path.read_text(encoding='utf8').splitlines()
        require(type(start) is int and type(end) is int and 1 <= start <= end <= len(lines)
                and end-start < 80, '引用行号越界或一次引用过长')
        excerpt = '\n'.join(lines[start-1:end])
        evidence_files.append(dict(file=filename, start=start, end=end, text=excerpt,
                                   sha256=hashlib.sha256(excerpt.encode()).hexdigest()))
    patch = (draft/'patch.py').read_text(encoding='utf8')
    functions = (draft/'functions.py').read_text(encoding='utf8')
    # 新增：同一实现换知识包时必须重新审核。
    identity = [frozen, plan, patch, functions]
    if priority and priority.get('package_sha256'):
        identity.append(priority['package_sha256'])
    cid = 'DEV_' + digest(identity)[:16].upper()
    flag = 'CAND_'+cid
    require('CAND_DRAFT' in patch, '补丁必须使用 CAND_DRAFT 占位开关')
    patch = patch.replace('CAND_DRAFT', flag)
    module = check_module(patch, 'patch.py')
    # 新增：草稿时就反馈分类错误，等待正式执行时再独立复核。
    from .dev_s4 import DEV_CHECKS
    checks = {}
    exec(DEV_CHECKS, checks)
    checks['check_dev_type'](patch, kind)
    flags = [ast.literal_eval(n.value) for n in module.body if isinstance(n, ast.Assign)
             and any(isinstance(t,ast.Name) and t.id=='FLAG' for t in n.targets)]
    require(flags == [flag] and any(isinstance(n,ast.FunctionDef) and n.name=='apply'
                   and len(n.args.args)==1 for n in module.body), '缺少 FLAG 或 apply(log)')
    require('os.getenv' in patch or 'os.environ' in patch, '缺少补丁开关检查')
    require(records_dispatch(module),'必须用 apply(log) 的回调记录目标算子每次命中及未命中的 hit/M/N/K')
    micro = build_micro(functions.replace('CAND_DRAFT',flag), template, plan, flag)
    target.mkdir()
    (target/'patch.py').write_text(patch,encoding='utf-8')
    (target/'micro.py').write_text(micro,encoding='utf-8')
    dump(target/'signature-map.json',{'decode|'+cid: sorted(sigs)})
    dump(target/'implementation-evidence.json',evidence_files)
    prefix = 'S3/candidates/'+cid
    # 新增：只登记初筛实际命中的知识条目，不将相似经验写成已验证结论。
    hits = read(run/'S3/api-screening/kb-lookup.json')['rows']
    kb_refs = [dict(id=entry,use='本轮热点初筛与方案对照，适用性见 S3 逐项复核记录')
               for entry in sorted({hit['id'] for row in hits for hit in row['hits']
                                    if hit.get('where')=='entries' and hit.get('id')})]
    spec = dict(study=prefix, reference_patch=prefix+'/patch.py', signature_map=prefix+'/signature-map.json',
                flag=flag,op_signature=cid, m_values=sizes, n=plan['n'], k=plan['k'],
                development_type=kind, type_reason=plan['type_reason'], type_checks=[], kb_refs=kb_refs,
                pins={prefix+'/'+q.name:sha(q) for q in target.iterdir()}, **frozen)
    if priority:
        from .kb_priority import bind_knowledge
        bind_knowledge(priority,plan,source,spec)
    dump(target/'manifest.json',spec)
    return cid, spec
