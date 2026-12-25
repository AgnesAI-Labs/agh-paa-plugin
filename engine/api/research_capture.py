"""修改：保留原有投影补采，按新授权响应开发会话提交的本轮热点需求。"""
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys

from tools.lt_capture import demand, research
from .dev_candidate import dump, read, require, sha
from .development import ROOT, note, progress, run_child
from .s3_auto import LT_VALIDATION


def capture(run, driver, site, attempt, *, lines=None):
    # 新增：复用续跑时的显存、端口、占用检查。实际启动前 collect 再加锁核对授权。
    from .dev_s4 import DEV_WORKER
    from .gpu_inventory import GPU_DISCOVERY
    from .run_control import RESUME_GPU_CHECK
    require(driver == (ROOT/'drivers/source-override-code/bin/run.py').resolve(),
            '自动补采需要使用本项目的实验驱动')
    ns = dict(Path=Path, json=json, sys=sys, os=os, subprocess=subprocess)
    exec(GPU_DISCOVERY + RESUME_GPU_CHECK + DEV_WORKER, ns)
    ns['check_resume_gpu'](run, driver, read(run/'state.json'))
    env = ns['dev_environment'](site)
    # 与驱动一致，保留站点 CUDA 工具链和原有 PATH。
    for key, value in site.get('remote_env', {}).items():
        env[key] = value.replace('$PATH', env.get('PATH', ''))
    env['PYTHONDONTWRITEBYTECODE'] = '1'
    command = [site['python'], '-B', str(ROOT/'tools/lt_capture/collect.py'),
               '--run', str(run), '--research', '--capture']
    # 新增：只把已经核实的行号交给固定采集器，模型不能指定命令或设备。
    if lines:
        command.extend(['--demand-lines', *map(str, lines)])
    log = run/'S3/development/capture.log'
    progress(run, 'running', 'capture', attempt, f'原版回放核对 S2 行 {lines}' if lines else '')
    # 补采目录由 collect 在消耗启动确认前独占创建。预检失败可以修复后重试。
    require(not log.is_symlink(), '补采日志不可重定向')
    with log.open('ab') as output:
        result = run_child(command, env=env, cwd=ROOT, stdout=output,
                           stderr=subprocess.STDOUT, timeout=None)
    if result.returncode:
        with log.open('rb') as stream:
            stream.seek(max(0, log.stat().st_size-2048))
            lines = stream.read().decode('utf-8', errors='replace').strip().splitlines()
        raise ValueError('原版补采未完成，保留现场。' + note(lines[-1] if lines else '请查看 capture.log'))


def ensure_capture(run, driver, site, state, attempt):
    # 新增：无授权或没有可补采的热点时正常研究，不调用 GPU 工具。
    if state.get('candidate_policy') != 'research_only' or state.get('auto_capture') is not True:
        return None
    rows = research.matching_rows(run, site)
    if not rows:
        return None
    dest = run/'S3/lt-capture'
    summary = run/'S3/development/projections.json'
    require(dest.resolve() == dest and summary.resolve() == summary, '补采路径不可重定向')
    progress(run, 'running', 'capture_check', attempt)
    ns = dict(run=run, site=run/'site.json', read=read, sha=sha, Path=Path,
              json=json, re=re, hashlib=hashlib)
    exec(LT_VALIDATION, ns)
    families = [
        dict(family='square', layers=['self_attn.o_proj','linear_attn.out_proj'],
             m=[1,2,4,8,12,16], n=4096, k=4096),
        dict(family='down', layers=['mlp.down_proj'], m=[2,4,8,12,16], n=4096, k=12288),
    ]
    evidence = dict(shape_families=families, weight_layer_ids=ns['lt_weight_layers'](families),
                    signature_map=research.signatures(), matched_kernels=rows)
    if not dest.exists():
        require(not summary.exists(), '补采原始资料缺失，不能重复占卡')
        capture(run, driver, site, attempt)
    progress(run, 'running', 'capture_analysis', attempt)
    require(dest.is_dir(), '补采未生成报告，保留现场')
    ns['lt_capture_evidence'](evidence, research.SIGNATURE_SHA256)
    material = evidence['supplemental_capture']
    # 只给 AI 已配对的统计和对应的 S2 行号，不传原始跟踪、权重或主机信息。
    signatures = evidence['signature_map'][research.KEY]
    dims = ('grid_x','grid_y','grid_z','block_x','block_y','block_z')
    material['s2_lines'] = [
        dict(line=row['line'], signature=signatures.index([row['name'], *(int(row[k]) for k in dims)]))
        for row in rows
    ]
    if summary.exists():
        require(read(summary) == material, '本轮补采摘要与原始资料不一致')
    else:
        temp = summary.with_suffix('.tmp')
        require(not temp.is_symlink(), '补采摘要不可重定向')
        dump(temp, material)
        temp.replace(summary)
    return material


