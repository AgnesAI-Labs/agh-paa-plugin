"""The official-source S4 entry accepts only a reviewed, pinned candidate."""

import hashlib
import json

from api.paa_s4 import S4_COMMON
from api.paa_s5_api import S5_API_SHARED
from api.paa_s67 import S67_COMMON


def test_official_candidate_selection_uses_reviewed_order_and_pins(tmp_path):
    def digest(path):
        return hashlib.sha256(path.read_bytes()).hexdigest()

    candidate_ids = ("FIRST", "SECOND")
    candidates = tmp_path / "S3/candidates"
    for candidate_id in candidate_ids:
        directory = candidates / candidate_id
        directory.mkdir(parents=True)
        for name in ("patch.py", "micro.py", "map.json"):
            (directory / name).write_text(name, encoding="utf-8")
        paths = {name: str((directory / name).relative_to(tmp_path))
                 for name in ("patch.py", "micro.py", "map.json")}
        manifest = {
            "study": str(directory.relative_to(tmp_path)),
            "reference_patch": paths["patch.py"],
            "signature_map": paths["map.json"],
            "flag": f"CAND_{candidate_id}",
            "op_signature": "test_projection",
            "m_values": [4, 8],
            "n": 4096,
            "k": 4096,
            "pins": {path: digest(tmp_path / path) for path in paths.values()},
        }
        (directory / "manifest.json").write_text(json.dumps(manifest), encoding="utf-8")

    selection = tmp_path / "S3/candidates.md"
    selection.write_text("SECOND\nFIRST\n", encoding="utf-8")
    state = {
        "site_sha256": "official-site",
        "current_cand": None,
        "cands": {},
        "stages": {"S3": {"evidence": {"S3/candidates.md": digest(selection)}}},
    }
    (tmp_path / "state.json").write_text(json.dumps(state), encoding="utf-8")
    namespace = {}
    exec(S4_COMMON, namespace)

    assert namespace["s4_active_id"](tmp_path, state) == "SECOND"
    state["cands"]["SECOND"] = {"stages": {"S7": {"verdict": "fail"}}}
    assert namespace["s4_active_id"](tmp_path, state) == "FIRST"
    (candidates / "FIRST/patch.py").write_text("changed", encoding="utf-8")
    assert not namespace["s4_candidate_available"](tmp_path, state, "FIRST")


def test_official_candidate_stage_work_is_separate(tmp_path):
    candidate = "NEW_CAND"
    directory = tmp_path / "S3/candidates" / candidate
    directory.mkdir(parents=True)
    (directory / "manifest.json").write_text("{}", encoding="utf-8")
    (tmp_path / "state.json").write_text(json.dumps({"current_cand": candidate}), encoding="utf-8")

    s4 = {}
    s5 = {}
    s67 = {}
    exec(S4_COMMON, s4)
    exec(S5_API_SHARED, s5)
    exec(S67_COMMON, s67)

    assert s4["s4_work"](tmp_path, candidate) == tmp_path / "S4-api" / candidate
    assert s5["s5_candidate"](tmp_path) == candidate
    assert s5["s5_work"](tmp_path, candidate) == tmp_path / "S5-api" / candidate
    assert s67["s6_work"](tmp_path, candidate) == tmp_path / "S6-api" / candidate
