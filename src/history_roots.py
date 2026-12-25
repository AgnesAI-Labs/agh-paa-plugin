"""Enumerate only the current managed SSH user's sibling experiment partitions."""
import os
from pathlib import Path
import re
import stat


def handle(req):
    owner = req['owner']
    workspace = Path.home() / '.agh/paa' / owner
    parent = Path(req['parent'])
    if (workspace != Path(req['workspace']) or not re.fullmatch('[0-9a-f]{32}', owner)
            or (parent != workspace / 'runs' and parent.name != owner)
            or not parent.is_absolute() or parent.resolve() != parent):
        raise ValueError('历史实验目录与当前用户不匹配。')
    if not parent.exists():
        return {'items': []}
    info = parent.stat()
    if info.st_uid != os.geteuid() or info.st_mode & 0o022:
        raise ValueError('历史实验目录的所有者或权限不安全。')
    items = []
    with os.scandir(parent) as roots:
        for root in roots:
            if not re.fullmatch('[0-9a-f]{64}', root.name) or root.name == req['active']:
                continue
            meta = root.stat(follow_symlinks=False)
            if not stat.S_ISDIR(meta.st_mode) or meta.st_uid != os.geteuid() or meta.st_mode & 0o022:
                continue
            with os.scandir(root.path) as entries:
                populated = any(re.fullmatch('[0-9]{8}-api-[0-9a-f]{24}', row.name)
                                and row.is_dir(follow_symlinks=False)
                                and not os.path.lexists(Path(row.path) / '.api-deleted') for row in entries)
            items.append({'release': root.name, 'modified': int(meta.st_mtime), 'populated': populated})
    return {'items': sorted(items, key=lambda row: row['modified'], reverse=True)}
