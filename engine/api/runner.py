"""任务执行器：把 /v1/tasks 驱动到真实 PAA 流程上。

设计要点
--------
1. 不重复实现 PAA。建 run、读状态、起阶段全部复用 `paa.py` 里已经验证过的
   `_create_run` / `_read_snapshot` / `_run_paa` 和 `paa_s*.py` 里的 worker 脚本。
   本模块只负责「下一步该做什么」这个决策。

2. 有些地方必须停下来问人。PAA 的 S3 候选复核、S5 机制核对在流程上就是人工步骤，
   API 不替用户签字。遇到这些就进 needs_human，把选项和要求交出去。

3. 其余阶段用「API 代为确认」推进。确认文本会原样记进 PAA 的证据文件，
   所以事后能查出这次是 API 自动确认的，不是人签的。

4. 进度按已完成阶段加权，不按时间估算——时间估算在 GPU 任务上必然不准。
"""
from __future__ import annotations

import asyncio
import os
import shutil
import time
from typing import Any

from . import paa, store
from .task_execution import exclusive  # 新增：同一任务只有一个后台驱动。
from .paa_s0 import S0_WORKER, START_S0
from .paa_s1 import S1_HOST, S1_WORKER
from .paa_s2 import S2_WORKER, START_S2
from .paa_s3 import S3_HOST
from .paa_s4 import S4_WORKER, START_S4
from .paa_s5_api import S5_API_HOST, S5_API_WORKER
from .paa_s67 import S6_WORKER, S7_HOST, START_S6
from .schemas import Objective, Stage, TaskStatus

# 阶段权重，用于 progress。S4/S6 可能不存在，缺失时按剩余项归一。
STAGE_WEIGHTS: dict[str, float] = {
    "S0": 0.12, "S1": 0.13, "S2": 0.15, "S3": 0.10,
    "S4": 0.20, "S5": 0.20, "S6": 0.05, "S7": 0.05,
}

# PAA 阶段 → 对外粗阶段
COARSE: dict[str, Stage] = {
    "S0": Stage.preparing, "S1": Stage.preparing,
    "S2": Stage.profiling,
    "S3": Stage.screening,
    "S4": Stage.developing,
    "S5": Stage.validating, "S6": Stage.validating,
    "S7": Stage.reporting,
}

# 轮询间隔（秒）。PAA 阶段是分钟级的，没必要密集轮询。
POLL_SECONDS = float(os.environ.get("OPT_API_POLL_SECONDS", "10"))

# 连续多少轮无事可做就判定为流程停滞。PAA 每个阶段都会给出 next_stage
# 或 required_action，真的什么都没给，说明状态异常，不该无限等下去。
IDLE_LIMIT = 3

# API 代为确认时写进 PAA 证据的文本。刻意写明是 API 自动确认，方便事后审计。
AUTO_CONFIRMATION = "API 自动提交流程：沿用冻结站点的启动配置与基准，未人工复核"


class HumanRequired(Exception):
    """当前阶段必须由人决定。带出选项，交给 /approve。"""

    def __init__(self, action: str, options: list[str], prompt: str):
        super().__init__(prompt)
        self.action = action
        self.options = options
        self.prompt = prompt


class Stall(Exception):
    """流程走到了驱动器无法理解的状态。

    和 HumanRequired 的区别：那个是「等人决定」，这个是「代码没跟上 PAA」。
    后者必须显式失败，不能冒充闸门让人点按钮——点了也没用。
    """


_cancel_flags: dict[str, bool] = {}


def request_cancel(task_id: str) -> None:
    _cancel_flags[task_id] = True


def _cancelled(task_id: str) -> bool:
    # 修改：数据库取消记录在后台退出、重新进入后仍然有效。
    row = store.get(task_id)
    return _cancel_flags.get(task_id, False) or (
        row is not None and row["status"] == TaskStatus.cancelled.value
    )


# --------------------------------------------------------------------------
# 纯函数：snapshot → 对外状态。单独测，不需要 GPU。
# --------------------------------------------------------------------------


def completed_weight(completed: list[str]) -> float:
    """已完成阶段的权重占比。缺 S6 时按实际可能的总权重归一。"""
    total = sum(STAGE_WEIGHTS.values())
    done = sum(STAGE_WEIGHTS[s] for s in completed if s in STAGE_WEIGHTS)
    return round(min(1.0, done / total), 3) if total else 0.0


