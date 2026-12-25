"""Hide a Windows offline snapshot, retaining its files. SSH uses PAA's Linux locks."""
from contextlib import ExitStack
import json
import msvcrt
from pathlib import Path
import re
import stat
import sys


def linked(path):
    try:
        return bool(path.lstat().st_file_attributes & stat.FILE_ATTRIBUTE_REPARSE_POINT)
    except FileNotFoundError:
        return False


def hide(root, run_id):
    if not re.fullmatch(r'[0-9]{8}-api-[0-9a-f]{24}', run_id):
        sys.exit(4)
    run = Path(root).resolve() / run_id
    if linked(run) or not (run / 'state.json').is_file():
        sys.exit(4)
    marker = run / '.api-deleted'
    if linked(marker):
        sys.exit(4)
    if marker.is_file():
        return True
    # Never treat a copied Linux job/queue marker as a lock we can release locally.
    if any((run / name).exists() for name in ('.api-job.json', '.api-queue.lock')):
        return False
    with ExitStack() as stack:
        for name in ('.api-control.lock', '.api-s2.lock', '.api-s4.lock', '.api-s5.lock',
                     '.api-s6.lock', '.drive.lock'):
            path = run / name
            if linked(path):
                sys.exit(4)
            handle = stack.enter_context(path.open('a+b'))
            handle.seek(0)
            try:
                msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
            except PermissionError:
                return False
        try:
            marker.touch(exist_ok=False)
        except FileExistsError:
            return marker.is_file() and not linked(marker)
        return True


print(json.dumps({'deleted': hide(*sys.argv[1:])}))
