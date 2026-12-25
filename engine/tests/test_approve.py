"""审批端点测试。

重点是三件事：
1. 驳回类决定必须终止任务，不能继续推进
2. 通过类决定必须重新驱动同一个 run，而不是把状态改回 running 就撒手
3. 不在人工步骤时审批要被拒绝
"""
from __future__ import annotations

import asyncio

import pytest
from fastapi.testclient import TestClient

from api import main, runner, store
from api.schemas import TaskStatus


@pytest.fixture()
def client(tmp_path, monkeypatch):
    monkeypatch.setattr(store, "DB_PATH", tmp_path / "tasks.db")
    if hasattr(store._local, "conn"):
        del store._local.conn
    store.init()
    with TestClient(main.app) as c:
        yield c
    if hasattr(store._local, "conn"):
        store._local.conn.close()
        del store._local.conn


def _needs_human_task(action: str = "register_s3") -> str:
    task_id = store.create(
        model="Qwen/Qwen3.5-9B", objective="tpot", gpu_num=1,
        base_image="sglang:baseline", budget_minutes=120,
    )
    store.update(
        task_id,
        status=TaskStatus.needs_human.value,
        payload_patch={
            "run_id": "20261207-api-deadbeefdeadbeefdeadbeef",
            "required_action": action,
            "options": runner.human_options(action),
        },
    )
    return task_id


def test_approve_reject_terminates(client):
    task_id = _needs_human_task()

    r = client.post(f"/v1/tasks/{task_id}/approve",
                    params={"decision": "reject", "note": "候选不合适"})

    assert r.status_code == 200
    body = r.json()
    assert body["status"] == "cancelled"
    assert body["stage"] == "finished"
    assert "候选不合适" in body["reason"]
    assert store.get(task_id)["status"] == TaskStatus.cancelled.value


def test_approve_continue_redispatches(client, monkeypatch):
    task_id = _needs_human_task()
    driven: list[tuple] = []
    scheduled: list = []

    async def fake_run_task(tid, *, resume_run_id=None):
        driven.append((tid, resume_run_id))

    monkeypatch.setattr(runner, "run_task", fake_run_task)

    # create_task 只排期；这里把协程拦下来，请求结束后手动跑一次，
    # 断言的是「approve 确实把驱动带着原 run_id 排了进去」。
    def capture(coro, **kwargs):
        scheduled.append(coro)
        return None

    monkeypatch.setattr(main.asyncio, "create_task", capture)

    r = client.post(f"/v1/tasks/{task_id}/approve", params={"decision": "approve"})

    assert r.status_code == 200
    assert r.json()["status"] == "running"
    assert scheduled, "approve 没有调度任何驱动协程"

    for coro in scheduled:
        if asyncio.iscoroutine(coro):
            asyncio.run(coro)

    assert driven == [(task_id, "20261207-api-deadbeefdeadbeefdeadbeef")]


def test_approve_rejects_out_of_vocabulary_decision(client):
    task_id = _needs_human_task("register_s3")

    r = client.post(f"/v1/tasks/{task_id}/approve",
                    params={"decision": "continue"})

    # review_candidates 的合法选项是 approve/reject，continue 属于别的步骤
    assert r.status_code == 422
    assert "approve" in r.json()["detail"]
    assert store.get(task_id)["status"] == TaskStatus.needs_human.value


def test_approve_404_for_unknown_task(client):
    r = client.post("/v1/tasks/t_nope/approve", params={"decision": "approve"})
    assert r.status_code == 404


def test_approve_conflict_when_not_waiting(client):
    task_id = store.create(
        model="Qwen/Qwen3.5-9B", objective="tpot", gpu_num=1,
        base_image="sglang:baseline", budget_minutes=120,
    )
    store.update(task_id, status=TaskStatus.running.value)

    r = client.post(f"/v1/tasks/{task_id}/approve", params={"decision": "approve"})

    assert r.status_code == 409


def test_approve_fails_loudly_without_run_id(client):
    """记录里没有 run_id 时不能假装继续——那是丢数据。"""
    task_id = store.create(
        model="Qwen/Qwen3.5-9B", objective="tpot", gpu_num=1,
        base_image="sglang:baseline", budget_minutes=120,
    )
    store.update(
        task_id,
        status=TaskStatus.needs_human.value,
        payload_patch={"required_action": "register_s3"},
    )

    r = client.post(f"/v1/tasks/{task_id}/approve", params={"decision": "approve"})

    assert r.status_code == 500
    assert "run_id" in r.json()["detail"]


def test_stop_decision_also_terminates(client):
    """S1 的驳回词是 stop，不是 reject。"""
    task_id = _needs_human_task("accept_baseline")

    r = client.post(f"/v1/tasks/{task_id}/approve", params={"decision": "stop"})

    assert r.status_code == 200
    assert r.json()["status"] == "cancelled"
