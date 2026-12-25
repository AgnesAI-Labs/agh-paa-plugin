"""按所选模型运行冻结的 S0 协议。"""

from .model_check import MODEL_CHECK

S0_WORKER = MODEL_CHECK + r"""
import hashlib
import json
import subprocess
import sys
import time
from pathlib import Path

run_arg, reference_arg, driver_arg, approval = sys.argv[1:]
run, reference, driver = map(Path, (run_arg, reference_arg, driver_arg))
site_file = run / 'site.json'
stage = run / 'S0'
status_file = stage / 'api-status.json'
step = 'validate_reference'

def status(value):
    temporary = status_file.with_suffix('.tmp')
    temporary.write_text(json.dumps({'status': value, 'step': step}), encoding='utf-8')
    temporary.replace(status_file)

def read(path):
    return json.loads(path.read_text(encoding='utf-8'))

def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()

def execute(python, tool, *args, timeout):
    subprocess.run([str(python), str(driver.parent / tool), *map(str, args)],
                   cwd=driver.parent.parent, timeout=timeout, check=True)

try:
    status('running')
    site = read(site_file)
    if site.get('gates', {}).get('stress'):
        raise ValueError('Fixed S0 protocol does not include stress calibration')
    reference_state = read(reference / 'state.json')
    reference_site = reference / 'site.json'
    reference_hash = sha(reference_site)
    if 'S0' not in reference_state['stages'] or reference_hash != reference_state['site_sha256']:
        raise ValueError('Reference S0 site is not sealed')
    if sha(site_file) != read(run / 'state.json')['site_sha256']:
        raise ValueError('Current site differs from its frozen hash')
    approved_pair = (
        '5f48f60be999bd659d4c1b4997bbca0c8d96a73f767fa803482a0949497b29f8',
        '467be7c71094a326076bd02a8a22486939f75f9df107761612eaf6271ae953d9',
    )
    if sha(site_file) != reference_hash and (reference_hash, sha(site_file)) != approved_pair:
        # 修改：按同一个受信模板重建本轮模型配置，禁止绕过冻结校验。
        template_file = Path(read(run / 'state.json')['site_source'])
        template = read(template_file)
        indices = [int(i) for i in str(site['gpus']).split(',')]
        # 新增：仅认可已核对的独立环境模板，仍核验实际分卡和冻结配置。
        runtime_pair = (
            '467be7c71094a326076bd02a8a22486939f75f9df107761612eaf6271ae953d9',
            'ef7386f1bfdd418c796721af316d04570b61722fbaf8471a73c775a9addd965a',
        )
        template_hash = sha(template_file)
        if template_hash != reference_hash and (reference_hash, template_hash) not in (approved_pair, runtime_pair):
            raise ValueError('Unrecognized change to the frozen site')
        # 修改：手填路径按原目录重新核验，列表模型和旧任务仍按原名称查找。
        model = site['stack']['model']
        identifier = model['path'] if model.get('custom_path') else model['name']
        selected = model_site(template,identifier,len(indices))
        # 修改：以现场重新探测的 GPU 信息重建本次配置。
        profile = verify_assignment(site)
        expected = allocated_site(selected, indices, gpu_port(template, indices[0]), profile)
        if site != expected:
            raise ValueError('Frozen site differs from the selected model or GPU allocation')
    source = read(reference / 'sglang-source.json')['state']
    selection_file = reference / 'S0/benchmark-selection.json'
    selection = read(selection_file)
    freeze = read(reference / 'S0/freeze.json')
    if (selection['decision'] != 'continue' or not selection['benchmark'].startswith('GSM8K (1319')
            or selection['site_sha256'] != reference_hash
            or sha(selection_file) != freeze['benchmark_selection_sha256']):
        raise ValueError('Reference GSM8K protocol does not match the frozen site')
    # 新实验绑定自己的配置，同时保留参考配置指纹。
    selection['reference_site_sha256'] = reference_hash
    selection['site_sha256'] = sha(site_file)

    protocol_inputs = {
        '--workload': ('workload.json', 'workload_sha256'),
        '--dev-workload': ('workload-dev.json', 'dev_workload_sha256'),
        '--probes': ('probes.json', 'probe_sha256'),
    }
    freeze_args = []
    for flag, (filename, field) in protocol_inputs.items():
        path = reference / 'S0' / filename
        if sha(path) != freeze[field]:
            raise ValueError(f'Reference S0 evidence changed: {filename}')
        freeze_args.extend((flag, path))
    for field in ('inputs', 'tasks', 'grader'):
        path = Path(selection['quality'][field])
        if sha(path) != freeze['files'][str(path)]:
            raise ValueError(f'Reference quality artifact changed: {field}')

    step = 'freeze'
    status('running')
    selection['user_response'] = approval
    selection['reference_run'] = reference.name
    runtime = site['python']
    # 修改：已有冻结记录时沿用同一份协议，drive 继续核验冻结文件。
    if (stage / 'freeze.json').is_file():
        if read(stage / 'benchmark-selection.json') != selection:
            raise ValueError('S0 已冻结的选择发生变化')
    else:
        with (stage / 'benchmark-selection.json').open('x', encoding='utf-8') as file:
            json.dump(selection, file, ensure_ascii=False, indent=2)
        # 新增：长文本题含固定词元编号。更换分词器时按原长度、种子重建题目。
        from tempfile import TemporaryDirectory
        current_dir = Path(site['stack']['model']['path'])
        original_dir = Path(read(reference_site)['stack']['model']['path'])
        with TemporaryDirectory(dir=stage) as tmp:
            if current_dir != original_dir and not all(
                    (current_dir/n).is_file() and (original_dir/n).is_file()
                    and sha(current_dir/n)==sha(original_dir/n)
                    for n in ('tokenizer.json','tokenizer_config.json','chat_template.jinja')):
                probes = read(reference/'S0/probes.json')
                lengths = sorted({len(row['input_ids']) for row in probes})
                fresh = Path(tmp)/'probes.json'
                execute(runtime,'gen_probes.py','--site',site_file,'--out',fresh,
                        '--lengths',*lengths,'--seed',probes[0]['seed'],timeout=120)
                freeze_args[freeze_args.index('--probes')+1] = fresh
            execute(runtime, 'drive.py', 'freeze', '--run', run, *freeze_args, timeout=120)

    step = 'launch_confirmation'
    status('running')
    execute(sys.executable, 'run.py', 'launch-confirm', '--run', run,
            '--choice', 'custom', '--user-response', approval, timeout=30)
    launch = read(run / 'launch-confirmation.json')
    if not source.get('clean') or launch['sglang_source'] != source:
        raise ValueError('SGLang source differs from the confirmed reference source')

    step = 'smoke'
    _, weight_bytes = require_model(site)  # 修改：启动前复查本轮权重和实际显存。
    while True:
        status('queued')
        if fixed_gpu(site, driver, weight_bytes)['busy']:
            time.sleep(10)
            continue
        status('running')
        result = subprocess.run(
            [runtime, str(driver.with_name('drive.py')), 'smoke', '--run', str(run), '--no-wait'],
            cwd=driver.parent.parent, stderr=subprocess.PIPE, text=True, timeout=1800,
        )
        if result.stderr:
            print(result.stderr, file=sys.stderr, flush=True)
        if result.returncode == 0:
            break
        # 新增：检查与正式拿锁之间若被另一任务抢先，重新排队。
        if not any(line.startswith('drive.py: ValueError: GPU lock: ') and ' busy' in line
                   for line in result.stderr.splitlines()):
            result.check_returncode()
        time.sleep(10)
    smoke = read(stage / 'smoke.json')
    if not smoke['zero_errors'] or not smoke['output_lengths_ok'] or smoke['requests'] != 41:
        raise ValueError('S0 smoke failed request count, errors, or output-length checks')
    step = 'review_smoke'
    status('needs_human')
except Exception:
    status('failed')
    raise
finally:
    # 新增：冒烟结束后立即归还预留，异常退出时由目录锁兜底。
    (run/'.api-gpu-reservation.json').unlink(missing_ok=True)
"""

