"""运行时交付的离线验证。数据均由测试生成，不使用实验机或真实模型。"""
import asyncio
import hashlib
import io
import json
import subprocess
import sys
from types import SimpleNamespace
from zipfile import ZipFile

import pytest
from fastapi import HTTPException

from api import paa
from api.dev_delivery import DEV_DELIVERY
from api.paa_s67 import S67_COMMON, S7_HOST


RID = "20261216-api-" + "a" * 24
CID = "DEV_" + "B" * 16
CAND = "cand/" + CID
BUNDLE = "S3/candidates/" + CID
OUT = CAND + "/S7-delivery"
PATCH = BUNDLE + "/patch.py"


def save(run, name, value):
    data = value if isinstance(value, bytes) else json.dumps(value).encode()
    path = run / name
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)
    return hashlib.sha256(data).hexdigest()


def prepare(tmp_path, *, failed=None, patch=None):
    run = (tmp_path / RID).resolve()
    config = save(run, "model/config.json", {})
    site = save(run, "site.json", {"stack": {"model": {
        "name": "probe", "path": str(run / "model"), "config_sha256": config,
    }}})
    base = {"commit": "b" * 40, "clean": True}
    save(run, "sglang-source.json", {"state": base})
    kernels = save(run, "S2/kernels.csv", b"test")
    pins = {
        PATCH: save(run, PATCH, patch or f"FLAG='CAND_{CID}'\ndef apply(log): pass\n".encode()),
        **{BUNDLE + "/" + f: save(run, BUNDLE + "/" + f, b"{}") for f in (
            "micro.py", "implementation-evidence.json", "signature-map.json")},
    }
    spec = dict(study=BUNDLE, op_signature="probe", flag="CAND_" + CID,
                reference_patch=PATCH, signature_map=BUNDLE + "/signature-map.json",
                development_type="dispatch", type_reason="真实分发检查", m_values=[1], n=8, k=16,
                pins=pins, base_commit=base["commit"], site_sha256=site, kernel_sha256=kernels,
                model_config_sha256=config)
    manifest_name = BUNDLE + "/manifest.json"
    manifest = save(run, manifest_name, spec)
    audit_name = "S3/agent-candidate-review.json"
    audit = save(run, audit_name, {
        "input_sha256": "1" * 64,
        "decision": {"candidate": CID, "decision": "PASS", "digest": "1" * 64},
        "candidates": [{"id": CID, "manifest_sha256": manifest, "pins": pins}],
    })
    micro = CAND + "/micro.json"
    hits = CAND + "/hit-share.json"
    mechanism = CAND + "/mechanism-review.json"
    probe = CAND + "/S6/probe.json"
    stages = {"S4": {"evidence": {
        manifest_name: manifest, **pins,
        CAND + "/patch.py": save(run, CAND + "/patch.py", b"do_not_ship_this_wrapper"),
        CAND + "/S4.json": save(run, CAND + "/S4.json", {
            "development_type": "dispatch", "micro_file": micro, "hit_share_file": hits}),
        micro: save(run, micro, {"reference": {"passed": True}, "switch_off": {"passed": True}}),
        hits: save(run, hits, {"passed": True}),
    }}}
    for name, analysis in [
        ("S5", {"overall": "性能未通过" if failed == "S5" else "性能通过", "results": {},
                "mechanism_file": mechanism}),
        ("S6", {"verdict": "质量非劣未通过" if failed == "S6" else "质量统计非劣通过",
                "accuracy": {"diff_pp": 0, "base": 91, "cand": 91},
                "truncation": {"base": 1, "cand": 1}, "questions": 1000,
                "long_context_probe_file": probe}),
    ]:
        path = f"{CAND}/{name}/analysis.json"
        stages[name] = dict(verdict="fail" if failed == name else "pass",
                            evidence={path: save(run, path, analysis)})
        if failed == name:
            break
    if failed != "S5":
        stages["S5"]["evidence"][mechanism] = save(run, mechanism, {"verified": True, "sources": ["trace"]})
        stages["S6"]["evidence"][probe] = save(run, probe, {"arms": {}})
    path = CAND + "/report.md"
    stages["S7"] = {"evidence": {path: save(run, path, b"synthetic report")}}
    state = dict(name="test", site_sha256=site, current_cand=None,
                 stages={"S0": {}, "S1": {}, "S2": {"evidence": {"S2/kernels.csv": kernels}},
                         "S3": {"evidence": {audit_name: audit}}},
                 cands={CID: dict(stages=stages, result="fail" if failed else "pass")})
    save(run, "state.json", state)
    return run, state


@pytest.fixture
def publish(monkeypatch, tmp_path):
    monkeypatch.delenv("PAA_SSH_TARGET", raising=False)
    monkeypatch.delenv("PAA_RUN_DIR", raising=False)
    monkeypatch.setenv("PAA_RUNS_ROOT", str(tmp_path))
    monkeypatch.setenv("PYTHONUTF8", "1")
    ns = {}
    exec(S67_COMMON + DEV_DELIVERY, ns)
    return lambda run, state: ns["dev_delivery"](run, state, CID, publish=True)


