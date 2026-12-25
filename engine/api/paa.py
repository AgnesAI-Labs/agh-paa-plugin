"""Create PAA runs and read their status and evidence."""
from __future__ import annotations

import asyncio
import base64  # 新增：跨主机传递已核验的运行时补丁 ZIP。
import hashlib
import json
import os
import re
import shlex
import subprocess
import sys
import uuid
from pathlib import Path, PurePosixPath
from typing import Annotated, Literal

from fastapi import APIRouter, Header, HTTPException, Query, Request, Response
from fastapi.responses import PlainTextResponse, StreamingResponse
from pydantic import BaseModel, ConfigDict, Field

from .schemas import CaptureRequest  # 新增：与任务入口共用补采授权校验。
from .paa_delete import DELETE_RUN
from .run_control import GUARD, OBSERVE, CONTROL  # 新增：全阶段任务控制
from .paa_s0 import S0_WORKER, START_S0
from .model_check import MODEL_CHECK, MODEL_REFERENCE  # 新增：接口与主机共用路径规则。
from .gpu_reservations import GPU_RESERVATIONS  # 新增：提交和查询共用启动预留。
from .paa_s1 import S1_HOST, S1_WORKER
from .paa_s2 import S2_WORKER, START_S2
from .paa_s3 import S3_HOST, S3_PROGRESS
from .paa_s4 import S4_PROGRESS, S4_WORKER, START_S4
from .paa_s5 import S5_PROGRESS
from .paa_s5_api import S5_API_HOST, S5_API_PROGRESS, S5_API_WORKER
from .paa_s67 import S67_PROGRESS, S6_WORKER, S7_HOST, START_S6

router = APIRouter(prefix="/v1/paa/runs", tags=["PAA"])

