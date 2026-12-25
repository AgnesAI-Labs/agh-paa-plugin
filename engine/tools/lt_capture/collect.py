"""新增：只对已完成 S2、未登记 S3 的单卡原版任务执行一次独立追踪。"""
import argparse
from contextlib import ExitStack
import fcntl
import math
from pathlib import Path
import subprocess
import sys
import tempfile
from types import SimpleNamespace

HERE = Path(__file__).resolve().parent
BIN = HERE.parents[1] / 'drivers/source-override-code/bin'
sys.path.insert(0, str(BIN))
import attribute
import drive
import gpu_lock
# 修改：命令行和离线测试共用同一诊断实现。
if __package__:
    from . import demand, research  # 新增：按本轮 S2 行号核对回放需求。
    from .analyze import analyze
else:
    import demand
    import research
    from analyze import analyze

LABEL = 'LT_LAYER_NSYS'
DEMAND_LABEL = 'DEMAND_NSYS'  # 新增：按需回放独立存档，不混入 LT 标记。


def check_authorization(run, state, site, *, on_demand=False):
    # 新增：只认创建本次实验时保存的授权，不能借用另一个阶段的启动确认。
    if state.get('candidate_policy') != 'research_only' or state.get('auto_capture') is not True:
        raise ValueError('本次实验未授权自动补采')
    # 新增：历史的一次 LT 授权不能用来发起按需回放。
    if on_demand:
        if not demand.authorized(state):
            raise ValueError('本次实验未授权按需补采')
        candidates = run/'S3/candidates'
        if (state.get('cands') or candidates.is_symlink()
                or (candidates.exists() and (not candidates.is_dir() or any(candidates.iterdir())))):
            raise ValueError('已有候选，不允许再次启动原版按需回放')
    if any((run/name).exists() or (run/name).is_symlink() for name in (
            '.api-pause.json', '.api-deleted', '.api-job.json', 'launch-confirmation.json')):
        raise ValueError('任务已暂停、已删除、仍有阶段进程或已有待用启动确认')
    if (state.get('current_cand') or state.get('baseline') or state['site'] != str(run/'site.json')
            or drive.sha(run/'site.json') != state['site_sha256']):
        raise ValueError('补采只允许本次冻结的原版站点')
    model = site['stack']['model']
    config = Path(model['path'])/'config.json'
    expected = state['model_config_sha256']
    if (config.is_symlink() or drive.sha(config) != expected
            or model.get('config_sha256', expected) != expected):
        raise ValueError('补采前模型配置发生变化')


def prepare(run, *, automatic=False, demand_lines=None):
    p = drive.plan(SimpleNamespace(run=run, stage='diagnose', candidate=None))
    # 修改：新任务只允许以独立诊断模式补采。
    on_demand = demand_lines is not None
    if on_demand and not automatic:
        raise ValueError('--demand-lines 只能配合 --research 使用')
    if automatic:
        check_authorization(run, p['state'], p['site'], on_demand=on_demand)
    elif p['state'].get('candidate_policy') == 'research_only':
        raise ValueError('自主研究任务只能使用 --research 独立补采')
    stages = p['state']['stages']
    dest = run/'S3/lt-capture'
    if on_demand:
        # 新增：同一组行号归入同一目录，失败和成功的现场都不能覆盖。
        if 'S2' not in stages or 'S3' in stages or not str(p['site']['gpus']).isdigit():
            raise ValueError('按需回放仅支持已完成 S2、未登记 S3 的单卡原版任务')
        lines = demand.validate_lines(run,demand_lines)
        # 新增：独立调用采集器也不能通过更换行号组合重复消耗显卡。
        root = run/'S3/demand'
        if root.resolve() != root:
            raise ValueError('按需回放目录不可重定向')
        if root.exists():
            for folder in root.iterdir():
                file = folder/'report.json'
                done = folder/'complete.json'
                if (file.resolve() != file or done.resolve() != done or not file.is_file()
                        or not done.is_file() or drive.load(done).get('report_sha256') != drive.sha(file)):
                    raise ValueError('已有补采未完成或记录损坏，保留现场')
                report = drive.load(file)
                if report['mode'] == 'replay' and set(lines).intersection(report['lines']):
                    raise ValueError('相同热点已经回放，请复用结果或只申请未采行号')
        dest = root/demand.key('replay',lines)
        p['demand_lines'] = lines
    if ('S2' not in stages or 'S3' in stages or p['base'] or (run/'.api-deleted').exists()
            or (run/'S3/agent-candidate-review.json').exists() or dest.resolve() != dest
            or dest.exists() or len(str(p['site']['gpus']).split(',')) != 1):
        raise ValueError('仅支持尚未补采、正在 S3 等待复核的单卡原版任务')
    inputs = drive.load(run/'S3/api-screening/summary.json')['source_sha256']
    for key in ('S2/kernels.csv','S2/breakdown.json'):
        if drive.sha(run/key) != stages['S2']['evidence'][key] or inputs[key] != drive.sha(run/key):
            raise ValueError('S2 证据已变化')
    contract = drive.load(run/'S2/diagnose-frozen.json')
    source = drive.load(run/'sglang-source.json')['state']
    if (not source['clean'] or source != contract['sglang_source']
            or contract['site_sha256'] != inputs['site.json'] or inputs['site.json'] != p['state']['site_sha256']):
        raise ValueError('冻结源码或站点不一致')
    drive.pin_sglang_source(run, p['site'])
    freeze = drive.verify_inputs(p)
    if freeze['workload_sha256'] != drive.sha(run/'S0/workload.json'):
        raise ValueError('冻结请求已变化')
    window = contract['nsys_window_s']
    if len(window) != 2 or not all(math.isfinite(v) for v in window) or not 0 <= window[0] < window[1]:
        raise ValueError('原 S2 采样窗口无效')
    # 修改：自主研究只读取已校验的运算签名数据，不安装或依赖旧候选。
    extra = []
    if on_demand:
        # 新增：通用回放依赖原版批次追踪，不查 LT 签名或安装候选。
        entries = []
        extra = [run/'state.json',run/'S0/workload.json']
    elif automatic:
        if not research.matching_rows(run, p['site']):
            raise ValueError('本轮硬件、模型或 S2 解码热点不适用于此次补采')
        entries = research.signatures()[research.KEY]
    else:
        candidate = run/'S3/candidates/LT_SMALL_DENSE'
        spec = drive.load(candidate/'manifest.json')
        mapping = candidate/'signature-map.json'
        if spec['signature_map'] != str(mapping.relative_to(run)) or drive.sha(mapping) != spec['pins'][spec['signature_map']]:
            raise ValueError('候选签名文件已变化')
        entries = drive.load(mapping)[research.KEY]
        extra = [mapping, candidate/'manifest.json']
    signatures = {tuple(row): i for i, row in enumerate(entries)}
    files = [run/key for key in ('site.json','sglang-source.json','S0/freeze.json','S2/diagnose-frozen.json',
                                 'S2/kernels.csv','S2/breakdown.json','S3/api-screening/summary.json')]
    frozen = {str(f.relative_to(run)):drive.sha(f) for f in files + extra}
    p.update(destination=dest, stage='demand' if on_demand else 'lt-capture',
             sessions=[(DEMAND_LABEL if on_demand else LABEL,'O')], nsys_window_s=window)
    return p, signatures, frozen


