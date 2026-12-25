"""驱动器接线测试：用假 PAA 快照驱动 run_task，验证状态真的写进了 store。

不碰 GPU、不碰 PAA 主机——paa 的四个通道全部 monkeypatch 掉。
目的不是测 PAA，而是测「快照 → 任务记录」这段接线，以及遇到人工步骤时
会不会停下来而不是硬推。
"""
from __future__ import annotations

import asyncio

import pytest

from api import paa, runner, store
from api.schemas import Stage, TaskStatus


@pytest.fixture()
def temp_store(tmp_path, monkeypatch):
    monkeypatch.setattr(store, "DB_PATH", tmp_path / "tasks.db")
    if hasattr(store._local, "conn"):
        del store._local.conn
    store.init()
    yield
    if hasattr(store._local, "conn"):
        store._local.conn.close()
        del store._local.conn


def _make_task(objective: str = "tpot") -> str:
    return store.create(
        model="Qwen/Qwen3.5-9B", objective=objective, gpu_num=1,
        base_image="sglang:baseline", budget_minutes=120,
    )


def _scripted_paa(monkeypatch, snapshots: list[dict]) -> dict:
    """按顺序回放假快照；记录每次据此决定要跑哪个阶段。"""
    queue = list(snapshots)
    calls: dict[str, list] = {"create": [], "read": [], "dispatch": []}

    def fake_create(_task_id, *, request):
        # 修改：同时验证驱动确实传递了请求参数。
        # 修改：确认控制台不能接管任务接口创建的实验。
        assert request == dict(paa.SUPPORTED_TASK_PROFILE, task_managed=True)
        calls["create"].append(_task_id)
        return {"run_id": "20261207-api-deadbeefdeadbeefdeadbeef", "created": True}

    def fake_read(run_id, report=False):
        calls["read"].append((run_id, report))
        if not queue:
            return snapshots[-1]
        return queue.pop(0) if len(queue) > 1 else queue[0]

    def fake_dispatch(step, run_id, decision=None):
        calls["dispatch"].append((step, run_id))
        return {"status": "queued", "run_id": run_id}

    monkeypatch.setattr(paa, "_create_run", fake_create)
    monkeypatch.setattr(paa, "_read_snapshot", fake_read)
    monkeypatch.setattr(runner, "dispatch", fake_dispatch)
    monkeypatch.setattr(runner, "POLL_SECONDS", 0)
    return calls


def test_run_task_stops_at_human_gate(temp_store, monkeypatch):
    """S3 待复核时必须停下来，不能自动签字。"""
    _make_task()
    task_id = _make_task()

    snap = {
        "status": "needs_human",
        "next_stage": "S3",
        "required_action": "register_s3",
        "completed_stages": ["S0", "S1", "S2"],
    }
    calls = _scripted_paa(monkeypatch, [snap])

    asyncio.run(runner.run_task(task_id))

    row = store.get(task_id)
    assert row["status"] == TaskStatus.needs_human.value
    assert row["progress"] == pytest.approx(runner.completed_weight(["S0", "S1", "S2"]))
    assert row["payload"]["options"] == ["approve", "reject"]
    assert "S3" in row["payload"]["reason"]
    # 停在人工步骤时不应该去推进任何阶段
    assert calls["dispatch"] == []


def test_run_task_reaches_success(temp_store, monkeypatch):
    """走到 candidate_closed/pass 时应该是 succeeded，进度 1.0。"""
    task_id = _make_task()

    snap = {
        "status": "candidate_closed",
        "candidate_result": "pass",
        "completed_stages": ["S0", "S1", "S2", "S3", "S4", "S5", "S6", "S7"],
        "candidate": "FFN_DOWN_LT",
        "evidence": {
            "s5_performance": {
                "verdict": "性能通过",
                "metrics": {
                    "P1:tpot_tokw": {"role": "primary", "change_pct": -1.78,
                                     "verdict": "≥1%改善"},
                    "P1:ttft_p50": {"role": "ni", "change_pct": -0.11,
                                    "verdict": "非劣通过"},
                },
            }
        },
    }
    _scripted_paa(monkeypatch, [snap])

    asyncio.run(runner.run_task(task_id))

    row = store.get(task_id)
    assert row["status"] == TaskStatus.succeeded.value
    assert row["stage"] == Stage.finished.value
    assert row["progress"] == 1.0
    metrics = row["payload"]["metrics"]
    assert metrics["overall"] == "性能通过"
    assert metrics["primary"]["P1:tpot_tokw"]["change_pct"] == -1.78


