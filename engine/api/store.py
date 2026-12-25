"""任务持久化（SQLite）。

为什么用 SQLite 而不是 Redis/Celery：
- 第一版要跑通的是"一条链路"，不是高并发。上队列系统只会让部署复杂度翻三倍。
- 任务记录要能在进程重启后还在，并且 `running` 状态要能被识别成 `interrupted`，
  否则壳重启后任务永远卡在 50%。
"""
from __future__ import annotations

import json
import sqlite3
import threading
import time
import uuid
from pathlib import Path
from typing import Any

DB_PATH = Path(__file__).resolve().parent.parent / "data" / "tasks.db"

_local = threading.local()
_write_lock = threading.Lock()

SCHEMA = """
CREATE TABLE IF NOT EXISTS tasks (
    task_id        TEXT PRIMARY KEY,
    status         TEXT NOT NULL,
    stage          TEXT NOT NULL,
    progress       REAL NOT NULL DEFAULT 0.0,
    model          TEXT NOT NULL,
    objective      TEXT NOT NULL,
    gpu_num        INTEGER NOT NULL,
    base_image     TEXT NOT NULL,
    budget_minutes INTEGER NOT NULL,
    created_at     REAL NOT NULL,
    updated_at     REAL NOT NULL,
    started_at     REAL,
    finished_at    REAL,
    payload        TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(status);
CREATE INDEX IF NOT EXISTS idx_tasks_created ON tasks(created_at DESC);
"""


def _conn() -> sqlite3.Connection:
    if not hasattr(_local, "conn"):
        DB_PATH.parent.mkdir(parents=True, exist_ok=True)
        conn = sqlite3.connect(DB_PATH, timeout=30, check_same_thread=False)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA journal_mode=WAL")
        conn.executescript(SCHEMA)
        _local.conn = conn
    return _local.conn


def init() -> None:
    """建表，并标记没有后台驱动持有的遗留任务。"""
    from .task_execution import claim

    with _write_lock:
        c = _conn()
        rows = c.execute(
            "SELECT task_id FROM tasks WHERE status IN ('running','queued')"
        ).fetchall()
        for row in rows:
            # 修改：另一进程仍在执行时保留状态；真正中断才补齐结束时间。
            with claim(row["task_id"]) as acquired:
                if not acquired:
                    continue
                now = time.time()
                c.execute(
                    "UPDATE tasks SET status='failed', stage='finished', updated_at=?, finished_at=?,"
                    " payload=json_set(payload,'$.reason','壳进程重启，任务中断')"
                    " WHERE task_id=? AND status IN ('running','queued')",
                    (now, now, row["task_id"]),
                )
        c.commit()


def create(
    model: str,
    objective: str,
    gpu_num: int,
    base_image: str,
    budget_minutes: int,
    auto_capture: bool = False,  # 新增：沿用 payload 保存补采授权，旧表无需迁移。
    capture_policy: str | None = None,
) -> str:
    # 新增：授权只在入队时写入，旧队列仍只记录布尔值。
    payload = {"auto_capture": True} if auto_capture is True else {}
    if capture_policy is not None:
        if capture_policy != "on_demand" or auto_capture is not True:
            raise ValueError("按需补采缺少有效授权")
        payload["capture_policy"] = capture_policy
    task_id = "t_" + uuid.uuid4().hex[:12]
    now = time.time()
    with _write_lock:
        c = _conn()
        c.execute(
            "INSERT INTO tasks (task_id,status,stage,progress,model,objective,gpu_num,"
            "base_image,budget_minutes,created_at,updated_at,payload)"
            " VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
            (task_id, "queued", "queued", 0.0, model, objective, gpu_num,
             base_image, budget_minutes, now, now, json.dumps(payload)),
        )
        c.commit()
    return task_id


def get(task_id: str) -> dict[str, Any] | None:
    c = _conn()
    row = c.execute("SELECT * FROM tasks WHERE task_id=?", (task_id,)).fetchone()
    if row is None:
        return None
    d = dict(row)
    d["payload"] = json.loads(d["payload"] or "{}")
    return d


def update(task_id: str, **fields: Any) -> None:
    if not fields:
        return
    allowed = {"status", "stage", "progress", "started_at", "finished_at"}
    sets, vals = [], []
    for k, v in fields.items():
        if k in allowed:
            sets.append(f"{k}=?")
            vals.append(v)
    payload_patch = fields.get("payload_patch")
    # 新增：进度回写和恢复任务都不能改动入队时的补采授权。
    if payload_patch and ("auto_capture" in payload_patch or "capture_policy" in payload_patch):
        raise ValueError("不能修改已创建任务的补采授权")
    now = time.time()
    sets.append("updated_at=?")
    vals.append(now)
    vals.append(task_id)
    with _write_lock:
        c = _conn()
        # 修改：取消为持久终态；旧后台操作不能覆盖状态或取消原因。
        changed = c.execute(
            f"UPDATE tasks SET {', '.join(sets)} "
            "WHERE task_id=? AND status != 'cancelled'", vals
        )
        if changed.rowcount and payload_patch:
            row = c.execute(
                "SELECT payload FROM tasks WHERE task_id=?", (task_id,)
            ).fetchone()
            cur = json.loads(row["payload"] or "{}") if row else {}
            cur.update(payload_patch)
            c.execute(
                "UPDATE tasks SET payload=? WHERE task_id=?",
                (json.dumps(cur, ensure_ascii=False), task_id),
            )
        c.commit()


def attach_run(task_id: str, run_id: str) -> None:
    """新增：取消后也保留已创建实验的关联，不改变任务状态。"""
    with _write_lock:
        c = _conn()
        c.execute(
            "UPDATE tasks SET payload=json_set(payload,'$.run_id',?), updated_at=? "
            "WHERE task_id=? AND json_extract(payload,'$.run_id') IS NULL",
            (run_id, time.time(), task_id),
        )
        c.commit()


def list_recent(limit: int = 20) -> list[dict[str, Any]]:
    c = _conn()
    rows = c.execute(
        "SELECT task_id,status,stage,progress,model,objective,created_at"
        " FROM tasks ORDER BY created_at DESC LIMIT ?",
        (limit,),
    ).fetchall()
    return [dict(r) for r in rows]
