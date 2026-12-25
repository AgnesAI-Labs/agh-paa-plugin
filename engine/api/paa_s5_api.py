"""API orchestration for PAA S5 measurements and mechanism review."""

S5_API_SHARED = r"""
import hashlib
import json
from pathlib import Path

def s5_candidate(run):
    state = read_json(run / 'state.json')
    return state.get('current_cand')


def s5_work(run, candidate):
    if (run / 'S3/candidates' / candidate / 'manifest.json').is_file():
        return run / 'S5-api' / candidate
    return run / 'S5-api'


def read_json(path):
    return json.loads(path.read_text(encoding='utf-8'))


def digest(path):
    with path.open('rb') as source:
        return hashlib.file_digest(source, 'sha256').hexdigest()


def write_new(path, value):
    with path.open('x', encoding='utf-8') as output:
        json.dump(value, output, ensure_ascii=False, allow_nan=False, indent=2)
        output.write('\n')
"""

S5_API_PROGRESS = r"""

# 新增：父进程退出后，全局锁列表可能漏掉子进程继承的锁。
def s5_worker_locked(run, proc=None):
    from pathlib import Path
    lock = run / '.api-s5.lock'
    if flock_owner(lock, write_lock_owners()) is not None:
        return True
    if not lock.is_file():
        return False
    # 新增：只读核对本任务的进程、同一个文件和实际持有的排他锁。
    for process in (proc or Path('/proc')).glob('[0-9]*'):
        try:
            if bytes(run) not in (process/'cmdline').read_bytes().split(b'\0'):
                continue
            for fd in (process/'fd').iterdir():
                try:
                    if not fd.samefile(lock):
                        continue
                    lines = (process/'fdinfo'/fd.name).read_text().splitlines()
                    if any(line.split()[0:1] == ['lock:'] and
                           line.split()[2:5] == ['FLOCK', 'ADVISORY', 'WRITE'] for line in lines):
                        return True
                except OSError:
                    continue
        except OSError:
            continue
    return False


def s5_api_progress(run, read, measured, candidate):
    directory = (run / 'S5-api' / candidate if (run / 'S3/candidates' / candidate / 'manifest.json').is_file()
                 else run / 'S5-api')
    path = directory / 'status.json'
    if not path.is_file():
        return measured
    worker = read(str(path.relative_to(run)))
    stage = worker['status']
    # 新增：只有新 worker 支持安全暂停；先呈现请求中的暂停状态。
    capable = (directory/'pause-capability.json').is_file()
    if stage == 'paused':
        return dict(measured, status='paused', worker_step='ab', required_action='resume_s5')
    if capable and stage in ('queued', 'running') and worker['step'] == 'ab':
        if (directory/'pause-request.json').is_file():
            if not s5_worker_locked(run):  # 修改：核实暂停中的执行器是否还持锁。
                return dict(measured, status='needs_human', required_action='review_s5_interruption')
            return dict(measured, status='pausing', worker_step='ab', required_action=None)
        measured = dict(measured, pause_supported=True)
    if measured['status'] == 'running':
        return measured
    if stage == 'needs_human':
        return dict(measured, status=stage, worker_step='mechanism', required_action='review_api_s5')
    if stage in ('queued', 'running'):
        if not s5_worker_locked(run):  # 修改：轮次切换时也使用同一判断。
            return dict(measured, status='needs_human', required_action='review_s5_interruption')
        return dict(measured, status=stage, worker_step=worker['step'], required_action=None)
    if stage == 'failed':
        # 启动失败允许再次核对并恢复，性能验收失败仍保留失败状态。
        if worker['step'] == 'start_worker':
            return dict(measured, status='needs_human', worker_step=worker['step'],
                        required_action='review_s5_interruption')
        return dict(measured, status='failed', worker_step=worker['step'], required_action=None)
    return measured
"""