def coarse_stage(snapshot: dict) -> Stage:
    """snapshot 的 next_stage → 对外粗阶段。已结束时返回 finished。"""
    if snapshot.get("candidate_result") or snapshot.get("status") == "candidate_closed":
        return Stage.finished
    nxt = snapshot.get("next_stage")
    if nxt in COARSE:
        return COARSE[nxt]
    completed = snapshot.get("completed_stages") or []
    for name in reversed(completed):
        if name in COARSE:
            return COARSE[name]
    return Stage.queued


def extract_metrics(snapshot: dict, objective: str) -> dict | None:
    """从 PAA 证据里取真实判定。

    PAA 的结构是 primary / ni 两组指标，本 API 的 Metrics 也是同样的两段，
    这里只做字段改名，不改数值，也不补造缺失项。
    """
    evidence = snapshot.get("evidence") or {}
    perf = evidence.get("s5_performance")
    if not perf:
        return None
    results = perf.get("metrics") or {}
    primary: dict[str, dict] = {}
    non_inferior: dict[str, dict] = {}
    for key, row in results.items():
        if not isinstance(row, dict):
            continue
        role = row.get("role")
        entry = {
            "change_pct": float(row.get("change_pct") or 0.0),
            "verdict": str(row.get("verdict") or ""),
        }
        if role == "primary":
            primary[key] = entry
        elif role == "ni":
            non_inferior[key] = entry
    if not primary and not non_inferior:
        return None
    return {
        "objective": objective,
        "primary": primary,
        "non_inferior": non_inferior,
        "overall": str(perf.get("verdict") or ""),
        "noise_margin": None,
    }


def terminal_status(snapshot: dict) -> TaskStatus | None:
    """判定任务是否已经结束，以及是哪一种结束。"""
    status = snapshot.get("status")
    # 修改：真实失败立即结束，不能再次派发同一阶段。
    if status == "failed":
        return TaskStatus.failed
    if status == "candidate_closed":
        return (
            TaskStatus.succeeded
            if snapshot.get("candidate_result") == "pass"
            else TaskStatus.succeeded_no_gain
        )
    return None


# 人工闸门表：PAA 快照里的 required_action → (放行决定, 放行后执行什么)。
#
# 这张表必须和 paa.py / paa_s*.py 里实际产出的字符串一致，否则会出现
# 「批准了但没有任何动作」的死循环。没在这里列出的动作表示不可自动续跑。
GATES: dict[str, dict[str, str]] = {
    "confirm_s0_protocol":     {"approving": "approve",  "step": "s0",
                                "label": "开始 S0 冻结协议"},
    "review_s0_smoke":         {"approving": "approve",  "step": "s0_finish",
                                "label": "登记 S0 完成"},
    "accept_baseline":         {"approving": "continue", "step": "s1_review",
                                "label": "接受基线并继续"},
    "finalize_baseline_review": {"approving": "approve", "step": "s1_finish",
                                 "label": "登记 S1 完成"},
    "review_s2_evidence":      {"approving": "approve",  "step": "s2_finish",
                                "label": "登记 S2 完成"},
    "register_s3":             {"approving": "approve",  "step": "s3_review",
                                "label": "登记 S3 产物"},
    "choose_candidate":        {"approving": "approve",  "step": "s4",
                                "label": "进入 S4 实现候选"},
    "verify_s5_mechanism":     {"approving": "accept",   "step": "s5_review",
                                "label": "确认 S5 机制证据"},
    "review_api_s5":           {"approving": "accept",   "step": "s5_review",
                                "label": "确认 S5 机制证据"},
    "register_s5":             {"approving": "approve",  "step": "s5_finish",
                                "label": "登记 S5 完成"},
    # 修改：续跑先核验已有证据。
    "resume_s5": {"approving": "accept", "step": "s5_resume", "label": "继续已暂停的 S5"},
    "review_s5_interruption":  {"approving": "accept",   "step": "s5_resume",
                                "label": "核对证据后续跑 S5"},
}

# 这些闸门需要人做实质工作，API 不代为放行。
MANUAL_ONLY: dict[str, str] = {
    "review_s3_candidates": "S3 候选选择需要人工判断：请复核 S3/api-screening/ 后把"
                            "candidates.md、kb-lookup.json、methods.json、closed.json 写入 S3/",
    "reconfigure_baseline": "基线需要重新配置，API 不自动改动冻结站点",
}


def gate_for(action: str | None) -> dict[str, str] | None:
    return GATES.get(action or "")