def test_dev_runtime_zip_download_and_recheck(publish, tmp_path):
    run, state = prepare(tmp_path)
    info, original = publish(run, state)
    assert publish(run, state) == (info, original)
    row = paa._read_snapshot(RID)
    assert "_runtime_archive" not in row
    assert row["delivery"] == info and info["status"] == "patch_ready"
    assert info["kind"] == "runtime_patch" and not info["independent_engine_verified"]
    response = asyncio.run(paa.download_patch(RID))
    assert response.body == original and response.media_type == "application/zip"
    with ZipFile(io.BytesIO(original)) as archive:
        assert set(archive.namelist()) == {"patch.py", "manifest.json", "README.md"}
        assert archive.read("patch.py") == (run / PATCH).read_bytes()
        assert json.loads(archive.read("manifest.json"))["patch_sha256"] == hashlib.sha256(
            archive.read("patch.py")).hexdigest()
    assert str(run).encode() not in original and b"do_not_ship_this_wrapper" not in original
    (run / OUT / "runtime.zip").write_bytes(original + b"unexpected")
    with pytest.raises(HTTPException) as conflict:
        asyncio.run(paa.download_patch(RID))
    assert conflict.value.status_code == 409
    with pytest.raises(ValueError):
        publish(run, state)


@pytest.mark.parametrize("failed", ["S5", "S6"])
def test_dev_failed_report_only_drafts(publish, tmp_path, failed):
    run, state = prepare(tmp_path, failed=failed)
    info, data = publish(run, state)
    assert info["status"] == "not_eligible" and data is None
    assert json.loads((run / OUT / "knowledge-draft.json").read_bytes())["verdict"] == "fail"
    assert not (run / OUT / "runtime.zip").exists()
    with pytest.raises(HTTPException) as conflict:
        asyncio.run(paa.download_patch(RID))
    assert conflict.value.status_code == 409


@pytest.mark.parametrize("altered", [
    PATCH, CAND + "/patch.py", BUNDLE + "/manifest.json", "S3/agent-candidate-review.json",
    CAND + "/S4.json", CAND + "/S5/analysis.json", CAND + "/S6/analysis.json",
    CAND + "/report.md", "S2/kernels.csv", "site.json", "model/config.json",
    CAND + "/micro.json", CAND + "/hit-share.json", CAND + "/mechanism-review.json",
    CAND + "/S6/probe.json",
])
def test_dev_delivery_rejects_changed_evidence(publish, tmp_path, altered):
    run, state = prepare(tmp_path)
    path = run / altered
    path.write_bytes(path.read_bytes() + b" ")
    with pytest.raises(ValueError):
        publish(run, state)
    assert not (run / OUT).exists()


def test_dev_delivery_rejects_private_path(publish, tmp_path):
    run, state = prepare(tmp_path, patch=b'# load from /tmp/example/local-install')
    with pytest.raises(ValueError):
        publish(run, state)
    assert not (run / OUT).exists()


def test_s7_host_seals_before_build_and_retries_without_registering_twice(publish, tmp_path, monkeypatch, capsys):
    run, state = prepare(tmp_path)
    state["current_cand"] = CID
    candidate = state["cands"][CID]
    del candidate["result"], candidate["stages"]["S7"]
    report = run / CAND / "report.md"
    report.unlink()
    save(run, "state.json", state)
    calls = []

    # 替身只登记本地样例报告，不运行驱动、服务或 GPU 测量。
    def fake_done(cmd, **kwargs):
        calls.append(cmd)
        assert not (run / OUT).exists()
        assert cmd[-2:] == ["--stage", "S7"]
        state["current_cand"] = None
        candidate["result"] = "pass"
        candidate["stages"]["S7"] = {"evidence": {
            CAND + "/report.md": hashlib.sha256(report.read_bytes()).hexdigest()}}
        save(run, "state.json", state)
        return SimpleNamespace(returncode=0)

    with monkeypatch.context() as mock:
        mock.setattr(sys, "argv", ["-", str(tmp_path), RID, __file__])
        if sys.platform == "win32":
            mock.setitem(sys.modules, "fcntl", SimpleNamespace(
                LOCK_EX=2, LOCK_NB=4, flock=lambda *args: None))
        mock.setattr(subprocess, "run", fake_done)
        for status in ("reported", "already_reported"):
            exec(S7_HOST, {})
            result = json.loads(capsys.readouterr().out)
            assert result["status"] == status and result["delivery_status"] == "patch_ready"
    assert len(calls) == 1
    assert "尚未并入独立源码" in report.read_text(encoding="utf8")
    assert asyncio.run(paa.download_patch(RID)).body == (run / OUT / "runtime.zip").read_bytes()
