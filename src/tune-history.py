"""Read-only SSH entry point appended to tuner.py, not part of the installed runner."""


def _tune_entries(root):
    with os.scandir(_private(root)) as entries:
        for entry in entries:
            if not _ID.fullmatch(entry.name) or not entry.is_dir(follow_symlinks=False):
                continue
            job = Path(entry.path)
            # A launcher may have created the directory but not published its first result.
            try:
                mode = (job / 'result.json').lstat().st_mode
            except FileNotFoundError:
                continue
            if stat.S_ISREG(mode):
                yield entry.stat(follow_symlinks=False).st_mtime_ns, job


def handle(req):
    offset = req.get('offset', 0)
    if req.get('action') != 'list' or type(offset) is not int or offset < 0:
        raise _Problem('调优任务分页参数无效。')
    try:
        root = _private(_absolute(req.get('workspace'))) / 'tuning'
        if not root.exists() and not root.is_symlink():
            return {'jobs': [], 'hasMore': False}
        end = offset + 20
        entries = heapq.nlargest(end + 1, _tune_entries(root))
        return {'jobs': [_status(job) for _, job in entries[offset:end]], 'hasMore': len(entries) > end}
    except _Problem:
        raise
    except (OSError, ValueError, RuntimeError, KeyError):
        raise _Problem('调优任务、文件或路径无效，请检查远端工作区和权限。') from None
