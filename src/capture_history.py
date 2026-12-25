"""Read-only UI projection of local OpenCode receipts, never raw traces or tool usage."""
import json
import math
import os
from pathlib import Path
import re


METRICS = 'line count bs total_ms mean_us p50_us p95_us max_us ctx_min ctx_p50 ctx_max'.split()


def public_rows(rows, lines):
    if [row['line'] for row in rows] != lines:
        raise ValueError('补采行与请求不一致')
    result = [{key: row[key] for key in METRICS} for row in rows]
    if any(type(v) not in (float, int) or not math.isfinite(v) or v < 0 for row in result for v in row.values()):
        raise ValueError('补采统计无效')
    return result


def _read(path):
    if path.resolve() != path or not path.is_file() or path.stat().st_size > 1024 * 1024:
        raise ValueError('补采记录无效')
    return json.loads(path.read_bytes())


def local_history(rid, owner=None):
    if (os.getenv('PAA_SSH_TARGET') or not os.getenv('PAA_RUNS_ROOT')
            or not re.fullmatch(r'\d{8}-api-[a-f0-9]{24}', rid or '')):
        return []
    run = Path(os.environ['PAA_RUNS_ROOT']).resolve() / rid
    folder = run / 'S3/development'
    history = []
    try:
        if folder.resolve() != folder or not (folder / 'captures.json').is_file():
            return []
        from .dev_s4 import verify_demand_capture
        from .dev_candidate import sha
        state = _read(run / 'state.json')
        if owner and state.get('task_owner') != owner:
            return []
        summary = folder / 'captures.json'
        items = _read(summary)['captures']
        verify_demand_capture(run, state, dict(demand_sha256=sha(summary)))
        # Both pending-N (paused) and N (submitted) retain numbered requests.
        covered = {'latency': set(), 'replay': set()}
        index = 0
        for session in sorted(folder.iterdir()):
            if not session.name.isdecimal() or session.is_symlink() or not session.is_dir():
                continue
            for trial in sorted(session.iterdir()):
                if not re.fullmatch(r'(pending-)?[1-3]', trial.name) or trial.is_symlink() or not trial.is_dir():
                    continue
                requests = (p for p in trial.glob('request-*.json') if re.fullmatch(r'request-\d+\.json', p.name))
                for path in sorted(requests, key=lambda p: int(p.stem[8:])):
                    data = _read(path)
                    mode, lines = data['mode'], sorted(set(data['lines']))
                    actual = mode
                    rows, new = [], []
                    if data['reused']:
                        if mode == 'latency' and not set(lines) <= covered[mode]:
                            actual = 'replay'
                    else:
                        item = items[index]
                        index += 1
                        actual, new = item['mode'], item['lines']
                        if new != sorted(set(lines) - covered[actual]):
                            return history
                        rows = public_rows(item['rows'], new)
                        covered[actual].update(new)
                    if not set(lines) <= covered[actual] or mode not in ('latency', actual):
                        return history
                    history.append(dict(attempt=int(trial.name[-1]), mode=mode, actual_mode=actual, lines=lines,
                                        reason=data['reason'][:480], status='completed' if new else 'reused',
                                        collected=new, reused=sorted(set(lines) - set(new)), rows=rows))
    except (OSError, ValueError, KeyError, TypeError, IndexError, OverflowError):
        # A rename during polling must not make the whole experiment unavailable.
        return history
    return history
