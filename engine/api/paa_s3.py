"""Prepare S3 hotspot evidence and register reviewed PAA evidence."""
from .paa_s4 import S4_COMMON
from .s3_auto import S3_AUTO

from .candidate_profiles import COMPATIBILITY

S3_PROGRESS = COMPATIBILITY + r"""
S3_REVIEW_FILES = ('candidates.md', 'kb-lookup.json', 'methods.json', 'closed.json')


def public_screening(summary):
    # 新增：旧任务仅展示性能统计，不能把历史知识包或事实发给浏览器。
    result = {k:summary[k] for k in ('kernel_count','categories','coverage_pct') if k in summary}
    if summary.get('kb_release') == 'network-only-v1':
        extra = summary['supplemental']
        result['supplemental'] = {k:extra[k] for k in ('source','catalog_sha256','catalog_size','network')}
    return result


def s3_progress(run, completed, state=None):
    # 修改：新任务即使有历史材料，也只能复核本轮开发结果。
    research = (state or {}).get('candidate_policy') == 'research_only'
    stage = run / 'S3'
    # 修改：只读旧任务，保留历史记录并隐藏可能含内部编号的开发说明。
    summary_path = stage / 'api-screening' / 'summary.json'
    screening = summary_path.is_file()
    summary = json.loads(summary_path.read_bytes()) if screening else {}
    reviewed = all((stage / name).is_file() for name in S3_REVIEW_FILES)
    if completed:
        status, action = 'completed', None
    elif reviewed and not research:
        status, action = 'needs_human', 'register_s3'
    elif screening:
        status, action = 'needs_human', 'review_s3_candidates'
    else:
        status, action = 'pending', None
    # 新增：没有可交付候选时，给出实际热点和停下来的原因。
    detail = {}
    if research and action == 'review_s3_candidates':
        detail = dict(kernel_count=summary.get('kernel_count'), hotspots=summary.get('categories', [])[:3])
    elif action == 'review_s3_candidates' and not any((stage/'candidates').glob('*/manifest.json')):
        site = json.loads((run/'site.json').read_bytes())
        source = run/'sglang-source.json'
        if source.is_file() and site['stack']['model'].get('path'):
            eligible = compatible_candidates(site,json.loads(source.read_bytes())['state'])
            if not eligible:
                # 新增：显示硬件不匹配的具体原因。
                sm = site['stack'].get('gpu',{}).get('sm')
                reason = '暂无适配当前架构、精度、卡数和源码版本的补丁'
                if sm and not any(sm in rule['gpu_arch'] for rule in profiles.values()):
                    reason = f'当前 GPU 架构为 {sm}，暂时没有适配该架构的补丁'
                detail = dict(blocked=True, reason=reason,
                              kernel_count=summary.get('kernel_count'),
                              hotspots=summary.get('categories',[])[:3])
    # 新增：只读取原子落盘的开发进度。中间代码和模型会话不返回给浏览器。
    path = stage/'development/progress.json'
    if path.is_file() and path.resolve()==path and path.stat().st_size < 8192:
        item = json.loads(path.read_bytes())
        detail['development'] = {k:item.get(k) for k in (
            'status','step','attempt','max_attempts','reason','candidate','files','updated_at')}
        if screening and summary.get('kb_release') != 'network-only-v1':
            detail['development'].pop('reason', None)
    return dict(status=status, required_action=action, screening_ready=screening, **detail)
"""


