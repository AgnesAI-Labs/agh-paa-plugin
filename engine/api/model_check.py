"""在 PAA 主机上执行的模型预检，与阶段 worker 共用。"""

from .gpu_inventory import GPU_DISCOVERY

# 新增：接口和实验主机共用同一规则。保留模型标识，完整路径允许中文、空格和隐藏的上级目录。
MODEL_REFERENCE = (r"(?:(?:Qwen/)?[A-Za-z0-9][A-Za-z0-9_.+-]{0,159}"
                   r"|/(?:\.*[\w@+-][\w .@+-]*/)*\w[\w .@+-]*/?)")

# 新增：模型预检和 S0 实际启动均在实验主机核对 GPU 可见性。
MODEL_CHECK = GPU_DISCOVERY + f"\nMODEL_REFERENCE = {MODEL_REFERENCE!r}\n" + r"""
import json
import subprocess
import sys
from pathlib import Path

# 修改：模型标识仍在原目录查找，完整路径由实验主机检查。
import hashlib
import re

def model_leaf(identifier):
    if not isinstance(identifier, str) or len(identifier) > 4095 or not re.fullmatch(MODEL_REFERENCE, identifier):
        raise ValueError('请选择列表中的模型，或填写以 / 开头的完整模型目录，不允许 . 或 .. 路径段')
    return identifier.rstrip('/').split('/')[-1]

def requested_directory(template, identifier):
    # 新增：只计算目标目录，重复提交时不依赖模型仍然在线。
    leaf = model_leaf(identifier)
    if identifier.startswith('/'):
        return Path(identifier)
    return Path(template['stack']['model']['path']).parent / leaf

def model_info(directory):
    config = directory/'config.json'
    if directory.is_symlink() or config.is_symlink() or not config.is_file():
        raise ValueError('模型目录不存在或缺少本地 config.json')
    raw = config.read_bytes()
    c = json.loads(raw)
    if not isinstance(c, dict):
        raise ValueError('模型配置格式不正确')
    text = c.get('text_config') or c
    if not isinstance(text, dict):
        raise ValueError('模型缺少文本配置')
    q = c.get('quantization_config') or text.get('quantization_config') or {}
    if not isinstance(q, dict):
        raise ValueError('无法识别量化配置')
    method = str(q.get('quant_method') or '').lower()
    dtype = text.get('dtype') or text.get('torch_dtype') or c.get('dtype') or c.get('torch_dtype')
    precision = {'bfloat16':'BF16','float16':'FP16','float32':'FP32'}.get(dtype)
    if q:
        precision = str(q.get('quant_algo') or method).upper()
        if method == 'compressed-tensors':
            groups = list((q.get('config_groups') or {}).values())
            modes = {((g.get('weights') or {}).get('type'), (g.get('weights') or {}).get('num_bits')) for g in groups}
            if modes == {('float',8)}:
                precision = 'FP8'
            elif modes == {('float',4)} and 'nvfp4' in str(q.get('format','')).lower():
                precision = 'NVFP4'
    architecture = c.get('model_type') or text.get('model_type')
    if not architecture or not precision:
        raise ValueError('无法从配置识别模型架构或精度')
    # 优先使用模型声明的参数量，目录中的 B/T 只作为估算值。
    count = c.get('num_parameters') or text.get('num_parameters')
    size = re.search(r'(?:^|[-_])([0-9]+(?:\.[0-9]+)?)([bt])(?=[-_.]|$)',directory.name,re.I)
    params = count/1e9 if isinstance(count,(int,float)) and count>0 else (
        float(size[1]) * (1000 if size[2].lower()=='t' else 1) if size else None)
    return dict(architecture=architecture, quant=precision, method=method,
                params_b=params, config_sha256=hashlib.sha256(raw).hexdigest(),
                vocab_size=text.get('vocab_size'), context=text.get('max_position_embeddings'),
                heads=text.get('num_attention_heads'), kv_heads=text.get('num_key_value_heads'),
                hybrid=bool(text.get('linear_num_value_heads') or text.get('linear_num_key_heads')),
                vision=bool(c.get('vision_config')), moe=bool(text.get('num_experts')))

def check_custom_directory(directory):
    # 新增：手填目录及其分词器、模板不能指向别处，保留旧任务的既有检查。
    if not directory.is_absolute() or directory.resolve(strict=True) != directory:
        raise ValueError('请填写模型的真实目录，不要使用符号链接')
    for name in ('tokenizer.json','tokenizer.model','tokenizer_config.json','chat_template.jinja'):
        if (directory/name).is_symlink():
            raise ValueError('分词器和对话模板不能是符号链接')

def model_directory(template, identifier):
    # 修改：校验真实目录，防止路径中的链接把模型指向别处。
    directory = requested_directory(template, identifier)
    if not directory.is_absolute() or not directory.is_dir():
        raise ValueError('服务器未找到该模型目录')
    if identifier.startswith('/'):
        check_custom_directory(directory)
    elif directory.is_symlink():
        raise ValueError('服务器未找到该模型目录')
    return directory

def validate_protocol(site, directory, info, count=None):
    # 新增：实测负载用 [1000,100000) 的词元和冻结的上下文长度。
    if (info['params_b'] or 0) >= 2400:
        raise ValueError('模型参数量达到或超过 2.4T')
    if not isinstance(info['vocab_size'],int) or info['vocab_size'] < 100000:
        raise ValueError('词表无法承载当前测试集的词元编号，需要适配测试集')
    if not isinstance(info['context'],int) or info['context'] < site['workload']['ctx']:
        raise ValueError('模型支持的上下文长度不足，无法使用当前长文本测试集')
    if not any((directory/n).is_file() for n in ('tokenizer.json','tokenizer.model')):
        raise ValueError('缺少本地分词器')
    if not (directory/'chat_template.jinja').is_file():
        tok = directory/'tokenizer_config.json'
        if not tok.is_file() or not json.loads(tok.read_bytes()).get('chat_template'):
            raise ValueError('模型缺少对话模板')
    if count:
        heads,kv = info['heads'],info['kv_heads']
        if (heads and heads % count) or (kv and kv % count and count % kv):
            raise ValueError('模型注意力头数与所选 GPU 张数不匹配')

def model_site(template, identifier, count=None):
    # 新增：只替换模型相关参数，运行环境、负载和验收规则继承已核准模板。
    import copy
    model = template['stack']['model']
    leaf = model_leaf(identifier)
    if 'path' not in model:
        raise ValueError('Site does not match the request')
    directory = model_directory(template, identifier)
    info = model_info(directory)
    validate_protocol(template, directory, info, count)
    # 修改：同名异址也必须重建启动参数，不能沿用原模型的受信设置。
    if leaf == model['name'] and directory == Path(model['path']):
        if info['quant'] != model['quant']:
            raise ValueError('原始模板与模型权重配置不符')
        return template
    result = copy.deepcopy(template)
    arch = ['hybrid','gdn'] if info['hybrid'] else ['full_attention']
    arch.append('moe' if info['moe'] else 'dense')
    if info['vision']:
        arch.append('multimodal')
    result['stack']['model'] = dict(name=leaf, path=str(directory), quant=info['quant'],
        arch=arch, draft=None, checkpoint_sha256=None, architecture=info['architecture'],
        config_sha256=info['config_sha256'])
    # 新增：记录目录来源，启动和恢复按原方式核对，旧任务仍按列表名称处理。
    if identifier.startswith('/'):
        result['stack']['model']['custom_path'] = True
    result['name'] = leaf
    result['source'] = result['stack']['source'] = result['server']['source'] = 'PAA 自动读取本机模型配置 ' + leaf
    args = result['server']['args']
    args[args.index('--model-path')+1] = str(directory)
    if '--served-model-name' in args:
        args[args.index('--served-model-name')+1] = leaf.lower()
    if '--trust-remote-code' in args:
        args.remove('--trust-remote-code')
    for flag in ('--chat-template','--quantization','--tokenizer-path'):
        if flag in args:
            i = args.index(flag)
            del args[i:i+2]
    if (directory/'chat_template.jinja').is_file():
        args.extend(['--chat-template', str(directory/'chat_template.jinja')])
    if info['method']=='modelopt' and info['quant']=='NVFP4':
        args.extend(['--quantization','modelopt_fp4'])
    result['server'].get('env',{}).pop('SGLANG_ALLOW_OVERWRITE_LONGER_CONTEXT_LEN',None)
    return result

def require_model(site):
    # 修改：以本次冻结的模型和启动参数为准，同时检查配置指纹。
    model = site['stack']['model']
    directory = Path(model['path'])
    args = site['server']['args']
    # 新增：启动和恢复时重新检查手填路径，避免预检之后把上级目录换成链接。
    if model.get('custom_path'):
        check_custom_directory(directory)
    info = model_info(directory)
    leaf = model['name'] if model.get('custom_path') else model_leaf(model['name'])
    if (leaf != directory.name or info['quant'] != model['quant']
            or model.get('config_sha256',info['config_sha256']) != info['config_sha256']
            or '--model-path' not in args or args[args.index('--model-path')+1] != str(directory)):
        raise ValueError('模型、精度或启动路径与冻结配置不一致')
    validate_protocol(site, directory, info, len(str(site['gpus']).split(',')))
    return check_weights(directory)

def check_weights(directory):
    # 修改：同时兼容单文件和带索引的分片权重。
    index = directory/'model.safetensors.index.json'
    if not index.exists():
        shards = {'model.safetensors':None}
    else:
        if index.is_symlink():
            raise ValueError('权重索引不能是符号链接')
        data = json.loads(index.read_bytes())
        weights = data.get('weight_map') if isinstance(data,dict) else None
        if not isinstance(weights, dict) or not weights:
            raise ValueError('权重索引缺少 weight_map')
        shards = {}
        for tensor, name in weights.items():
            if not isinstance(name,str) or Path(name).name!=name or not name.endswith('.safetensors'):
                raise ValueError('权重索引含无效分片名称')
            shards.setdefault(name,set()).add(tensor)
    missing = [name for name in shards if (directory/name).is_symlink() or not (directory/name).is_file()]
    if missing:
        raise ValueError('模型缺少权重分片：' + '、'.join(missing))
    # 新增：实际张量字节数不含文件头，每个分片只计一次。
    weight_bytes = 0
    for name, tensors in shards.items():
        path = directory/name
        with path.open('rb') as f:
            length = int.from_bytes(f.read(8), 'little')
            if not 0 < length <= min(100_000_000, path.stat().st_size - 8):
                raise ValueError(f'分片头不完整：{name}')
            try:
                header = json.loads(f.read(length))
                if not isinstance(header,dict):
                    raise ValueError('header')
                actual = set(header)-{'__metadata__'}
                if tensors is not None and not tensors.issubset(actual):
                    raise ValueError('missing')
                end = max(header[t]['data_offsets'][1] for t in actual)
                if type(end) is not int or end <= 0 or end != path.stat().st_size - 8 - length:
                    raise ValueError('size')
            except (KeyError, TypeError, ValueError, IndexError) as error:
                raise ValueError(f'权重分片与索引或大小不符：{name}') from error
            weight_bytes += end
    return len(shards), weight_bytes

def allocated_site(site, indices, port, profile=None):
    # 用户选择的卡数同时决定可见 GPU 和张量并行数。
    import copy
    result = copy.deepcopy(site)
    count = len(indices)
    # 修改：卡数不固定，仍要求设备不重复。
    if count < 1 or len(set(indices)) != count:
        raise ValueError('至少选择 1 张 GPU，且卡号不能重复')
    result['gpus'] = ','.join(str(i) for i in indices)
    result['port'] = port
    # 新增：卡数和端口与本次实际分配一致。
    # 修改：新任务使用实际硬件，清除模板里的旧型号和缓存规格。
    if profile is not None:
        if profile['count'] != count:
            raise ValueError('硬件清单与分配卡数不一致')
        result['stack']['gpu'] = copy.deepcopy(profile)
        if 'versions' in result['stack']:
            result['stack']['versions']['driver'] = profile['driver_version']
        result['name'] = f"{result['stack']['model']['name']}-{profile['sm'].lower()}-tp{count}"
    elif 'gpu' in result.get('stack', {}):
        result['stack']['gpu']['count'] = count
    if 'production_listen' in result['server']:
        result['server']['production_listen']['port'] = port
    args = result['server']['args']
    flags = [flag for flag in ('--tp-size', '--tp') if flag in args]
    for flag in flags:
        args[args.index(flag) + 1] = str(count)
    if not flags:
        args.extend(['--tp-size', str(count)])
    return result

def check_group_memory(site, groups, count, weight_bytes):
    # 新增：SGLang 会给运行时预留部分显存。按每卡最低权重需求筛查，实际缓存仍由 S0 验证。
    fraction = 1.0
    args = site['server']['args']
    for i, arg in enumerate(args):
        if arg == '--mem-fraction-static' or str(arg).startswith('--mem-fraction-static='):
            try:
                fraction = float(args[i+1] if arg == '--mem-fraction-static' else arg.split('=',1)[1])
            except (ValueError, TypeError, IndexError) as exc:
                raise ValueError('启动配置中的显存比例无效') from exc
    if not 0 < fraction <= 1:
        raise ValueError('启动配置中的显存比例无效')
    required = (weight_bytes + count - 1) // count
    suitable = []
    for group in groups:
        if len(group) < count:
            continue
        usable = []
        for card in group:
            free = card['memory_free_mib']
            if not card['memory_total_mib'] or free is None or free > card['memory_total_mib']:
                raise ValueError('无法确认 GPU 空闲显存，请重新查询')
            if int(free * 2**20 * fraction) > required:
                usable.append(card)
        suitable.append(usable)
    maximum = max(map(len,suitable),default=0)
    if maximum < count:
        raise ValueError(f'显存不足。权重约 {weight_bytes/2**30:.2f} GiB，选 {count} 张卡，按当前 {fraction*100:g}% '
                         f'的显存比例估算，每张需要超过 {required/fraction/2**30:.2f} GiB 空闲显存。'
                         f'目前最多有 {maximum} 张符合要求，请释放显存或增加卡数')
    return suitable

def fixed_gpu(site, driver, weight_bytes=None):
    # 启动时重新检查冻结的全部卡，避免占用别人的设备。
    indices = str(site['gpus']).split(',')
    args = site['server']['args']
    tp = next((int(args[args.index(f)+1]) for f in ('--tp-size', '--tp') if f in args), 1)
    if not all(i.isdecimal() for i in indices) or len(set(indices)) != tp or len(indices) != tp:
        raise ValueError('冻结卡号与张量并行数不一致')
    # 修改：只认可当前可见、与冻结配置匹配的卡，不能换卡或越过容器限制。
    cards = gpu_cards(site, driver, fixed=True)
    verify_assignment(site, cards)
    chosen = [c for c in cards if str(c['index']) in indices]
    if any(c['reserved'] for c in chosen):
        raise ValueError('选中的 GPU 已被保留')
    busy = any(c['busy'] for c in chosen)
    # 修改：排队结束、实际启动前再次核对指定卡的剩余显存。
    if not busy and weight_bytes is not None:
        check_group_memory(site, [chosen], tp, weight_bytes)
    return dict(gpu_index=int(indices[0]),gpu_indices=list(map(int,indices)),required_gpus=tp,available_gpus=0 if busy else tp,busy=busy)

def gpu_port(site, index):
    # 新增：模板卡保留原端口，其余物理卡各有独立端口。
    base, preferred = int(site['port']), int(str(site['gpus']).split(',')[0])
    if index == preferred:
        return base
    port = base + (index if index > preferred else index + 1)
    if port > 65535:
        raise ValueError('GPU 对应的服务端口超出有效范围')
    return port

def select_gpu(site, driver, count=1, weight_bytes=None, pending=None):
    # 修改：接受用户填写的正整数。
    if type(count) is not int or count < 1:
        raise ValueError('GPU 卡数必须是大于 0 的整数')
    # 修改：识别、预检和创建任务共用同一份可见设备和占用规则。
    cards = gpu_cards(site, driver, pending=pending)  # 修改：排除已接单、尚未取得运行锁的卡。
    # 修改：只在同一型号、架构、容量中凑齐指定张数，不能降卡或跨组拼卡。
    groups = {}
    for c in cards:
        if c['supported'] and not c['reserved']:
            groups.setdefault(gpu_group(c), []).append(c)
    if not groups:
        raise ValueError(f'当前可见 {len(cards)} 张 GPU，没有可分配的设备，请检查保留卡、GPU 架构和显存信息')
    maximum = max(map(len,groups.values()))
    if count > maximum:
        raise ValueError(f'同型号、同架构、同显存的可分配 GPU 最多 {maximum} 张，不能选择 {count} 张')
    preferred = str(site['gpus']).split(',')[0]
    def priority(c):
        return (c['busy'], str(c['index']) != preferred, c['index'])
    # 修改：浏览模型时还没有选卡。明确提交卡数后，预检和创建共用相同检查。
    pools = list(groups.values())
    if weight_bytes is not None:
        idle = [[c for c in group if c['available']] for group in pools]
        free = max(map(len,idle))
        if free < count:
            raise ValueError(f'需要 {count} 张配置一致的空闲卡，当前最多可用 {free} 张')
        pools = check_group_memory(site, idle, count, weight_bytes)
    choices = [sorted(group,key=priority)[:count] for group in pools if len(group)>=count]
    chosen = min(choices, key=lambda group: (sum(c['busy'] for c in group), priority(group[0])))
    indices = [c['index'] for c in chosen]
    return dict(total_gpus=len(cards), available_gpus=sum(c['available'] for c in cards),
                supported_gpu_counts=list(range(1,maximum+1)), required_gpus=count,
                gpu_index=indices[0], gpu_indices=indices, gpu_name=chosen[0]['name'],
                gpu_profile=gpu_profile(chosen), gpu_sm=chosen[0]['sm'],
                port=gpu_port(site, indices[0]), busy=any(c['busy'] for c in chosen))

"""