def verify_replay(run, folder):
    """新增：回放必须完整执行冻结的请求，且来自本轮未加载候选的 NVTX 会话。"""
    files = ('trace.sqlite','done.json','launch.json','P1.json','trace-start.txt','trace-stop.txt')
    for name in files:
        path = folder/name
        if path.resolve() != path or not path.is_file() or not path.stat().st_size:
            raise ValueError('按需回放记录缺失或被重定向：'+name)
    done = drive.load(folder/'done.json')['files']
    if any(done.get(name) != drive.sha(folder/name) for name in ('P1.json','launch.json')):
        raise ValueError('按需回放日志与会话结束记录不一致')
    launch = drive.load(folder/'launch.json')
    if (launch.get('cand') != [] or launch.get('candidate_sglang_source')
            or launch.get('observers') != ['SCHEME_A_NVTX']
            or launch.get('sglang_source') != drive.load(run/'sglang-source.json')['state']):
        raise ValueError('按需回放必须使用冻结的原版和批次 NVTX')
    requests = drive.load(run/'S0/workload.json')['requests']
    replay = drive.load(folder/'P1.json')
    rows = replay['rows']
    if (replay.get('tag') != DEMAND_LABEL or replay.get('speed') != 1
            or not requests or len(rows) != len(requests)
            or any(not isinstance(row,dict) or row.get('error')
                   or row.get('completion_tokens') != req['output_len']
                   or any(row.get(k) != req[k] for k in ('id','input_len','output_len'))
                   for row,req in zip(rows,requests))):
        raise ValueError('按需回放不完整或与冻结请求不符')


