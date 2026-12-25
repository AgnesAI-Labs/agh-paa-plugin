"""Build the driver's Git checkout from the vendored sources, never the developer's repository."""
import gzip
import hashlib
import os
from pathlib import Path
import runpy
import stat
import subprocess
import sys
import tarfile
import tempfile

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / 'engine'
IDENTITY = 'AGH PAA <build@example.invalid> 946684800 +0000'


def snapshot(stage):
    # Run all index/object operations in an empty repository, even inside a Git hook.
    env = dict(PATH=os.environ['PATH'], HOME=str(stage), GIT_CONFIG_NOSYSTEM='1',
               GIT_CONFIG_GLOBAL=os.devnull, LC_ALL='C')

    def git(*args, data=None, cwd=stage):
        return subprocess.check_output(['git', *args], cwd=cwd, env=env, input=data)

    if SOURCE.is_symlink() or os.path.lexists(SOURCE / '.git'):
        raise ValueError('engine/ must be a source directory, not a link or nested Git checkout')
    git('init', '-q', '--template=', '--object-format=sha1')
    db = stage / '.git'
    worktree = ('--git-dir', db, '--work-tree', SOURCE)
    paths = git(*worktree, 'ls-files', '--others', '--exclude-standard', '-z', cwd=SOURCE)
    names = sorted(os.fsdecode(p) for p in paths.split(b'\0') if p)
    for name in names:
        if not stat.S_ISREG((SOURCE / name).lstat().st_mode):
            raise ValueError(f'Expected a regular engine file: {name}')
    git(*worktree, 'update-index', '--add', '-z', '--stdin', data=paths, cwd=SOURCE)
    tree = git('write-tree').decode().strip()
    body = f'tree {tree}\nauthor {IDENTITY}\ncommitter {IDENTITY}\n\nAGH PAA engine snapshot\n'
    revision = git('hash-object', '-w', '-t', 'commit', '--stdin', data=body.encode()).decode().strip()
    for ref in ('HEAD', 'shallow'):
        (db / ref).write_text(revision + '\n')
    # Recreate the index without host-specific inode numbers and timestamps.
    (db / 'index').unlink()
    git('read-tree', revision)
    git('checkout-index', '--all')
    records = hashlib.sha256()
    for name in names:
        digest = hashlib.sha256((stage / name).read_bytes()).hexdigest()
        records.update(f'{digest}  {name}\n'.encode())
    return revision, records.hexdigest()


def normalize(member):
    member.uid = member.gid = member.mtime = 0
    member.uname = member.gname = ''
    member.mode = 0o755 if member.isdir() or member.mode & 0o100 else 0o644
    return member


def build(output):
    expected = runpy.run_path(str(ROOT / 'src/release.py'))['CHECKOUT']
    with tempfile.TemporaryDirectory(dir=output.parent) as temp:
        actual = snapshot(Path(temp))
        if actual != expected:
            raise ValueError(f'Unapproved engine snapshot {actual}. Review engine/ before updating CHECKOUT in src/release.py.')
        with output.open('xb') as raw, gzip.GzipFile(filename='', mode='wb', fileobj=raw, mtime=0) as gz:
            with tarfile.open(fileobj=gz, mode='w') as archive:
                archive.add(temp, arcname='.', filter=normalize)


if __name__ == '__main__':
    build(Path(sys.argv[1]).resolve())
