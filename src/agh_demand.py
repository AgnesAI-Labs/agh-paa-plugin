"""Keep S3 evidence requests separate from draft submission and approval."""
import json
import re

from . import agh_remote as remote, agh_runs as runs
from .capture_history import public_rows
from .development import note
from .opencode_stage import StageReviewError


SUMMARY = 'context/captures.json'
INSTRUCTION = ('本轮允许按需补采。先读 context/hotspots.json；如果有 context/captures.json，必须完整阅读。'
               '证据不足时可单独返回 capture.json，文件内容如 '
               '{"mode":"latency","lines":[2],"reason":"核实热点的尾延迟"}。仅限本轮 S2 解码热点行号。'
               'latency 优先分析原追踪，仅当原追踪不存在时回放；replay 按冻结负载独立回放原版。'
               '同模式已覆盖的行会复用。不要同时提交草稿或暂停。补采统计不是层归因或提速结论。')


def parse(text):
    if not isinstance(text, str) or len(text.encode()) > 4096:
        raise ValueError()
    data = json.loads(text)
    if (not isinstance(data, dict) or set(data) != {'mode', 'lines', 'reason'}
            or data['mode'] not in ('latency', 'replay') or not isinstance(data['lines'], list)
            or not 1 <= len(data['lines']) <= 100 or any(type(n) is not int or n < 2 for n in data['lines'])
            or not isinstance(data['reason'], str) or not 1 <= len(data['reason'].strip()) <= 480):
        raise ValueError()
    return dict(mode=data['mode'], lines=sorted(set(data['lines'])), reason=note(data['reason']))


def _result(bundle, request, receipt):
    previous = json.loads(bundle['files'][SUMMARY])['captures'] if SUMMARY in bundle['files'] else []
    items = json.loads(receipt['captures'])['captures']
    actual = receipt['actual_mode']
    lines = set(request['lines'])
    covered = {line for entry in previous if entry['mode'] == actual for line in entry['lines']}
    new = sorted(lines - covered)
    if (actual not in (request['mode'], 'replay') or not re.fullmatch('[a-f0-9]{64}', receipt['fingerprint'])
            or new != receipt['collected'] or len(items) != len(previous) + bool(new)
            or items[:len(previous)] != previous or bool(new) != (receipt['fingerprint'] != bundle['fingerprint'])
            or new and (items[-1]['lines'] != new or items[-1]['mode'] != actual)):
        raise ValueError()
    return dict(status='completed' if new else 'reused', actual_mode=actual, collected=new,
                reused=sorted(lines & covered), rows=public_rows(items[-1]['rows'], new) if new else [])


def fulfill(rid, attempt, bundle, request):
    fingerprint = bundle['fingerprint']
    sequence = runs.start_capture(rid, attempt, fingerprint, request)
    # Only a confirmed refusal can clear an outstanding request without new evidence.
    # A dropped connection, process exit or malformed receipt must not trigger replay.
    try:
        receipt = remote.demand(rid, attempt, fingerprint, request)
    except ValueError as error:
        runs.finish_capture(rid, sequence, dict(status='blocked'), fingerprint, note(error))
        raise StageReviewError('按需补采未通过检查：' + note(error)) from error
    try:
        result = _result(bundle, request, receipt)
    except (KeyError, TypeError, ValueError, IndexError, OverflowError) as error:
        raise StageReviewError('按需补采回执不一致，已停止，禁止自动重放。') from error
    detail = '已核验新增的热点统计。' if result['collected'] else '已复用相同模式的全部热点统计。'
    if not runs.finish_capture(rid, sequence, result, receipt['fingerprint'], detail):
        raise StageReviewError('补采后实验已停止，未继续提交草稿。')
    bundle['fingerprint'] = receipt['fingerprint']
    bundle['files'][SUMMARY] = receipt['captures']
    return bool(result['collected'])
