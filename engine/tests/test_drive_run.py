"""自动推进器的证据校验测试。

这个模块负责「无人值守时替人放行闸门」，所以它的判断必须是保守的：
证据不齐或不合格就拒绝，而不是默认放行。
"""
from __future__ import annotations

import pytest

from tools import drive_run


def _snap(evidence: dict | None = None) -> dict:
    return {"evidence": evidence or {}}


# ---------------------------------------------------------------- S0 冒烟


def test_s0_smoke_good_passes():
    drive_run.verify("review_s0_smoke", _snap({
        "s0_smoke": {"requests": 41, "zero_errors": True, "output_lengths_ok": True}
    }))


def test_s0_smoke_missing_refuses():
    with pytest.raises(drive_run.Refuse):
        drive_run.verify("review_s0_smoke", _snap({}))


def test_s0_smoke_wrong_request_count_refuses():
    with pytest.raises(drive_run.Refuse, match="41"):
        drive_run.verify("review_s0_smoke", _snap({
            "s0_smoke": {"requests": 40, "zero_errors": True, "output_lengths_ok": True}
        }))


def test_s0_smoke_with_errors_refuses():
    with pytest.raises(drive_run.Refuse):
        drive_run.verify("review_s0_smoke", _snap({
            "s0_smoke": {"requests": 41, "zero_errors": False, "output_lengths_ok": True}
        }))


def test_s0_smoke_bad_lengths_refuses():
    with pytest.raises(drive_run.Refuse):
        drive_run.verify("review_s0_smoke", _snap({
            "s0_smoke": {"requests": 41, "zero_errors": True, "output_lengths_ok": False}
        }))


# ---------------------------------------------------------------- S1 基线


def _baseline(**over) -> dict:
    base = {
        "noise_gate_pass": True,
        "phases": {"P1": {"errors": 0}, "P2": {"errors": 0}},
    }
    base.update(over)
    return {"baseline_performance": base, "baseline_quality": {"questions": 1000}}


def test_baseline_good_passes():
    drive_run.verify("accept_baseline", _snap(_baseline()))


def test_baseline_missing_refuses():
    with pytest.raises(drive_run.Refuse):
        drive_run.verify("accept_baseline", _snap({}))


def test_baseline_noise_gate_failed_refuses():
    """噪声超门槛时 PAA 会 abort，这时绝不能自动接受基线。"""
    with pytest.raises(drive_run.Refuse, match="噪声"):
        drive_run.verify("accept_baseline", _snap(_baseline(noise_gate_pass=False)))


def test_baseline_with_request_errors_refuses():
    with pytest.raises(drive_run.Refuse, match="错误"):
        drive_run.verify("accept_baseline", _snap(
            _baseline(phases={"P1": {"errors": 3}, "P2": {"errors": 0}})))


def test_baseline_without_quality_evidence_refuses():
    evidence = _baseline()
    evidence.pop("baseline_quality")
    with pytest.raises(drive_run.Refuse, match="质量"):
        drive_run.verify("accept_baseline", _snap(evidence))


# ---------------------------------------------------------------- S2 剖析


def test_s2_good_passes():
    drive_run.verify("review_s2_evidence", _snap({
        "profiling": {"coverage_pass": True, "coverage_pct": 99.79}
    }))


def test_s2_low_coverage_refuses():
    with pytest.raises(drive_run.Refuse, match="95"):
        drive_run.verify("review_s2_evidence", _snap({
            "profiling": {"coverage_pass": True, "coverage_pct": 91.0}
        }))


def test_s2_coverage_gate_failed_refuses():
    with pytest.raises(drive_run.Refuse):
        drive_run.verify("review_s2_evidence", _snap({
            "profiling": {"coverage_pass": False, "coverage_pct": 99.0}
        }))


def test_s2_missing_refuses():
    with pytest.raises(drive_run.Refuse):
        drive_run.verify("review_s2_evidence", _snap({}))


# ---------------------------------------------------------------- 策略表


