import base64
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import tarfile
import tempfile
import unittest
from unittest.mock import patch


PLUGIN = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location('release', PLUGIN / 'src/release.py')
release = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(release)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def b64(data):
    return base64.b64encode(data).decode('ascii')


class ArchiveTests(unittest.TestCase):
    def test_rejects_archive_links_and_traversal(self):
        for name in ('../runner.py', 'engine/.git/config'):
            with self.subTest(name=name):
                data = io.BytesIO()
                with tarfile.open(fileobj=data, mode='w:gz') as archive:
                    item = tarfile.TarInfo(name)
                    if 'config' in name:
                        item.type = tarfile.SYMTYPE
                        item.linkname = '/etc/passwd'
                    archive.addfile(item)
                with self.assertRaises(ValueError):
                    list(release.engine_files(data.getvalue()))


@unittest.skipUnless(sys.version_info[:2] == (3, 12), 'Remote releases require Python 3.12')
class ReleaseTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.image = (PLUGIN / 'dist/engine.tar.gz').read_bytes()
        modules = ('sg_source.py', 'inference_env.py', 'tuner.py', 'datasets.py', 'l3_site.py', 'l3_smoke.py', 'l3_job.py')
        cls.runner = '\n'.join((PLUGIN / 'src' / file).read_text() for file in modules)
        cls.ids = dict(owner='1' * 32, release='2' * 64,
                       engineHash=sha(cls.image), runnerHash=sha(cls.runner.encode()))

    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        home = patch.dict(os.environ, HOME=temp.name)
        home.start()
        self.addCleanup(home.stop)

    def install(self, ids):
        return release.handle(dict(ids, action='install', engine=b64(self.image), runner=self.runner))

    def test_no_writes_for_status_or_linked_workspace(self):
        self.assertFalse(release.handle(dict(self.ids, action='status'))['ready'])
        self.assertFalse((Path.home() / '.agh').exists())
        outside = Path.home() / 'other'
        outside.mkdir(mode=0o700)
        (Path.home() / '.agh').symlink_to(outside)
        with self.assertRaises(ValueError):
            self.install(self.ids)
        self.assertEqual(list(outside.iterdir()), [])

    def test_reuse_and_tamper_do_not_run_or_repair_installed_code(self):
        result = self.install(self.ids)
        self.assertTrue(result['ready'])
        self.assertFalse(result['reused'])
        self.assertTrue(self.install(self.ids)['reused'])
        status = dict(self.ids, action='status')
        self.assertTrue(release.handle(status)['ready'])
        marker = Path.home() / 'executed'
        python = Path(result['interpreter'])
        forged = ('#!/bin/sh\ntouch "' + str(marker) + '"\n').encode()
        python.write_bytes(forged)
        manifest = Path(result['runner']).with_name('manifest.json')
        data = json.loads(manifest.read_bytes())
        data['files']['venv/bin/python3'] = [0o700, len(forged), sha(forged)]
        manifest.write_text(json.dumps(data, sort_keys=True, separators=(',', ':')))
        self.assertFalse(release.handle(status)['ready'])
        with self.assertRaises(ValueError):
            self.install(self.ids)
        self.assertEqual(python.read_bytes(), forged)
        self.assertFalse(marker.exists())

    def test_public_lookup_and_owner_isolation(self):
        first = self.install(self.ids)
        second = self.install(dict(self.ids, owner='3' * 32))
        self.assertNotEqual(first['runs'], second['runs'])
        knowledge = Path(first['driver']).parents[2] / 'knowledge'
        site = Path.home() / 'site.json'
        site.write_text('{}')
        lookup = Path.home() / 'lookup.json'
        lookup.write_text(json.dumps(dict(env={}, rows=[dict(kernel='flash_attention', pct_all_gpu=75)])))
        result = json.loads(subprocess.check_output(
            [first['interpreter'], '-B', '-S', knowledge / 'lookup.py', site, lookup],
            env={'PATH': os.defpath}, timeout=10))
        self.assertEqual(result['catalog_size'], 905)
        self.assertEqual(result['source'], 'lxe-inference-optimization')
        self.assertTrue(result['network'][0]['id'].startswith('lxe:'))
        status = dict(self.ids, action='status', manifestHash=first['manifestHash'])
        self.assertTrue(release.handle(status)['ready'])
        self.assertFalse(release.handle(dict(status, manifestHash='0' * 64))['ready'])
        catalog = knowledge / 'kb/network/lxe-inference-optimization/catalog.jsonl'
        catalog.write_bytes(b'{}')
        self.assertFalse(release.handle(status)['ready'])
        self.assertTrue(release.handle(dict(self.ids, owner='3' * 32, action='status'))['ready'])

    def test_rejects_private_requests_and_hidden_data(self):
        for action in ('status', 'install'):
            for key in ('kb', 'kbId', 'archive', 'checkout', 'status_checkout'):
                with self.subTest(action=action, key=key), self.assertRaises(release.ReleaseError):
                    release.handle(dict(self.ids, action=action, **{key: 'private'}))
        result = self.install(self.ids)
        extra = Path(result['driver']).parents[1] / 'kb/.private'
        extra.write_text('private')
        self.assertFalse(release.handle(dict(self.ids, action='status'))['ready'])
        with self.assertRaises(ValueError):
            self.install(self.ids)
