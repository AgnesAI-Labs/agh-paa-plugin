"""开发候选的输入核验、受控加载和实测验收。在实验主机执行。"""

from inspect import getsource

from .kb_source import kb_root


def verify_demand_capture(run, state, spec):
    """新增：共用开发、复核和交付的按需补采核验，返回应随 S3 登记的相对路径。"""
    import hashlib, json, re
    from pathlib import Path

    run = Path(run).resolve()
    name = 'S3/development/captures.json'
    if 'demand_sha256' not in spec and not (run/name).exists() and not (run/name).is_symlink():
        return []
    if (state.get('candidate_policy') != 'research_only' or state.get('auto_capture') is not True
            or state.get('capture_policy') != 'on_demand'):
        raise ValueError('本轮缺少按需补采授权')

    def checked(relative):
        path = run/relative
        if Path(relative).is_absolute() or not path.is_relative_to(run) or path.resolve() != path or not path.is_file():
            raise ValueError('按需补采文件缺失或被重定向')
        return path

    files = []

    def load(relative, expected=None):
        data = checked(relative).read_bytes()
        digest = hashlib.sha256(data).hexdigest()
        if expected is not None and digest != expected:
            raise ValueError('按需补采文件指纹已变化')
        if 'S3' in state.get('stages', {}) and state['stages']['S3']['evidence'].get(relative) != digest:
            raise ValueError('按需补采文件与 S3 登记记录不一致')
        files.append(relative)
        return json.loads(data)

    if not re.fullmatch('[0-9a-f]{64}', spec.get('demand_sha256') or ''):
        raise ValueError('开发清单未固定按需补采摘要')
    items = load(name, spec['demand_sha256'])['captures']
    if not isinstance(items, list) or not items:
        raise ValueError('按需补采摘要为空')
    # 同一份冻结输入只计算一次，避免多个补采请求反复读取。
    shared = ('site.json','S2/kernels.csv','S2/breakdown.json','sglang-source.json','S3/api-screening/summary.json')
    replay = ('S0/freeze.json','S0/workload.json','S2/diagnose-frozen.json')
    inputs = {p:hashlib.sha256(checked(p).read_bytes()).hexdigest() for p in shared}
    seen = set()
    for item in items:
        mode, lines = item['mode'], item['lines']
        if (mode not in ('latency','replay') or not isinstance(lines,list) or not 1 <= len(lines) <= 100
                or any(type(i) is not int or i < 2 for i in lines) or lines != sorted(set(lines))):
            raise ValueError('按需补采方式或行号无效')
        key = hashlib.sha256(json.dumps([mode, lines],separators=(',',':')).encode()).hexdigest()[:32]
        if item['key'] != key or key in seen or not re.fullmatch('[0-9a-f]{64}',item['report_sha256']):
            raise ValueError('按需补采编号重复或不匹配')
        seen.add(key)
        base = 'S3/demand/'+key+'/'
        report = load(base+'report.json',item['report_sha256'])
        names = shared if mode == 'latency' else shared + replay
        for path in names:
            if path not in inputs:
                inputs[path] = hashlib.sha256(checked(path).read_bytes()).hexdigest()
        if (load(base+'complete.json') != {'report_sha256':item['report_sha256']}
                or report['run'] != run.name or any(report[k] != item[k] for k in ('mode','lines','rows'))
                or [row['line'] for row in report['rows']] != lines
                or report['inputs'] != {k:inputs[k] for k in names}):
            raise ValueError('按需补采结果与本轮输入或完成标记不一致')
        # 新增：开发时已核验原始追踪指纹。后续复核小文件，避免反复读取整份大追踪库。
        trace = 'S2/DIAG_NSYS/trace.sqlite' if mode == 'latency' else base+'DEMAND_NSYS/trace.sqlite'
        expected = {trace}
        if mode == 'replay':
            expected.update(base+p for p in ('demand-frozen.json','launch-confirmation-0.json',
                            'DEMAND_NSYS/launch.json','DEMAND_NSYS/done.json','DEMAND_NSYS/P1.json'))
            auth = json.loads(checked(base+'launch-confirmation-0.json').read_bytes())
            if (auth.get('choice') != 'custom' or 'auto_capture=true' not in auth.get('user_response','')
                    or 'on_demand' not in auth.get('user_response','')):
                raise ValueError('按需补采缺少本轮原版回放授权')
        if set(report['artifacts']) != expected:
            raise ValueError('按需补采报告缺少原始追踪或回放记录')
        for path,digest in report['artifacts'].items():
            if not re.fullmatch('[0-9a-f]{64}',digest):
                raise ValueError('按需补采原始资料无效')
            file = checked(path)
            if path != trace and (not path.startswith(base) or file.suffix != '.json'
                                  or hashlib.sha256(file.read_bytes()).hexdigest() != digest):
                raise ValueError('按需补采回放记录已变化')
    return files


