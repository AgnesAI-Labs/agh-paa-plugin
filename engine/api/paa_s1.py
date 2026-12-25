"""Launch PAA S1 and record a decision against the measured report."""

S1_WORKER = r"""
import json
import subprocess
import sys
from pathlib import Path

run, driver = map(Path, sys.argv[1:3])
approval = sys.argv[3]
stage = run / 'S1'
worker_status = stage / 'api-status.json'

def write_status(value, step):
    temporary = stage / 'api-status.tmp'
    temporary.write_text(json.dumps({'status': value, 'step': step}), encoding='utf-8')
    temporary.replace(worker_status)

def read(path):
    return json.loads(path.read_text(encoding='utf-8'))

step = 'launch_confirmation'
try:
    write_status('running', step)
    pinned = read(run / 'sglang-source.json')['state']
    site = read(run / 'site.json')
    if not pinned['clean']:
        raise ValueError('Frozen SGLang source is not clean')
    if (run / 'launch-confirmation.json').exists():
        raise ValueError('Run already has a pending launch confirmation')
    subprocess.run([sys.executable, str(driver), 'launch-confirm', '--run', str(run),
                    '--choice', 'custom', '--user-response', approval], check=True)
    if read(run / 'launch-confirmation.json')['sglang_source'] != pinned:
        raise ValueError('SGLang source differs from the frozen source')

    step = 'aa'
    write_status('running', step)
    subprocess.run([site['python'], str(driver.parent / 'drive.py'), 'aa', '--run', str(run)], check=True)
    if not (stage / 'aa.json').is_file() or not (stage / 'quality_aa.json').is_file():
        raise ValueError('S1 measurement evidence is incomplete')
    write_status('measured', 'review')
except Exception:
    write_status('failed', step)
    raise
"""

# 新增：为后台任务保存可恢复的启动信息。
from .run_control import LAUNCH