def gate_options(action: str | None) -> list[str]:
    """某个闸门的合法决定：放行 + 拒绝。

    拒绝的措辞随闸门不同——S1 的 PAA 接口只认 stop，其余用 reject。
    """
    gate = gate_for(action)
    if gate is not None:
        declining = "stop" if gate["approving"] == "continue" else "reject"
        return [gate["approving"], declining]
    return ["approve", "reject"]


def next_action(snapshot: dict, run_id: str, approval: str | None = None) -> tuple[str, list[str]] | None:
    """决定下一步跑哪个阶段。

    返回 (阶段名, 参数) 或 None（没什么可做的，继续等）。
    需要人介入时抛 HumanRequired——除非 approval 正好是那个闸门的放行决定。
    """
    if terminal_status(snapshot) is not None:
        return None

    nxt = snapshot.get("next_stage")
    action = snapshot.get("required_action")
    status = snapshot.get("status")

    # 只要 PAA 要求一个动作，就先处理它；是否放行由 approval 决定。
    if status == "needs_human" or action:
        gate = gate_for(action)
        if gate is not None and approval == gate["approving"]:
            return gate["step"], [run_id]
        if action in MANUAL_ONLY:
            raise HumanRequired(action, ["approve", "reject"], MANUAL_ONLY[action])
        if gate is not None:
            raise HumanRequired(action, gate_options(action),
                                human_prompt(action, snapshot))
        if action:
            # 有名字但不在表里：说明 PAA 新增了动作，我们还没实现对应处理。
            raise Stall(f"PAA 要求 {action!r}，但驱动器没有对应的处理步骤")
        # 报了 needs_human 却没说哪一步：无法判断该做什么，也不能假装它是闸门。
        raise Stall(
            f"PAA 状态 needs_human，但 required_action 为空"
            f"（next_stage={nxt!r}）；无法判断该推进哪一步"
        )

    if nxt == "S0":
        return "s0", [run_id]
    if nxt == "S1":
        return "s1", [run_id]
    if nxt == "S2":
        return "s2", [run_id]
    if nxt == "S3":
        return "s3", [run_id]
    if nxt == "S4":
        return "s4", [run_id]
    if nxt == "S5":
        return "s5", [run_id]
    if nxt == "S6":
        return "s6", [run_id]
    if nxt == "S7":
        return "s7", [run_id]
    return None


def human_options(action: str | None) -> list[str]:
    return gate_options(action)


PROMPTS: dict[str, str] = {
    "confirm_s0_protocol": "S0 尚未开始，需要确认冻结协议可以运行。",
    "review_s0_smoke": "S0 冒烟已完成，需要确认基线服务可用并登记 S0。",
    "accept_baseline": "S1 A/A 已测完，需要确认噪声在门槛内并接受基线。",
    "finalize_baseline_review": "基线复核已通过，需要登记 S1 完成。",
    "review_s2_evidence": "S2 剖析证据已就绪，需要登记 S2 完成。",
    "review_s3_candidates": "S3 候选需要人工复核。",
    "register_s3": "S3 复核文件已齐，需要登记 S3 产物。",
    "choose_candidate": "S3 已完成，需要确认进入 S4 实现候选。",
    "verify_s5_mechanism": "S5 性能已通过，需要确认机制证据。",
    "review_api_s5": "S5 需要确认机制证据。",
    "register_s5": "S5 已通过，需要登记完成。",
    "review_s5_interruption": "S5 中途停下，需要确认是否继续。",
    "reconfigure_baseline": "基线需要重新配置。",
}


def human_prompt(action: str | None, snapshot: dict) -> str:
    if action in PROMPTS:
        return PROMPTS[action]
    if action in MANUAL_ONLY:
        return MANUAL_ONLY[action]
    gate = gate_for(action)
    if gate is not None:
        return f"需要人工确认：{gate['label']}。"
    stage = snapshot.get("next_stage")
    where = f"{stage} 阶段" if stage else "流程中"
    return f"{where}停在人工步骤（{action or '未命名'}），需要确认后继续。"


# --------------------------------------------------------------------------
# 阶段调度：把上面决定的阶段名落到 paa.py 的执行通道上。
# --------------------------------------------------------------------------


def _env(name: str) -> str:
    value = os.environ.get(name)
    if not value:
        raise RuntimeError(f"未配置 {name}")
    return value