# 修改：实验主机和本地开发共用同一套知识库和按需补采核验规则。
DEV_CHECKS = getsource(kb_root) + getsource(verify_demand_capture) + r"""
def verify_kb_source(run, driver, spec):
    # 新增：开发、复核和正式 S4 对同一份原始知识包校验。仅信任部署的驱动工具。
    import hashlib, json, os, re, sys
    from pathlib import Path
    item = spec.get('knowledge')
    if not item:
        return
    key, where = item['id'], item['where']
    if where not in ('entries','methods','pending') or not re.fullmatch(r'[A-Za-z0-9][\w.-]{0,159}',key):
        raise ValueError('知识条目位置无效')
    kb = kb_root(driver, run)  # 修改：按初筛记录核对原知识包。
    folder = kb/where/key
    if folder.resolve()!=folder or not folder.is_dir() or any(f.is_symlink() for f in folder.rglob('*')):
        raise ValueError('知识包缺失或被重定向')
    digest = hashlib.sha256()
    for f in sorted(folder.rglob('*'),key=lambda p:p.parts):
        if f.is_file():
            digest.update(f'{f.relative_to(folder).as_posix()}\0{hashlib.sha256(f.read_bytes()).hexdigest()}\n'.encode())
    if digest.hexdigest()!=item['package_sha256']:
        raise ValueError('原知识包在开发后发生变化')
    if item['mode']=='port':
        lookup = json.loads((run/'S3/api-screening/kb-lookup.json').read_bytes())
        if not any(h.get('id')==key and h.get('where')=='entries' and h.get('match')=='exact'
                   and h.get('package_sha256')==item['package_sha256'] for row in lookup['rows'] for h in row['hits']):
            raise ValueError('移植代码与初筛来源不符')
        entry = json.loads((folder/'entry.json').read_bytes())
        patches = sorted(f['path'] for f in entry['code'] if f['kind']=='patch')
        if (where!='entries' or spec.get('port_of')!=key or spec['development_type']!=entry['category']
                or spec['port']['sglang_commit']!=spec['base_commit']
                or [r['id'] for r in spec['kb_refs'] if '移植代码' in r['use']]!=[key]
                or sorted(f['path'] for f in spec['port']['patches'])!=patches):
            raise ValueError('移植记录与已核对的知识包不一致')


def check_dev_type(patch, kind):
    # 新增：自定义 Triton 内核不能作为调用分发跳过访存检查。
    import ast
    if kind == 'dispatch':
        for node in ast.walk(ast.parse(patch)):
            if ((isinstance(node, ast.Import) and any(a.name.startswith('triton.language') for a in node.names))
                    or (isinstance(node, ast.ImportFrom) and
                        ((node.module or '').startswith('triton.language') or
                         (node.module == 'triton' and any(a.name in ('language','jit') for a in node.names))))
                    or (isinstance(node, ast.Attribute) and node.attr in ('jit','inline_asm_elementwise'))):
                raise ValueError('含 Triton 内核实现，必须按新建或修改内核进行访存检查')


def verify_dev_pool(run, cid, spec):
    import hashlib, json, re
    from pathlib import Path

    run = Path(run).resolve()
    if not re.fullmatch(r'DEV_[A-F0-9]{16}', cid):
        raise ValueError('开发候选编号无效')
    folder = 'S3/candidates/' + cid
    names = {folder+'/'+name for name in ('patch.py', 'micro.py', 'signature-map.json', 'implementation-evidence.json')}
    if (spec.get('study') != folder or spec.get('flag') != 'CAND_'+cid
            or spec.get('reference_patch') != folder+'/patch.py'
            or spec.get('signature_map') != folder+'/signature-map.json'
            or set(spec.get('pins', {})) != names):
        raise ValueError('开发候选输入必须独立并完整固定')
    if (spec.get('development_type') not in ('dispatch', 'new_kernel', 'modify_kernel')
            or not isinstance(spec.get('type_reason'), str) or not spec['type_reason'].strip()
            or spec.get('waivers') or spec.get('type_checks') or not isinstance(spec.get('kb_refs', []), list)):
        raise ValueError('请提供真实开发类型和依据，专项结论由实测生成')
    if (not isinstance(spec.get('m_values'), list) or not spec['m_values']
            or not all(type(m) is int and m > 0 for m in [*spec['m_values'], spec.get('n'), spec.get('k')])
            or len(set(spec['m_values'])) != len(spec['m_values'])):
        raise ValueError('开发候选形状无效')

    def digest(path):
        return hashlib.sha256(path.read_bytes()).hexdigest()

    for name in names:
        path = run/name
        if path.resolve() != path or not path.is_file() or digest(path) != spec['pins'][name]:
            raise ValueError('开发输入不符或有重定向：'+name)
    check_dev_type((run/spec['reference_patch']).read_text(encoding='utf-8'), spec['development_type'])
    manifest = run/folder/'manifest.json'
    if manifest.resolve() != manifest:
        raise ValueError('开发清单不可重定向')
    site_raw = (run/'site.json').read_bytes()
    model = json.loads(site_raw)['stack']['model']
    config = Path(model['path'])/'config.json'
    state = json.loads((run/'state.json').read_bytes())
    verify_demand_capture(run, state, spec)  # 新增：校验已使用的每一份按需补采资料。
    # 新增：自主研究只能加载本任务开发区真正发布的草稿。重命名旧包不能代替开发。
    if state.get('candidate_policy') == 'research_only':
        folder = run/'S3/development'
        if (folder.resolve() != folder or spec.get('knowledge') or spec.get('port_of') or spec.get('kb_refs')
                or not any(p.resolve() == p and digest(p) == digest(manifest)
                           for p in folder.glob('[0-9]*/[1-3]/package/manifest.json'))):
            raise ValueError('候选缺少本轮自主开发记录或引用了已有补丁')
        summary = folder/'projections.json'
        if spec.get('capture_sha256') or summary.exists():
            report = run/'S3/lt-capture/report.json'
            if (state.get('auto_capture') is not True or summary.resolve() != summary or report.resolve() != report
                    or spec.get('capture_sha256') != digest(summary)
                    or json.loads(summary.read_bytes())['report_sha256'] != digest(report)):
                raise ValueError('本轮开发引用的补采结果已变化')
    base = json.loads((run/'sglang-source.json').read_bytes())['state']
    if (not spec.get('base_commit') or spec['base_commit'] != base.get('commit') or base.get('clean') is not True
            or base.get('merge_in_progress')
            or not spec.get('site_sha256') == state['site_sha256'] == hashlib.sha256(site_raw).hexdigest()
            or not spec.get('kernel_sha256') == state['stages']['S2']['evidence']['S2/kernels.csv'] == digest(run/'S2/kernels.csv')
            or config.is_symlink() or not config.is_file() or spec.get('model_config_sha256') != digest(config)
            or model.get('config_sha256', spec['model_config_sha256']) != spec['model_config_sha256']):
        raise ValueError('开发候选与当前模型、源码、站点或 S2 指纹不一致')


def verify_dev_review(run, state, cid, spec):
    import hashlib, json
    name = 'S3/agent-candidate-review.json'
    raw = (run/name).read_bytes()
    if state['stages']['S3']['evidence'].get(name) != hashlib.sha256(raw).hexdigest():
        raise ValueError('S3 审核记录未登记或已变化')
    audit = json.loads(raw)
    decision = audit['decision']
    selected = [item for item in audit['candidates'] if item['id'] == cid]
    if (decision.get('decision') != 'PASS' or decision.get('candidate') != cid
            or not audit.get('input_sha256') or decision.get('digest') != audit['input_sha256']
            or len(selected) != 1 or selected[0].get('manifest_sha256') != spec['manifest_sha256']
            or selected[0].get('pins') != spec['pins']):
        raise ValueError('开发候选与 S3 复核通过的代码不一致')
"""

