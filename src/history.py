"""Read routes embedded in the private launcher, never loaded from an old release."""
from contextlib import ExitStack, closing
import shutil
import sqlite3
import subprocess
import tempfile


# Page on the experiment host, before opening evidence or sending snapshots over SSH.
# The engine passes limit as a single argv item. Its own single-run reads still pass '1'.
_RUN_PAGE = '''    from itertools import islice

    def ordered_runs(configured):
        pinned = configured[0][0].resolve() if configured else None
        if pinned:
            if pinned.parent == root and visible_managed(pinned):
                yield pinned, True
            else:
                yield configured[0]
        if root is not None and root.is_dir():
            for name in sorted(os.listdir(root), reverse=True):
                path = root / name
                if path != pinned and visible_managed(path):
                    yield path, True

    count, _, skip = limit.partition(':')
    offset = int(skip or 0)
    paths = islice(ordered_runs(paths), offset, offset + int(count))'''


def _paged_snapshot(script):
    start = script.index('    if root is not None and root.is_dir():')
    last = '    paths = list(unique_paths.values())[:int(limit)]'
    end = script.index(last, start) + len(last)
    return script[:start] + _RUN_PAGE + script[end:]


# Runs are data, not import roots. Check the selected directory again on the
# reader host, and reject redirected files even for stage helpers which open
# their inputs directly rather than through snapshot's confined read().
_ARCHIVE_GUARD = '''
from pathlib import Path
for selected in sys.argv[1:3]:
    if selected and Path(selected).resolve() != Path(selected):
        sys.exit(4)

_original_open = Path.open
def archive_open(path, mode='r', *args, **kwargs):
    if mode not in ('r', 'rb') or path.resolve() != path or (path.exists() and not path.is_file()):
        raise ValueError('历史记录文件不可重定向')
    return _original_open(path, mode, *args, **kwargs)
Path.open = archive_open
'''


def _archive_runs(run_dir, root, run_id, mode, limit):
    # Match the provisioner's constant, isolated SSH command. No environment,
    # interpreter, driver or module from the archived installation is used.
    args = [run_dir, root, run_id, mode, str(limit)]
    script = f'import sys\nsys.argv[1:] = {args!a}\n' + _ARCHIVE_GUARD + paa.READ_SNAPSHOT
    target = os.getenv('PAA_SSH_TARGET')
    if target:
        command = ['ssh', '-T', '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=yes',
                   '-o', 'ConnectTimeout=5', '-o', 'UpdateHostKeys=no', '-o', 'ClearAllForwardings=yes',
                   '-o', 'ForwardAgent=no', '-p', os.getenv('PAA_SSH_PORT', '22')]
        if key := os.getenv('PAA_SSH_KEY'):
            command.extend(['-i', key])
        command.extend(['--', target, os.getenv('PAA_REMOTE_COMMAND', 'python3 -I -S -B') + ' -'])
    else:
        command = [sys.executable, '-I', '-S', '-B', '-X', 'utf8', '-']
    try:
        result = subprocess.run(command, input=script.encode(), capture_output=True, timeout=12)
        if result.returncode == 4:
            raise HTTPException(404, '历史实验不存在')
        result.check_returncode()
        rows = json.loads(result.stdout)
    except (OSError, ValueError, subprocess.SubprocessError) as error:
        raise HTTPException(502, '读取历史实验失败') from error
    # Deliberately skip _query_runs' driver lock probes and AGH state initialization.
    for row in rows:
        paa._resolve_delivery(row)
        row.pop('control', None)
        if (row.get('s3') or {}).get('blocked'):
            row['reason'] = row['s3']['reason']
    return rows


def _archive_db(stack, path):
    if path.is_symlink() or not path.is_file():
        return None
    # Even mode=ro can create SQLite sidecars. immutable=1 avoids that, but
    # ignores committed, uncheckpointed WAL frames. Recover those privately.
    options = '?mode=ro&immutable=1'
    wal = path.with_name(path.name + '-wal')
    if wal.is_file() and not wal.is_symlink() and wal.stat().st_size:
        directory = Path(stack.enter_context(tempfile.TemporaryDirectory()))
        shutil.copyfile(path, directory / path.name)
        shutil.copyfile(wal, directory / wal.name)
        path = directory / path.name
        options = '?mode=ro'
    db = stack.enter_context(closing(sqlite3.connect(path.as_uri() + options, uri=True)))
    db.row_factory = sqlite3.Row
    db.execute('PRAGMA trusted_schema=OFF')
    return db


