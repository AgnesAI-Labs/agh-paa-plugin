"""同一数据库中的同一任务只能由一个后台驱动执行。"""
from contextlib import contextmanager
from functools import wraps
import hashlib
import os

from . import store


@contextmanager
def claim(task_id):
    # 新增：使用系统文件锁，进程退出后自动释放，不靠业务状态猜是否仍在运行。
    directory = store.DB_PATH.with_name(store.DB_PATH.stem + "-drivers")
    directory.mkdir(parents=True, exist_ok=True)
    path = directory / (hashlib.sha256(task_id.encode()).hexdigest() + ".lock")
    with path.open("a+b") as handle:
        handle.seek(0, os.SEEK_END)
        if handle.tell() == 0:
            handle.write(b"\0")
            handle.flush()
        handle.seek(0)
        if os.name == "nt":
            import msvcrt
            lock = lambda: msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
            unlock = lambda: msvcrt.locking(handle.fileno(), msvcrt.LK_UNLCK, 1)
        else:
            import fcntl
            lock = lambda: fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
            unlock = lambda: fcntl.flock(handle, fcntl.LOCK_UN)
        try:
            lock()
        except (BlockingIOError, PermissionError):
            yield False
        else:
            try:
                yield True
            finally:
                handle.seek(0)
                unlock()


def is_active(task_id):
    with claim(task_id) as acquired:
        return not acquired


def exclusive(function):
    @wraps(function)
    async def guarded(task_id, **kwargs):
        with claim(task_id) as acquired:
            if acquired:
                return await function(task_id, **kwargs)
    return guarded
