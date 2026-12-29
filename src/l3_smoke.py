"""Bootstrap a reference using the released PAA driver. Registration is a separate action."""
import hashlib
import json
from pathlib import Path
import re
import socket
import sys
import time


_S0_APPROVAL = '确认 GSM8K（1319 题）、所选显卡与启动参数，执行 41 请求冒烟'
_S0_PROTOCOL = 'GSM8K (1319 questions)'
_S0_INPUTS = {'benchmark-selection': 'benchmark_selection', 'workload': 'workload',
              'workload-dev': 'dev_workload', 'probes': 'probe'}
_S0_QUALITY = {'inputs': 'full-inputs.json', 'tasks': 'full-tasks.json', 'grader': 'grading.py'}
_S0_OUTPUTS = ('launch.json', 'summary.json', 'replay.json')
_S0_EVIDENCE = ('site.json', 'sglang-source.json', 'S0/freeze.json', 'S0/launch-confirmation-0.json',
                'S0/smoke-frozen.json', 'S0/smoke.json', 'S0/smoke/done.json',
                *(f'S0/{name}.json' for name in _S0_INPUTS), *(f'S0/smoke/{name}' for name in _S0_OUTPUTS))


def _s0_check(ok, label):
    if not ok:
        raise ValueError('S0 校验失败：' + label)


def _s0_read(path):
    _s0_check(path.resolve() == path and path.is_file() and 0 < path.stat().st_size <= 128 * 2**20, path.name)
    return path.read_bytes()


def _s0_sha(path):
    return hashlib.sha256(_s0_read(path)).hexdigest()


def _s0_selection(site, digest):
    return dict(decision='continue', searched_at=time.strftime('%Y-%m-%d %H:%M:%S'),
                search_summary='使用 PAA 内置 GSM8K 协议及本地测试集。', benchmark=_S0_PROTOCOL,
                options=[dict(name=_S0_PROTOCOL, source='https://github.com/openai/grade-school-math',
                              suitability='检验数学推理答案是否正确。', cost='每轮完整评测 1319 题。',
                              limitations='不能代表通用质量；冒烟仅验证请求执行与输出长度。')],
                protocol='冻结分词输入、任务和评分器，分层划分开发集与封存集。',
                quality=site['quality'], site_sha256=digest, user_response=_S0_APPROVAL)


def _s0_launch(site, confirmation):
    sg = site['sglang']
    identity = dict(sglang=sg, gpus=site['gpus'], args=site['server']['args'], env=site['server']['env'])
    digest = hashlib.sha256(json.dumps(identity, sort_keys=True, ensure_ascii=False).encode()).hexdigest()
    _s0_check(confirmation['choice'] == 'custom' and confirmation['user_response'] == _S0_APPROVAL
              and confirmation['launch_sha256'] == digest and confirmation['sglang'] == sg
              and confirmation['gpus'] == site['gpus'] and confirmation['server_args'] == identity['args']
              and confirmation['server_env'] == identity['env'], '启动确认与站点不一致')
    source = confirmation['sglang_source']
    _s0_check(re.fullmatch('[a-f0-9]{40}', sg['commit'])
              and source == dict(path=sg['path'], commit=sg['commit'], clean=True, merge_in_progress=False,
                                 changed_files=0, untracked_files=0, dirty_sha256=None),
              '请使用预检时确认的干净 SGLang 源码提交')
    return source


def _s0_scripts(run, driver):
    contract = json.loads(_s0_read(run / 'S0/smoke-frozen.json'))
    scripts = {str(path): _s0_sha(path) for path in driver.parent.glob('*.py')}
    scripts[str(run / 'S0/freeze.json')] = _s0_sha(run / 'S0/freeze.json')
    _s0_check(contract['files'] == scripts, '测量脚本或冻结协议发生变化')


