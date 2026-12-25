"""自动任务的暂停、进程归属及断点恢复。下列脚本在运行实验的 Linux 主机执行。"""

from .gpu_inventory import GPU_DISCOVERY
# 新增：续跑复用提交和实际启动时的设备检查。
from .gpu_reservations import GPU_RESERVATIONS
from .model_check import MODEL_CHECK

# 新增：只保存恢复参数及代码指纹，恢复时使用服务端的 worker，绝不执行存档里的脚本。
LAUNCH = GPU_DISCOVERY + r"""
def check_job_gpu(directory, expected_sha=None):
    # 新增：运行阶段和断点恢复都复查卡号对应的物理设备，不改写旧任务。
    import hashlib, json
    raw = (directory/'site.json').read_bytes()
    # 新增：交接时也要确保用来复查的设备信息仍是原配置。
    if expected_sha is not None and hashlib.sha256(raw).hexdigest() != expected_sha:
        raise ValueError('任务配置已变化，已保留断点')
    site = json.loads(raw)
    if site.get('stack', {}).get('gpu', {}).get('model'):
        verify_assignment(site)

# 修改：取得控制锁后、写任何排队状态前检查，复核和登记无需 GPU。
if '_control_dir' in globals() and (_pos == 2 or sys.argv[1] in ('start','resume','trace')):
    try:
        check_job_gpu(_control_dir)
    except (ValueError, OSError, KeyError) as error:
        print(json.dumps(dict(status='conflict', reason=str(error))))
        sys.exit()

def launch_stage(stage_name, argv, **options):
    import hashlib, json, os, re, subprocess, uuid
    from pathlib import Path
    directory = Path(argv[4])
    if not re.fullmatch(r'\d{8}-api-[0-9a-f]{24}', directory.name):
        return subprocess.Popen(argv, **options)
    token = uuid.uuid4().hex
    job = directory/'.api-job.json'
    temp = job.with_suffix('.tmp')
    record = dict(stage=stage_name, token=token, args=argv[5:],
                  digest=hashlib.sha256(argv[3].encode()).hexdigest())
    temp.write_text(json.dumps(record))
    temp.replace(job)
    # 正常返回才清除断点。进程被杀、机器断电都保留原记录。
    code = argv[3] + "\nfrom pathlib import Path as _Path\n_Path(" + repr(str(job)) + ").unlink(missing_ok=True)\n"
    return subprocess.Popen([*argv[:3],code,*argv[4:]], env=dict(os.environ,PAA_JOB_TOKEN=token), **options)
"""

# 新增：启动、登记和暂停共用任务锁，防止旧推进器在暂停后又启动下一阶段。
GUARD = r"""
import fcntl, json, sys
from pathlib import Path
_control_dir = Path(sys.argv[_pos-1]).resolve()/sys.argv[_pos]
if _control_dir.is_symlink() or not _control_dir.is_dir():
    sys.exit(4)
_control_fd = (_control_dir/'.api-control.lock').open('a')
fcntl.flock(_control_fd,fcntl.LOCK_EX)
if (_control_dir/'.api-pause.json').exists():
    print(json.dumps(dict(status='conflict',reason='任务已暂停，请先继续运行')))
    sys.exit()
"""