def test_run_task_no_gain_is_still_success_status(temp_store, monkeypatch):
    """fail 的候选是「跑了但没收益」，不是任务失败。"""
    task_id = _make_task()

    snap = {
        "status": "candidate_closed",
        "candidate_result": "fail",
        "completed_stages": ["S0", "S1", "S2", "S3", "S4", "S5", "S7"],
    }
    _scripted_paa(monkeypatch, [snap])

    asyncio.run(runner.run_task(task_id))

    row = store.get(task_id)
    assert row["status"] == TaskStatus.succeeded_no_gain.value
    assert row["progress"] == 1.0


def test_run_task_advances_through_stages(temp_store, monkeypatch):
    """依次经过 S0 → S2，每次都在对应阶段调 dispatch。"""
    task_id = _make_task()

    running = lambda nxt: {
        "status": "running", "next_stage": nxt, "completed_stages": [],
    }
    snapshots = [running("S0"), running("S2"), {
        "status": "candidate_closed", "candidate_result": "fail",
        "completed_stages": ["S0", "S1", "S2"],
    }]
    calls = _scripted_paa(monkeypatch, snapshots)

    asyncio.run(runner.run_task(task_id))

    steps = [c[0] for c in calls["dispatch"]]
    assert steps == ["s0", "s2"]


def test_run_task_fails_on_paa_conflict(temp_store, monkeypatch):
    """PAA 拒绝推进时要落到 failed，并带上原因。"""
    task_id = _make_task()
    snap = {"status": "running", "next_stage": "S0", "completed_stages": []}
    _scripted_paa(monkeypatch, [snap])
    monkeypatch.setattr(
        runner, "dispatch",
        lambda step, run_id, decision=None: {"status": "conflict", "reason": "existing_s0"},
    )

    asyncio.run(runner.run_task(task_id))

    row = store.get(task_id)
    assert row["status"] == TaskStatus.failed.value
    assert "existing_s0" in row["payload"]["reason"]


def test_run_task_records_exception(temp_store, monkeypatch):
    """未预期异常不能让任务永远卡在 running。"""
    task_id = _make_task()
    _scripted_paa(monkeypatch, [{"status": "running", "next_stage": "S0",
                                 "completed_stages": []}])

    def boom(step, run_id, decision=None):
        raise RuntimeError("驱动炸了")

    monkeypatch.setattr(runner, "dispatch", boom)

    asyncio.run(runner.run_task(task_id))

    row = store.get(task_id)
    assert row["status"] == TaskStatus.failed.value
    assert "驱动炸了" in row["payload"]["reason"]


def test_run_task_resumes_existing_run(temp_store, monkeypatch):
    """resume_run_id 非空时不再新建 run。"""
    task_id = _make_task()
    snap = {"status": "candidate_closed", "candidate_result": "pass",
            "completed_stages": ["S0", "S1", "S2", "S3", "S4", "S5", "S6", "S7"]}
    calls = _scripted_paa(monkeypatch, [snap])

    asyncio.run(runner.run_task(task_id, resume_run_id="20261207-api-aaaa"))

    assert calls["create"] == []
    assert calls["read"][0][0] == "20261207-api-aaaa"


def test_run_task_cancel(temp_store, monkeypatch):
    """取消后状态是 cancelled，不是 failed。"""
    task_id = _make_task()
    _scripted_paa(monkeypatch, [{"status": "running", "next_stage": "S0",
                                 "completed_stages": []}])
    runner.request_cancel(task_id)

    asyncio.run(runner.run_task(task_id))

    row = store.get(task_id)
    assert row["status"] == TaskStatus.cancelled.value


def test_publish_never_marks_success_without_terminal(temp_store):
    """只有 candidate_closed 才算结束；running 不能写成 succeeded。"""
    task_id = _make_task()
    snapshot = {"status": "running", "next_stage": "S5", "completed_stages": ["S0"]}

    status = runner._publish(task_id, snapshot, "r1")

    assert status == TaskStatus.running
    assert store.get(task_id)["status"] == TaskStatus.running.value


def test_run_task_human_gate_with_paa_status_running(temp_store, monkeypatch):
    """回归：PAA 用 status='running' + required_action 表达复核点。

    这种快照本身不带 needs_human 语义，驱动器必须自己补上，
    否则任务会停在 running 且没有 options，用户永远等不到审批入口。
    """
    task_id = _make_task()
    snap = {
        "status": "running",
        "next_stage": "S1",
        "required_action": "accept_baseline",
        "completed_stages": ["S0"],
    }
    _scripted_paa(monkeypatch, [snap])

    asyncio.run(runner.run_task(task_id))

    row = store.get(task_id)
    assert row["status"] == TaskStatus.needs_human.value
    assert row["payload"]["options"] == ["continue", "stop"]
    assert row["payload"]["required_action"] == "accept_baseline"
    assert row["payload"]["reason"]
    assert row["progress"] == pytest.approx(runner.completed_weight(["S0"]))


