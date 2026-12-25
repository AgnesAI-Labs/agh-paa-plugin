"""Per-site state shared by the local PAA API and its detached advancement process."""
from contextlib import closing, contextmanager
import json
import os
from pathlib import Path
import re
import secrets
import sqlite3
import time

from fastapi import HTTPException
from .opencode_stage import StageReviewError

DB = Path(__file__).resolve().parents[1] / 'data' / 'agh-automation.db'


@contextmanager
def database():
    with closing(sqlite3.connect(DB, timeout=5)) as db, db:
        db.execute('CREATE TABLE IF NOT EXISTS automation(run TEXT PRIMARY KEY, state TEXT NOT NULL)')
        # Keep large drafts off the polling path (AGH responses are capped at 1 MiB).
        db.execute('CREATE TABLE IF NOT EXISTS attempt_files('
                   'run TEXT, attempt INTEGER, drafts TEXT NOT NULL, PRIMARY KEY(run, attempt))')
        yield db


def put(db, rid, state):
    db.execute('INSERT OR REPLACE INTO automation VALUES (?,?)', (rid, json.dumps(state, ensure_ascii=False)))


def get(db, rid):
    row = db.execute('SELECT state FROM automation WHERE run=?', (rid,)).fetchone()
    return json.loads(row[0]) if row else None


def available():
    return bool(os.getenv('PAA_AGH_PYTHON') and os.getenv('PAA_SSH_TARGET'))


def check_policy(request):
    if request.optimization != 'autonomous' or request.sourceConsent != 'yes' or not available():
        raise StageReviewError('新实验仅支持自主研究，请配置受管 SSH 环境并批准发送本轮源码。')
    if request.capture_policy is not None and (request.capture_policy != 'on_demand' or request.auto_capture is not True):
        raise StageReviewError('按需补采需要本次实验单独授权。')
    if request.approval == 'auto':
        if request.executionConsent != 'yes':
            raise StageReviewError('自动审批只适用于已明确授权本次 GPU 实测的自主开发实验')
    elif request.approval != 'manual' or request.executionConsent is not None:
        raise StageReviewError('补丁审批方式与执行授权不符')


def _bound(value):
    return bool(value) and value in (os.getenv('PAA_AGH_BINDING'), os.getenv('PAA_AGH_PREVIOUS_BINDING'))


def check_retry(rid, request):
    state = read(rid)
    if (not state or not _bound(state['binding']) or
            state.get('candidate_policy') != 'research_only' or state.get('auto_capture') is not request.auto_capture or
            state.get('capture_policy') != request.capture_policy or
            (state.get('approval'), state['attempts'], state['hours']) !=
            (request.approval, request.attempts, request.hours)):
        raise HTTPException(409, '已有实验的授权或预算不同，请重新创建实验。')


def create(rid, request, receipt=None):
    check_policy(request)
    if receipt is not None and (receipt.get('candidate_policy') != 'research_only'
                                or receipt.get('auto_capture') is not request.auto_capture
                                or receipt.get('capture_policy') != request.capture_policy):
        raise StageReviewError('服务器未确认本次自主研究策略或补采授权，请重新初始化工作区。')
    with database() as db:
        db.execute('BEGIN IMMEDIATE')
        if get(db, rid):
            raise StageReviewError('实验策略已固定，不可替换')
        now = int(time.time())
        put(db, rid, dict(mode=request.optimization, approval=request.approval, history=[],
            candidate_policy='research_only', auto_capture=request.auto_capture,
            **(dict(capture_policy=request.capture_policy, capture_history=[]) if request.capture_policy else {}),
            hours=request.hours, attempts=request.attempts, attempt=0, expires=now + request.hours * 3600,
            binding=os.environ['PAA_AGH_BINDING'], phase='starting', detail='仅研究本轮原版热点，保留公开经验检索。'
            + ('已授权多次按需补采。' if request.capture_policy else '已授权一次投影补采。' if request.auto_capture else '不额外补采。'),
            logs=['本实验已授权自动审批，仅在预算内实测通过静态检查的补丁。'] if request.approval == 'auto' else []))


def read(rid):
    with database() as db:
        return get(db, rid)


def validate(state, *, resuming=False):
    if not state or not _bound(state['binding']):
        raise StageReviewError('当前模型账户或实验站点与任务不符')
    if 'paused_at' in state and not resuming:
        raise StageReviewError('实验已暂停，请先恢复运行。')
    if state['expires'] <= state.get('paused_at', time.time()):
        raise StageReviewError('本轮自动推进时间已用尽')
    if state['phase'] in ('rejected', 'expired', 'done'):
        raise StageReviewError('本轮已结束，不能继续自动开发')