def _stage_settings() -> tuple[str, str, str]:
    """S0..S7 只需要这三项。PAA_SITE_CONFIG 仅在新建 run 时用（见 paa._create_run）。"""
    return (
        _env("PAA_RUNS_ROOT"),
        _env("PAA_RUN_DIR"),
        _env("PAA_DRIVER"),
    )


def _done_at(run_id: str, stage: str, *extra: str) -> dict:
    """在 PAA 主机上调用 run.py done 把阶段登记为完成。

    paa_s0.py 的 worker 只做到冒烟就停在 needs_human，从不回写 done；
    这里补上那一步，否则 state.json 的 stages 里永远没有 S0。
    """
    root, _reference, driver = _stage_settings()
    script = (
        "import json, subprocess, sys\n"
        "from pathlib import Path\n"
        "root, run_id, driver, stage, *extra = sys.argv[1:]\n"
        "run = Path(root).resolve() / run_id\n"
        "result = subprocess.run([sys.executable, driver, 'done', '--run', str(run),\n"
        "                         '--stage', stage, *extra],\n"
        "                        cwd=Path(driver).parent.parent,\n"
        "                        capture_output=True, text=True)\n"
        "if result.returncode:\n"
        "    print(json.dumps({'status': 'conflict',\n"
        "                      'reason': (result.stderr or result.stdout or '').strip()[:300]}))\n"
        "else:\n"
        "    print(json.dumps({'status': 'registered'}))\n"
    )
    return paa._run_paa(script, [root, run_id, driver, stage, *extra], f"登记 {stage} 失败", timeout=30)