def _has_table(db, name):
    return db is not None and db.execute(
        "SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?", (name,)).fetchone() is not None


def _page(name, rows, limit):
    if len(rows) > limit:
        rows.pop()
        return {name: rows, 'hasMore': True}
    return {name: rows}


_AUTOMATION = ('mode approval hours attempts attempt phase detail logs history drafts hash candidate '
               'candidate_policy auto_capture capture_policy capture_history capture_result inflight demand_inflight').split()


def _read_routes(archive, stack):
    from fastapi import FastAPI, Query

    pages = FastAPI(openapi_url=None)
    paa.READ_SNAPSHOT = _paged_snapshot(paa.READ_SNAPSHOT)

    @pages.get('/v1/paa/runs')
    def runs(offset: int = Query(0, ge=0, le=2147483647)):
        directory, root = os.getenv('PAA_RUN_DIR', ''), os.getenv('PAA_RUNS_ROOT', '')
        if not directory and not root:
            raise HTTPException(503, '未配置 PAA run')
        return _page('runs', paa._query_runs(directory, root, '', 'status', f'21:{offset}'), 20)

    @pages.get('/v1/tasks')
    async def tasks(limit: int = Query(20, ge=1, le=100), offset: int = Query(0, ge=0, le=2147483647)):
        db = archived_tasks if archive else store._conn()
        if db is None:
            return {'tasks': []}
        rows = db.execute('SELECT task_id,status,stage,progress,model,objective,created_at FROM tasks '
                          'ORDER BY created_at DESC, rowid LIMIT ? OFFSET ?', (limit + 1, offset))
        return _page('tasks', [dict(row) for row in rows], limit)

    if not archive:
        return pages

    # This is an independent GET allowlist. Never mount the engine app or run
    # its lifespan: store.init() changes the status of interrupted tasks.
    paa._query_runs = _archive_runs
    archived_tasks = _archive_db(stack, store.DB_PATH)
    if _has_table(archived_tasks, 'tasks'):
        store._conn = lambda: archived_tasks
        pages.get('/internal/task/{task_id}')(linked_task)
        pages.get('/v1/tasks/{task_id}')(main.get_task)
        pages.get('/v1/tasks/{task_id}/report')(main.get_report)
    else:
        archived_tasks = None

    automation = _archive_db(stack, store.DB_PATH.with_name('agh-automation.db'))
    has_automation = _has_table(automation, 'automation')

    async def detail(run_id, report):
        row = await asyncio.to_thread(paa._read_snapshot, run_id, report=report)
        if has_automation and row.get('managed'):
            record = automation.execute('SELECT state FROM automation WHERE run=?', (run_id,)).fetchone()
            if record:
                state = json.loads(record[0])
                row['automation'] = {key: state[key] for key in _AUTOMATION if key in state}
        return row

    @pages.get('/v1/paa/runs/{run_id}')
    async def run(run_id: str):
        return await detail(run_id, False)

    @pages.get('/v1/paa/runs/{run_id}/report')
    async def report(run_id: str):
        return await detail(run_id, True)

    # Keep the current engine's evidence, sealed report and delivery checks,
    # including the second snapshot and archive digest check on ZIP download.
    pages.get('/v1/paa/runs/{run_id}/s7/report')(paa.get_s7_report)
    pages.get('/v1/paa/runs/{run_id}/s7/patch')(paa.download_patch)

    @pages.get('/internal/attempt/{run_id}/{number}')
    async def drafts(run_id: str, number: int):
        if has_automation and paa.MANAGED_RUN_ID.fullmatch(run_id) and _has_table(automation, 'attempt_files'):
            row = automation.execute('SELECT drafts FROM attempt_files JOIN automation USING(run) '
                                     'WHERE run=? AND attempt=?', (run_id, number)).fetchone()
            if row:
                return {'drafts': json.loads(row[0])}
        raise HTTPException(404, '历史实验没有该轮代码。')

    return pages
