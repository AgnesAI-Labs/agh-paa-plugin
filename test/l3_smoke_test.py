import copy
import hashlib
import json
import os
from pathlib import Path
import runpy
import subprocess
import sys
import tarfile
import tempfile
import unittest


PLUGIN = Path(__file__).resolve().parents[1]
s0 = runpy.run_path(str(PLUGIN / 'src/l3_smoke.py'))


def execute(args, *, cwd, timeout):
    return subprocess.run(args, cwd=cwd, timeout=timeout, text=True, capture_output=True, check=True,
                          env=dict(os.environ, PYTHONDONTWRITEBYTECODE='1')).stdout


class NativeFreezeTest(unittest.TestCase):
    def test_holdout_and_dev_freeze_without_launch(self):
        for revision in ('baa9befa381511cd4d56f83980951e5a45fffc6d', '783af667fbfac46de4c3e914122e7f8daf0cb23d'):
            with self.subTest(revision=revision):
                self.freeze(revision)

    def freeze(self, revision):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp).resolve()
            engine = root / 'engine'
            with tarfile.open(PLUGIN / 'dist/engine.tar.gz') as archive:
                files = [f for f in archive if f.name == './config/site.example.json' or
                         (f.name.startswith('./drivers/source-override-code/bin/') and f.name.endswith('.py'))]
                archive.extractall(engine, members=files, filter='data')
            driver = engine / 'drivers/source-override-code/bin/run.py'
            job = root / 'reference job'
            quality = job / 'quality'
            quality.mkdir(parents=True)
            site = json.loads((engine / 'config/site.example.json').read_bytes())
            site.update(python=sys.executable, gpus='0', port=30030, remote_root=str(root),
                        sglang=dict(path=str(root / 'absent'), pythonpath=str(root / 'absent/python'),
                                    commit=revision, fingerprint='a' * 64))
            site['gates'].pop('stress', None)
            for key, filename in s0['_S0_QUALITY'].items():
                site['quality'][key] = str(quality / filename)
            inputs = json.dumps([[i] for i in range(1319)]).encode()
            (quality / 'full-inputs.json').write_bytes(inputs)
            (quality / 'full-tasks.json').write_text(json.dumps([dict(answer=str(i)) for i in range(1319)]))
            (quality / 'grading.py').write_text('raise AssertionError("must not import job code")')
            site['quality']['input_sha256'] = hashlib.sha256(inputs).hexdigest()
            site_file = job / 'site.json'
            site_file.write_text(json.dumps(site))
            req = dict(driver=str(driver), python=sys.executable, gpus='0', port=30030,
                       model=site['stack']['model']['path'], sourceHash=site['sglang']['fingerprint'])

            def offline(args, **kwargs):
                # No model or transformers in the controller image. Supply one valid tokenized probe.
                if Path(args[1]).name == 'gen_probes.py':
                    Path(args[args.index('--out') + 1]).write_text(json.dumps([
                        dict(id='needle', input_ids=[1, 2, 3], expected='42')]))
                    return ''
                return execute(args, **kwargs)

            with self.assertRaisesRegex(ValueError, 'SGLang'):
                s0['l3_smoke'](req, engine, job, site_file, offline, lambda step: None)
            run, = job.glob('*-reference')
            stage = run / 'S0'
            frozen = json.loads((stage / 'freeze.json').read_bytes())
            self.assertNotEqual(frozen['workload_sha256'], frozen['dev_workload_sha256'])
            self.assertEqual(frozen['dev_workload_sha256'], hashlib.sha256((stage / 'workload-dev.json').read_bytes()).hexdigest())
            self.assertEqual(sorted(frozen['quality_split']['dev'] + frozen['quality_split']['holdout']), list(range(1319)))
            self.assertEqual(json.loads((run / 'state.json').read_bytes())['stages'], {})
            self.assertFalse((stage / 'smoke').exists())
            with self.assertRaises(ValueError):
                s0['l3_review'](run, False)
            (stage / 'smoke-frozen.json').write_text('{"files": {}}')
            with self.assertRaisesRegex(ValueError, '测量脚本'):
                s0['l3_register'](req, run, execute)
            self.assertEqual(json.loads((run / 'state.json').read_bytes())['stages'], {})
            # Exercise native done against an isolated replay fixture, never a live workspace.
            self.check_registration(job, run, req, site, driver)

    def check_registration(self, job, run, req, site, driver):
        stage = run / 'S0'
        smoke = stage / 'smoke'
        smoke.mkdir()

        def save(path, obj):
            path.write_text(json.dumps(obj))

        def sha(path):
            return hashlib.sha256(path.read_bytes()).hexdigest()

        save(job / 'quality/provenance.json', dict(n_tasks=1319, input_sha256=site['quality']['input_sha256']))
        source = dict(path=site['sglang']['path'], commit=site['sglang']['commit'], clean=True, merge_in_progress=False,
                      changed_files=0, untracked_files=0, dirty_sha256=None)
        confirmation = json.loads((run / 'launch-confirmation.json').read_bytes())
        confirmation['sglang_source'] = source
        for change in (dict(commit='b' * 40), dict(clean=False)):
            with self.assertRaisesRegex(ValueError, '源码提交'):
                s0['_s0_launch'](site, dict(confirmation, sglang_source={**source, **change}))
        save(stage / 'launch-confirmation-0.json', confirmation)
        save(run / 'sglang-source.json', dict(state=source))
        scripts = {str(p): sha(p) for p in driver.parent.glob('*.py')}
        scripts[str(stage / 'freeze.json')] = sha(stage / 'freeze.json')
        save(stage / 'smoke-frozen.json', dict(stage='smoke', files=scripts, site_sha256=sha(run / 'site.json'),
                                              sglang_source=source, candidate=None, baseline=[]))
        save(smoke / 'launch.json', dict(sglang=site['sglang'], sglang_source=source, cand=[],
             server_env=site['server']['env'], argv=[site['python'], str(driver.with_name('server.py')),
             *site['server']['args'], '--host', '127.0.0.1', '--port', str(site['port'])]))
        rows = json.loads((stage / 'workload.json').read_bytes())['requests']
        cold = dict(max(rows, key=lambda row: row['input_len']), cls='cold_smoke', expected_hit=0.0)
        replay = [dict(tag=tag, speed=speed, rows=[dict(row, completion_tokens=row['output_len']) for row in phase])
                  for tag, speed, phase in [('smoke-fast', 4, rows[:40]), ('smoke-longest', 1, [cold])]]
        save(smoke / 'replay.json', replay)
        summary = dict(zero_errors=True, output_lengths_ok=True, requests=41,
                       phases=[dict(name='first40', requests=40), dict(name='cold_longest', requests=1)])
        save(smoke / 'summary.json', summary)
        save(stage / 'smoke.json', summary)
        save(smoke / 'done.json', dict(files={p.name: sha(p) for p in smoke.glob('*.json')}))
        review = s0['l3_review'](run, False)
        req.update(interpreter=sys.executable, seal='0' * 64)
        with self.assertRaisesRegex(ValueError, '确认'):
            s0['l3_register'](req, run, execute)
        self.assertEqual(json.loads((run / 'state.json').read_bytes())['stages'], {})
        req.update(seal=review['seal'])
        s0['l3_register'](req, run, execute)
        registered = json.loads((run / 'state.json').read_bytes())['stages']['S0']
        self.assertEqual(registered['evidence']['S0/smoke/replay.json'], sha(smoke / 'replay.json'))
        self.assertEqual(s0['l3_register'](req, run, execute), review)
        (job / 'quality/grading.py').write_text('different')
        with self.assertRaisesRegex(ValueError, 'GSM8K'):
            s0['l3_review'](run, True)


