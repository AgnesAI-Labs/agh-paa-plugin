"""Read-only SSH guard for detached tuning and initialization workers."""
from contextlib import contextmanager, ExitStack
import fcntl
import os
from pathlib import Path
import re
import stat


_ERROR = '无法安全确认远端任务状态，请检查工作区路径和权限。'
_JOB = re.compile('[0-9a-f]{32}')
_RELEASE = re.compile('[0-9a-f]{64}')


@contextmanager
def _directory(parent, name, *, optional=False, private=True):
    try:
        fd = os.open(name, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=parent)
    except FileNotFoundError:
        if not optional:
            raise
        yield None
        return
    try:
        if private:
            info = os.fstat(fd)
            if info.st_uid != os.geteuid() or stat.S_IMODE(info.st_mode) != 0o700:
                raise ValueError(_ERROR)
        yield fd
    finally:
        os.close(fd)


def _locked(fd):
    try:
        fcntl.flock(fd, fcntl.LOCK_SH | fcntl.LOCK_NB)
    except BlockingIOError:
        return True
    return False


def _jobs_busy(root):
    with os.scandir(root) as entries:
        for entry in entries:
            if _JOB.fullmatch(entry.name):
                with _directory(root, entry.name) as job:
                    if _locked(job):
                        return True
    return False


def _busy(path):
    parts = Path(path).parts
    if len(parts) < 2 or parts[0] != '/' or str(Path(path)) != path or '..' in parts:
        raise ValueError(_ERROR)
    # Release provisioning also requires the managed .agh/paa parents to be private.
    first_private = len(parts) - (3 if parts[-3:-1] == ('.agh', 'paa') else 1)
    with ExitStack() as stack:
        workspace = None
        for index, name in enumerate(parts):
            workspace = stack.enter_context(_directory(workspace, name, optional=True,
                                                       private=index >= first_private))
            if workspace is None:
                return False
        with _directory(workspace, 'tuning', optional=True) as tuning:
            if tuning is not None and _jobs_busy(tuning):
                return True
        with _directory(workspace, 'bootstrap', optional=True) as bootstrap:
            if bootstrap is not None:
                with os.scandir(bootstrap) as entries:
                    for entry in entries:
                        if _RELEASE.fullmatch(entry.name):
                            with _directory(bootstrap, entry.name) as release:
                                # Hold the shared release lock throughout the job scan.
                                if _locked(release) or _jobs_busy(release):
                                    return True
        return False


def handle(req):
    path = req.get('workspace')
    if not isinstance(path, str) or not path.isprintable():
        raise ValueError(_ERROR)
    try:
        return {'busy': _busy(path)}
    except OSError:
        raise ValueError(_ERROR) from None
