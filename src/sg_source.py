"""Shared by the SSH inventory and the installed runner. Never import the checkout."""
import errno
import hashlib
import os
from pathlib import Path
import re
import stat
import subprocess


_SG_VERSION = r'[0-9][0-9A-Za-z.+_!-]{0,63}'


def _sg_file(path, allow_empty=False):
    try:
        info = path.lstat()
        return stat.S_ISREG(info.st_mode) and (allow_empty or info.st_size > 0) and os.access(path, os.R_OK)
    except OSError:
        return False


def sg_benchmark(package, check=_sg_file):
    for name in ('bench_one_batch', 'benchmark/one_batch'):
        entry = package / name
        if check(entry.with_suffix('.py')) or check(entry / '__main__.py'):
            return 'sglang.' + name.replace('/', '.')
    return ''


def _sg_git(root, *args):
    # `status`/`diff` can run repository-defined filters, even with hooks disabled.
    try:
        raw = subprocess.check_output(['git', '-C', str(root), '-c', 'core.fsmonitor=false',
                                       '-c', 'core.hooksPath=/dev/null', *args], timeout=2,
                                      stdin=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                                      env={'PATH': os.defpath, 'GIT_OPTIONAL_LOCKS': '0', 'GIT_NO_LAZY_FETCH': '1',
                                           'GIT_CONFIG_GLOBAL': os.devnull, 'GIT_CONFIG_NOSYSTEM': '1',
                                           'GIT_ALLOW_PROTOCOL': '', 'GIT_NO_REPLACE_OBJECTS': '1'})
        return raw.strip().decode('ascii')
    except (OSError, UnicodeError, subprocess.SubprocessError):
        return ''


def _sg_open(name, flags):
    return os.open(name, flags | os.O_NONBLOCK | os.O_NOFOLLOW)


def _sg_version(package, root, commit, scan):
    # Generated setuptools-scm files, older static releases, then exact release tags.
    for name in ('_version.py', 'version.py', '__init__.py', '../pyproject.toml'):
        path = package.parent / 'pyproject.toml' if name.startswith('../') else scan.file(package / name)
        if not path or not _sg_file(path):
            continue
        with open(path, 'rb', opener=_sg_open) as stream:
            text = stream.read(65536).decode('utf-8', 'replace')
        if path.suffix == '.toml':
            section = re.search(r'(?ms)^\[project\]\s*\n(.*?)(?=^\[|\Z)', text)
            text = section[1] if section else ''
            prefix = r'version\s*=\s*'
        else:
            prefix = r'__version__\s*=\s*(?:version\s*=\s*)?'
        match = re.search(rf"""(?m)^{prefix}["']({_SG_VERSION})["']""", text)
        if match:
            return match[1]
    if commit:
        tag = _sg_git(root, 'describe', '--tags', '--exact-match', commit).lstrip('v')
        if re.fullmatch(_SG_VERSION, tag):
            return tag
    return ''


class _SourceLinkError(ValueError):
    def __init__(self, path, target, message, kind='invalid'):
        self.issue = dict(kind=kind, path=str(path), target=str(target),
                          message=f'{message}：{path} → {target}')
        super().__init__(self.issue['message'])


_SYSTEM = tuple(map(Path, ('/etc', '/private/etc', '/dev', '/proc', '/sys', '/run', '/boot',
                           '/var/run', '/var/lib', '/var/log', '/var/spool')))
_PRIVATE = {'.ssh', '.gnupg', '.aws', '.kube', '.docker', '.agh', '.git', '.netrc', '.config',
            '.azure', '.pki', '.env', 'id_rsa', 'id_ed25519', 'id_ecdsa', 'id_dsa'}


def _sensitive(path):
    return (any(path.is_relative_to(p) for p in _SYSTEM) or
            any(part in _PRIVATE or part.startswith('.env.') for part in path.parts) or
            path.suffix.lower() in {'.pem', '.key', '.p12', '.pfx'})


