import base64
from contextlib import redirect_stdout
import io
import json
import os
from pathlib import Path
import runpy
import sys
import tempfile
import unittest
from unittest.mock import patch


src = Path(__file__).resolve().parents[1] / 'src'
launch = runpy.run_path(str(src / 'inference_env.py'))
inventory = runpy.run_path(str(src / 'ninja_inventory.py'), init_globals=launch)
discover = runpy.run_path(str(src / 'discover.py'), init_globals={**inventory, **runpy.run_path(str(src / 'sg_source.py'))})
manual = runpy.run_path(str(src / 'diagnostics.py'), init_globals=inventory)


class NinjaInventoryTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()
        self.env = self.root / 'my env'
        self.python = self.env / 'bin/python'
        self.python.parent.mkdir(parents=True)
        self.system = self.root / 'system/bin'
        self.system.mkdir(parents=True)
        binary = self.system / 'python3.12'
        binary.write_bytes(b'\x7fELF')
        binary.chmod(0o700)
        self.python.symlink_to(binary)
        (self.env / 'pyvenv.cfg').write_text('version = 3.12.1\n')
        self.site = self.env / 'lib/python3.12/site-packages'
        self.metadata = self.site / 'ninja-1.11.1.4.dist-info/METADATA'
        self.metadata.parent.mkdir(parents=True)
        self.metadata.write_text('Name: ninja\nVersion: 1.11.1.4\n')
        self.ninja = self.python.with_name('ninja')
        self.marker = self.root / 'executed'
        self.ninja.write_text(f'#!/bin/sh\n: > "{self.marker}"\n')
        self.ninja.chmod(0o700)
        system_path = patch.dict(launch['_inference_path'].__globals__, _SYSTEM_PATH=str(self.system))
        system_path.start()
        self.addCleanup(system_path.stop)

    def scan(self):
        return inventory['_ninja_inventory'](str(self.python))

    def test_venv_precedes_system_and_reports_package_without_running(self):
        (self.system / 'ninja').symlink_to(self.ninja)
        package = self.site / 'ninja'
        package.mkdir()
        (package / '__init__.py').write_text(f'open({str(self.marker)!r}, "w").close()')
        ok, detail = self.scan()
        self.assertTrue(ok)
        self.assertIn(str(self.ninja), detail)
        self.assertIn('包版本 1.11.1.4', detail)
        self.assertFalse(self.marker.exists())

    def test_non_executable_venv_falls_back_without_misattributing_package(self):
        self.ninja.chmod(0o600)
        ok, detail = self.scan()
        self.assertFalse(ok)
        self.assertIn(str(self.ninja), detail)
        self.assertIn('不可执行', detail)
        system = self.system / 'ninja'
        system.write_bytes(b'\x7fELF')
        system.chmod(0o700)
        ok, detail = self.scan()
        self.assertTrue(ok)
        self.assertIn(str(system), detail)
        self.assertNotIn('1.11.1.4', detail)
        self.assertIn('L3', detail)

    def test_metadata_must_be_local_regular_and_identify_ninja(self):
        other = self.root / 'outside'
        self.metadata.rename(other)
        self.metadata.symlink_to(other)
        for kind in ('link', 'fifo', 'wrong-name', 'body', 'unsafe-version'):
            with self.subTest(kind=kind):
                if kind == 'fifo':
                    os.mkfifo(self.metadata)
                elif kind == 'wrong-name':
                    self.metadata.write_text('Name: unrelated\nVersion: 1.11.1.4\n')
                elif kind == 'body':
                    self.metadata.write_text('Name: ninja\n\nVersion: 1.11.1.4\n')
                elif kind == 'unsafe-version':
                    self.metadata.write_text('Name: ninja\nVersion: 1.11.1.4+secret\n')
                ok, detail = self.scan()
                self.assertTrue(ok)
                self.assertNotIn('1.11.1.4', detail)
                self.assertNotIn('secret', detail)
                self.assertIn('L3', detail)
                self.metadata.unlink()

    def test_missing_command_does_not_block_tuning(self):
        self.ninja.unlink()
        for name in ('sglang', 'torch'):
            package = self.site / name
            package.mkdir()
            (package / '__init__.py').write_text('raise RuntimeError()')
            info = self.site / f'{name}-1.0.dist-info'
            info.mkdir()
            (info / 'METADATA').write_text(f'Name: {name}\nVersion: 1.0\n')
        (self.site / 'sglang/bench_one_batch.py').write_text('raise RuntimeError()')
        model = self.root / 'model'
        model.mkdir()
        (model / 'config.json').write_text('{"model_type":"qwen"}')
        (model / 'tokenizer.json').write_text('{}')
        (model / 'model.safetensors').write_bytes((8).to_bytes(8, 'little') + b'{"x": 1}abcd')

        def query(*args):
            if args == ('nvidia-smi',):
                return 'CUDA Version: 12.5'
            return '0, H100, GPU-abc0, 81900, 20, 81920, 0, Disabled' if '--query-gpu=' in args[1] else ''

        handle = discover['handle']
        with patch.dict(os.environ, {'HOME': str(self.root)}, clear=True), patch.object(sys, 'platform', 'linux'), \
                patch.dict(handle.__globals__, services=list, query=query):
            result = handle(dict(python=str(self.python), modelPath=str(model)))
        hint = next(row for row in result['checks'] if 'ninja' in row['label'])
        self.assertFalse(hint['ok'])
        self.assertTrue(hint['optional'])
        self.assertIn('包版本 1.11.1.4', hint['detail'])
        self.assertIn('未找到', hint['detail'])
        self.assertTrue(result['tunable'])

    def test_manual_diagnostics_preserve_environment_health_and_detail_limit(self):
        site = self.root / 'site.json'
        config = dict(site=str(site), driver=str(self.root / 'driver/bin/run.py'),
                      runs=str(self.root / 'runs'), reference=str(self.root / 'reference'))
        main = manual['main']
        for present in (True, False):
            with self.subTest(present=present):
                if present:
                    link = self.root.joinpath(*(['\U00020000' * 48] * 4), 'env')
                    link.parent.mkdir(parents=True)
                    link.symlink_to(self.env)
                    site.write_text(json.dumps(dict(python=str(link / 'bin/python'))))
                else:
                    self.ninja.unlink()
                    site.write_text(json.dumps(dict(python=str(self.python))))
                output = io.StringIO()
                with patch.dict(main.__globals__, checks=[], signal=None, query=lambda *args: b''), redirect_stdout(output):
                    main(base64.b64encode(json.dumps(config).encode()))
                env = next(row for row in json.loads(output.getvalue()) if row['label'] == '推理虚拟环境')
                self.assertTrue(env['ok'])
                self.assertIn('包版本 1.11.1.4' if present else '未找到', env['detail'])
                self.assertLessEqual(len(env['detail'].encode('utf-16-le')), 1000)
