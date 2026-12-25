"""任务驱动器测试。

只测纯函数和状态映射——不碰 GPU、不碰 PAA 主机。
真正的端到端需要 PAA 环境，放在集成测试里。
"""
from __future__ import annotations

import pytest

from api import runner
from api.schemas import Stage, TaskStatus


# ---------------------------------------------------------------- 权重与进度


def test_completed_weight_empty():
    assert runner.completed_weight([]) == 0.0


def test_completed_weight_all():
    assert runner.completed_weight(list(runner.STAGE_WEIGHTS)) == 1.0


def test_completed_weight_partial_is_monotonic():
    seen = [runner.completed_weight(list(runner.STAGE_WEIGHTS)[:i]) for i in range(1, 9)]
    assert seen == sorted(seen)
    assert all(0.0 <= v <= 1.0 for v in seen)


def test_completed_weight_ignores_unknown_stage():
    base = runner.completed_weight(["S0", "S1"])
    assert runner.completed_weight(["S0", "S1", "S9"]) == base


def test_completed_weight_caps_at_one():
    # 重复与未知项不应把进度推过 1.0
    assert runner.completed_weight(list(runner.STAGE_WEIGHTS) * 2) == 1.0


# ---------------------------------------------------------------- 粗阶段映射


@pytest.mark.parametrize(
    "nxt,expected",
    [
        ("S0", Stage.preparing),
        ("S1", Stage.preparing),
        ("S2", Stage.profiling),
        ("S3", Stage.screening),
        ("S4", Stage.developing),
        ("S5", Stage.validating),
        ("S6", Stage.validating),
        ("S7", Stage.reporting),
    ],
)
def test_coarse_stage_maps_every_paa_stage(nxt, expected):
    assert runner.coarse_stage({"next_stage": nxt}) == expected


def test_coarse_stage_falls_back_to_last_completed():
    snap = {"next_stage": None, "completed_stages": ["S0", "S1", "S2"]}
    assert runner.coarse_stage(snap) == Stage.profiling


def test_coarse_stage_queued_when_nothing_done():
    assert runner.coarse_stage({"next_stage": None, "completed_stages": []}) == Stage.queued


def test_coarse_stage_finished_when_candidate_closed():
    snap = {"next_stage": None, "status": "candidate_closed", "candidate_result": "fail"}
    assert runner.coarse_stage(snap) == Stage.finished


# ---------------------------------------------------------------- 终态判定


def test_terminal_status_pass_maps_to_succeeded():
    snap = {"status": "candidate_closed", "candidate_result": "pass"}
    assert runner.terminal_status(snap) == TaskStatus.succeeded


def test_terminal_status_fail_maps_to_no_gain():
    snap = {"status": "candidate_closed", "candidate_result": "fail"}
    assert runner.terminal_status(snap) == TaskStatus.succeeded_no_gain


def test_terminal_status_running_is_none():
    assert runner.terminal_status({"status": "running"}) is None


def test_terminal_status_closed_without_result_is_no_gain():
    # 防止 candidate_result 缺失时被误判成成功
    assert runner.terminal_status({"status": "candidate_closed"}) == TaskStatus.succeeded_no_gain


# ---------------------------------------------------------------- 指标提取


def _snapshot_with_perf(results: dict, verdict: str = "性能通过") -> dict:
    return {
        "evidence": {"s5_performance": {"verdict": verdict, "metrics": results}}
    }


def test_extract_metrics_splits_primary_and_ni():
    snap = _snapshot_with_perf(
        {
            "P1:tpot_tokw": {"role": "primary", "change_pct": -1.78, "verdict": "≥1%改善"},
            "P1:ttft_p50": {"role": "ni", "change_pct": -0.11, "verdict": "非劣通过"},
            "P1:e2e_mean": {"role": "report", "change_pct": -1.99, "verdict": "仅报告"},
        }
    )
    m = runner.extract_metrics(snap, "tpot")
    assert m is not None
    assert set(m["primary"]) == {"P1:tpot_tokw"}
    assert set(m["non_inferior"]) == {"P1:ttft_p50"}
    # report 角色不进任何一组，不冒充门槛
    assert "P1:e2e_mean" not in m["primary"]
    assert "P1:e2e_mean" not in m["non_inferior"]
    assert m["overall"] == "性能通过"
    assert m["objective"] == "tpot"


