"""新增：按本次 S2 解码热点提取分布，或登记一次独立的原版回放。"""
import csv
import hashlib
import json
from pathlib import Path

if __package__:
    from . import metrics
else:
    import metrics


ORIGINAL = 'S2/DIAG_NSYS/trace.sqlite'
INPUTS = ('site.json','sglang-source.json','S2/kernels.csv','S2/breakdown.json',
          'S3/api-screening/summary.json')


def authorized(state):
    return (state.get('candidate_policy') == 'research_only'
            and state.get('auto_capture') is True and state.get('capture_policy') == 'on_demand')


def validate_lines(run, lines):
    """只接受实际交给 AI 的热点行号，不能由草稿指定 SQL、文件、命令或设备。"""
    if (not isinstance(lines, list) or not 1 <= len(lines) <= 100
            or any(type(i) is not int or i < 2 for i in lines)):
        raise ValueError('按需补采需要本轮 S2 解码热点的整数行号')
    profile = json.loads((run/'S2/breakdown.json').read_bytes())
    if (profile.get('mode') != 'nvtx_batch' or profile.get('coverage_pass') is not True
            or not 95 <= profile['coverage_pct'] <= 100):
        raise ValueError('本轮 S2 未通过批次归属检查，无法按行补采')
    with (run/'S2/kernels.csv').open(encoding='utf-8', newline='') as f:
        shares = {i:float(r['pct_all_gpu']) for i,r in enumerate(csv.DictReader(f),2)
                  if r['batch_type'].startswith('DECODE') and float(r['pct_all_gpu']) > 0}
    top = sorted(shares, key=lambda i:-shares[i])[:100]
    if not set(lines).issubset(top):
        raise ValueError('补采行号必须来自本轮热点清单，不能指定其他数据')
    return sorted(set(lines))


def key(mode, lines):
    data = json.dumps([mode, sorted(set(lines))], separators=(',',':')).encode()
    return hashlib.sha256(data).hexdigest()[:32]


def artifact_names(mode, token):
    if mode == 'latency':
        return [ORIGINAL]
    prefix = 'S3/demand/' + token + '/'
    return [prefix + name for name in ('demand-frozen.json','launch-confirmation-0.json',
            'DEMAND_NSYS/trace.sqlite','DEMAND_NSYS/P1.json','DEMAND_NSYS/launch.json','DEMAND_NSYS/done.json')]


def file_sha(path):
    # 按块读追踪库，避免把整个数据库加载进内存。
    if path.resolve() != path or not path.is_file():
        raise ValueError('补采证据缺失或路径被重定向')
    return metrics.attribute.sha(path)


def save_report(run, mode, lines, dest):
    """只有采样完整、确实命中所需内核时才写完成标记。"""
    token = key(mode, lines)
    if dest != run/'S3/demand'/token or dest.resolve() != dest:
        raise ValueError('补采目录与本次请求不一致')
    original = mode == 'latency'
    trace = run/ORIGINAL if original else dest/'DEMAND_NSYS/trace.sqlite'
    inputs = INPUTS if original else INPUTS + ('S0/freeze.json','S0/workload.json','S2/diagnose-frozen.json')
    pinned = {name:file_sha(run/name) for name in inputs}
    rows = metrics.measure(run, trace, lines, original=original)
    artifacts = {name:file_sha(run/name) for name in artifact_names(mode, token)}
    if any(file_sha(run/k) != v for k,v in pinned.items()):
        raise ValueError('分析期间本轮输入已变化')
    data = dict(run=run.name, mode=mode, lines=lines, rows=rows, inputs=pinned, artifacts=artifacts)
    if original:
        dest.mkdir(parents=True, exist_ok=False)
    with (dest/'report.json').open('x', encoding='utf-8') as f:
        json.dump(data, f, allow_nan=False, ensure_ascii=False)
    with (dest/'complete.json').open('x', encoding='utf-8') as f:
        json.dump(dict(report_sha256=file_sha(dest/'report.json')), f)


def finish_replay(run, lines, dest, used):
    if used != dest/'launch-confirmation-0.json' or used.resolve() != used:
        raise ValueError('本轮回放缺少单独的启动确认')
    save_report(run, 'replay', lines, dest)