def _record(item, status, detail, **fields):
    history = item.setdefault('history', [])
    if not history or history[-1]['attempt'] != item['attempt']:
        history.append(dict(attempt=item['attempt'], hasDrafts=False))
    history[-1].update(status=status, detail=detail[:480], **fields)


def _transition(item, phase, detail):
    item.update(phase=phase, detail=detail[:480])
    if phase in ('done', 'rejected'):
        item['finished_at'] = time.time()
    item['logs'] = [*item['logs'][-14:], item['detail']]
    if item.get('inflight') and phase in ('held', 'expired', 'paused'):
        _uncertain(item)
    if item.get('demand_inflight') and phase in ('held', 'expired', 'paused'):
        item['capture_history'][-1]['status'] = 'unknown'


def _uncertain(item):
    if item.get('history') and item['history'][-1]['status'] == 'measuring':
        _record(item, 'unknown', '未收到确定的 GPU 实测回执，禁止自动重试。')


def start_capture(rid, attempt, fingerprint, request):
    with database() as db:
        db.execute('BEGIN IMMEDIATE')
        item = get(db, rid)
        validate(item)
        if (item.get('candidate_policy') != 'research_only' or item.get('auto_capture') is not True
                or item.get('capture_policy') != 'on_demand' or item.get('fingerprint') != fingerprint
                or item['phase'] not in ('coding', 'repair') or item.get('pending') or item.get('inflight')
                or item.get('demand_inflight') or not item['attempt'] + 1 == attempt <= item['attempts']):
            raise StageReviewError('本轮未授权按需补采或草稿状态已变化。')
        item['capture_history'].append(dict(request, attempt=attempt, status='checking'))
        item['demand_inflight'] = True
        _transition(item, 'capture_check', f'第 {attempt} 版：核对按需补采请求。' + request['reason'])
        put(db, rid, item)
        return len(item['capture_history'])


def finish_capture(rid, sequence, result, fingerprint, detail):
    with database() as db:
        db.execute('BEGIN IMMEDIATE')
        item = get(db, rid)
        if not item or not item.get('demand_inflight') or len(item['capture_history']) != sequence:
            raise StageReviewError('按需补采记录已变化，停止开发。')
        item['capture_history'][-1].update(result)
        item.update(demand_inflight=False, fingerprint=fingerprint)
        if item['phase'] == 'capture_check':
            _transition(item, 'held' if result['status'] == 'blocked' else 'analysis', detail)
        put(db, rid, item)
        return item['phase'] == 'analysis'


def update(rid, phase, detail, *, result=None, stopped=False, **fields):
    with database() as db:
        db.execute('BEGIN IMMEDIATE')
        item = get(db, rid)
        if result == 'validating':
            validate(item)
            # Count the submitted files and persist that exact version together.
            expected = item['attempt'] + (0 if item.get('pending') else 1)
            if (item['phase'] not in ('coding', 'repair', 'lookup') or item.get('inflight') or item.get('demand_inflight')
                    or fields['attempt'] != expected or not 1 <= expected <= item['attempts']):
                raise StageReviewError('实验已暂停或提交状态已变化，未接受本次草稿。')
        if not item or 'paused_at' in item or item['phase'] in ('rejected', 'expired', 'done'):
            return
        item.update(fields)
        if result:
            _record(item, result, detail)
            if result == 'timeout':
                item['retry_package'] = item['history'][-1]['digest']
            if result == 'validating':
                # A paused attempt may be staged again, never with different code.
                key = (rid, item['attempt'])
                saved = db.execute('INSERT OR IGNORE INTO attempt_files VALUES (?,?,?)',
                                   (*key, json.dumps(item['drafts'], ensure_ascii=False)))
                if not saved.rowcount:
                    prior = db.execute('SELECT drafts FROM attempt_files WHERE run=? AND attempt=?', key).fetchone()
                    if json.loads(prior[0]) != item['drafts']:
                        raise StageReviewError('恢复的草稿与该轮记录不符，停止执行')
                item['history'][-1]['hasDrafts'] = True
        now = time.time()
        if item['expires'] <= now:
            _transition(item, 'expired', '达到时间上限，已停止自动推进。')
        else:
            if stopped:
                item['paused_at'] = now
            # S3 may have recorded a more specific failure before the driver exited.
            if not stopped or item['phase'] not in ('held', 'idle_timeout', 'probe_timeout'):
                _transition(item, phase, detail)
        put(db, rid, item)