# 读取实验时只返回经过筛选的状态和测量数据。
READ_SNAPSHOT = OBSERVE + S3_PROGRESS + S5_PROGRESS + S4_PROGRESS + S5_API_PROGRESS + S67_PROGRESS + r"""
import hashlib
import json
import re
import sys
import time
from pathlib import Path
from statistics import mean

def s0_progress(run, read, completed):
    stage = run / 'S0'
    evidence = {
        'benchmark_selected': (stage / 'benchmark-selection.json').is_file(),
        'inputs_frozen': (stage / 'freeze.json').is_file(),
        'smoke_recorded': (stage / 'smoke.json').is_file(),
    }
    worker_file = stage / 'api-status.json'
    worker = read('S0/api-status.json') if worker_file.is_file() else None
    if completed:
        status, action = 'completed', None
    elif worker and worker['status'] in ('queued', 'running', 'failed'):
        status, action = worker['status'], None
    elif evidence['smoke_recorded']:
        status, action = 'needs_human', 'review_s0_smoke'
    else:
        status, action = 'needs_human', 'confirm_s0_protocol'
    return dict(status=status, required_action=action, evidence=evidence,
                worker_step=worker['step'] if worker else None)


# 修改：S1、S5、S6 共用本轮启动记录计时，重跑时使用新记录。
def round_timing(directory, number):
    import os
    try:
        with (directory / 'launch.json').open('rb') as handle:
            started = os.fstat(handle.fileno()).st_mtime
            startup = json.load(handle).get('startup_s', 0)
        if not (directory / 'done.json').exists() and isinstance(startup, (int, float)):
            return dict(current_round=number,
                        round_elapsed_minutes=max(0, int((time.time() - started + startup) // 60)))
    except (OSError, ValueError, TypeError, AttributeError, OverflowError):
        pass  # 记录写入中，等待下次刷新。
    return {}


def s1_progress(run, read, completed):
    stage = run / 'S1'
    performance_ready = (stage / 'aa.json').is_file()
    quality_ready = (stage / 'quality_aa.json').is_file()
    review_file = stage / 'review.json'
    decision = read('S1/review.json')['decision'] if review_file.is_file() else None
    worker_file = stage / 'api-status.json'
    worker = read('S1/api-status.json') if worker_file.is_file() else None
    rounds_completed = sum((stage / f'AA{index}/done.json').is_file() for index in range(4))
    active_logs = stage.glob('AA*/server.log')
    running_externally = any(time.time() - log.stat().st_mtime < 120 for log in active_logs)
    action = None
    if completed:
        status = 'completed'
    elif decision == 'continue':
        status, action = 'needs_human', 'finalize_baseline_review'
    elif decision is not None:
        status = 'stopped' if decision == 'stop' else 'needs_human'
        action = 'reconfigure_baseline' if decision == 'reconfigure' else None
    elif performance_ready and quality_ready:
        status, action = 'needs_human', 'accept_baseline'
    else:
        status = worker['status'] if worker else 'running' if running_externally else 'pending'
    timing = {}
    if status == 'running' and rounds_completed < 4 and not performance_ready:
        timing = round_timing(stage / f'AA{rounds_completed}', rounds_completed + 1)
    return dict(status=status, required_action=action, performance_ready=performance_ready,
                quality_ready=quality_ready, review_decision=decision,
                worker_step=worker['step'] if worker else 'aa' if running_externally else None,
                rounds_completed=rounds_completed, **timing)


def s2_progress(run, read, completed):
    stage = run / 'S2'
    worker = read('S2/api-status.json') if (stage / 'api-status.json').is_file() else None
    profile_ready = (stage / 'breakdown.json').is_file() and (stage / 'kernels.csv').is_file()
    evidence = dict(trace_recorded=(stage / 'DIAG_NSYS' / 'trace.sqlite').is_file(),
                    batch_log_recorded=(stage / 'DIAG_BLOG' / 'done.json').is_file(),
                    profile_ready=profile_ready)
    action = None
    if completed:
        status = 'completed'
    elif worker:
        status = worker['status']
    elif stage.is_dir() and any(stage.iterdir()):
        status, action = 'needs_human', 'review_s2_evidence'
    else:
        status = 'pending'
    return dict(status=status, required_action=action, evidence=evidence,
                worker_step=worker['step'] if worker else None)


def snapshot(run, report):
    run = run.resolve()

    def read(relative, *, raw=False):
        path = (run / relative).resolve()
        if not path.is_relative_to(run):
            raise ValueError('Evidence must be inside the run')
        data = path.read_bytes()
        # 校验值和报告指标取自同一次读取。
        return data if raw else json.loads(data)

    state = read('state.json')
    site = read('site.json')
    global_order = ('S2', 'S3', 'S0', 'S1') if state.get('profile') and not state.get('history') else ('S0', 'S1', 'S2', 'S3')
    completed = [stage for stage in global_order if stage in state['stages']]
    next_stage = next((stage for stage in global_order if stage not in completed), None)
    candidate_id = state.get('current_cand')
    if next_stage is None and candidate_id is None:
        # S7 登记会清空当前候选，详情仍要能显示已结束的报告。
        candidate_id = latest_report_candidate(state)
    candidate = state['cands'].get(candidate_id, {})
    candidate_stages = candidate.get('stages', {})
    completed.extend(stage for stage in ('S4', 'S5', 'S6', 'S7') if stage in candidate_stages)
    result = None
    action = None
    status = 'pending'
    aa_file = run / 'S1/aa.json'
    s0 = None
    s5 = None
    s6 = None
    if next_stage == 'S0' or 'S0' in completed:
        # 状态随 PAA 证据更新，可通过原有详情和 SSE 查看。
        s0 = s0_progress(run, read, 'S0' in completed)
    # 用真实产物区分 S1 正在测量、待验收和已登记。
    s1 = s1_progress(run, read, 'S1' in completed) if next_stage == 'S1' or 'S1' in completed else None
    # S2 依据真实工作进程和采集证据报告进度。
    s2 = s2_progress(run, read, 'S2' in completed) if next_stage == 'S2' or 'S2' in completed else None
    # 修改：S3 进度按本轮记录的研究策略展示。
    s3 = s3_progress(run, 'S3' in completed, state) if next_stage == 'S3' or 'S3' in completed else None
    s4 = s4_progress(run, read, site, state) if 'S3' in completed else None
    if next_stage == 'S0':
        status, action = s0['status'], s0['required_action']
    elif next_stage == 'S1':
        status, action = s1['status'], s1['required_action']
    elif next_stage == 'S2':
        status, action = s2['status'], s2['required_action']
    elif next_stage == 'S3':
        # 区分未筛选、待复核和待登记。
        status, action = s3['status'], s3['required_action']
    elif next_stage is None and not candidate_id:
        status, action = 'needs_human', 'choose_candidate'
        if s4 and s4['eligible_candidate']:
            # 正式 S3 已列出受支持的候选，允许用户明确启动。
            next_stage = 'S4'
            status = s4['status']
            action = 'choose_candidate' if status == 'pending' else None
    elif next_stage is None:
        remaining = ('S4', 'S5', 'S7') if candidate_stages.get('S5', {}).get('verdict') == 'fail' else ('S4', 'S5', 'S6', 'S7')
        next_stage = next((stage for stage in remaining if stage not in candidate_stages), None)
        if next_stage == 'S4' and s4 and s4['eligible_candidate']:
            status = s4['status']
        elif next_stage == 'S5':
            # API 发起的 S5 额外跟踪追踪材料和人工核对。
            s5 = s5_api_progress(run, read, s5_progress(run, read, site, candidate_id), candidate_id)
            status, action = s5['status'], s5['required_action']
            # 新增：只给正在对比的原版或补丁版计时，排队和机制核对不计时。
            if status == 'running' and s5['worker_step'] == 'ab' and s5['current_session']:
                directory = run / 'cand' / candidate_id / 'S5' / s5['current_session']
                s5.update(round_timing(directory, s5['completed_sessions'] + 1))
        elif next_stage == 'S6':
            # 显示封存集轮数和已完成轮数。
            s6 = s6_progress(run, read, site, candidate_id)
            status = s6['status']
        elif next_stage is None:
            status, result = 'candidate_closed', candidate.get('result')

    response = {
        'run_id': run.name,
        'name': state['name'],
        'source': 'paa',
        'model': site['stack']['model']['name'],
        'status': status,
        'completed_stages': completed,
        'next_stage': next_stage,
        'required_action': action,
        'candidate': candidate_id,
        'candidate_result': result,
        # 新增：从任务记录读取创建时的策略和授权，历史任务不补授权。
        'candidate_policy': state.get('candidate_policy'),
        'auto_capture': state.get('auto_capture') is True,
        **({'capture_policy': state['capture_policy']} if 'capture_policy' in state else {}),
        'task_managed': bool(state.get('task_owner')),  # 新增：只显示所属入口，不公开内部编号。
        'updated_at': state.get('updated'),
        's0': s0,
        's1': s1,
    }

    if s2 is not None:
        response['s2'] = s2
    if s5 is not None:
        response['s5'] = s5
    if s6 is not None:
        response['s6'] = s6
    delivery = s7_delivery(candidate_stages)
    if delivery is not None:
        # 只使用本轮 S4 登记且未被改写的源码记录，路径不参与补丁匹配。
        # 修改：交付按候选编号、S4 证据、基础版本和真实补丁指纹隔离。
        # 新增：开发候选仅使用当前实验的独立运行时包。列表和报告不传输包内容。
        if candidate_id and candidate_id.startswith('DEV_'):
            delivery['kind'] = 'runtime_patch'
            if 'S7' in candidate_stages:
                try:
                    delivery, archive = dev_delivery(run, state, candidate_id)
                    if archive and mode == 'runtime_patch':
                        import base64
                        response['_runtime_archive'] = base64.b64encode(archive).decode('ascii')
                except (OSError, ValueError, KeyError, TypeError, AttributeError):
                    delivery['reason'] = '本轮运行时补丁或登记证据未通过校验'
        elif delivery['status'] == 'awaiting_build' and result == 'pass' and candidate_id:
            name = f'cand/{candidate_id}/sglang-source.json'
            digest = candidate_stages.get('S4', {}).get('evidence', {}).get(name)
            try:
                raw = read(name, raw=True) if digest else None
                if digest and hashlib.sha256(raw).hexdigest() == digest:
                    source = json.loads(raw)['state']
                    base = read('sglang-source.json')['state']
                    if (base['clean'] is True and base['commit'] == source['commit']
                            and source['merge_in_progress'] is False):
                        response['_patch_source'] = [base['commit'], source['dirty_sha256']]
                elif not digest and candidate_id != 'LT_SMALL_DENSE':
                    # 原生运行时补丁必须有 S4 实际登记的实现和候选清单。
                    proof = candidate_stages['S4']['evidence']
                    manifest = f'S3/candidates/{candidate_id}/manifest.json'
                    patch = f'cand/{candidate_id}/patch.py'
                    base = read('sglang-source.json')['state']
                    if base['clean'] is True and all(hashlib.sha256(read(f,raw=True)).hexdigest()==proof[f]
                                                     for f in (manifest,patch)):
                        response['_patch_source'] = [base['commit'],proof[manifest]]
                        response['_patch_impl'] = proof[patch]
            except (OSError, ValueError, KeyError, TypeError):
                pass  # 缺失或损坏时保留报告，不开放下载。
        response['delivery'] = delivery
    if s3 is not None:
        response['s3'] = s3
    if s4 is not None:
        response['s4'] = s4

    if report:
        response['evidence'] = {}
        if candidate_id and 'S6' in candidate_stages:
            response['evidence']['s6_quality'] = s6_evidence(run, read, candidate_id)
        if candidate_id and 'S7' in candidate_stages:
            text = sealed_s7_report(read, candidate_id, candidate_stages)
            if text is not None:
                response['evidence']['s7_report'] = text
        s5_directory = (run / 'S5-api' / candidate_id
                        if candidate_id and (run / 'S3/candidates' / candidate_id / 'manifest.json').is_file()
                        else run / 'S5-api')
        if candidate_id and (s5_directory / 'status.json').is_file():
            prefix = f'cand/{candidate_id}/S5/statistics.json'
            if (run / prefix).is_file():
                statistics = read(prefix)
                response['evidence']['s5_performance'] = {
                    'verdict': statistics['overall'],
                    'metrics': statistics['results'],
                }
            for key, filename in (('s5_stress', 'p2-stress.json'),
                                  ('s5_mechanism', 'mechanism-summary.json')):
                path = str((s5_directory / filename).relative_to(run))
                if (run / path).is_file():
                    response['evidence'][key] = read(path)
        if s3 and s3['screening_ready']:
            # 修改：报告只返回性能统计和公开参考。
            response['evidence']['s3_screening'] = public_screening(read('S3/api-screening/summary.json'))
        if s0 and s0['evidence']['smoke_recorded']:
            response['evidence']['s0_smoke'] = read('S0/smoke.json')
        if aa_file.is_file():
            aa_bytes = read('S1/aa.json', raw=True)
            aa = json.loads(aa_bytes)
            response['evidence']['baseline_performance'] = {
                'aa_sha256': hashlib.sha256(aa_bytes).hexdigest(),
                'ab_pairs': aa['N'],
                'noise_log_sd': aa['s_gate'],
                'noise_gate_pass': not aa['abort'],
                'human_accepted': 'S1' in state['stages'],
                'phases': {
                    phase: {
                        'rounds': len(data['metrics']),
                        'errors': sum(data['errors']),
                        'mean_e2e_s': mean(row['e2e_mean'] for row in data['metrics']),
                        'mean_ttft_p50_s': mean(row['ttft_p50'] for row in data['metrics']),
                        'mean_ttft_p95_s': mean(row['ttft_p95'] for row in data['metrics']),
                        'mean_tpot_tokw_s': mean(row['tpot_tokw'] for row in data['metrics']),
                    } for phase, data in aa['phases'].items()
                },
            }
        if (run / 'S1/quality_aa.json').is_file():
            quality = read('S1/quality_aa.json')
            response['evidence']['baseline_quality'] = {
                'questions': quality['questions'],
                'rounds': {label: quality['per_run'][label] for label in quality['base']},
            }
        if (run / 'S2/breakdown.json').is_file():
            profile = read('S2/breakdown.json')
            response['evidence']['profiling'] = {
                field: profile[field] for field in (
                    'coverage_pct', 'coverage_pass', 'total_gpu_ms', 'by_category'
                )
            }
    return response

existing, managed, run_id, mode, limit = sys.argv[1:]
root = Path(managed).resolve() if managed else None
# 修改：只匹配标准任务编号，去掉旧实例的专用例外。
managed_id = re.compile(r'\d{8}-api-[0-9a-f]{24}')


def visible_managed(path):
    # 删除标记仅控制 API 可见性，实验文件留在原处。
    return (managed_id.fullmatch(path.name) and not path.is_symlink()
            and (path / 'state.json').is_file() and not (path / '.api-deleted').exists())


if run_id:
    path = root / run_id
    if not visible_managed(path):
        sys.exit(4)
    paths = [(path, bool(managed_id.fullmatch(path.name)))] 
else:
    paths = []
    if existing:
        path = Path(existing)
        # 修改：配置路径同样遵守软删除标记。
        if (path / '.api-deleted').exists():
            pass
        elif (path / 'state.json').is_file():
            paths.append((path, False))
        elif not managed:
            sys.exit(4)
    if root is not None and root.is_dir():
        recent = sorted(root.iterdir(), key=lambda path: path.name, reverse=True)
        paths.extend((path, bool(managed_id.fullmatch(path.name))) for path in recent if visible_managed(path))
    # 修改：同一实际目录只保留一项；重复时保留可管理的记录。
    unique_paths = {}
    for path, is_managed in paths:
        key = path.resolve()
        if key not in unique_paths or is_managed:
            unique_paths[key] = (path, is_managed)
    # 修改：去重后再限制数量，避免重复项占用列表名额。
    paths = list(unique_paths.values())[:int(limit)]

# 修改：单个损坏实验不会阻断其他实验；明确显示读取失败。
results = []
for path, is_managed in paths:
    try:
        item = dict(snapshot(path, mode == 'report'), managed=is_managed)
        # 新增：手动暂停优先于原阶段显示，保留原始进度。
        if is_managed:
            control_status(path,item)
        json.dumps(item, allow_nan=False)
    # 修改：JSON 结构错误也只影响当前这一条实验。
    except (OSError, ValueError, KeyError, TypeError, IndexError, AttributeError) as error:
        item = dict(run_id=path.name, source='paa', model='实验记录读取失败',
                    status='failed', next_stage=None, required_action=None,
                    completed_stages=[], managed=is_managed,
                    reason='实验文件无法读取，请核对该实验记录',
                    read_error=type(error).__name__, evidence={})
    results.append(item)
print(json.dumps(results, ensure_ascii=True, allow_nan=False))
"""

