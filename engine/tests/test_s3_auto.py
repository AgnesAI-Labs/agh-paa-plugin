import hashlib
import json
from tempfile import TemporaryDirectory
from pathlib import Path

import pytest

from api.s3_auto import S3_AUTO


def test_apply_reviews_only_complete_current_evidence(tmp_path):
    registered = []
    ns = dict(stage=tmp_path, json=json, Path=Path, TemporaryDirectory=TemporaryDirectory,
              register=lambda: registered.append(True),
              sha=lambda path: hashlib.sha256(path.read_bytes()).hexdigest())
    exec(S3_AUTO, ns)
    data = dict(candidates=[dict(id="CAND")], source_files={}, documents={
        "kb-lookup.json": {"rows": [{}], "memory_entries": []},
        "methods.json": {"rows": []}, "closed.json": {"rows": []}})
    answer = dict(candidate="CAND", digest="old", decision="PASS", reason="test",
                  kernels=[], memory=[], methods=[], closed=[])
    with pytest.raises(ValueError):
        ns["apply_review"](data, "new", answer)
    answer["digest"] = "new"
    with pytest.raises(ValueError):
        ns["apply_review"](data, "new", answer)
    assert not list(tmp_path.iterdir())
    answer["kernels"] = [{"index": 0, "reason": "test evidence"}]
    ns["apply_review"](data, "new", answer)
    assert registered == [True]
    assert json.loads((tmp_path/"kb-lookup.json").read_bytes())["rows"][0]["conclusion"] == "test evidence"
    answer["reason"] = "conflicting review"
    with pytest.raises(ValueError):
        ns["apply_review"](data, "new", answer)
    assert registered == [True]