def l3_smoke(req, engine, job, site_file, execute, progress):
    progress('freeze')
    driver = Path(req['driver'])
    cwd = driver.parent.parent
    raw = _s0_read(site_file)
    site = json.loads(raw)
    runtime = req['python']
    _s0_check(site['python'] == runtime and site['gpus'] == req['gpus'] and site['port'] == req['port']
              and site['stack']['model']['path'] == req['model'] and not site['gates'].get('stress')
              and site['sglang']['fingerprint'] == req['sourceHash'], '站点已变化，请重新确认')
    output = execute([sys.executable, driver, 'new', '--root', job, '--name', 'reference', '--site', site_file,
                      '--gpu-approval', _S0_APPROVAL], cwd=cwd, timeout=30)
    run = Path(output.strip())
    _s0_check(run.parent == job and re.fullmatch(r'[0-9]{8}-reference', run.name)
              and _s0_read(run / 'site.json') == raw, '参考目录或站点快照无效')
    selection = _s0_selection(site, hashlib.sha256(raw).hexdigest())
    with (run / 'S0/benchmark-selection.json').open('x', encoding='utf-8') as stream:
        json.dump(selection, stream, ensure_ascii=False, indent=2)
    probes = job / 'probes.json'
    execute([runtime, driver.with_name('gen_probes.py'), '--site', run / 'site.json', '--out', probes],
            cwd=cwd, timeout=120)
    drive = driver.with_name('drive.py')
    # Native holdout runs generate both workload.json and workload-dev.json at freeze.
    execute([runtime, drive, 'freeze', '--run', run, '--probes', probes], cwd=cwd, timeout=120)
    progress('launch')
    execute([sys.executable, driver, 'launch-confirm', '--run', run, '--choice', 'custom',
             '--user-response', _S0_APPROVAL], cwd=cwd, timeout=60)
    _s0_launch(site, json.loads(_s0_read(run / 'launch-confirmation.json')))
    current = sg_source(req['sourcePath'], shared_paths=req.get('sharedPaths', ''),
                        blocked=(Path(req['workspace']), Path(req['model'])))
    _s0_check(current and current['fingerprint'] == req['sourceHash'] and current['dirty'] is False
              and current['root'] == site['sglang']['path'] and current['pythonPath'] == site['sglang']['pythonpath']
              and current['commit'] == site['sglang']['commit'], 'SGLang 源码发生变化')
    tools = l3_model_tools(engine)
    _, size = tools['require_model'](site)
    # drive.py supports session resume; this approval always requires a fresh measurement.
    _s0_check(not (run / 'S0/smoke').exists() and not (run / 'S0/smoke.json').exists()
              and _s0_read(run / 'site.json') == raw, '参考测量已存在或站点已变化')
    progress('smoke')
    if tools['fixed_gpu'](site, driver, size)['busy']:
        raise ValueError('所选 GPU 已被占用，请重新选择空闲 GPU。')
    try:
        with socket.socket() as sock:
            sock.bind(('127.0.0.1', site['port']))
    except OSError as exc:
        raise ValueError('启动端口已不可用，请更换端口。') from exc
    execute([runtime, drive, 'smoke', '--run', run, '--no-wait'], cwd=cwd, timeout=1800)
    progress('verify')
    _s0_scripts(run, driver)
    return run, l3_review(run, False)


def _s0_replay(summary, replay, requests):
    _s0_check(summary['zero_errors'] is True and summary['output_lengths_ok'] is True
              and summary['requests'] == 41 and len(replay) == len(summary['phases']) == 2
              and len(requests) >= 40, '冒烟请求数、错误或长度异常')
    longest = dict(max(requests, key=lambda r: r['input_len']), cls='cold_smoke', expected_hit=0.0)
    for i, (name, tag, speed, expected) in enumerate((('first40', 'smoke-fast', 4, requests[:40]),
                                                      ('cold_longest', 'smoke-longest', 1, [longest]))):
        phase, result = summary['phases'][i], replay[i]
        _s0_check(phase['name'] == name and result['tag'] == tag and result['speed'] == speed
                  and phase['requests'] == len(result['rows']) == len(expected), '冒烟必须包含前 40 条和冷启动最长请求')
        for row, original in zip(result['rows'], expected):
            _s0_check('error' not in row and type(row['completion_tokens']) is int
                      and row['completion_tokens'] == row['output_len'] > 0
                      and all(row[k] == original[k] for k in ('id', 'input_len', 'output_len', 'cls', 'expected_hit')),
                      '请求错误、顺序异常或输出长度不符')


