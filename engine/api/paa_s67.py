"""PAA S6 holdout quality and S7 acceptance report endpoints."""

from .dev_delivery import DEV_DELIVERY  # 新增：按本轮证据生成运行时补丁和知识草稿。

S67_COMMON = r"""
import hashlib
import json
import re
from pathlib import Path

def s67_active(state):
    # 当前候选；没有 current_cand 时退回最近一个已登记 S7 的候选。
    cid = state.get('current_cand')
    if cid:
        return cid
    return completed_s7(state)


def s6_work(run, candidate):
    if (run / 'S3/candidates' / candidate / 'manifest.json').is_file():
        return run / 'S6-api' / candidate
    return run / 'S6-api'


def read_json(path):
    return json.loads(path.read_text(encoding='utf-8'))


# 修改：供 S6 启动脚本写入新状态，拒绝覆盖已有证据。
def write_new(path, value):
    with path.open('x', encoding='utf-8') as file:
        json.dump(value, file, ensure_ascii=False, allow_nan=False, indent=2)
        file.write('\n')


def sha(path):
    with path.open('rb') as file:
        return hashlib.file_digest(file, 'sha256').hexdigest()


def completed_s7(state):
    reports = [(record['stages']['S7'].get('at', ''), cid)
               for cid, record in state['cands'].items() if 'S7' in record['stages']]
    return max(reports)[1] if reports else None


def s7_verdict(stages):
    performance = stages.get('S5', {}).get('verdict')
    quality = stages.get('S6', {}).get('verdict')
    if performance == 'fail' or quality == 'fail':
        return 'fail'
    if performance == 'pass' and quality == 'pass':
        return 'pass'
    return None
"""

S67_PROGRESS = S67_COMMON + DEV_DELIVERY + r"""

def latest_report_candidate(state):
    return completed_s7(state)


def s6_progress(run, read, site, cid):
    rel = f'cand/{cid}/S6'
    stage = run / rel
    try:
        worker = read(str((s6_work(run, cid) / 'status.json').relative_to(run)))
    except FileNotFoundError:
        worker = dict(status='pending', step=None)
    try:
        frozen = read(f'{rel}/quality-frozen.json')
    except (FileNotFoundError, json.JSONDecodeError):
        frozen = {}
    labels = [label for label, _ in frozen.get('sessions', [])
              if re.fullmatch(r'q[OQ]\d+', label)]
    current = worker['status']
    step = worker['step']
    if current in ('queued', 'running'):
        locks = write_lock_owners()
        lock_dir = Path(os.environ.get('SCHEME_A_LOCK_DIR', '/var/tmp/scheme-a-locks'))
        port_lock = lock_dir / f"port{site.get('port')}.lock"
        holder = None
        owner = flock_owner(port_lock, locks)
        if owner is not None:
            try:
                holder = read_json(port_lock.with_suffix('.json'))
            except (OSError, ValueError):
                holder = None
        if (holder and holder.get('pid') == owner and holder.get('run') == str(run)
                and holder.get('stage') == 'quality'):
            current = 'running'
        elif flock_owner(run/'.api-s6.lock', locks) is None:
            current = 'failed'
        if current == 'running' and step == 'quality' and (stage/'quality-statistics.json').is_file():
            step = 'probes'
    elif current == 'pending' and (stage/'quality-frozen.json').is_file():
        # 外部启动过的 S6 没有 API 工人记录，不能再次启动。
        current = 'needs_human'
    # 修改：按冻结顺序找实际启动但尚未完成的轮次，不能按奇偶猜版本。
    completed = [label for label in labels if (stage/label/'done.json').is_file()]
    progress = dict(status=current, worker_step=step, planned_sessions=len(labels),
                    completed_sessions=len(completed))
    if current == 'running' and step == 'quality':
        for number, label in enumerate(labels, 1):
            if label not in completed:
                timing = round_timing(stage/label, number)
                if timing:
                    progress.update(timing, current_session=label)
                break
    return progress


def s7_delivery(stages):
    verdict = s7_verdict(stages)
    if not verdict:
        return None
    if 'S7' not in stages:
        return dict(status='awaiting_report')
    return dict(status='awaiting_build' if verdict == 'pass' else 'not_eligible')


def s6_evidence(run, read, cid):
    path = f'cand/{cid}/S6/analysis.json'
    if not (run/path).is_file():
        return None
    analysis = read(path)
    summary = {key: analysis[key] for key in (
        'questions', 'per_run', 'accuracy', 'truncation', 'gate', 'verdict') if key in analysis}
    probe_path = analysis.get('long_context_probe_file')
    if probe_path:
        probe = read(probe_path)
        summary['long_context'] = dict(report_only=True, arms={
            arm: dict(total=len(data['rows']), matched=sum(r['matched'] for r in data['rows']))
            for arm,data in probe['arms'].items()
        })
    return summary


def sealed_s7_report(read, cid, stages):
    name = f'cand/{cid}/report.md'
    expected = stages.get('S7', {}).get('evidence', {}).get(name)
    if not expected:
        return None
    data = read(name, raw=True)
    if hashlib.sha256(data).hexdigest() != expected:
        raise ValueError('Registered S7 report changed')
    return data.decode('utf-8')
"""