S1_HOST = LAUNCH + r"""
import fcntl
import hashlib
import json
import os
import re
import subprocess
import sys
from pathlib import Path

mode, root_arg, run_id, driver_arg, *request = sys.argv[1:]
run = Path(root_arg).resolve() / run_id
# 修改：只匹配标准任务编号，去掉旧实例的专用例外。
if (not re.fullmatch(r'\d{8}-api-[0-9a-f]{24}', run_id)
        or run.is_symlink() or not (run / 'state.json').is_file()):
    sys.exit(4)

stage = run / 'S1'
driver = Path(driver_arg).resolve(strict=True)
aa_file = stage / 'aa.json'
quality_file = stage / 'quality_aa.json'
review_file = stage / 'review.json'
worker_file = stage / 'api-status.json'

def read(path):
    return json.loads(path.read_text(encoding='utf-8'))

def outcome(status, **values):
    print(json.dumps({'status': status, **values}))

def start(state, lock, approval):
    if 'S1' in state['stages'] or (aa_file.is_file() and quality_file.is_file()):
        outcome('already_measured')
        return
    if worker_file.exists() or (stage / 'aa-frozen.json').exists() or (run / 'launch-confirmation.json').exists():
        outcome('conflict', reason='existing_s1_evidence')
        return

    temporary = stage / 'api-status.tmp'
    temporary.write_text(json.dumps({'status': 'queued', 'step': 'launch_confirmation'}), encoding='utf-8')
    temporary.replace(worker_file)
    try:
        with (stage / 'api-worker.log').open('x') as log:
            launch_stage('S1',
                [sys.executable, '-u', '-c', WORKER, str(run), str(driver), approval],
                cwd=driver.parent.parent, stdin=subprocess.DEVNULL, stdout=log,
                stderr=subprocess.STDOUT, start_new_session=True, pass_fds=(lock,),
            )
    except Exception:
        temporary.write_text(json.dumps({'status': 'failed', 'step': 'start_worker'}), encoding='utf-8')
        temporary.replace(worker_file)
        raise
    outcome('queued')

# 新增：自动验收只按本次冻结的实验条件判断，不让语言模型另加门槛。
def check_baseline(run, state, aa):
    import math
    stage = run / 'S1'
    site_bytes = (run / 'site.json').read_bytes()
    plan = read(stage / 'aa-frozen.json')
    if hashlib.sha256(site_bytes).hexdigest() != state['site_sha256'] or plan['site_sha256'] != state['site_sha256']:
        raise ValueError('冻结配置已变化')
    gates = json.loads(site_bytes)['gates']
    limit, noise = gates['aa_max_sd'], aa['s_gate']
    if (aa['abort'] is not False or any(type(x) not in (int, float) or not math.isfinite(x)
                                       for x in (limit, noise)) or not 0 <= noise <= limit):
        raise ValueError('基线噪声未通过冻结门槛')
    n = gates['aa_launches']
    if type(n) is not int or n < 1:
        raise ValueError('性能轮数配置无效')
    labels = [f'AA{i}' for i in range(n)]
    quality_labels = ['qAA0', 'qAA1']
    if plan['sessions'] != [[label, 'O'] for label in labels + quality_labels]:
        raise ValueError('测量轮次和冻结计划不一致')
    if not {'P1', 'P2'} <= aa['phases'].keys():
        raise ValueError('缺少 P1 或 P2 性能结果')
    for name, phase in aa['phases'].items():
        if (phase['sessions'] != labels or len(phase['metrics']) != n
                or len(phase['errors']) != n or any(type(v) is not int or v != 0 for v in phase['errors'])):
            raise ValueError(f'{name} 测量轮次不足或存在请求错误')

    def verified(label, file):
        data = (stage / label / file).read_bytes()
        if hashlib.sha256(data).hexdigest() != read(stage / label / 'done.json')['files'][file]:
            raise ValueError(f'{label} 的 {file} 与完成记录不符')
        return data

    for label in labels:
        for file in ('P1.json', 'P2.json'):
            verified(label, file)
    split = read(run / 'S0' / 'freeze.json')['quality_split']
    questions = split['holdout']
    quality_bytes = (stage / 'quality_aa.json').read_bytes()
    quality = json.loads(quality_bytes)
    if (not questions or len(questions) != split['holdout_size'] or quality['questions'] != len(questions)
            or quality['base'] != quality_labels or set(quality['per_run']) != set(quality_labels)):
        raise ValueError('质量测试轮数或题数与冻结计划不符')
    counts = {}
    for label in quality_labels:
        rows = json.loads(verified(label, 'responses.json'))['rows']
        if [row['question'] for row in rows] != questions:
            raise ValueError(f'{label} 题目不完整或顺序变化')
        if any(row.get('error') or type(row['correct']) is not bool or type(row['truncated']) is not bool for row in rows):
            raise ValueError(f'{label} 存在请求错误或缺少答题结果')
        correct = sum(row['correct'] for row in rows)
        truncated = sum(row['truncated'] for row in rows)
        wrong = sum(not row['correct'] and not row['truncated'] for row in rows)
        summary = quality['per_run'][label]
        if (correct, truncated) != (summary['correct'], summary['truncated']):
            raise ValueError(f'{label} 逐题结果与质量汇总不符')
        counts[label] = dict(correct=correct, wrong_untruncated=wrong, truncated=truncated)
    return dict(noise=noise, limit=limit, rounds=n, questions=len(questions), quality=counts,
                quality_sha256=hashlib.sha256(quality_bytes).hexdigest())

def review(state, decision, expected_sha, criteria, approval):
    if not aa_file.is_file() or not quality_file.is_file():
        outcome('conflict', reason='measurements_incomplete')
        return
    aa_bytes = aa_file.read_bytes()
    if hashlib.sha256(aa_bytes).hexdigest() != expected_sha:
        outcome('conflict', reason='baseline_changed')
        return
    receipt = dict(decision=decision, criteria=criteria, user_response=approval, aa_sha256=expected_sha)
    # 新增：自动推进先核对原始结果，再登记。续跑使用相同检查，并保留核对依据。
    if decision == 'continue' and mode == 'auto_review':
        try:
            receipt['checks'] = check_baseline(run, state, json.loads(aa_bytes))
        except (OSError, KeyError, TypeError, ValueError, AttributeError, OverflowError) as exc:
            outcome('conflict', reason=f'S1 复核未通过：{exc}')
            return
    if review_file.exists():
        if read(review_file) != receipt:
            outcome('conflict', reason='review_already_recorded')
            return
    else:
        if 'S1' in state['stages']:
            outcome('conflict', reason='s1_already_registered')
            return
        aa = json.loads(aa_bytes)
        site = read(run / 'site.json')
        if decision == 'continue' and (aa['abort'] or aa['s_gate'] > site['gates']['aa_max_sd']
                or any(any(phase['errors']) for phase in aa['phases'].values())):
            outcome('conflict', reason='baseline_gate_failed')
            return
        # 修改：完整写入临时文件后独占发布，失败不留下半截正式审批。
        import tempfile
        temporary = None
        try:
            with tempfile.NamedTemporaryFile(mode='w', encoding='utf-8',
                    dir=stage, prefix='.review-', delete=False) as output:
                temporary = Path(output.name)
                json.dump(receipt, output, ensure_ascii=False, indent=2)
                output.write('\n')
                output.flush()
                os.fsync(output.fileno())
            os.link(temporary, review_file)
        finally:
            if temporary is not None:
                temporary.unlink(missing_ok=True)

    if decision == 'continue' and 'S1' not in state['stages']:
        subprocess.run([sys.executable, str(driver), 'done', '--run', str(run), '--stage', 'S1'],
                       cwd=driver.parent.parent, capture_output=True, check=True, timeout=12)
    outcome('registered' if decision == 'continue' else 'review_recorded', decision=decision,
            **({'checks': receipt['checks']} if 'checks' in receipt else {}))

# The same lock covers API start and review; a detached A/A worker keeps it until exit.
lock = os.open(stage, os.O_RDONLY)
try:
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        outcome('already_running' if mode == 'start' else 'conflict', reason='measurement_active')
    else:
        # 同时拦住已删除任务的启动和验收。
        if (run / '.api-deleted').exists():
            sys.exit(4)
        state = read(run / 'state.json')
        if 'S0' not in state['stages']:
            outcome('conflict', reason='s0_incomplete')
        elif mode == 'start':
            start(state, lock, *request)
        else:
            review(state, *request)
finally:
    os.close(lock)
"""

