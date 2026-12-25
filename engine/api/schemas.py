"""请求/响应模型。

设计要点：
1. 输入只暴露"模型 + 目标"，其余字段给默认值。用户输入越少，演示越不会翻车。
2. 输出不给单一 speedup。算子的判定是「主目标达标 且 所有非劣项通过」的合取，
   只报一个数字会让客户误以为成功（真实案例见 方案-PAA路线.md 第 12.2 节）。
3. 终态五选一：succeeded / succeeded_no_gain / failed / cancelled / needs_human。
   needs_human 是刻意保留的：PAA 有些候选套不进标准流程，需要人决定。
"""
from __future__ import annotations

from enum import Enum
from typing import Literal

from pydantic import BaseModel, Field, model_validator


class Objective(str, Enum):
    """优化目标。不同目标指向完全不同的热点算子，必填。"""

    ttft = "ttft"          # 首 token 延迟：prefill 阶段
    tpot = "tpot"          # 每 token 耗时：decode 阶段
    throughput = "throughput"  # 整体吞吐：prefill + decode 加权


class TaskStatus(str, Enum):
    queued = "queued"
    running = "running"
    succeeded = "succeeded"
    succeeded_no_gain = "succeeded_no_gain"
    failed = "failed"
    cancelled = "cancelled"
    needs_human = "needs_human"


class Stage(str, Enum):
    """对外只暴露 6 个粗阶段，映射 PAA 的 S0-S7。"""

    queued = "queued"
    preparing = "preparing"      # S0 冻结 + S1 基线标定
    profiling = "profiling"      # S2 找热点
    screening = "screening"      # S3 排候选清单
    developing = "developing"    # S4 实现并验证（可多轮）
    validating = "validating"    # S5 A/B + S6 质量
    reporting = "reporting"      # S7 报告 + 构建镜像
    finished = "finished"


class CaptureRequest(BaseModel):
    """新增：两个入口共用补采授权，老请求只有布尔值时不扩大范围。"""
    auto_capture: bool = Field(default=False, strict=True)
    capture_policy: Literal["on_demand"] | None = None

    @model_validator(mode="after")
    def check_capture_policy(self):
        if self.capture_policy is not None and self.auto_capture is not True:
            raise ValueError("按需补采需要同时提交 auto_capture=true")
        return self


class TaskCreate(CaptureRequest):
    model: str = Field(..., description="服务器模型标识或完整目录，例如 /data/models/my-model")  # 修改：支持自填路径。
    objective: Objective = Field(..., description="优化目标，必填")
    gpu_num: int = Field(1, ge=1, description="占用卡数，默认 1")
    base_image: str = Field("sglang:baseline", description="起始引擎镜像")
    budget_minutes: int = Field(1440, ge=10, le=4320)  # 修改：默认 24 小时，最长 72 小时。


class TaskAccepted(BaseModel):
    task_id: str
    status: TaskStatus


class MetricVerdict(BaseModel):
    change_pct: float
    verdict: str


class Metrics(BaseModel):
    """完整判定，不给单一 speedup。"""

    objective: Objective
    primary: dict[str, MetricVerdict] = Field(default_factory=dict)
    non_inferior: dict[str, MetricVerdict] = Field(default_factory=dict)
    overall: str
    noise_margin: float | None = None


class Change(BaseModel):
    candidate: str
    stage: str
    result: str


class TaskState(BaseModel):
    task_id: str
    status: TaskStatus
    stage: Stage
    progress: float = Field(0.0, ge=0.0, le=1.0)
    elapsed_seconds: int = 0
    model: str
    objective: Objective
    current_operator: str | None = None
    image_ref: str | None = None
    metrics: Metrics | None = None
    changes: list[Change] = Field(default_factory=list)
    reason: str | None = None
    options: list[str] | None = None


class ModelInfo(BaseModel):
    id: str
    display_name: str
    # 修改：目录未声明参数规模时不猜测具体数值。
    params_b: float | None = None
    estimated_gpus: int | None = None
    architecture: str | None = None
    quant: str | None = None
    reason: str | None = None


class ModelList(BaseModel):
    models: list[ModelInfo]
    available_gpus: int