# 新增：服务加载之前先移除控制面凭据，微基准仅继承运行所需的环境。
DEV_ENV = r"""
def dev_secret(key):
    import re
    name = key.upper()
    if name in ('PAA_JOB_TOKEN', 'PAA_DEV_MODEL_DIR'):
        return False  # 任务进程标识和模型目录，不是访问凭据。
    # 修改：整组过滤临时 Git 配置，避免只删配置名导致 Git 报错或配置值泄露。
    if name == 'GIT_CONFIG_COUNT' or re.fullmatch(r'GIT_CONFIG_(KEY|VALUE)_[0-9]+', name):
        return True
    return bool(name.startswith(('PAA_', 'OPENCODE_', 'DEEPSEEK_', 'OPENAI_', 'ANTHROPIC_'))
                or name in ('XDG_DATA_HOME', 'XDG_STATE_HOME', 'XDG_CONFIG_HOME', 'XDG_RUNTIME_DIR')
                or re.search(r'KEY|TOKEN(?:_|$)|AUTH|PASSWORD|SECRET|CREDENTIAL|PROXY|COOKIE', name))
"""

# 新增：S5/S6 启动任何候选子进程之前，核对已登记代码并剥离控制面配置。
DEV_RUNTIME = DEV_ENV + r"""
def prepare_dev_runtime(run, cid):
    import hashlib, json, os
    for key in list(os.environ):
        if dev_secret(key):
            del os.environ[key]
    state = json.loads((run/'state.json').read_bytes())
    approved = state['cands'][cid]['stages']['S4']['evidence']
    for name in (f'cand/{cid}/patch.py', f'S3/candidates/{cid}/manifest.json',
                 f'S3/candidates/{cid}/patch.py', f'S3/candidates/{cid}/micro.py'):
        file = run/name
        if file.is_symlink() or hashlib.sha256(file.read_bytes()).hexdigest() != approved.get(name):
            raise ValueError('已登记的开发候选发生变化，停止启动测量')
"""