def dispatch(step: str, run_id: str, decision: str | None = None,
             candidate: str | None = None) -> dict:
    """同步执行一个阶段动作。调用方负责放到线程里跑。

    decision 是人给的决定（continue/approve/...）；candidate 是这次要驱动的
    候选 ID。两者不是一回事——把 decision 当候选 ID 传给 S4 会直接报错。
    """
    root, reference, driver = _stage_settings()

    if step == "s0":
        return paa._run_paa(
            f"WORKER = {S0_WORKER!r}\n" + START_S0,
            [root, run_id, reference, driver, AUTO_CONFIRMATION],
            "启动 PAA S0 失败",
        )
    if step == "s1":
        return paa._run_paa(
            f"WORKER = {S1_WORKER!r}\n" + S1_HOST,
            ["start", root, run_id, driver, AUTO_CONFIRMATION],
            "启动 PAA S1 失败", timeout=20,
        )
    if step == "s1_review":
        snapshot = paa._read_snapshot(run_id, report=True)
        baseline = (snapshot.get("evidence") or {}).get("baseline_performance") or {}
        digest = baseline.get("aa_sha256")
        if not digest:
            raise RuntimeError("S1 复核缺少 aa_sha256")
        return paa._run_paa(
            f"WORKER = {S1_WORKER!r}\n" + S1_HOST,
            # 修改：自动验收在 S1 锁内按冻结配置核对每轮原始记录。
            ["auto_review", root, run_id, driver, decision or "continue", digest,
             "核对冻结门槛、性能轮数、请求错误和两轮逐题结果", AUTO_CONFIRMATION],
            "S1 复核失败", timeout=20,
        )
    if step == "s2":
        return paa._run_paa(
            f"WORKER = {S2_WORKER!r}\n" + START_S2,
            [root, run_id, driver, AUTO_CONFIRMATION],
            "启动 PAA S2 失败",
        )
    if step == "s3":
        return paa._run_paa(
            S3_HOST, ["prepare", root, run_id, driver, ""], "执行 PAA S3 失败", timeout=35,
        )
    if step == "s3_review":
        return paa._run_paa(
            S3_HOST, ["review", root, run_id, driver, AUTO_CONFIRMATION],
            "S3 复核失败", timeout=35,
        )
    if step == "s4":
        # 修改：首次创建候选时读取 S3 已选出的候选 ID。
        cid = candidate or _current_candidate(run_id, allow_selected=True)
        if not cid:
            return {"status": "conflict", "reason": "S4 启动缺少候选 ID"}
        return paa._run_paa(
            f"WORKER = {S4_WORKER!r}\n" + START_S4,
            [root, run_id, driver, reference, cid, AUTO_CONFIRMATION],
            "启动 PAA S4 失败",
        )
    if step in ("s5", "s5_resume"):
        # 修改：续跑使用独立检查入口，不能再次调用普通启动。
        return paa._run_paa(
            f"WORKER = {S5_API_WORKER!r}\n" + S5_API_HOST,
            ["resume" if step == "s5_resume" else "start",
             root, run_id, driver, AUTO_CONFIRMATION, ""],
            "启动 PAA S5 失败",
        )
    # 新增：预检不会写入决定，登记时服务器再次核对完整证据。
    if step in ("s5_inspect_lt", "s5_register_lt"):
        mode = "inspect_lt" if step == "s5_inspect_lt" else "register_lt"
        return paa._run_paa(
            S5_API_HOST, [mode, root, run_id, driver, "代理依据用户授权按冻结条件核对 LT_SMALL_DENSE", decision or ""],
            "S5 目标算子核验失败", timeout=90,
        )
    if step == "s5_review":
        return paa._run_paa(
            f"WORKER = {S5_API_WORKER!r}\n" + S5_API_HOST,
            ["review", root, run_id, driver, AUTO_CONFIRMATION,
             decision or "机制证据已核，性能结论成立"],
            "S5 复核失败", timeout=60,
        )
    if step == "s6":
        cid = _current_candidate(run_id)
        if not cid:
            return {"status": "conflict", "reason": "S6 启动缺少候选 ID"}
        return paa._run_paa(
            f"WORKER = {S6_WORKER!r}\n" + START_S6,
            [root, run_id, driver, AUTO_CONFIRMATION, cid],
            "启动 PAA S6 失败",
        )
    if step == "s7":
        return paa._run_paa(S7_HOST, [root, run_id, driver], "生成 PAA S7 报告失败", timeout=25)

    # 登记类步骤：PAA 的 S0/S1/S2 worker 完成后停在人工闸门，不会自己回写 done。
    if step == "s0_finish":
        return _done_at(run_id, "S0")
    if step == "s1_finish":
        return _done_at(run_id, "S1")
    if step == "s2_finish":
        return _done_at(run_id, "S2")
    if step == "s5_finish":
        # S5 是判定阶段，--verdict 必填，从 analysis.json 取真实结论。
        script = (
            "import json, subprocess, sys\n"
            "from pathlib import Path\n"
            "root, run_id, driver, cid = sys.argv[1:]\n"
            "run = Path(root).resolve() / run_id\n"
            # 新增：单独登记时沿用本任务 S5 的同一版校验程序。
            "if (run/'freeze/gates-revision-ni-budget.json').is_file():\n"
            "    driver = str((Path(driver).resolve().parents[2]/'source-override-code-all-metrics/bin/run.py').resolve(strict=True))\n"
            "analysis = json.loads((run / 'cand' / cid / 'S5' / 'analysis.json').read_text(encoding='utf-8'))\n"
            "verdict = 'pass' if analysis.get('overall') == '性能通过' else 'fail'\n"
            "result = subprocess.run([sys.executable, driver, 'done', '--run', str(run),\n"
            "                         '--stage', 'S5', '--verdict', verdict],\n"
            "                        cwd=Path(driver).parent.parent,\n"
            "                        capture_output=True, text=True)\n"
            "if result.returncode:\n"
            "    print(json.dumps({'status': 'conflict',\n"
            "                      'reason': (result.stderr or result.stdout or '').strip()[:300]}))\n"
            "else:\n"
            "    print(json.dumps({'status': 'registered', 'verdict': verdict}))\n"
        )
        cid = _current_candidate(run_id)
        if not cid:
            return {"status": "conflict", "reason": "S5 登记缺少当前候选"}
        return paa._run_paa(script, [root, run_id, driver, cid], "登记 S5 失败", timeout=30)

    raise RuntimeError(f"未知阶段 {step}")


def _current_candidate(run_id: str, *, allow_selected: bool = False) -> str | None:
    """从快照里取当前候选 id。"""
    try:
        snapshot = paa._read_snapshot(run_id, report=True)
    except Exception:  # noqa: BLE001
        return None
    candidate = snapshot.get("candidate")
    # 修改：只有首次启动 S4 才允许使用已选出、尚未创建的候选。
    if not candidate and allow_selected:
        candidate = (snapshot.get("s4") or {}).get("eligible_candidate")
    if candidate:
        return str(candidate)
    return None


# --------------------------------------------------------------------------
# 主循环
# --------------------------------------------------------------------------


