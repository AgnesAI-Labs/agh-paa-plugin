"""新增：模拟复核调用故障，不访问模型或占用 GPU。"""
import json
import subprocess
from pathlib import Path
from unittest.mock import Mock

import pytest

from api import opencode_stage as review
from tools import drive_run


def response(text):
    events = [{"type": "text", "part": {"text": text}}, {"type": "step_finish"}]
    return subprocess.CompletedProcess(["cli"], 0, stdout="\n".join(map(json.dumps, events)))


def test_s3_recovers_on_third_attempt(monkeypatch):
    calls = []

    def run(cmd, **kwargs):
        assert kwargs["timeout"] == 300 and kwargs["check"]
        assert cmd[cmd.index("--agent") + 1] == "paa-s3"
        calls.append(Path(cmd[cmd.index("-f") + 1]).read_text(encoding="utf-8"))
        if len(calls) == 1:
            raise subprocess.TimeoutExpired(cmd, 300)
        if len(calls) == 2:
            raise subprocess.CalledProcessError(1, cmd)
        return response(json.dumps({"decision": "PASS", "reason": "核对通过"}))

    monkeypatch.setattr(review.subprocess, "run", run)
    assert review.ask_reviewer("cli", "材料", "paa-s3")["decision"] == "PASS"
    assert calls == ["材料"] * 3


@pytest.mark.parametrize("stage", ["S0", "S3"])
@pytest.mark.parametrize("outcome, attempts", [("timeout", 3), ("exit", 3), ("hold", 1), ("invalid", 1)])
def test_retry_limits(monkeypatch, stage, outcome, attempts):
    hold = "HOLD" if stage == "S0" else json.dumps({"decision": "HOLD", "reason": "证据不足"})
    run = Mock(return_value=response(hold if outcome == "hold" else "invalid"))
    if outcome == "timeout":
        run.side_effect = subprocess.TimeoutExpired(["cli"], 300)
    elif outcome == "exit":
        run.side_effect = subprocess.CalledProcessError(1, ["cli"])
    monkeypatch.setattr(review.subprocess, "run", run)
    if stage == "S0":
        with pytest.raises(drive_run.Refuse):
            drive_run.review_smoke("cli", dict(requests=41, zero_errors=True, output_lengths_ok=True))
    else:
        with pytest.raises(review.StageReviewError):
            review.ask_reviewer("cli", "材料", "paa-s3")
    assert run.call_count == attempts
    assert all(call.kwargs["timeout"] == 300 for call in run.call_args_list)