DEV_WORKER = DEV_ENV + '\nDEV_ENV = ' + repr(DEV_ENV) + r"""
def dev_environment(site):
    # drive.py 会再次合入冻结配置。含凭据的站点不能交给候选进程。
    for env in (site.get('remote_env', {}), site.get('server', {}).get('env', {})):
        if any(dev_secret(key) for key in env):
            raise ValueError('开发候选运行环境不能包含凭据或控制面变量')
    return {k: v for k, v in os.environ.items() if not dev_secret(k)}


def dev_wrapper():
    # 服务和微基准加载同一份已审核补丁，并允许微基准直接导入其函数。
    return (
        'import hashlib, os, runpy\nfrom pathlib import Path\n'
        f'FLAG = {FLAG!r}\n' + DEV_ENV +
        'for key in list(os.environ):\n'
        '    if dev_secret(key):\n'
        '        del os.environ[key]\n'
        f'base = Path({str(reference)!r})\n'
        f'for path, digest in {pins!r}.items():\n'
        '    if hashlib.sha256((base/path).read_bytes()).hexdigest() != digest:\n'
        '        raise RuntimeError("S4 开发候选输入已变化")\n'
        f'module = runpy.run_path({str(reference_patch)!r})\n'
        'if module.get("FLAG") != FLAG or not callable(module.get("apply")):\n'
        '    raise ValueError("开发候选的开关或入口无效")\n'
        'globals().update({k:v for k,v in module.items() if not k.startswith("__")})\n'
    )


def check_dev_install():
    if s4_spec(run, cid) != spec:
        raise ValueError('已审候选清单变化')
    verify_dev_review(run, read(run/'state.json'), cid, spec)
    if ((cand/'patch.py').read_text(encoding='utf-8') != dev_wrapper()
            or sha(cand/'micro.py') != pins[spec['study']+'/micro.py']
            or any((cand/name).is_symlink() for name in ('patch.py', 'micro.py'))
            or (cand/'sglang-source.json').exists() or (cand/'server_args.json').exists()):
        raise ValueError('开发候选的实测入口或脚本被替换')


def validate_dev_micro(site, path):
    # 修改：即使微基准进程正常退出，也要逐项核对真实层、形状、分数与冻结文件。
    import math, statistics
    data = read(path)
    freeze_file = path.with_suffix('.json.freeze.json')
    freeze = read(freeze_file)
    meta = data['metadata']
    source = meta['source']
    rounds, reps, warmup = (7, 16, 5) if path.name == 'micro.json' else (1, 1, 1)
    if (data.get('kind') != 'candidate_micro' or data.get('fixture_identity_smoke') is not False
            or data.get('timing') != dict(rounds=rounds, reps=reps, warmup=warmup)
            or source.get('kind') != 'real_model' or source.get('weights') != 'checkpoint'
            or not source.get('layer') or not source.get('checkpoint')
            or (meta['N'], meta['K']) != (N, K) or freeze['case_metadata'] != meta
            or freeze['kind'] != 'micro_freeze' or freeze['script_sha256'] != sha(cand/'micro.py')
            or freeze['scanner_sha256'] != sha(driver.with_name('shape_scan.py'))
            or data['freeze']['sha256'] != sha(freeze_file)
            or Path(data['freeze']['path']).resolve() != freeze_file.resolve()):
        raise ValueError('真实层、输入形状或微基准指纹不符')
    ratio = site['gates']['ref_err_ratio']
    if (data['reference']['passed'] is not True or data['switch_off']['passed'] is not True
            or data['reference']['err_ratio'] != ratio or data['reference']['kind'] != meta['reference_kind']
            or sorted(row['M'] for row in data['rows']) != sorted(M_VALUES)):
        raise ValueError('开发微基准与冻结的验收条件不符')
    for row in data['rows']:
        if row['switch_off']['bit_exact'] is not True:
            raise ValueError('关闭补丁无法还原原始结果')
        for mode in ('eager', 'cold', 'hot'):
            comparison = row['numerical'][mode]
            ref = comparison['reference']
            if (ref['kind'] != meta['reference_kind'] or ref['passed'] is not True
                    or comparison['original_dtype'] != comparison['candidate_dtype']):
                raise ValueError('微基准精度验证未通过')
            if ref['kind'] == 'bitwise':
                if comparison['bit_exact'] is not True:
                    raise ValueError('要求逐位一致的候选存在数值偏差')
            elif (not all(math.isfinite(ref[key]) and ref[key] >= 0 for key in ('err_original','err_candidate'))
                    or ref['err_candidate'] > ref['err_original'] * ratio):
                raise ValueError('微基准实测误差超过冻结上限')
            if mode != 'eager':
                sample = row['timing'][mode]
                for label in ('original', 'candidate'):
                    times = sample[label]['samples_us']
                    if (len(times) != rounds or not all(math.isfinite(t) and t > 0 for t in times)
                            or statistics.median(times) != sample[label]['median_us']):
                        raise ValueError('微基准原始耗时与汇总不一致')
                before, after = (sample[k]['median_us'] for k in ('original', 'candidate'))
                if (not all(math.isfinite(v) and v > 0 for v in (before, after, sample['speedup']))
                        or not math.isclose(sample['speedup'], before/after)):
                    raise ValueError('微基准耗时与提速比不一致')
    return data


def memcheck_record(site):
    # 新增：续跑和登记时复查独立检测的原始记录及其测量脚本。
    validate_dev_micro(site, cand/'memcheck.json')
    log = cand/'memcheck.log'
    counts = re.findall(r'ERROR SUMMARY:\s+(\d+) errors?\b', log.read_text(errors='replace'))
    if not counts or any(int(n) != 0 for n in counts):
        raise ValueError('未取得访存检查零错误的记录')
    return dict(log_sha256=sha(log), output_sha256=sha(cand/'memcheck.json'), manifest_sha256=spec['manifest_sha256'])


def dev_memcheck(site):
    # 新增：内核修改单独做访存检查；不将带检测开销的耗时纳入性能比较。
    check_dev_install()
    receipt = cand/'memcheck-receipt.json'
    if receipt.exists():
        if read(receipt) != memcheck_record(site):
            raise ValueError('已有访存检查记录发生变化')
        return
    env = dev_environment(site)
    env.update(site.get('remote_env', {}))
    env['PAA_DEV_MODEL_DIR'] = site['stack']['model']['path']
    env['PYTHONPATH'] = os.pathsep.join(filter(None, (str(driver.parent), site['sglang']['pythonpath'],
                                                       env.get('PYTHONPATH'))))
    sanitizer = shutil.which('compute-sanitizer', path=env.get('PATH'))
    if not sanitizer:
        paths = (env.get('CUDA_HOME'), env.get('CUDA_PATH'), '/usr/local/cuda')
        sanitizer = next((str(Path(base)/'bin/compute-sanitizer') for base in paths
                          if base and os.access(Path(base)/'bin/compute-sanitizer', os.X_OK)), None)
    if not sanitizer:
        raise ValueError('新建或修改内核需要可用的 compute-sanitizer 做访存检查')
    output = cand/'memcheck.json'
    log = cand/'memcheck.log'
    if any(f.exists() or f.is_symlink() for f in (output, log, cand/'memcheck.json.freeze.json')):
        raise ValueError('访存检查已有记录，保留已有证据，不自动覆盖')
    subprocess.run([sys.executable, str(driver.with_name('gpu_lock.py')), 'run', '--gpus', site['gpus'],
                    '--', sanitizer, '--tool', 'memcheck', '--error-exitcode', '86', '--log-file', str(log),
                    site['python'], str(cand/'micro.py'), str(output), '--scanner', str(driver.with_name('shape_scan.py')),
                    '--m-values', *(str(m) for m in M_VALUES), '--ref-err-ratio', str(site['gates']['ref_err_ratio']),
                    '--rounds', '1', '--reps', '1', '--warmup', '1'],
                   env=env, cwd=driver.parent.parent, check=True)
    write_new(receipt, memcheck_record(site))


def dev_results(hits, normalized):
    # 新增：专项记录只引用本轮实际观测值，不复用生成者的验收结论。
    check_dev_install()
    site = read(run/'site.json')
    data = validate_dev_micro(site, cand/'micro.json')
    count = len(data['rows'])
    matched = [row for row in hits['rows'] if row['hit'] > 0]
    if (not matched or sum(row['hit'] for row in matched) != hits['hit_calls']
            or any(row['shape'].get('M') not in M_VALUES or row['shape'].get('N') != N
                   or row['shape'].get('K') != K for row in matched)):
        raise ValueError('真实命中不属于已验证的微基准形状')
    checks = [
        dict(check='真实层数值、关闭开关一致性和完整路径冷/热耗时',
             result=f'{count} 个形状，M={min(M_VALUES)} 至 {max(M_VALUES)}，两端均已实测',
             evidence=str((cand/'micro.json').relative_to(run))),
        dict(check='服务冒烟、输出长度和生产调用命中',
             result=f"零请求错误，命中 {hits['hit_calls']}/{hits['calls']} 次",
             evidence=str(normalized.relative_to(run))),
    ]
    if spec['development_type'] != 'dispatch':
        if read(cand/'memcheck-receipt.json') != memcheck_record(site):
            raise ValueError('登记前访存记录发生变化')
        checks.append(dict(check='独立访存检查', result='compute-sanitizer 报告 0 个错误',
                           evidence=str((cand/'memcheck.log').relative_to(run))))
    return checks
"""