S5_TRACE_DRIVER = r"""
import json
import sys
from pathlib import Path
from types import SimpleNamespace

import gpu_lock
from drive import consume_launch_confirmation, contract, lock, mechanism, plan, runtime

run = Path(sys.argv[1]).resolve()
candidate = sys.argv[2]
window = json.loads(sys.argv[3])
planned = plan(SimpleNamespace(run=run, stage='mechanism', candidate=candidate))
planned['nsys_window_s'] = window
site = planned['site']
with lock(run):
    contract(planned)
    who = dict(what=f'{run.name} mechanism {candidate}', run=str(run), stage='mechanism')
    with gpu_lock.hold(site['gpus'], site['port'], who):
        consume_launch_confirmation(planned)
        rt = runtime(planned)
        try:
            mechanism(rt, planned, rt.Workload(run/'S0'/'workload.json'))
        finally:
            rt.stop()
"""

S5_AB_DRIVER = S5_API_SHARED + r"""
import signal
import sys
import fcntl
import time
import re
from contextlib import contextmanager, ExitStack
from types import SimpleNamespace
import gpu_lock
import drive

run, work = map(Path, sys.argv[1:3])
candidate = sys.argv[3]
planned = drive.plan(SimpleNamespace(run=run, stage='ab', candidate=candidate))
stage = planned['destination']

# 新增：只在完整测量边界响应暂停，原 session 负责保存结果和退出模型。
class PauseRequested(Exception):
    pass

original_session = drive.session
def check_launch_capacity(directory, site, reference=None, save=True):
    # 新增：在发送测试请求前，检查实际并发数。
    launch = read_json(directory/'launch.json')
    argv = launch['argv']
    expected = None
    for index, argument in enumerate(argv):
        if argument == '--max-running-requests':
            expected = int(argv[index + 1])
        elif argument.startswith('--max-running-requests='):
            expected = int(argument.split('=', 1)[1])
    text = (directory/'server.log').read_text(encoding='utf-8', errors='replace')
    actual = [int(value) for value in re.findall(
        r'max_total_num_tokens=\d+,[^\n]*?\bmax_running_requests=(\d+)', text)]
    passed = bool(actual) and (expected is None or all(n == expected for n in actual))
    # 新增：比较同组第一轮原版的缓存和并发，缺失或进程间不一致也拒绝。
    pattern = r'max_total_num_tokens=(\d+),[^\n]*?\bmax_running_requests=(\d+)'
    capacities = [list(map(int, row)) for row in re.findall(pattern, text)]
    reference = directory if reference is None else reference
    reference_log = reference/'server.log'
    reference_text = reference_log.read_text(encoding='utf-8', errors='replace') if reference_log.is_file() else ''
    baseline = [list(map(int, row)) for row in re.findall(pattern, reference_text)]
    passed = (passed and bool(baseline) and bool(capacities)
              and all(row == baseline[0] for row in baseline + capacities)
              and all(n > 0 for n in baseline[0]))
    if save:  # 新增：续跑复核旧结果时不重写原有证据。
        write_new(directory/'launch-capacity.json', dict(
            requested_max_running_requests=expected,
            actual_max_running_requests=actual, capacities=capacities,
            reference=str(reference), reference_capacities=baseline, passed=passed))
    if not passed:
        raise ValueError(
            f'启动并发检查未通过或缓存不一致：要求并发 {expected}，实际容量 {capacities}，对照 {baseline}；'
            '本轮不能用于性能对比，请核对 server.log')


def pausable_session(rt, p, label, arm, action, observers=(), prefix=()):
    if (work/'pause-request.json').exists():
        raise PauseRequested()
    # 新增：续跑不能跳过已经保存、但启动容量不合格的旧轮次。
    directory = p['destination']/label
    reference = p['destination']/p['sessions'][0][0]
    if (directory/'done.json').is_file():
        check_launch_capacity(directory, p['site'], reference, save=False)
    # 修改：启动后先检查，再测量；异常仍由原流程释放 GPU。
    def checked_action(directory):
        # 新增：所有轮次都与冻结计划的第一轮原版比较。
        check_launch_capacity(directory, p['site'], reference)
        return action(directory)
    original_session(rt, p, label, arm, checked_action, observers, prefix)
    # 和暂停接口串行决定最后一次测量之后是否进入汇总。
    with (run/'.api-s5-pause.lock').open('a') as guard:
        fcntl.flock(guard, fcntl.LOCK_EX)
        if (work/'pause-request.json').exists():
            raise PauseRequested()
        if label == planned['sessions'][-1][0]:
            temporary = work/'status.boundary.tmp'
            temporary.write_text(json.dumps(dict(status='running', step='statistics')))
            temporary.replace(work/'status.json')

drive.session = pausable_session


@contextmanager
def interruptible_gpu_hold(site, who):
    with ExitStack() as stack:
        while True:
            # 排队时每半秒检查一次暂停请求。
            if (work/'pause-request.json').exists():
                sys.exit(75)
            try:
                stack.enter_context(gpu_lock.hold(site['gpus'], site['port'], who, wait=False))
            except ValueError as error:
                if not re.match(r'^GPU lock: (gpu\d+|port\d+) busy\b', str(error)):
                    raise
                time.sleep(0.5)
            else:
                break
        # 刚拿到锁也检查暂停，退出由 ExitStack 释放本任务的锁。
        if (work/'pause-request.json').exists():
            sys.exit(75)
        yield

with drive.lock(run):
    drive.contract(planned)
    who = dict(what=f'{run.name} ab {candidate}', run=str(run), stage='ab')
    # 在任务锁内消费确认，避免排队暂停后留下阻止恢复的确认记录。
    drive.consume_launch_confirmation(planned)
    with interruptible_gpu_hold(planned['site'], who):
        rt = drive.runtime(planned)
        previous = signal.getsignal(signal.SIGTERM)
        def stop_signal(signum, frame):
            raise KeyboardInterrupt('termination requested')
        signal.signal(signal.SIGTERM, stop_signal)
        try:
            try:
                drive.ab(rt, planned, rt.Workload(run/'S0/workload.json'))
            except PauseRequested:
                sys.exit(75)  # worker 收到退出码后才确认暂停和释放资源。
            except ValueError as error:
                # 新增：只识别固定 PAA 明确定义的性能未通过，其他异常继续抛出。
                if str(error) != 'performance gates not passed; stop and report':
                    raise
                stats = read_json(stage/'statistics.json')
                if stats.get('overall') != '性能未通过' or read_json(stage/'analysis.json') != stats:
                    raise ValueError('Performance failure evidence is incomplete') from error
        finally:
            try:
                rt.stop()
            finally:
                signal.signal(signal.SIGTERM, previous)

    # 新增：进程收尾成功后校验每轮证据，最后才独占写入完成记录。
    for label, _arm in planned['sessions']:
        directory = stage/label
        files = read_json(directory/'done.json')['files']
        if not {'P1.json', 'P2.json'} <= files.keys():
            raise ValueError(f'{label} is incomplete')
        for name, expected in files.items():
            if digest(directory/name) != expected:
                raise ValueError(f'Completed evidence changed: {label}/{name}')
    stats = read_json(stage/'statistics.json')
    if stats.get('overall') not in ('性能通过', '性能未通过'):
        raise ValueError('Unknown performance verdict')
    write_new(work/'ab-completion.json', dict(
        candidate=candidate, verdict=stats['overall'],
        statistics_sha256=digest(stage/'statistics.json'),
        contract_sha256=digest(stage/'ab-frozen.json'),
    ))
"""

