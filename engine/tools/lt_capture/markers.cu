// 新增：补采专用空内核。编号由 gridX 和 blockX 编码，图回放时边界仍在。
#include <cuda_runtime.h>

// 修改：用两个不同名称的空内核标记边界，无需汇编指令。
extern "C" __global__ void paa_lt_begin() {}
extern "C" __global__ void paa_lt_end() {}

extern "C" int mark_lt(int id, int end, cudaStream_t stream) {
    int blocks = id / 32 + 1, threads = id % 32 + 1;
    if (end) paa_lt_end<<<blocks, threads, 0, stream>>>();
    else paa_lt_begin<<<blocks, threads, 0, stream>>>();
    return static_cast<int>(cudaPeekAtLastError());
}
