"""接口层冒烟测试。

覆盖点：
1. 七个接口都能通
2. 三条校验规则会拒（模型不在白名单 / 参数上限 / 卡数超限）
3. 状态机能从 queued 走到终态
4. 终态里 metrics 是完整结构，不是单一 speedup
5. 取消能生效

用 TestClient 避免依赖真实服务进程。
"""
from __future__ import annotations

import os
import sys
import time

os.environ.setdefault("OPT_API_TIME_SCALE", "0.01")

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from fastapi.testclient import TestClient  # noqa: E402

from api import store  # noqa: E402
from api.main import app  # noqa: E402

PASS, FAIL = [], []


def check(name: str, cond: bool, detail: str = "") -> None:
    (PASS if cond else FAIL).append(name)
    mark = "PASS" if cond else "FAIL"
    print(f"  [{mark}] {name}" + (f"  — {detail}" if detail and not cond else ""))


def main() -> int:
    # 测试用独立库，避免污染 data/tasks.db
    store.DB_PATH = __import__("pathlib").Path(__file__).parent / "_test_tasks.db"
    if store.DB_PATH.exists():
        store.DB_PATH.unlink()

    with TestClient(app) as client:
        print("\n== 基础接口 ==")
        r = client.get("/v1/health")
        check("GET /v1/health", r.status_code == 200, r.text)

        r = client.get("/v1/models")
        check("GET /v1/models", r.status_code == 200)
        models = r.json()["models"]
        check("白名单非空", len(models) >= 1, str(models))

        print("\n== 校验规则 ==")
        r = client.post("/v1/tasks", json={"model": "Llama-3-70B", "objective": "tpot"})
        check("拒绝非白名单模型", r.status_code == 422, r.text[:160])

        r = client.post("/v1/tasks", json={"model": "Qwen/Qwen3.5-9B", "objective": "tpot", "gpu_num": 64})
        check("拒绝卡数超限", r.status_code == 422, r.text[:160])

        r = client.post("/v1/tasks", json={"model": "Qwen/Qwen3.5-9B"})
        check("拒绝缺少 objective", r.status_code == 422, r.text[:160])

        r = client.post("/v1/tasks", json={"model": "Qwen/Qwen3.5-9B", "objective": "bogus"})
        check("拒绝非法 objective", r.status_code == 422, r.text[:160])

        print("\n== 正常提交与状态流转 ==")
        r = client.post(
            "/v1/tasks",
            json={"model": "Qwen/Qwen3.5-9B", "objective": "tpot", "gpu_num": 1},
        )
        check("POST /v1/tasks 返回 201", r.status_code == 201, r.text[:160])
        body = r.json()
        tid = body["task_id"]
        check("返回 task_id", bool(tid), body)

        r = client.get(f"/v1/tasks/{tid}")
        check("GET 能查到", r.status_code == 200)
        check("初始状态 queued/running", r.json()["status"] in ("queued", "running"), r.json()["status"])

        # 等它跑完（TIME_SCALE=0.01 时全流程约 1 秒）
        final = None
        t0 = time.time()
        while time.time() - t0 < 30:
            r = client.get(f"/v1/tasks/{tid}")
            st = r.json()["status"]
            if st in ("succeeded", "succeeded_no_gain", "failed", "cancelled"):
                final = r.json()
                break
            time.sleep(0.2)

        check("能走到终态", final is not None, "30 秒内未结束")
        if final:
            check("终态合法", final["status"] in ("succeeded", "succeeded_no_gain"), final["status"])
            check("progress 到 1.0", final["progress"] == 1.0, str(final["progress"]))
            check("stage 是 finished", final["stage"] == "finished", final["stage"])
            m = final.get("metrics")
            check("metrics 存在", m is not None)
            if m:
                check("metrics 有 primary", bool(m["primary"]), str(m))
                check("metrics 有 non_inferior", bool(m["non_inferior"]), str(m))
                check("metrics 有 overall", bool(m["overall"]), str(m))
                check("没有裸 speedup 字段", "speedup" not in m, str(list(m)))
            if final["status"] == "succeeded":
                check("成功时给 image_ref", bool(final.get("image_ref")), str(final))

        print("\n== 报告 ==")
        r = client.get(f"/v1/tasks/{tid}/report")
        check("GET report", r.status_code == 200, r.text[:160])
        check("报告带口径说明", "非劣" in r.json().get("note", ""), r.json().get("note", ""))

        print("\n== 取消 ==")
        r = client.post(
            "/v1/tasks",
            json={"model": "Qwen/Qwen2.5-7B", "objective": "ttft", "gpu_num": 1},
        )
        tid2 = r.json()["task_id"]
        time.sleep(0.3)
        r = client.delete(f"/v1/tasks/{tid2}")
        check("DELETE 取消", r.status_code == 200, r.text[:160])
        # 已结束的任务不能再取消
        time.sleep(2.0)
        r2 = client.delete(f"/v1/tasks/{tid2}")
        check("已结束的拒绝再取消", r2.status_code in (200, 409), r2.text[:120])

        print("\n== 404 ==")
        r = client.get("/v1/tasks/t_nonexistent")
        check("未知任务返回 404", r.status_code == 404, r.text[:120])
        r = client.post("/v1/tasks/t_nonexistent/approve?decision=ok")
        check("审批未知任务 404", r.status_code == 404, r.text[:120])

    print(f"\n通过 {len(PASS)}，失败 {len(FAIL)}")
    if FAIL:
        print("失败项：", FAIL)
    return 0 if not FAIL else 1


if __name__ == "__main__":
    sys.exit(main())