OBSERVE = r"""
def owners(token):
    import os, re
    from pathlib import Path
    if not re.fullmatch('[a-f0-9]{32}',token):
        raise ValueError('任务标记无效')
    key = b'PAA_JOB_TOKEN=' + token.encode()
    for proc in Path('/proc').glob('[0-9]*'):
        try:
            if proc.stat().st_uid != os.getuid():
                continue
            born = (proc/'stat').read_bytes().rsplit(b') ',1)[1].split()[19]
            if key in (proc/'environ').read_bytes().split(b'\0'):
                yield proc,born
        except (FileNotFoundError, ProcessLookupError, PermissionError):
            continue

# 新增：只有等待进程持有锁才允许操作，旧文件不能冒充运行中的队列。
def queue_alive(run):
    import fcntl
    try:
        with (run/'.api-queue.lock').open('rb') as lock:
            fcntl.flock(lock,fcntl.LOCK_SH|fcntl.LOCK_NB)
    except BlockingIOError:
        return True
    except FileNotFoundError:
        pass
    return False

def control_status(run,item):
    import json
    marker = run/'.api-pause.json'
    job = run/'.api-job.json'
    # 新增：排队有独立的等待进程，不能走普通阶段的重启逻辑。
    if item.get('next_stage')=='S0' and (item.get('s0') or {}).get('worker_step')=='wait_for_9b_s7':
        if queue_alive(run):
            paused = (run/'.api-queue-paused').exists()
            item.update(status='paused' if paused else 'queued',required_action=None,
                        control='resume' if paused else 'pause')
        else:
            item.update(status='interrupted',required_action=None,control=None)
        return
    if marker.exists():
        try:
            status = json.loads(marker.read_bytes())['status']
        except FileNotFoundError:
            return
        item.update(status=status,required_action=None,control='resume' if status=='paused' else 'stopping')
    elif job.exists():
        try:
            record = json.loads(job.read_bytes())
        except FileNotFoundError:
            return
        if any(owners(record['token'])):
            item.update(control='pause')
            if item['status'] in ('failed','paused') or item.get('required_action')=='review_s5_interruption':
                item.update(status='running',required_action=None)
        elif job.exists() and item['status']!='failed' and record['stage']==item['next_stage']:
            item.update(status='interrupted',required_action=None,control='resume')
"""

# 新增：两种续跑入口共用提交时的权重和显存检查。
RESUME_GPU_CHECK = GPU_RESERVATIONS + MODEL_CHECK + r"""
def check_resume_gpu(run, driver, state):
    import hashlib, json
    from pathlib import Path
    raw = (run/'site.json').read_bytes()
    if hashlib.sha256(raw).hexdigest() != state['site_sha256']:
        raise ValueError('任务配置已变化，已保留断点')
    site = json.loads(raw)
    _, weight_bytes = require_model(site)
    gpu = fixed_gpu(site, Path(driver).resolve(), weight_bytes)
    if gpu['busy']:
        raise ValueError('原任务的 GPU 或端口正被占用，已保留断点')
    if reservation_conflict(run.parent, run, gpu['gpu_indices'], site['port']):
        raise ValueError('原任务的 GPU 或端口已被其他任务预留，已保留断点')
"""

