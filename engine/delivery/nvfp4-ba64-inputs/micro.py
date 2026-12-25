"""新增：读取实际 TP0 权重，使用 S1 的原版算法缓存和相同量化输入做精度及耗时对照。"""
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import runpy
import sys

import flashinfer
import torch
from safetensors import safe_open
from sglang.srt.layers.quantization import modelopt_quant as mod

C = Path(__file__).resolve().parent
R = C.parents[1]
site = json.loads((R/'site.json').read_bytes())
model = Path(site['stack']['model']['path'])
root = Path(sys.argv[sys.argv.index('--scanner')+1]).resolve().parents[1]
assert Path(mod.__file__).resolve() == Path(site['sglang']['pythonpath'])/'sglang/srt/layers/quantization/modelopt_quant.py'
flag = 'CAND_NVFP4_BA64'
stock = mod.fp4_gemm
patch = runpy.run_path(str(C/'patch.py'))
os.environ.pop(flag, None)
patch['apply'](lambda **kw: None)
off = mod.fp4_gemm
os.environ[flag] = '1'
hits = []
patch['apply'](lambda **kw: hits.append(kw['hit']))
fast = mod.fp4_gemm
assert off is stock and fast is not stock


def weight():
    tensors = {}
    digest = hashlib.sha256()
    with safe_open(model/'model.safetensors', framework='pt', device='cpu') as f:
        for key in ('weight', 'weight_scale', 'weight_scale_2', 'input_scale'):
            pair = [f.get_tensor('model.language_model.layers.0.linear_attn.in_proj_'+op+'.'+key)
                    for op in ('b', 'a')]
            if pair[0].ndim:
                data = torch.cat([t.chunk(2)[0] for t in pair])
            else:
                assert torch.equal(*pair)
                data = pair[0]
            digest.update(data.reshape(-1).view(torch.uint8).numpy().tobytes())
            tensors[key] = data.cuda()
    def pad(t, n):
        return torch.nn.functional.pad(t.view(torch.uint8), (0, 0, 0, n-t.size(0))).view(t.dtype)
    w = pad(tensors['weight'], 64)
    scales = pad(tensors['weight_scale'], 128)
    sw = scales.reshape(1,4,32,80,4).permute(0,3,2,1,4).contiguous().reshape(128,320)
    xs = tensors['input_scale']
    return w, sw, xs*tensors['weight_scale_2'], 1/xs, digest.hexdigest()


W, SW, ALPHA, INV, SHA = weight()


def make_inputs(m):
    x = torch.randn(m,5120,device='cuda',dtype=torch.bfloat16,
                    generator=torch.Generator(device='cuda').manual_seed(20261215+m))
    a, sa = mod.fp4_quantize(x, INV)
    args = (a, W.T, sa, SW.T, ALPHA, torch.bfloat16, 64)
    # 实际计时只覆盖发生变化的 GEMM，任何回退都不能被当作候选加速。
    assert fast(*args).shape == (m,64) and hits[-1]
    return x, a, sa


def measure(fn, x, a, sa):
    return fn(a, W.T, sa, SW.T, ALPHA, torch.bfloat16, 64)


def unpack(t, s):
    # 独立解码 E2M1 和 E4M3 缩放因子，计算双精度参照值。
    lut = torch.tensor([0,.5,1,1.5,2,3,4,6,0,-.5,-1,-1.5,-2,-3,-4,-6],
                       dtype=torch.float64,device=t.device)
    values = lut[torch.stack([t & 15, t >> 4],dim=-1).long()].flatten(1)
    scales = s.view(torch.float8_e4m3fn).float().double()
    scales = scales.reshape(1,80,32,4,4).permute(0,3,2,1,4).reshape(128,320)
    return values * scales[:len(t)].repeat_interleave(16,dim=1)


def reference(x, a, sa):
    return (unpack(a, sa) @ unpack(W, SW).T) * ALPHA.double()


if __name__ == '__main__':
    spec = importlib.util.spec_from_file_location('formal', root/'templates/candidate/micro.py')
    harness = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(harness)
    harness.__file__ = __file__
    log = (R/'S1/AA0/server.log').read_text()
    cache = Path(re.search(r'TP0.*Running FlashInfer autotune with cache: (.*json)',log)[1])
    assert cache.is_file() and flashinfer.__version__ == '0.7.2'
    harness.CASE_METADATA = dict(id='layer0.in_proj_ba.tp0', dtype='bfloat16', weight_dtype='nvfp4',
        N=64, K=5120, quant_method='modelopt_fp4', reference_kind='dequant_fp64',
        source=dict(kind='real_model', weights='checkpoint', checkpoint=str(model), layer='layer0.in_proj_ba.tp0',
                    revision_or_sha256=SHA, autotune_sha256=hashlib.sha256(cache.read_bytes()).hexdigest()))
    harness.make_inputs = make_inputs
    harness.original = lambda *args: measure(stock,*args)
    harness.candidate = lambda *args: measure(fast,*args)
    harness.candidate_off = lambda *args: measure(off,*args)
    harness.reference = reference
    with flashinfer.autotune(tune_mode=False, cache=str(cache)):
        sys.exit(harness.main())
