"""Image-local adapter for the measured row-major BF16 down_proj algorithm."""
import ctypes as ct
from pathlib import Path

import torch

M_VALUES = (4, 8)
N = 4096
K = 12288
ALGORITHM = (21, 5, 4, 2, 19, 0, 0)
WORKSPACE_LIMIT = 32 * 2**20
LIBRARY = Path(__file__).with_name("libffn_down_lt.so")


def load_library():
    lib = ct.CDLL(str(LIBRARY))
    ptr, size, integer = ct.c_void_p, ct.c_size_t, ct.c_int
    # 修改：拒绝混用旧版动态库。
    try:
        version = lib.lt_abi_version
    except AttributeError as error:
        raise RuntimeError("FFN_DOWN_LT requires ABI 2 library") from error
    version.argtypes = []
    version.restype = integer
    if version() != 2:
        raise RuntimeError("FFN_DOWN_LT requires ABI 2 library")
    lib.cublasLtGetVersion.argtypes = []
    lib.cublasLtGetVersion.restype = size
    lib.lt_create.argtypes = [integer, integer, integer, size, integer, ct.POINTER(ptr)]
    lib.lt_create.restype = integer
    lib.lt_count.argtypes = [ptr]
    lib.lt_count.restype = integer
    lib.lt_describe.argtypes = [ptr, integer, ct.POINTER(integer), ct.POINTER(size)]
    lib.lt_describe.restype = integer  # 修改：接收错误码。
    lib.lt_run.argtypes = [ptr, integer, ptr, ptr, ptr, ptr, size, ptr]
    lib.lt_run.restype = integer
    lib.lt_destroy.argtypes = [ptr]
    lib.lt_destroy.restype = None
    return lib


class Plan:
    def __init__(self, lib, m):
        self.lib = lib
        self.handle = ct.c_void_p()
        status = lib.lt_create(m, N, K, WORKSPACE_LIMIT, 1, ct.byref(self.handle))
        if status:
            raise RuntimeError(f"cuBLASLt plan for M={m} returned status {status}")
        try:
            for index in range(lib.lt_count(self.handle)):
                fields = (ct.c_int * len(ALGORITHM))()
                workspace = ct.c_size_t()
                # 修改：查询失败立即停止，不读取无效结果。
                status = lib.lt_describe(self.handle, index, fields, ct.byref(workspace))
                if status:
                    raise RuntimeError(f"cuBLASLt describe index {index} returned status {status}")
                if tuple(fields) == ALGORITHM:
                    self.index = index
                    self.workspace = workspace.value
                    break
            else:
                raise RuntimeError(f"the validated cuBLASLt algorithm is unavailable for M={m}")
        except BaseException:
            # 修改：初始化中断也立即释放，清空句柄以防重复释放。
            self.lib.lt_destroy(self.handle)
            self.handle = ct.c_void_p()
            raise

    def __del__(self):
        if self.handle:
            self.lib.lt_destroy(self.handle)

    def run(self, x, weight):
        output = torch.empty((x.shape[0], N), dtype=x.dtype, device=x.device)
        scratch = torch.empty(self.workspace, dtype=torch.uint8, device=x.device)
        stream = torch.cuda.current_stream(x.device).cuda_stream
        status = self.lib.lt_run(self.handle, self.index, x.data_ptr(), weight.data_ptr(),
                                 output.data_ptr(), scratch.data_ptr(), self.workspace, stream)
        if status:
            raise RuntimeError(f"validated cuBLASLt down_proj launch returned status {status}")
        return output


def install(lib, log):
    from sglang.srt.layers.quantization.unquant import UnquantizedLinearMethod
    from sglang.srt.models.qwen2_moe import Qwen2MoeMLP

    original_init = Qwen2MoeMLP.__init__
    original_apply = UnquantizedLinearMethod.apply
    plans = {}
    seen = set()

    def mark_down_proj(self, *args, **kwargs):
        original_init(self, *args, **kwargs)
        self.down_proj._paa_ffn_down_lt = True

    def dispatch(self, layer, x, bias=None):
        if not getattr(layer, "_paa_ffn_down_lt", False):
            return original_apply(self, layer, x, bias)
        weight = layer.weight
        if not (bias is None and x.is_cuda and x.ndim == 2 and x.shape[0] in M_VALUES
                and x.shape[1] == K and weight.shape == (N, K)
                and x.dtype == weight.dtype == torch.bfloat16
                and x.is_contiguous() and weight.is_contiguous()):
            return original_apply(self, layer, x, bias)

        m = x.shape[0]
        key = (x.device.index, m)
        capturing = torch.cuda.is_current_stream_capturing()
        if key not in plans:
            if capturing:
                raise RuntimeError("down_proj plan must be initialized before CUDA Graph capture")
            if torch.cuda.get_device_capability(x.device) != (12, 0):
                raise RuntimeError("FFN_DOWN_LT requires the validated CUDA capability 12.0")
            plans[key] = Plan(lib, m)
        output = plans[key].run(x, weight)
        coverage = (key, capturing)
        if coverage not in seen:
            seen.add(coverage)
            log("FFN_DOWN_LT hit device=%s M=%s N=%s K=%s graph_capture=%s",
                x.device, m, N, K, capturing)
        return output

    Qwen2MoeMLP.__init__ = mark_down_proj
    UnquantizedLinearMethod.apply = dispatch