def _change_rows(snapshot: dict, completed: list[str], metrics: dict | None,
                 candidate: str) -> list[dict]:
    """changes 的 result 必须是真实结论，不能一律写 'done'。

    S4 只有做完/没做完；S5、S6 有通过判定；S7 是最终结论。
    没跑过的阶段不出现在列表里——写 'done' 会让人以为验过了。
    """
    evidence = snapshot.get("evidence") or {}
    result = snapshot.get("candidate_result")

    s5 = None
    perf = evidence.get("s5_performance") or {}
    if perf.get("verdict") == "性能通过":
        s5 = "pass"
    elif perf.get("verdict"):
        s5 = "fail"
    elif metrics and metrics.get("overall"):
        s5 = "pass" if metrics["overall"] == "性能通过" else "fail"

    s6 = None
    quality = evidence.get("s6_quality") or {}
    verdict = quality.get("verdict")
    if verdict in ("质量统计非劣通过", "pass"):
        s6 = "pass"
    elif isinstance(verdict, str) and verdict:
        s6 = "fail"

    outcomes = (
        ("S4", "done" if "S4" in completed else None),
        ("S5", s5 if "S5" in completed else None),
        ("S6", s6 if "S6" in completed else None),
        ("S7", ("pass" if result == "pass" else "fail") if "S7" in completed else None),
    )
    return [
        {"candidate": candidate, "stage": stage, "result": outcome}
        for stage, outcome in outcomes
        if outcome is not None
    ]


def _publish(task_id: str, snapshot: dict, run_id: str) -> TaskStatus:
    """把 snapshot 写进任务记录，返回当前对外状态。"""
    state = store.get(task_id)
    if state is None:
        return TaskStatus.failed
    objective = state["objective"]

    terminal = terminal_status(snapshot)
    metrics = extract_metrics(snapshot, objective)
    completed = snapshot.get("completed_stages") or []

    payload: dict[str, Any] = {
        "run_id": run_id,
        "paa_status": snapshot.get("status"),
        "required_action": snapshot.get("required_action"),
    }
    if metrics:
        payload["metrics"] = metrics
    candidate = snapshot.get("candidate")
    if candidate:
        payload["current_operator"] = candidate
        payload["changes"] = _change_rows(snapshot, completed, metrics, candidate)

    if terminal is not None:
        # 修改：失败保留已完成进度，并清除失效的审批入口。
        if terminal == TaskStatus.failed:
            stage_name = snapshot.get("next_stage")
            worker = snapshot.get(str(stage_name).lower()) or {}
            payload.update(
                reason=snapshot.get("reason") or
                f"PAA {stage_name or '当前阶段'} 已失败（步骤：{worker.get('worker_step') or '未提供'}），已停止推进",
                approval=None, options=[],
            )
        store.update(
            task_id,
            status=terminal.value,
            stage=Stage.finished.value,
            progress=completed_weight(completed) if terminal == TaskStatus.failed else 1.0,
            finished_at=time.time(),
            payload_patch=payload,
        )
        return terminal

    # 修改：已有匹配批准时仍处于执行中，不能重新开放审批入口。
    approval = state["payload"].get("approval") or {}
    action = snapshot.get("required_action")
    gate = gate_for(action)
    approved = bool(gate and approval.get("run_id") == run_id
                    and approval.get("required_action") == action
                    and approval.get("decision") == gate["approving"])
    # 新增：S3 自主研究正要启动，先保持运行状态，避免进度流误报待审批并断开。
    researching = snapshot.get("candidate_policy") == "research_only" and action == "review_s3_candidates"
    if researching:
        payload.update(options=[], reason="AI 正在研究本轮优化方案", required_action=None, paa_status="running")
    if snapshot.get("status") == "needs_human" and not approved and not researching:
        payload["options"] = human_options(action)
        payload["reason"] = human_prompt(action, snapshot)
        store.update(
            task_id,
            status=TaskStatus.needs_human.value,
            stage=coarse_stage(snapshot).value,
            progress=completed_weight(completed),
            payload_patch=payload,
        )
        return TaskStatus.needs_human

    if approved:
        payload.update(options=[], reason="正在处理已批准的操作")

    store.update(
        task_id,
        status=TaskStatus.running.value,
        stage=coarse_stage(snapshot).value,
        progress=completed_weight(completed),
        payload_patch=payload,
    )
    return TaskStatus.running