def _approve(item):
    item.pop('retry_package', None)
    label = '自动审批' if item.get('approval') == 'auto' else '人工审批'
    detail = f"第 {item['attempt']} 轮{label}通过，正在 GPU 上使用真实层权重验证该补丁。"
    _record(item, 'measuring', detail, approvedAt=int(time.time()))
    _transition(item, 'measuring', detail)
    item.update(inflight=True, pending=False)


def authorize(rid, staged, drafts, attempt, digest):
    # Both paths commit the exact staged package and its approval before dispatch.
    if (not isinstance(staged, dict) or not re.fullmatch(r'DEV_[A-F0-9]{16}', str(staged.get('cid')))
            or not re.fullmatch(r'[0-9a-f]{64}', str(staged.get('hash')))):
        raise StageReviewError('未获得有效的候选编号或代码指纹，停止执行')
    with database() as db:
        db.execute('BEGIN IMMEDIATE')
        item = get(db, rid)
        validate(item)
        if (item['mode'] != 'autonomous' or item['phase'] != 'validating' or not item.get('pending')
                or item.get('inflight') or item['attempt'] != attempt or not 1 <= attempt <= item['attempts']
                or item['drafts'] != drafts):
            raise StageReviewError('当前轮次或代码已变化，未授权执行')
        if item.get('retry_package') and (item['retry_package'] != staged['hash'] or item['candidate'] != staged['cid']):
            raise StageReviewError('重新核对的代码与超时版本不一致，未授权重测。')
        item.update(hash=digest, candidate=staged['cid'])
        detail = f'第 {attempt} 轮通过静态检查，等待人工核对并批准 GPU 执行。'
        _record(item, 'approval', detail, candidate=staged['cid'], digest=staged['hash'])
        if item.get('approval', 'manual') == 'auto':
            _approve(item)
        else:
            _transition(item, 'approval', detail)
        put(db, rid, item)


def decision(rid, digest, choice):
    with database() as db:
        db.execute('BEGIN IMMEDIATE')
        item = get(db, rid)
        validate(item)
        if (item.get('approval', 'manual') != 'manual' or item['phase'] != 'approval'
                or not secrets.compare_digest(item['hash'], digest)
                or choice not in ('approve', 'reject')):
            raise StageReviewError('候选已变更或已有决定，请刷新进度')
        if choice == 'approve':
            _approve(item)
        else:
            _transition(item, 'rejected', '已拒绝当前版本，未批准执行。')
            _record(item, 'rejected', item['detail'])
        put(db, rid, item)
    return {'ok': True}


def pause(rid):
    update(rid, 'paused', '已暂停计时，恢复后需重新核对未测量的草稿。', stopped=True, hash='')


def launch(rid, env):
    from .auto_drive import start_driver
    try:
        # An idempotent retry of a failed first launch spends only the remaining time.
        with restarting(rid):
            start_driver(rid, env)
    except HTTPException:
        update(rid, 'held', '自动推进启动失败，已保留实验记录。', stopped=True)
        raise


@contextmanager
def restarting(rid):
    # Hold the local write lock only across Popen, never across SSH. Failure
    # rolls the deadline back along with the phase and the original pause.
    with database() as db:
        db.execute('BEGIN IMMEDIATE')
        item = get(db, rid)
        if item and 'paused_at' in item:
            validate(item, resuming=True)
            item['expires'] += max(0, time.time() - item.pop('paused_at'))
            _transition(item, 'starting', '已恢复计时，沿用本次实验的剩余时限。')
            put(db, rid, item)
        yield


def driver_policy(rid):
    # A just-spawned driver must not read the pre-commit paused snapshot.
    with database() as db:
        db.execute('BEGIN IMMEDIATE')
        return get(db, rid)


def resume(rid, row=None):
    state = read(rid)
    if row is not None and (row.get('candidate_policy') == 'research_only' or (state or {}).get('candidate_policy')):
        if (not state or state.get('candidate_policy') != 'research_only' or row.get('candidate_policy') != 'research_only'
                or row.get('auto_capture') is not state['auto_capture'] or row.get('capture_policy') != state.get('capture_policy')):
            raise HTTPException(409, '原实验策略或补采授权不一致，请使用原配置核对任务。')
    if state:
        try:
            validate(state, resuming=True)
        except StageReviewError as error:
            raise HTTPException(409, str(error)) from error
        if state.get('demand_inflight'):
            raise HTTPException(409, '上次补采没有确定回执，禁止自动重放。')
        if state.get('inflight'):
            raise HTTPException(409, '上次实测未收到确定回执，不能自动重试。')