class _SourceTree:
    def __init__(self, root, package, commit, shared_paths, blocked):
        self.root, self.package = root, package
        self.git_hash = (hashlib.sha256 if len(commit) == 64 else hashlib.sha1) if commit else None
        self.digest = hashlib.sha256()
        self.budget, self.remaining = 512 * 1024 * 1024, 30000
        self.blocked = tuple(Path(p) for p in blocked) + (Path.home() / '.agh/paa',)
        self.approved = shared_paths.split('\n') if shared_paths else []
        if len(shared_paths) > 2048 or len(self.approved) > 8 or len(set(self.approved)) != len(self.approved):
            raise ValueError('invalid shared paths')
        self.used = set()
        self.links = dict(files=0, directories=0, repository=0, external=0, examples=[])
        self.active = set()
        self.done = {}

    def _label(self, path):
        return path.relative_to(self.root) if path.is_relative_to(self.root) else path

    def _record(self, *parts):
        for part in parts:
            self.digest.update(os.fsencode(part))
            self.digest.update(b'\0')

    def _target(self, path, raw):
        # Resolve component by component, including hidden intermediate links. Do not
        # open a target for reading until its final path has been classified.
        label = self._label(path)
        current = path.parent
        pending = list(reversed(Path(raw).parts))
        hops = 1
        while pending:
            part = pending.pop()
            if part == '..':
                current = current.parent
                continue
            if part == '/':
                current = Path('/')
                continue
            item = current / part
            if _sensitive(item) or part == '__pycache__' or any(item.is_relative_to(p) for p in self.blocked):
                raise _SourceLinkError(label, item, '软链接指向敏感目录、模型或受保护文件')
            info = item.lstat()
            if stat.S_ISLNK(info.st_mode):
                hops += 1
                if hops > 40:
                    raise _SourceLinkError(label, raw, '软链接循环或链接层数过多')
                text = os.readlink(item)
                self._record(b'hop', item, text)
                pending.extend(reversed(Path(text).parts))
            else:
                if pending and not stat.S_ISDIR(info.st_mode):
                    raise _SourceLinkError(label, item, '软链接路径中包含非目录')
                current = item
        # Also confirm kernel traversal semantics, including trailing slashes.
        if current != path.resolve(strict=True):
            raise _SourceLinkError(label, raw, '软链接解析不一致')
        return current

    def _link(self, path, depth, raw):
        label = self._label(path)
        try:
            self._record(b'link', path, raw)
            target = self._target(path, raw)
            if target in self.active:
                raise _SourceLinkError(label, target, '软链接形成目录循环')
            if (not str(target).isprintable() or '\\' in str(target) or _sensitive(target) or
                    target in (Path('/'), Path.home()) or self.root.is_relative_to(target) or
                    any(p.is_relative_to(target) or target.is_relative_to(p) for p in self.blocked)):
                raise _SourceLinkError(label, target, '软链接指向受保护路径或范围过大')
            info = target.lstat()
            directory = stat.S_ISDIR(info.st_mode)
            if not directory and not stat.S_ISREG(info.st_mode):
                raise _SourceLinkError(label, target, '软链接目标不是普通文件或目录')
            if info.st_mode & stat.S_IWOTH:
                raise _SourceLinkError(label, target, '软链接目标允许所有人写入')
            if target.is_relative_to(self.package):
                scope = 'package'
                category = 'directories' if directory else 'files'
            elif target.is_relative_to(self.root):
                scope = category = 'repository'
            else:
                scope = category = 'external'
                if len(str(target)) > 512 or (directory and len(target.parts) < 3):
                    raise _SourceLinkError(label, target, '共享目标路径过长或授权范围过大')
                if str(target) not in self.approved:
                    raise _SourceLinkError(label, target, '仓库外共享代码需明确授权', 'external')
                self.used.add(str(target))
            self.links[category] += 1
            if len(self.links['examples']) < 12:
                self.links['examples'].append(dict(path=str(label), target=str(target), scope=scope, directory=directory))
            self._record(b'target', target, scope)
            self.visit(target, depth + 1)
            if os.readlink(path) != raw or path.resolve(strict=True) != target:
                raise _SourceLinkError(label, target, '检测期间软链接发生变化')
        except _SourceLinkError:
            raise
        except FileNotFoundError as error:
            raise _SourceLinkError(label, raw, '软链接已失效，目标不存在') from error
        except (OSError, RuntimeError, ValueError) as error:
            reason = '软链接循环' if isinstance(error, RuntimeError) or getattr(error, 'errno', 0) == errno.ELOOP else '软链接目标不可读、不安全或超出扫描限制'
            raise _SourceLinkError(label, raw, reason) from error
        data = os.fsencode(raw)
        return self.git_hash(b'blob %d\0' % len(data) + data).digest() if self.git_hash else b''

    def _file(self, path, fd, info):
        self.budget -= info.st_size
        if self.budget < 0 or not stat.S_ISREG(info.st_mode):
            raise ValueError('invalid source file or size')
        mode = b'100755' if info.st_mode & stat.S_IXUSR else b'100644'
        self._record(b'file', path, mode, str(info.st_size))
        blob = self.git_hash(b'blob %d\0' % info.st_size) if self.git_hash else None
        left = info.st_size
        while left:
            chunk = os.read(fd, min(left, 131072))
            if not chunk:
                raise ValueError('source changed')
            self.digest.update(chunk)
            if blob:
                blob.update(chunk)
            left -= len(chunk)
        if os.read(fd, 1) or info.st_ctime_ns != os.fstat(fd).st_ctime_ns:
            raise ValueError('source changed')
        return mode, blob.digest() if blob else b''

    def _directory(self, path, fd, depth):
        self._record(b'dir', path)
        names = []
        with os.scandir(fd) as items:
            for entry in items:
                self.remaining -= 1
                if self.remaining < 0:
                    raise ValueError('too many source files')
                directory = entry.is_dir(follow_symlinks=False)
                if directory and entry.name == '__pycache__':
                    continue
                names.append((os.fsencode(entry.name) + (b'/' if directory else b''), entry.name))
        tree = bytearray()
        for _, name in sorted(names):
            child = path / name
            if not child.is_relative_to(self.package) and _sensitive(child):
                raise _SourceLinkError(self._label(path), child, '共享目录包含敏感文件')
            mode, oid = self.visit(child, depth + 1, fd)
            if oid:
                tree.extend(mode + b' ' + os.fsencode(name) + b'\0' + oid)
        return b'40000', self.git_hash(b'tree %d\0' % len(tree) + tree).digest() if tree else b''

    def visit(self, path, depth=0, parent=None):
        if path in self.active or depth > 40:
            raise _SourceLinkError(self._label(path), path, '源码目录循环或嵌套过深')
        if path in self.done:
            return self.done[path]
        name = path.name if parent is not None else path
        info = os.stat(name, dir_fd=parent, follow_symlinks=False)
        if stat.S_ISLNK(info.st_mode):
            if parent is None:
                raise ValueError('source changed')
            result = b'120000', self._link(path, depth, os.readlink(name, dir_fd=parent))
        else:
            directory = stat.S_ISDIR(info.st_mode)
            if info.st_mode & stat.S_IWOTH or not (directory or stat.S_ISREG(info.st_mode)):
                raise _SourceLinkError(self._label(path), path, '源码包含特殊文件或允许所有人写入的路径')
            flags = os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | (os.O_DIRECTORY if directory else 0)
            fd = os.open(name, flags, dir_fd=parent)
            try:
                if not os.path.samestat(info, os.fstat(fd)):
                    raise ValueError('source changed')
                if directory:
                    self.active.add(path)
                    result = self._directory(path, fd, depth)
                    self.active.remove(path)
                else:
                    result = self._file(path, fd, info)
            finally:
                os.close(fd)
        self.done[path] = result
        return result

    def file(self, path, allow_empty=False):
        try:
            real = path.resolve(strict=True)
            if real in self.done and self.done[real][0] in (b'100644', b'100755') and (allow_empty or real.stat().st_size):
                return real
        except (OSError, RuntimeError):
            pass
        return None


