"""新增：S1 自动验收按冻结证据判断，同一份数据重复检查得到相同结论。"""
import hashlib
import json
import os
import sys
from pathlib import Path
import subprocess

import pytest

from api import opencode_stage, paa, runner
from api.paa_s1 import S1_HOST


def _save(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data), encoding="utf-8")
    return hashlib.sha256(path.read_bytes()).hexdigest()


@pytest.fixture
def baseline(tmp_path):
    stage = tmp_path / "S1"
    digest = _save(tmp_path / "site.json", {"gates": {"aa_launches": 4, "aa_max_sd": .03}})
    _save(tmp_path / "S0/freeze.json", {"quality_split": {"holdout_size": 2, "holdout": [1, 9]}})
    labels = ["AA0", "AA1", "AA2", "AA3"]
    quality = ["qAA0", "qAA1"]
    _save(stage / "aa-frozen.json", {"site_sha256": digest, "sessions": [[k, "O"] for k in labels + quality]})
    aa = {"abort": False, "s_gate": .03, "phases": {
        k: {"sessions": labels, "metrics": [{}]*4, "errors": [0]*4} for k in ("P1", "P2")
    }}
    _save(stage / "quality_aa.json", {"questions": 2, "base": quality,
          "per_run": {k: {"correct": 1, "truncated": 0} for k in quality}})
    for label in labels + quality:
        if label in labels:
            data = {"P1.json": {}, "P2.json": {}}
        else:
            data = {"responses.json": {"rows": [
                {"question": i, "correct": i == 1, "truncated": False} for i in (1, 9)]}}
        _save(stage / label / "done.json", {"files": {k: _save(stage / label / k, v) for k, v in data.items()}})
    return tmp_path, {"site_sha256": digest, "stages": {"S0": {}}}, aa


def _review(baseline, monkeypatch):
    root, state, aa = baseline
    stage = root / "S1"
    digest = _save(stage / "aa.json", aa)
    results = []
    ctx = dict(stage=stage, run=root, driver=root/"bin/run.py", mode="auto_review",
               aa_file=stage/"aa.json", quality_file=stage/"quality_aa.json", review_file=stage/"review.json",
               read=lambda p: json.loads(p.read_bytes()), hashlib=hashlib, json=json, sys=sys,
               os=os, Path=Path, subprocess=subprocess, outcome=lambda status, **kw: results.append((status, kw)))
    monkeypatch.setattr(subprocess, "run", lambda *a, **k: None)
    exec(S1_HOST[S1_HOST.index("def check_baseline("):S1_HOST.index("# The same lock")], ctx)
    ctx["review"](state, "continue", digest, "test", "test")
    return results[0]


def test_stable_review(baseline, monkeypatch):
    assert "accept_baseline" not in opencode_stage.REVIEW_INPUTS
    first = _review(baseline, monkeypatch)
    assert first[0] == "registered"
    assert first[1]["checks"]["quality"]["qAA0"]["wrong_untruncated"] == 1
    assert _review(baseline, monkeypatch) == first


@pytest.mark.parametrize("damage", ["noise", "abort", "missing", "round", "error", "quality", "changed", "site"])
def test_reject_bad_baseline(baseline, damage, monkeypatch):
    root, state, aa = baseline
    if damage == "noise":
        aa["s_gate"] = .03001
    elif damage == "abort":
        aa["abort"] = True
    elif damage == "missing":
        del aa["phases"]["P1"]
    elif damage == "round":
        aa["phases"]["P2"]["metrics"].pop()
    elif damage == "error":
        aa["phases"]["P2"]["errors"][1] = 1
    elif damage == "quality":
        _save(root/"S1/quality_aa.json", {"questions": 1})
    elif damage == "changed":
        _save(root/"S1/qAA1/responses.json", {})
    elif damage == "site":
        state["site_sha256"] = "changed"
    assert _review(baseline, monkeypatch)[0] == "conflict"
    assert not (root/"S1/review.json").exists()


def test_runner_uses_strict_review(monkeypatch):
    monkeypatch.setattr(runner, "_stage_settings", lambda: ("/root", "/ref", "/driver"))
    monkeypatch.setattr(paa, "_read_snapshot", lambda *a, **k: {"evidence": {"baseline_performance": {"aa_sha256": "abc"}}})
    monkeypatch.setattr(paa, "_run_paa", lambda script, args, *a, **k: args)
    assert runner.dispatch("s1_review", "test", "continue")[0] == "auto_review"