S5_RESUME_CHECK = r"""
def resume_inputs(run, driver, candidate, work, stage, *, completed_ab=False):
    # 新增：仅恢复完整轮次之间的中断，不删除、移动或重写测量结果。
    import sys
    from types import SimpleNamespace

    sys.path.insert(0, str(driver.parent))
    from common import effective_gates, gates_revision_files, pin_sglang_source
    from drive import contract, plan

    state = read_json(run/'state.json')
    site = read_json(run/'site.json')
    if state.get('current_cand') != candidate:
        raise ValueError('当前候选已变化，不能续跑')
    if digest(run/'site.json') != state['site_sha256']:
        raise ValueError('冻结配置已变化，不能续跑')
    if not (work/'plan.json').is_file() or not (stage/'ab-frozen.json').is_file():
        raise ValueError('缺少冻结计划，需要先核对中断现场')
    if (run/'launch-confirmation.json').exists():
        raise ValueError('已有未使用的启动确认，需要先核对')
    if not completed_ab and any(path.exists() for path in (
        stage/'statistics.json', stage/'mechanism', stage/'analysis.json',
        work/'p2-stress.json', work/'mechanism-summary.json',
    )):
        raise ValueError('已进入统计或机制阶段，需要核对该阶段现场，不能重启 A/B')

    saved = read_json(work/'plan.json')
    pinned = pin_sglang_source(run, site)
    selected = effective_gates(run, site['gates'],
                               {'gates_revisions': gates_revision_files(run)})
    s2 = run/'S2/diagnose-frozen.json'
    trace = read_json(s2)
    start, stop = trace['nsys_window_s']
    window = [start, min(start+60, stop)]
    if (saved.get('p2_role') != 'frozen_site'
            or saved.get('source') != pinned
            or saved.get('gates') != selected
            or trace['site_sha256'] != state['site_sha256']
            or saved.get('s2_trace_plan_sha256') != digest(s2)
            or saved.get('trace_window_s') != window):
        raise ValueError('源码、门槛或追踪计划与原计划不一致，不能续跑')

    planned = plan(SimpleNamespace(run=run, stage='ab', candidate=candidate))
    contract(planned)  # 新增：复用原 PAA 的完整冻结契约检查。
    waiting = False
    for label, _arm in planned['sessions']:
        directory = stage/label
        done = directory/'done.json'
        if not directory.exists():
            waiting = True
            continue
        if waiting or not done.is_file():
            raise ValueError(f'{label} 有未完成或乱序结果，需要核对；不会自动重测')
        files = read_json(done)['files']
        if not {'P1.json', 'P2.json'} <= files.keys():
            raise ValueError(f'{label} 缺少完整性能证据')
        for name, expected in files.items():
            if digest(directory/name) != expected:
                raise ValueError(f'{label}/{name} 已变化，不能续跑')
    if completed_ab and waiting:  # 新增：只有每轮齐全才能跳到机制追踪。
        raise ValueError('缺少性能测量记录')
    return pinned, window
"""

