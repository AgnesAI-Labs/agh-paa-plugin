"""Start the real PAA S2 diagnostic worker on the configured host."""

S2_WORKER = r"""
import json
import subprocess
import sys
from pathlib import Path

run, driver = map(Path, sys.argv[1:3])
approval, start, stop = sys.argv[3:]
stage = run / 'S2'


def read(path):
    return json.loads(path.read_text(encoding='utf-8'))


def write_status(status, step):
    temporary = stage / 'api-status.tmp'
    temporary.write_text(json.dumps(dict(status=status, step=step)), encoding='utf-8')
    temporary.replace(stage / 'api-status.json')


step = 'launch_confirmation'
try:
    write_status('running', step)
    site = read(run / 'site.json')
    pinned = read(run / 'sglang-source.json')['state']
    if not pinned['clean'] or (run / 'launch-confirmation.json').exists():
        raise ValueError('The run needs a clean pinned source and a fresh launch confirmation')
    subprocess.run([sys.executable, str(driver), 'launch-confirm', '--run', str(run),
                    '--choice', 'custom', '--user-response', approval], check=True)
    if read(run / 'launch-confirmation.json')['sglang_source'] != pinned:
        raise ValueError('SGLang source differs from the frozen source')

    step = 'diagnose'
    write_status('running', step)
    subprocess.run([site['python'], str(driver.parent / 'drive.py'), 'diagnose', '--run', str(run),
                    '--nsys-window-s', start, stop], check=True)
    profile = read(stage / 'breakdown.json')
    if (profile['coverage_pass'] is not True or not 95 <= profile['coverage_pct'] <= 100
            or not (stage / 'kernels.csv').is_file()):
        raise ValueError('S2 profiling did not meet the GPU attribution coverage gate')

    step = 'register'
    write_status('running', step)
    subprocess.run([sys.executable, str(driver), 'done', '--run', str(run),
                    '--stage', 'S2'], check=True)
    write_status('completed', 'registered')
except Exception:
    write_status('failed', step)
    raise
"""


# 新增：为后台任务保存可恢复的启动信息。
from .run_control import LAUNCH

START_S2 = LAUNCH + r"""
import fcntl
import hashlib
import json
import math
import os
import re
import subprocess
import sys
from pathlib import Path

root, run_id, driver_arg, approval = sys.argv[1:]
run = Path(root).resolve() / run_id
# 修改：只匹配标准任务编号，去掉旧实例的专用例外。
if (not re.fullmatch(r'\d{8}-api-[0-9a-f]{24}', run_id)
        or run.is_symlink() or not (run / 'state.json').is_file()):
    sys.exit(4)

stage = run / 'S2'


def read(path):
    return json.loads(path.read_text(encoding='utf-8'))


def emit(status, **fields):
    print(json.dumps(dict(status=status, **fields)))


def write_status(status, step):
    temporary = stage / 'api-status.tmp'
    temporary.write_text(json.dumps(dict(status=status, step=step)), encoding='utf-8')
    temporary.replace(stage / 'api-status.json')


def start(lock):
    state = read(run / 'state.json')
    if 'S2' in state['stages']:
        emit('already_completed')
        return
    review = run / 'S1' / 'review.json'
    if ('S0' not in state['stages'] or 'S1' not in state['stages']
            or not review.is_file() or read(review).get('decision') != 'continue'):
        emit('conflict', reason='s1_not_accepted')
        return
    if stage.is_symlink() or (stage.exists() and any(stage.iterdir())) or (run / 'launch-confirmation.json').exists():
        emit('conflict', reason='existing_s2_evidence')
        return
    site_bytes = (run / 'site.json').read_bytes()
    if hashlib.sha256(site_bytes).hexdigest() != state['site_sha256']:
        emit('conflict', reason='frozen_s2_inputs_changed')
        return
    workload = (run / 'S0' / 'workload.json').read_bytes()
    freeze = read(run / 'S0' / 'freeze.json')
    if hashlib.sha256(workload).hexdigest() != freeze['workload_sha256']:
        emit('conflict', reason='frozen_s2_inputs_changed')
        return
    window = json.loads(site_bytes)['server'].get('nsys_window_s')
    if window is None:
        window = [400, 600]  # Window previously used on the frozen Qwen3.5-9B load.
    last_arrival = max(row['arrival_s'] for row in json.loads(workload)['requests'])
    if (not isinstance(window, list) or len(window) != 2
            or not all(type(value) in (int, float) and math.isfinite(value) for value in window)
            or not 0 <= window[0] < window[1] < last_arrival):
        emit('conflict', reason='invalid_s2_capture_window')
        return

    driver = Path(driver_arg).resolve(strict=True)
    stage.mkdir(exist_ok=True)
    write_status('queued', 'launch_confirmation')
    try:
        with (stage / 'api-worker.log').open('x') as log:
            launch_stage('S2',
                [sys.executable, '-u', '-c', WORKER, str(run), str(driver), approval,
                 *map(str, window)],
                cwd=driver.parent.parent, stdin=subprocess.DEVNULL, stdout=log,
                stderr=subprocess.STDOUT, start_new_session=True, pass_fds=(lock,),
            )
    except Exception:
        write_status('failed', 'start_worker')
        raise
    emit('queued', capture_window_s=window)


# A detached worker inherits this lock so concurrent requests cannot launch it twice.
with (run / '.api-s2.lock').open('a') as lock:
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        emit('already_running')
    else:
        # 取得阶段锁后核对删除标记。
        if (run / '.api-deleted').exists():
            sys.exit(4)
        start(lock.fileno())
"""