def _publish_human(task_id: str, human: "HumanRequired", snapshot: dict, run_id: str) -> None:
    """把待人工步骤写进任务记录。

    PAA 有时用 status='running' + required_action 表示「该复核了」，
    这时 snapshot 本身不带 needs_human 语义，必须由这里补上，
    否则任务会停在 running 且没有 options，用户永远等不到审批入口。
    """
    completed = snapshot.get("completed_stages") or []
    payload: dict[str, Any] = {
        "run_id": run_id,
        "paa_status": snapshot.get("status"),
        "required_action": human.action,
        "options": human.options,
        "reason": human.prompt,
    }
    if snapshot.get("candidate"):
        payload["current_operator"] = snapshot["candidate"]
    store.update(
        task_id,
        status=TaskStatus.needs_human.value,
        stage=coarse_stage(snapshot).value,
        progress=completed_weight(completed),
        payload_patch=payload,
    )


@exclusive  # 修改：执行权覆盖整个驱动生命周期，重复进入不派发。
async def run_task(task_id: str, *, resume_run_id: str | None = None) -> None:
    """驱动一个任务走完 PAA 流程。

    resume_run_id 非空时从已有 run 继续（/approve 之后走这条路），
    否则新开一个 run。
    """
    row = store.get(task_id)
    # 修改：已取消的任务不允许后台重新进入；内存请求仍由循环登记。
    if row is None or row["status"] == TaskStatus.cancelled.value:
        return

    store.update(
        task_id,
        status=TaskStatus.running.value,
        stage=Stage.preparing.value,
        started_at=row.get("started_at") or time.time(),
    )

    try:
        if resume_run_id:
            run_id = resume_run_id
        else:
            # 修改：将任务的真实请求传入创建流程，不能只传任务编号。
            requested = {key: row[key] for key in paa.SUPPORTED_TASK_PROFILE}
            # 新增：只有创建任务时明确授权才传入，审批续跑不改已有实验。
            if row.get("payload", {}).get("auto_capture") is True:
                requested["auto_capture"] = True
            # 新增：只传递入队时明确保存的策略，旧任务不自动获得多次补采权限。
            if row.get("payload", {}).get("capture_policy") is not None:
                requested["capture_policy"] = row["payload"]["capture_policy"]
            # 新增：标明任务由本入口管理，防止另一套控制台在复核期间接管。
            requested["task_managed"] = True
            created = await asyncio.to_thread(paa._create_run, task_id, request=requested)
            run_id = created["run_id"]
            store.attach_run(task_id, run_id)  # 修改：保留取消期间创建成功的实验编号。

        # 修改：审批恢复沿用任务首次启动时间。
        started_at = (store.get(task_id) or row).get("started_at") or time.time()
        deadline = started_at + float(row["budget_minutes"]) * 60
        idle_rounds = 0

        while True:
            if _cancelled(task_id):
                store.update(
                    task_id,
                    status=TaskStatus.cancelled.value,
                    stage=Stage.finished.value,
                    finished_at=time.time(),
                    payload_patch={"reason": "已取消", "run_id": run_id},
                )
                return

            snapshot = await asyncio.to_thread(paa._read_snapshot, run_id, report=True)
            # 修改：读取快照期间可能已取消，不能用旧快照继续派发。
            if _cancelled(task_id):
                return

            # 先判终态。只有终态才直接收工；"需要人工"要等下一步判断，
            # 因为可能已经有审批记录，那样就不该停。
            status = _publish(task_id, snapshot, run_id)
            if status in (TaskStatus.succeeded, TaskStatus.succeeded_no_gain,
                          TaskStatus.failed):
                return

            if time.time() > deadline:
                store.update(
                    task_id,
                    status=TaskStatus.failed.value,
                    stage=Stage.finished.value,
                    finished_at=time.time(),
                    payload_patch={
                        "reason": f"超过预算 {row['budget_minutes']} 分钟，已停止推进",
                        "run_id": run_id,
                    },
                )
                return

            current = store.get(task_id) or {}
            approval = (current.get("payload") or {}).get("approval") or {}
            # 修改：旧记录缺少绑定信息，或属于其他复核步骤时，均不放行。
            action = snapshot.get("required_action")
            decision = (
                approval.get("decision")
                if action and approval.get("run_id") == run_id
                and approval.get("required_action") == action
                else None
            )

            # 阶段 worker 还在跑时重复派发是安全的：PAA 的 host 脚本会返回
            # already_running / already_started，而不是 conflict。
            # 只有真 conflict 才是拒绝推进。

            try:
                # 修改：自主研究任务也可从 PATH 找到 OpenCode，旧任务仍按原显式配置。
                research = snapshot.get("candidate_policy") == "research_only"
                if action == "review_s3_candidates" and (research or os.getenv("PAA_OPENCODE_BIN")):
                    from .s3_auto import auto_review_s3
                    from .opencode_stage import StageReviewError
                    try:
                        cli = os.getenv("PAA_OPENCODE_BIN") or shutil.which("opencode")
                        if not cli:
                            raise StageReviewError("找不到 OpenCode，AI 自主研究已暂停，请配置 PAA_OPENCODE_BIN")
                        # 修改：两套任务入口共用同一个候选准备函数，失败时暂停。
                        from .auto_drive import prepare_candidate
                        await asyncio.to_thread(prepare_candidate, run_id)
                        # 新增：开发或补采期间用户取消时，不再派发复核与独立上卡测试。
                        if _cancelled(task_id):
                            return
                        await asyncio.to_thread(auto_review_s3, run_id, cli)
                    except StageReviewError as error:
                        raise HumanRequired(action, human_options(action), str(error)) from error
                    continue
                # 审批记录里的决定要带进决策：否则放过一次闸门后，
                # 下一轮读到的快照仍停在同一个 required_action，就会原地打转。
                plan = next_action(snapshot, run_id, decision)
            except HumanRequired as human:
                # PAA 可能用 status='running' + required_action 表达复核点，
                # 那种情况下 snapshot 不带 needs_human 语义，必须显式补写。
                _publish_human(task_id, human, snapshot, run_id)
                return
            except Stall as stall:
                store.update(
                    task_id,
                    status=TaskStatus.failed.value,
                    stage=Stage.finished.value,
                    finished_at=time.time(),
                    payload_patch={"reason": f"流程停滞：{stall}", "run_id": run_id},
                )
                return

            if plan is None:
                idle_rounds += 1
                if idle_rounds > IDLE_LIMIT:
                    # 不能静默 return：那会把任务留在 running，重启时又被
                    # store.init() 标成"壳进程重启"，把真正原因盖掉。
                    # 修改：从当前快照读取完成阶段，避免引用未定义变量。
                    detail = (
                        f"PAA 状态 {snapshot.get('status')!r}，"
                        f"next_stage={snapshot.get('next_stage')!r}，"
                        f"无可推进阶段（已完成 {snapshot.get('completed_stages') or []}）"
                    )
                    store.update(
                        task_id,
                        status=TaskStatus.failed.value,
                        stage=Stage.finished.value,
                        finished_at=time.time(),
                        payload_patch={"reason": f"流程停滞：{detail}", "run_id": run_id},
                    )
                    return
                await asyncio.sleep(POLL_SECONDS)
                continue
            idle_rounds = 0

            step, _args = plan
            # 审批决定要一起传下去：s1_review / s5_review 需要它来决定动作，
            # 只读来放行不传下去，等于放行了却不按人选的做。
            # 修改：派发前消费批准，保留最近一次使用记录；异常重试也不能复用旧批准。
            if decision is not None:
                store.update(task_id, payload_patch={
                    "approval": None,
                    "last_approval": {**approval, "consumed_at": time.time()},
                })
            result = await asyncio.to_thread(dispatch, step, run_id, decision)
            # 修改：派发期间取消后，不再处理旧返回值或继续后续阶段。
            if _cancelled(task_id):
                return
            # 修改：恢复检查未通过时保留现场，展示具体原因，不误报正在续跑。
            if result.get("status") == "needs_human":
                action = result["required_action"]
                _publish_human(task_id, HumanRequired(
                    action, human_options(action), result["reason"],
                ), snapshot, run_id)
                return
            if result.get("status") == "conflict":
                store.update(
                    task_id,
                    status=TaskStatus.failed.value,
                    stage=Stage.finished.value,
                    finished_at=time.time(),
                    payload_patch={
                        "reason": f"PAA 拒绝推进 {step}：{result.get('reason')}",
                        "run_id": run_id,
                    },
                )
                return

            await asyncio.sleep(POLL_SECONDS)

    except Exception as exc:  # noqa: BLE001
        store.update(
            task_id,
            status=TaskStatus.failed.value,
            stage=Stage.finished.value,
            finished_at=time.time(),
            payload_patch={"reason": f"执行异常: {type(exc).__name__}: {exc}"},
        )
    finally:
        _cancel_flags.pop(task_id, None)