S3_HOST = S3_PROGRESS + S4_COMMON + r"""
import fcntl
import hashlib
import json
import os  # 新增：给登记子进程传递本轮知识库。
import re
import subprocess
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

mode, root, run_id, driver_arg, confirmation = sys.argv[1:]
run = Path(root).resolve() / run_id
# 修改：只匹配标准任务编号，去掉旧实例的专用例外。
if (not re.fullmatch(r'\d{8}-api-[0-9a-f]{24}', run_id)
        or run.is_symlink() or not (run / 'state.json').is_file()):
    sys.exit(4)

driver = Path(driver_arg).resolve(strict=True)
site = run / 'site.json'
kernels = run / 'S2' / 'kernels.csv'
profile_path = run / 'S2' / 'breakdown.json'
stage = run / 'S3'
bundle = stage / 'api-screening'


def read(path):
    return json.loads(path.read_text(encoding='utf-8'))


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def emit(status, **fields):
    print(json.dumps(dict(status=status, **fields), allow_nan=False))


def check_inputs(state):
    evidence = state['stages']['S2'].get('evidence', {})
    return all(p.is_file() and sha(p) == evidence.get(str(p.relative_to(run)))
               for p in (kernels, profile_path)) and sha(site) == state['site_sha256']


def candidate_preference():
    # 新增：自主研究不接受历史补丁的优先顺序。
    if state.get('candidate_policy') == 'research_only':
        return None
    config = stage / 'preference.json'
    if not config.is_file():
        return None
    cid = read(config).get('preferred_candidate')
    if not cid:
        return None
    decision = dict(candidate=cid, eligible=False, config_sha256=sha(config))
    try:
        spec = s4_spec(run, cid)
    except (OSError, ValueError, KeyError, TypeError) as error:
        return dict(decision, reason=f'candidate inputs unavailable: {error}')
    rows = matched_kernel_rows(kernels, run / spec['signature_map'], spec)
    share = sum(row['pct_gpu'] for row in rows) / 100
    if not 0 <= share <= 1:
        raise ValueError('Invalid attributable GPU share')
    # 即使消除所有匹配耗时也达不到门槛时，候选不优先。实际收益仍要测量。
    minimum = read(site)['gates']['hit_gain_bound_min']
    eligible = share > 0 and share >= minimum
    return dict(decision, eligible=eligible, matched_rows=len(rows), op_share=share,
                minimum_gain=minimum, manifest_sha256=spec['manifest_sha256'],
                reason='worth testing' if eligible else 'insufficient attributable GPU time')


def prepare(profile, library):
    if (bundle / 'summary.json').is_file():
        emit('already_prepared')
        return
    if bundle.exists():
        emit('conflict', reason='existing_s3_screening')
        return

    stage.mkdir(exist_ok=True)
    with TemporaryDirectory(dir=stage, prefix='.api-screening-') as work:
        draft = Path(work)
        kb = driver.with_name('kb.py')
        # 新增：知识库按实际算力查找，不依赖显卡商品名。
        sm = read(site).get('stack',{}).get('gpu',{}).get('sm')
        arch_args = ['--arch',sm.lower()] if sm else []
        for command, args, name in (
            ('lookup', ['--kernels', str(kernels), *arch_args], 'kb-lookup.json'),
            # 修改：驱动登记需要方法与关闭方向文件，使用空记录，不查待审草稿。
            ('methods', ['--stage', 'S3'], 'methods.json'),
            ('closed', ['--kernels', str(kernels)], 'closed.json'),
        ):
            subprocess.run([sys.executable, str(kb), '--kb', str(library), command, *args,
                            '--site', str(site), '--out', str(draft / name)],
                           capture_output=True, check=True, timeout=8)

        lookup = read(draft / 'kb-lookup.json')
        # 修改：只保留热点统计，公开经验单独记录。
        summary = dict(
            kb_release='network-only-v1',
            coverage_pct=profile['coverage_pct'],
            kernel_count=len(lookup['rows']),
            categories=[
                dict(name=name, pct_gpu=stats['pct'])
                for name, stats in sorted(profile['by_category'].items(),
                                          key=lambda item: (-item[1]['pct'], item[0]))[:5]
            ],
            hotspots=[
                dict(kernel=row['kernel'], pct_gpu=row['pct_all_gpu'])
                for row in lookup['rows'][:12]
            ],
            source_sha256={str(p.relative_to(run)): sha(p) for p in (kernels, profile_path, site)},
        )
        # 修改：公开目录校验失败时停止，不回退到其他知识库。
        try:
            extra = subprocess.run(
                [sys.executable, '-B', str(library.parent/'lookup.py'),
                 str(site), str(draft/'kb-lookup.json')],
                capture_output=True, check=True, timeout=10)
            summary['supplemental'] = json.loads(extra.stdout)
        except (OSError, ValueError, subprocess.SubprocessError):
            emit('conflict', reason='外部知识库查询失败，请核对公开目录和查询脚本')
            return
        priority = candidate_preference()
        if priority:
            summary['candidate_preference'] = priority
        (draft / 'summary.json').write_text(
            json.dumps(summary, ensure_ascii=False, allow_nan=False, indent=2) + '\n', encoding='utf-8')
        draft.rename(bundle)
    emit('prepared', kernel_count=summary['kernel_count'])


def register():
    if not all((stage / name).is_file() for name in S3_REVIEW_FILES):
        emit('conflict', reason='s3_review_incomplete')
        return
    priority = candidate_preference()
    summary_path = bundle / 'summary.json'
    # 修改：新版筛选摘要也随阶段证据登记，后续实测核对同一份材料。
    screening = read(summary_path) if summary_path.is_file() else {}
    frozen_priority = screening.get('candidate_preference')
    if priority != frozen_priority:
        emit('conflict', reason='candidate_preference_changed_since_screening')
        return
    extra = [str(summary_path.relative_to(run))] if priority or screening.get('kb_release') else []
    audit = stage / 'agent-candidate-review.json'
    if audit.is_file():
        extra.append(str(audit.relative_to(run)))
    # 新增：已使用的补采摘要和原报告一起登记，不能用其他轮次的资料替换。
    if state.get('candidate_policy') == 'research_only' and (stage/'development/projections.json').is_file():
        extra.extend(['S3/development/projections.json', 'S3/lt-capture/report.json', 'S3/lt-capture/complete.json'])
    # 新增：再次核对被选候选引用的全部按需补采证据，并登记原摘要、报告及完成标记。
    if state.get('candidate_policy') == 'research_only' and (stage/'development/captures.json').is_file():
        cid = read(audit)['decision']['candidate']
        extra.extend(verify_demand_capture(run, state, s4_spec(run,cid)))
    receipt = dict(user_response=confirmation, evidence={
        name: sha(stage / name) for name in S3_REVIEW_FILES
    })
    data = json.dumps(receipt, ensure_ascii=False, sort_keys=True).encode('utf-8')
    file = stage / f"api-review-{hashlib.sha256(data).hexdigest()}.json"
    if not file.exists():
        file.write_bytes(data)
    result = subprocess.run(
        [sys.executable, str(driver), 'done', '--run', str(run), '--stage', 'S3',
         '--evidence', str(file.relative_to(run)), *extra],
        cwd=driver.parent.parent, capture_output=True, timeout=12,
        env=dict(os.environ, PERF_AGENT_KB=str(kb_root(driver, run))),  # 新增：登记与初筛查同一个库。
    )
    if result.returncode:
        emit('conflict', reason='s3_review_rejected')
    else:
        emit('registered')


""" + S3_AUTO + r"""
# 与 PAA 阶段操作和 API 删除共用锁，整理过程不占用 GPU。
with (run / '.drive.lock').open('a') as lock:
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        emit('conflict', reason='s3_run_busy')
    else:
        if (run / '.api-deleted').exists():
            sys.exit(4)
        state = read(run / 'state.json')
        if 'S3' in state['stages']:
            emit('already_completed')
        elif not all(name in state['stages'] for name in ('S0', 'S1', 'S2')):
            emit('conflict', reason='s2_not_completed')
        elif not check_inputs(state):
            emit('conflict', reason='frozen_s3_inputs_changed')
        else:
            # 新增：在读取历史候选和生成模型请求前先核对本轮资料。
            try:
                cached = (bundle/'summary.json').is_file()
                library = kb_root(driver, run if cached or mode != 'prepare' else None)
            except (OSError, KeyError, TypeError, ValueError) as error:
                emit('conflict', reason=str(error))
                sys.exit(0)
            profile = read(profile_path)
            if profile.get('coverage_pass') is not True or not 95 <= profile['coverage_pct'] <= 100:
                emit('conflict', reason='s2_coverage_failed')
            # 新增：拦住绕过开发测试、用手工旧材料登记 S3 的请求。
            elif state.get('candidate_policy') == 'research_only' and mode not in (
                    'prepare','auto-inputs','auto-check','auto-apply'):
                emit('conflict', reason='本轮须由 AI 开发、复核和独立测试后登记')
            elif mode == 'prepare':
                prepare(profile, library)
            elif mode in ('auto-inputs','auto-apply','auto-check'):
                try:
                    data, digest = review_inputs()
                    audit = stage / 'agent-candidate-review.json'
                    if mode == 'auto-inputs':
                        previous = read(audit)['decision'] if audit.is_file() else None
                        emit('ready',data=data,digest=digest,previous=previous)
                    elif mode == 'auto-check':
                        # 新增：先校验复核所依据的原文件和逐项回执，暂不登记。
                        answer = json.loads(confirmation)
                        apply_review(data,digest,answer,validate_only=True)
                        selected = next(x for x in data['candidates'] if x['id']==answer['candidate'])
                        emit('checked',selected={k:selected[k] for k in ('id','manifest_sha256','pins')})
                    else:
                        answer = json.loads(confirmation)
                        confirmation = '代理依据用户授权：DeepSeek 复核当前 S3 证据。'
                        apply_review(data,digest,answer)
                except (KeyError,TypeError,ValueError,OSError) as error:
                    emit('conflict',reason=str(error))
            else:
                register()
"""
