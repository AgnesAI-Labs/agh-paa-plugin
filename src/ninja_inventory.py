"""Shared static inventory for discovery and manual site diagnostics."""
from itertools import islice
import os
from pathlib import Path
import re
import stat
import sys


def entries(root, limit):
    try:
        with os.scandir(root) as items:
            for item in islice(items, limit):
                yield Path(item.path)
    except OSError:
        return


def regular(path):
    try:
        info = path.lstat()
        return stat.S_ISREG(info.st_mode) and info.st_size > 0 and os.access(path, os.R_OK)
    except OSError:
        return False


def read_file(path, limit, prefix=False):
    def opener(name, flags):
        return os.open(name, flags | os.O_NONBLOCK | os.O_NOFOLLOW)

    try:
        if not regular(path):
            return b''
        with open(path, 'rb', opener=opener) as stream:
            info = os.fstat(stream.fileno())
            if stat.S_ISREG(info.st_mode) and (prefix or info.st_size <= limit):
                data = stream.read(limit if prefix else limit + 1)
                if len(data) <= limit:
                    return data
    except OSError:
        pass
    return b''


def _site_packages(python, binary):
    prefix = Path(python).parent.parent
    cfg = read_file(prefix / 'pyvenv.cfg', 16384).decode('ascii', 'ignore')
    match = re.search(r'(?m)^version(?:_info)?\s*=\s*(3\.\d+)\b', cfg)
    if not match:
        match = re.fullmatch(r'python(3\.\d+)', binary.name)
    if match:
        abi = match[1]
    elif python == sys.executable:
        abi = '%d.%d' % sys.version_info[:2]
    else:
        dirs = [d for d in entries(prefix / 'lib', 256) if re.fullmatch(r'python3\.\d+', d.name)]
        if len(dirs) != 1:
            return None
        abi = dirs[0].name[6:]
    return prefix / 'lib' / ('python' + abi) / 'site-packages'


def _ninja_version(item):
    # Only read metadata inside this prefix, never a linked package tree or a package body.
    try:
        if any(path.is_symlink() for path in (item, *islice(item.parents, 3))):
            return ''
    except OSError:
        return ''
    header = read_file(item / 'METADATA', 4096, prefix=True).replace(b'\r\n', b'\n').partition(b'\n\n')[0]
    if not re.search(rb'(?im)^Name: ninja$', header):
        return ''
    version = re.search(rb'(?im)^Version: ([0-9]{1,6}(?:\.[0-9]{1,6}){1,4}(?:(?:\.post|\.dev|a|b|rc)[0-9]{1,6})?)$', header)
    return version[1].decode('ascii') if version else ''


def _ninja_inventory(python, version=None):
    if not python.isprintable() or ':' in python or '..' in Path(python).parts:
        return False, '推理路径不规范，无法静态检查 ninja。'
    blocked = ''
    for folder in _inference_path(python).split(':'):
        path = Path(folder) / 'ninja'
        try:
            mode = path.stat().st_mode
        except OSError:
            continue
        # diagnostics.js caps the whole detail at 500 UTF-16 code units.
        name = str(path)
        if len(name) > 170:
            name = name[:80] + '…' + name[-85:]
        if not stat.S_ISREG(mode) or not os.access(path, os.X_OK):
            blocked = blocked or name
            continue
        if path.parent != Path(python).parent:
            version = ''
        break
    else:
        name = ''
    if version is None:
        site = _site_packages(python, Path(os.path.realpath(python)))
        if site:
            version = next((_ninja_version(item) for item in entries(site, 8192)
                            if item.name.lower().startswith('ninja-') and item.name.endswith('.dist-info')), '')
    if name:
        package = '包版本 ' + version if version else '版本未知'
        return True, f'{name} 有执行权限，{package}。未运行命令，可在 L3 依赖检查中验证实际版本。'
    reason = f'{blocked} 不可执行' if blocked else '推理 PATH 中未找到 ninja'
    package = f'（推理环境包版本 {version}）' if version else ''
    return False, f'{reason}{package}。需要 JIT 时请在推理环境安装 ninja 并检查执行权限，再用 L3 验证版本。'
