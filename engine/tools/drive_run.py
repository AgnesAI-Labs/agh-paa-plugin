"""无人值守推进一个 PAA run，直到终态或必须由人决定。

用法：
    python tools/drive_run.py --run <run-id> [--max-hours 12]

设计要点
--------
1. 不绕过 PAA 的门槛。每个自动放行的闸门，放行前都先核对 PAA 自己写下的证据；
   证据不合格就停下来报错，而不是硬推。
2. 机器能判的闸门自动放行；需要人做取舍的（S3 选候选）停下来问。
3. 出错误时保留现场：打印 worker 日志尾和 PAA 返回的 conflict 原因。
4. 可重入。重复运行不会重复启动已经在跑的 worker（PAA 会返回 already_running）。
"""
from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from api import paa, runner  # noqa: E402
from api.opencode_stage import REVIEW_INPUTS, StageReviewError, review_stage, run_review_cli  # noqa: E402  修改：共用复核调用。
from api.s3_auto import auto_review_s3

# 自动放行的闸门，以及放行前必须成立的证据检查。
# 值为 None 表示必须人工处理，脚本会停下来。
POLICY: dict[str, str | None] = {
    "confirm_s0_protocol": "approve",
    "review_s0_smoke": "approve",
    "accept_baseline": "continue",
    "finalize_baseline_review": "approve",
    "review_s2_evidence": "approve",
    "review_s3_candidates": None,   # 选哪个候选是工程判断，不能自动
    "register_s3": "approve",
    "choose_candidate": "approve",
    "verify_s5_mechanism": "accept",
    "review_api_s5": "accept",
    "register_s5": "approve",
    "review_s5_interruption": None,  # 中断原因不明时不自动续跑
    "reconfigure_baseline": None,
}


class Refuse(Exception):
    """证据不合格，拒绝放行。"""


# 修改：仅使用运行环境传入的连接信息与任务路径，仓库不包含个人默认值。
DEFAULTS: dict[str, str] = {}

# 这些必须是 POSIX 绝对路径（远端主机上的路径）。
POSIX_PATHS = ("PAA_RUNS_ROOT", "PAA_RUN_DIR", "PAA_DRIVER")


def apply_defaults() -> dict[str, str]:
    """补齐环境变量，防止 Git Bash 把远端路径改写成 Windows 路径。"""
    applied = {}
    for name, default in DEFAULTS.items():
        value = os.environ.get(name)
        if name in POSIX_PATHS:
            # 只有以 / 开头才是可用的远端路径。被改写成 C:/... 或
            # 混进了 PortableGit 的都是坏值，直接回退。
            if not value or not value.startswith("/"):
                os.environ[name] = default
                applied[name] = f"{value!r} -> {default!r}"
        elif not value:
            os.environ[name] = default
            applied[name] = default
    return applied


def review_smoke(cli: str, smoke: dict) -> None:
    """新增：用 DeepSeek 复核三项 S0 汇总指标。"""
    metrics = {key: smoke[key] for key in ("requests", "zero_errors", "output_lengths_ok")}
    prompt = ("仅核对以下 JSON，无需使用工具。如果请求数为 41、零错误为真、"
              "输出长度正常为真，只回复 PASS，否则只回复 HOLD。\n" + json.dumps(metrics))
    try:
        # 修改：S0 也使用同一套超时和重试规则。
        result = run_review_cli([
            cli, "run", "--standalone", "--agent", "plan", "-m", "deepseek/deepseek-flash",
            "--format", "json", prompt,
        ])
        events = [json.loads(line) for line in result.stdout.splitlines() if line.strip()]
        replies = [event["part"]["text"].strip() for event in events if event["type"] == "text"]
        finished = events and events[-1]["type"] == "step_finish"
        if not finished or replies != ["PASS"] or any(e["type"] == "error" for e in events):
            raise Refuse("DeepSeek 未明确通过 S0 复核，保留当前阶段")
    except (OSError, subprocess.SubprocessError, ValueError, KeyError, TypeError) as exc:
        raise Refuse(f"OpenCode S0 复核调用失败：{type(exc).__name__}") from exc
    log("DeepSeek 已复核 S0：41 条请求、零错误、输出长度正常")


