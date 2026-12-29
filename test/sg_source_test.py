import json
import os
from pathlib import Path
import runpy
import subprocess
import tempfile
import unittest
from unittest.mock import patch


SRC = Path(__file__).resolve().parents[1] / 'src'
inspect = runpy.run_path(str(SRC / 'sg_source.py'))['sg_source']


class SourceIdentityTest(unittest.TestCase):
    def setUp(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        self.repo = root / '源码 checkout'
        self.package = self.repo / 'python/sglang'
        self.package.mkdir(parents=True)
        (self.package / '__init__.py').touch()
        (self.package / 'launch_server.py').write_text('raise RuntimeError()')
        (self.package / 'bench_one_batch.py').write_text('raise RuntimeError()')

    def test_static_version_and_path_disambiguation(self):
        self.assertEqual(inspect(str(self.repo)), inspect(str(self.package.parent)))
        self.assertIsNone(inspect(str(self.repo))['dirty'])
        (self.package / 'version.py').write_text('if True:\n    __version__ = "0.0.0.dev0"\n')
        self.assertEqual(inspect(str(self.repo))['version'], '')
        (self.package.parent / 'pyproject.toml').write_text('[project]\nname="sglang"\nversion = "0.5.21"\n')
        self.assertEqual(inspect(str(self.repo))['version'], '0.5.21')
        (self.package / '_version.py').write_text("__version__ = version = '0.5.22+local'\nraise RuntimeError()")
        self.assertEqual(inspect(str(self.repo))['version'], '0.5.22+local')

    def test_package_links_to_files_and_directories_are_hashed_once(self):
        lib = self.package / 'lib'
        lib.mkdir()
        actual = lib / 'kernel.py'
        actual.write_text('kernel = 1')
        alias = self.package / 'alias'
        alias.symlink_to('lib')
        entry = self.package / 'link.py'
        entry.symlink_to('alias/kernel.py')
        first = inspect(str(self.repo))
        self.assertEqual(first['links']['files'], 1)
        self.assertEqual(first['links']['directories'], 1)
        self.assertEqual(inspect(str(self.package.parent)), first)
        entry.unlink()
        entry.symlink_to(actual)
        second = inspect(str(self.repo))
        self.assertNotEqual(first['fingerprint'], second['fingerprint'])
        actual.write_text('kernel = 2')
        self.assertNotEqual(inspect(str(self.repo))['fingerprint'], second['fingerprint'])

    def test_repository_files_and_shared_directories_require_distinct_permissions(self):
        common = self.repo / 'kernels'
        common.mkdir()
        code = common / 'ops.py'
        code.write_text('x=1')
        (self.package / 'kernels').symlink_to('../../kernels')
        first = inspect(str(self.repo))
        self.assertEqual(first['links']['repository'], 1)
        code.write_text('x=2')
        self.assertNotEqual(inspect(str(self.repo))['fingerprint'], first['fingerprint'])
        shared = self.repo.parent / '共享 代码'
        shared.mkdir()
        file = shared / 'kernel.py'
        file.write_text('raise RuntimeError()')
        (common / 'lib').symlink_to(shared)
        issues = []
        self.assertIsNone(inspect(str(self.repo), issues=issues, shared_paths=str(shared.parent)))
        self.assertEqual(issues[0]['kind'], 'external')
        self.assertEqual(issues[0]['target'], str(shared))
        approved = inspect(str(self.repo), shared_paths=str(shared))
        self.assertEqual(approved['links']['external'], 1)
        self.assertEqual(approved['sharedPaths'], str(shared))
        file.write_text('raise RuntimeError(1)')
        self.assertNotEqual(approved['fingerprint'], inspect(str(self.repo), shared_paths=str(shared))['fingerprint'])
        self.assertIsNone(inspect(str(self.repo), shared_paths=str(shared), blocked=[file]))
        other = self.repo.parent / 'elsewhere.py'
        other.write_text('x=1')
        (shared / 'outside.py').symlink_to(other)
        self.assertIsNone(inspect(str(self.repo), shared_paths=str(shared)))
        grants = f'{shared}\n{other}'
        self.assertEqual(inspect(str(self.repo), shared_paths=grants)['sharedPaths'], grants)

    def test_cycles_broken_sensitive_and_special_links_have_actionable_errors(self):
        link = self.package / 'problem'
        fifo = self.repo / 'pipe'
        os.mkfifo(fifo)
        sensitive = self.repo / '.ssh'
        sensitive.mkdir()
        (sensitive / 'config').touch()
        writable = self.repo / 'writable'
        writable.touch()
        writable.chmod(0o666)
        for target, reason in [('absent', '失效'), ('problem', '循环'), ('.', '循环'), ('/etc/passwd', '敏感'),
                               (sensitive / 'config', '敏感'), (fifo, '普通文件'), (writable, '所有人写入')]:
            with self.subTest(target=target):
                link.symlink_to(target)
                issues = []
                self.assertIsNone(inspect(str(self.repo), issues=issues, shared_paths=str(target)))
                self.assertEqual(issues[0]['kind'], 'invalid')
                self.assertIn('problem', issues[0]['path'])
                self.assertIn(reason, issues[0]['message'])
                link.unlink()

    def test_git_records_raw_link_not_its_contents(self):
        env = dict(PATH=os.defpath, GIT_CONFIG_NOSYSTEM='1', GIT_CONFIG_GLOBAL=os.devnull)
        def git(*args, data=None):
            subprocess.run(['git', '-C', self.repo, *args], env=env, input=data, check=True)
        git('init', '-q', '--template=')
        link = self.package / 'kernel.py'
        target = self.repo / 'common.py'
        target.write_text('v=1')
        link.symlink_to('../../common.py')
        stream = b'commit refs/heads/test\ncommitter Test <t@example.invalid> 1234567890 +0000\ndata 4\ntest\n'
        for path in self.package.iterdir():
            mode, data = (b'120000', os.readlink(path).encode()) if path.is_symlink() else (b'100644', path.read_bytes())
            stream += b'M %s inline python/sglang/%s\ndata %d\n%s\n' % (mode, path.name.encode(), len(data), data)
        git('fast-import', '--quiet', data=stream + b'\ndone\n')
        git('symbolic-ref', 'HEAD', 'refs/heads/test')
        clean = inspect(str(self.repo))
        self.assertIs(clean['dirty'], False)
        target.write_text('v=2')
        changed = inspect(str(self.repo))
        self.assertIs(changed['dirty'], False)
        self.assertNotEqual(clean['fingerprint'], changed['fingerprint'])
        link.unlink()
        link.symlink_to(target)
        self.assertTrue(inspect(str(self.repo))['dirty'])

    def test_revision_and_changes_are_distinct_without_running_git_filters(self):
        env = dict(PATH=os.defpath, GIT_CONFIG_NOSYSTEM='1', GIT_CONFIG_GLOBAL=os.devnull)

        def git(*args, data=None):
            return subprocess.check_output(['git', '-C', self.repo, *args], env=env, input=data).strip().decode()

        git('init', '-q', '--template=')
        # A disposable tagged tree, independent of the developer's repository and Git identity.
        stream = b'commit refs/heads/test\ncommitter Test <test@example.invalid> 1234567890 +0000\ndata 4\ntest\n'
        for path in self.package.iterdir():
            data = path.read_bytes()
            stream += b'M 100644 inline python/sglang/%s\ndata %d\n%s\n' % (path.name.encode(), len(data), data)
        git('fast-import', '--quiet', data=stream + b'\ndone\n')
        git('symbolic-ref', 'HEAD', 'refs/heads/test')
        git('tag', 'v0.5.22')
        (self.repo / '.gitattributes').write_text('*.py filter=probe\n')
        git('config', 'filter.probe.clean', 'touch EXECUTED; cat')
        clean = inspect(str(self.repo))
        self.assertEqual(clean['version'], '0.5.22')
        self.assertEqual(clean['commit'], git('rev-parse', 'HEAD'))
        self.assertIs(clean['dirty'], False)
        cache = self.package / '__pycache__'
        cache.mkdir()
        (cache / 'stale.pyc').write_bytes(b'stale')
        self.assertEqual(inspect(str(self.repo)), clean)
        path = self.package / 'example.py'
        path.write_text('x=1')
        edit = inspect(str(self.repo))
        self.assertTrue(edit['dirty'])
        self.assertNotEqual(edit['fingerprint'], clean['fingerprint'])
        path.write_text('x=2')
        self.assertNotEqual(inspect(str(self.repo))['fingerprint'], edit['fingerprint'])
        self.assertFalse((self.repo / 'EXECUTED').exists())

    def test_deep_experiments_still_require_the_reference_and_pinned_commit(self):
        deep = runpy.run_path(str(SRC / 'diagnostics.py'))['source']
        pinned = 'baa9befa381511cd4d56f83980951e5a45fffc6d'
        nightly = '783af667fbfac46de4c3e914122e7f8daf0cb23d'
        site = {'sglang': {'path': str(self.repo), 'pythonpath': str(self.package.parent)}}
        for head, expected, path, allowed in [(pinned, pinned, self.repo, True),
                                               (nightly, nightly, self.repo, True),
                                               ('', '', self.repo, False),
                                               (pinned, 'a' * 40, self.repo, False),
                                               (pinned, pinned, self.repo.parent, False)]:
            (self.repo / 'sglang-source.json').write_text(json.dumps({'state': {'path': str(path), 'commit': expected, 'clean': True}}))
            with patch.dict(deep.__globals__, commit=lambda _: head):
                self.assertEqual(deep(site, self.repo), allowed)
        site['sglang']['commit'] = nightly
        (self.repo / 'sglang-source.json').write_text(json.dumps({'state': {'path': str(self.repo), 'commit': pinned, 'clean': True}}))
        with patch.dict(deep.__globals__, commit=lambda _: pinned):
            self.assertFalse(deep(site, self.repo))