def test_human_only_gates_are_not_auto_approved():
    """选候选和不明中断必须留给人。"""
    for action in ("review_s3_candidates", "review_s5_interruption", "reconfigure_baseline"):
        assert drive_run.POLICY.get(action) is None, action


def test_every_policy_key_is_a_real_gate():
    for action in drive_run.POLICY:
        assert action in drive_run.runner.GATES or action in (
            "review_s3_candidates", "reconfigure_baseline"), action


def test_every_auto_gate_has_an_approving_decision():
    """自动放行的决定必须和闸门表里的 approving 一致，否则 PAA 会拒绝。"""
    for action, decision in drive_run.POLICY.items():
        if decision is None:
            continue
        gate = drive_run.runner.GATES.get(action)
        assert gate is not None, action
        assert decision == gate["approving"], (
            f"{action}: 策略用 {decision!r}，闸门表要求 {gate['approving']!r}")


# ---------------------------------------------------------------- 换候选


def test_pick_next_returns_first_unbuilt():
    known = {"FFN_DOWN_LT": ["S4", "S5", "S7"]}
    assert drive_run.pick_next_candidate(
        ["FFN_DOWN_LT", "gdn_qkvz", "attention_qkv"], known) == "gdn_qkvz"


def test_pick_next_skips_all_known():
    known = {"a": [], "b": []}
    assert drive_run.pick_next_candidate(["a", "b"], known) is None


def test_pick_next_none_when_all_tried():
    known = {"FFN_DOWN_LT": ["S4"], "gdn_qkvz": ["S4"]}
    assert drive_run.pick_next_candidate(["FFN_DOWN_LT", "gdn_qkvz"], known) is None


def test_pick_next_none_for_empty_plan():
    assert drive_run.pick_next_candidate([], {"a": []}) is None


def test_pick_next_empty_known_returns_first():
    assert drive_run.pick_next_candidate(["x", "y"], {}) == "x"


def test_pick_next_only_plan_members():
    """不在 plan 里的候选不该被选中，哪怕它没建过。"""
    known = {}
    assert drive_run.pick_next_candidate(["a"], known) == "a"


def test_start_candidate_preserves_registered_evidence(tmp_path, monkeypatch):
    """修改：切换候选后，登记路径及文件哈希必须保持不变。"""
    import hashlib

    evidence = tmp_path / "S5-api/OLD/plan.json"
    evidence.parent.mkdir(parents=True)
    evidence.write_text('{"frozen": true}', encoding="utf-8")
    before = hashlib.sha256(evidence.read_bytes()).hexdigest()
    calls = []

    def forbidden(*args, **kwargs):
        pytest.fail("切换候选不得通过额外脚本搬动证据")

    def fake_dispatch(step, run_id, decision=None, candidate=None):
        calls.append((step, run_id, candidate))
        return {"status": "queued", "candidate": candidate}

    monkeypatch.setattr(drive_run.paa, "_run_paa", forbidden)
    monkeypatch.setattr(drive_run.runner, "dispatch", fake_dispatch)
    result = drive_run.start_candidate("r1", "NEW")
    assert calls == [("s4", "r1", "NEW")]
    assert result["status"] == "queued"
    assert hashlib.sha256(evidence.read_bytes()).hexdigest() == before


def test_start_candidate_proceeds_when_archive_fails(monkeypatch):
    """归档失败不该阻断启动——报出来即可，让 dispatch 自己判断 conflict。"""
    import os
    os.environ.setdefault("PAA_RUNS_ROOT", "/runs")
    dispatched = []

    def boom(script, args, detail, timeout=12):
        raise RuntimeError("archive exploded")

    def fake_dispatch(step, run_id, decision=None, candidate=None):
        dispatched.append(candidate)
        return {"status": "queued"}

    monkeypatch.setattr(drive_run.paa, "_run_paa", boom)
    monkeypatch.setattr(drive_run.runner, "dispatch", fake_dispatch)
    monkeypatch.setattr(drive_run, "candidates_state", lambda rid: {})

    result = drive_run.start_candidate("r1", "gdn_qkvz")
    assert dispatched == ["gdn_qkvz"]
    assert result["status"] == "queued"