def load_captures(run, context, frozen):
    """新增：续跑或修复前核验曾经使用的结果。已损坏、中断的回放不能自动覆盖。"""
    from .dev_s4 import verify_demand_capture
    root = run/'S3/demand'
    summary = run/'S3/development/captures.json'
    require(root.resolve() == root and summary.resolve() == summary, '按需补采路径不可重定向')
    if not summary.exists():
        require(not root.exists() or not any(root.iterdir()), '按需补采未完成或摘要丢失，保留现场')
        return
    frozen['demand_sha256'] = sha(summary)
    verify_demand_capture(run, read(run/'state.json'), frozen)
    data = read(summary)
    require({f.name for f in root.iterdir()} == {entry['key'] for entry in data['captures']},
            '按需补采有未完成的记录，保留现场')
    # 同一份大追踪库可能对应多项分析，只读一次。
    checked = {}
    for item in data['captures']:
        report = read(root/item['key']/'report.json')
        expected = demand.artifact_names(item['mode'], item['key'])
        require(set(expected) == set(report['artifacts']), '按需补采缺少原始记录')
        for name in expected:
            if name not in checked:
                checked[name] = demand.file_sha(run/name)
            require(checked[name] == report['artifacts'][name], '按需补采原始记录已变化')
    dump(context/'captures.json', data)
    require(sha(context/'captures.json') == frozen['demand_sha256'], '按需补采摘要不一致')


def fulfill(run, driver, site, context, frozen, request, attempt):
    """新增：按实测行号去重，只有需要独立回放的未采行才占卡。"""
    from .dev_s4 import verify_demand_capture
    state = read(run/'state.json')
    require(demand.authorized(state) and str(site['gpus']).isdigit(), '本实验未授权按需补采或不是单卡任务')
    require(isinstance(request, dict) and set(request) == {'mode','lines','reason'}
            and request['mode'] in ('latency','replay') and isinstance(request['reason'], str)
            and 1 <= len(request['reason'].strip()) <= 480, '请按补采格式填写方式、热点行号和原因')
    lines = demand.validate_lines(run, request['lines'])
    mode = request['mode']
    trace = run/demand.ORIGINAL
    require(trace.resolve() == trace, '原始追踪路径不可重定向')
    if mode == 'latency' and not trace.exists():
        mode = 'replay'  # 没有原始追踪时允许回放，已有但不合格的数据不能被掩盖。
    summary = run/'S3/development/captures.json'
    verify_demand_capture(run, state, frozen)
    items = read(summary)['captures'] if summary.exists() else []
    covered = {i for item in items if item['mode'] == mode for i in item['lines']}
    missing = sorted(set(lines) - covered)
    if not missing:
        progress(run, 'running','capture_analysis',attempt, f'复用 S2 行 {lines} 的补采结果')
        return False
    token = demand.key(mode, missing)
    dest = run/'S3/demand'/token
    require(dest.resolve() == dest and not dest.exists(), '补采目录已存在，保留原始记录')
    progress(run,'running','capture_check',attempt, f'核对 S2 行 {missing}。'+note(request['reason']))
    if mode == 'replay':
        capture(run, driver, site, attempt, lines=missing)
    else:
        progress(run,'running','capture_analysis',attempt, f'分析原 S2 追踪第 {missing} 行')
        demand.save_report(run, mode, missing, dest)
    require(dest.resolve() == dest and (dest/'complete.json').is_file(), '按需补采未完成，保留现场')
    digest = demand.file_sha(dest/'report.json')
    require(not (dest/'complete.json').is_symlink() and read(dest/'complete.json') == {'report_sha256':digest},
            '按需补采完成记录不一致')
    report = read(dest/'report.json')
    require(report['mode'] == mode and report['lines'] == missing and report['run'] == run.name,
            '补采报告与本轮请求不符')
    items.append(dict(key=token, mode=mode, lines=missing, rows=report['rows'], report_sha256=digest))
    temp = summary.with_suffix('.tmp')
    require(not temp.is_symlink() and not summary.is_symlink(), '补采摘要不可重定向')
    dump(temp, dict(captures=items))
    temp.replace(summary)
    frozen['demand_sha256'] = sha(summary)
    verify_demand_capture(run, read(run/'state.json'), frozen)
    dump(context/'captures.json', dict(captures=items))
    return True