def verify(action: str, snapshot: dict) -> None:
    """放行前核对 PAA 自己写下的证据。不满足就抛 Refuse。"""
    evidence = snapshot.get("evidence") or {}

    if action == "review_s0_smoke":
        smoke = evidence.get("s0_smoke") or {}
        if not smoke:
            raise Refuse("S0 冒烟没有登记 smoke.json")
        if smoke.get("requests") != 41:
            raise Refuse(f"S0 冒烟请求数 {smoke.get('requests')}，应为 41")
        if smoke.get("zero_errors") is not True:
            raise Refuse("S0 冒烟有请求失败")
        if smoke.get("output_lengths_ok") is not True:
            raise Refuse("S0 冒烟输出长度异常")
        # 新增：入口配置 OpenCode 后，只把三项已检查的指标交给它复核。
        if cli := os.environ.get("PAA_OPENCODE_BIN"):
            review_smoke(cli, smoke)

    elif action == "accept_baseline":
        base = evidence.get("baseline_performance") or {}
        if not base:
            raise Refuse("S1 没有登记基线性能证据")
        if base.get("noise_gate_pass") is not True:
            raise Refuse("基线噪声未通过门槛（PAA 判定 abort）")
        phases = base.get("phases") or {}
        errors = sum(int(p.get("errors") or 0) for p in phases.values())
        if errors:
            raise Refuse(f"基线 A/A 出现 {errors} 次请求错误")
        # 质量 A/A 也要在
        if not evidence.get("baseline_quality"):
            raise Refuse("S1 缺少质量 A/A 证据")

    elif action == "review_s2_evidence":
        profiling = evidence.get("profiling") or {}
        if not profiling:
            raise Refuse("S2 没有剖析证据")
        if profiling.get("coverage_pass") is not True:
            raise Refuse("S2 覆盖率未达门槛")
        coverage = profiling.get("coverage_pct")
        if not isinstance(coverage, (int, float)) or coverage < 95:
            raise Refuse(f"S2 覆盖率 {coverage}，要求 ≥95%")


def log(message: str) -> None:
    print(f"[{time.strftime('%H:%M:%S')}] {message}", flush=True)


def worker_tail(run_id: str, limit: int = 12) -> str:
    """把当前阶段的 worker 日志尾拉回来，方便定位。"""
    # 修改：执行通道要求 JSON；将日志包装为 JSON 字符串传回。
    script = (
        "import json, sys, pathlib\n"
        "root, run_id, n = sys.argv[1], sys.argv[2], int(sys.argv[3])\n"
        "run = pathlib.Path(root) / run_id\n"
        "parts = []\n"
        "for name in ('S0/api-worker.log', 'S1/api-worker.log', 'S2/api-worker.log',\n"
        "             'S4-api/worker.log', 'S5-api/worker.log', 'S6-api/worker.log'):\n"
        "    p = run / name\n"
        "    if p.is_file():\n"
        "        parts.append('--- ' + name)\n"
        "        parts.append('\\n'.join(p.read_text(errors='replace').splitlines()[-n:]))\n"
        "print(json.dumps('\\n'.join(parts), ensure_ascii=True))\n"
    )
    try:
        result = paa._run_paa(script, [runner._env("PAA_RUNS_ROOT"), run_id, str(limit)],
                              "读取 worker 日志失败", timeout=20)
        return json.dumps(result, ensure_ascii=False) if isinstance(result, dict) else str(result)
    except Exception as error:  # noqa: BLE001
        return f"(日志读取失败: {type(error).__name__})"


# 从 state.json 读每个候选已经走了哪些阶段。snapshot 只暴露当前候选，
# 判断"哪些候选试过"必须看 state 本身。
LIST_CANDIDATES = r"""
import json, sys
from pathlib import Path
root, run_id = sys.argv[1], sys.argv[2]
state = json.loads((Path(root) / run_id / 'state.json').read_text(encoding='utf-8'))
print(json.dumps({cid: sorted((c or {}).get('stages', {}))
                  for cid, c in state.get('cands', {}).items()}))
"""


def candidates_state(run_id: str) -> dict[str, list[str]]:
    root = os.environ["PAA_RUNS_ROOT"]
    result = paa._run_paa(LIST_CANDIDATES, [root, run_id], "读取候选状态失败", timeout=20)
    return result if isinstance(result, dict) else {}


def pick_next_candidate(plan: list[str], known: dict[str, list[str]]) -> str | None:
    """按 plan 顺序取第一个从未建过的候选。

    "建过"= 出现在 state.cands 里。候选关闭（S7 或放弃）后 current_cand 才清空，
    所以能走到这一步时，已存在的候选都已经有结论了。
    """
    for cid in plan:
        if cid not in known:
            return cid
    return None


def start_candidate(run_id: str, cid: str) -> dict:
    """保留已有证据，由 S4 入口检查并启动新候选。"""
    # 修改：候选独立目录不需要归档；旧格式冲突交由入口拒绝，禁止移动登记路径。
    return runner.dispatch("s4", run_id, candidate=cid)