# 持锁执行 PAA 的官方创建命令，同一幂等键只产生一个 run。
CREATE_RUN = MODEL_CHECK + GPU_RESERVATIONS + r"""
import fcntl
import json
import subprocess
import sys
from pathlib import Path

# 修改：接收请求并验证模板，不改动模板或冻结配置。
# 修改：调度归属随创建命令单独传入，不能混入模型和显卡参数。
root_arg, driver_arg, template_arg, name, *owner_args, request_arg = sys.argv[1:]
owner, = owner_args or [None]
requested = json.loads(request_arg)
# 新增：补采必须明确授权。策略由程序固定，不能通过请求切回预置补丁。
auto_capture = requested.pop('auto_capture', False)
if type(auto_capture) is not bool:
    raise ValueError('auto_capture 必须是布尔值')
# 新增：主机再次校验，新策略须单独提交，不把旧授权升级为多次补采。
capture_policy = requested.pop('capture_policy', None)
if capture_policy is not None and (capture_policy != 'on_demand' or auto_capture is not True):
    raise ValueError('按需补采需要同时提交 auto_capture=true 和 capture_policy=on_demand')
capture_fields = {'capture_policy': capture_policy} if capture_policy is not None else {}
root = Path(root_arg).resolve()
driver = Path(driver_arg).resolve(strict=True)
template = Path(template_arg).resolve(strict=True)
site = json.loads(template.read_text(encoding='utf-8'))
# 修改：完整路径与原模型标识共用同一个提交入口。
leaf = model_leaf(requested.get('model'))
target = requested_directory(site, requested['model']) if 'path' in site['stack']['model'] else None
if target is None and requested['model'].startswith('/'):
    print(json.dumps(dict(preflight_error='服务器模板未配置模型目录')))
    sys.exit(0)
if (requested != dict(model=requested['model'], objective='tpot',
                      gpu_num=requested.get('gpu_num'), base_image='sglang:baseline')
        or ('path' not in site['stack']['model'] and site['stack']['model']['name'] != leaf)
        or 'tpot_tokw' not in [metric for _, metric in site['gates']['primary']]):
    raise ValueError('Site does not match the requested model and objective')
# 修改：接受正整数，实际数量交给 select_gpu 检查。
if type(requested.get('gpu_num')) is not int or requested['gpu_num'] < 1:
    raise ValueError('GPU 卡数必须是大于 0 的整数')
gpus = [value.strip() for value in str(site['gpus']).split(',') if value.strip()]
args = site['server']['args']
tp = int(args[args.index('--tp-size') + 1]) if '--tp-size' in args else 1
if len(gpus) != tp:
    raise ValueError('Site GPU count does not match the request')

root.mkdir(mode=0o700, parents=True, exist_ok=True)
with (root / '.submit.lock').open('a') as lock:
    fcntl.flock(lock, fcntl.LOCK_EX)
    existing = next((path for path in root.glob('*-' + name)
                     if not path.is_symlink() and (path / 'state.json').is_file()), None)
    if existing is not None:
        # 旧幂等键仍绑定原任务，重试不会恢复已删除的任务。
        if (existing / '.api-deleted').exists():
            sys.exit(4)
        # 新增：同一幂等键不能把另一模型或卡数的任务返回给用户。
        prior = json.loads((existing/'site.json').read_bytes())
        # 新增：相同名称在不同目录下是不同模型，不能返回另一目录的旧任务。
        previous = prior['stack']['model']
        if (previous['name'] != leaf or previous.get('path') != (str(target) if target else None)
                or len(str(prior['gpus']).split(',')) != requested['gpu_num']):
            print(json.dumps(dict(preflight_error='该提交编号已用于不同的模型或卡数')))
            sys.exit(0)
        # 新增：重复提交不允许改变授权，也不改写历史任务的候选策略。
        recorded = json.loads((existing/'state.json').read_bytes())
        if recorded.get('candidate_policy') == 'research_only' and recorded.get('task_owner') != owner:
            print(json.dumps(dict(preflight_error='该提交编号已由另一任务入口使用')))
            sys.exit(0)
        # 修改：同一个提交编号不可扩大或缩减原有授权。
        if (recorded.get('auto_capture', False) is not auto_capture
                or recorded.get('capture_policy') != capture_policy):
            print(json.dumps(dict(preflight_error='该提交编号已用于不同的自动补采授权')))
            sys.exit(0)
        print(json.dumps(dict(run_id=existing.name, created=False,
                              candidate_policy=recorded.get('candidate_policy'), auto_capture=auto_capture, **capture_fields)))
    else:
        # 只对真正的新建做检查；重复提交仍返回原实验。
        try:
            # 修改：重新读取用户选定的模型，原模板和旧任务不变。
            if requested['model'].startswith('/') or leaf != site['stack']['model']['name']:
                site = model_site(site,requested['model'],requested['gpu_num'])
            _, weight_bytes = require_model(site)
            # 新增：同名预置模型的原模板可能没有指纹，单独保存，不能改写冻结模板。
            model = site['stack']['model']
            if 'path' in model:
                directory = Path(model['path'])
                info = model_info(directory)
                if model.get('config_sha256', info['config_sha256']) != info['config_sha256']:
                    raise ValueError('模型配置已变化')
                validate_protocol(site,directory,info,requested['gpu_num'])
            # 修改：在提交锁内按最新占用和权重大小重新选卡。
            gpu = select_gpu(site, driver, requested['gpu_num'], weight_bytes, pending_gpus(root))
        except (ValueError,OSError,KeyError,TypeError,AttributeError) as error:
            print(json.dumps(dict(preflight_error=str(error))))
            sys.exit(0)
        # 持锁生成本次配置；模型启动参数和可见卡数保持一致。
        # 修改：由服务端写入刚核对过的硬件信息。
        configured = allocated_site(site, gpu['gpu_indices'], gpu['port'], gpu['gpu_profile'])
        config_dir = root / '.submitted-sites'
        config_dir.mkdir(exist_ok=True)
        config_file = config_dir / (name + '.json')
        config_file.write_text(json.dumps(configured), encoding='utf-8')
        created = subprocess.run(
            [sys.executable, str(driver), 'new', '--site', str(config_file),
             '--name', name, '--root', str(root)],
            cwd=driver.parent.parent, capture_output=True, text=True, check=True, timeout=8,
        )
        run = Path(created.stdout.strip()).resolve()
        if run.parent != root or not (run / 'state.json').is_file():
            raise ValueError('PAA did not return a new run under the configured root')
        state_file = run / 'state.json'
        state = json.loads(state_file.read_bytes())
        state['site_source'] = str(template)  # S0 用原模板核对分卡差异。
        # 新增：两个入口的新任务均自主开发，续跑沿用本轮授权和模型指纹。
        state['candidate_policy'] = 'research_only'
        state['auto_capture'] = auto_capture
        state.update(capture_fields)  # 新增：仅保存本次明确提交的补采策略。
        if owner:
            state['task_owner'] = owner
        if 'path' in model:
            state['model_config_sha256'] = info['config_sha256']
        state_file.write_text(json.dumps(state), encoding='utf-8')
        # 新增：新任务测量前登记已批准的四项非劣门槛，不改参考模板和旧任务。
        if 'ni' in configured['gates']:
            from datetime import datetime, timezone
            metrics = ['ttft_p50', 'ttft_long_p50', 'itl_p99_med', 'ttft_p95']
            if sorted(row[0] for row in configured['gates']['ni']) != sorted(metrics):
                raise ValueError('Unexpected non-inferiority metrics')
            # 修改：创建时冻结八项共用的两个容错名额，旧任务保留原修订。
            revision = dict(kind='gates_revision', title='八项中最多两项超过 2%，均不得超过 5%',
                            reason='按单侧 95% 上界判断，P1 和 P2 共用两个名额',
                            basis='新任务首次测量前登记，主目标和质量门槛沿用冻结配置',
                            approved=datetime.now(timezone.utc).isoformat(),
                            user_response='用户批准执行八项中最多两项超过 2% 且不超过 5% 的方案', applies_to=str(run),
                            ni_policy={'max_exceptions': 2, 'ceiling_pct': 5},
                            gates={'ni': [[metric, 0.02] for metric in metrics]})
            with (run/'freeze/gates-revision-ni-budget.json').open('x', encoding='utf-8') as output:
                json.dump(revision, output, ensure_ascii=False, indent=2)
        # 新增：持提交锁写入，下一单立即可见。重复提交原任务不延长预留。
        reserve_gpus(run, gpu['gpu_indices'], gpu['port'])
        print(json.dumps(dict(run_id=run.name, created=True,
                              candidate_policy=state['candidate_policy'], auto_capture=auto_capture, **capture_fields)))
"""