# 新增：为后台任务保存可恢复的启动信息。
from .run_control import LAUNCH

from .gpu_reservations import GPU_RESERVATIONS  # 新增：在 S0 目录锁内接手预留。

START_S0 = LAUNCH + GPU_RESERVATIONS + r"""
import fcntl
import json
import os
import re
import subprocess
import sys
from pathlib import Path

root_arg, run_id, reference_arg, driver_arg, approval = sys.argv[1:]
root = Path(root_arg).resolve()
run = root / run_id
# 修改：只匹配标准任务编号，去掉旧实例的专用例外。
if (not re.fullmatch(r'\d{8}-api-[0-9a-f]{24}', run_id)
        or run.is_symlink() or not (run / 'state.json').is_file()):
    sys.exit(4)

reference = Path(reference_arg).resolve(strict=True)
driver = Path(driver_arg).resolve(strict=True)
if not driver.is_file():
    raise ValueError('PAA driver is missing')
stage = run / 'S0'
status_file = stage / 'api-status.json'
state = json.loads((run / 'state.json').read_text(encoding='utf-8'))

# The worker inherits this lock until exit, including after the SSH call ends.
lock = os.open(stage, os.O_RDONLY)
try:
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        print(json.dumps({'status': 'already_running'}))
    else:
        # 取得阶段锁后核对删除标记。
        if (run / '.api-deleted').exists():
            sys.exit(4)
        if 'S0' in state['stages']:
            print(json.dumps({'status': 'completed'}))
        elif status_file.exists():
            known = json.loads(status_file.read_text(encoding='utf-8'))
            print(json.dumps({'status': 'already_started', 'worker': known}))
        elif any((stage / name).exists() for name in ('freeze.json', 'smoke', 'benchmark-selection.json')):
            print(json.dumps({'status': 'external_evidence'}))
        else:
            # 新增：手动启动或确认较晚时，重新核对原卡组，不能抢走别人的预留。
            with (root/'.submit.lock').open('a') as submit:
                fcntl.flock(submit, fcntl.LOCK_EX)
                site = json.loads((run/'site.json').read_bytes())
                indices = list(map(int, str(site['gpus']).split(',')))
                if reservation_conflict(root, run, indices, site['port']):
                    print(json.dumps(dict(status='conflict', reason='原定 GPU 或端口已被其他任务预留，请稍后重试')))
                    sys.exit()
                # 修改：所有标准任务均需预留设备。
                reserve_gpus(run, indices, site['port'], s0_locked=True)
                temporary = status_file.with_suffix('.tmp')
                temporary.write_text(json.dumps({'status': 'queued', 'step': 'validate_reference'}), encoding='utf-8')
                temporary.replace(status_file)
            try:
                with (stage / 'api-worker.log').open('x') as log:
                    launch_stage('S0',
                        [sys.executable, '-u', '-c', WORKER, str(run), str(reference),
                         str(driver), approval],
                        cwd=driver.parent.parent, stdin=subprocess.DEVNULL,
                        stdout=log, stderr=subprocess.STDOUT, start_new_session=True,
                        pass_fds=(lock,),
                    )
            except Exception:
                (run/'.api-gpu-reservation.json').unlink(missing_ok=True)  # 新增：启动失败立即释放。
                temporary.write_text(json.dumps({'status': 'failed', 'step': 'start_worker'}), encoding='utf-8')
                temporary.replace(status_file)
                raise
            print(json.dumps({'status': 'queued'}))
finally:
    os.close(lock)
"""

