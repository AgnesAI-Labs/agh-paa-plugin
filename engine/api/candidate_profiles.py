"""受信的补丁配置与当前实验兼容性。候选包来自服务端，不能由 API 传入代码。"""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1] / 'delivery'
PROFILES = json.loads((ROOT / 'candidates.json').read_bytes())

# 新增：列表展示、自动准备和实际送审共用相同的兼容规则。
COMPATIBILITY = "profiles = " + repr(PROFILES) + "\n" + r"""
# 修改：预检和 S3 复用同一份匹配规则，预检额外列出可选卡数。
def matching_profiles(site, base):
    import hashlib, json
    from pathlib import Path
    if base.get('clean') is not True:
        return []
    model = site['stack']['model']
    config = Path(model['path'])/'config.json'
    if not config.is_file() or config.is_symlink():
        return []
    raw = config.read_bytes()
    digest = hashlib.sha256(raw).hexdigest()
    if model.get('config_sha256',digest)!=digest:
        return []
    cfg = json.loads(raw)
    text = cfg.get('text_config') or cfg
    # 修改：新任务按补丁实际支持的 SM 匹配。只有未记录架构的旧任务才按原型号匹配。
    gpu = site['stack']['gpu']
    def matches_gpu(rule):
        if 'sm' in gpu:
            return gpu['sm'] in rule['gpu_arch']
        return gpu.get('model') == rule['legacy_gpu']
    return [cid for cid, rule in profiles.items()
            if rule['commit']==base.get('commit') and rule['quant']==model.get('quant')
            and matches_gpu(rule)
            and rule['architecture']==cfg.get('model_type')
            and all(text.get(k)==v for k,v in rule['dimensions'].items())
            and rule.get('config_sha256',digest)==digest]

def compatible_candidates(site, base):
    tp = len(str(site['gpus']).split(','))
    return [cid for cid in matching_profiles(site, base) if tp in profiles[cid]['tp']]
"""

# 新增：只提供提示，仍可进行基线测量和热点分析。正式候选继续在 S3 复核。
PATCH_ADVICE = COMPATIBILITY + r"""
def patch_advice(site, reference):
    import json
    from pathlib import Path
    try:
        if not reference:
            raise ValueError('缺少参考实验')
        base = json.loads((Path(reference)/'sglang-source.json').read_bytes())['state']
        matches = matching_profiles(site, base)
        counts = sorted({n for cid in matches for n in profiles[cid]['tp']})
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        return dict(patch_warning='当前无法核对参考环境，暂不能确认补丁是否匹配。')
    count = len(str(site['gpus']).split(','))
    warning = None
    if not counts:
        warning = '当前模型、显卡架构和源码版本组合暂无匹配的补丁。'
    elif count not in counts:
        choices = '、'.join(map(str, counts))
        warning = f'已选 {count} 张卡，当前配置的已有补丁支持 {choices} 张卡。'
    return dict(patch_gpu_counts=counts, patch_warning=warning)
"""
