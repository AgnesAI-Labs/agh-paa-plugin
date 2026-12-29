import os
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch


runner = {'__name__': 'environment_source_tests'}
for module in ('sg_source', 'tuner', 'l3_site', 'environment_source'):
    path = Path(__file__).resolve().parents[1] / 'src' / (module + '.py')
    exec(compile(path.read_bytes(), str(path), 'exec'), runner)
prepare = runner['prepare_source']


def git(root, *args, data=None):
    env = dict(PATH=os.defpath, GIT_CONFIG_NOSYSTEM='1', GIT_CONFIG_GLOBAL=os.devnull, GIT_ALLOW_PROTOCOL='')
    return subprocess.check_output(['git', '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid',
                                    *args], cwd=root, input=data, env=env)


class SourcePreparationTest(unittest.TestCase):
    def setUp(self):
        self.base = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        self.repo = self.base / '原始 checkout'
        self.folder = self.base / 'managed'
        self.folder.mkdir(mode=0o700)
        self.package = self.repo / 'python/sglang'
        self.package.mkdir(parents=True)
        git(self.repo, 'init', '--quiet', '--template=')
        (self.repo / 'README').write_text('earlier')
        self.earlier = self.commit()
        (self.repo / 'README').write_text('desired')
        (self.repo / '.gitattributes').write_text('*.py filter=example\n')
        (self.package / '__init__.py').touch()
        (self.package / 'launch_server.py').write_text('raise RuntimeError()')
        self.revision = self.commit()

    def commit(self):
        git(self.repo, 'add', '.')
        git(self.repo, 'commit', '-qm', 'fixture')
        return git(self.repo, 'rev-parse', 'HEAD').decode().strip()

    def assert_snapshot(self, root):
        self.assertEqual(root, self.folder / 'source')
        self.assertEqual(git(root, 'rev-parse', 'HEAD').decode().strip(), self.revision)
        self.assertEqual(git(root, 'rev-list', '--count', 'HEAD'), b'1\n')
        self.assertNotIn(self.earlier.encode(), git(root, 'cat-file', '--batch-all-objects', '--batch-check'))
        self.assertEqual((root / 'README').read_text(), 'desired')
        self.assertFalse((root / '.git/objects/info/alternates').exists())
        self.assertEqual(git(root, 'remote'), b'')

    def test_local_historical_commit_ignores_hooks_replacements_and_uncommitted_changes(self):
        (self.repo / 'README').write_text('newer')
        later = self.commit()
        git(self.repo, 'replace', self.revision, later)
        (self.package / 'launch_server.py').write_text('uncommitted')
        marker = self.base / 'EXECUTED'
        hooks = self.repo / '.git/hooks'
        hooks.mkdir(exist_ok=True)
        hook = hooks / 'post-checkout'
        hook.write_text(f'#!/bin/sh\ntouch "{marker}"\n')
        hook.chmod(0o700)
        git(self.repo, 'config', 'core.hooksPath', str(hooks))
        for key in ('filter.example.smudge', 'uploadpack.packObjectsHook', 'core.fsmonitor'):
            git(self.repo, 'config', key, f'touch "{marker}"')

        def files():
            return {p: p.read_bytes() for p in self.repo.rglob('*') if p.is_file()}

        before = files()
        with patch.dict(os.environ, GIT_DIR=str(self.repo / '.git'), GIT_CONFIG_GLOBAL=str(self.repo / '.git/config')):
            checkout = prepare(self.folder, self.revision, str(self.repo), 'host')
        self.assertFalse(marker.exists())
        self.assertEqual(files(), before)
        self.repo.rename(self.base / 'offline')
        self.assert_snapshot(checkout)
        self.assertEqual((checkout / 'python/sglang/launch_server.py').read_text(), 'raise RuntimeError()')
        inode = checkout.stat().st_ino
        self.assertEqual(prepare(self.folder, self.revision, '', 'host').stat().st_ino, inode)

    def test_never_replaces_dirty_wrong_or_redirected_checkout(self):
        checkout = prepare(self.folder, self.revision, str(self.repo), 'remote')
        with self.assertRaisesRegex(ValueError, '未覆盖'):
            prepare(self.folder, self.earlier, str(self.repo), 'remote')
        for name in ('README', 'python/sglang/launch_server.py', 'new-file'):
            file = checkout / name
            before = file.read_bytes() if file.exists() else None
            file.write_text('preserve me')
            with self.subTest(name=name), self.assertRaisesRegex(ValueError, '未覆盖'):
                prepare(self.folder, self.revision, str(self.repo), 'host')
            self.assertEqual(file.read_text(), 'preserve me')
            if before is None:
                file.unlink()
            else:
                file.write_bytes(before)
        other = self.base / 'other'
        checkout.rename(other)
        checkout.symlink_to(other)
        with self.assertRaisesRegex(ValueError, '未覆盖'):
            prepare(self.folder, self.revision, str(self.repo), 'host')
        self.assertTrue(checkout.is_symlink())

    def test_pack_without_history_is_verified_and_corruption_rolls_back(self):
        # Build a pack with just this commit, all its trees and its blobs.
        ids = [self.revision.encode(), git(self.repo, 'rev-parse', 'HEAD^{tree}').strip()]
        ids.extend(line.split()[2] for line in git(self.repo, 'ls-tree', '-rt', 'HEAD').splitlines())
        data = git(self.repo, 'pack-objects', '--stdout', data=b'\n'.join(ids) + b'\n')
        pack = self.folder / 'source.pack'
        pack.write_bytes(data[:-1])
        with self.assertRaisesRegex(ValueError, '源码包'):
            prepare(self.folder, self.revision, '', 'host')
        self.assertEqual(list(self.folder.iterdir()), [pack])
        pack.write_bytes(data)
        with self.assertRaises(ValueError):
            prepare(self.folder, self.earlier, '', 'host')
        self.assertEqual(list(self.folder.iterdir()), [pack])
        self.assert_snapshot(prepare(self.folder, self.revision, '', 'host'))

    def test_invalid_input_missing_objects_and_escaping_links_publish_nothing(self):
        for value in ('HEAD', '--upload-pack=touch', self.revision[:12], self.revision + '\n'):
            with self.subTest(value=value), self.assertRaisesRegex(ValueError, '完整'):
                prepare(self.folder, value, '', 'host')
        for repo in ('file:///tmp/a', '--help', f'{self.repo}/../{self.repo.name}', f'{self.repo}:/tmp/objects'):
            with self.subTest(repo=repo), self.assertRaisesRegex(ValueError, '服务器仓库'):
                prepare(self.folder, self.revision, repo, 'host')
        with self.assertRaisesRegex(ValueError, '服务器仓库'):
            prepare(self.folder, 'f' * 40, str(self.repo), 'host')
        (self.repo / 'escape').symlink_to('../../outside')
        with self.assertRaisesRegex(ValueError, '完整性'):
            prepare(self.folder, self.commit(), str(self.repo), 'host')
        self.assertEqual(list(self.folder.iterdir()), [])

    def test_direct_shallow_fetch_fails_closed_for_unavailable_revision(self):
        run = subprocess.run

        def offline(args, **options):
            if 'fetch' in args:
                self.assertEqual(options['env']['GIT_ALLOW_PROTOCOL'], 'https')
                self.assertEqual(args[-2], 'https://github.com/sgl-project/sglang.git')
                args = [*args[:-2], self.repo.as_uri(), args[-1]]
                options['env']['GIT_ALLOW_PROTOCOL'] = 'file'
            return run(args, **options)

        with patch.object(subprocess, 'run', offline):
            with self.assertRaisesRegex(ValueError, 'GitHub'):
                prepare(self.folder, 'a' * 40, '', 'remote')
            self.assertEqual(list(self.folder.iterdir()), [])
            self.assert_snapshot(prepare(self.folder, self.revision, '', 'remote'))

    def test_cannot_reuse_redirected_git_objects_or_custom_hooks(self):
        checkout = prepare(self.folder, self.revision, str(self.repo), 'host')
        objects = checkout / '.git/objects'
        moved = self.base / 'objects'
        objects.rename(moved)
        objects.symlink_to(moved)
        with self.assertRaisesRegex(ValueError, '未覆盖'):
            prepare(self.folder, self.revision, str(self.repo), 'host')
        objects.unlink()
        moved.rename(objects)
        hook = checkout / '.git/hooks/post-checkout'
        hook.parent.mkdir(exist_ok=True)
        hook.write_text('#!/bin/sh\ntouch EXECUTED\n')
        hook.chmod(0o700)
        with self.assertRaisesRegex(ValueError, '未覆盖'):
            prepare(self.folder, self.revision, str(self.repo), 'host')
        self.assertFalse((checkout / 'EXECUTED').exists())