def main():
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument('--run', required=True, type=Path)
    # 新增：研究模式仍须显式指定 --capture 才会实际占卡。
    args.add_argument('--research', action='store_true', help='按本轮授权补采原版，不加载已有补丁')
    # 新增：显式指定本轮解码热点才按需补采，未指定时保持原 LT 流程。
    args.add_argument('--demand-lines',type=int,nargs='+',help='按需回放并分析指定 S2 解码行')
    args.add_argument('--capture', action='store_true', help='消耗本轮启动确认并占用一张卡，默认仅预检')
    a = args.parse_args()
    run = a.run.resolve(strict=True)
    if not __debug__:
        raise ValueError('禁止关闭 Python 断言')
    with ExitStack() as locks:
        # 新增：与暂停、恢复按相同次序取锁，遇到并发操作就停止。
        if a.research:
            control = locks.enter_context((run/'.api-control.lock').open('a'))
            fcntl.flock(control, fcntl.LOCK_EX | fcntl.LOCK_NB)
        locks.enter_context(drive.lock(run))
        p, signatures, frozen = prepare(run, automatic=a.research, demand_lines=a.demand_lines)
        dest = p['destination']
        label = p['sessions'][0][0]
        on_demand = label == DEMAND_LABEL
        print('原版补采', run.name, p['nsys_window_s'], dest, flush=True)
        with tempfile.TemporaryDirectory() as work:
            library = Path(work)/'markers.so'
            if not on_demand:
                subprocess.run(['nvcc','-arch=sm_120','--cudart','shared','-shared','-Xcompiler','-fPIC',
                                str(HERE/'markers.cu'),'-o',str(library)], check=True)
            if not a.capture:
                print('预检成功，未启动 GPU' if on_demand else '预检和编译成功，未启动 GPU')
                return
            confirmation = run/'launch-confirmation.json'
            what = 'S2 demand replay' if on_demand else 'LT layer capture'
            with gpu_lock.hold(p['site']['gpus'], p['site']['port'],
                               dict(what=what,run=str(run),stage='S3'), wait=False):
                # 修改：获得 GPU 及端口后，再为这一次原版回放生成并消费启动确认。
                if a.research:
                    check_authorization(run, drive.load(run/'state.json'), p['site'], on_demand=on_demand)
                    message = 'PAA 依据任务创建时的 auto_capture=true 自动授权，沿用冻结参数补采一次原版投影。'
                    if on_demand:
                        if any(drive.sha(run/key) != digest for key,digest in frozen.items()):
                            raise ValueError('按需回放前冻结输入发生变化')
                        message = f"PAA 依据任务创建时的 auto_capture=true 和 on_demand 授权，原版回放一次，分析 S2 行 {p['demand_lines']}。"
                    subprocess.run([sys.executable, str(BIN/'run.py'), 'launch-confirm', '--run', str(run),
                                    '--choice', 'custom', '--user-response',message],
                                   check=True, timeout=60)
                drive.validate_launch_confirmation(confirmation, p['site'])
                if drive.load(confirmation)['sglang_source'] != drive.load(run/'sglang-source.json')['state']:
                    raise ValueError('启动确认与固定源码不一致')
                dest.mkdir(parents=on_demand)
                drive.contract(p)
                used = drive.consume_launch_confirmation(p)
                if on_demand:
                    for path in (used,dest/'demand-frozen.json'):
                        frozen[str(path.relative_to(run))] = drive.sha(path)
                else:
                    (dest/'markers.so').write_bytes(library.read_bytes())
                rt = drive.runtime(p)
                # 仅这个独立进程从补采入口启动；沿用原驱动的 S0 回放、采样窗口和启停逻辑。
                rt.BIN = HERE
                try:
                    drive.trace(rt,p,label,'O',rt.Workload(run/'S0/workload.json'))
                finally:
                    rt.stop()
        folder = dest/label
        if on_demand:
            # 新增：只在核对完整回放和冻结输入后交给按需分析，任何异常均保留现场。
            check_authorization(run,drive.load(run/'state.json'),p['site'],on_demand=True)
            drive.pin_sglang_source(run,p['site'])
            drive.verify_inputs(p)
            if any(drive.sha(run/key) != digest for key,digest in frozen.items()):
                raise ValueError('补采期间冻结输入发生变化')
            verify_replay(run,folder)
            demand.finish_replay(run,p['demand_lines'],dest,used)
            print('按需回放完成',dest)
            return
        replay = drive.load(folder/'P1.json')['rows']
        if not replay or any(row.get('error') or row.get('completion_tokens') != row['output_len'] for row in replay):
            raise ValueError('补采请求报错或长度异常，不提交复核')
        stats = analyze(folder, signatures, attribute)
        drive.verify_inputs(p)
        if any(drive.sha(run/key) != digest for key,digest in frozen.items()):
            raise ValueError('补采期间冻结输入发生变化')
        files = [folder/name for name in ('trace.sqlite','launch.json','done.json','P1.json')]
        files.extend(sorted(folder.glob('layers-*.jsonl')))
        files.extend([dest/'lt-capture-frozen.json',dest/'markers.so'])
        # 新增：将自动授权的启动依据一并交给复核。
        if a.research:
            files.append(used)
        report = dict(run=run.name, inputs=frozen, window=p['nsys_window_s'], stats=stats,
                      artifacts={str(f.relative_to(dest)):attribute.sha(f) for f in files},
                      scripts={f.name:drive.sha(f) for f in HERE.iterdir() if f.suffix in ('.py','.cu')})
        if a.research:
            report['signature_sha256'] = research.SIGNATURE_SHA256
        drive.put(dest/'report.json', report)
        drive.put(dest/'complete.json', dict(report_sha256=drive.sha(dest/'report.json')))
        print('补采完成',dest/'report.json', '可归属的补采 GPU 时间占比',stats['confirmed_ns']/stats['total_ns'])


if __name__ == '__main__':
    main()
