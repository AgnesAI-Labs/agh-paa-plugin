"""放弃一个候选，让 run 可以换下一个。

PAA 没有内建的「放弃」命令：`run.py cand` 会因为 `current_cand` 已设置而拒绝，
而 `run.py done` 只认 S4/S5/S6/S7 四步。要在候选之间回退，必须显式关掉当前的。

这个工具做的事，和 `run.py done --stage S7` 收尾时的效果一致：
把候选标成 result=fail，清空 current_cand，但**不伪造任何阶段证据**。

安全和边界
----------
1. 先在服务端校验整条证据链的哈希，任何已登记证据被改过就拒绝。
2. 不写入 stages，避免制造假的完成记录；放弃原因记在候选级的 abandoned 字段。
3. 写之前备份 state.json，写入用临时文件 + replace，避免半截文件。
"""
from __future__ import annotations

import argparse
import json
import os  # 修改：abandon 需要读取环境变量。
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from api import paa  # noqa: E402
from tools.drive_run import apply_defaults, log  # noqa: E402

ABANDON = r"""
import hashlib
import json
import shutil
import sys
import time
from pathlib import Path

root_arg, run_id, cid, reason, stages_arg = sys.argv[1:]
run = Path(root_arg).resolve() / run_id
state_path = run / 'state.json'


def emit(status, **detail):
    print(json.dumps(dict(status=status, **detail), ensure_ascii=False))
    sys.exit(0)


def sha(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


if not state_path.is_file():
    emit('refused', reason='state.json 不存在')

# 修改：先锁住 worker，再锁状态；进程退出时由系统释放，覆盖整个读写过程。
import fcntl
guards = []
for name in ('.api-s4.lock', '.api-s5.lock', '.api-s6.lock', '.drive.lock'):
    guard = (run / name).open('a')
    guards.append(guard)
    try:
        fcntl.flock(guard, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        emit('refused', reason=f'任务仍在运行，不能放弃候选: {name}')
original_state = state_path.read_bytes()
state = json.loads(original_state)

# 1) 既有证据必须完好。改坏一条就整体拒绝，不做部分操作。
site = state.get('site')
if not site or not (run / site).is_file():
    emit('refused', reason='site 快照缺失')
if sha(run / site) != state.get('site_sha256'):
    emit('refused', reason='site 快照已被改动，整个 run 不可信')

records = list(state.get('stages', {}).values())
for cand in state.get('cands', {}).values():
    records.extend(cand.get('stages', {}).values())
for history in state.get('history', []):
    records.extend(history.get('stages', {}).values())
for record in records:
    for name, digest in (record.get('evidence') or {}).items():
        path = run / name
        if not path.is_file() or sha(path) != digest:
            emit('refused', reason=f'已登记证据被改动或缺失: {name}')

# 2) 目标必须是当前候选。
cand = state.get('cands', {}).get(cid)
if cand is None:
    emit('refused', reason=f'没有候选 {cid}')
if state.get('current_cand') != cid:
    emit('refused', reason=f'{cid} 不是当前候选（当前 {state.get("current_cand")!r}）')
if cand.get('result') is not None:
    emit('already_closed', result=cand['result'])

# 修改：独占创建备份，保留检查时的原始字节，不覆盖历史。
stamp = f'{time.strftime("%Y%m%d-%H%M%S")}-{time.time_ns()}'
backup = run / f'state.json.bak-{stamp}'
with backup.open('xb') as output:
    output.write(original_state)

cand['result'] = 'fail'
cand['abandoned'] = dict(
    at=time.strftime('%Y-%m-%d %H:%M:%S'),
    reason=reason,
    completed_stages=list(cand.get('stages', {}).keys()),
    note='由 tools/abandon_candidate.py 关闭；未伪造阶段证据',
)
state['current_cand'] = None
state['updated'] = time.strftime('%Y-%m-%d %H:%M:%S')

# 修改：额外检测未遵守共享锁的写入；发现变化保留现场并拒绝覆盖。
if state_path.read_bytes() != original_state:
    emit('refused', reason='状态在核对期间发生变化，请重新读取')
temporary = run / f'state.json.tmp-{time.time_ns()}'
with temporary.open('x', encoding='utf-8') as output:
    output.write(json.dumps(state, ensure_ascii=False, indent=1) + '\n')
temporary.replace(state_path)

emit('abandoned', candidate=cid, backup=backup.name,
     completed_stages=cand['completed_stages'] if 'completed_stages' in cand
     else list(cand.get('stages', {}).keys()))
"""


def abandon(run_id: str, candidate: str, reason: str) -> dict:
    root = os.environ["PAA_RUNS_ROOT"]
    return paa._run_paa(ABANDON, [root, run_id, candidate, reason, ""],
                        "放弃候选失败", timeout=30)


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--run", required=True)
    ap.add_argument("--candidate", required=True)
    ap.add_argument("--reason", required=True, help="为什么放弃，会写进 state.json")
    args = ap.parse_args()

    apply_defaults()
    result = abandon(args.run, args.candidate, args.reason)
    state = result.get("status")
    log(f"{args.candidate}: {state}")
    for key, value in result.items():
        if key != "status":
            log(f"   {key} = {value}")
    return 0 if state in ("abandoned", "already_closed") else 1


if __name__ == "__main__":
    sys.exit(main())