def forget(rid):
    with database() as db:
        db.execute('DELETE FROM automation WHERE run=?', (rid,))
        db.execute('DELETE FROM attempt_files WHERE run=?', (rid,))


def attempt_drafts(rid, number):
    # Reading past attempts is allowed after expiry, but not across site/model bindings.
    with database() as db:
        db.execute('BEGIN')
        item = get(db, rid)
        if item and _bound(item['binding']):
            row = db.execute('SELECT drafts FROM attempt_files WHERE run=? AND attempt=?', (rid, number)).fetchone()
            if row:
                return {'drafts': json.loads(row[0])}
    raise HTTPException(404, '当前配置下无可查看的该轮代码。')


def allow_stage(rid, action):
    if action in ('pause', 'resume'):
        return True
    state = read(rid)
    if not state:
        return True
    if state['mode'] == 'autonomous' and action in ('s3', 's3/review'):
        return False
    from .task_execution import is_active
    return not is_active('paa:' + rid)


def describe(row):
    rid = row.get('run_id', '')
    if not re.fullmatch(r'\d{8}-api-[a-f0-9]{24}', rid):
        return row
    state = read(rid)
    if not state:
        return row
    if not _bound(state.pop('binding')):
        row['automation'] = {k: state[k] for k in ('mode', 'hours', 'attempt', 'attempts')}
        row['automation'].update(phase='held', detail='请恢复创建实验时的模型账户和站点配置。')
        if row.get('control') == 'resume':
            row.pop('control')
        return row
    now = state.get('paused_at', state.get('finished_at', time.time()))
    if 'hours' in state and (state['phase'] not in ('done', 'rejected') or 'finished_at' in state):
        limit = state['hours'] * 3600
        used = limit - max(0, state['expires'] - now)
        state['elapsed_minutes'] = max(0, int(used // 60))
        state['clock_paused'] = 'paused_at' in state
    if state['phase'] not in ('done', 'rejected', 'expired'):
        from .task_execution import is_active
        if state['expires'] <= now:
            state.update(phase='expired', detail='自动推进时间已用尽。')
        elif state['phase'] in ('idle_timeout', 'probe_timeout'):
            if row.get('managed') and row.get('next_stage') == 'S3' and not is_active('paa:' + rid):
                row['control'] = 'resume'
        elif row.get('status') in ('paused', 'pausing') and state['phase'] != 'held':
            state.update(phase='paused', detail='实验已暂停，请在恢复后重新核对候选。')
        elif row.get('managed') and (row.get('next_stage') == 'S3' or row.get('control') == 'resume'):
            active = is_active('paa:' + rid)
            if active and state['phase'] == 'capture_check':
                progress = (row.get('s3') or {}).get('development') or {}
                step = progress.get('step')
                if progress.get('status') == 'running' and step in ('capture', 'capture_analysis'):
                    if state.get('demand_inflight'):
                        state['capture_history'][-1]['status'] = 'replay' if step == 'capture' else 'analysis'
                        state.update(phase=step, detail='正在回放原版冻结负载。' if step == 'capture' else '正在分析热点统计和核验补采证据。')
                    else:
                        state.update(phase=step, detail='正在使用原版模型补采逐层数据。' if step == 'capture'
                                     else '正在核验回放报告并配对原版热点。')
            if row.get('next_stage') == 'S3':
                row['control'] = 'pause' if active else 'resume'
            if not active and state['phase'] not in ('held', 'paused'):
                state.update(phase='paused', detail='推进器已退出，请恢复实验再核对候选。')
    if state.get('demand_inflight') and state['phase'] not in ('capture_check', 'capture', 'capture_analysis'):
        state['capture_history'][-1]['status'] = 'unknown'
        state['detail'] = '上次按需补采没有确定回执，已保留现场，禁止自动重放。'
    if row.get('control') == 'resume' and (state['phase'] in ('done', 'rejected', 'expired')
                                           or state.get('inflight') or state.get('demand_inflight')):
        row.pop('control')
    if state.get('inflight') and state['phase'] != 'measuring':
        _uncertain(state)
    row['automation'] = state
    return row
