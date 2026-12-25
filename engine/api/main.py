"""推理优化 API —— 接口层。

七个接口：
  POST   /v1/tasks              提交任务，立刻返回 task_id
  GET    /v1/tasks/{id}         查状态 / 进度 / 终态产物
  GET    /v1/tasks/{id}/stream  SSE 实时推进度
  GET    /v1/tasks/{id}/report  拉最终报告
  DELETE /v1/tasks/{id}         取消
  POST   /v1/tasks/{id}/approve 人工审批（PAA 流程有需要人决定的地方）
  GET    /v1/models             服务器模型列表，给前端下拉框
  GET    /v1/health             探活

启动：uvicorn api.main:app --reload --port 8000
"""
from __future__ import annotations

import asyncio
import json
import os
import time
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Annotated  # 新增：请求参数范围约束。

from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.responses import StreamingResponse
from fastapi.staticfiles import StaticFiles

from . import paa, runner, store  # 接入真实 PAA run 查询路由。
from . import task_execution as execution  # 新增：跨进程检查后台执行权。
from .schemas import (
    Change,
    MetricVerdict,
    Metrics,
    ModelInfo,
    ModelList,
    Objective,
    Stage,
    TaskAccepted,
    TaskCreate,
    TaskState,
    TaskStatus,
)

# 修改：未连接实验服务器时仅保留原来的离线示例。
CATALOG = {"Qwen/Qwen3.5-9B": {"display": "Qwen3.5-9B", "params_b": 9.0}}

PARAM_LIMIT_T = 2.4
MAX_GPUS = 8              # 修改：仅用于未连接服务器时的离线示例。
PROFILE_GPUS = 1          # 本模型经验证的固定卡数。


@asynccontextmanager
async def lifespan(app: FastAPI):
    store.init()
    yield


app = FastAPI(
    title="Inference Optimization API",
    version="0.1.0",
    description="提交一个模型，产出一个优化后的推理引擎镜像和前后对比数据。",
    lifespan=lifespan,
)
app.include_router(paa.router)  # 注册真实 PAA run 的状态、报告和事件流。
# 控制台和 PAA 接口由同一个本地服务提供。
app.mount("/console", StaticFiles(directory=Path(__file__).with_name("console"), html=True), name="console")


def _to_state(row: dict) -> TaskState:
    p = row["payload"]
    metrics = None
    if "metrics" in p:
        m = p["metrics"]
        metrics = Metrics(
            objective=Objective(m["objective"]),
            primary={k: MetricVerdict(**v) for k, v in m["primary"].items()},
            non_inferior={k: MetricVerdict(**v) for k, v in m["non_inferior"].items()},
            overall=m["overall"],
            noise_margin=m.get("noise_margin"),
        )
    elapsed = 0
    if row["started_at"]:
        end = row["finished_at"] or time.time()
        elapsed = int(end - row["started_at"])
    return TaskState(
        task_id=row["task_id"],
        status=TaskStatus(row["status"]),
        stage=Stage(row["stage"]),
        progress=row["progress"],
        elapsed_seconds=elapsed,
        model=row["model"],
        objective=Objective(row["objective"]),
        current_operator=p.get("current_operator"),
        image_ref=p.get("image_ref"),
        metrics=metrics,
        changes=[Change(**c) for c in p.get("changes", [])],
        reason=p.get("reason"),
        options=p.get("options"),
    )


async def available_gpu_count() -> int:
    if not os.getenv("PAA_SITE_CONFIG") or not os.getenv("PAA_DRIVER"):
        return 0
    return (await paa.model_catalog())["available_gpus"]


@app.get("/v1/health")
async def health() -> dict:
    return {"status": "ok", "available_gpus": await available_gpu_count()}