API_CREATED_RUN_ID = re.compile(r"\d{8}-api-[0-9a-f]{24}")
# 修改：只匹配标准任务编号，去掉旧实例的专用例外。
MANAGED_RUN_ID = re.compile(r"\d{8}-api-[0-9a-f]{24}")


# 修改：同时接受原模型标识和服务器上的完整目录。
MODEL_ID = re.compile(MODEL_REFERENCE)


class PAARunCreate(CaptureRequest):
    model_config = ConfigDict(extra="forbid")

    model: str = Field(max_length=4095, pattern="^" + MODEL_ID.pattern + "$")  # 修改：允许服务器完整路径。
    objective: Literal["tpot"] = "tpot"
    gpu_num: int = Field(default=1, ge=1, strict=True)  # 修改：用户手填正整数卡数。


class PAAS0Start(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    benchmark: Literal["gsm8k"]
    launch_config: Literal["frozen_site"]
    confirmation: str = Field(min_length=1, max_length=1000)


def _run_paa(script: str, args: list[str], error_detail: str, *, timeout: int = 12):
    # 新增：页面和自动推进器都在同一入口受暂停锁保护。
    if script not in (READ_SNAPSHOT, DELETE_RUN) and not script.endswith(CONTROL) and len(args) >= 3:
        for pos in (1, 2):
            if len(args) > pos and API_CREATED_RUN_ID.fullmatch(args[pos]) and args[pos-1] == os.getenv("PAA_RUNS_ROOT"):
                script = f"_pos={pos+1}\n" + GUARD + script
                break
    target = os.environ.get("PAA_SSH_TARGET")
    if target:
        command = [
            "ssh", "-o", "BatchMode=yes", "-o", "StrictHostKeyChecking=yes",
            "-o", "ConnectTimeout=5", "-p", os.environ.get("PAA_SSH_PORT", "22"),
        ]
        if key := os.environ.get("PAA_SSH_KEY"):
            command += ["-i", key]
        command += ["--", target, shlex.join(["python3", "-", *args])]
    else:
        command = [sys.executable, "-", *args]

    try:
        result = subprocess.run(
            command, input=script, capture_output=True, encoding="utf-8",
            timeout=timeout, check=False,
        )
        if result.returncode == 4:
            raise HTTPException(404, "PAA run 不存在")
        if result.returncode != 0:
            raise HTTPException(502, error_detail)
        return json.loads(result.stdout)
    except (OSError, subprocess.TimeoutExpired, ValueError) as error:
        raise HTTPException(502, error_detail) from error


# 交付目录由服务端维护。每个清单绑定一个已核验的基础版本、源码改动和补丁。
DELIVERY_ROOT = Path(__file__).resolve().parents[1] / "delivery"


def _patch_name(candidate):
    # 新增：文件名从受限的候选标识生成，不接受下载路径。
    if isinstance(candidate,str) and re.fullmatch(r"[A-Z][A-Z0-9_]{1,63}",candidate):
        return candidate.lower().replace("_","-")
    return None


def _verified_patch(commit, source_hash, candidate="LT_SMALL_DENSE", implementation=None):
    slug = _patch_name(candidate)
    if not slug:
        return None
    try:
        catalog = json.loads((DELIVERY_ROOT / (slug + ".json")).read_bytes())
    except (OSError, ValueError):
        return None
    if not isinstance(catalog, dict):
        return None
    for folder, expected in catalog.items():
        if not re.fullmatch(r"[a-z0-9-]+", folder):
            continue
        directory = DELIVERY_ROOT / folder
        try:
            raw = (directory / "manifest.json").read_bytes()
            if hashlib.sha256(raw).hexdigest() != expected:
                continue
            manifest = json.loads(raw)
            source = manifest["candidate_source"]
            # 旧版 LT 清单由服务端登记的摘要和本轮验收共同约束，保留其原始状态字段。
            if manifest["commit"] != commit or source["commit"] != commit:
                continue
            if candidate != "LT_SMALL_DENSE" and manifest.get("status") != "verified_patch":
                continue
            if candidate != "LT_SMALL_DENSE" and manifest.get("candidate_id") != candidate:
                continue
            if implementation:
                if (manifest.get("s4_manifest_sha256") != source_hash or
                        manifest.get("s4_implementation_sha256") != implementation):
                    continue
            elif source["dirty_sha256"] != source_hash:
                continue
            data = (directory / (slug + ".patch")).read_bytes()
            if hashlib.sha256(data).hexdigest() == manifest["patch_sha256"]:
                return data
        except (OSError, ValueError, KeyError, TypeError):
            continue
    return None


def _resolve_delivery(row):
    # 列表、详情和实时进度在本地确认文件存在且校验通过，再显示下载按钮。
    source = row.pop("_patch_source", None)
    implementation = row.pop("_patch_impl",None)
    candidate = row.get("candidate","LT_SMALL_DENSE")
    delivery = row.get("delivery") or {}
    if source and delivery.get("status") == "awaiting_build":
        commit, source_hash = source
        if _verified_patch(commit,source_hash,candidate,implementation) is not None:
            delivery.update(status="patch_ready", base_commit=commit)
            if implementation:
                delivery.update(s4_manifest_sha256=source_hash, s4_implementation_sha256=implementation)
            else:
                delivery["source_sha256"] = source_hash


def _query_runs(run_dir: str, root: str, run_id: str, mode: str, limit: int) -> list[dict]:
    from .auto_drive import LOG_ROOT
    from .development import enabled
    from .task_execution import is_active

    rows = _run_paa(
        READ_SNAPSHOT, [run_dir, root, run_id, mode, str(limit)], "读取 PAA run 失败",
    )
    # 新增：短阶段和复核期间也可以暂停；推进器意外退出后可单独接回。
    for row in rows:
        _resolve_delivery(row)
        rid = row.get("run_id", "")
        # 新增：任务接口自行处理取消与审批。控制台只可查看，不能另启推进器。
        if row.get("task_managed"):
            row.pop("control", None)
            continue
        # 修改：原先只跑到 S2 的任务没有 driver.log，允许由控制台接续，读取本身绝不派发。
        development = (row.get("s3") or {}).get("development")
        if (API_CREATED_RUN_ID.fullmatch(rid) and row.get("managed") and row.get("next_stage") == "S3"
                and row.get("required_action") == "review_s3_candidates"
                # 修改：纯自主开发任务没有固定补丁匹配结果，初筛后同样允许接续。
                and (row.get("candidate_policy") == "research_only" or (row.get("s3") or {}).get("blocked") or development)
                and row.get("status") == "needs_human" and enabled()):
            active = is_active("paa:" + rid) or is_active("dev:" + rid)
            row["control"] = "pause" if active else "resume"
            if development and development.get("status") == "running":
                if active:
                    row["status"] = "running"
                    row["s3"].pop("blocked", None)
                    row["s3"].pop("reason", None)
                else:
                    development.update(status="paused",reason="开发进程已结束，保留草稿，可接续检查")
            if development and development.get("reason"):
                row["reason"] = development["reason"]
            continue
        if (row.get("s3") or {}).get("blocked") and row.get("status")=="needs_human":
            row["reason"] = row["s3"]["reason"]
            continue
        if (API_CREATED_RUN_ID.fullmatch(rid) and row.get("next_stage")
                and (LOG_ROOT / rid / "driver.log").exists() and not row.get("control")
                and row.get("status") in ("pending", "needs_human")
                and row.get("required_action") not in ("review_s5_interruption", "resume_s5")):
            row["control"] = "pause" if is_active("paa:" + rid) else "resume"
    return rows


# 修改：sglang:baseline 表示沿用已配置的基线环境，不接受未接通的自定义镜像。
SUPPORTED_TASK_PROFILE = {
    "model": "Qwen/Qwen3.5-9B",
    "objective": "tpot",
    "gpu_num": 1,
    "base_image": "sglang:baseline",
}


def validate_task_request(request: dict | None = None) -> dict:
    """只接受当前实际接通的配置，避免记录与执行不一致。"""
    selected = dict(SUPPORTED_TASK_PROFILE) if request is None else {
        key: request.get(key) for key in SUPPORTED_TASK_PROFILE
    }
    mismatches = [key for key, value in SUPPORTED_TASK_PROFILE.items()
                  if key not in ("model","gpu_num") and selected.get(key) != value]
    # 修改：不再按模型名称过滤，创建时由服务器校验实际文件。
    if (not isinstance(selected["model"],str) or len(selected["model"]) > 4095
            or not MODEL_ID.fullmatch(selected["model"])):
        mismatches.append("model")
    # 修改：取消固定卡数限制，保留正整数检查。
    if type(selected.get("gpu_num")) is not int or selected["gpu_num"] < 1:
        mismatches.append("gpu_num")
    # 新增：旧请求不携带此字段，不能把字符串或数字当成补采授权。
    if request is not None and "auto_capture" in request:
        if type(request["auto_capture"]) is not bool:
            raise HTTPException(422, "auto_capture 必须是布尔值")
        selected["auto_capture"] = request["auto_capture"]
    # 新增：队列和内部调用也按相同规则校验，不给旧任务添加新字段。
    if request is not None and request.get("capture_policy") is not None:
        if request["capture_policy"] != "on_demand" or selected.get("auto_capture") is not True:
            raise HTTPException(422, "按需补采需要同时提交 auto_capture=true 和 capture_policy=on_demand")
        selected["capture_policy"] = request["capture_policy"]
    if mismatches:
        raise HTTPException(
            422,
            "请使用服务器模型标识或完整目录、tpot、正整数 GPU 卡数，"
            "base_image=sglang:baseline（使用已配置基线环境）；"
            "尚未接入：" + "、".join(mismatches),
        )
    return selected


def _create_run(idempotency_key: str | None, *, request: dict | None = None) -> dict:
    # 修改：直接调用创建函数时也必须检查参数。
    selected = validate_task_request(request)
    # 新增：内部调用携带的任务标记不会从控制台表单转发。
    owner_args = [idempotency_key] if request and request.get("task_managed") is True else []
    root = os.environ.get("PAA_RUNS_ROOT")
    driver = os.environ.get("PAA_DRIVER")
    template = os.environ.get("PAA_SITE_CONFIG")
    if not root or not driver or not template:
        raise HTTPException(503, "未配置 PAA 提单")

    token = (
        hashlib.sha256(idempotency_key.encode()).hexdigest()[:24]
        if idempotency_key is not None else uuid.uuid4().hex[:24]
    )
    result = _run_paa(
        CREATE_RUN, [root, driver, template, f"api-{token}", *owner_args,
                     json.dumps(selected, ensure_ascii=True)],  # 修改：传递请求供远端核对。
        "创建 PAA run 失败",
        timeout=20,
    )
    if result.get("preflight_error"):
        raise HTTPException(409, result["preflight_error"])
    return result


# 新增：启动失败时仅撤回本次尚未开始的预留。主机失联时由短期超时兜底。
def release_pending_gpus(run_id: str) -> None:
    root = os.getenv("PAA_RUNS_ROOT")
    if not root or not API_CREATED_RUN_ID.fullmatch(run_id):
        return
    script = """
import fcntl, json, sys
from pathlib import Path
root = Path(sys.argv[1]).resolve()
run = root/sys.argv[2]
with (root/'.submit.lock').open('a') as lock:
    fcntl.flock(lock, fcntl.LOCK_EX)
    if not run.is_symlink() and not (run/'S0/api-status.json').exists():
        (run/'.api-gpu-reservation.json').unlink(missing_ok=True)
print(json.dumps({}))
"""
    try:
        _run_paa(script, [root, run_id], "释放启动预留失败")
    except HTTPException:
        import logging
        logging.getLogger(__name__).warning("未能立即释放 %s 的启动预留，等待自动到期", run_id)


def _read_snapshot(run_id: str | None = None, *, report: bool = False) -> dict:
    # 已有实验按配置读取，API 创建的实验只从专用目录查找。
    run_dir = os.environ.get("PAA_RUN_DIR")
    root = os.environ.get("PAA_RUNS_ROOT")
    mode = "report" if report else "status"
    path_type = PurePosixPath if os.environ.get("PAA_SSH_TARGET") else Path
    configured_id = path_type(run_dir).name if run_dir else None
    target_id = run_id or configured_id
    # 修改：默认目录内的实验统一查找；目录外的显式配置保留原有路径。
    configured_in_root = bool(run_dir and root and path_type(run_dir).parent == path_type(root))
    if (target_id and root and MANAGED_RUN_ID.fullmatch(target_id)
            and (target_id != configured_id or configured_in_root)):
        rows = _query_runs("", root, target_id, mode, 1)
    elif run_dir and (run_id is None or run_id == configured_id):
        rows = _query_runs(run_dir, "", "", mode, 1)
    elif not run_dir and not root:
        raise HTTPException(503, "未配置 PAA run")
    else:
        raise HTTPException(404, "PAA run 不存在")
    if not rows:
        raise HTTPException(404, "PAA run 不存在")
    return rows[0]


async def model_catalog() -> dict:
    # 新增：仅扫描指定模型根目录的一层，预检时再读取完整权重头。
    template, driver = os.getenv("PAA_SITE_CONFIG"), os.getenv("PAA_DRIVER")
    if not template or not driver:
        return {"models": [], "available_gpus": 0}
    script = MODEL_CHECK + GPU_RESERVATIONS + """
site = json.loads(Path(sys.argv[1]).read_bytes())
base = Path(site['stack']['model']['path'])
models = []
# 新增：只有自备模型时，预置目录可以不存在，仍返回空列表和可用卡数。
directories = base.parent.iterdir() if base.parent.is_dir() else ()
for directory in sorted(directories, key=lambda p: (p!=base,p.name.casefold())):
    try:
        leaf = model_leaf(directory.name)
        if directory.is_symlink() or not directory.is_dir() or not any(
                (directory/f).is_file() for f in ('model.safetensors','model.safetensors.index.json')):
            continue
        info = model_info(directory)
        reason = None
        try:
            validate_protocol(site, directory, info)
        except ValueError as exc:
            reason = str(exc)
        identifier = 'Qwen/'+leaf if leaf.startswith('Qwen') else leaf
        models.append(dict(id=identifier,display_name=leaf,params_b=info['params_b'],
                           architecture=info['architecture'],quant=info['quant'],reason=reason))
    except (OSError,ValueError,TypeError,AttributeError):
        continue
try:
    available = select_gpu(site,Path(sys.argv[2]),pending=pending_gpus(sys.argv[3]))['available_gpus']
except (ValueError,OSError,subprocess.SubprocessError):
    available = 0
print(json.dumps(dict(models=models,available_gpus=available),allow_nan=False))
"""
    return await asyncio.to_thread(_run_paa, script, [template, driver, os.getenv("PAA_RUNS_ROOT", "")], "读取模型目录失败", timeout=20)


@router.get("/preflight")
async def model_preflight(model: str, gpu_num: Annotated[int | None, Query(ge=1)] = None) -> dict:
    """核对选定模型的配置、权重及可用 GPU。"""
    template, driver = os.getenv("PAA_SITE_CONFIG"), os.getenv("PAA_DRIVER")
    if not template or not driver:
        raise HTTPException(503, "未配置 PAA 模型预检")
    # 修改：预检与提交接受相同的模型目录。
    if len(model) > 4095 or not MODEL_ID.fullmatch(model):
        raise HTTPException(422, "请选择模型或填写服务器上的完整模型目录，不能包含 . 或 .. 路径段")
    script = MODEL_CHECK + GPU_RESERVATIONS + """
try:
    count = int(sys.argv[4]) or None
    site = model_site(json.loads(Path(sys.argv[1]).read_bytes()), sys.argv[3], count)
    directory = Path(site['stack']['model']['path'])
    info = model_info(directory)
    # 修改：表单初次打开未填卡数，不能用单卡限制用户改选多卡。
    shards, weight_bytes = require_model(site)
    gpu = select_gpu(site,Path(sys.argv[2]),count or 1, weight_bytes if count else None, pending_gpus(sys.argv[5]))
    # 修改：只检查模型与 GPU，预置补丁是否匹配不影响自主开发。
    print(json.dumps(dict(ready=True,model=sys.argv[3],path=str(directory),shards=shards,
                          quant=info['quant'],architecture=info['architecture'],**gpu)))
except (OSError,ValueError,TypeError,KeyError,AttributeError) as error:
    print(json.dumps(dict(ready=False, reason=str(error))))
"""
    args = [template, driver, model, str(gpu_num or 0), os.getenv("PAA_RUNS_ROOT", "")]
    # 新增：预检只告知是否能自动开发，不触发开发或 GPU 测量。
    from .development import enabled
    result = await asyncio.to_thread(_run_paa, script, args, "GPU 主机预检失败", timeout=18)
    return {**result, "development_enabled": enabled()}


@router.get("")
async def list_runs() -> dict:
    # 一次读取已有实验和近期由 API 创建的实验。
    run_dir = os.environ.get("PAA_RUN_DIR", "")
    root = os.environ.get("PAA_RUNS_ROOT", "")
    if not run_dir and not root:
        raise HTTPException(503, "未配置 PAA run")
    return {"runs": await asyncio.to_thread(_query_runs, run_dir, root, "", "status", 20)}


@router.post("", status_code=201)
async def submit_run(
    request: PAARunCreate,
    response: Response,
    idempotency_key: Annotated[str | None, Header(min_length=1, max_length=128)] = None,
) -> dict:
    # 修改：模型来自用户选择，目标与运行环境仍按原协议。
    selected = {**SUPPORTED_TASK_PROFILE, **request.model_dump()}  # 修改：传递用户实际提交的卡数。
    from .auto_drive import LOG_ROOT, driver_env, start_driver  # 新增：提交前核对自动复核配置。
    env = driver_env()
    result = await asyncio.to_thread(_create_run, idempotency_key, request=selected)
    retry = LOG_ROOT / result["run_id"] / "launch-failed"
    if result["created"] or retry.is_file():  # 新增：只允许重试未能启动的进程。
        try:
            await asyncio.to_thread(start_driver, result["run_id"], env)
        except Exception:
            # 新增：启动器未能启动，立即归还尚未交给 S0 的预留。
            await asyncio.to_thread(release_pending_gpus, result["run_id"])
            raise
        retry.unlink(missing_ok=True)
    if not result["created"]:
        response.status_code = 200
    response.headers["Location"] = f"/v1/paa/runs/{result['run_id']}"
    return {
        "run_id": result["run_id"],
        "source": "paa",
        "model": request.model,
        "objective": request.objective,
        # 修改：仅返回本次创建或复用的任务实际记录的策略和授权。
        **{k: result[k] for k in ("candidate_policy", "auto_capture", "capture_policy") if k in result},
    }


@router.post("/{run_id}/s0", status_code=202)
async def start_s0(run_id: str, request: PAAS0Start, response: Response) -> dict:
    root = os.environ.get("PAA_RUNS_ROOT")
    reference = os.environ.get("PAA_RUN_DIR")
    driver = os.environ.get("PAA_DRIVER")
    if not root or not reference or not driver:
        raise HTTPException(503, "未配置 PAA S0")
    if not MANAGED_RUN_ID.fullmatch(run_id):
        raise HTTPException(404, "API 创建的 PAA run 不存在")

    result = await asyncio.to_thread(
        _run_paa, f"WORKER = {S0_WORKER!r}\n" + START_S0,
        [root, run_id, reference, driver, request.confirmation.strip()],
        "启动 PAA S0 失败",
    )
    if result["status"] == "conflict":  # 修改：暂停时拒绝直接启动。
        raise HTTPException(409, result["reason"])
    if result["status"] == "external_evidence":
        raise HTTPException(409, "S0 已有外部产物，需要先核对")
    if result["status"] != "queued":
        response.status_code = 200
    return {"run_id": run_id, **result}


class PAAS1Start(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    launch_config: Literal["frozen_site"]
    confirmation: str = Field(min_length=1, max_length=1000)


class PAAS1Review(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    decision: Literal["continue", "stop", "reconfigure"]
    aa_sha256: str = Field(pattern=r"^[0-9a-f]{64}$")
    criteria: str = Field(min_length=1, max_length=2000)
    confirmation: str = Field(min_length=1, max_length=1000)


async def _run_s1(run_id: str, mode: str, args: list[str]) -> dict:
    root = os.environ.get("PAA_RUNS_ROOT")
    driver = os.environ.get("PAA_DRIVER")
    if not root or not driver:
        raise HTTPException(503, "未配置 PAA S1")
    if not MANAGED_RUN_ID.fullmatch(run_id):
        raise HTTPException(404, "API 创建的 PAA run 不存在")

    result = await asyncio.to_thread(
        _run_paa, f"WORKER = {S1_WORKER!r}\n" + S1_HOST,
        [mode, root, run_id, driver, *args], "执行 PAA S1 操作失败", timeout=20,
    )
    if result["status"] == "conflict":
        raise HTTPException(409, result["reason"])
    return {"run_id": run_id, **result}


@router.post("/{run_id}/s1", status_code=202)
async def start_s1(run_id: str, request: PAAS1Start, response: Response) -> dict:
    result = await _run_s1(run_id, "start", [request.confirmation])
    if result["status"] != "queued":
        response.status_code = 200
    return result


@router.post("/{run_id}/s1/review")
async def review_s1(run_id: str, request: PAAS1Review) -> dict:
    return await _run_s1(
        run_id, "review", [request.decision, request.aa_sha256, request.criteria, request.confirmation],
    )


class PAAS2Start(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    launch_config: Literal["frozen_site"]
    confirmation: str = Field(min_length=1, max_length=1000)


@router.post("/{run_id}/s2", status_code=202)
async def start_s2(run_id: str, request: PAAS2Start, response: Response) -> dict:
    root = os.environ.get("PAA_RUNS_ROOT")
    driver = os.environ.get("PAA_DRIVER")
    if not root or not driver:
        raise HTTPException(503, "未配置 PAA S2")
    if not MANAGED_RUN_ID.fullmatch(run_id):
        raise HTTPException(404, "API 创建的 PAA run 不存在")

    result = await asyncio.to_thread(
        _run_paa, f"WORKER = {S2_WORKER!r}\n" + START_S2,
        [root, run_id, driver, request.confirmation], "启动 PAA S2 失败",
    )
    if result["status"] == "conflict":
        raise HTTPException(409, result["reason"])
    if result["status"] == "already_completed":
        response.status_code = 200
    return {"run_id": run_id, **result}


class PAAS3Review(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    confirmation: str = Field(min_length=1, max_length=1000)


async def _run_s3(run_id: str, mode: str, confirmation: str = "") -> dict:
    root = os.environ.get("PAA_RUNS_ROOT")
    driver = os.environ.get("PAA_DRIVER")
    if not MANAGED_RUN_ID.fullmatch(run_id):
        raise HTTPException(404, "API 创建的 PAA run 不存在")
    if not root or not driver:
        raise HTTPException(503, "未配置 PAA S3")

    result = await asyncio.to_thread(
        _run_paa, S3_HOST, [mode, root, run_id, driver, confirmation],
        "执行 PAA S3 操作失败", timeout=35,
    )
    if result["status"] == "conflict":
        raise HTTPException(409, result["reason"])
    return {"run_id": run_id, **result}


@router.post("/{run_id}/s3")
async def start_s3(run_id: str) -> dict:
    return await _run_s3(run_id, "prepare")


@router.post("/{run_id}/s3/review")
async def review_s3(run_id: str, request: PAAS3Review) -> dict:
    return await _run_s3(run_id, "review", request.confirmation)


class PAAS4Start(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    candidate: str = Field(pattern=r"^[A-Z][A-Z0-9_]{1,63}$")
    launch_config: Literal["frozen_site"]
    confirmation: str = Field(min_length=1, max_length=1000)


@router.post("/{run_id}/s4", status_code=202)
async def start_s4(run_id: str, request: PAAS4Start, response: Response) -> dict:
    if not MANAGED_RUN_ID.fullmatch(run_id):
        raise HTTPException(404, "API 创建的 PAA run 不存在")
    root = os.environ.get("PAA_RUNS_ROOT")
    reference = os.environ.get("PAA_RUN_DIR")
    driver = os.environ.get("PAA_DRIVER")
    if not root or not reference or not driver:
        raise HTTPException(503, "未配置 PAA S4")

    result = await asyncio.to_thread(
        _run_paa, f"WORKER = {S4_WORKER!r}\n" + START_S4,
        [root, run_id, driver, reference, request.candidate, request.confirmation],
        "启动 PAA S4 失败",
    )
    if result["status"] == "conflict":
        raise HTTPException(409, result["reason"])
    if result["status"] == "already_completed":
        response.status_code = 200
    return {"run_id": run_id, **result}


class PAAS5Start(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    launch_config: Literal["frozen_site"]
    p2_role: Literal["frozen_site"] = "frozen_site"  # 修改：禁止请求静默降级 P2。
    confirmation: str = Field(min_length=1, max_length=1000)


class PAAS5Review(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    finding: str = Field(min_length=10, max_length=4000)
    confirmation: str = Field(min_length=1, max_length=1000)


async def _run_s5(run_id: str, mode: str, confirmation: str, finding: str = "") -> dict:
    # 与通用控制共用同一套远端调用和冲突处理。
    return await asyncio.to_thread(_run_s5_sync, run_id, mode, confirmation, finding)


def _run_s5_sync(run_id, mode, confirmation, finding=""):
    root, driver = _managed_stage_settings(run_id, "S5")
    result = _run_paa(
        f"WORKER = {S5_API_WORKER!r}\n" + S5_API_HOST,
        [mode, root, run_id, driver, confirmation, finding], "执行 PAA S5 操作失败",
        timeout=60 if mode == "review" else 12,
    )
    if result["status"] == "conflict":
        raise HTTPException(409, result["reason"])
    return {"run_id": run_id, **result}


@router.post("/{run_id}/s5", status_code=202)
async def start_s5(run_id: str, request: PAAS5Start, response: Response) -> dict:
    result = await _run_s5(run_id, "start", request.confirmation)
    if result["status"] == "already_completed":
        response.status_code = 200
    return result


@router.post("/{run_id}/s5/review")
async def review_s5(run_id: str, request: PAAS5Review) -> dict:
    return await _run_s5(run_id, "review", request.confirmation, request.finding)


class PAAS6Start(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    launch_config: Literal["frozen_site"]
    confirmation: str = Field(min_length=1, max_length=1000)


def _managed_stage_settings(run_id: str, stage: str) -> tuple[str, str]:
    if not MANAGED_RUN_ID.fullmatch(run_id):
        raise HTTPException(404, "API 创建的 PAA run 不存在")
    root = os.environ.get("PAA_RUNS_ROOT")
    driver = os.environ.get("PAA_DRIVER")
    if not root or not driver:
        raise HTTPException(503, f"未配置 PAA {stage}")
    return root, driver


@router.post("/{run_id}/s6", status_code=202)
async def start_s6(run_id: str, request: PAAS6Start, response: Response) -> dict:
    root, driver = _managed_stage_settings(run_id, "S6")
    snapshot = await asyncio.to_thread(_read_snapshot, run_id)
    candidate = snapshot.get("candidate")
    if not candidate:
        raise HTTPException(409, "S6 需要当前候选")
    result = await asyncio.to_thread(
        _run_paa, f"WORKER = {S6_WORKER!r}\n" + START_S6,
        [root, run_id, driver, request.confirmation, candidate], "启动 PAA S6 失败",
    )
    if result["status"] == "conflict":
        raise HTTPException(409, result["reason"])
    if result["status"] == "already_completed":
        response.status_code = 200
    return {"run_id": run_id, **result}


@router.post("/{run_id}/s7")
async def start_s7(run_id: str) -> dict:
    root, driver = _managed_stage_settings(run_id, "S7")
    result = await asyncio.to_thread(
        _run_paa, S7_HOST, [root, run_id, driver], "生成 PAA S7 报告失败", timeout=25,
    )
    if result["status"] == "conflict":
        raise HTTPException(409, result["reason"])
    return {"run_id": run_id, **result}


@router.get("/{run_id}/s7/report", response_class=PlainTextResponse)
async def get_s7_report(run_id: str) -> PlainTextResponse:
    snapshot = await asyncio.to_thread(_read_snapshot, run_id, report=True)
    report = snapshot["evidence"].get("s7_report")
    if report is None:
        raise HTTPException(404, "尚无已登记的 S7 报告")
    return PlainTextResponse(report, media_type="text/markdown")


@router.get("/{run_id}/s7/patch", response_class=Response, responses={
    200: {"content": {kind: {"schema": {"type": "string", "format": "binary"}}
                      for kind in ("application/octet-stream", "application/zip")}},
    409: {"description": "本轮尚无通过验收的对应补丁"},
})
async def download_patch(run_id: str) -> Response:
    # 新增：只交付本轮已验收源码对应的补丁，并校验实际发送的字节。
    snapshot = await asyncio.to_thread(_read_snapshot, run_id)
    if snapshot.get("delivery", {}).get("status") != "patch_ready":
        raise HTTPException(409, "本轮尚无通过验收的对应补丁")
    # 下载时重新核对实际发送的字节，不回退到其他版本。
    delivery = snapshot["delivery"]
    # 修改：下载与列表使用同一候选的验收凭据。
    candidate = snapshot.get("candidate","LT_SMALL_DENSE")
    if delivery.get("kind") == "runtime_patch":
        # 新增：只允许按任务编号读取，重新核对同一候选和实际发送的内容。
        root = os.getenv("PAA_RUNS_ROOT")
        if not root or not MANAGED_RUN_ID.fullmatch(run_id) or not _patch_name(candidate):
            raise HTTPException(409, "本轮运行时补丁不可用")
        rows = await asyncio.to_thread(_query_runs, "", root, run_id, "runtime_patch", 1)
        row = rows[0] if rows else {}
        data = base64.b64decode(row.get("_runtime_archive", ""), validate=True)
        if (not data or row.get("run_id") != run_id or row.get("candidate") != candidate
                or hashlib.sha256(data).hexdigest() != delivery.get("archive_sha256")):
            raise HTTPException(409, "运行时补丁缺失或校验失败")
        return Response(data, media_type="application/zip", headers={
            "Content-Disposition": f'attachment; filename="{_patch_name(candidate)}-runtime.zip"',
        })
    data = _verified_patch(delivery["base_commit"], delivery.get("source_sha256") or delivery.get("s4_manifest_sha256"),
                           candidate, delivery.get("s4_implementation_sha256"))
    if data is None:
        raise HTTPException(409, "本轮补丁缺失或校验失败")
    return Response(data, media_type="application/octet-stream", headers={
        "Content-Disposition": f'attachment; filename="{_patch_name(candidate)}.patch"',
    })


@router.get("/{run_id}")
async def get_run(run_id: str) -> dict:
    return await asyncio.to_thread(_read_snapshot, run_id)


@router.delete("/{run_id}")
async def delete_run(run_id: str) -> dict:
    root = os.environ.get("PAA_RUNS_ROOT")
    if not API_CREATED_RUN_ID.fullmatch(run_id):
        raise HTTPException(404, "API 创建的 PAA run 不存在")
    if not root:
        raise HTTPException(503, "未配置 PAA run")

    result = await asyncio.to_thread(_run_paa, DELETE_RUN, [root, run_id], "删除 PAA 任务失败")
    if not result["deleted"]:
        raise HTTPException(409, "任务正在排队或运行，结束后才能删除。")
    return {"run_id": run_id, "deleted": True}


@router.get("/{run_id}/report")
async def get_report(run_id: str) -> dict:
    return await asyncio.to_thread(_read_snapshot, run_id, report=True)


@router.get("/{run_id}/stream")
async def stream_run(run_id: str, request: Request) -> StreamingResponse:
    initial = await asyncio.to_thread(_read_snapshot, run_id)

    async def events():
        previous = initial
        yield f"data: {json.dumps(initial, ensure_ascii=False)}\n\n"
        while not await request.is_disconnected():
            await asyncio.sleep(3)
            try:
                current = await asyncio.to_thread(_read_snapshot, run_id)
            except HTTPException as error:
                payload = json.dumps({"detail": error.detail}, ensure_ascii=False)
                yield f"event: error\ndata: {payload}\n\n"
                return
            if current != previous:
                yield f"data: {json.dumps(current, ensure_ascii=False)}\n\n"
                previous = current
            else:
                yield ": keep-alive\n\n"

    return StreamingResponse(events(), media_type="text/event-stream")



# 兼容旧 S5 任务：没有通用进程记录时，沿用原来的完整轮次检查。
def _legacy_s5_control(run_id, command, row, root):
    from .auto_drive import LOG_ROOT, driver_env, start_driver
    from .paa_s5_api import S5_PAUSE_HOST

    if command == "pause" and row["status"] in ("queued", "running") and (row.get("s5") or {}).get("pause_supported"):
        result = _run_paa(S5_PAUSE_HOST, [root, run_id], "请求暂停 S5 失败", timeout=15)
        if result["status"] == "conflict":
            raise HTTPException(409, result["reason"])
        return dict(run_id=run_id, **result)
    if command != "resume" or row.get("required_action") not in ("resume_s5", "review_s5_interruption"):
        raise HTTPException(409, "任务状态已变化，请刷新进度")
    managed = bool(API_CREATED_RUN_ID.fullmatch(run_id)) and (LOG_ROOT / run_id / "driver.log").is_file()
    env = driver_env() if managed else None
    result = _run_s5_sync(run_id, "resume", "核对冻结配置和完整测量后继续 S5。")
    if managed and result["status"] == "queued":
        start_driver(run_id, env, resume=True)
    return result


# 新增：停止本机对应的推进器，不能中断其他任务或 API 服务。
def _stop_driver(run_id):
    import psutil
    from .task_execution import is_active

    if not is_active("paa:" + run_id):
        return
    for proc in psutil.process_iter(["cmdline"]):
        cmd = proc.info["cmdline"] or []
        if cmd[1:6] != ["-u", "-m", "tools.drive_run", "--run", run_id]:
            continue
        try:
            if proc.environ().get("PAA_AUTO_RUN_ID") == run_id:
                proc.terminate()
                proc.wait(timeout=5)
        except psutil.NoSuchProcess:
            continue
    if is_active("paa:" + run_id):
        raise HTTPException(409, "自动推进器正在退出，请稍后重试")


def _control_run(run_id, command):
    from .auto_drive import driver_env, start_driver
    from .task_execution import claim

    root, driver = _managed_stage_settings(run_id, command)
    with claim("control:" + run_id) as acquired:
        if not acquired:
            raise HTTPException(409, "正在处理上一次操作")
        row = _read_snapshot(run_id)
        if row.get("task_managed"):
            raise HTTPException(409, "请在原任务入口操作，不能从控制台重复推进")
        # 通用断点优先；只有旧 S5 没有通用控制标记时才走兼容逻辑。
        if not row.get("control") and row.get("managed") and row.get("next_stage") == "S5":
            return _legacy_s5_control(run_id, command, row, root)
        if not API_CREATED_RUN_ID.fullmatch(run_id):
            raise HTTPException(404, "仅支持控制台创建的任务")
        if row.get("control") != command and not (command == "pause" and row.get("control") == "stopping"):
            raise HTTPException(409, "任务状态已变化，请刷新进度")
        stage = row["next_stage"]
        # 新增：等待其他实验时，由服务器原来的排队进程接续。
        waiting = stage == "S0" and (row.get("s0") or {}).get("worker_step") == "wait_for_9b_s7"
        workers = dict(S0=S0_WORKER, S1=S1_WORKER, S2=S2_WORKER, S4=S4_WORKER, S5=S5_API_WORKER, S6=S6_WORKER)
        # 新增：暂停会清空顶层动作。用阶段详情区分继续测量和仅登记结果。
        action = row.get("required_action") or (row.get((stage or "").lower()) or {}).get("required_action")
        resume_gpu = stage in workers and action in (
            None, "confirm_s0_protocol", "choose_candidate", "resume_s5", "review_s5_interruption"
        )
        script = f"waiting={waiting!r}\nresume_gpu={resume_gpu!r}\nworkers={workers!r}\n" + CONTROL
        args = [root, run_id, command, stage or "", driver, os.environ.get("PAA_RUN_DIR", "")]
        if command == "resume" and not waiting:
            env = driver_env()
            _stop_driver(run_id)
        result = _run_paa(script, args, "任务控制失败，请刷新确认当前进度", timeout=40)
        if result["status"] == "conflict":
            raise HTTPException(409, result["reason"])
        if waiting:  # 排队恢复不启动第二个推进器。
            return dict(run_id=run_id, **result)
        if command == "pause":
            _stop_driver(run_id)
        else:
            try:
                start_driver(run_id, env, resume=True)
            except Exception:
                args[2] = "pause"
                _run_paa(script, args, "恢复自动推进失败，请确认任务状态", timeout=40)
                raise
        return dict(run_id=run_id, **result)


@router.post("/{run_id}/pause")
async def pause_run(run_id: str) -> dict:
    return await asyncio.to_thread(_control_run, run_id, "pause")


@router.post("/{run_id}/resume", status_code=202)
async def resume_run(run_id: str) -> dict:
    return await asyncio.to_thread(_control_run, run_id, "resume")
