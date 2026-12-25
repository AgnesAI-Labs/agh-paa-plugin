"""Remove a managed PAA task from API views while retaining its experiment data."""

DELETE_RUN = r"""
import fcntl
import json
import os
import re
import sys
from contextlib import ExitStack
from pathlib import Path

root, run_id = sys.argv[1:]
run = Path(root).resolve() / run_id
if (not re.fullmatch(r'\d{8}-api-[0-9a-f]{24}', run_id)
        or run.is_symlink() or not (run / 'state.json').is_file()):
    sys.exit(4)

marker = run / '.api-deleted'
if marker.is_file():
    print(json.dumps({'deleted': True}))
    sys.exit(0)

try:
    with ExitStack() as stack:
        # S0/S1 workers lock stage directories; S2 and PAA use lock files.
        for stage in (run / 'S0', run / 'S1'):
            if stage.is_dir():
                fd = os.open(stage, os.O_RDONLY)
                stack.callback(os.close, fd)
                fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        # API 阶段工作进程排队和执行期间持锁，删除必须等待。
        for name in ('.api-s2.lock', '.api-s4.lock', '.api-s5.lock', '.api-s6.lock', '.drive.lock'):
            fd = stack.enter_context((run / name).open('a'))
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        marker.touch(exist_ok=True)
except BlockingIOError:
    print(json.dumps({'deleted': False}))
else:
    print(json.dumps({'deleted': True}))
"""