# ---------------------------------------------------------------- 审查修复回归


def test_approve_actually_advances_past_the_gate(temp_store, monkeypatch):
    """回归：点了通过之后必须真的去执行复核，而不是原地打转。

    之前的 bug：next_action 无条件先抛 HumanRequired，run_task 又不把
    decision 传给 dispatch，所以审批后状态回到 running，下一轮撞同一个闸门。
    """
    task_id = _make_task()

    # PAA 一直停在 S1 复核点，直到收到 review 才前进
    state = {"rebased": False}

    def fake_read(run_id, report=False):
        if state["rebased"]:
            return {"status": "candidate_closed", "candidate_result": "pass",
                    "completed_stages": ["S0", "S1", "S2", "S3", "S4", "S5", "S6", "S7"]}
        return {"status": "running", "next_stage": "S1",
                "required_action": "accept_baseline", "completed_stages": ["S0"]}

    def fake_dispatch(step, run_id, decision=None):
        if step == "s1_review":
            assert decision == "continue", f"decision 没传进来: {decision!r}"
            state["rebased"] = True
        return {"status": "queued"}

    monkeypatch.setattr(paa, "_create_run", lambda _t: {"run_id": "r1", "created": True})
    monkeypatch.setattr(paa, "_read_snapshot", fake_read)
    monkeypatch.setattr(runner, "dispatch", fake_dispatch)
    monkeypatch.setattr(runner, "POLL_SECONDS", 0)

    # 第一次：应该停在人工闸门
    asyncio.run(runner.run_task(task_id, resume_run_id="r1"))
    row = store.get(task_id)
    assert row["status"] == TaskStatus.needs_human.value

    # 模拟 /approve 记下决定
    # 修改：模拟真实审批接口，绑定本任务的 S1 复核。
    store.update(task_id, status=TaskStatus.running.value,
                 payload_patch={"approval": {
                     "decision": "continue", "run_id": "r1",
                     "required_action": "accept_baseline",
                 }})

    # 第二次：必须真的推进并走到终态
    asyncio.run(runner.run_task(task_id, resume_run_id="r1"))
    row = store.get(task_id)
    assert row["status"] != TaskStatus.needs_human.value, "审批后仍然卡在同一个闸门"
    assert state["rebased"] is True
    assert row["status"] == TaskStatus.succeeded.value


def test_idle_stall_marks_failed_not_lingering(temp_store, monkeypatch):
    """回归：无事可做且未到终态时，不能静默 return 留下 running 僵尸。"""
    task_id = _make_task()
    snap = {"status": "running", "next_stage": None,
            "completed_stages": ["S0", "S1"]}
    _scripted_paa(monkeypatch, [snap])

    asyncio.run(runner.run_task(task_id))

    row = store.get(task_id)
    assert row["status"] == TaskStatus.failed.value, "空转后应显式失败，而不是留在 running"
    assert row["stage"] == Stage.finished.value
    assert row["payload"].get("reason")


def test_changes_reflect_real_verdicts(temp_store, monkeypatch):
    """回归：changes 里的 result 必须是真实结论，不是一律 'done'。"""
    task_id = _make_task()
    snap = {
        "status": "candidate_closed",
        "candidate_result": "fail",
        "completed_stages": ["S0", "S1", "S2", "S3", "S4", "S5", "S7"],
        "candidate": "FFN_DOWN_LT",
        "evidence": {
            "s5_performance": {
                "verdict": "性能未通过",
                "metrics": {"P1:tpot_tokw": {"role": "primary", "change_pct": -1.78,
                                             "verdict": "≥1%改善"}},
            }
        },
    }
    _scripted_paa(monkeypatch, [snap])

    asyncio.run(runner.run_task(task_id))

    changes = {c["stage"]: c["result"] for c in store.get(task_id)["payload"]["changes"]}
    assert changes["S5"] == "fail", f"S5 应写成 fail，实际 {changes['S5']!r}"
    assert "S6" not in changes, "没跑过的阶段不能出现在 changes 里"


# ---------------------------------------------------------------- 全流程走查

