"""编码守门测试。

Windows 控制台默认 GBK，中文很容易在「源码 → 子进程 → 数据库 → 前端」
某一段被二次解码成乱码，而且不会抛异常——只是悄悄变成问号。
这里直接按 UTF-8 读源码并比对码位，避免这类静默损坏。
"""
from __future__ import annotations

import json
from pathlib import Path

import pytest

API = Path(__file__).resolve().parent.parent / "api"

SOURCES = sorted(API.glob("*.py"))


@pytest.mark.parametrize("path", SOURCES, ids=lambda p: p.name)
def test_api_source_is_utf8(path: Path):
    raw = path.read_bytes()
    # 必须能按 UTF-8 严格解码
    text = raw.decode("utf-8")
    assert text


@pytest.mark.parametrize("path", SOURCES, ids=lambda p: p.name)
def test_no_replacement_characters(path: Path):
    """U+FFFD 是解码失败的痕迹，出现在源码里就说明某一步已经坏了。"""
    text = path.read_text(encoding="utf-8")
    assert "�" not in text, f"{path.name} 含有替换字符，说明曾被错误解码"


def test_key_chinese_strings_survive():
    """挑几处面向用户的文案，确认码位没被替换。"""
    runner = (API / "runner.py").read_text(encoding="utf-8")
    # U+6267 U+884C U+5F02 U+5E38 = 执行异常
    assert "".join(chr(c) for c in (0x6267, 0x884C, 0x5F02, 0x5E38)) in runner
    assert "未配置" in runner

    main = (API / "main.py").read_text(encoding="utf-8")
    assert "任务不存在" in main


def test_db_roundtrip_preserves_chinese(tmp_path):
    """SQLite 往返不能损坏中文——这是最容易出问题的一环。"""
    import sqlite3

    db = tmp_path / "enc.db"
    payload = {"reason": "执行异常：未配置 PAA", "note": "人工驳回"}
    with sqlite3.connect(db) as c:
        c.execute("CREATE TABLE t (payload TEXT)")
        c.execute("INSERT INTO t VALUES (?)", (json.dumps(payload, ensure_ascii=False),))
        got = json.loads(c.execute("SELECT payload FROM t").fetchone()[0])
    assert got == payload


def test_json_ensure_ascii_false_keeps_codepoints():
    """store 里统一用 ensure_ascii=False；确认这样存进去再读出来不会变形。"""
    text = json.dumps({"reason": "执行异常"}, ensure_ascii=False)
    assert "执行异常" in text
    # 没有被转义成 \uXXXX 序列
    assert "\\u6267" not in text
    assert json.loads(text)["reason"] == "执行异常"