def test_extract_metrics_preserves_numbers_untouched():
    snap = _snapshot_with_perf(
        {"P1:tpot_tokw": {"role": "primary", "change_pct": -1.7822142190587087,
                          "verdict": "≥1%改善"}}
    )
    m = runner.extract_metrics(snap, "tpot")
    assert m["primary"]["P1:tpot_tokw"]["change_pct"] == -1.7822142190587087


def test_extract_metrics_none_without_evidence():
    assert runner.extract_metrics({}, "tpot") is None


def test_extract_metrics_none_when_s5_absent():
    snap = {"evidence": {"s5_stress": {"x": 1}}}
    assert runner.extract_metrics(snap, "tpot") is None


def test_extract_metrics_handles_empty_results():
    assert runner.extract_metrics(_snapshot_with_perf({}), "tpot") is None


def test_extract_metrics_skips_non_dict_rows():
    snap = _snapshot_with_perf({"broken": None})
    assert runner.extract_metrics(snap, "tpot") is None


# ---------------------------------------------------------------- next_action


@pytest.mark.parametrize(
    "nxt,expected_step",
    [("S0", "s0"), ("S2", "s2"), ("S4", "s4"), ("S5", "s5"),
     ("S6", "s6"), ("S7", "s7")],
)
def test_next_action_returns_step(nxt, expected_step):
    plan = runner.next_action({"next_stage": nxt, "status": "running"}, "r1")
    assert plan is not None and plan[0] == expected_step


def test_next_action_none_when_closed():
    snap = {"status": "candidate_closed", "candidate_result": "pass"}
    assert runner.next_action(snap, "r1") is None


def test_next_action_raises_human_for_s3_review():
    snap = {"next_stage": "S3", "status": "needs_human",
            "required_action": "register_s3"}
    with pytest.raises(runner.HumanRequired) as exc:
        runner.next_action(snap, "r1")
    assert exc.value.action == "register_s3"
    assert "approve" in exc.value.options


def test_next_action_raises_human_for_s1_review():
    snap = {"next_stage": "S1", "status": "running",
            "required_action": "accept_baseline"}
    with pytest.raises(runner.HumanRequired):
        runner.next_action(snap, "r1")


def test_next_action_raises_human_for_s5_mechanism():
    snap = {"next_stage": "S5", "status": "needs_human",
            "required_action": "verify_s5_mechanism"}
    with pytest.raises(runner.HumanRequired):
        runner.next_action(snap, "r1")


def test_next_action_s1_measured_pauses_but_start_does_not():
    # 还没测完（没有 required_action）应该直接启动，而不是停下来问人
    plan = runner.next_action({"next_stage": "S1", "status": "running"}, "r1")
    assert plan == ("s1", ["r1"])


def test_next_action_unknown_stage_returns_none():
    assert runner.next_action({"next_stage": "S8", "status": "running"}, "r1") is None


# ---------------------------------------------------------------- 人工选项


def test_human_options_known_actions():
    assert runner.human_options("accept_baseline") == ["continue", "stop"]
    assert runner.human_options("register_s3") == ["approve", "reject"]
    assert runner.human_options("verify_s5_mechanism") == ["accept", "reject"]


def test_human_options_unknown_action_has_default():
    opts = runner.human_options("something_new")
    assert opts and all(isinstance(o, str) for o in opts)


def test_human_options_handles_none():
    assert runner.human_options(None)


def test_human_prompt_mentions_stage():
    assert "S0" in runner.human_prompt("review_s0_smoke", {"s0": {"x": 1}})
    assert "S1" in runner.human_prompt("accept_baseline", {"s1": {"x": 1}})
    assert runner.human_prompt("whatever", {})


# ---------------------------------------------------------------- 取消标志


def test_cancel_flag_roundtrip():
    runner.request_cancel("t_test")
    assert runner._cancelled("t_test") is True
    assert runner._cancelled("t_other") is False
    runner._cancel_flags.pop("t_test", None)


