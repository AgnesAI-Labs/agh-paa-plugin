import base64
import fcntl
import hashlib
import json
import os
from pathlib import Path
import socket
import subprocess
import sys
import tarfile
import tempfile
import unittest
from unittest.mock import patch


PLUGIN = Path(__file__).resolve().parents[1]
runner = {'__name__': 'l3_site_tests'}
for module in ('sg_source', 'inference_env', 'tuner', 'datasets', 'l3_site', 'l3_job'):
    path = PLUGIN / 'src' / (module + '.py')
    exec(compile(path.read_bytes(), str(path), 'exec'), runner)


GSM = PLUGIN / 'assets/gsm8k'
GSM_ID = hashlib.sha256((GSM / 'full-tasks.json').read_bytes()).hexdigest()


class SiteTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        tmp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(tmp.cleanup)
        cls.engine = Path(tmp.name).resolve()
        with tarfile.open(PLUGIN / 'dist/engine.tar.gz') as archive:
            for item in archive:
                if item.isfile() and item.name.startswith(('./api/', './benchmarks/gsm8k/', './config/')):
                    archive.extract(item, cls.engine, filter='data')
        modules = patch.dict(sys.modules)
        modules.start()
        cls.addClassCleanup(modules.stop)
        cls.tools = runner['l3_model_tools'](cls.engine)

    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        self.locks = self.root / 'locks'
        self.enterContext(patch.dict(os.environ, SCHEME_A_LOCK_DIR=str(self.locks), CUDA_VISIBLE_DEVICES='-1'))
        self.model = self.root / '本地 模型' / 'Qwen3.5-9B'
        self.model.mkdir(parents=True)
        self.workspace = self.root / 'workspace'
        self.gsm = self.workspace / 'datasets' / GSM_ID
        self.runs = self.root / 'runs'
        self.runs.mkdir()
        with socket.socket() as sock:
            sock.bind(('127.0.0.1', 0))
            port = sock.getsockname()[1]
        self.req = dict(workspace=str(self.workspace), runs=str(self.runs), release='b' * 64,
                        model=str(self.model), datasetId=GSM_ID, gpus='1,3', port=port,
                        nsys=str(self.root / 'nsys'), sourcePath='', sourceHash='', python='')

    def checkpoint(self):
        config = dict(model_type='qwen3_5', dtype='float16', vocab_size=150000,
                      max_position_embeddings=131072, num_attention_heads=8, num_key_value_heads=2)
        (self.model / 'config.json').write_text(json.dumps(config))
        (self.model / 'tokenizer.json').write_text('{}')
        (self.model / 'chat_template.jinja').write_text('{{ messages[0].content }}')
        header = json.dumps({'tensor': dict(dtype='F16', shape=[2], data_offsets=[0, 4])}).encode()
        (self.model / 'model.safetensors').write_bytes(len(header).to_bytes(8, 'little') + header + bytes(4))

    def questions(self):
        self.workspace.mkdir(mode=0o700)
        data = (GSM / 'full-tasks.json').read_bytes()
        runner['dataset_handle'](dict(action='deploy', workspace=str(self.workspace), datasetId=GSM_ID,
                                      payload=base64.b64encode(data).decode(),
                                      plan=base64.b64encode((GSM / 'plan.json').read_bytes()).decode()))
        return json.loads(data)

    def test_preflight_does_not_execute_interpreter_or_write_files_when_dependencies_missing(self):
        python = self.root / 'venv/bin/python'
        python.parent.mkdir(parents=True)
        marker = self.root / 'executed'
        python.write_text(f'#!/bin/sh\ntouch "{marker}"\n')
        python.chmod(0o700)
        self.req['python'] = str(python)
        report = runner['l3_plan'](self.req, self.engine)
        self.assertFalse(report['ready'])
        self.assertFalse(report['planHash'])
        failures = ' '.join(c['detail'] for c in report['checks'] if not c['ok'])
        for hint in ('Git', 'Python', 'nsys', '同步', 'CUDA_VISIBLE_DEVICES'):
            self.assertIn(hint, failures)
        self.assertFalse(marker.exists())
        self.assertFalse(self.locks.exists())
        self.assertFalse(Path(self.req['workspace']).exists())

    def test_new_model_uses_real_quant_template_and_protocol_even_for_example_name(self):
        self.checkpoint()
        site, shards, size = runner['_site_model'](self.req, self.engine, self.tools, ())
        self.assertEqual((shards, size), (1, 4))
        self.assertEqual(site['stack']['model']['quant'], 'FP16')
        self.assertEqual(site['stack']['model']['config_sha256'], hashlib.sha256((self.model / 'config.json').read_bytes()).hexdigest())
        args = site['server']['args']
        self.assertEqual(args[args.index('--model-path') + 1], str(self.model))
        self.assertEqual(args[args.index('--chat-template') + 1], str(self.model / 'chat_template.jinja'))
        self.assertNotIn('SGLANG_ALLOW_OVERWRITE_LONGER_CONTEXT_LEN', site['server']['env'])
        self.assertNotIn('REPLACE_WITH', json.dumps(site))
        self.req['gpus'] = '1,2,3'
        with self.assertRaisesRegex(ValueError, '注意力头数'):
            runner['_site_model'](self.req, self.engine, self.tools, ())

    def test_rejects_incomplete_or_redirected_model_inputs(self):
        self.checkpoint()
        template = self.model / 'chat_template.jinja'
        template.rename(self.root / 'other')
        with self.assertRaisesRegex(ValueError, 'chat_template.jinja'):
            runner['_site_model'](self.req, self.engine, self.tools, ())
        template.symlink_to(self.root / 'other')
        with self.assertRaisesRegex(ValueError, '链接'):
            runner['_site_model'](self.req, self.engine, self.tools, ())
        template.unlink()
        (self.root / 'other').rename(template)
        (self.model / 'model.safetensors').write_bytes(b'broken')
        with self.assertRaisesRegex(ValueError, '分片头'):
            runner['_site_model'](self.req, self.engine, self.tools, ())

    def test_real_grader_and_changed_source_protocol(self):
        rows = self.questions()
        read = runner['_site_gsm']
        before = read(self.req, self.engine)
        self.assertEqual(before['root'], str(self.gsm))
        self.assertEqual(before['tasks'], GSM_ID)
        self.assertEqual(before['suffix'], json.loads((GSM / 'plan.json').read_bytes())['prompt_suffix'])
        self.assertEqual(before['grader'], hashlib.sha256((self.engine / 'benchmarks/gsm8k/grading.py').read_bytes()).hexdigest())
        (self.gsm / 'plan.json').write_text('{"prompt_suffix":"other"}')
        with self.assertRaisesRegex(ValueError, '已变化'):
            read(self.req, self.engine)
        (self.gsm / 'plan.json').write_bytes((GSM / 'plan.json').read_bytes())
        rows[-1]['answer'] = 'No number. #### ?'
        (self.gsm / 'full-tasks.json').write_text(json.dumps(rows))
        with self.assertRaisesRegex(ValueError, '已变化'):
            read(self.req, self.engine)
        rows.pop()
        (self.gsm / 'full-tasks.json').write_text(json.dumps(rows))
        with self.assertRaisesRegex(ValueError, '已变化'):
            read(self.req, self.engine)

    def test_only_the_managed_builtin_passes_the_gsm_check(self):
        self.questions()
        report = runner['l3_plan'](self.req, self.engine)
        check = next(c for c in report['checks'] if 'GSM8K' in c['label'])
        self.assertTrue(check['ok'], check)
        self.assertNotIn(str(self.gsm), json.dumps(report))
        data = b'[{\"prompt\":\"2 + 3?\"}]'
        other = hashlib.sha256(data).hexdigest()
        runner['dataset_handle'](dict(action='deploy', workspace=str(self.workspace), datasetId=other,
                                      payload=base64.b64encode(data).decode(), plan=''))
        for value in (None, other, str(GSM), str(self.gsm)):
            with self.subTest(value=value), self.assertRaisesRegex(ValueError, '仅支持内置'):
                runner['_site_gsm'](dict(self.req, datasetId=value), self.engine)
        (self.gsm / 'plan.json').unlink()
        with self.assertRaisesRegex(ValueError, '同步|已变化'):
            runner['_site_gsm'](self.req, self.engine)

    def test_rejects_swapped_tokenizer_before_invoking_builder(self):
        self.checkpoint()
        self.questions()
        site, _, _ = runner['_site_model'](self.req, self.engine, self.tools, ())
        job = self.root / 'job'
        job.mkdir(mode=0o700)
        (self.model / 'tokenizer.json').write_text('{"changed":true}')
        plan = dict(ready=True, site=site, gsm=runner['_site_gsm'](self.req, self.engine))
        with self.assertRaisesRegex(ValueError, '模型已变化'):
            runner['l3_build'](self.req, self.engine, job, plan, self.fail)
        self.assertEqual(list(job.iterdir()), [])

    def test_refuses_tampered_generated_grader_and_out_of_vocab_input(self):
        tasks = self.questions()
        gsm = runner['_site_gsm'](self.req, self.engine)
        site = dict(stack=dict(model=dict(path=str(self.model))), quality=dict(max_new_tokens=512), workload=dict(ctx=131072))
        out = self.root / 'quality'
        out.mkdir()
        (out / 'full-tasks.json').write_text(json.dumps(tasks, ensure_ascii=False) + '\n', encoding='utf8')
        data = json.dumps([[100000]] * 1319).encode()
        (out / 'full-inputs.json').write_bytes(data)
        origin = dict(model=str(self.model), chat_template=str(self.model / 'chat_template.jinja'),
                      tasks_source=str(self.gsm / 'full-tasks.json'), tasks_sha256=gsm['tasks'], prompt_suffix=gsm['suffix'],
                      input_sha256=hashlib.sha256(data).hexdigest(), n_tasks=1319, max_new_tokens=512, ctx=131072,
                      enable_thinking=False, template_check_default_vs_production='identical', max_prompt_tokens=1)
        (out / 'provenance.json').write_text(json.dumps(origin))
        grader = out / 'grading.py'
        grader.write_text('raise RuntimeError()')
        with self.assertRaisesRegex(ValueError, '评分程序'):
            runner['_site_quality'](out, site, gsm, 100000)
        grader.write_bytes((self.engine / 'benchmarks/gsm8k/grading.py').read_bytes())
        with self.assertRaisesRegex(ValueError, '词元范围'):
            runner['_site_quality'](out, site, gsm, 100000)

    def test_selected_cards_and_port_honor_real_reservations_locks_and_listeners(self):
        run = self.runs / ('20261222-api-' + 'a' * 24)
        run.mkdir()
        resources = runner['_site_resources']
        for indices, port in (([3], 1), ([7], self.req['port'])):
            self.tools['reserve_gpus'](run, indices, port)
            with self.assertRaisesRegex(ValueError, '预留'):
                resources(self.req, self.tools)
        (run / '.api-pause.json').touch()
        self.locks.mkdir()
        for key in ('gpu3', f"port{self.req['port']}"):
            with (self.locks / (key + '.lock')).open('x') as lock:
                fcntl.flock(lock, fcntl.LOCK_EX)
                with self.assertRaisesRegex(ValueError, '锁定'):
                    resources(self.req, self.tools)
        with socket.socket() as sock:
            sock.bind(('127.0.0.1', 0))
            sock.listen()
            with self.assertRaisesRegex(ValueError, '绑定'):
                resources(dict(self.req, port=sock.getsockname()[1]), self.tools)

    def test_dirty_sibling_and_git_filters_do_not_escape_package_validation(self):
        env = dict(PATH=os.defpath, GIT_CONFIG_GLOBAL=os.devnull, GIT_CONFIG_NOSYSTEM='1')

        def git(*args, data=None):
            return subprocess.check_output(['git', '-C', repo, *args], input=data, env=env).decode().strip()

        # Standalone disposable tree; the package fingerprint does not cover its sibling.
        repo = self.root / 'checkout'
        repo.mkdir()
        git('init', '-q', '--template=')
        (repo / 'python').mkdir()
        path = repo / 'python/tool.py'
        path.write_bytes(b'x=1')
        stream = (b'commit refs/heads/test\ncommitter Test <test@example.invalid> 1234567890 +0000\ndata 4\ntest\n'
                  b'M 100644 inline python/tool.py\ndata 3\nx=1\n\ndone\n')
        git('fast-import', '--quiet', data=stream)
        git('symbolic-ref', 'HEAD', 'refs/heads/test')
        git('read-tree', 'HEAD')
        commit = git('rev-parse', 'HEAD')
        self.assertTrue(runner['_site_clean'](repo, commit))
        self.assertFalse(runner['_site_clean'](repo, '0' * 40))
        path.write_bytes(b'x=2')
        self.assertFalse(runner['_site_clean'](repo, commit))
        path.write_bytes(b'x=1')
        (repo / 'extra').touch()
        self.assertFalse(runner['_site_clean'](repo, commit))
        (repo / '.gitattributes').write_text('*.py filter=probe\n')
        git('config', 'filter.probe.clean', 'touch EXECUTED; cat')
        with self.assertRaisesRegex(ValueError, '过滤器'):
            runner['_site_clean'](repo, commit)
        self.assertFalse((repo / 'EXECUTED').exists())