# 新增：查询实验主机的可见 GPU，不依赖模型目录，也不启动推理服务。
@app.get("/v1/gpus", summary="查询可见显卡、空闲显卡和可分配显卡")
async def gpu_inventory() -> dict:
    """显存单位为 MiB。free_gpus 是没有计算进程、任务锁及启动预留的卡数，available_gpus 还会排除保留卡和无法识别架构的卡。多卡任务按型号、架构和显存容量分组。"""
    from .gpu_inventory import GPU_DETAILS

    template, driver = os.getenv("PAA_SITE_CONFIG"), os.getenv("PAA_DRIVER")
    if not template or not driver:
        raise HTTPException(503, "未配置 GPU 实验主机")
    # 新增：同时统计已经分配、尚未进入冒烟测试的卡。
    args = [template, driver]
    if root := os.getenv("PAA_RUNS_ROOT"):
        args.append(root)
    data = await asyncio.to_thread(paa._run_paa, paa.MODEL_CHECK + GPU_DETAILS,
                                   args, "读取 GPU 环境失败", timeout=28)
    if "error" in data:
        raise HTTPException(503, data["error"])
    return data


@app.get("/v1/models", response_model=ModelList)
async def list_models() -> ModelList:
    # 修改：在线直接使用服务器清单。
    if os.getenv("PAA_SITE_CONFIG") and os.getenv("PAA_DRIVER"):
        return ModelList(**await paa.model_catalog())
    return ModelList(models=[ModelInfo(id=k, display_name=v["display"], params_b=v["params_b"],
                                       estimated_gpus=1) for k,v in CATALOG.items()], available_gpus=0)


@app.post("/v1/tasks", response_model=TaskAccepted, status_code=201)
async def create_task(req: TaskCreate) -> TaskAccepted:
    # 修改：连接服务器时以实际探测到的卡数为准，只给离线示例设上限。
    if os.getenv("PAA_SITE_CONFIG") and os.getenv("PAA_DRIVER"):
        result = await paa.model_preflight(req.model,req.gpu_num)
        if not result["ready"]:
            raise HTTPException(422, result["reason"])
        # 新增：兼容仍单独返回 busy 的预检，卡不够时不入库、不启动后台任务。
        if result.get("busy"):
            raise HTTPException(409, f"当前无法凑齐 {req.gpu_num} 张符合要求的空闲 GPU")
    elif req.model not in CATALOG:
        raise HTTPException(422, "当前没有连接实验服务器")
    elif req.gpu_num > MAX_GPUS:
        raise HTTPException(
            status_code=422,
            detail=f"卡数 {req.gpu_num} 超限，服务配置上限为 {MAX_GPUS} 张",
        )

    # 修改：保存和启动之前检查请求，拒绝未实际接通的配置。
    paa.validate_task_request(req.model_dump(mode="json"))
    task_id = store.create(
        model=req.model,
        objective=req.objective.value,
        gpu_num=req.gpu_num,
        base_image=req.base_image,
        budget_minutes=req.budget_minutes,
        auto_capture=req.auto_capture,  # 新增：创建记录时一起提交授权。
        capture_policy=req.capture_policy,  # 新增：保留用户选择的补采范围。
    )
    asyncio.create_task(runner.run_task(task_id))
    return TaskAccepted(task_id=task_id, status=TaskStatus.queued)


@app.get("/v1/tasks/{task_id}", response_model=TaskState)
async def get_task(task_id: str) -> TaskState:
    row = store.get(task_id)
    if row is None:
        raise HTTPException(status_code=404, detail="任务不存在")
    return _to_state(row)


@app.delete("/v1/tasks/{task_id}", response_model=TaskState)
async def cancel_task(task_id: str) -> TaskState:
    row = store.get(task_id)
    if row is None:
        raise HTTPException(status_code=404, detail="任务不存在")
    if row["status"] in (
        TaskStatus.succeeded.value,
        TaskStatus.succeeded_no_gain.value,
        TaskStatus.failed.value,
        TaskStatus.cancelled.value,
    ):
        raise HTTPException(status_code=409, detail="任务已结束，无法取消")
    # 修改：运行中和等待审批都立即登记取消，后台统一读取持久状态。
    store.update(
        task_id,
        status=TaskStatus.cancelled.value,
        stage=Stage.finished.value,
        finished_at=time.time(),
        payload_patch={"reason": "已取消，停止后续推进", "approval": None, "options": []},
    )
    return _to_state(store.get(task_id))


