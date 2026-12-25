#include <cublasLt.h>
#include <cuda_runtime_api.h>

#include <cstddef>
#include <cstdint>
#include <memory>  // 修改：创建异常时自动释放 Plan。
#include <new>     // 修改：将分配异常转换为错误码。
#include <set>
#include <tuple>
#include <vector>

namespace {

struct Plan {
    cublasLtHandle_t handle = nullptr;
    cublasLtMatmulDesc_t op = nullptr;
    cublasLtMatrixLayout_t a = nullptr;
    cublasLtMatrixLayout_t b = nullptr;
    cublasLtMatrixLayout_t out = nullptr;
    cublasLtMatmulPreference_t preference = nullptr;
    std::vector<cublasLtMatmulHeuristicResult_t> results;
    bool row_major = false;

    ~Plan() {
        if (preference) cublasLtMatmulPreferenceDestroy(preference);
        if (out) cublasLtMatrixLayoutDestroy(out);
        if (b) cublasLtMatrixLayoutDestroy(b);
        if (a) cublasLtMatrixLayoutDestroy(a);
        if (op) cublasLtMatmulDescDestroy(op);
        if (handle) cublasLtDestroy(handle);
    }
};

int metric(const cublasLtMatmulAlgo_t& algorithm, cublasLtMatmulAlgoConfigAttributes_t attribute) {
    int value = -1;
    size_t written = 0;
    const auto status = cublasLtMatmulAlgoConfigGetAttribute(
        &algorithm, attribute, &value, sizeof(value), &written);
    return status == CUBLAS_STATUS_SUCCESS ? value : -1;
}

cublasStatus_t configure(Plan& plan, int m, int n, int k, size_t workspace, int use_rows) {
    plan.row_major = use_rows != 0;
    const cublasOperation_t trans = CUBLAS_OP_T;
    const auto trans_attribute = plan.row_major ? CUBLASLT_MATMUL_DESC_TRANSB : CUBLASLT_MATMUL_DESC_TRANSA;
    if (auto s = cublasLtCreate(&plan.handle); s != CUBLAS_STATUS_SUCCESS) return s;
    if (auto s = cublasLtMatmulDescCreate(&plan.op, CUBLAS_COMPUTE_32F, CUDA_R_32F); s != CUBLAS_STATUS_SUCCESS) return s;
    if (auto s = cublasLtMatmulDescSetAttribute(plan.op, trans_attribute, &trans, sizeof(trans)); s != CUBLAS_STATUS_SUCCESS) return s;
    if (plan.row_major) {
        if (auto s = cublasLtMatrixLayoutCreate(&plan.a, CUDA_R_16BF, m, k, k); s != CUBLAS_STATUS_SUCCESS) return s;
        if (auto s = cublasLtMatrixLayoutCreate(&plan.b, CUDA_R_16BF, n, k, k); s != CUBLAS_STATUS_SUCCESS) return s;
        if (auto s = cublasLtMatrixLayoutCreate(&plan.out, CUDA_R_16BF, m, n, n); s != CUBLAS_STATUS_SUCCESS) return s;
        const cublasLtOrder_t order = CUBLASLT_ORDER_ROW;
        for (auto descriptor : {plan.a, plan.b, plan.out}) {
            auto s = cublasLtMatrixLayoutSetAttribute(descriptor, CUBLASLT_MATRIX_LAYOUT_ORDER, &order, sizeof(order));
            if (s != CUBLAS_STATUS_SUCCESS) return s;
        }
    } else {
        // Row-major x, weight and output are column-major views of X^T, W^T and Y^T.
        if (auto s = cublasLtMatrixLayoutCreate(&plan.a, CUDA_R_16BF, k, n, k); s != CUBLAS_STATUS_SUCCESS) return s;
        if (auto s = cublasLtMatrixLayoutCreate(&plan.b, CUDA_R_16BF, k, m, k); s != CUBLAS_STATUS_SUCCESS) return s;
        if (auto s = cublasLtMatrixLayoutCreate(&plan.out, CUDA_R_16BF, n, m, n); s != CUBLAS_STATUS_SUCCESS) return s;
    }
    if (auto s = cublasLtMatmulPreferenceCreate(&plan.preference); s != CUBLAS_STATUS_SUCCESS) return s;
    return cublasLtMatmulPreferenceSetAttribute(
        plan.preference, CUBLASLT_MATMUL_PREF_MAX_WORKSPACE_BYTES, &workspace, sizeof(workspace));
}

cublasStatus_t search(Plan& plan, size_t workspace) {
    constexpr int count = 32;
    cublasLtMatmulHeuristicResult_t candidates[count];
    int returned = 0;
    const auto status = cublasLtMatmulAlgoGetHeuristic(
        plan.handle, plan.op, plan.a, plan.b, plan.out, plan.out, plan.preference, count, candidates, &returned);
    if (status != CUBLAS_STATUS_SUCCESS) return status;

    std::set<std::tuple<int,int,int,int,int,int,int>> seen;
    auto keep = [&plan, &seen, workspace](const cublasLtMatmulHeuristicResult_t& result) {
        const auto& algo = result.algo;
        if (result.state != CUBLAS_STATUS_SUCCESS || result.workspaceSize > workspace) return;
        auto key = std::make_tuple(
            metric(algo, CUBLASLT_ALGO_CONFIG_ID), metric(algo, CUBLASLT_ALGO_CONFIG_TILE_ID),
            metric(algo, CUBLASLT_ALGO_CONFIG_SPLITK_NUM), metric(algo, CUBLASLT_ALGO_CONFIG_REDUCTION_SCHEME),
            metric(algo, CUBLASLT_ALGO_CONFIG_STAGES_ID), metric(algo, CUBLASLT_ALGO_CONFIG_CTA_SWIZZLING),
            metric(algo, CUBLASLT_ALGO_CONFIG_CUSTOM_OPTION));
        if (seen.insert(key).second) plan.results.push_back(result);
    };

    for (int i=0; i<returned; ++i) keep(candidates[i]);
    for (int i=0; i<returned && i<12; ++i) {
        if (candidates[i].state != CUBLAS_STATUS_SUCCESS) continue;
        uint32_t schemes = 0;
        size_t written = 0;
        const auto support = cublasLtMatmulAlgoCapGetAttribute(
            &candidates[i].algo, CUBLASLT_ALGO_CAP_REDUCTION_SCHEME_MASK, &schemes, sizeof(schemes), &written);
        const uint32_t scheme = CUBLASLT_REDUCTION_SCHEME_COMPUTE_TYPE;
        if (support != CUBLAS_STATUS_SUCCESS || !(schemes & scheme)) continue;
        for (const int split : {2, 4, 8, 16}) {
            auto algo = candidates[i].algo;
            if (cublasLtMatmulAlgoConfigSetAttribute(&algo, CUBLASLT_ALGO_CONFIG_REDUCTION_SCHEME,
                                                   &scheme, sizeof(scheme)) != CUBLAS_STATUS_SUCCESS) continue;
            if (cublasLtMatmulAlgoConfigSetAttribute(&algo, CUBLASLT_ALGO_CONFIG_SPLITK_NUM,
                                                   &split, sizeof(split)) != CUBLAS_STATUS_SUCCESS) continue;
            cublasLtMatmulHeuristicResult_t checked{};
            if (cublasLtMatmulAlgoCheck(plan.handle, plan.op, plan.a, plan.b, plan.out, plan.out,
                                      &algo, &checked) != CUBLAS_STATUS_SUCCESS) continue;
            checked.algo = algo;
            keep(checked);
        }
    }
    return CUBLAS_STATUS_SUCCESS;
}
}

