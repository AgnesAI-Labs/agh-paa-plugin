"""新增：按 S2 行号复用原版 NVTX 归属，提取单次内核耗时和该批次的最长上下文。"""
import csv
import importlib.util
import json
import math
from pathlib import Path
import sqlite3

# 按固定文件加载同一份驱动，包导入和独立采集脚本不依赖当前目录。
_DRIVER = Path(__file__).resolve().parents[2]/'drivers/source-override-code/bin/attribute.py'
_spec = importlib.util.spec_from_file_location('paa_capture_attribute', _DRIVER)
attribute = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(attribute)
_DIMS = ('grid_x','grid_y','grid_z','block_x','block_y','block_z')


def measure(run: Path, trace: Path, lines: list[int], *, original: bool) -> list[dict]:
    """只按同一内核、网格、批次类型和批量归集。新回放允许调用次数变化。"""
    if (not lines or any(type(i) is not int or i < 2 for i in lines)
            or len(set(lines)) != len(lines)):
        raise ValueError('请指定不重复的 S2 数据行号')
    if not trace.is_file() or trace.resolve() != trace.absolute() or run.resolve() not in trace.parents:
        raise ValueError('原版追踪缺失或路径被重定向')
    try:
        profile = json.loads((run/'S2/breakdown.json').read_bytes())
        with (run/'S2/kernels.csv').open(encoding='utf-8', newline='') as f:
            rows = {i:r for i,r in enumerate(csv.DictReader(f), 2) if i in lines}
        if len(rows) != len(lines):
            raise ValueError('S2 行号不存在')
        keys = {(r['name'], *(int(r[d]) for d in _DIMS), r['batch_type'], int(r['bs'])):i
                for i,r in rows.items()}
        if len(keys) != len(lines):
            raise ValueError('S2 追踪目标重复')
        samples = {i:([],[]) for i in lines}

        def collect(key, duration, context):
            if key in keys:
                times, contexts = samples[keys[key]]
                times.append(duration)
                contexts.append(context)

        report, _ = attribute.analyze(trace, None, device=profile.get('device', 0),
                                      pid=profile.get('pid') if original else None, on_sample=collect)
    except (OSError, sqlite3.Error, KeyError, TypeError, json.JSONDecodeError, csv.Error):
        raise ValueError('S2 数据或追踪库无法读取') from None
    if original:
        # 按唯一的文件名取冻结指纹，兼容实验目录迁移，不向开发会话暴露主机路径。
        pinned = [v for p,v in profile.get('inputs', {}).items() if p.replace('\\','/').split('/')[-1]=='trace.sqlite']
        if pinned != [report['inputs'][str(trace.resolve())]]:
            raise ValueError('S2 原始追踪指纹缺失或不一致')
    if not report['coverage_pass'] or not 95 <= report['coverage_pct'] <= 100:
        raise ValueError('补采追踪的批次覆盖率不达标')

    results = []
    for line in lines:
        row = rows[line]
        times, contexts = samples[line]
        count, total = len(times), sum(times)
        if not count or total <= 0:
            raise ValueError(f'追踪未命中 S2 第 {line} 行的有效调用')
        if original and (int(row['count']) != count or float(row['total_ms']) != total/1e6):
            raise ValueError(f'S2 第 {line} 行调用次数或总耗时与原始追踪不一致')
        # 分位数使用近秩法。上下文按命中的内核调用统计，不代表独立请求数。
        times.sort()
        contexts.sort()
        median = (count-1)//2
        results.append(dict(line=line, count=count, bs=int(row['bs']), total_ms=total/1e6,
                            p50_us=times[median]/1e3, p95_us=times[math.ceil(count*.95)-1]/1e3,
                            mean_us=total/count/1e3, max_us=times[-1]/1e3,
                            ctx_min=contexts[0], ctx_p50=contexts[median], ctx_max=contexts[-1]))
    return results