class RawEvidenceTest(unittest.TestCase):
    def test_rejects_summary_only_success_and_substituted_requests(self):
        requests = [dict(id=i, input_len=i + 1, output_len=5, cls='zero', expected_hit=0.0) for i in range(60)]
        summary = dict(requests=41, zero_errors=True, output_lengths_ok=True,
                       phases=[dict(name='first40', requests=40), dict(name='cold_longest', requests=1)])
        replay = [dict(tag='smoke-fast', speed=4, rows=[dict(r, completion_tokens=5) for r in requests[:40]]),
                  dict(tag='smoke-longest', speed=1, rows=[dict(requests[-1], cls='cold_smoke', completion_tokens=5)])]
        for change in (dict(error='timeout'), dict(completion_tokens=4), dict(completion_tokens=6, output_len=6),
                       dict(id=58, input_len=59), dict(cls='zero')):
            bad = copy.deepcopy(replay)
            bad[1]['rows'][0].update(change)
            with self.subTest(change=change), self.assertRaises(ValueError):
                s0['_s0_replay'](summary, bad, requests)
        replay[0]['rows'].pop()
        with self.assertRaises(ValueError):
            s0['_s0_replay'](summary, replay, requests)

    def test_rejects_symlinked_evidence(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp).resolve()
            (root / 'state.json').write_text('{}')
            (root / 'site.json').symlink_to(root / 'state.json')
            with self.assertRaisesRegex(ValueError, 'site.json'):
                s0['l3_review'](root, False)