def _s0_review(run, registered):
    # Never follow filenames supplied by a manifest. Hash the same bytes we parse.
    state = json.loads(_s0_read(run / 'state.json'))
    docs, evidence = {}, {}
    for name in _S0_EVIDENCE:
        data = _s0_read(run / name)
        evidence[name] = hashlib.sha256(data).hexdigest()
        if name not in ('S0/probes.json', 'S0/workload-dev.json'):
            docs[name] = json.loads(data)
    site, digest = docs['site.json'], evidence['site.json']
    _s0_check(state['site'] == str(run / 'site.json') and state['site_source'] == str(run.parent / 'site.json')
              and state['site_sha256'] == digest == _s0_sha(run.parent / 'site.json') and state['holdout']
              and not state['baseline'] and not site['gates'].get('stress'), '站点快照不匹配')
    selection, freeze = docs['S0/benchmark-selection.json'], docs['S0/freeze.json']
    _s0_check(selection['decision'] == 'continue' and selection['benchmark'] == _S0_PROTOCOL
              and selection['user_response'] == _S0_APPROVAL and selection['quality'] == site['quality']
              and selection['site_sha256'] == digest and freeze['site'] == site, 'GSM8K 选择与冻结配置不一致')
    files = {str(run / 'site.json'): digest}
    for name, key in _S0_INPUTS.items():
        relative = f'S0/{name}.json'
        files[str(run / relative)] = evidence[relative]
        _s0_check(freeze[key + '_sha256'] == evidence[relative], name)
    _s0_check(freeze['workload_sha256'] != freeze['dev_workload_sha256'], '开发负载重复')
    quality = run.parent / 'quality'
    for key, filename in _S0_QUALITY.items():
        path = quality / filename
        _s0_check(site['quality'][key] == str(path), filename)
        files[str(path)] = _s0_sha(path)
    provenance = _s0_read(quality / 'provenance.json')
    origin = json.loads(provenance)
    split = freeze['quality_split']
    _s0_check(files == freeze['files'] and origin['n_tasks'] == 1319
              and files[site['quality']['inputs']] == site['quality']['input_sha256']
              == freeze['quality_input_sha256'] == origin['input_sha256']
              and sorted(split['dev'] + split['holdout']) == list(range(1319))
              and all(len(split[k]) == split[k + '_size'] >= 2 for k in ('dev', 'holdout')), 'GSM8K 冻结文件或分组不一致')
    source = _s0_launch(site, docs['S0/launch-confirmation-0.json'])
    contract, launch = docs['S0/smoke-frozen.json'], docs['S0/smoke/launch.json']
    _s0_check(contract['stage'] == 'smoke' and contract['site_sha256'] == digest
              and contract['files'][str(run / 'S0/freeze.json')] == evidence['S0/freeze.json']
              and contract['sglang_source'] == docs['sglang-source.json']['state'] == launch['sglang_source'] == source
              and launch['sglang'] == site['sglang'] and launch['server_env'] == site['server']['env']
              and not launch['cand'] and not contract['baseline'] and contract['candidate'] is None
              and launch['argv'] == [site['python'], str(Path(launch['argv'][1]).with_name('server.py')),
                                     *site['server']['args'], '--host', '127.0.0.1', '--port', str(site['port'])]
              and launch['argv'][1] in contract['files'], '实际启动与确认的参数或源码不一致')
    outputs = {name: evidence['S0/smoke/' + name] for name in _S0_OUTPUTS}
    _s0_check(docs['S0/smoke/done.json']['files'] == outputs
              and docs['S0/smoke/summary.json'] == docs['S0/smoke.json'], '冒烟原始记录与摘要不一致')
    _s0_replay(docs['S0/smoke.json'], docs['S0/smoke/replay.json'], docs['S0/workload.json']['requests'])
    stages = state.pop('stages')
    if registered:
        _s0_check(set(stages) == {'S0'} and stages['S0']['evidence'] == evidence, 'S0 登记证据不一致')
    else:
        _s0_check(stages == {}, '参考站点已登记')
    state.pop('updated')  # Native done only changes stages and updated.
    seal = hashlib.sha256(json.dumps([state, evidence, hashlib.sha256(provenance).hexdigest()],
                                     sort_keys=True, allow_nan=False).encode()).hexdigest()
    return dict(requests=41, zeroErrors=True, outputLengthsOk=True, seal=seal)


def l3_review(run, registered):
    try:
        return _s0_review(run, registered)
    except (OSError, KeyError, TypeError, IndexError, AttributeError, json.JSONDecodeError) as exc:
        raise ValueError('S0 证据缺失或格式错误，请重新生成参考站点。') from exc


def l3_register(req, run, execute):
    driver = Path(req['driver'])
    _s0_scripts(run, driver)
    registered = 'S0' in json.loads(_s0_read(run / 'state.json'))['stages']
    review = l3_review(run, registered)
    _s0_check(req['seal'] == review['seal'], '证据与本次确认不符，请重新复核')
    if not registered:
        execute([req['interpreter'], driver, 'done', '--run', run, '--stage', 'S0', '--evidence', *_S0_EVIDENCE],
                cwd=driver.parent.parent, timeout=60)
        _s0_check(l3_review(run, True) == review, '登记期间证据发生变化')
    return review
