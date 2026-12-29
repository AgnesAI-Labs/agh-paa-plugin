import json
import os
from pathlib import Path
import runpy
import tempfile
import unittest
from unittest.mock import patch

src = Path(__file__).resolve().parents[1] / 'src'
probe = {}
for module in ('sg_source', 'inference_env', 'ninja_inventory', 'discover'):
    probe = runpy.run_path(str(src / (module + '.py')), init_globals=probe)


class DiscoveryTest(unittest.TestCase):
    def test_process_allowlist_does_not_leak_credentials(self):
        args = ['/srv/venv/bin/python', '-m', 'sglang.launch_server', '--api-key', 'secret',
                '--model-path=/srv/models/qwen', '--tp', '4']
        self.assertEqual(probe['service'](args, '/usr/bin/python3'),
                         dict(modelPath='/srv/models/qwen', python=args[0], tp=4))
        self.assertIsNone(probe['service'](['sh', '-c', ' '.join(args)], '/bin/sh'))
        self.assertIsNone(probe['service'](['python', '-m', 'vllm', '--model', '/data/model'], '/usr/bin/python'))

    def test_parent_scan_missing_indexed_weights_and_traversal(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp).resolve()
            model = root / 'one'
            model.mkdir()
            (model / 'config.json').write_text('{"model_type":"qwen"}')
            (model / 'tokenizer.json').write_text('{}')
            index = model / 'model.safetensors.index.json'
            index.write_text(json.dumps({'weight_map': {'w': 'shard.safetensors'}}))
            self.assertFalse(probe['models']([str(root)])[0]['ready'])
            (model / 'shard.safetensors').write_bytes((8).to_bytes(8, 'little') + b'{"x": 1}abcd')
            self.assertTrue(probe['models']([str(root)])[0]['ready'])
            index.write_text(json.dumps({'weight_map': {'w': '../one/shard.safetensors'}}))
            self.assertFalse(probe['models']([str(model)])[0]['ready'])

    def test_exclude_hidden_and_unknown_or_busy_gpus(self):
        rows = '\n'.join(f'{i}, H100, GPU-abc{i}, 81900, 20, 81920, 0, Disabled' for i in range(3))
        allowed = {'CUDA_VISIBLE_DEVICES': '1,2'}
        cards = probe['gpu_rows'](rows, 'GPU-abc2', allowed)
        self.assertEqual([(card['index'], card['busy']) for card in cards], [(1, False), (2, True)])
        self.assertTrue(all(card['busy'] for card in probe['gpu_rows'](rows, None, allowed)))
        self.assertEqual(probe['gpu_rows'](rows, '', {'NVIDIA_VISIBLE_DEVICES': 'none'}), [])


class SourceInventoryTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.home = Path(tmp.name).resolve()
        self.proc = self.home / 'proc'
        self.model = self.home / 'models/test'
        self.model.mkdir(parents=True)
        (self.model / 'config.json').write_text('{"model_type":"qwen"}')
        (self.model / 'tokenizer.json').write_text('{}')
        (self.model / 'model.safetensors').write_bytes((8).to_bytes(8, 'little') + b'{"x": 1}abcd')
        self.python, self.site = self.environment(self.home / 'env')
        self.repo = self.home / 'my checkout'
        self.package = self.repo / 'python/sglang'
        self.package.mkdir(parents=True)
        (self.package / '__init__.py').write_text('raise RuntimeError("must not import")')
        (self.package / 'launch_server.py').write_text('raise RuntimeError("must not launch")')
        (self.package / 'bench_one_batch.py').write_text('raise RuntimeError("must not run")')

        def entries(path, limit):
            path = self.proc if path == '/proc' else Path(path)
            return probe['entries'](path, limit) if self.home in path.parents else ()

        def query(*args):
            if args[0] == 'git':
                return 'git version 2'
            if len(args) == 1:
                return 'CUDA Version: 12.5'
            return '0, H100, GPU-abc0, 81900, 20, 81920, 0, Disabled' if '--query-gpu=' in args[1] else ''

        for context in (patch.dict(os.environ, {'HOME': str(self.home)}, clear=True),
                        patch.object(probe['sys'], 'platform', 'linux'),
                        patch.dict(probe['handle'].__globals__, entries=entries, query=query)):
            context.start()
            self.addCleanup(context.stop)

    def environment(self, prefix):
        binary = prefix / 'bin/python3.12'
        binary.parent.mkdir(parents=True)
        binary.write_bytes(b'\x7fELF')
        binary.chmod(0o700)
        python = binary.with_name('python')
        python.symlink_to(binary)
        site = prefix / 'lib/python3.12/site-packages'
        self.install(site, 'torch')
        return str(python), site

    def install(self, site, name):
        package = site / name
        package.mkdir(parents=True)
        (package / '__init__.py').write_text('raise RuntimeError("must not import")')
        metadata = site / (name + '-1.0.dist-info')
        metadata.mkdir()
        (metadata / 'METADATA').write_text(f'Name: {name}\nVersion: 1.0\n')
        return package

    def inventory(self, **kwargs):
        return probe['handle'](dict({'modelPath': str(self.model), 'python': self.python}, **kwargs))

    def test_standard_package_beats_unrelated_checkout_but_not_explicit_choice(self):
        package = self.install(self.site, 'sglang')
        (package / 'bench_one_batch.py').write_text('pass')
        os.environ['PYTHONPATH'] = str(self.package.parent)
        result = self.inventory()
        self.assertIsNone(result['source'])
        self.assertEqual(result['version'], '1.0')
        self.assertTrue(result['tunable'])
        for path in (self.repo, self.package.parent):
            result = self.inventory(sourcePath=str(path))
            self.assertEqual(result['source']['root'], str(self.repo))
            self.assertEqual(result['version'], '1.0')
            self.assertEqual(result['source']['version'], '')
            self.assertTrue(result['tunable'])
        for bad in ('relative', str(self.home / 'missing'), str(self.repo / '../my checkout')):
            result = self.inventory(sourcePath=bad)
            self.assertIsNone(result['source'])
            self.assertFalse(result['version'] or result['benchmark'] or result['tunable'])

    def test_automatic_checkout_reports_links_and_rejects_broken_targets(self):
        os.environ['PYTHONPATH'] = str(self.package.parent)
        entry = self.package / 'bench_one_batch.py'
        target = entry.rename(self.repo / 'shared.py')
        entry.symlink_to(target)
        result = self.inventory()
        self.assertTrue(result['tunable'])
        self.assertEqual(result['source']['links']['repository'], 1)
        self.assertIsNone(result.get('sourceIssue'))
        target.unlink()
        for source in ('', str(self.repo)):
            result = self.inventory(sourcePath=source)
            self.assertIsNone(result['source'])
            self.assertFalse(result['tunable'])
            issue = result['sourceIssue']
            self.assertEqual(issue['kind'], 'invalid')
            self.assertIn(entry.name, issue['message'])
            self.assertIn(dict(label='SGLang', ok=False, detail=issue['message']), result['checks'])

    def test_shared_paths_only_approve_the_explicit_checkout(self):
        pid = self.proc / '123'
        pid.mkdir(parents=True)
        (pid / 'exe').symlink_to(self.python)
        (pid / 'cmdline').write_bytes(f'{self.python}\0-m\0sglang.launch_server'.encode())
        (pid / 'cwd').symlink_to(self.repo)
        shared = self.home / 'shared code.py'
        shared.write_text('raise AssertionError("never import")')
        link = self.package / 'op.py'
        link.symlink_to(shared)
        auto = self.inventory()
        issue = auto['sourceIssue']
        self.assertEqual(issue['kind'], 'external')
        self.assertEqual(issue['target'], str(shared))
        self.assertEqual(issue['pythonPath'], str(self.package.parent))
        self.assertFalse(auto['tunable'])
        with self.assertRaises(ValueError):
            self.inventory(sharedPaths=str(shared))
        (self.install(self.site, 'sglang') / 'bench_one_batch.py').write_text('pass')
        rejected = self.inventory(sourcePath=str(self.repo))
        self.assertEqual(rejected['sourceIssue'], issue)
        self.assertFalse(rejected['version'] or rejected['benchmark'] or rejected['tunable'])
        result = self.inventory(sourcePath=str(self.repo), sharedPaths=str(shared))
        self.assertTrue(result['tunable'])
        self.assertEqual(result['source']['sharedPaths'], str(shared))
        self.assertEqual(result['source']['links']['external'], 1)
        self.assertIsNone(result.get('sourceIssue'))
        self.assertNotIn('sourcePath', result['services'][0])

    def test_approved_links_cannot_read_model_or_workspace_files(self):
        link = self.package / 'op.py'
        workspace = self.home / 'workspace'
        workspace.mkdir()
        for directory in (self.model, workspace):
            target = directory / 'op.py'
            target.write_text('pass')
            link.symlink_to(target)
            result = self.inventory(sourcePath=str(self.repo), sharedPaths=str(target), workspace=str(workspace))
            self.assertFalse(result['tunable'])
            self.assertIsNone(result['source'])
            self.assertEqual(result['sourceIssue']['kind'], 'invalid')
            link.unlink()

    def test_missing_benchmark_blocks_source_and_standard_package(self):
        self.install(self.site, 'sglang')
        (self.package / 'bench_one_batch.py').unlink()
        for path in ('', str(self.repo)):
            result = self.inventory(sourcePath=path)
            self.assertFalse(result['tunable'])
            self.assertTrue(any(not check['ok'] and 'bench_one_batch' in check['detail']
                                for check in result['checks']))

    def test_editable_metadata_must_point_to_a_local_editable_directory(self):
        info = self.site / 'sglang-1.2.dist-info'
        info.mkdir()
        (info / 'METADATA').write_text('Name: sglang\nVersion: 1.2\n')
        url = self.package.parent.as_uri()
        for target, editable in [(url, False), (url.replace('file://', 'file://remote'), True), (url, True)]:
            (info / 'direct_url.json').write_text(json.dumps({'url': target, 'dir_info': {'editable': editable}}))
            result = self.inventory()
            if target == url and editable:
                self.assertEqual(result['source']['kind'], 'editable')
                self.assertEqual(result['version'], '1.2')
                self.assertTrue(result['tunable'])
                pinned = self.inventory(sourcePath=result['source']['pythonPath'])
                self.assertEqual(pinned['source'], result['source'])
            else:
                self.assertIsNone(result['source'])

    def test_static_pth_and_egg_link_are_local_to_their_environment(self):
        other, _ = self.environment(self.home / 'other')
        marker = self.home / 'executed'
        (self.site / 'danger.pth').write_text(f'import pathlib; pathlib.Path({str(marker)!r}).touch()\n')
        for name in ('__editable__.sglang.pth', 'sglang.egg-link'):
            path = self.site / name
            path.write_text(str(self.package.parent) + '\n')
            self.assertEqual(self.inventory()['source']['kind'], 'editable')
            self.assertIsNone(self.inventory(python=other)['source'])
            path.unlink()
        self.assertFalse(marker.exists())

    def test_site_and_reference(self):
        site = self.home / 'site.json'
        for key, path in [('path', self.repo), ('pythonpath', self.package.parent)]:
            site.write_text(json.dumps({'python': self.python, 'sglang': {key: str(path)}}))
            result = self.inventory(site=str(site), python='')
            self.assertEqual(result['python'], self.python)
            self.assertEqual(result['source']['root'], str(self.repo))
        site.write_text(json.dumps({'python': self.python}))
        (self.home / 'sglang-source.json').write_text(json.dumps({'state': {'path': str(self.repo)}}))
        self.assertTrue(self.inventory(reference=str(self.home))['tunable'])

    def test_conda_active_registered_and_named_envs_with_remote_pythonpath(self):
        os.environ['PYTHONPATH'] = f'/missing:{self.package.parent}'
        os.environ['CONDA_PREFIX'] = str(self.home / 'env')
        self.assertEqual(self.inventory(python='')['python'], self.python)
        del os.environ['CONDA_PREFIX']
        registry = self.home / '.conda/environments.txt'
        registry.parent.mkdir()
        registry.write_text(str(self.home / 'env') + '\n')
        self.assertEqual(self.inventory(python='')['python'], self.python)
        registry.unlink()
        python, _ = self.environment(self.home / 'miniconda3/envs/server')
        result = self.inventory(python='')
        self.assertEqual(result['python'], python)
        self.assertTrue(result['tunable'])
        del os.environ['PYTHONPATH']
        self.repo.rename(self.home / 'sglang')
        self.assertTrue(self.inventory(python='')['tunable'])

    def test_running_script_cwd_and_pythonpath_precede_unrelated_install(self):
        _, site = self.environment(self.home / '.venv')
        (self.install(site, 'sglang') / 'bench_one_batch.py').write_text('pass')
        pid = self.proc / '123'
        pid.mkdir(parents=True)
        (pid / 'exe').symlink_to(self.python)
        for route in ('script', 'cwd', 'env'):
            command = [str(self.package / 'launch_server.py')] if route == 'script' else ['-m', 'sglang.launch_server']
            (pid / 'cmdline').write_bytes('\0'.join([self.python, *command, '--api-key', 'secret']).encode())
            (pid / 'cwd').symlink_to(self.repo if route == 'cwd' else self.home)
            value = self.package.parent if route == 'env' else '/secret'
            (pid / 'environ').write_bytes(f'TOKEN=secret\0PYTHONPATH=/secret:{value}\0'.encode())
            result = self.inventory(python='')
            self.assertEqual(result['python'], self.python)
            self.assertEqual(result['services'][0]['sourcePath'], str(self.repo))
            self.assertNotIn('secret', json.dumps(result))
            self.assertTrue(result['tunable'])
            (pid / 'cwd').unlink()

    def test_relative_python_recovers_only_matching_virtual_environment(self):
        pid = self.proc / '123'
        pid.mkdir(parents=True)
        binary = Path(self.python).resolve()
        (pid / 'exe').symlink_to(binary)
        (pid / 'cmdline').write_bytes(b'python\0-m\0sglang.launch_server\0')
        for prefix, expected in [(self.home / 'env', self.python), (self.home / 'unrelated', str(binary))]:
            (pid / 'environ').write_bytes(f'VIRTUAL_ENV={prefix}\0PYTHONPATH={self.package.parent}\0'.encode())
            self.assertEqual(self.inventory(python='')['services'][0]['python'], expected)

    def test_source_in_managed_or_model_directory_is_not_selected(self):
        for parent in (self.model, self.home / '.agh/paa'):
            parent.mkdir(parents=True, exist_ok=True)
            repo = parent / 'sglang'
            self.repo.rename(repo)
            self.assertIsNone(self.inventory(sourcePath=str(repo))['source'])
            repo.rename(self.repo)
