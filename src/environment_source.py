"""Prepare a detached, one-revision SGLang checkout in a locked managed folder."""
import os
from pathlib import Path
import re
import subprocess
import tempfile


_SOURCE_ORIGIN = 'https://github.com/sgl-project/sglang.git'
_SOURCE_LIMIT = 1024 ** 3


def _source_git(root, *args, objects=None, data=None, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL):
    # Never run Git in the supplied repository. In particular, local fetch/clone
    # can start upload-pack with the repository's own command configuration.
    env = dict(PATH=os.defpath, HOME=str(root.parent), GIT_CONFIG_NOSYSTEM='1', GIT_CONFIG_GLOBAL=os.devnull,
               GIT_ATTR_NOSYSTEM='1', GIT_NO_REPLACE_OBJECTS='1', GIT_NO_LAZY_FETCH='1', GIT_TERMINAL_PROMPT='0',
               GIT_ALLOW_PROTOCOL='https' if args[0] == 'fetch' else '')
    if objects:
        env['GIT_ALTERNATE_OBJECT_DIRECTORIES'] = str(objects)
    return subprocess.run(['git', '-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false',
                           '-c', 'http.followRedirects=false', '-c', 'gc.auto=0', *args],
                          cwd=root, env=env, check=True, timeout=300, input=data,
                          stdin=None if data is not None else stdin,
                          stdout=stdout, stderr=subprocess.DEVNULL).stdout


def _source_objects(repo):
    root = Path(repo)
    if (not repo.startswith('/') or repo.startswith('//') or not repo.isprintable() or ':' in repo or '\\' in repo
            or str(root) != repo or '..' in root.parts or root == Path('/')):
        raise ValueError('invalid repository')
    if root.name == 'python' and not (root / '.git').exists():
        root = root.parent
    objects = root / '.git/objects'
    if (not objects.is_dir() or objects.resolve(strict=True) != objects
            or os.path.lexists(objects / 'info/alternates')):
        raise ValueError('not an independent object store')
    return objects


def _source_verified(root, commit):
    git = root / '.git'
    hooks = git / 'hooks'
    if (not root.is_dir() or root.resolve(strict=True) != root or not git.is_dir() or git.is_symlink()
            or any(path.is_symlink() for path in git.rglob('*'))
            or (hooks.is_dir() and any(not path.name.endswith('.sample') for path in hooks.iterdir()))
            or any(os.path.lexists(git / name) for name in ('commondir', 'info/grafts', 'objects/info/alternates'))
            or _source_git(root, 'for-each-ref', 'refs/replace', stdout=subprocess.PIPE)):
        return False
    info = sg_source(str(root))
    if (not info or info['commit'] != commit or info['dirty'] is not False
            or info['pythonPath'] != str(root / 'python') or not _site_clean(root, commit)):
        return False
    # sg_source checks the import tree. Do not leave links elsewhere in the
    # checkout that would escape the managed tree or redirect into .git.
    for entry in _source_git(root, 'ls-files', '--stage', '-z', stdout=subprocess.PIPE).split(b'\0'):
        if entry.startswith(b'120000 '):
            link = root / os.fsdecode(entry.split(b'\t', 1)[1])
            target = link.resolve()
            if os.path.isabs(os.readlink(link)) or not target.is_relative_to(root) or target.is_relative_to(git):
                return False
    return True


def prepare_source(folder, commit, repo, delivery):
    if (not isinstance(commit, str) or not re.fullmatch('[0-9a-f]{40}', commit)
            or not isinstance(repo, str) or delivery not in ('host', 'remote')):
        raise ValueError('需要完整的 SGLang Git 提交。请重新检测，或指定包含该提交的服务器仓库。')
    target = folder / 'source'
    create = '无法创建独立的 SGLang 检出。请检查服务器 Git、磁盘空间和目录权限。'
    failure = create
    try:
        if os.path.lexists(target):
            failure = '托管的 SGLang 源码已更改，未覆盖任何文件。请保留改动后重新准备。'
            if not _source_verified(target, commit):
                raise ValueError(failure)
            return target
        with tempfile.TemporaryDirectory(dir=folder, prefix='.source-') as stage:
            root = Path(stage) / 'source'
            root.mkdir(mode=0o700)
            _source_git(root, 'init', '--quiet', '--template=', '.')
            if repo or delivery == 'host':
                # The shallow boundary excludes every parent from the local pack
                # and lets fsck verify the complete snapshot without its history.
                revision = (commit + '\n').encode('ascii')
                (root / '.git/shallow').write_bytes(revision)
                if repo:
                    failure = '无法从服务器仓库读取该提交。请选择包含完整 Git 对象的独立仓库，或清空源码路径后从 GitHub 获取。'
                    # Only this process sees the read-only object store. Write
                    # both pack and index directly into the new repository.
                    _source_git(root, 'pack-objects', '--quiet', '--revs', '--threads=2', '.git/objects/pack/pack',
                                objects=_source_objects(repo), data=revision)
                else:
                    failure = 'SGLang 源码包不完整或与提交不符，请重新传输。'
                    with _regular(folder / 'source.pack') as pack:
                        _source_git(root, 'index-pack', '--stdin', '--threads=2',
                                    f'--max-input-size={_SOURCE_LIMIT}', stdin=pack)
            else:
                failure = 'GitHub 无法提供该提交。请检查服务器网络，或指定包含该提交的服务器仓库。'
                _source_git(root, 'fetch', '--quiet', '--depth=1', '--no-tags', '--no-recurse-submodules',
                            _SOURCE_ORIGIN, commit)
            _source_git(root, 'fsck', '--strict', '--no-dangling', '--no-reflogs', commit)
            failure = 'SGLang 检出未通过提交和完整性校验。请检查源码、符号链接和 Git 配置。'
            _source_git(root, 'checkout', '--quiet', '--detach', '--no-recurse-submodules', commit)
            if not _source_verified(root, commit):
                raise ValueError(failure)
            failure = create
            root.rename(target)
        return target
    except (OSError, RuntimeError, ValueError, subprocess.SubprocessError):
        raise ValueError(failure) from None