@app.post("/v1/tasks/{task_id}/approve", response_model=TaskState)
async def approve_task(task_id: str, decision: str, note: str | None = None) -> TaskState:
    """人工审批。

    PAA 的流程里有若干处必须由人决定（比如候选套不进标准模板时）。
    这里刻意保留这个口子，而不是假装全自动——假装全自动的代价是数字会撒谎。

    审批通过后要继续驱动同一个 PAA run，而不是把状态改回 running 就撒手，
    否则任务会永远停在 needs_human。
    """
    row = store.get(task_id)
    if row is None:
        raise HTTPException(status_code=404, detail="任务不存在")
    # 修改：后台还在执行时，即使旧快照显示待审批，也不能重复恢复。
    if execution.is_active(task_id):
        raise HTTPException(status_code=409, detail="该任务正在处理上一次操作")
    if row["status"] != TaskStatus.needs_human.value:
        raise HTTPException(status_code=409, detail="该任务当前不需要审批")

    action = row["payload"].get("required_action")
    allowed = runner.human_options(action)
    if decision not in allowed:
        raise HTTPException(
            status_code=422,
            detail=f"整改决定 {decision!r} 不适用当前步骤；可选：{'、'.join(allowed)}",
        )

    # 驳回类决定就是终止，不是继续。
    stopping = decision in ("stop", "reject")
    if stopping:
        store.update(
            task_id,
            status=TaskStatus.cancelled.value,
            stage=Stage.finished.value,
            finished_at=time.time(),
            payload_patch={
                "approval": {"decision": decision, "note": note},
                "reason": f"人工驳回：{note or '未说明原因'}",
            },
        )
        return _to_state(store.get(task_id))

    run_id = row["payload"].get("run_id")
    if not run_id:
        raise HTTPException(status_code=500, detail="任务记录缺少 PAA run_id，无法继续")

    store.update(
        task_id,
        status=TaskStatus.running.value,
        # 修改：批准绑定具体 run 和复核动作，不能跨步骤使用。
        payload_patch={"approval": {
            "decision": decision, "note": note,
            "run_id": run_id, "required_action": action,
        }},
    )
    asyncio.create_task(runner.run_task(task_id, resume_run_id=run_id))
    return _to_state(store.get(task_id))


@app.get("/v1/tasks/{task_id}/report")
async def get_report(task_id: str) -> dict:
    row = store.get(task_id)
    if row is None:
        raise HTTPException(status_code=404, detail="任务不存在")
    p = row["payload"]
    return {
        "task_id": task_id,
        "model": row["model"],
        "status": row["status"],
        "image_ref": p.get("image_ref"),
        "metrics": p.get("metrics"),
        "changes": p.get("changes", []),
        "note": "报告口径：主目标达标且所有非劣项通过才算成功；"
                "「证据不足」不等于变差，是样本量不足以判定。",
    }


@app.get("/v1/tasks/{task_id}/stream")
async def stream_task(task_id: str, request: Request) -> StreamingResponse:
    """SSE 实时推进度。前端断线不影响任务继续跑。"""

    async def gen():
        last = None
        while True:
            if await request.is_disconnected():
                break
            row = store.get(task_id)
            if row is None:
                yield "event: error\ndata: {\"detail\":\"任务不存在\"}\n\n"
                break
            state = _to_state(row).model_dump()
            payload = json.dumps(state, ensure_ascii=False)
            if payload != last:
                yield f"data: {payload}\n\n"
                last = payload
            if row["status"] in (
                TaskStatus.succeeded.value,
                TaskStatus.succeeded_no_gain.value,
                TaskStatus.failed.value,
                TaskStatus.cancelled.value,
                TaskStatus.needs_human.value,
            ):
                break
            await asyncio.sleep(0.5)

    return StreamingResponse(gen(), media_type="text/event-stream")


@app.get("/v1/tasks")
async def list_tasks(limit: Annotated[int, Query(ge=1, le=100)] = 20) -> dict:
    # 修改：无效数量由接口返回 422。
    return {"tasks": store.list_recent(limit)}