# 修改：host 和 worker 共用恢复检查，启动前和执行时都核对。
from .dev_s4 import DEV_RUNTIME

S5_API_WORKER = DEV_RUNTIME + f"TRACE_DRIVER = {S5_TRACE_DRIVER!r}\nAB_DRIVER = {S5_AB_DRIVER!r}\n" + S5_API_SHARED + S5_RESUME_CHECK + r"""
import fcntl
import math
import os
import sqlite3
import statistics
import subprocess
import sys
from datetime import datetime

run, driver = map(Path, sys.argv[1:3])
confirmation = sys.argv[3]
S5_ID = s5_candidate(run) or '_NO_CANDIDATE_'
work = s5_work(run, S5_ID)
stage = run / 'cand' / S5_ID / 'S5'
mechanism = stage / 'mechanism'
sys.path.insert(0, str(driver.parent))
from analyze_perf import out_tok_s
from common import check_gates_revision, effective_gates, gates_revision_files, pin_sglang_source


def status(value, step):
    temporary = work / 'status.tmp'
    temporary.write_text(json.dumps(dict(status=value, step=step)), encoding='utf-8')
    temporary.replace(work / 'status.json')


def freeze_inputs(site):
    state = read_json(run/'state.json')
    if digest(run/'site.json') != state['site_sha256']:
        raise ValueError('Frozen site has changed')
    source = pin_sglang_source(run, site)
    if (run/'launch-confirmation.json').exists():
        raise ValueError('Run already has a launch confirmation')
    if (stage/'ab-frozen.json').exists():
        raise ValueError('S5 already has a frozen plan')
    s2 = run/'S2'/'diagnose-frozen.json'
    previous = read_json(s2)
    if previous['site_sha256'] != state['site_sha256']:
        raise ValueError('S2 trace window belongs to another launch configuration')
    start, stop = previous['nsys_window_s']
    if not math.isfinite(start) or not math.isfinite(stop) or not 0 <= start < stop:
        raise ValueError('Invalid S2 trace window')
    window = [start, min(start+60, stop)]

    # 修改：只沿用冻结门槛，不创建修订，也不静默接受改变门槛的历史修订。
    selected = effective_gates(run, site['gates'], {'gates_revisions':gates_revision_files(run)})
    # 已登记的门槛修订由 effective_gates 校验并冻结，恢复时对比本轮计划。
    if selected != site['gates'] and not gates_revision_files(run):
        raise ValueError('Gate changes need an explicit review record')
    write_new(work/'plan.json', dict(trace_window_s=window, s2_trace_plan_sha256=digest(s2),
                                    p2_role='frozen_site', gates=selected, source=source))
    return source, window


def confirm_launch(pinned):
    subprocess.run([sys.executable, str(driver), 'launch-confirm', '--run', str(run),
                    '--choice', 'custom', '--user-response', confirmation],
                   cwd=driver.parent.parent, check=True)
    if read_json(run/'launch-confirmation.json')['sglang_source'] != pinned:
        raise ValueError('SGLang source differs from the frozen source')


def stress_summary():
    plan = read_json(stage/'ab-frozen.json')
    arms = {'O':[], 'Q':[]}
    for label, arm in plan['sessions']:
        rows = read_json(stage/label/'P2.json')['rows']
        ok = [row for row in rows if 'error' not in row]
        timed = [(row['tpot_s'], row['completion_tokens']-1)
                 for row in ok if row.get('tpot_s') is not None]
        tokens = sum(n for _, n in timed)
        # 压测可以没有成功样本，错误数照常报告。
        arms[arm].append(dict(
            errors=len(rows)-len(ok),
            e2e_mean_s=statistics.mean(row['e2e_s'] for row in ok) if ok else None,
            tpot_tokw_s=sum(value*n for value,n in timed)/tokens if tokens else None,
            out_tok_s=out_tok_s(ok) if ok else None))
    report = {}
    for arm, rows in arms.items():
        report[arm] = dict(rounds=len(rows), errors=sum(r['errors'] for r in rows))
        for key in ('e2e_mean_s', 'tpot_tokw_s', 'out_tok_s'):
            values = [row[key] for row in rows if row[key] is not None]
            report[arm][key] = statistics.mean(values) if values else None
    # 修改：汇总标注实际冻结口径，文件名保留以兼容历史报告。
    site = read_json(run/'site.json')
    gates = effective_gates(run, site['gates'], plan)
    write_new(work/'p2-stress.json', dict(
        role='frozen_site',
        primary_metrics=[metric for phase, metric in gates['primary'] if phase == 'P2'],
        arms=report,
    ))


def trace_summary(window):
    arms = {}
    for label in ('TRACE_O', 'TRACE_Q'):
        file = mechanism/label/'trace.sqlite'
        with sqlite3.connect(file.as_uri()+'?mode=ro', uri=True) as db:
            fields = db.execute(
                'SELECT s.value, COUNT(*), SUM(k.end-k.start) '
                'FROM CUPTI_ACTIVITY_KIND_KERNEL k JOIN StringIds s ON s.id=k.demangledName '
                'WHERE k.deviceId=0 GROUP BY s.value ORDER BY SUM(k.end-k.start) DESC'
            ).fetchall()
        if not fields:
            raise ValueError(f'{label} has no GPU kernel data')
        arms[label] = dict(sha256=digest(file), trace_file=str(file.relative_to(run)),
            kernel_calls=sum(count for _,count,_ in fields),
            kernel_ms=sum(elapsed for _,_,elapsed in fields)/1e6,
            top_kernels=[dict(name=name, calls=count, kernel_ms=elapsed/1e6)
                         for name,count,elapsed in fields[:12]])
    write_new(work/'mechanism-summary.json', dict(window_s=window, arms=arms))


def main():
    step = 'freeze'
    try:
        status('running', step)
        site = read_json(run/'site.json')
        if S5_ID.startswith('DEV_'):  # 新增：复核代码并清理测量进程凭据。
            prepare_dev_runtime(run, S5_ID)
        with (run/'.drive.lock').open('a') as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            # 修改：续跑只核对原计划；首次启动才创建计划。
            # 新增：机制追踪中断时校验已有的 A/B 完成凭证。
            completed_ab = len(sys.argv) > 4 and sys.argv[4] == 'trace'
            if completed_ab:
                pinned, window = resume_inputs(run, driver, S5_ID, work, stage, completed_ab=True)
            elif len(sys.argv) > 4 and sys.argv[4] == 'resume':
                pinned, window = resume_inputs(run, driver, S5_ID, work, stage)
            else:
                pinned, window = freeze_inputs(site)
            if not completed_ab:
                confirm_launch(pinned)

        if not completed_ab:
            step = 'ab'
            if not (work/'pause-capability.json').exists():
                write_new(work/'pause-capability.json', dict(version=1))
            status('queued', step)
            # 修改：复用原 PAA 测量逻辑，由包装脚本区分正常性能失败与执行异常。
            env = dict(os.environ)
            env['PYTHONPATH'] = os.pathsep.join(filter(None, (str(driver.parent), env.get('PYTHONPATH'))))
            job = subprocess.run([site['python'], '-u', '-c', AB_DRIVER, str(run), str(work), S5_ID],
                                 env=env, cwd=driver.parent.parent)
            if job.returncode == 75:
                status('paused', 'ab')
                return
            if job.returncode:
                raise RuntimeError(f'S5 measurement interrupted: exit {job.returncode}')
        completion = read_json(work/'ab-completion.json')
        stats = read_json(stage/'statistics.json')
        if (completion.get('candidate') != S5_ID
                or completion.get('verdict') != stats['overall']
                or completion.get('statistics_sha256') != digest(stage/'statistics.json')
                or completion.get('contract_sha256') != digest(stage/'ab-frozen.json')):
            raise ValueError('S5 completion receipt does not match measurements')
        stress_summary()
        if stats['overall'] == '性能未通过':
            with (run/'.drive.lock').open('a') as lock:
                fcntl.flock(lock, fcntl.LOCK_EX)
                subprocess.run([sys.executable, str(driver), 'done', '--run', str(run),
                                '--stage','S5','--verdict','fail','--evidence',str((work/'p2-stress.json').relative_to(run))],
                               cwd=driver.parent.parent,check=True)
            status('failed','performance_gate')
            return
        if stats['overall'] != '性能通过':
            raise ValueError('S5 performance evaluation did not finish cleanly')

        step = 'mechanism'
        status('queued', step)
        with (run/'.drive.lock').open('a') as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            confirm_launch(pinned)
        env = dict(os.environ)
        env['PYTHONPATH'] = os.pathsep.join(filter(None,(str(driver.parent), env.get('PYTHONPATH'))))
        subprocess.run([site['python'], '-u', '-c', TRACE_DRIVER, str(run), S5_ID, json.dumps(window)],
                       env=env, cwd=driver.parent.parent, check=True)
        step = 'summarize_trace'
        status('running', step)
        trace_summary(window)
        status('needs_human','mechanism')
    except Exception:
        status('failed',step)
        raise


if __name__ == '__main__':
    main()
"""