from .dev_s4 import DEV_RUNTIME

S6_WORKER = S67_COMMON + DEV_RUNTIME + r"""
import fcntl
import subprocess
import sys

run, driver = map(Path,sys.argv[1:3])
confirmation = sys.argv[3]
candidate = sys.argv[4]
work = s6_work(run, candidate)
stage = run/'cand'/candidate/'S6'
sys.path.insert(0,str(driver.parent))
from common import pin_sglang_source
from run import HOLDOUT_LIMIT, HOLDOUT_RUN_LIMIT, holdout_usage


def status(value, step):
    pending = work/'status.tmp'
    pending.write_text(json.dumps(dict(status=value,step=step)),encoding='utf-8')
    pending.replace(work/'status.json')


def preflight(site):
    state = read_json(run/'state.json')
    # 使用本模块的 SHA-256 校验函数检查冻结配置。
    if sha(run/'site.json') != state['site_sha256'] or not state.get('holdout'):
        raise ValueError('S6 needs a frozen site and holdout split')
    split = read_json(run/'S0'/'freeze.json')['quality_split']
    questions = split['holdout']
    if len(questions) != split['holdout_size'] or not questions or set(questions) & set(split['dev']):
        raise ValueError('Invalid frozen holdout split')
    uses,total = holdout_usage(state,candidate)
    if uses > HOLDOUT_LIMIT or total > HOLDOUT_RUN_LIMIT:
        raise ValueError('Holdout limit already reached')
    pinned = pin_sglang_source(run,site)
    if (run/'launch-confirmation.json').exists():
        raise ValueError('Run already has a launch confirmation')
    subprocess.run([sys.executable,str(driver),'launch-confirm','--run',str(run),'--choice','custom',
                    '--user-response',confirmation],cwd=driver.parent.parent,check=True)
    if read_json(run/'launch-confirmation.json')['sglang_source'] != pinned:
        raise ValueError('SGLang differs from the frozen source')
    return questions


def register(questions, rounds, exit_code):
    analysis = read_json(stage/'analysis.json')
    verdict = {'质量统计非劣通过':'pass','质量非劣未通过':'fail'}.get(analysis['verdict'])
    if not verdict or (exit_code and verdict=='pass') or analysis['questions']!=len(questions):
        raise ValueError('S6 has no valid formal quality result')
    frozen = read_json(stage/'quality-frozen.json')
    sessions = [label for label,_ in frozen['sessions']]
    if len(sessions)!=2*rounds or len(set(sessions))!=len(sessions):
        raise ValueError('S6 did not follow the frozen round count')
    evidence = [stage/'quality-frozen.json',stage/'quality-statistics.json',stage/'launch-confirmation-0.json']
    evidence.append(stage/'probes'/'probeO'/'done.json')
    evidence.append(stage/'probes'/'probeQ'/'done.json')
    for label in sessions:
        directory=stage/label
        receipt=directory/'done.json'
        for name,expected in read_json(receipt)['files'].items():
            # 用同一 SHA-256 校验函数核对每轮证据。
            if sha(directory/name)!=expected:
                raise ValueError('S6 session evidence changed')
        output=directory/'responses.json'
        if [row['question'] for row in read_json(output)['rows']] != questions:
            raise ValueError('S6 used questions other than the frozen holdout')
        evidence.extend((receipt,output))
    with (run/'.drive.lock').open('a') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX)
        subprocess.run([sys.executable,str(driver),'done','--run',str(run),'--stage','S6','--verdict',verdict,
                        '--evidence',*(str(path.relative_to(run)) for path in evidence)],
                       cwd=driver.parent.parent,check=True)
    return verdict


def main():
    step='freeze'
    try:
        status('running',step)
        site=read_json(run/'site.json')
        if candidate.startswith('DEV_'):  # 新增：只交给 S6 已通过 S4 的补丁，清理外部凭据。
            prepare_dev_runtime(run, candidate)
        with (run/'.drive.lock').open('a') as lock:
            fcntl.flock(lock,fcntl.LOCK_EX)
            questions=preflight(site)
        step='quality'
        status('queued',step)
        measurement=subprocess.run([site['python'],str(driver.with_name('drive.py')),'quality',
                                    '--run',str(run),'--candidate',candidate],cwd=driver.parent.parent)
        step='register'
        status('running',step)
        verdict=register(questions,site['quality']['rounds_per_arm'],measurement.returncode)
        status('completed' if verdict=='pass' else 'failed','quality_gate' if verdict=='fail' else 'registered')
    except Exception:
        status('failed',step)
        raise


if __name__=='__main__':
    main()
"""

