"""GPU 发现逻辑由查询、选卡和启动复查共同使用，在实验主机执行。"""

GPU_DISCOVERY = r"""
import os
import csv
import re
import subprocess
import ctypes
from collections import Counter

def gpu_query(option):
    try:
        data = subprocess.check_output(['nvidia-smi', option, '--format=csv,noheader,nounits'],
                                       text=True, timeout=5, stderr=subprocess.PIPE)
    except (OSError, subprocess.SubprocessError) as exc:
        raise ValueError('无法查询 NVIDIA 设备，请检查容器的 GPU 分配、驱动和 nvidia-smi') from exc
    return list(csv.reader(data.splitlines(), skipinitialspace=True))

def cuda_uuids():
    # 新增：CUDA 可以重排设备。通过驱动读取实际可见 UUID，不创建张量或推理上下文。
    import uuid
    try:
        lib = ctypes.CDLL('libcuda.so.1')
        def check(code):
            if code:
                raise ValueError('CUDA 设备枚举失败，无法确认可见卡号')
        code = lib.cuInit(0)
        if code == 100:  # CUDA_ERROR_NO_DEVICE
            return set()
        check(code)
        count = ctypes.c_int()
        check(lib.cuDeviceGetCount(ctypes.byref(count)))
        visible = set()
        for i in range(count.value):
            device = ctypes.c_int()
            raw = ctypes.create_string_buffer(16)
            check(lib.cuDeviceGet(ctypes.byref(device), i))
            check(lib.cuDeviceGetUuid(ctypes.byref(raw), device))
            visible.add('GPU-' + str(uuid.UUID(bytes=raw.raw)))
        return visible
    except (OSError, AttributeError) as exc:
        raise ValueError('无法读取 CUDA 可见设备，已停止选卡') from exc

def visible_devices():
    # 新增：先取容器内可见范围，不能把宿主机所有设备当成已分配的卡。
    allowed = os.getenv('NVIDIA_VISIBLE_DEVICES', 'all').strip()
    mask = os.getenv('CUDA_VISIBLE_DEVICES')
    if allowed.lower() in ('', 'void', 'none', '-1') or (mask is not None and mask.strip() in ('', '-1')):
        return []
    if 'MIG-' in allowed or (mask and 'MIG-' in mask):
        raise ValueError('当前只支持整卡，不能将 MIG 实例按整卡分配')
    devices = gpu_query('--query-gpu=index,uuid,name')
    if any(len(row)!=3 or not row[0].isdigit() or not row[1] or not row[2] for row in devices):
        raise ValueError('无法识别 NVIDIA 设备清单')
    if allowed.lower() != 'all':
        selected = set()
        for value in allowed.split(','):
            token = value.strip()
            matches = [uid for idx,uid,_ in devices if idx == token or
                       (token.startswith('GPU-') and uid.startswith(token))]
            if len(matches) != 1:
                raise ValueError('容器分配的 GPU 标识无法唯一对应当前设备')
            selected.add(matches[0])
        devices = [row for row in devices if row[1] in selected]
    if mask is not None and devices:
        visible = cuda_uuids()
        devices = [row for row in devices if row[1] in visible]
    return devices

def gpu_devices():
    # 修改：任务分配和硬件清单按同一份 UUID、算力和显存数据判断。
    cards = [dict(index=int(idx), uuid=uid, name=name) for idx,uid,name in visible_devices()]
    if cards:
        query = '--query-gpu=uuid,memory.total,memory.used,memory.free,utilization.gpu,driver_version'
        try:
            rows = gpu_query(query+',compute_cap')
        except ValueError:
            # 老驱动不认识 compute_cap 时仍返回显存，算力留空。
            rows = [row+['N/A'] for row in gpu_query(query)]
        by_uuid = {row[0]:row[1:] for row in rows if len(row)==7}
        for card in cards:
            if card['uuid'] not in by_uuid:
                raise ValueError('查询时设备清单发生变化，请重新查询')
            total,used,free,util,version,cap = by_uuid[card['uuid']]
            driver_version = version if re.fullmatch(r'[0-9.]+',version) else None
            capability = cap if re.fullmatch(r'[0-9]+\.[0-9]+',cap) else None
            card.update(driver_version=driver_version, memory_total_mib=int(total) if total.isdecimal() else None,
                        memory_used_mib=int(used) if used.isdecimal() else None,
                        memory_free_mib=int(free) if free.isdecimal() else None,
                        utilization_pct=int(util) if util.isdecimal() else None,
                        compute_capability=capability,
                        sm='SM'+capability.replace('.', '') if capability else None)
    return cards

def gpu_group(card):
    # 新增：分配和恢复按同一组硬件属性核对。
    return card['name'], card['sm'], card['memory_total_mib']

def gpu_profile(cards):
    # 新增：只记录固定信息，空闲显存和占用率会随时间变化。
    if not cards or len({gpu_group(c) for c in cards}) != 1:
        raise ValueError('多卡任务需要型号、架构和显存容量一致的 GPU')
    first = cards[0]
    if not first['memory_total_mib']:
        raise ValueError('无法确认 GPU 显存容量，请重新查询')
    if not first['sm']:
        raise ValueError('无法确认 GPU 架构，请检查驱动的 compute_cap 查询结果')
    return dict(model=first['name'].removeprefix('NVIDIA ').removeprefix('GeForce '),
                count=len(cards), sm=first['sm'], compute_capability=first['compute_capability'],
                memory_total_mib=first['memory_total_mib'], driver_version=first['driver_version'],
                uuids=[c['uuid'] for c in cards])

def verify_assignment(site, devices=None):
    # 新增：从真实设备重新核对冻结信息。旧任务只记录过型号，仍按原型号校验。
    frozen = site['stack']['gpu']
    indices = str(site['gpus']).split(',')
    cards = {str(c['index']):c for c in (gpu_devices() if devices is None else devices)}
    if any(i not in cards for i in indices):
        raise ValueError('选中 GPU 不可见，请检查容器分配的设备')
    profile = gpu_profile([cards[i] for i in indices])
    if 'sm' not in frozen:
        if frozen['model'] != profile['model']:
            raise ValueError('GPU 型号与原任务不一致')
        return None
    if profile != frozen:
        raise ValueError('GPU 设备或驱动与任务创建时不一致，请恢复原环境或新建任务')
    return profile

def gpu_cards(site, driver, fixed=False, pending=None):
    # 修改：按实际架构判断可分配性，继续排除保留、占用和已锁定的卡。
    cards = gpu_devices()
    if not cards:
        return []
    processes = Counter(row[0].strip() for row in gpu_query('--query-compute-apps=gpu_uuid') if row)
    if str(driver.parent) not in sys.path:
        sys.path.insert(0, str(driver.parent))
    import gpu_lock
    locks = dict(gpu_lock.status())
    reserved = {i.strip() for i in str(site.get('gpus_ask_first', '')).split(',')}
    for card in cards:
        idx, uid = str(card['index']), card['uuid']
        port = site['port'] if fixed else gpu_port(site, card['index'])
        locked = any(locks.get(key) is not None for key in gpu_lock.resources(idx, port))
        # 新增：新任务从提交到冒烟启动期间也会占用卡和端口。
        held = bool(pending and (card['index'] in pending[0] or port in pending[1]))
        busy = bool(processes[uid]) or locked or held
        # 修改：容量未知不能当成同容量，空闲显存未知不能当成可用。
        total, free = card['memory_total_mib'], card['memory_free_mib']
        supported = bool(card['sm'] and total and free is not None and 0 <= free <= total)
        card.update(compute_processes=processes[uid], locked=locked, pending=held, reserved=idx in reserved,
                    supported=supported, busy=busy, available=supported and idx not in reserved and not busy)
    return cards
"""