def positive_seconds(value):
    """新增：拒绝 NaN、无穷大、零和负数。"""
    import math
    number = float(value)
    if not math.isfinite(number) or number <= 0:
        raise argparse.ArgumentTypeError("时间参数必须是有限正数")
    return number


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--run", required=True)
    ap.add_argument("--max-hours", type=positive_seconds, default=12.0)
    ap.add_argument("--poll", type=positive_seconds, default=os.environ.get("OPT_DRIVE_POLL", "30"))
    ap.add_argument("--plan", default="",
                    help="候选尝试顺序，逗号分隔。给出后，一个候选失败会自动试下一个。")
    args = ap.parse_args()

    if os.getenv("PAA_MANAGED_DRIVE") != "1":  # 修改：控制台使用服务配置。
        for name, note in apply_defaults().items():
            log(f"修正环境变量 {name}: {note}")

    run_id = args.run
    plan = [c.strip() for c in args.plan.split(",") if c.strip()]
    deadline = time.time() + args.max_hours * 3600
    idle = 0
    last_step = None
    queued_repeats = 0  # 新增：独立记录重复排队返回。
    waits: dict[str, int] = {}

    log(f"开始推进 {run_id}，上限 {args.max_hours} 小时"
        + (f"，候选顺序 {plan}" if plan else ""))

    while True:
        if time.time() > deadline:
            log(f"到达时间上限 {args.max_hours} 小时，停止")
            return 2

        # 新增：只重试读取失败的快照，不重发启动、审批或续跑请求。
        for attempt in range(1, 7):
            try:
                snapshot = paa._read_snapshot(run_id, report=True)
                break
            except paa.HTTPException as error:
                if error.status_code not in (502, 503, 504):
                    raise
                log(f"读取进度失败 HTTP {error.status_code}，第 {attempt}/6 次")
                if attempt == 6 or time.time() + args.poll >= deadline:
                    log("停止自动推进，保留服务器测量现场")
                    return 6
                time.sleep(args.poll)
        status = snapshot.get("status")
        action = snapshot.get("required_action")
        completed = snapshot.get("completed_stages") or []
        finding = None  # 新增：本次 S5 复核理由不能跨阶段复用。
        # 修改：意外中断也等待明确的续跑请求。
        if status in ("paused", "pausing", "stopped", "interrupted") or action == "resume_s5":
            log("已请求暂停，等待用户主动续跑")
            return 3
        if status == "queued" and not action and snapshot.get("next_stage") in ("S5", "S6"):
            time.sleep(args.poll)  # 新增：排队期间不重复提交。
            continue

        terminal = runner.terminal_status(snapshot)
        # 修改：执行失败不冒充正常结束，也不自动跳到下一候选。
        if terminal is not None and terminal.value == "failed":
            log("阶段执行失败，保留现场并停止推进")
            log(worker_tail(run_id))
            return 6
        if terminal is not None:
            result = snapshot.get("candidate_result")
            log(f"候选 {snapshot.get('candidate')!r} 结论 {result!r}")
            # 失败且 plan 里还有没试过的候选：换下一个。成功的直接收工。
            # 修改：新任务验收失败后保留原版，不能通过命令行候选清单换成旧补丁。
            if result != "pass" and plan and snapshot.get("candidate_policy") != "research_only":
                known = candidates_state(run_id)
                following = pick_next_candidate(plan, known)
                if following is not None:
                    log(f"→ 换候选：{following}（已试 {sorted(known)}）")
                    started = start_candidate(run_id, following)
                    if started.get("status") == "conflict":
                        log(f"✗ 启动 {following} 失败：{started.get('reason')}")
                        return 7
                    log(f"   {following} -> {started}")
                    continue
                log(f"✗ plan 里的候选都试过了：{plan}")
            log(f"终态：{terminal.value}")
            log(f"已完成阶段：{completed}")
            return 0

        if action:
            # 新增：复核并登记本轮候选，再读取最新阶段。
            if action == "review_s3_candidates" and os.environ.get("PAA_OPENCODE_BIN"):
                try:
                    # 修改：手动重启推进器时也沿用本轮开发方式。
                    if os.getenv("PAA_MANAGED_DRIVE") == "1" or snapshot.get("candidate_policy") == "research_only":
                        from api.auto_drive import prepare_candidate
                        prepare_candidate(run_id)
                    log(auto_review_s3(run_id, os.environ["PAA_OPENCODE_BIN"]))
                except StageReviewError as refusal:
                    log(f"S3 暂停：{refusal}")
                    return 4
                continue
            decision = POLICY.get(action)
            if decision is None:
                log(f"⏸  需要人工：{action}")
                log(f"    {runner.human_prompt(action, snapshot)}")
                log(f"    合法决定：{runner.gate_options(action)}")
                log(f"    已完成：{completed}")
                return 3
            try:
                verify(action, snapshot)
                # 新增：LT 候选由原始数据决定，模型只解释核验结果。
                if action == "review_api_s5" and snapshot.get("candidate") == "LT_SMALL_DENSE":
                    result = runner.dispatch("s5_inspect_lt", run_id)
                    if result.get("status") != "verified" or not result.get("finding"):
                        raise Refuse(result.get("reason") or "缺少 LT 机制核验证据")
                    finding = result["finding"]
                    log(finding)
                    if cli := os.environ.get("PAA_OPENCODE_BIN"):
                        from api.opencode_stage import explain_lt
                        try:
                            log("模型辅助说明：" + explain_lt(cli, result["proof"]))
                        except StageReviewError as error:
                            log(f"模型未提供辅助说明，仅记录：{error}")
                elif action in REVIEW_INPUTS and (cli := os.environ.get("PAA_OPENCODE_BIN")):
                    finding = review_stage(cli, action, snapshot)  # 修改：保留真实复核意见。
                    log(finding)
                if action in ("review_api_s5", "verify_s5_mechanism") and not finding:
                    raise Refuse("缺少 S5 机制复核意见")
            except (Refuse, StageReviewError) as refusal:
                log(f"✗ 拒绝放行 {action}：{refusal}")
                log(worker_tail(run_id))
                return 4
            if action == "accept_baseline":
                log("→ S1 汇总预检通过，提交服务器核对原始测量")
            else:
                log(f"→ 放行 {action}（{decision}）")
            step_plan = runner.next_action(snapshot, run_id, decision)
        else:
            step_plan = runner.next_action(snapshot, run_id)

        if step_plan is None:
            idle += 1
            if idle > 20:
                log(f"✗ 连续 {idle} 轮无可推进阶段，状态 {status!r}，已完成 {completed}")
                log(worker_tail(run_id))
                return 5
            time.sleep(args.poll)
            continue
        idle = 0

        # worker 正在跑时不要重复派发：PAA 会返回 already_running，
        # 那样每个轮询周期都会多一次 SSH 调用，几小时下来是几百条无用请求。
        waiting_for_gpu = (snapshot.get("s0") or {}).get("worker_step") == "smoke" and status == "queued" and snapshot.get("next_stage") == "S0"
        if not action and (status == "running" or waiting_for_gpu):
            time.sleep(args.poll)
            continue

        step = step_plan[0]
        log(f"→ 执行 {step}（PAA 状态 {status!r}，已完成 {completed}）")
        try:
            # 修改：S5 登记实际复核意见，其他阶段仍使用原有决定。
            if step == "s5_review" and action == "review_api_s5" and snapshot.get("candidate") == "LT_SMALL_DENSE":
                result = runner.dispatch("s5_register_lt", run_id, finding)  # 新增：持锁比对预检结果。
            else:
                result = runner.dispatch(step, run_id, finding if step == "s5_review" else action and POLICY.get(action))
        except Exception as error:  # noqa: BLE001
            log(f"✗ {step} 抛异常：{type(error).__name__}: {error}")
            log(worker_tail(run_id))
            return 6

        state = (result or {}).get("status")
        log(f"   {step} -> {json.dumps(result, ensure_ascii=False)[:200]}")

        if state == "conflict":
            log(f"✗ PAA 拒绝推进 {step}：{(result or {}).get('reason')}")
            log(worker_tail(run_id))
            return 7

        # 修改：already_running 表示阶段锁仍被占用，等待由总时间上限约束。
        # already_started 只说明曾启动过，保留重复状态的次数限制。
        if state == "already_started":  # 修改：不再按次数误判正常排队。
            waits[step] = waits.get(step, 0) + 1
            if waits[step] > 40:
                log(f"✗ {step} 连续 {waits[step]} 次 already_started，worker 可能挂了")  # 修改：报告实际状态。
                log(worker_tail(run_id))
                return 8
        else:
            waits.pop(step, None)

        # 修改：独立计数，不受循环开头 idle 清零影响。
        if step == last_step and state == "queued":
            queued_repeats += 1
        else:
            queued_repeats = 1 if state == "queued" else 0
        if queued_repeats > 20:
            log(f"✗ {step} 连续 {queued_repeats} 次返回 queued，停止重复派发")
            log(worker_tail(run_id))
            return 5
        last_step = step

        time.sleep(args.poll)


if __name__ == "__main__":
    # 新增：快速暂停、续跑时，同一实验只能有一个后台推进器。
    if os.getenv("PAA_MANAGED_DRIVE") == "1":
        from api.task_execution import claim
        with claim("paa:" + os.environ["PAA_AUTO_RUN_ID"]) as acquired:
            sys.exit(main() if acquired else 0)
    sys.exit(main())