# ---------------------------------------------------------------- 审查修复回归


def test_stage_settings_does_not_require_site_config():
    """s0..s7 都不需要 PAA_SITE_CONFIG（只有建 run 时才用）。

    之前 _stage_settings 无条件要四个变量，配置够用却报错。
    """
    import os

    saved = {k: os.environ.get(k) for k in
             ("PAA_RUNS_ROOT", "PAA_RUN_DIR", "PAA_DRIVER", "PAA_SITE_CONFIG")}
    try:
        os.environ["PAA_RUNS_ROOT"] = "/runs"
        os.environ["PAA_RUN_DIR"] = "/ref"
        os.environ["PAA_DRIVER"] = "/drv/run.py"
        os.environ.pop("PAA_SITE_CONFIG", None)
        root, reference, driver = runner._stage_settings()
        assert (root, reference, driver) == ("/runs", "/ref", "/drv/run.py")
    finally:
        for k, v in saved.items():
            if v is None:
                os.environ.pop(k, None)
            else:
                os.environ[k] = v


def test_stage_settings_still_requires_the_three_it_needs():
    import os

    saved = {k: os.environ.get(k) for k in
             ("PAA_RUNS_ROOT", "PAA_RUN_DIR", "PAA_DRIVER")}
    try:
        for k in saved:
            os.environ.pop(k, None)
        with pytest.raises(RuntimeError):
            runner._stage_settings()
    finally:
        for k, v in saved.items():
            if v is not None:
                os.environ[k] = v


@pytest.mark.parametrize(
    "action,approving,step",
    [
        # 这些字符串取自 paa.py / paa_s*.py 实际产出的 required_action，
        # 不是猜的。改 PAA 那边必须同步改这里。
        ("confirm_s0_protocol", "approve", "s0"),
        ("review_s0_smoke", "approve", "s0_finish"),
        ("accept_baseline", "continue", "s1_review"),
        ("finalize_baseline_review", "approve", "s1_finish"),
        ("review_s2_evidence", "approve", "s2_finish"),
        ("register_s3", "approve", "s3_review"),
        ("choose_candidate", "approve", "s4"),
        ("verify_s5_mechanism", "accept", "s5_review"),
        ("review_api_s5", "accept", "s5_review"),
        ("register_s5", "approve", "s5_finish"),
        # 修改：验证独立的续跑入口。
        ("review_s5_interruption", "accept", "s5_resume"),
    ],
)
def test_each_human_gate_has_a_resume_step(action, approving, step):
    """每个放人进来的闸门，都必须对应一个审批后真正执行的步骤。

    缺这一步就会出现「点了通过、状态回到 running、下一轮又撞同一闸门」的死循环。
    """
    gate = runner.gate_for(action)
    assert gate is not None, f"{action} 没有定义审批后动作"
    assert gate["step"] == step
    assert gate["approving"] == approving
    assert approving in runner.gate_options(action)


def test_every_gate_action_is_a_real_paa_action():
    """闸门表里的键必须都是 PAA 真会产出的值，不能有拼错的死条目。"""
    real = {
        "confirm_s0_protocol", "review_s0_smoke",
        "accept_baseline", "finalize_baseline_review", "reconfigure_baseline",
        "review_s2_evidence",
        "review_s3_candidates", "register_s3",
        "choose_candidate",
        "verify_s5_mechanism", "register_s5", "review_s5_interruption",
        "review_api_s5", "resume_s5",
    }
    assert set(runner.GATES) <= real, f"未知闸门: {set(runner.GATES) - real}"
    assert set(runner.MANUAL_ONLY) <= real, f"未知手工步骤: {set(runner.MANUAL_ONLY) - real}"


def test_no_gate_left_without_options():
    """每个闸门都要能算出合法决定，否则前端给不出按钮。"""
    for action in runner.GATES:
        opts = runner.gate_options(action)
        assert opts, action
        assert all(isinstance(o, str) and o for o in opts), action


def test_gate_for_returns_none_for_unknown_action():
    assert runner.gate_for("something_unknown") is None
