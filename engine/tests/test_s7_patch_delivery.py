# S7 交付只认本轮验收的源码版本及匹配的补丁。
import asyncio
import hashlib
import json
import shutil

import pytest
from fastapi import HTTPException

from api import paa


@pytest.mark.parametrize("folder", ["official-v0522-lt-small-dense", "official-v0522-lt-dense-decode-budget"])
def test_matching_patch_only(folder, tmp_path, monkeypatch):
    root = paa.DELIVERY_ROOT
    shutil.copy(root / "lt-small-dense.json", tmp_path)
    shutil.copytree(root / folder, tmp_path / folder)
    monkeypatch.setattr(paa, "DELIVERY_ROOT", tmp_path)
    manifest = tmp_path / folder / "manifest.json"
    meta = json.loads(manifest.read_bytes())
    key = [meta["commit"], meta["candidate_source"]["dirty_sha256"]]
    assert paa._verified_patch("0" * 40, key[1]) is None
    assert paa._verified_patch(key[0], "0" * 64) is None
    row = {"delivery": {"status": "awaiting_build"}, "_patch_source": key}
    paa._resolve_delivery(row)
    assert row["delivery"]["status"] == "patch_ready" and "_patch_source" not in row
    monkeypatch.setattr(paa, "_read_snapshot", lambda rid: row)
    response = asyncio.run(paa.download_patch("test"))
    assert hashlib.sha256(response.body).hexdigest() == meta["patch_sha256"]
    patch = tmp_path / folder / "lt-small-dense.patch"
    patch.write_bytes(b"changed")
    with pytest.raises(HTTPException) as conflict:
        asyncio.run(paa.download_patch("test"))
    assert conflict.value.status_code == 409
    patch.write_bytes(response.body)
    manifest.write_bytes(manifest.read_bytes() + b" ")
    assert paa._verified_patch(*key) is None
    manifest.unlink()
    assert paa._verified_patch(*key) is None


def test_failed_or_missing_evidence_never_released(monkeypatch):
    monkeypatch.setattr(paa, "_verified_patch", lambda *a: pytest.fail("不应选择补丁"))
    for row in [{"delivery": {"status": "not_eligible"}, "_patch_source": ["a", "b"]},
                {"delivery": {"status": "awaiting_build"}}]:
        paa._resolve_delivery(row)
        assert row["delivery"]["status"] != "patch_ready"