# 新增：为后台任务保存可恢复的启动信息。
from .run_control import LAUNCH, RESUME_GPU_CHECK  # 新增：旧版 S5 和通用断点走同样的复查。

# 新增：只在复核主机加载核验代码，不改变运行中测量程序的指纹。
from .lt_mechanism import LT_CHECK

S5_API_HOST = LAUNCH + RESUME_GPU_CHECK + S5_API_SHARED + S5_RESUME_CHECK + LT_CHECK + r"""
import fcntl
import re
import subprocess
import sys
from datetime import datetime

mode, root, run_id, driver_arg, confirmation, finding = sys.argv[1:]
run = Path(root).resolve() / run_id
# 修改：只匹配标准任务编号，去掉旧实例的专用例外。
if (not re.fullmatch(r'\d{8}-api-[0-9a-f]{24}',run_id)
        or run.is_symlink() or not (run/'state.json').is_file()):
    sys.exit(4)

S5_ID = s5_candidate(run) or '_NO_CANDIDATE_'
work = s5_work(run, S5_ID)
stage = run/'cand'/S5_ID/'S5'


def emit(status, **detail):
    print(json.dumps(dict(status=status, **detail)))


def start(driver, lock, resume=False):
    if resume:
        # 修改：外层持有阶段锁和驱动锁，检查通过后才启动恢复。
        try:
            resume_inputs(run, driver, S5_ID, work, stage)
        except (OSError, ValueError, KeyError, TypeError) as error:
            emit('needs_human', reason=str(error), required_action='review_s5_interruption')
            return
        import time
        log_path = work/f'worker-resume-{time.time_ns()}.log'
        (work/'pause-request.json').unlink(missing_ok=True)
        temporary = work/'status.resume.tmp'
        temporary.write_text(json.dumps(dict(status='queued', step='ab')))
        temporary.replace(work/'status.json')
    else:
        if work.exists() or (stage/'ab-frozen.json').exists():
            emit('conflict', reason='existing_s5_evidence')
            return
        work.mkdir(parents=True)
        write_new(work/'status.json', dict(status='queued',step='freeze'))
        log_path = work/'worker.log'
    try:
        with log_path.open('x') as log:
            launch_stage('S5',
                [sys.executable,'-u','-c',WORKER,str(run),str(driver),confirmation,
                 'resume' if resume else 'start'],
                cwd=driver.parent.parent,stdin=subprocess.DEVNULL,stdout=log,stderr=subprocess.STDOUT,
                start_new_session=True,pass_fds=(lock,),
            )
    except Exception:
        (work/'status.json').write_text('{"status":"failed","step":"start_worker"}')
        raise
    emit('queued',candidate=S5_ID)


def review(driver):
    summary_path = work/'mechanism-summary.json'
    statistics = stage/'statistics.json'
    if not summary_path.is_file() or not statistics.is_file() or read_json(statistics)['overall'] != '性能通过':
        emit('conflict',reason='s5_mechanism_incomplete')
        return
    summary = read_json(summary_path)
    traces = [stage/'mechanism'/label/'trace.sqlite' for label in ('TRACE_O','TRACE_Q')]
    for label, trace in zip(('TRACE_O','TRACE_Q'),traces):
        if not trace.is_file() or digest(trace) != summary['arms'][label]['sha256']:
            emit('conflict',reason='s5_mechanism_changed')
            return
    evidence = dict(verified=True, finding=finding, user_response=confirmation,
                    sources=[str(p.relative_to(run)) for p in (summary_path,*traces)])
    # 新增：只读预检和最终登记共用同一核验，防止两次调用之间替换证据。
    if mode in ('inspect_lt','register_lt'):
        if S5_ID != 'LT_SMALL_DENSE':
            emit('conflict',reason='候选已变化')
            return
        try:
            proof = lt_proof(run,stage,work,driver,summary)
        except (OSError, ValueError, TypeError, KeyError, AttributeError, IndexError, sqlite3.Error) as error:
            emit('conflict',reason=f'机制核验未通过：{error}')
            return
        avg = proof['average']
        key = hashlib.sha256(json.dumps(proof,sort_keys=True,allow_nan=False).encode()).hexdigest()
        reason = (f"LT_SMALL_DENSE 代理依据用户授权复核，TRACE_O 原版、TRACE_Q 补丁版。"
                  f"补丁各轮均命中，分块矩阵计算替换目标算子，含合并开销的每次平均耗时 "
                  f"{avg['original_us']:.3f}→{avg['patched_us']:.3f} 微秒，下降 {avg['reduction_pct']:.2f}%。"
                  f"证据 SHA256 {key}")
        if mode == 'inspect_lt':
            emit('verified',proof=proof,finding=reason)
            return
        if finding != reason:
            emit('conflict',reason='机制证据在预检后发生变化')
            return
        evidence['checks'] = proof
        evidence['sources'].extend(str(f.relative_to(run)) for f in
            (statistics, stage/'ab-frozen.json', stage/'mechanism/mechanism-frozen.json',
             work/'ab-completion.json', run/'S3/candidates'/S5_ID/'signature-map.json'))
    receipt = work/'mechanism-review.json'
    if receipt.is_file():
        if read_json(receipt) != evidence:
            emit('conflict',reason='s5_review_already_recorded')
            return
    else:
        write_new(receipt,evidence)
    analysis = stage/'analysis.json'
    if not analysis.is_file():
        from types import SimpleNamespace

        sys.path.insert(0, str(driver.parent))
        from drive import finalize_ab, plan, verify_inputs

        # 外层已持有 PAA 任务锁，直接复用原收尾逻辑。
        args = SimpleNamespace(run=run, stage='finalize-ab', candidate=S5_ID,
                               mechanism_file=str(receipt.relative_to(run)))
        try:
            planned = plan(args)
            verify_inputs(planned)
            finalize_ab(args, planned)
        except (OSError, ValueError, KeyError):
            emit('conflict',reason='s5_review_rejected')
            return
    if read_json(analysis).get('mechanism_file') != str(receipt.relative_to(run)):
        emit('conflict',reason='s5_review_already_recorded')
        return
    result = subprocess.run(
        [sys.executable,str(driver),'done','--run',str(run),'--stage','S5','--verdict','pass',
         '--evidence',str((work/'p2-stress.json').relative_to(run)),str((work/'plan.json').relative_to(run))],
        cwd=driver.parent.parent,capture_output=True,timeout=20)
    if result.returncode:
        emit('conflict',reason='s5_review_rejected')
        return
    emit('registered')


with (run/'.api-s5.lock').open('a') as lock:
    try:
        fcntl.flock(lock,fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        emit('already_running' if mode == 'start' else 'conflict',reason='s5_run_busy')
    else:
        if (run/'.api-deleted').exists():
            sys.exit(4)
        state = read_json(run/'state.json')
        record = state['cands'].get(S5_ID,{})
        stages = record.get('stages',{})
        if 'S5' in stages:
            emit('already_completed',verdict=stages['S5']['verdict'])
        elif state.get('current_cand') != S5_ID or 'S4' not in stages or record.get('gate_profile') != 'kernel':
            emit('conflict',reason='s4_not_completed')
        else:
            driver = Path(driver_arg).resolve(strict=True)
            # 新增：新任务的启动、恢复和复核都使用独立版本，旧任务不换驱动。
            if (run/'freeze/gates-revision-ni-budget.json').is_file():
                driver = (driver.parents[2]/'source-override-code-all-metrics/bin/run.py').resolve(strict=True)
            if mode == 'start':
                start(driver,lock.fileno())
            else:
                with (run/'.drive.lock').open('a') as guard:
                    try:
                        fcntl.flock(guard,fcntl.LOCK_EX | fcntl.LOCK_NB)
                    except BlockingIOError:
                        emit('conflict',reason='s5_run_busy')
                    else:
                        # 修改：恢复在锁内检查，复核仍走原入口。
                        if mode == 'resume':
                            # 新增：预留冲突、显存不足时不清除暂停请求，也不写启动状态。
                            with (run.parent/'.submit.lock').open('a') as submit:
                                fcntl.flock(submit, fcntl.LOCK_EX)
                                try:
                                    check_resume_gpu(run, driver, state)
                                except (OSError, ValueError, KeyError, TypeError, IndexError) as error:
                                    emit('conflict', reason=str(error))
                                else:
                                    start(driver,lock.fileno(),resume=True)
                        else:
                            review(driver)
"""


