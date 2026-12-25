"""新增：仅加速 SM120 上压缩为 64×2560 字节的小型 NVFP4 投影。"""
import os

import torch
import triton
import triton.language as tl

@triton.jit
def _decode(a):
    # E2M1 幅度乘 2 后的整数查表，累加时再除以 4。
    x = a.to(tl.uint32)
    v = (0xC8643210 >> ((x & 7) * 4)) & 15
    return tl.where((x & 8)!=0, -v.to(tl.int32), v.to(tl.int32))

@triton.jit
def _ba(x, w, xs, ws, alpha, y, N:tl.constexpr, K:tl.constexpr):
    pid = tl.program_id(0)
    m,n = pid//N,pid%N
    j = tl.arange(0,4096)
    a = tl.load(x+m*K+j, j<K, 0).to(tl.uint32)
    b = tl.load(w+n*K+j, j<K, 0).to(tl.uint32)
    dot = _decode(a)*_decode(b) + _decode(a>>4)*_decode(b>>4)
    i = tl.arange(0,512)
    # CUTLASS 的 128×4 分块交错布局，M 不超过 8。
    sf = i//4*512 + i%4
    sx = tl.load(xs+sf+m*16,i<K//8,0.).to(tl.float32)
    sw = tl.load(ws+sf+(n%32)*16+n//32*4,i<K//8,0.).to(tl.float32)
    t = tl.sum(tl.reshape(dot,(512,8)),1).to(tl.float32)
    out = tl.sum(t*sx*sw,0)
    tl.store(y+pid,out*tl.load(alpha)*0.25)

def run(a,w,sa,sw,alpha):
    n,m=w.shape[1],a.shape[0]
    y=torch.empty(m,n,device=a.device,dtype=torch.bfloat16)
    _ba[(m*n,)](a,w,sa.view(torch.float8_e4m3fn),sw.view(torch.float8_e4m3fn),alpha,y,n,a.shape[1],num_warps=8)
    return y


FLAG = 'CAND_NVFP4_BA64'


def apply(log):
    # 新增：关闭时不替换任何原版函数。
    if os.environ.get(FLAG) != '1':
        return
    from sglang.srt.layers.quantization import modelopt_quant as mod
    original = mod.fp4_gemm

    def dispatch(input, weight, input_sf, weight_sf, alpha, out_dtype, out_features, quant_mode="w4a4"):
        if (quant_mode == 'w4a4' and out_features == 64 and input.ndim == 2
                and tuple(weight.shape) == (2560, 64) and input.size(1) == 2560):
            m = input.size(0)
            hit = (1 <= m <= 8 and input.is_cuda and torch.cuda.get_device_capability(input.device) == (12, 0)
                   and mod.get_fp4_gemm_runner_backend().get_flashinfer_backend() in ('auto', 'cutlass')
                   and out_dtype == torch.bfloat16 and input.dtype == weight.dtype == torch.uint8
                   and input.is_contiguous() and weight.T.is_contiguous()
                   and input_sf is not None and input_sf.dtype in (torch.uint8, torch.float8_e4m3fn)
                   and tuple(input_sf.shape) == (128, 320) and input_sf.is_contiguous()
                   and weight_sf.dtype == torch.float8_e4m3fn and tuple(weight_sf.shape) == (320, 128)
                   and weight_sf.T.is_contiguous() and alpha.dtype == torch.float32 and alpha.numel() == 1
                   and input.device == weight.device == input_sf.device == weight_sf.device == alpha.device)
            log(hit=hit, M=int(m), N=64, K=5120, capture_mode=int(torch.cuda.is_current_stream_capturing()))
            if hit:
                return run(input, weight, input_sf, weight_sf, alpha)
        return original(input, weight, input_sf, weight_sf, alpha, out_dtype, out_features, quant_mode)

    mod.fp4_gemm = dispatch
