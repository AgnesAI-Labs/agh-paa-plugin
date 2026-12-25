"""新增：登记 S3 前的真实层开发测试。仅反馈可修复的代码失败，不重试正式实验。"""
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import time

from .dev_candidate import evidence, read, sha, require, dump
from .development import development_dir, enabled, guarded, progress, work, note, run_child, ATTEMPTS
from .dev_s4 import DEV_CHECKS, DEV_WORKER
from .opencode_stage import StageReviewError
from .task_execution import claim

# 修改：只延长单次 GPU 开发微基准的时限，补采和正式实验沿用各自规则。
PROBE_TIMEOUT_SECONDS = 30 * 60


def probe_feedback(result, tail):
    """新增：从实测文件提取失败形状和误差，不把原始日志或主机路径交给开发会话。"""
    if result.is_file():
        data = read(result)
        reference, switch = data.get('reference',{}), data.get('switch_off',{})
        if reference.get('passed') is False or switch.get('passed') is False:
            details = []
            for row in data.get('rows',[]):
                ref = row.get('numerical',{}).get('eager',{}).get('reference',{})
                if ref.get('passed') is False:
                    details.append(f"M={row['M']} 原版 {ref.get('err_original')} 补丁 {ref.get('err_candidate')}")
            return note(f"精度失败 M={reference.get('failed_m',[])}，误差倍数上限 {reference.get('err_ratio')}。"
                        f"关开关不一致 M={switch.get('failed_m',[])}。必须修复实现，不能更改参考、基线或验收标准。"
                        + '，'.join(details))
    return note(tail.strip().splitlines()[-1] if tail.strip() else '开发测试退出异常')


def measure(run, driver, site, package, spec, trial):
    """原任务的显卡锁、驱动和门槛，独立记录一次开发测试。结果不能充当正式 S4 证据。"""
    from .run_control import RESUME_GPU_CHECK
    from .gpu_inventory import GPU_DISCOVERY
    ns = dict(Path=Path, json=json, sys=sys, os=os, subprocess=subprocess)
    exec(GPU_DISCOVERY + RESUME_GPU_CHECK + DEV_WORKER, ns)
    ns['check_resume_gpu'](run,driver,read(run/'state.json'))
    env = ns['dev_environment'](site)
    env.update(site.get('remote_env',{}))
    env.update(PAA_DEV_MODEL_DIR=site['stack']['model']['path'],
               PYTHONPATH=os.pathsep.join((str(driver.parent),site['sglang']['pythonpath'])),
               PYTHONDONTWRITEBYTECODE='1')
    for name in ('micro.py','patch.py'):
        shutil.copyfile(package/name,trial/name)
        require(sha(trial/name)==spec['pins'][spec['study']+'/'+name], '开发测试脚本指纹变化')
    result = trial/'probe.json'
    command = [sys.executable,str(driver.with_name('gpu_lock.py')),'run','--gpus',str(site['gpus']),
               '--no-wait','--',site['python'],str(trial/'micro.py'),str(result),
               '--scanner',str(driver.with_name('shape_scan.py')),'--m-values',*map(str,spec['m_values']),
               '--ref-err-ratio',str(site['gates']['ref_err_ratio']),'--rounds','1','--reps','1','--warmup','1']
    with (trial/'probe.log').open('xb') as output:
        try:
            process = run_child(command,env=env,cwd=trial,stdout=output,stderr=output,timeout=PROBE_TIMEOUT_SECONDS)
        except subprocess.TimeoutExpired as exc:
            # 修改：超时保留同一候选和日志，续跑时重新复核并测试。
            raise StageReviewError(f'GPU 开发测试超过 {PROBE_TIMEOUT_SECONDS // 60} 分钟，'
                                   '已停止并保留候选和日志，继续运行可复核并重测该候选') from exc
    if process.returncode:
        tail = (trial/'probe.log').read_text(errors='replace')[-2500:]
        if ('out of memory' in tail.lower() or 'busy' in tail.lower() or 'locked' in tail.lower()
                or process.returncode < 0):
            raise StageReviewError('开发测试资源不足或外部中断，保留现场')
        if not result.exists() and not any(k in tail for k in ('patch.py','micro.py')):
            raise StageReviewError('开发测试未正常启动，检查设备和驱动日志')
        return probe_feedback(result,tail)
    ns.update(driver=driver,cand=trial,N=spec['n'],K=spec['k'],M_VALUES=spec['m_values'],sha=sha,read=read)
    ns['validate_dev_micro'](site,result)
    return None


def check_or_repair(run_id, selected):
    if not enabled():
        raise StageReviewError('当前环境未启用同机开发验证')
    run, folder = development_dir(run_id)
    cid = selected['id']
    with claim('dev:'+run_id) as acquired:
        if not acquired:
            raise StageReviewError('已有开发测试进行中')
        with guarded(run):
            site, _, _, fingerprint = evidence(run)
            record = read(folder/'progress.json')
            require(cid == record['candidate'], '待测版本与开发记录不符')
            require(not (run/'S3/agent-candidate-review.json').exists(), '已有审核记录，停止重复试验')
            package = run/'S3/candidates'/cid
            manifest = package/'manifest.json'
            spec = read(manifest)
            ns = {}
            exec(DEV_CHECKS,ns)
            # 新增：复核完成至占卡之前，知识库来源仍须一致。
            ns['verify_kb_source'](run,Path(os.environ['PAA_DRIVER']),spec)
            ns['verify_dev_pool'](run,cid,spec)
            require(sha(manifest)==selected['manifest_sha256'] and spec['pins']==selected['pins'],
                    '复核后开发包已变化')
            attempt = record['attempt']
            require(type(attempt) is int and 1 <= attempt <= ATTEMPTS, '开发轮次不符')
            trial = folder/('probe-'+str(time.time_ns()))
            trial.mkdir()
            progress(run,'running','check',attempt,'已通过候选复核，正在做独立微基准',cid,record['files'])
        failure = measure(run,Path(os.environ['PAA_DRIVER']).resolve(),site,package,spec,trial)
        with guarded(run):
            require(evidence(run)[-1] == fingerprint and sha(manifest)==selected['manifest_sha256'],
                    '开发测试期间输入发生变化')
            ns['verify_dev_pool'](run,cid,spec)
            if not failure:
                return True
            dump(trial/'knowledge-draft.json',dict(result='probe_failed',candidate=cid,reason=note(failure)))
            if attempt >= ATTEMPTS:
                # 新增：失败的末版也归档，点继续不能反复上卡测试这份失败代码。
                if read(run/'state.json').get('candidate_policy') == 'research_only':
                    package.rename(trial/'rejected')
                progress(run,'held','hold',attempt,'开发测试失败，达到修复上限',cid,record['files'])
                raise StageReviewError('已达开发修复上限，未登记 S3，保留本轮失败证据')
            # 保留失败版本供对照和修复，绝不改写已登记候选。
            require(not (run/'S3/agent-candidate-review.json').exists(), '已存在审核记录')
            originals = [f.parent.parent for f in folder.glob('[0-9]*/[0-9]/package/manifest.json')
                         if sha(f)==selected['manifest_sha256']]
            require(originals, '缺少原始开发草稿，不能自动修复')
            package.rename(trial/'rejected')
        work(run,folder,previous=(originals[-1],failure,attempt))
        return False