# 新增：为后台任务保存可恢复的启动信息。
from .run_control import LAUNCH

START_S6 = LAUNCH + S67_COMMON + r"""
import fcntl
import subprocess
import sys

root, rid, driver_arg, confirmation, cid = sys.argv[1:]
run = Path(root).resolve()/rid
# 修改：只匹配标准任务编号，去掉旧实例的专用例外。
if (not re.fullmatch(r'\d{8}-api-[0-9a-f]{24}',rid)
        or run.is_symlink() or not (run/'state.json').is_file()):
    sys.exit(4)


def emit(status, **values):
    print(json.dumps(dict(status=status, **values)))


with (run/'.api-s6.lock').open('a') as lock:
    try:
        fcntl.flock(lock,fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        emit('already_running')
    else:
        if (run/'.api-deleted').exists():
            sys.exit(4)
        state=read_json(run/'state.json')
        stages=state['cands'].get(cid,{}).get('stages',{})
        work=s6_work(run, cid)
        dest=run/'cand'/cid/'S6'
        if 'S6' in stages:
            emit('already_completed',verdict=stages['S6']['verdict'])
        elif state.get('current_cand')!=cid or stages.get('S5',{}).get('verdict')!='pass':
            emit('conflict',reason='s5_not_passed')
        elif work.exists() or dest.exists():
            emit('conflict',reason='existing_s6_evidence')
        else:
            driver=Path(driver_arg).resolve(strict=True)
            work.mkdir(parents=True)
            write_new(work/'status.json',dict(status='queued',step='freeze'))
            try:
                with (work/'worker.log').open('x') as log:
                    launch_stage('S6',
                        [sys.executable,'-u','-c',WORKER,str(run),str(driver),confirmation,cid],
                        cwd=driver.parent.parent,stdin=subprocess.DEVNULL,stdout=log,stderr=subprocess.STDOUT,
                        start_new_session=True,pass_fds=(lock.fileno(),))
            except Exception:
                (work/'status.json').write_text('{"status":"failed","step":"start_worker"}')
                raise
            emit('queued',candidate=cid)
"""

