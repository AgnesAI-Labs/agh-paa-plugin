"""新增：只在独立补采进程中标记真实投影调用，原版计算和分派保持不变。"""
import ctypes
import json
import os
from pathlib import Path
import re
import runpy
import sys

BIN = Path(__file__).resolve().parents[2] / 'drivers/source-override-code/bin'
PROJECTION = re.compile(r'(?:^|\.)layers\.(\d+)\.((?:self_attn\.)?o_proj|linear_attn\.out_proj|mlp\.down_proj)$')


def normalize_projection(raw_name):
    return 'self_attn.o_proj' if raw_name == 'o_proj' else raw_name


def install(folder):
    import torch
    from sglang.srt.layers.quantization import unquant

    lib = ctypes.CDLL(str(folder.parent / 'markers.so'))
    lib.mark_lt.argtypes = [ctypes.c_int, ctypes.c_int, ctypes.c_void_p]
    lib.mark_lt.restype = ctypes.c_int
    original = unquant.UnquantizedLinearMethod.apply
    labels, codes = {}, {}

    # 在模型首次前向时按真实模块路径建立映射，不用网格猜测层号。
    def bind(model, args):
        for name, child in model.named_modules():
            match = PROJECTION.search(name)
            if match:
                label = (int(match[1]), normalize_projection(match[2]))
                if labels.setdefault(child, label) != label:
                    raise ValueError('投影层映射冲突')
        if labels:
            handle.remove()

    handle = torch.nn.modules.module.register_module_forward_pre_hook(bind)

    def observed(self, layer, x, bias=None):
        if layer not in labels or x.ndim != 2 or not x.is_cuda:
            return original(self, layer, x, bias)
        weight = layer.weight
        idx, kind = labels[layer]
        m, k = map(int, x.shape)
        n = int(weight.shape[0])
        if (bias is not None or weight.ndim != 2 or weight.shape[1] != k
                or x.dtype != torch.bfloat16 or weight.dtype != x.dtype or x.device != weight.device
                or not x.is_contiguous() or not weight.is_contiguous() or x.requires_grad or weight.requires_grad):
            return original(self, layer, x, bias)
        graph = torch.cuda.is_current_stream_capturing()
        key = (idx, kind, m, n, k, graph)
        if key not in codes:
            codes[key] = len(codes)
            with (folder / f'layers-{os.getpid()}.jsonl').open('a') as f:
                f.write(json.dumps([codes[key], *key]) + '\n')
        code = codes[key]
        stream = torch.cuda.current_stream(x.device).cuda_stream
        with torch.cuda.nvtx.range(f'PAA_LT:{idx}:{kind}:{m}:{n}:{k}'):
            if lib.mark_lt(code, 0, stream):
                raise RuntimeError('投影开始标记失败')
            result = original(self, layer, x, bias)
            if lib.mark_lt(code, 1, stream):
                raise RuntimeError('投影结束标记失败')
            return result

    unquant.UnquantizedLinearMethod.apply = observed


def install_trace_sync(folder):
    """在 Nsight 节点级图追踪窗口内逐批同步，避免 SM120 下并发重放导致 pushbuffer 损坏（Xid 13/32）。"""
    import torch
    from sglang.srt.managers.scheduler import Scheduler

    root = folder.parent
    orig_run_batch = Scheduler.run_batch

    def synced_run_batch(self, batch, *args, **kwargs):
        active = (root / 'trace-start.txt').exists() and not (root / 'trace-stop.txt').exists()
        result = orig_run_batch(self, batch, *args, **kwargs)
        if active:
            torch.cuda.synchronize()
        return result

    Scheduler.run_batch = synced_run_batch


def install_observers(folder):
    # 修改：按需回放保留批次 NVTX 和 SM120 同步保护，不加载 LT 投影标记。
    if folder.name not in ('LT_LAYER_NSYS','DEMAND_NSYS') or os.environ.get('SCHEME_A_NVTX') != '1':
        raise RuntimeError('只允许在 LT_LAYER_NSYS 或 DEMAND_NSYS 补采会话使用')
    sys.path.insert(0, str(BIN))
    if folder.name == 'LT_LAYER_NSYS':
        install(folder)
    # 保留当前入口供 spawn 子进程重新安装标记；先安装原驱动的 NVTX 批次观察器。
    runpy.run_path(str(BIN / 'server.py'), run_name='paa_batch_observer')
    install_trace_sync(folder)


# SGLang 使用 spawn 时，工作进程重新加载入口。
if __name__ in ('__main__', '__mp_main__'):
    install_observers(Path(os.environ['SCHEME_A_SESSION']))
    if __name__ == '__main__':
        runpy.run_module('sglang.launch_server', run_name='__main__')