def sg_source(value, *, shared_paths='', blocked=(), issues=None):
    """Accept a repository root or its Python import directory; return one canonical identity."""
    if (not isinstance(value, str) or not isinstance(shared_paths, str) or not value.startswith('/') or value.startswith('//') or len(value) > 512
            or not value.isprintable() or ':' in value or '\\' in value or '..' in Path(value).parts):
        return None
    try:
        path = Path(value).resolve(strict=True)
        if path == Path('/') or not path.is_dir():
            return None
        folder = path / 'python' if (path / 'python/sglang').is_dir() else path
        root = folder.parent if folder.name == 'python' else folder
        package = folder / 'sglang'
        if (len(str(folder)) > 512 or not str(folder).isprintable() or ':' in str(folder) or '\\' in str(folder)
                or folder.is_symlink() or package.is_symlink() or Path.home() / '.agh/paa' in package.parents
                or root == Path('/') or folder.stat().st_mode & stat.S_IWOTH
                or not os.path.lexists(package / '__init__.py') or not os.path.lexists(package / 'launch_server.py')):
            return None
        commit = ''
        if (root / '.git').exists():
            head = _sg_git(root, 'rev-parse', '--verify', 'HEAD^{commit}')
            if re.fullmatch(r'[a-f0-9]{40}|[a-f0-9]{64}', head):
                commit = head
        scan = _SourceTree(root, package, commit, shared_paths, blocked)
        tree = scan.visit(package)[1].hex()
        if not scan.file(package / '__init__.py', allow_empty=True) or not scan.file(package / 'launch_server.py'):
            return None
        version = _sg_version(package, root, commit, scan)
        benchmark = sg_benchmark(package, scan.file)
        grants = '\n'.join(p for p in scan.approved if p in scan.used)
        scan._record(b'source', folder, commit, version, benchmark, grants)
        dirty = None
        if commit:
            recorded = _sg_git(root, 'rev-parse', '--verify', f'{commit}:{package.relative_to(root).as_posix()}')
            dirty = tree != recorded
        return dict(root=str(root), pythonPath=str(folder), version=version, commit=commit,
                    dirty=dirty, benchmark=benchmark, fingerprint=scan.digest.hexdigest(),
                    links=scan.links, sharedPaths=grants)
    except _SourceLinkError as error:
        if issues is not None:
            issues.append(dict(error.issue, pythonPath=str(folder)))
        return None
    except (OSError, ValueError, RuntimeError):
        return None
