"""新增：独立识别本轮可补采的 BF16 解码投影，不依赖候选补丁或清单。"""
import csv
import hashlib
import json
import math
from pathlib import Path


SIGNATURE_SHA256 = '9d72a9b56de2f4c1b47baac5ce33a5a8c28325edfd8046fc6477e55d7a82e01b'
SIGNATURE_FILE = Path(__file__).resolve().parents[2]/'delivery/lt-small-dense-inputs/signature-map.json'
KEY = 'down|linear_out|o|lt_small_dense'


def signatures():
    # 只读取运算名称及启动网格。此处不导入、不执行任何已有补丁。
    raw = SIGNATURE_FILE.read_bytes()
    if hashlib.sha256(raw).hexdigest() != SIGNATURE_SHA256:
        raise ValueError('补采使用的运算签名表已变化')
    return json.loads(raw)


def matching_rows(run, site):
    """仅返回本轮同签名、达到初筛下限的解码记录，不推断层号或实际收益。"""
    stack = site['stack']
    model = stack['model']
    if (not str(site['gpus']).isdigit() or stack['gpu'].get('sm') != 'SM120'
            or model.get('quant') != 'BF16'):
        return []
    config = json.loads((Path(model['path'])/'config.json').read_bytes())
    text = config.get('text_config') or config
    if (config.get('model_type') != 'qwen3_5' or text.get('hidden_size') != 4096
            or text.get('intermediate_size') != 12288):
        return []
    profile = json.loads((run/'S2/breakdown.json').read_bytes())
    if profile.get('mode') != 'nvtx_batch':
        return []
    if profile.get('coverage_pass') is not True or not 95 <= profile['coverage_pct'] <= 100:
        raise ValueError('原版 S2 覆盖率未通过')
    known = {tuple(sig) for sig in signatures()[KEY]}
    dims = ('grid_x','grid_y','grid_z','block_x','block_y','block_z')
    with (run/'S2/kernels.csv').open(encoding='utf-8', newline='') as f:
        rows = [dict(row, line=i) for i,row in enumerate(csv.DictReader(f), 2)
                if row['batch_type'].startswith('DECODE')
                and (row['name'], *(int(row[d]) for d in dims)) in known]
    shares = [float(row['pct_all_gpu']) for row in rows]
    threshold = site['gates']['hit_gain_bound_min']
    if (not 0 <= threshold <= 1 or any(not 0 <= v <= 100 for v in shares)
            or math.fsum(shares) > 100):
        raise ValueError('原版 S2 签名占比或初筛下限无效')
    return rows if math.fsum(shares) >= threshold * 100 and any(shares) else []