# paa.py snapshot() 实际输出的键。用它造快照，避免再用我臆想的结构。
def _paa_snapshot(*, status, completed, next_stage=None, required_action=None,
                  candidate=None, candidate_result=None, evidence=None):
    return {
        "run_id": "20261207-api-deadbeefdeadbeefdeadbeef",
        "name": "api-test",
        "source": "paa",
        "model": "Qwen3.5-9B",
        "status": status,
        "completed_stages": list(completed),
        "next_stage": next_stage,
        "required_action": required_action,
        "candidate": candidate,
        "candidate_result": candidate_result,
        "updated_at": "2026-12-07 18:00:00",
        "evidence": evidence or {},
    }


def test_full_walk_s0_through_s7(temp_store, monkeypatch):
    """从 S0 一直走到 S7，每一步都按 paa.py 真实的 action 名。

    这条测试是为了回答一个问题：这套驱动器到底能不能把一条链走完。
    之前三个 bug（S0 不回写、审批打转、空转残留）任何一个都会让它走不完。
    """
    task_id = _make_task()
    driven: list[str] = []

    # PAA 的状态机：每次推进后走到下一个闸门/阶段
    STEPS = [
        # (当前快照, 期望本步执行的动作)
        (_paa_snapshot(status="needs_human", completed=[], next_stage="S0",
                       required_action="confirm_s0_protocol"), "s0"),
        (_paa_snapshot(status="needs_human", completed=[], next_stage="S0",
                       required_action="review_s0_smoke"), "s0_finish"),
        (_paa_snapshot(status="pending", completed=["S0"], next_stage="S1"), "s1"),
        (_paa_snapshot(status="needs_human", completed=["S0"], next_stage="S1",
                       required_action="accept_baseline"), "s1_review"),
        (_paa_snapshot(status="needs_human", completed=["S0"], next_stage="S1",
                       required_action="finalize_baseline_review"), "s1_finish"),
        (_paa_snapshot(status="pending", completed=["S0", "S1"], next_stage="S2"), "s2"),
        (_paa_snapshot(status="needs_human", completed=["S0", "S1"], next_stage="S2",
                       required_action="review_s2_evidence"), "s2_finish"),
        (_paa_snapshot(status="pending", completed=["S0", "S1", "S2"],
                       next_stage="S3"), "s3"),
        (_paa_snapshot(status="needs_human", completed=["S0", "S1", "S2"],
                       next_stage="S3", required_action="register_s3"), "s3_review"),
        (_paa_snapshot(status="needs_human", completed=["S0", "S1", "S2", "S3"],
                       next_stage=None, required_action="choose_candidate"), "s4"),
        (_paa_snapshot(status="candidate_closed", completed=[
            "S0", "S1", "S2", "S3", "S4", "S5", "S7"],
            candidate="FFN_DOWN_LT", candidate_result="fail"), None),
    ]

    # 闸门放行决定：按动作查表，和真实 API 的 /approve 一致
    approvals = {action: runner.GATES[action]["approving"]
                 for action in runner.GATES}
    index = {"i": 0}

    def fake_read(run_id, report=False):
        return STEPS[min(index["i"], len(STEPS) - 1)][0]

    def fake_dispatch(step, run_id, decision=None):
        driven.append(step)
        index["i"] += 1
        return {"status": "queued"}

    monkeypatch.setattr(paa, "_create_run", lambda _t: {"run_id": "r1", "created": True})
    monkeypatch.setattr(paa, "_read_snapshot", fake_read)
    monkeypatch.setattr(runner, "dispatch", fake_dispatch)
    monkeypatch.setattr(runner, "POLL_SECONDS", 0)

    # 每一轮：跑到停或结束，然后按闸门放行再继续
    for _ in range(40):
        asyncio.run(runner.run_task(task_id, resume_run_id="r1"))
        row = store.get(task_id)
        if row["status"] in (TaskStatus.succeeded.value,
                             TaskStatus.succeeded_no_gain.value,
                             TaskStatus.failed.value):
            break
        if row["status"] == TaskStatus.needs_human.value:
            action = row["payload"].get("required_action")
            decision = approvals.get(action)
            assert decision, f"{action} 不在闸门表里，无法放行"
            # 修改：每个复核步骤单独批准，不沿用上一步的批准。
            store.update(task_id, status=TaskStatus.running.value,
                         payload_patch={"approval": {
                             "decision": decision, "run_id": "r1",
                             "required_action": action,
                         }})

    expected = ["s0", "s0_finish", "s1", "s1_review", "s1_finish", "s2", "s2_finish",
                "s3", "s3_review", "s4"]
    assert driven == expected, f"实际走法: {driven}"
    assert store.get(task_id)["status"] == TaskStatus.succeeded_no_gain.value
