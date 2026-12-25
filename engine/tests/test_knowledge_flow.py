"""新增：在 Linux 临时目录离线验证知识库从 S3 初筛到 S4 引用的完整路径。"""
import csv
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from api.paa_s3 import S3_HOST, S3_PROGRESS
from api.paa_s4 import S4_WORKER

ROOT = Path(__file__).resolve().parents[1]
LIBRARY = ROOT / 'drivers/knowledge/kb'
DRIVERS = ('source-override-code', 'source-override-code-all-metrics')
CID = 'NVFP4_BA64'


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def read(path):
    return json.loads(path.read_bytes())


def write(path, data):
    path.write_text(json.dumps(data), encoding='utf-8')


def fixture(root, dtype='fp8_e4m3'):
    # 新增：独立的模拟 S2，真实候选只作为只读复核材料，不导入补丁或启动推理。
    run = root / ('20261222-api-' + 'a' * 24)
    (run / 'S2').mkdir(parents=True)
    site = read(ROOT / 'config/site.example.json')
    site['remote_root'] = str(root)
    site['stack']['gpu']['sm'] = 'SM120'
    args = site['server']['args']
    args[args.index('--kv-cache-dtype') + 1] = dtype
    write(run / 'site.json', site)
    pool = run / 'S3/candidates' / CID
    shutil.copytree(ROOT / 'delivery/nvfp4-ba64-inputs', pool)
    signature = read(pool / 'signature-map.json')['nvfp4|ba64'][0]
    with (run / 'S2/kernels.csv').open('w', newline='', encoding='utf-8') as stream:
        rows = csv.writer(stream)
        rows.writerow('name grid_x grid_y grid_z block_x block_y block_z batch_type pct_all_gpu'.split())
        rows.writerow([*signature, 'DECODE', 20])
        for name, pct in [('paged_attention', 40), ('paged_attention_decode', 30), ('kernel_kernel', 10)]:
            rows.writerow([name, 1, 1, 1, 32, 1, 1, 'DECODE', pct])
    write(run / 'S2/breakdown.json', dict(coverage_pass=True, coverage_pct=100, by_category={}))
    evidence = {name: sha(run / name) for name in ('S2/kernels.csv', 'S2/breakdown.json')}
    write(run / 'state.json', dict(site=str(run / 'site.json'), site_sha256=sha(run / 'site.json'),
          baseline=[], history=[], cands={}, stages=dict(S0=dict(evidence={}), S1=dict(evidence={}),
                                                        S2=dict(evidence=evidence))))
    return run


def host(run, driver, mode, payload='', **settings):
    env = dict(PATH=os.environ['PATH'], PYTHONDONTWRITEBYTECODE='1', CUDA_VISIBLE_DEVICES='', **settings)
    result = subprocess.run([sys.executable, '-', mode, run.parent, run.name, driver, payload],
                            input=S3_HOST, cwd=run, env=env, text=True, capture_output=True, timeout=60)
    assert result.returncode == 0, result.stderr
    return json.loads(result.stdout)