CONTROL = OBSERVE + LAUNCH + RESUME_GPU_CHECK + r"""
import fcntl, hashlib, json, os, re, signal, subprocess, sys, time
from pathlib import Path
root,rid,command,stage,driver,reference = sys.argv[1:]
run = Path(root).resolve()/rid
if not re.fullmatch(r'\d{8}-api-[0-9a-f]{24}',rid) or run.is_symlink() or not (run/'state.json').is_file():
    sys.exit(4)
marker = run/'.api-pause.json'
job = run/'.api-job.json'

def mark(status):
    tmp = marker.with_suffix('.tmp')
    tmp.write_text(json.dumps(dict(stage=stage,status=status,at=time.time(),reason='user')))
    tmp.replace(marker)

def stop(record):
    # 每次发信号前核对进程启动时间和任务随机标记，不按 GPU 编号或进程名杀进程。
    for i in range(60):
        found = list(owners(record['token']))
        if not found:
            return
        for proc,born in found:
            try:
                if (proc/'stat').read_bytes().rsplit(b') ',1)[1].split()[19] == born:
                    os.kill(int(proc.name),signal.SIGTERM if i<25 else signal.SIGKILL)
            except ProcessLookupError:
                pass
            except FileNotFoundError:
                pass
        time.sleep(.1)
    raise ValueError('进程仍未退出，请重新暂停')

def check_next_gpu(state):
    # 新增：阶段交接时可能没有执行记录。复核、报告和专门的排队流程不在这里启动显卡。
    if globals().get('resume_gpu', stage in ('S0','S1','S2','S4','S5','S6')):
        # 修改：交接时同样复查指定设备上的显存、锁和短期预留。
        check_resume_gpu(run, driver, state)

def restore(record,state):
    name = record['stage']
    cid = state.get('current_cand')
    rec = state.get('cands',{}).get(cid,{})
    if name in state['stages'] or name in rec.get('stages',{}):
        check_next_gpu(state)  # 新增：先核对下一阶段，再清除已完成阶段的记录。
        job.unlink()
        return
    worker = workers[name]
    args = record['args']
    binary = Path(driver).resolve()
    if name=='S5' and (run/'freeze/gates-revision-ni-budget.json').is_file():
        binary = (binary.parents[2]/'source-override-code-all-metrics/bin/run.py').resolve()
    if (name!=stage or hashlib.sha256(worker.encode()).hexdigest()!=record['digest']
            or args[int(name=='S0')]!=str(binary)
            or hashlib.sha256((run/'site.json').read_bytes()).hexdigest()!=state['site_sha256']):
        raise ValueError('阶段、执行程序或配置已变化，已保留断点')
    if name in ('S0','S4') and Path(args[int(name=='S4')])not in ([Path(reference).resolve(),run] if name=='S4' else [Path(reference).resolve()]):
        raise ValueError('参考实验已变化')
    if name=='S4':
        if cid and cid!=args[2]:
            raise ValueError('候选已变化')
        cid=args[2]
    if name in ('S4','S5','S6'):
        if not re.fullmatch('[A-Z][A-Z0-9_]{1,63}',cid or '') or (name=='S6' and args[2]!=cid):
            raise ValueError('候选不匹配')
        base=run/'cand'/cid
        dest=base/('S4-smoke' if name=='S4' else name)
        work=run/(name+'-api')
        if (run/'S3/candidates'/cid/'manifest.json').is_file():
            work=work/cid
        if name=='S4' and Path(args[4])!=work:
            raise ValueError('候选工作目录不匹配')
    else:
        work=dest=run/name
    # 修改：先核对原卡的身份、占用和剩余显存，再移动任何未完成的结果。
    check_resume_gpu(run, driver, state)
    lockpath = dest if name in ('S0','S1') else run/('.api-'+name.lower()+'.lock')
    fd = os.open(lockpath,os.O_RDONLY)
    fcntl.flock(fd,fcntl.LOCK_EX|fcntl.LOCK_NB)
    archive=run/'.api-interrupted'/str(time.time_ns())
    def checked(path):
        if path.resolve()!=path or not path.is_relative_to(run):
            raise ValueError('断点路径无效')
        return path
    def save(path):
        if checked(path).exists():
            target=archive/path.relative_to(run)
            target.parent.mkdir(parents=True,exist_ok=True)
            path.rename(target)
    checked(work)
    checked(dest)
    # 只有没有完成凭证的测量可以重做。完整凭证逐个校验，损坏时拒绝续跑。
    partial=[]
    for folder in (dest,dest/'mechanism',dest/'probes'):
        labels=set()
        for manifest in checked(folder).glob('*-frozen.json'):
            labels.update(row[0] for row in json.loads(checked(manifest).read_bytes())['sessions'])
        if folder==dest/'probes':
            labels.update(['probeO','probeQ'])
        for label in labels:
            if not re.fullmatch('[A-Za-z0-9_-]+',label):
                raise ValueError('轮次名称异常')
            session=checked(folder/label)
            done=checked(session/'done.json')
            if not session.exists():
                continue
            if not done.exists():
                partial.append(session)
                continue
            files=json.loads(done.read_bytes())['files']
            if not files or any(hashlib.sha256(checked(session/f).read_bytes()).hexdigest()!=h for f,h in files.items()):
                raise ValueError('已完成测量的文件发生变化，已停止恢复')
    for path in partial:
        save(path)
    save(run/'launch-confirmation.json')
    if name=='S0' and not (dest/'freeze.json').exists():
        for f in ('benchmark-selection.json','workload.json','workload-dev.json','probes.json'):
            save(dest/f)
    if name=='S4':
        # 登记中断时只重新生成派生清单。
        save(dest/'hit-share-domain.json')
        save(base/'S4.json')
    if name=='S5':
        if (dest/'ab-frozen.json').exists():
            # 已完成 A/B 就保留统计与凭证，直接进入追踪。未生成凭证则从完整轮次重算。
            if (work/'ab-completion.json').exists():
                args[-1]='trace'
            else:
                args[-1]='resume'
                for file in ('statistics.json','analysis.json'):
                    save(dest/file)
            for file in ('p2-stress.json','mechanism-summary.json','pause-request.json'):
                save(work/file)
        else:
            args[-1]='start'
            save(work/'plan.json')
    if name == 'S0':
        # 新增：恢复冒烟时重新交给 S0 进程锁保护。
        site = json.loads((run/'site.json').read_bytes())
        reserve_gpus(run, list(map(int, str(site['gpus']).split(','))), site['port'], s0_locked=True)
    with (run/'api-resume.log').open('ab') as out:
        launch_stage(name,[sys.executable,'-u','-c',worker,str(run),*args],
                     cwd=binary.parent.parent,stdin=subprocess.DEVNULL,stdout=out,
                     stderr=subprocess.STDOUT,start_new_session=True,pass_fds=(fd,))

def control():
    with (run/'.api-control.lock').open('a') as guard:
        # 修改：S3 补采独占任务控制锁，不能并发恢复或反复占卡。
        if stage == 'S3':
            try:
                fcntl.flock(guard,fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                raise ValueError('S3 正在执行操作，请等本次操作结束后重试')
        else:
            fcntl.flock(guard,fcntl.LOCK_EX)
        if (run/'.api-deleted').exists():
            sys.exit(4)
        # 新增：在交接锁内复查排队状态，续跑只解除排队暂停。
        if globals().get('waiting'):
            state = json.loads((run/'S0/api-status.json').read_bytes())
            paused = run/'.api-queue-paused'
            if (stage!='S0' or state.get('status')!='queued' or state.get('step')!='wait_for_9b_s7'
                    or not queue_alive(run) or job.exists() or marker.exists()
                    or paused.exists()!=(command=='resume')):
                raise ValueError('排队状态已变化，请刷新进度')
            if command=='pause':
                paused.touch(exist_ok=False)
                return dict(status='paused')
            paused.unlink()
            return dict(status='queued')
        try:
            record=json.loads(job.read_bytes())
        except FileNotFoundError:
            record=None
        if command=='pause':
            mark('pausing')
            if record:
                stop(record)
            # 新增：停止成功后只释放本任务自己的预留。
            (run/'.api-gpu-reservation.json').unlink(missing_ok=True)
            mark('paused')
            return dict(status='paused')
        if marker.exists() and json.loads(marker.read_bytes())['status']!='paused':
            raise ValueError('任务正在停止')
        # 新增：与新提交共用锁。检查、恢复和解除暂停之间不能插入另一笔分配。
        with (run.parent/'.submit.lock').open('a') as submit:
            fcntl.flock(submit,fcntl.LOCK_EX)
            state = json.loads((run/'state.json').read_bytes())
            if record:
                if any(owners(record['token'])):
                    raise ValueError('当前任务还在运行')
                with (run/'.drive.lock').open('a') as lock:
                    fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
                    restore(record,state)
            else:
                # 新增：校验失败直接返回冲突，保留原暂停标记。
                check_next_gpu(state)
            marker.unlink(missing_ok=True)
        return dict(status='queued')

try:
    print(json.dumps(control()))
except (OSError,ValueError,TypeError,KeyError,IndexError) as error:
    print(json.dumps(dict(status='conflict',reason=str(error))))
"""
