import fcntl
import importlib.util
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch


PLUGIN = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location('ssh_busy', PLUGIN / 'src/ssh_busy.py')
ssh_busy = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(ssh_busy)


class BusyTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.home = Path(temp.name).resolve()
        self.workspace = self.home / '.agh' / 'paa' / ('a' * 32)
        self.tuning = self.workspace / 'tuning'
        self.release = self.workspace / 'bootstrap' / ('b' * 64)

    def folder(self, path):
        for parent in reversed(path.parents):
            if self.home in parent.parents:
                parent.mkdir(mode=0o700, exist_ok=True)
        path.mkdir(mode=0o700)
        return path

    def probe(self):
        return ssh_busy.handle({'workspace': str(self.workspace)})

    def check_lock(self, path):
        fd = os.open(path, os.O_RDONLY | os.O_DIRECTORY)
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
            self.assertEqual(self.probe(), {'busy': True})
        finally:
            os.close(fd)
        self.assertEqual(self.probe(), {'busy': False})

    def test_unused_workspace_is_not_created(self):
        self.assertEqual(self.probe(), {'busy': False})
        self.assertFalse((self.home / '.agh').exists())
        self.folder(self.workspace)
        self.assertEqual(self.probe(), {'busy': False})
        self.assertEqual(list(self.workspace.iterdir()), [])

    def test_tuning_worker_outside_history_without_results(self):
        oldest = self.folder(self.tuning / ('0' * 32))
        for i in range(1, 23):
            job = self.folder(self.tuning / f'{i:032x}')
            (job / 'result.json').write_text('{"status":"running"}')
        self.check_lock(oldest)

    def test_bootstrap_release_and_noncurrent_job(self):
        job = self.folder(self.release / ('c' * 32))
        self.folder(self.release.parent / ('d' * 64))
        self.folder(self.release / ('e' * 32))
        (self.release / 'result.json').write_text('{"id":"' + 'e' * 32 + '"}')
        self.check_lock(self.release)
        self.check_lock(job)

    def test_rejects_links_even_to_missing_directories(self):
        job = self.folder(self.release / ('f' * 32))
        tuning = self.folder(self.tuning / ('1' * 32))
        for path in (job, self.release, self.release.parent, tuning, self.tuning,
                     self.workspace, self.workspace.parent, self.home / '.agh'):
            with self.subTest(path=path):
                saved = path.with_name('saved')
                path.rename(saved)
                path.symlink_to(self.home / 'missing')
                try:
                    with self.assertRaises(ValueError):
                        self.probe()
                finally:
                    path.unlink()
                    saved.rename(path)

    def test_rejects_unsafe_metadata_and_non_directory(self):
        job = self.folder(self.tuning / ('2' * 32))
        with patch.object(ssh_busy.os, 'geteuid', return_value=os.geteuid() + 1):
            with self.assertRaises(ValueError):
                self.probe()
        job.chmod(0o750)
        with self.assertRaises(ValueError):
            self.probe()
        job.rmdir()
        job.touch()
        with self.assertRaises(ValueError):
            self.probe()

    def test_lock_errors_fail_closed_without_exposing_details(self):
        self.folder(self.release)
        with patch.object(fcntl, 'flock', side_effect=OSError('private detail')):
            with self.assertRaises(ValueError) as caught:
                self.probe()
        self.assertNotIn('private detail', str(caught.exception))

    def test_rejects_noncanonical_paths(self):
        for path in (None, '', '/', 'relative', '/tmp/../missing', '//missing', '/missing/.'):
            with self.subTest(path=path), self.assertRaises(ValueError):
                ssh_busy.handle({'workspace': path})