# 新增：暂停请求使用独立控制锁，测量进程继续持有阶段锁直至退出。
S5_PAUSE_HOST = S5_API_SHARED + r"""
import fcntl
import sys
import re
root, run_id = sys.argv[1:]
run = Path(root).resolve()/run_id
if not re.fullmatch(r'\d{8}-api-[0-9a-f]{24}', run_id) or run.is_symlink() or not (run/'state.json').is_file():
    sys.exit(4)
candidate = s5_candidate(run)
if not candidate:
    print(json.dumps(dict(status='conflict', reason='没有正在测量的候选')))
    sys.exit(0)
work = s5_work(run, candidate)
with (run/'.api-s5-pause.lock').open('a') as guard:
    fcntl.flock(guard, fcntl.LOCK_EX)
    status = read_json(work/'status.json') if (work/'status.json').exists() else {}
    if status.get('status') == 'paused':
        result = dict(status='paused')
    elif not (work/'pause-capability.json').exists():
        result = dict(status='conflict', reason='该任务使用旧版执行器，尚未接入安全暂停')
    elif status.get('step') != 'ab' or status.get('status') not in ('queued','running'):
        result = dict(status='conflict', reason='当前不在可暂停的性能测量阶段')
    else:
        with (run/'.api-s5.lock').open('a') as active:
            try:
                fcntl.flock(active, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                request = work/'pause-request.json'
                if not request.exists():
                    write_new(request, dict(reason='用户请求在完整测量边界暂停'))
                result = dict(status='pausing')
            else:
                result = dict(status='conflict', reason='执行器已经退出，请先核对中断状态')
    print(json.dumps(result))
"""