# 新增：仅显式查询详情时读取 CUDA 和 PyTorch 版本，任务轮询无需加载 PyTorch。
from .gpu_reservations import GPU_RESERVATIONS

GPU_DETAILS = GPU_RESERVATIONS + r"""
def driver_cuda():
    try:
        version = ctypes.c_int()
        if ctypes.CDLL('libcuda.so.1').cuDriverGetVersion(ctypes.byref(version)) == 0 and version.value:
            return f'{version.value//1000}.{version.value%1000//10}'
    except (OSError, AttributeError):
        pass
    return None

def torch_build(python):
    # 使用 SGLang 实际解释器读取安装包版本，避免把驱动支持的最高版本当成 PyTorch 使用的版本。
    if python:
        code = '''
import importlib.util, json, runpy
from pathlib import Path
spec = importlib.util.find_spec("torch")
v = runpy.run_path(str(Path(spec.origin).with_name("version.py")))
print(json.dumps([v.get("__version__"), v.get("cuda")]))
'''
        try:
            return json.loads(subprocess.check_output([python,'-I','-B','-c',code], text=True,
                                                      stderr=subprocess.PIPE, timeout=4))
        except (OSError, subprocess.SubprocessError, ValueError):
            pass
    return None, None

def gpu_inventory(site, driver, root=None):
    # 修改：页面和新建任务共用可用卡口径。
    cards = gpu_cards(site, driver, pending=pending_gpus(root))
    driver_version = cards[0]['driver_version'] if cards else None
    torch_version, torch_cuda = torch_build(site.get('python'))
    return dict(total_gpus=len(cards), free_gpus=sum(not c['busy'] for c in cards),
                available_gpus=sum(c['available'] for c in cards), gpus=cards,
                driver_version=driver_version, cuda_driver_max=driver_cuda() if cards else None,
                torch_version=torch_version, torch_cuda=torch_cuda)

try:
    print(json.dumps(gpu_inventory(json.loads(Path(sys.argv[1]).read_bytes()),Path(sys.argv[2]), *sys.argv[3:])))
except ValueError as error:
    print(json.dumps(dict(error=str(error))))
"""
