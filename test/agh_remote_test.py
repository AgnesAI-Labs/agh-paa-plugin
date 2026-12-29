"""Exercise the actual stdin/isolated-interpreter boundary, without SSH, a model service or GPUs."""
import csv
import fcntl
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import runpy
import sqlite3
from contextlib import closing
import subprocess
import sys
import tarfile
import tempfile
import unittest
from unittest.mock import patch


PLUGIN = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location('agh_remote', PLUGIN / 'src/agh_remote.py')
remote = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(remote)
RID = '20261223-api-' + 'b' * 24

# v0.20.0's filter was the only changed engine code. Run it with the packaged
# worker so a clean test checkout doesn't need the previous release archive.
LEGACY_DEV_ENV = r"""
def dev_secret(key):
    import re
    name = key.upper()
    if name in ('PAA_JOB_TOKEN', 'PAA_DEV_MODEL_DIR'):
        return False
    return bool(name.startswith(('PAA_', 'OPENCODE_', 'DEEPSEEK_', 'OPENAI_', 'ANTHROPIC_'))
                or name in ('XDG_DATA_HOME', 'XDG_STATE_HOME', 'XDG_CONFIG_HOME', 'XDG_RUNTIME_DIR')
                or re.search(r'KEY|TOKEN(?:_|$)|AUTH|PASSWORD|SECRET|CREDENTIAL|PROXY|COOKIE', name))
"""


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def dump(path, value):
    path.write_text(json.dumps(value), encoding='utf-8')


def drafts():
    plan = dict(development_type='dispatch', type_reason='依据真实层与冻结的解码行验证调用分发',
                kernel_lines=[2], m_values=[1, 2], n=4, k=8,
                source_lines=[dict(file='srt/layers/project.py', start=1, end=2)])
    patch = '''import os
import torch
FLAG = 'CAND_DRAFT'
def project(x, w):
    return torch.nn.functional.linear(x, w)
def apply(log):
    if os.getenv(FLAG) == '1':
        log(hit=True, M=1, N=4, K=8)
'''
    meta = dict(id='projection', N=4, K=8, dtype='float16', weight_dtype='float16', quant_method='none',
                reference_kind='fp64', source=dict(kind='real_model', weights='checkpoint',
                                                   checkpoint='Qwen-7B', layer='model.layers.0.project'))
    functions = 'CASE_METADATA=' + repr(meta) + '''
def make_inputs(m):
    import os
    import torch
    from safetensors import safe_open
    with safe_open(os.path.join(os.getenv('PAA_DEV_MODEL_DIR'), 'model.safetensors'), framework='pt') as f:
        return torch.randn(m, 8, device='cuda', dtype=torch.float16), f.get_tensor('model.layers.0.project.weight').cuda()
def original(x, w):
    return x @ w.T
def candidate(x, w):
    import patch
    return patch.project(x, w)
def candidate_off(x, w):
    import patch
    return patch.project(x, w)
def reference(x, w):
    return x.double() @ w.double().T
'''
    return {'plan.json': json.dumps(plan), 'patch.py': patch, 'functions.py': functions}


class RemoteDevelopmentTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        temp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(temp.cleanup)
        release = Path(temp.name).resolve()
        engine = release / 'engine'
        cls.driver = engine / 'drivers/source-override-code/bin/run.py'
        with tarfile.open(PLUGIN / 'dist/engine.tar.gz') as archive:
            for item in archive:
                if item.isfile() and item.name.startswith(('./api/', './docs/paa-development.md', './delivery/candidates.json',
                        './tools/lt_capture/', './delivery/lt-small-dense-inputs/signature-map.json',
                        './drivers/knowledge/', './drivers/source-override-code/bin/', './drivers/source-override-code/templates/candidate/')):
                    archive.extract(item, engine, filter='data')
        modules = ('sg_source', 'inference_env', 'tuner', 'datasets', 'l3_site', 'l3_smoke', 'l3_job')
        runner = release / 'runner.py'
        runner.write_text('\n'.join((PLUGIN / 'src' / (name + '.py')).read_text() for name in modules))
        cls.tools = runpy.run_path(str(runner))
        with patch.dict(sys.modules), patch.object(sys, 'path', [str(engine), *sys.path]):
            from api.dev_s4 import DEV_ENV
            cls.dev_env = DEV_ENV

    def setUp(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        self.run = root / 'runs' / RID
        self.source = root / 'checkout'
        self.model = root / 'Qwen-7B'
        self.bundle = self.run / 'S3/api-screening'
        package = self.source / 'python/sglang'
        for folder in (self.bundle, self.run / 'S2', package / 'srt/layers', self.model):
            folder.mkdir(parents=True)
        (package / '__init__.py').write_text('__version__="1.0.0"\n')
        (package / 'launch_server.py').write_text('raise AssertionError("do not execute")\n')
        (package / 'srt/layers/project.py').write_text('def project(x, w):\n    return x @ w.T\n# /srv/private/cache\n')
        (package / 'srt/layers/private.json').write_text('{"secret":"not-for-agent"}')
        (package / 'srt/outside.py').write_text('INTERNAL = True\n')
        # Build a disposable committed tree without looking at the user's Git config or index.
        env = dict(PATH=os.defpath, GIT_CONFIG_GLOBAL=os.devnull, GIT_CONFIG_NOSYSTEM='1')

        def git(*args, data=None):
            return subprocess.check_output(['git', '-C', self.source, *args], input=data, env=env).decode().strip()

        git('init', '-q', '--template=')
        stream = b'commit refs/heads/test\ncommitter Test <test@example.invalid> 1234567890 +0000\ndata 4\ntest\n'
        for path in sorted(package.rglob('*')):
            if path.is_file():
                data = path.read_bytes()
                stream += f'M 100644 inline {path.relative_to(self.source)}\ndata {len(data)}\n'.encode() + data + b'\n'
        git('fast-import', '--quiet', data=stream + b'\ndone\n')
        git('symbolic-ref', 'HEAD', 'refs/heads/test')
        git('read-tree', 'HEAD')
        source = self.tools['sg_source'](str(self.source))
        dump(self.run / 'sglang-source.json', dict(state=dict(path=str(self.source), clean=True, commit=source['commit'])))
        dump(self.model / 'config.json', dict(model_type='qwen', dtype='float16', hidden_size=8, private='not-for-agent'))
        (self.model / 'chat_template.jinja').write_text('{{ messages }}')
        (self.model / 'tokenizer.json').write_text('{}')
        # Deliberately invalid: even an otherwise authorized attempt must stop before CUDA discovery.
        (self.model / 'model.safetensors').write_bytes(b'not-for-agent')
        model = dict(path=str(self.model), name=self.model.name, quant='FP16', config_sha256=sha(self.model / 'config.json'),
                     input_identity_sha256=self.tools['_site_model_identity'](self.model))
        site = dict(stack=dict(model=model, gpu=dict(sm='SM120')), gpus='0', port=30030,
                    sglang=dict(path=str(self.source), pythonpath=str(self.source / 'python'),
                                commit=source['commit'], fingerprint=source['fingerprint']),
                    python=sys.executable, nsys=sys.executable, server=dict(args=['--model-path', str(self.model)]),
                    gates=dict(hit_gain_bound_min=0.005, ref_err_ratio=1.1))
        site['executables_sha256'] = self.tools['_site_executables'](site)
        dump(self.run / 'site.json', site)
        (self.run / 'S2/kernels.csv').write_text('name,batch_type,grid_x,grid_y,grid_z,block_x,block_y,block_z,pct_all_gpu\n'
                                                 'project,DECODE,1,1,1,32,1,1,2.5\n')
        dump(self.run / 'S2/breakdown.json', dict(coverage_pass=True, coverage_pct=99))
        s2 = {key: sha(self.run / key) for key in ('S2/kernels.csv', 'S2/breakdown.json')}
        dump(self.run / 'state.json', dict(stages=dict(S0={}, S1={}, S2=dict(evidence=s2)), site_sha256=sha(self.run / 'site.json')))
        catalog = self.driver.parents[2] / 'knowledge/kb/network/lxe-inference-optimization/catalog.jsonl'
        extra = dict(source='network', network=[], catalog_sha256=sha(catalog), catalog_size=905)
        dump(self.bundle / 'summary.json', dict(source_sha256={**s2, 'site.json': sha(self.run / 'site.json')},
                                                kb_release='network-only-v1', supplemental=extra))
        for name in ('methods', 'closed', 'kb-lookup'):
            dump(self.bundle / (name + '.json'), dict(rows=[], memory_entries=[]))

    def invoke(self, action, status='ok', **params):
        request = dict(action=action, driver=str(self.driver), root=str(self.run.parent), python=sys.executable,
                       seconds=15, run_id=RID, **params)
        result = subprocess.run([sys.executable, '-I', '-B', '-'], input=remote._script(request, self.dev_env),
                                capture_output=True, encoding='utf-8', timeout=20)
        self.assertEqual(result.returncode, 0, result.stderr)
        response = json.loads(result.stdout)
        self.assertEqual(response['status'], status, response.get('reason'))
        return response['value'] if status == 'ok' else response['reason']

    def research(self, allowed):
        state = self.run / 'state.json'
        dump(state, {**json.loads(state.read_bytes()), 'candidate_policy': 'research_only', 'auto_capture': allowed})

    def demand_site(self):
        self.research(True)
        trace = self.run / 'S2/DIAG_NSYS/trace.sqlite'
        trace.parent.mkdir()
        with closing(sqlite3.connect(trace)) as db:
            db.executescript('''
                CREATE TABLE StringIds(id,value);
                INSERT INTO StringIds VALUES(1,'project'),(2,'gemm');
                CREATE TABLE NVTX_EVENTS(start,end,globalTid,text);
                CREATE TABLE CUPTI_ACTIVITY_KIND_RUNTIME(start,correlationId,globalTid);
                CREATE TABLE CUPTI_ACTIVITY_KIND_KERNEL(start,end,deviceId,shortName,correlationId,globalPid,
                  gridX,gridY,gridZ,blockX,blockY,blockZ);
            ''')
            for i, (kernel, us) in enumerate([(1, 5), (1, 9), (2, 3)], 1):
                t = i * 20000
                db.execute('INSERT INTO NVTX_EVENTS VALUES (?,?,16777218,?)', (t-100, t+100, 'OB:DECODE:2:ext0:ctx512'))
                db.execute('INSERT INTO CUPTI_ACTIVITY_KIND_RUNTIME VALUES (?,?,16777218)', (t, i))
                db.execute('INSERT INTO CUPTI_ACTIVITY_KIND_KERNEL VALUES (?,?,0,?,?,16777216,1,1,1,32,1,1)',
                           (t+1, t+1+us*1000, kernel, i))
            db.commit()
        driver = runpy.run_path(str(self.driver.with_name('attribute.py')))
        profile, rows = driver['analyze'](trace, None)
        dump(self.run / 'S2/breakdown.json', profile)
        with (self.run / 'S2/kernels.csv').open('w', newline='') as out:
            writer = csv.DictWriter(out, driver['CSV_FIELDS'])
            writer.writeheader()
            writer.writerows(rows)
        state = json.loads((self.run / 'state.json').read_bytes())
        state['capture_policy'] = 'on_demand'
        evidence = state['stages']['S2']['evidence']
        for name in evidence:
            evidence[name] = sha(self.run / name)
        dump(self.run / 'state.json', state)
        summary = self.bundle / 'summary.json'
        data = json.loads(summary.read_bytes())
        data['source_sha256'].update(evidence)
        dump(summary, data)
        self.assertIs(self.invoke('capture', attempt=1), False)
        return trace

    def test_measured_demand_history_partial_reuse_and_stale_authorization(self):
        trace = self.demand_site()
        original = self.invoke('collect')
        self.assertTrue(original['allow_capture'])
        def ask(fp, lines, status='ok'):
            return self.invoke('demand', status, attempt=1, fingerprint=fp,
                               request=dict(mode='latency', lines=lines, reason='检查尾延迟'))
        for bad in ([True], [99], []):
            ask(original['fingerprint'], bad, 'conflict')
        first = ask(original['fingerprint'], [2, 2])
        self.assertNotIn(str(trace.parent), first['captures'])
        row = json.loads(first['captures'])['captures'][0]['rows'][0]
        self.assertEqual([row[k] for k in ('count', 'p50_us', 'p95_us', 'ctx_max')], [2, 5, 9, 512])
        ask(original['fingerprint'], [3], 'conflict')
        second = ask(first['fingerprint'], [2, 3])
        self.assertEqual(second['collected'], [3])
        final = ask(second['fingerprint'], [2, 3])
        self.assertEqual(final['collected'], [])
        self.assertEqual(final['fingerprint'], second['fingerprint'])
        self.assertEqual(self.invoke('collect')['files']['context/captures.json'], final['captures'])
        self.invoke('stage', fingerprint=final['fingerprint'], drafts=drafts())
        self.invoke('stage', 'conflict', fingerprint=first['fingerprint'], drafts=drafts())
        module = runpy.run_path(str(PLUGIN / 'src/capture_history.py'), run_name='api.capture_history')
        self.enterContext(patch.dict(sys.modules))
        self.enterContext(patch.object(sys, 'path', [str(self.driver.parents[3]), *sys.path]))
        folder = self.run / 'S3/development/100/pending-1'
        folder.mkdir(parents=True)
        for i, lines in enumerate(([2], [2, 3], [3]), 1):
            dump(folder / f'request-{i}.json', dict(lines=lines, mode='latency', reason='分析', reused=i == 3, tools='private'))
        with patch.dict(os.environ, PAA_SSH_TARGET='', PAA_RUNS_ROOT=str(self.run.parent)):
            history = module['local_history'](RID)
            self.assertEqual([r['reused'] for r in history], [[], [2], [3]])
            self.assertNotIn('private', str(history))
            self.assertEqual(module['local_history'](RID, 'another-task'), [])
        trace.write_bytes(b'changed')
        self.invoke('collect', 'conflict')
        self.invoke('stage', 'conflict', fingerprint=final['fingerprint'], drafts=drafts())

    def test_existing_broken_trace_never_falls_back_to_replay(self):
        trace = self.demand_site()
        fp = self.invoke('collect')['fingerprint']
        trace.write_bytes(b'invalid')
        self.invoke('demand', 'conflict', attempt=1, fingerprint=fp,
                    request=dict(mode='latency', lines=[2], reason='核对尾延迟'))
        self.assertFalse((self.run / 'S3/demand').exists())
        self.assertFalse((self.run / 'S3/development/capture.log').exists())

    def test_only_explicit_research_grant_can_check_and_skip_unmatched_capture(self):
        self.invoke('capture', 'conflict', attempt=1)
        for allowed in (False, 'true', 1):
            self.research(allowed)
            self.invoke('capture', 'conflict', attempt=1)
        self.research(True)
        self.invoke('collect', 'conflict')
        self.assertIs(self.invoke('capture', attempt=1), False)
        self.assertIs(self.invoke('capture', attempt=1), False)
        context = self.invoke('collect')
        self.assertFalse(context['allow_capture'])
        self.invoke('demand', 'conflict', attempt=1, fingerprint=context['fingerprint'],
                    request=dict(mode='replay', lines=[2], reason='未授权'))
        self.assertNotIn('context/projections.json', context['files'])
        self.assertEqual(json.loads(context['files']['context/priority.json']), {'mode': 'explore'})
        self.assertEqual(json.loads(context['files']['context/knowledge.json'])['supplemental']['catalog_size'], 905)
        self.assertFalse((self.run / 'S3/lt-capture').exists())
        self.research(False)
        self.invoke('stage', 'conflict', fingerprint=context['fingerprint'], drafts=drafts())

    def test_partial_or_redirected_capture_cannot_become_development_input(self):
        self.research(True)
        dest = self.run / 'S3/lt-capture'
        dest.mkdir()
        (dest / 'trace.sqlite').write_bytes(b'partial')
        self.invoke('capture', 'conflict', attempt=1)
        self.invoke('collect', 'conflict')
        self.assertEqual((dest / 'trace.sqlite').read_bytes(), b'partial')
        dest.rename(self.run / 'saved')
        dest.symlink_to(self.run / 'saved')
        self.invoke('capture', 'conflict', attempt=1)

    def prepare_auto_capture(self):
        self.research(True)
        run = self.run
        config = self.model / 'config.json'
        dump(config, dict(model_type='qwen3_5', hidden_size=4096, intermediate_size=12288))
        header = {'model.language_model.layers.0.' + layer + '.weight': dict(shape=[4096, k], dtype='BF16')
                  for layer, k in [('linear_attn.out_proj', 4096), ('mlp.down_proj', 12288)]}
        raw = json.dumps(header).encode()
        (self.model / 'model.safetensors').write_bytes(len(raw).to_bytes(8, 'little') + raw)
        dump(self.model / 'model.safetensors.index.json', dict(weight_map=dict.fromkeys(header, 'model.safetensors')))
        site = json.loads((run / 'site.json').read_bytes())
        site['stack']['model'].update(quant='BF16', config_sha256=sha(config),
                                      input_identity_sha256=self.tools['_site_model_identity'](self.model))
        dump(run / 'site.json', site)
        mapping = self.driver.parents[3] / 'delivery/lt-small-dense-inputs/signature-map.json'
        signature = json.loads(mapping.read_bytes())['down|linear_out|o|lt_small_dense'][0]
        with (run / 'S2/kernels.csv').open('w', newline='') as stream:
            writer = csv.writer(stream)
            writer.writerow('name grid_x grid_y grid_z block_x block_y block_z batch_type pct_all_gpu'.split())
            writer.writerow([*signature, 'DECODE', 20])
        dump(run / 'S2/breakdown.json', dict(mode='nvtx_batch', coverage_pass=True, coverage_pct=99))
        s2 = {key: sha(run / key) for key in ('S2/kernels.csv', 'S2/breakdown.json')}
        state = json.loads((run / 'state.json').read_bytes())
        state.update(site_sha256=sha(run / 'site.json'), model_config_sha256=sha(config))
        state['stages']['S2']['evidence'] = s2
        dump(run / 'state.json', state)
        summary = self.bundle / 'summary.json'
        dump(summary, {**json.loads(summary.read_bytes()), 'source_sha256': {**s2, 'site.json': state['site_sha256']}})
        (run / 'S0').mkdir()
        request = dict(id=1, input_len=512, output_len=32)
        dump(run / 'S0/workload.json', dict(requests=[request]))
        dump(run / 'S0/freeze.json', dict(workload_sha256=sha(run / 'S0/workload.json')))
        dump(run / 'S2/diagnose-frozen.json', dict(nsys_window_s=[1, 2]))
        return mapping, s2, request

    def test_completed_replay_is_verified_once_and_only_its_summary_reaches_the_model(self):
        # Start with a completed GPU run. Matching and validation use the packaged engine.
        mapping, s2, request = self.prepare_auto_capture()
        run = self.run
        dest = run / 'S3/lt-capture'
        trace = dest / 'LT_LAYER_NSYS'
        trace.mkdir(parents=True)
        for file in ('trace.sqlite', 'layers-0.jsonl', 'launch.json', 'done.json'):
            (trace / file).write_text('raw trace must stay remote')
        for file in ('lt-capture-frozen.json', 'markers.so'):
            (dest / file).touch()
        dump(trace / 'P1.json', dict(rows=[dict(request, completion_tokens=32)]))
        dump(dest / 'launch-confirmation-0.json', dict(choice='custom', user_response='auto_capture=true'))
        row = dict(projection='mlp.down_proj', signature=0, layer=0, graph=False, m=2, n=4096, k=12288, count=1, ns=19)
        inputs = ['site.json', 'S0/freeze.json', 'sglang-source.json', 'S2/diagnose-frozen.json',
                  *s2, 'S3/api-screening/summary.json']
        dump(dest / 'report.json', dict(run=RID, signature_sha256=sha(mapping), window=[1, 2],
             stats=dict(total_ns=100, matched_ns=20, confirmed_ns=19, unmatched_ns=1, rows=[row]),
             inputs={key: sha(run / key) for key in inputs},
             artifacts={str(p.relative_to(dest)): sha(p) for p in dest.rglob('*') if p.is_file()}))
        dump(dest / 'complete.json', dict(report_sha256=sha(dest / 'report.json')))
        self.assertIs(self.invoke('capture', attempt=1), True)
        self.assertIs(self.invoke('capture', attempt=1), True)
        data = self.invoke('collect')
        material = json.loads(data['files']['context/projections.json'])
        self.assertEqual(material['s2_lines'], [dict(line=2, signature=0)])
        self.assertEqual(material['trial']['supported_pct'], 19)
        self.assertNotIn('raw trace must stay remote', str(data))
        self.invoke('stage', fingerprint=data['fingerprint'], drafts=drafts())
        (trace / 'trace.sqlite').write_text('changed')
        self.invoke('stage', 'conflict', fingerprint=data['fingerprint'], drafts=drafts())
        self.invoke('capture', 'conflict', attempt=1)

    def assert_child_git(self, env):
        subprocess.run(['git', 'config', '--list'], env=env, cwd=self.run, check=True, capture_output=True)
        self.assertFalse(any(key.startswith(('GIT_CONFIG_KEY_', 'GIT_CONFIG_VALUE_')) for key in env))
        self.assertNotIn('GIT_CONFIG_COUNT', env)
        self.assertEqual(env['GIT_CONFIG_GLOBAL'], os.devnull)
        self.assertEqual(env['GIT_CONFIG_NOSYSTEM'], '1')
        self.assertEqual(env['GIT_NO_REPLACE_OBJECTS'], '1')

    def check_gpu_child(self, action, **params):
        class ReachedGPU(Exception):
            pass

        # Replace GPU discovery with a controller-side Git check, then stop at
        # the actual packaged child's launch boundary, before acquiring a GPU.
        check = """
def check_resume_gpu(run, driver, state):
    for key, expected in (('core.hooksPath', os.devnull), ('core.fsmonitor', 'false')):
        value = subprocess.check_output(['git', 'config', '--get', key], cwd=run, text=True)
        if value.strip() != expected:
            raise AssertionError(key)
"""

        def launch(command, *, env, **kwargs):
            self.assertEqual('--demand-lines' in command, action == 'demand')
            self.assertEqual(env['PATH'], self.tools['_inference_path'](sys.executable))
            self.assert_child_git(env)
            raise ReachedGPU

        req = dict(action=action, run_id=RID, root=str(self.run.parent), driver=str(self.driver),
                   python=sys.executable, **params)
        engine = self.driver.parents[3]
        for version, policy in (('carried', LEGACY_DEV_ENV), ('current', self.dev_env)):
            with self.subTest(version=version), patch.dict(sys.modules), patch.dict(os.environ), \
                    patch.object(sys, 'path', [str(engine), *sys.path]):
                from api import dev_s4, development, run_control
                worker = dev_s4.DEV_WORKER.replace(dev_s4.DEV_ENV, policy).replace(repr(dev_s4.DEV_ENV), repr(policy))
                with patch.object(dev_s4, 'DEV_ENV', policy), patch.object(dev_s4, 'DEV_WORKER', worker), \
                        patch.object(run_control, 'RESUME_GPU_CHECK', check), patch.object(development, 'run_child', launch):
                    with self.assertRaises(ReachedGPU):
                        remote._remote(req, self.dev_env)

    def test_auto_capture_child_git(self):
        self.prepare_auto_capture()
        self.check_gpu_child('capture', attempt=1)

    def test_demand_replay_child_git(self):
        self.demand_site()
        self.check_gpu_child('demand', attempt=1, fingerprint=self.invoke('collect')['fingerprint'],
                             request=dict(mode='replay', lines=[2], reason='回放热点'))

    def test_probe_child_git(self):
        fp = self.invoke('collect')['fingerprint']
        draft = drafts()
        selected = self.invoke('stage', fingerprint=fp, drafts=draft)
        self.check_gpu_child('measure', fingerprint=fp, expected_hash=selected['hash'], drafts=draft)

    def test_research_s4_requires_this_runs_development_archive(self):
        self.enterContext(patch.dict(sys.modules))
        self.enterContext(patch.object(sys, 'path', [str(self.driver.parents[3]), *sys.path]))
        from api import paa_s4
        self.research(False)
        work = self.run.parent / 'draft-work'
        work.mkdir()
        state = remote._state(self.run, self.driver, self.tools)
        fingerprint, priority, _, _ = remote._context(work, self.run, self.driver, state, False)
        selected, _, spec, _ = remote._build(self.run, self.driver, work, state, priority, fingerprint, drafts())
        cid = selected['id']
        remote._publish(self.run, work / 'package', cid, spec, state[3], work)
        checks = {}
        exec(paa_s4.S4_COMMON, checks)
        self.assertEqual(checks['s4_spec'](self.run, cid)['manifest_sha256'], selected['manifest_sha256'])
        with self.assertRaisesRegex(ValueError, '已有补丁'):
            checks['s4_spec'](self.run, 'LT_SMALL_DENSE')
        next((self.run / 'S3/development').glob('*/*/package/manifest.json')).write_text('{}')
        with self.assertRaisesRegex(ValueError, '开发记录'):
            checks['s4_spec'](self.run, cid)

    def test_preflight_and_measurement_pin_the_same_non_reference_checkout(self):
        source = self.tools['sg_source'](str(self.source))
        req = dict(sourcePath=source['pythonPath'], sourceHash=source['fingerprint'])
        selected = self.tools['_site_sglang'](req, PLUGIN / 'engine', ())
        self.assertEqual(selected['commit'], source['commit'])
        self.assertNotEqual(selected['commit'], self.tools['_SITE_REV'])
        pin = runpy.run_path(str(self.driver.with_name('common.py')))['pin_sglang_source']
        self.run.joinpath('sglang-source.json').unlink()
        site = dict(sglang=selected)
        self.assertEqual(pin(self.run, site)['commit'], selected['commit'])
        self.assertTrue(pin(self.run, site)['clean'])
        (self.source / 'python/sglang/srt/layers/project.py').write_text('modified = True')
        with self.assertRaisesRegex(ValueError, 'source changed'):
            pin(self.run, site)
        with self.assertRaisesRegex(ValueError, '干净'):
            self.tools['_site_sglang'](req, PLUGIN / 'engine', ())

    def test_other_reference_commit_blocks_source_collection_before_development(self):
        pin = self.run / 'sglang-source.json'
        original = json.loads(pin.read_bytes())['state']
        for change in (dict(commit='a' * 40), dict(clean=False)):
            dump(pin, dict(state={**original, **change}))
            self.assertIn('源码提交', self.invoke('collect', 'conflict'))

    def test_context_only_returns_authorized_tracked_sources_and_minimal_summaries(self):
        bundle = self.invoke('collect')
        files = bundle['files']
        self.assertEqual(set(files), {'context/' + name for name in (
            'task.md', 'files.txt', 'model.json', 'hotspots.json', 'knowledge.json', 'priority.json',
            'patch-template.py', 'srt/layers/project.py')})
        self.assertIn('CASE_METADATA', files['context/task.md'])
        self.assertEqual(files['context/files.txt'].splitlines(), ['context/srt/layers/project.py'])
        self.assertIn('def project', files[files['context/files.txt']])
        self.assertEqual(json.loads(files['context/hotspots.json'])[0]['line'], 2)
        self.assertEqual(json.loads(files['context/model.json'])['model'], self.model.name)
        for hidden in ('not-for-agent', str(self.source), str(self.model), '/srv/private/cache'):
            self.assertNotIn(hidden, str(files))
        self.assertRegex(bundle['fingerprint'], r'^[a-f0-9]{64}$')
        (self.source / 'python/sglang/srt/layers/untracked.py').write_text('secret = 42')
        self.invoke('collect', 'conflict')

    def test_authorization_binds_code_and_evidence_and_never_publishes_a_failed_probe(self):
        before = {p: sha(p) for p in self.run.rglob('*') if p.is_file()}
        fp = self.invoke('collect')['fingerprint']
        draft = drafts()
        # Imports would fail in the empty controller environment. Staging must only parse them.
        staged = self.invoke('stage', fingerprint=fp, drafts=draft)
        self.assertRegex(staged['cid'], r'^DEV_[0-9A-F]{16}$')
        changed = {**draft, 'patch.py': draft['patch.py'] + '\n# changed\n'}
        self.assertNotEqual(self.invoke('stage', fingerprint=fp, drafts=changed)['hash'], staged['hash'])
        args = dict(fingerprint=fp, expected_hash=staged['hash'])
        self.assertIn('授权', self.invoke('measure', 'conflict', drafts=changed, **args))
        self.assertFalse((self.run / '.agh-development').exists())
        self.invoke('publish', 'conflict', drafts=draft, **args)
        self.invoke('measure', 'conflict', drafts=draft, **args)
        self.assertFalse((self.run / '.agh-development' / staged['cid']).exists())
        self.invoke('publish', 'conflict', drafts=draft, **args)
        self.assertEqual(before, {p: sha(p) for p in before})
        self.assertEqual(list((self.run / 'S3').iterdir()), [self.bundle])
        self.assertFalse((self.run / 'cand').exists())
        dump(self.bundle / 'methods.json', dict(rows=[], revision=2))
        self.assertIn('变化', self.invoke('stage', 'conflict', fingerprint=fp, drafts=draft))
        self.assertNotEqual(self.invoke('collect')['fingerprint'], fp)

    def test_static_feedback_locates_multiple_errors_without_echoing_source(self):
        fp = self.invoke('collect')['fingerprint']
        draft = drafts()
        draft['patch.py'] += 'getattr(log, "private_name")\ngetattr(log, "another_private_name")\n'
        reason = self.invoke('stage', 'invalid', fingerprint=fp, drafts=draft)
        self.assertEqual(reason.splitlines(), [f'patch.py:{n} 存在不允许的动态调用 getattr' for n in (9, 10)])
        draft['patch.py'] = drafts()['patch.py'] + 'private_name = (\n'
        reason = self.invoke('stage', 'invalid', fingerprint=fp, drafts=draft)
        self.assertIn('patch.py:9 语法错误', reason)
        self.assertNotIn('private_name', reason)

    def test_preflight_combines_plan_code_and_adapter_errors_without_execution(self):
        fp = self.invoke('collect')['fingerprint']
        draft = drafts()
        plan = json.loads(draft['plan.json'])
        plan['N'] = plan.pop('n')
        plan['kernel_lines'] = [1234]
        plan['source_lines'][0]['end'] = 600
        draft['plan.json'] = json.dumps(plan)
        draft['patch.py'] += '''import triton as tr
def run(x, w):
    @tr.jit
    def inner():
        pass
    return inner()
'''
        draft['functions.py'] = draft['functions.py'].replace('patch.project(x, w)', 'patch.project(w)', 1).replace(
            'patch.project(x, w)', 'patch.private_implementation(x, w)').replace('Qwen-7B', 'other')
        reason = self.invoke('stage', 'invalid', fingerprint=fp, drafts=draft)
        for hint in ('小写正整数', 'kernel_lines', '行号越界', 'dispatch', '录制失效', 'checkpoint',
                     '调用参数', '未定义'):
            self.assertIn(hint, reason)
        self.assertNotIn('private_implementation', reason)
        self.assertFalse((self.run/'.agh-development').exists())
        draft['patch.py'] = 'not_python('
        draft['functions.py'] = 'import torch\n'
        reason = self.invoke('stage', 'invalid', fingerprint=fp, drafts=draft)
        self.assertIn('patch.py:1 语法错误', reason)
        self.assertIn('functions.py 缺少 make_inputs', reason)
        self.assertIn('kernel_lines', reason)

    def test_aliased_call_with_defaults_and_keyword_only_arguments(self):
        fp = self.invoke('collect')['fingerprint']
        draft = drafts()
        draft['patch.py'] = draft['patch.py'].replace('project(x, w)', 'project(x, /, w=None, *, use)')
        draft['functions.py'] = draft['functions.py'].replace('import patch\n    return patch.project(x, w)',
            'from patch import project as project_op\n    return project_op(x, w, use=True)')
        stage = self.invoke('stage', fingerprint=fp, drafts=draft)
        self.assertRegex(stage['cid'], r'^DEV_')
        draft['functions.py'] = draft['functions.py'].replace(', use=True', '')
        self.assertIn('调用参数', self.invoke('stage', 'invalid', fingerprint=fp, drafts=draft))

    def test_only_known_srt_boolean_flag_is_allowed_and_errors_are_bounded(self):
        flag = ('class Flag:\n    def __init__(self, default, *, secret: bool = False):\n'
                '        self.secret = secret\n        super().__init__(default, secret=secret)\n')
        self.assertEqual(remote._clean(flag, srt_source=True), flag)
        with self.assertRaises(remote._Conflict):
            remote._clean(flag)
        for text in (flag.replace(': bool', ': str'), flag + 'password = "not-public"\n',
                     flag.replace('self.secret = secret', 'self.secret = "secret"')):
            with self.assertRaises(remote._Conflict):
                remote._clean(text, srt_source=True)
        errors = remote._error_list(f'patch.py:{i} 禁止访问系统模块。' for i in range(1, 3501))
        self.assertLessEqual(len(errors.encode()), 65536)
        self.assertIn('3500', errors)
        self.assertTrue(errors.endswith('禁止访问系统模块。'))

    def test_probe_timeout_archives_separate_trials_and_never_grants_publication(self):
        self.enterContext(patch.dict(sys.modules))
        self.enterContext(patch.object(sys, 'path', [str(self.driver.parents[3]), *sys.path]))
        from api import dev_probe
        from api.opencode_stage import StageReviewError
        fp = self.invoke('collect')['fingerprint']
        draft = drafts()
        selected = self.invoke('stage', fingerprint=fp, drafts=draft)
        req = dict(action='measure', drafts=draft, fingerprint=fp, expected_hash=selected['hash'])

        def timeout(run, driver, site, package, spec, trial):
            (trial / 'probe.log').write_text('timed out')
            raise StageReviewError('probe') from subprocess.TimeoutExpired('gpu', 1800)

        with patch.object(dev_probe, 'measure', timeout):
            for _ in range(2):
                with tempfile.TemporaryDirectory() as tmp:
                    result = remote._operation(req, self.run, self.driver, self.tools, Path(tmp).resolve())
                self.assertEqual(result, dict(status='probe_timeout', fingerprint=fp, **selected))
        records = self.run / '.agh-development'
        archives = list(records.glob(selected['cid'] + '-timeout-*'))
        self.assertEqual(len(archives), 2)
        for folder in archives:
            self.assertEqual((folder / 'probe.log').read_text(), 'timed out')
            self.assertTrue((folder / 'package/manifest.json').is_file())
            self.assertFalse((folder / 'receipt.json').exists())
        self.invoke('publish', 'conflict', drafts=draft, fingerprint=fp, expected_hash=selected['hash'])
        self.assertFalse((self.run / 'S3/candidates').exists())

    def test_rejects_extra_files_access_to_control_environment_and_deceptive_weight_adapter(self):
        fp = self.invoke('collect')['fingerprint']
        draft = drafts()
        for change in ({'../site.json': '{}'}, {'patch.py': draft['patch.py'] + 'import subprocess\n'},
                       {'patch.py': draft['patch.py'] + 'k = os.getenv("PAA_JOB_TOKEN")\n'},
                       {'functions.py': draft['functions.py'].replace('safe_open(', 'fabricate(')},
                       {'plan.json': '测' * 22000}):
            with self.subTest(file=next(iter(change))):
                self.invoke('stage', 'invalid', fingerprint=fp, drafts={**draft, **change})
        self.assertFalse((self.run / 'S3/candidates').exists())

    def test_pause_lock_symlink_and_preexisting_review_are_not_repairable(self):
        with (self.run / '.drive.lock').open('a') as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            self.invoke('collect', 'conflict')
        pause = self.run / '.api-pause.json'
        pause.touch()
        self.invoke('collect', 'conflict')
        pause.unlink()
        review = self.run / 'S3/agent-candidate-review.json'
        review.write_text('existing')
        self.invoke('collect', 'conflict')
        self.assertEqual(review.read_text(), 'existing')
        review.unlink()
        (self.run / 'S3/candidates').symlink_to(self.model, target_is_directory=True)
        self.invoke('collect', 'conflict')

    def test_probe_and_timing_use_the_frozen_inference_venv(self):
        self.enterContext(patch.dict(sys.modules))
        self.enterContext(patch.object(sys, 'path', [str(self.driver.parents[3]), *sys.path]))
        from api import dev_probe
        site = json.loads((self.run / 'site.json').read_bytes())
        python = self.run.parent / 'inference env/bin/python'
        python.parent.mkdir(parents=True)
        python.symlink_to(sys.executable)
        ninja = python.with_name('ninja')
        ninja.write_text('#!/bin/sh\necho 1.12.1-venv\n')
        ninja.chmod(0o700)
        site['python'] = str(python)
        trial = self.run / 'trial'
        trial.mkdir()
        for name in ('patch.py', 'micro.py', 'probe.log', 'probe.json', 'probe.json.freeze.json'):
            (trial / name).touch()
        spec = dict(m_values=[1], study='study', pins={'study/' + name: sha(trial / name) for name in ('patch.py', 'micro.py')})
        dump(self.model / 'model.safetensors.index.json', {'weight_map': {'layer.weight': 'layer.safetensors'}})
        versions = []

        # Replace only the two GPU boundaries; use real child command resolution.
        def measure(run, driver, selected, package, spec, trial):
            env = {**os.environ, **selected.get('remote_env', {})}
            versions.append(subprocess.check_output(['ninja', '--version'], env=env))

        def timed(command, env, trial, shards):
            self.assert_child_git(env)
            result = subprocess.run(['ninja', '--version'], env=env, capture_output=True, check=True)
            versions.append(result.stdout)
            return result, False

        self.enterContext(patch.dict(os.environ, self.tools['_l3_env'](), GIT_NO_REPLACE_OBJECTS='1', clear=True))
        self.enterContext(patch.object(dev_probe, 'measure', measure))
        self.enterContext(patch.object(remote, '_timed_run', timed))
        feedback = remote._probe(self.run, self.driver, trial, trial, site, spec, {'source': {'layer': 'layer'}}, self.tools)
        self.assertIn('未观测到', feedback)
        self.assertEqual(versions, [b'1.12.1-venv\n'] * 2)
        self.assertNotIn('remote_env', site)
        self.assertEqual(os.environ['PATH'], self.tools['_SYSTEM_PATH'])
        with patch.object(remote, '_timed_run', side_effect=subprocess.TimeoutExpired('gpu', 1800)):
            with self.assertRaises(remote._ProbeTimeout):
                remote._probe(self.run, self.driver, trial, trial, site, spec, {'source': {'layer': 'layer'}}, self.tools)
        log = trial/'micro.log'
        failure = ('CompiledKernel.__del__\nRuntimeError: Triton Error [CUDA]: operation not permitted when stream is capturing\n'
                   'micro.py: CUDA error: operation failed due to a previous error during capture')

        def probe(accessed, prefix='', has_result=False):
            def failed_timing(*args):
                log.write_text(prefix + failure)
                if has_result:
                    (trial/'micro.json').write_text('{}')
                return subprocess.CompletedProcess([], 1), accessed

            log.unlink(missing_ok=True)
            with patch.object(remote, '_timed_run', side_effect=failed_timing):
                return remote._probe(self.run, self.driver, trial, trial, site, spec, {'source': {'layer': 'layer'}}, self.tools)

        advice = probe(True, 'private context\n')
        self.assertIn('Triton', advice)
        self.assertNotIn('private context', advice)
        with self.assertRaises(remote._Conflict):
            probe(False)
        with self.assertRaises(remote._Conflict):
            probe(True, 'out of memory\n')
        with self.assertRaises(remote._Conflict):
            probe(True, has_result=True)

    def test_control_data_cannot_be_returned_as_model_feedback(self):
        secret = 'sk-' + 'z' * 21
        self.assertNotIn(secret, remote._feedback('failure: ' + secret))
        self.assertNotIn('/home/', remote._feedback('ValueError: /home/operator/.ssh/id_ed25519'))
        with self.assertRaises(remote._Conflict):
            remote._clean('const = "' + secret + '"')

    def test_weight_provenance_resolves_exact_layer_not_a_similar_prefix(self):
        folder = self.model
        header = json.dumps({'model.layers.10.project.weight': {'data_offsets': [0, 4]}}).encode()
        (folder / 'model.safetensors').write_bytes(len(header).to_bytes(8, 'little') + header + bytes(4))
        self.assertEqual(remote._layer_shards(folder, 'model.layers.10.project'), {'model.safetensors'})
        self.assertEqual(remote._layer_shards(folder, 'model.layers.1'), set())
        dump(folder / 'model.safetensors.index.json', dict(weight_map={
            'model.layers.1.project.weight': 'one.safetensors', 'model.layers.10.project.weight': 'ten.safetensors'}))
        self.assertEqual(remote._layer_shards(folder, 'model.layers.1.project'), {'one.safetensors'})

    @unittest.skipUnless(sys.platform == 'linux', 'GPU 主机使用 Linux inotify')
    def test_weight_observation_rejects_a_run_that_only_reads_the_configuration(self):
        self.enterContext(patch.dict(sys.modules))
        self.enterContext(patch.object(sys, 'path', [str(self.driver.parents[3]), *sys.path]))
        weight = self.model / 'model.safetensors'
        for name, expected in [('config.json', False), ('model.safetensors', True)]:
            trial = self.run / ('check-' + name)
            trial.mkdir()
            command = [sys.executable, '-I', '-B', '-c', 'import sys; open(sys.argv[1], \"rb\").close()', str(self.model / name)]
            process, opened = remote._timed_run(command, {'PATH': os.defpath}, trial, [weight])
            self.assertEqual(process.returncode, 0)
            self.assertEqual(opened, expected)

    def test_performance_rechecks_raw_samples_and_uses_slowest_shape_not_reported_gain(self):
        # Feed the actual release validators a two-shape diagnostic, not a pass receipt.
        self.enterContext(patch.dict(sys.modules))
        self.enterContext(patch.object(sys, 'path', [str(self.driver.parents[3]), *sys.path]))
        trial, package = self.run / 'trial', self.run / 'package'
        trial.mkdir()
        package.mkdir()
        dump(package / 'signature-map.json', {'decode|projection': [['project', 1, 1, 1, 32, 1, 1]]})
        for name in ('patch.py', 'micro.py'):
            (trial / name).write_text('# test fixture')
        spec = dict(n=4, k=8, m_values=[1, 2], op_signature='projection', study='study',
                    pins={'study/' + name: sha(trial / name) for name in ('patch.py', 'micro.py')})
        site = json.loads((self.run / 'site.json').read_bytes())
        meta = dict(N=4, K=8, reference_kind='bitwise', source=dict(kind='real_model', weights='checkpoint',
                                                                 checkpoint=self.model.name, layer='model.layers.0.project'))

        def report(name, rounds, reps, warmup):
            freeze = trial / (name + '.freeze.json')
            dump(freeze, dict(case_metadata=meta, kind='micro_freeze', script_sha256=sha(trial / 'micro.py'),
                              scanner_sha256=sha(self.driver.with_name('shape_scan.py'))))
            rows = []
            for m, duration in ((1, 1), (2, 9)):
                comparison = dict(bit_exact=True, original_dtype='float16', candidate_dtype='float16',
                                  reference=dict(kind='bitwise', passed=True))
                sample = dict(original=dict(samples_us=[10] * rounds, median_us=10),
                              candidate=dict(samples_us=[duration] * rounds, median_us=duration), speedup=10 / duration)
                rows.append(dict(M=m, switch_off=dict(bit_exact=True), timing=dict(cold=sample, hot=sample),
                                 numerical=dict(eager=comparison, cold=comparison, hot=comparison)))
            dump(trial / name, dict(kind='candidate_micro', fixture_identity_smoke=False, metadata=meta,
                                    environment=dict(device='cuda:0', cuda='12', gpu='unit'), rows=rows,
                                    reference=dict(kind='bitwise', passed=True, err_ratio=1.1), switch_off=dict(passed=True),
                                    timing=dict(rounds=rounds, reps=reps, warmup=warmup),
                                    freeze=dict(path=str(freeze), sha256=sha(freeze)), passed=True, gain=0.99))

        report('probe.json', 1, 1, 1)
        report('micro.json', 7, 16, 5)
        args = (self.run, self.driver, trial, package, site, spec, meta)
        _, outcome = remote._performance(*args)
        self.assertFalse(outcome['passed'])  # 2.5% * (1 - 9/10) < 0.5%, even at 100% hit rate.
        self.assertIn('M=2', outcome['feedback'])
        micro = json.loads((trial / 'micro.json').read_bytes())
        micro['rows'][1]['timing']['cold']['speedup'] = 30
        dump(trial / 'micro.json', micro)
        with self.assertRaisesRegex(ValueError, '提速比'):
            remote._performance(*args)