extern "C" {

// 新增：明确标记 lt_describe 返回错误码的新调用协议。
int lt_abi_version() { return 2; }

int lt_create(int m, int n, int k, size_t workspace, int row_major, void** out) {
    // 修改：失败时不留下可被误用的句柄。
    if (!out) return CUBLAS_STATUS_INVALID_VALUE;
    *out = nullptr;
    try {
        // 修改：异常或提前返回都会释放已创建的资源。
        auto plan = std::make_unique<Plan>();
        auto status = configure(*plan, m, n, k, workspace, row_major);
        if (status == CUBLAS_STATUS_SUCCESS) status = search(*plan, workspace);
        if (status != CUBLAS_STATUS_SUCCESS) return status;
        *out = plan.release();
        return CUBLAS_STATUS_SUCCESS;
    } catch (const std::bad_alloc&) {
        return CUBLAS_STATUS_ALLOC_FAILED;
    } catch (...) {
        return CUBLAS_STATUS_INTERNAL_ERROR;
    }
}

int lt_count(void* ref) {
    return static_cast<int>(static_cast<Plan*>(ref)->results.size());
}

int lt_describe(void* ref, int index, int* info, size_t* workspace) {
    // 修改：在访问数组前检查输入，错误通过返回码报告。
    if (!ref || !info || !workspace) return CUBLAS_STATUS_INVALID_VALUE;
    const auto& plan = *static_cast<Plan*>(ref);
    if (index < 0 || static_cast<size_t>(index) >= plan.results.size())
        return CUBLAS_STATUS_INVALID_VALUE;
    const auto& result = plan.results[index];
    const auto& a = result.algo;
    info[0] = metric(a, CUBLASLT_ALGO_CONFIG_ID);
    info[1] = metric(a, CUBLASLT_ALGO_CONFIG_TILE_ID);
    info[2] = metric(a, CUBLASLT_ALGO_CONFIG_SPLITK_NUM);
    info[3] = metric(a, CUBLASLT_ALGO_CONFIG_REDUCTION_SCHEME);
    info[4] = metric(a, CUBLASLT_ALGO_CONFIG_STAGES_ID);
    info[5] = metric(a, CUBLASLT_ALGO_CONFIG_CTA_SWIZZLING);
    info[6] = metric(a, CUBLASLT_ALGO_CONFIG_CUSTOM_OPTION);
    *workspace = result.workspaceSize;
    return CUBLAS_STATUS_SUCCESS;
}

int lt_run(void* ref, int index, const void* x, const void* weight, void* out,
           void* workspace, size_t bytes, void* stream) {
    // 修改：非法句柄和编号在进入 cuBLAS 前返回。
    if (!ref) return CUBLAS_STATUS_INVALID_VALUE;
    auto& plan = *static_cast<Plan*>(ref);
    if (index < 0 || static_cast<size_t>(index) >= plan.results.size())
        return CUBLAS_STATUS_INVALID_VALUE;
    const void* a = plan.row_major ? x : weight;
    const void* b = plan.row_major ? weight : x;
    const float alpha = 1.0f, beta = 0.0f;
    return cublasLtMatmul(plan.handle, plan.op, &alpha, a, plan.a, b, plan.b, &beta, out, plan.out,
                         out, plan.out, &plan.results[index].algo, workspace, bytes,
                         reinterpret_cast<cudaStream_t>(stream));
}

void lt_destroy(void* ref) {
    delete static_cast<Plan*>(ref);
}

}