@unittest.skipUnless(sys.platform.startswith('linux'), '真实阶段脚本使用 Linux 文件锁')
class KnowledgeFlow(unittest.TestCase):
    def test_new_screening_review_and_registration(self):
        for name in DRIVERS:
            with self.subTest(driver=name), TemporaryDirectory() as tmp:
                run = fixture(Path(tmp))
                driver = ROOT / 'drivers' / name / 'bin/run.py'
                prepared = host(run, driver, 'prepare')
                self.assertEqual(prepared['status'], 'prepared', prepared)
                snapshot = host(run, driver, 'auto-inputs')
                self.assertEqual(snapshot['status'], 'ready', snapshot)
                data = snapshot['data']
                summary = data['summary']
                # 修改：只允许新版本的外部资料。
                self.assertEqual(summary['kb_release'], 'network-only-v1')
                extra = summary['supplemental']
                self.assertEqual(extra['catalog_sha256'], sha(LIBRARY / 'network/lxe-inference-optimization/catalog.jsonl'))
                self.assertEqual(extra['catalog_size'], 905)
                self.assertEqual(set(extra), {'source', 'catalog_sha256', 'catalog_size', 'network'})
                hits = extra['network']
                self.assertTrue(any(h['kernel'].startswith('paged_attention') and h['title'] for h in hits))
                self.assertEqual(len(hits), len({h['id'] for h in hits}))
                self.assertLessEqual(len(hits), 8)
                self.assertEqual([c['id'] for c in data['candidates']], [CID])
                docs = data['documents']
                lookup = docs['kb-lookup.json']
                self.assertIsNone(lookup['kb_index_sha256'])
                self.assertFalse(any(row['hits'] for row in lookup['rows']))
                self.assertEqual(lookup['memory_entries'], [])
                self.assertEqual(docs['methods.json']['rows'], [])
                self.assertEqual(docs['closed.json']['rows'], [])
                self.assertNotIn('method_sha256', summary)

                # 新增：仅模拟逐项复核回执，登记仍由真实驱动校验摘要和知识库条目。
                def notes(rows, **fields):
                    return [dict(index=i, reason='离线测试回执，不构成测量结论', **fields) for i in range(len(rows))]

                answer = dict(decision='PASS', candidate=CID, reason='仅供测试', digest=snapshot['digest'],
                              kernels=notes(lookup['rows']), memory=notes(lookup['memory_entries']),
                              methods=notes(docs['methods.json']['rows'], action='skipped'),
                              closed=notes(docs['closed.json']['rows'], action='avoided'))
                result = host(run, driver, 'auto-apply', json.dumps(answer))
                self.assertEqual(result['status'], 'registered', result)
                recorded = read(run / 'state.json')['stages']['S3']['evidence']
                key = 'S3/api-screening/summary.json'
                self.assertEqual(recorded[key], sha(run / key))
                self.check_s4_reference(run, driver)

    def check_s4_reference(self, run, driver):
        # 新增：只取真实 S4 调用传出的环境，在独立子进程运行驱动的引用校验器。
        ns = {'__name__': 'offline_test'}
        with patch.object(sys, 'argv', ['worker', str(run), str(driver), str(run), CID, 'test']), \
                patch.dict(os.environ, {'PATH': os.environ['PATH'], 'PYTHONDONTWRITEBYTECODE': '1'}, clear=True):
            exec(S4_WORKER, ns)
            with patch.object(subprocess, 'run') as launch:
                ns['paa']('done', '--run', str(run), '--stage', 'S4')
                env = launch.call_args.kwargs['env']
        self.assertEqual(Path(env['PERF_AGENT_KB']), LIBRARY)
        # 修改：无私有引用时能完成校验，外部编号不能冒充已验证知识包。
        check = "import run, sys; run.validate_kb_refs(dict(kb_refs=[dict(id=x, use='测试引用') for x in sys.argv[1:]]))"
        for refs in ([], ['lxe:hint'], ['unknown-case']):
            result = subprocess.run([sys.executable, '-c', check, *refs], cwd=driver.parent, env=env,
                                    text=True, capture_output=True, timeout=20)
            if refs:
                self.assertIn('unknown knowledge entry', result.stderr)
            else:
                self.assertEqual(result.returncode, 0, result.stderr)

    def test_only_network_data_shipped(self):
        # 新增：发布目录中不得残留旧索引或案例。
        self.assertEqual({p.name for p in LIBRARY.iterdir()}, {'network'})
        for name in DRIVERS:
            kb = ROOT / 'drivers' / name / 'kb'
            self.assertFalse(list(kb.glob('*index.jsonl')))
            for folder in ('entries', 'methods', 'closed', 'pending', 'facts'):
                self.assertFalse((kb / folder).exists())

    def test_no_fallback_or_reuse_of_private_screening(self):
        # 新增：外部指定的目录不能覆盖公开库，旧资料不得发送给复核模型。
        for name in DRIVERS:
            with self.subTest(driver=name), TemporaryDirectory() as tmp:
                run = fixture(Path(tmp))
                driver = ROOT / 'drivers' / name / 'bin/run.py'
                old = Path(tmp) / 'private'
                old.mkdir()
                (old / 'index.jsonl').write_text('invalid and never read')
                result = host(run, driver, 'prepare', PERF_AGENT_KB=str(old))
                self.assertEqual(result['status'], 'prepared', result)
                folder = run / 'S3/api-screening'
                summary = read(folder / 'summary.json')
                self.assertTrue(summary['supplemental']['network'])
                self.assertEqual(host(run, driver, 'prepare')['status'], 'already_prepared')
                ns = {}
                exec(S3_PROGRESS, ns)
                self.assertEqual(ns['public_screening'](summary)['supplemental'], summary['supplemental'])
                summary['kb_release'] = '3161769'
                summary['supplemental']['facts'] = [{'statement':'PRIVATE_MARKER'}]
                summary['method_sha256'] = {'PRIVATE_MARKER': {}}
                write(folder / 'summary.json', summary)
                before = {p.name: sha(p) for p in folder.iterdir()}
                for mode in ('prepare', 'auto-inputs', 'auto-apply', 'register'):
                    result = host(run, driver, mode)
                    self.assertEqual(result['status'], 'conflict')
                    self.assertNotIn('PRIVATE_MARKER', json.dumps(result))
                self.assertNotIn('PRIVATE_MARKER', json.dumps(ns['public_screening'](summary)))
                self.assertEqual(before, {p.name: sha(p) for p in folder.iterdir()})

    def test_modified_screening_cannot_reintroduce_private_material(self):
        # 新增：即使任务版本号正确，也不允许混入旧任务的记录。
        with TemporaryDirectory() as tmp:
            run = fixture(Path(tmp))
            driver = ROOT / 'drivers' / DRIVERS[0] / 'bin/run.py'
            self.assertEqual(host(run, driver, 'prepare')['status'], 'prepared')
            folder = run / 'S3/api-screening'
            for name, key in [('kb-lookup.json','memory_entries'), ('methods.json','rows'), ('closed.json','rows')]:
                path = folder / name
                doc = read(path)
                write(path, {**doc, key:[dict(id='PRIVATE_MARKER')]})
                result = host(run, driver, 'auto-inputs')
                self.assertEqual(result['status'], 'conflict')
                self.assertNotIn('PRIVATE_MARKER', json.dumps(result))
                write(path, doc)
