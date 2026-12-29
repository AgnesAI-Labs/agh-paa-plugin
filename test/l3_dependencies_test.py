import os
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch


PLUGIN = Path(__file__).resolve().parents[1]
runner = {'__name__': 'l3_dependencies_tests'}
for module in ('sg_source', 'inference_env', 'tuner', 'datasets', 'l3_site', 'l3_job'):
    path = PLUGIN / 'src' / (module + '.py')
    exec(compile(path.read_bytes(), str(path), 'exec'), runner)


NIGHTLY = '''[build-system]
requires = ["torch==2.13.0"]
[project]
name = "sglang"
dynamic = ["version"]
requires-python = ">=3.10"
dependencies = [
  "flashinfer_python[cu13]==0.6.18", # JIT cache
  "numpy",
  "sglang-kernel==0.4.6.post1",
  "tomli ; python_version < '3.11'",
  "torch==2.13.0",
  "torch_memory_saver>=0.0.9.post1",
  "transformers==5.12.1",
]
[project.optional-dependencies]
test = ["torch==9.9"]
'''
VERSIONS = dict(python='3.10', cuda='13.0', torch='2.13.0+cu130', numpy='2.2.6',
                flashinfer='0.6.18', sglang_kernel='0.4.6.post1+cu130', transformers='5.12.1')


class DependencyTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        self.project = self.root / 'python/pyproject.toml'
        self.project.parent.mkdir()
        self.git('init', '-q', '--template=')
        self.revision = 0

    def git(self, *args, data=None):
        env = dict(PATH=os.defpath, GIT_CONFIG_GLOBAL=os.devnull, GIT_CONFIG_NOSYSTEM='1')
        return subprocess.check_output(['git', '-C', self.root, *args], input=data, env=env).decode().strip()

    def checkout(self, text=NIGHTLY):
        data = text.encode()
        self.project.write_bytes(data)
        self.revision += 1
        ref = f'refs/heads/source{self.revision}'
        stream = (b'commit %s\ncommitter Test <test@example.invalid> 1234567890 +0000\n'
                  b'data 4\ntest\nM 100644 inline python/pyproject.toml\ndata %d\n' % (ref.encode(), len(data)))
        self.git('fast-import', '--quiet', data=stream + data + b'\ndone\n')
        return dict(path=str(self.root), commit=self.git('rev-parse', ref))

    def test_published_and_nightly_require_different_environments(self):
        check = runner['_site_dependencies']
        self.assertTrue(check(self.checkout(), VERSIONS))
        official = self.checkout(NIGHTLY.replace('>=3.10', '>=3.11').replace('2.13.0', '2.14.1')
                                 .replace('0.6.18', '0.7.1').replace('0.4.6.post1', '0.4.9')
                                 .replace('5.12.1', '5.19.0'))
        with self.assertRaisesRegex(runner['_Problem'], 'Python>=3.11.*3.10'):
            check(official, VERSIONS)
        self.assertTrue(check(official, dict(VERSIONS, python='3.12.7', torch='2.14.1+cu130',
                                             flashinfer='0.7.1', sglang_kernel='0.4.9', transformers='5.19.0')))

    def test_rejects_missing_or_incompatible_installed_packages(self):
        source = self.checkout()
        for key, wrong in dict(python='3.9', torch='2.13.0rc1', flashinfer='0.6.17', cuda='12.8',
                               transformers='5.12.1.post1', sglang_kernel='0.4.6+cu130').items():
            for change in (wrong, None):
                versions = VERSIONS.copy()
                if change:
                    versions[key] = change
                else:
                    del versions[key]
                with self.subTest(key=key, value=change), self.assertRaises(runner['_Problem']):
                    runner['_site_dependencies'](source, versions)

    def test_preflight_keeps_missing_unsupported_and_conflicting_requirements_separate(self):
        source = self.checkout(NIGHTLY.replace('>=3.10', '>=3.11').replace('torch==2.13.0', 'torch==2.14.1')
                               .replace('transformers==5.12.1', 'transformers @ https://private.invalid/secret'))
        versions = dict(VERSIONS, cuda='12.8')
        del versions['flashinfer']
        req = dict(workspace=str(self.root / 'workspace'), model=str(self.root / 'model'), port=30000)

        def unavailable(*args):
            raise OSError

        with patch.dict(runner, _site_sglang=lambda *_: source, _site_python=lambda *_: versions,
                        l3_model_tools=lambda *_: {}, _site_ninja=unavailable, _site_nsys=unavailable,
                        _site_model=unavailable, _site_gsm=unavailable, _site_resources=unavailable):
            plan = runner['l3_plan'](req, self.root)
        failures = [c['detail'] for c in plan['checks'] if c['label'] == '依赖兼容性' and not c['ok']]
        self.assertFalse(plan['ready'])
        for issue in ('Python>=3.11', 'torch==2.14.1', '暂不支持的 transformers', '缺少 flashinfer_python', 'CUDA==13.*'):
            self.assertTrue(any(issue in value for value in failures), failures)
        self.assertEqual(len(failures), 5)
        self.assertNotIn('secret', str(failures))

    def test_checks_ranges_and_old_distribution_spelling_without_guessing_python_patch(self):
        source = self.checkout(NIGHTLY.replace('>=3.10', '>=3.10.1,<3.13').replace('sglang-kernel', 'sgl_kernel')
                               .replace('"numpy"', '"NumPy >= 2, != 2.2.5, <3"')
                               .replace('transformers==5.12.1', 'transformers~=5.12.0'))
        versions = dict(VERSIONS, python='3.10.12')
        self.assertTrue(runner['_site_dependencies'](source, versions))
        for key, value in [('python', '3.10'), ('python', '3.13.0'), ('numpy', '2.2.5'),
                           ('numpy', '3.0'), ('transformers', '5.13')]:
            with self.subTest(value=value), self.assertRaisesRegex(runner['_Problem'], '(?i)' + key):
                runner['_site_dependencies'](source, dict(versions, **{key: value}))

    def test_rejects_unsupported_or_missing_runtime_constraints_without_leaking_manifest(self):
        for requirement in ('torch', 'torchvision', 'torch===2.13.0', 'torch==2.13.0 ; sys_platform == \'linux\'',
                            'torch @ https://private.invalid/secret', 'torch==2.13.0", "torch<2'):
            source = self.checkout(NIGHTLY.replace('  "torch==2.13.0",', f'  "{requirement}",'))
            with self.subTest(requirement=requirement), self.assertRaisesRegex(runner['_Problem'], 'torch') as error:
                runner['_site_dependencies'](source, VERSIONS)
            self.assertNotIn('secret', str(error.exception))

    def test_rejects_missing_swapped_or_malformed_manifests(self):
        for text in ('[project', '[project]\nname="sglang"\ndependencies="torch"', NIGHTLY.replace('sglang"', 'other"')):
            with self.subTest(text=text), self.assertRaisesRegex(runner['_Problem'], 'pyproject.toml'):
                runner['_site_dependencies'](self.checkout(text), VERSIONS)
        source = self.checkout(NIGHTLY.replace('5.12.1', '5.19.0'))
        self.project.write_text(NIGHTLY)
        with self.assertRaisesRegex(runner['_Problem'], 'pyproject.toml'):
            runner['_site_dependencies'](source, VERSIONS)
        self.project.unlink()
        with self.assertRaisesRegex(runner['_Problem'], 'pyproject.toml'):
            runner['_site_dependencies'](source, VERSIONS)

    def test_reads_build_and_wheel_metadata_without_importing_the_venv(self):
        source = self.checkout()
        venv = self.root / 'env'
        python = venv / 'bin/python'
        python.parent.mkdir(parents=True)
        python.write_bytes(b'\x7fELF')
        python.chmod(0o700)
        cfg = venv / 'pyvenv.cfg'
        cfg.write_text('version_info = 3.10\n')
        folder = venv / 'lib/python3.10/site-packages'
        for name, module, version in [('torch', 'torch', '2.13.0'), ('transformers', 'transformers', '5.12.1'),
                                      ('numpy', 'numpy', '2.2.6'), ('flashinfer-python', 'flashinfer', '0.6.18'),
                                      ('sglang-kernel', 'sgl_kernel', '0.4.6.post1+cu130')]:
            package = folder / module
            package.mkdir(parents=True)
            (package / '__init__.py').write_text('raise RuntimeError()')
            dist = folder / f'{name.replace("-", "_")}-{version}.dist-info'
            dist.mkdir()
            (dist / 'METADATA').write_text(f'Name: {name}\nVersion: {version}\n')
        (folder / 'torch/version.py').write_text("raise RuntimeError()\n__version__ = '2.13.0+cu130'\ncuda: Optional[str] = '13.0'\n")
        req = dict(python=str(python))
        versions = runner['_site_python'](req, ())
        self.assertEqual(versions, VERSIONS)
        self.assertTrue(runner['_site_dependencies'](source, versions))
        cfg.write_text('version = 3.10.14\n')
        old = folder / 'sgl_kernel-0.4.6.post1.dist-info'
        old.mkdir()
        (old / 'METADATA').write_text('Name: sgl-kernel\nVersion: 0.4.6.post1\n')
        with self.assertRaisesRegex(runner['_Problem'], 'sglang_kernel'):
            runner['_site_python'](req, ())
        (folder / 'sglang_kernel-0.4.6.post1+cu130.dist-info').rename(venv / 'saved')
        current = runner['_site_python'](req, ())
        self.assertEqual(current['python'], '3.10.14')
        self.assertTrue(runner['_site_dependencies'](source, current))
        (folder / 'sgl_kernel/__init__.py').unlink()
        with self.assertRaisesRegex(runner['_Problem'], 'sglang_kernel'):
            runner['_site_python'](req, ())
