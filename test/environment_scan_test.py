import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch


runner = {'__name__': 'setup_inventory', 'ENV_PROFILES': []}
for module in ('sg_source', 'inference_env', 'ninja_inventory', 'tuner', 'l3_site', 'discover', 'environment_scan'):
    path = Path(__file__).resolve().parents[1] / 'src' / (module + '.py')
    exec(compile(path.read_bytes(), str(path), 'exec'), runner)


PROJECT = '''[project]
name = "sglang"
requires-python = ">=3.11"
dependencies = ["torch==2.14.1", "transformers==5.19.0", "numpy",
                "sglang-kernel==0.4.9", "flashinfer-python[cu13]==0.7.1"]
'''


class EnvironmentInventoryTest(unittest.TestCase):
    def setUp(self):
        self.home = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        self.enterContext(patch.dict(os.environ, {'HOME': str(self.home)}, clear=True))
        self.enterContext(patch.object(sys, 'executable', str(self.home / 'no-system-python')))
        entries = runner['entries']

        def local(path, limit):
            return entries(path, limit) if Path(path).is_relative_to(self.home) else ()

        self.enterContext(patch.dict(runner, entries=local, query=lambda *_: None, ENV_PROFILES=[]))
        self.source = self.home / 'source'
        self.commit = self.checkout(self.source)

    def checkout(self, root, label='baseline'):
        def git(*args, data=None):
            env = dict(PATH=os.defpath, GIT_CONFIG_GLOBAL=os.devnull, GIT_CONFIG_NOSYSTEM='1')
            return subprocess.check_output(['git', '-C', root, *args], input=data, env=env).decode().strip()

        if not root.exists():
            root.mkdir()
            git('init', '-q', '--template=')
            git('symbolic-ref', 'HEAD', 'refs/heads/test')
        stream = b'commit refs/heads/test\ncommitter Test <test@example.invalid> 1234567890 +0000\ndata 4\ntest\n'
        if (root / 'python').exists():
            stream += b'from refs/heads/test^0\n'
        for name, body in [('pyproject.toml', PROJECT), ('sglang/launch_server.py', 'raise AssertionError()'),
                           ('sglang/bench_one_batch.py', 'raise AssertionError()'), ('sglang/__init__.py', '# ' + label)]:
            path = root / 'python' / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(body)
            stream += f'M 100644 inline python/{name}\ndata {len(body)}\n{body}\n'.encode()
        git('fast-import', '--quiet', data=stream + b'done\n')
        git('read-tree', 'HEAD')
        return git('rev-parse', 'HEAD')

    def environment(self, name, version, bad=False, conda=False):
        prefix = self.home / name
        python = prefix / 'bin/python'
        python.parent.mkdir(parents=True)
        python.write_bytes(b'\x7fELF')
        python.chmod(0o700)
        abi = '3.10' if bad else '3.12'
        if conda:
            record = prefix / 'conda-meta' / f'python-{abi}.7-build.json'
            record.parent.mkdir()
            record.write_text(json.dumps(dict(name='python', version=abi + '.7')))
        else:
            (prefix / 'pyvenv.cfg').write_text(f'version_info = {abi}.7.final.0\n')
        site = prefix / 'lib' / ('python' + abi) / 'site-packages'
        for package, module, value in [('torch', 'torch', '2.13.0' if bad else '2.14.1'),
                                       ('transformers', 'transformers', '5.12.1' if bad else '5.19.0'),
                                       ('flashinfer-python', 'flashinfer', '0.6.18' if bad else '0.7.1'),
                                       ('sglang-kernel', 'sgl_kernel', '0.4.6.post1' if bad else '0.4.9'),
                                       ('numpy', 'numpy', '2.2.6'), ('sglang', 'sglang', version)]:
            (site / module).mkdir(parents=True)
            (site / module / '__init__.py').write_text('raise AssertionError()')
            dist = site / f'{package.replace("-", "_")}-{value}.dist-info'
            dist.mkdir()
            (dist / 'METADATA').write_text(f'Metadata-Version: 2.4\nName: {package}\nVersion: {value}\n\nVersion: 9.9\n')
        (site / 'torch/version.py').write_text("cuda: str = '12.8'" if bad else "cuda: str = '13.0'")
        (site / 'sglang/bench_one_batch.py').write_text('raise AssertionError()')
        (site / 'ninja-1.13.0.dist-info').mkdir()
        (site / 'trigger.pth').write_text('import sys; sys.exit(1)\n')
        return str(python), dist

    def test_ranks_matching_conda_over_active_uv_but_keeps_manual_selection_and_all_conflicts(self):
        version = '0.5.19.dev20260901+g' + self.commit[:10]
        uv, _ = self.environment('project/.venv', version, bad=True)
        conda, _ = self.environment('miniconda3/envs/inference', version, conda=True)
        os.environ['VIRTUAL_ENV'] = str(Path(uv).parents[1])
        req = dict(sourcePath=str(self.source / 'python'))
        result = runner['handle'](req)
        self.assertEqual(result['python'], conda)
        self.assertEqual(result['version'], version)
        rows = runner['environment_scan'](req, result)
        best = rows[0]
        self.assertEqual(best['pythonVersion'], '3.12.7')
        self.assertEqual(best['commit'], self.commit)
        self.assertEqual(best['versions']['flashinfer'], '0.7.1')
        self.assertTrue(best['compatible'] and best['recommended'] and best['exact'], best)
        other = next(row for row in rows if row['python'] == uv)
        self.assertFalse(other['compatible'] or other['recommended'])
        for key in ('Python', 'CUDA', 'torch', 'transformers', 'sglang-kernel', 'flashinfer-python'):
            self.assertTrue(any(key in problem for problem in other['issues']), other)
        forced = runner['handle'](dict(req, python=uv))
        self.assertEqual(forced['python'], uv)
        self.assertEqual(forced['source']['root'], str(self.source))

    def test_historical_commit_and_sibling_repo_are_not_source_substitutes(self):
        version = '0.5.19.dev20260901+g' + self.commit[:10]
        python, _ = self.environment('project/.venv', version)
        head = self.checkout(self.source, 'later')
        self.assertEqual(runner['environment_revision'](python, self.source / 'python'), (self.commit, version))
        sibling = self.home / 'selected'
        actual = self.checkout(sibling, 'selected')
        for path, expected in [(self.source, head), (sibling, actual)]:
            result = runner['handle'](dict(sourcePath=str(path)))
            row = result['environments'][0]
            self.assertEqual(result['python'], python)
            self.assertEqual(result['source']['root'], str(path))
            self.assertEqual(row['sourceCommit'], expected)
            self.assertEqual(row['sourcePath'], str(path))
            self.assertEqual(row['repo'], str(self.source))
            self.assertEqual(row['commit'], self.commit)
            self.assertFalse(row['exact'])

    def test_direct_url_profile_and_git_identity_must_agree(self):
        python, dist = self.environment('.venv', '0.5.22')
        revision = runner['environment_revision']
        self.assertEqual(revision(python, self.source), ('', '0.5.22'))  # HEAD is not provenance.
        origin = dist / 'direct_url.json'
        origin.write_text(json.dumps(dict(url='https://private.invalid/secret',
                                          vcs_info=dict(vcs='git', commit_id=self.commit))))
        self.assertEqual(revision(python, ''), (self.commit, '0.5.22'))
        result = runner['handle'](dict(python=python, sourcePath=str(self.source)))
        self.assertNotIn('secret', json.dumps(result))
        self.assertTrue(result['environments'][0]['exact'])
        locked = 'b' * 40
        runner['ENV_PROFILES'].append(dict(version='0.5.22', commit=locked))
        self.assertEqual(revision(python, self.source), ('', '0.5.22'))
        origin.unlink()
        self.assertEqual(revision(python, ''), (locked, '0.5.22'))
        (dist.parent / 'sglang-0.5.21.dist-info').mkdir()
        self.assertEqual(revision(python, self.source), ('', ''))

    def test_release_pins_check_the_wheel_before_source_but_nightly_observations_are_not_pins(self):
        pinned = dict(version='0.5.22', commit='b' * 40, validation='manifest', cuda='13',
                      packages={'torch': '2.14.1', 'transformers': '5.19.0'})
        observed = dict(pinned, version='0.5.19.dev20260901+g783af667fb', validation='dependencies',
                        commit='783af667fbfac46de4c3e914122e7f8daf0cb23d')
        runner['ENV_PROFILES'].extend([pinned, observed])
        old, _ = self.environment('envs/old', pinned['version'], bad=True)
        nightly, _ = self.environment('envs/nightly', observed['version'], bad=True)
        result = runner['handle'](dict(python=old))
        rows = {r['python']: r for r in result['environments']}
        self.assertEqual(rows[old]['commit'], pinned['commit'])
        self.assertEqual(rows[nightly]['commit'], observed['commit'])
        self.assertFalse(rows[old]['repo'] or rows[old]['exact'] or rows[old]['compatible'])
        for requirement in ('CUDA==13.*', 'torch==2.14.1', 'transformers==5.19.0'):
            self.assertIn(requirement, str(rows[old]['issues']))
            self.assertNotIn(requirement, str(rows[nightly]['issues']))

    def test_automatic_checkout_must_match_installation_and_must_not_override_a_denied_source(self):
        checkout = self.home / 'sglang'
        self.source.rename(checkout)
        python, _ = self.environment('.venv', '0.5.19.dev20260901+g' + self.commit[:10])
        selected = runner['handle'](dict(python=python))
        self.assertEqual(selected['source']['root'], str(checkout))
        self.assertTrue(selected['environments'][0]['exact'])
        rejected = runner['handle'](dict(python=python, sourcePath=str(self.home / 'missing')))
        self.assertIsNone(rejected['source'])
        self.assertFalse(rejected['benchmark'] or rejected['environments'][0]['exact'])
        self.assertEqual(rejected['environments'][0]['repo'], str(checkout))

    def test_nsight_fallback_discovers_executable_but_never_substitutes_manual_path(self):
        folder = self.home / 'opt/nvidia/nsight-systems-2026.1/target-linux-x64'
        folder.mkdir(parents=True)
        nsys = folder / 'nsys'
        nsys.write_text('not executed')
        nsys.chmod(0o700)

        def mapped(path):
            path = Path(path)
            return self.home / path.relative_to('/') if path.is_relative_to('/opt') else path

        with patch.dict(runner, Path=mapped, _SYSTEM_PATH=str(self.home / 'bin')):
            self.assertEqual(runner['_site_nsys']({}, ()), str(nsys))
            with self.assertRaises(FileNotFoundError):
                runner['_site_nsys'](dict(nsys=str(self.home / 'missing/nsys')), ())

    def test_unknown_prefix_dirty_checkout_and_older_controller_never_claim_compatibility(self):
        version = '0.5.19.dev20260901+g' + self.commit[:10]
        python, _ = self.environment('.venv', version)
        self.assertEqual(runner['environment_revision'](python, ''), ('', version))
        req = dict(sourcePath=str(self.source), python=python)
        with patch.dict(sys.modules, tomllib=None):
            row = runner['handle'](req)['environments'][0]
            self.assertFalse(row['compatible'])
            self.assertTrue(any('3.12' in issue for issue in row['issues']))
        (self.source / 'python/pyproject.toml').write_text(PROJECT.replace('3.11', '3.9'))
        row = runner['handle'](req)['environments'][0]
        self.assertFalse(row['exact'] or row['compatible'])
        self.assertIn('pyproject.toml', ' '.join(row['issues']))