S7_HOST = S67_COMMON + DEV_DELIVERY + r"""
import fcntl
import subprocess
import sys

root,rid,driver_arg=sys.argv[1:]
run=Path(root).resolve()/rid
# 修改：只匹配标准任务编号，去掉旧实例的专用例外。
if (not re.fullmatch(r'\d{8}-api-[0-9a-f]{24}',rid)
        or run.is_symlink() or not (run/'state.json').is_file()):
    sys.exit(4)


def emit(status,**detail):
    print(json.dumps(dict(status=status,**detail)))


def report_text(cid, verdict, stages, folder):
    perf=read_json(folder/'S5'/'analysis.json')
    quality=read_json(folder/'S6'/'analysis.json') if 'S6' in stages else None
    lines=[f'# {cid} 验收报告','']
    if quality and quality['accuracy']['diff_pp']<0:
        lines.extend([f"> 质量变化：正确率下降 {abs(quality['accuracy']['diff_pp']):.3f} 个百分点。",''])
    lines += [f'- Run：{rid}',f'- 验收结论：{"通过" if verdict=="pass" else "未通过"}','',
              '## 候选与证据',
              '- 发现依据：S3/candidates.md；GPU 时间归因见 S2/kernels.csv。']
    share_path=folder/'s2-op-share.json'
    if share_path.is_file():
        share=read_json(share_path)
        positions='、'.join(str(row['line']) for row in share['matched_rows'])
        lines.append(f"- 专属 kernel 证据行：{positions}。")
    manifest = run/'S3'/'candidates'/cid/'manifest.json'
    if manifest.is_file():
        manifest_name = manifest.relative_to(run).as_posix()  # 修改：与登记时的相对路径分隔符一致。
        expected = stages['S4']['evidence'].get(manifest_name)
        if expected != sha(manifest):
            raise ValueError('Registered S4 manifest changed')
        description = read_json(manifest)['op_signature']
    else:
        description = 'BF16 down_proj M=4、8 cuBLASLt' if cid=='FFN_DOWN_LT' else cid  # 修改：不误标其他候选。
    # 修改：新候选还支持修改算子和新算子，不能一律写为分派。
    lines += [f'- 优化目标为 {description}。' if cid.startswith('DEV_') else f'- 分派：{description}。',
              f"- 机制和关键路径证据：{perf.get('mechanism_file') or '未完成机制核对'}。",'',
              '## S5 性能',f"- {perf['overall']}。"]
    for name, row in perf['results'].items():
        if row.get('role') not in ('primary','ni'):
            continue
        value=row.get('change_pct')
        delta=f'，变化 {value:+.3f}%' if isinstance(value,(int,float)) else ''
        lines.append(f"- {name}：{row['verdict']}{delta}。")
    stress_dir=(run/'S5-api'/cid if (run/'S3/candidates'/cid/'manifest.json').is_file()
                else run/'S5-api')
    stress=stress_dir/'p2-stress.json'
    if stress.is_file():
        arms=read_json(stress)['arms']
        levels=[arms[arm]['e2e_mean_s'] for arm in ('O','Q')]
        if all(value is not None for value in levels):
            lines.append(f"- P2 压测平均端到端耗时：{levels[0]:.3f} → {levels[1]:.3f} 秒。")
    lines += ['','## S6 质量']
    if quality:
        acc=quality['accuracy']
        trunc=quality['truncation']
        lines += [f"- {quality['verdict']}。",
                  f"- 封存题数：{quality['questions']}。",
                  f"- 正确率：{acc['base']:.3f}% → {acc['cand']:.3f}%。",
                  f"- 截断率：{trunc['base']:.3f}% → {trunc['cand']:.3f}%。",
                  f"- 长上下文探针：{quality['long_context_probe_file']}，仅供观察。"]
        usage=folder/'S6'/'holdout-usage.json'
        if usage.is_file():
            lines.append(f"封存集已被同一方向使用 {read_json(usage)['use']} 次")
    else:
        lines.append('- S5 性能未通过，本轮未进入 S6。')
    delivery = '- 通过验收，等待补丁和安装脚本核对。' if verdict=='pass' else '- 未达到验收门槛，本轮不产生发布补丁。'
    if verdict == 'pass' and cid.startswith('DEV_'):
        delivery = '- 实验通过。登记后核对并生成运行时补丁，尚未并入独立源码进行交付复测。'
    lines += ['','## 补丁交付',delivery,'']
    return '\n'.join(lines)


# 新增：只在 S7 正式登记完成后打包。中断重试只补交付，不重复登记。
def publish_dev(cid, status):
    try:
        state = read_json(run/'state.json')
        info, _ = dev_delivery(run, state, cid, publish=True)
    except (ValueError, OSError, TypeError, AttributeError, KeyError):
        emit('conflict', reason='S7 开发候选的证据或交付文件未通过校验，未开放下载')
        return
    emit(status, candidate=cid, verdict=state['cands'][cid]['result'], delivery_status=info['status'])


def register(driver,state):
    cid=s67_active(state)
    if cid is None:
        emit('conflict',reason='s7_no_candidate')
        return
    if cid.startswith('DEV_') and not re.fullmatch(r'DEV_[0-9A-F]{16}', cid):
        emit('conflict', reason='开发候选编号无效')
        return
    if 'S7' in state['cands'].get(cid,{}).get('stages',{}):
        if cid.startswith('DEV_'):
            return publish_dev(cid,'already_reported')
        emit('already_reported')
        return
    stages=state['cands'][cid]['stages']
    verdict=s7_verdict(stages)
    if not verdict:
        emit('conflict',reason='s7_awaiting_validation')
        return
    folder=run/'cand'/cid
    report=folder/'report.md'
    content=report_text(cid,verdict,stages,folder)
    if report.is_file():
        if report.read_text(encoding='utf-8')!=content:
            emit('conflict',reason='s7_existing_report')
            return
    else:
        with report.open('x',encoding='utf-8') as stream:
            stream.write(content)
    result=subprocess.run([sys.executable,str(driver),'done','--run',str(run),'--stage','S7'],
                          cwd=driver.parent.parent,capture_output=True,timeout=15)
    if result.returncode:
        emit('conflict',reason='s7_report_rejected')
        return
    if cid.startswith('DEV_'):
        return publish_dev(cid,'reported')
    emit('reported',candidate=cid,verdict=verdict,
         delivery_status='awaiting_build' if verdict=='pass' else 'not_eligible')


with (run/'.drive.lock').open('a') as lock:
    try:
        fcntl.flock(lock,fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        emit('conflict',reason='s7_run_busy')
    else:
        if (run/'.api-deleted').exists():
            sys.exit(4)
        register(Path(driver_arg).resolve(strict=True),read_json(run/'state.json'))
"""
