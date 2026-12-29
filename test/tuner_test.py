import base64
import fcntl
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import runpy
import tempfile
import unittest
from unittest.mock import patch
import venv


spec = importlib.util.spec_from_file_location('tuner', Path(__file__).parents[1] / 'src/tuner.py')
tuner = importlib.util.module_from_spec(spec)
helpers = runpy.run_path(str(Path(spec.origin).with_name('sg_source.py')))
helpers.update(runpy.run_path(str(Path(spec.origin).with_name('inference_env.py'))))
tuner.__dict__.update({k: v for k, v in helpers.items() if not k.startswith('__')})
spec.loader.exec_module(tuner)
datasets = runpy.run_path(str(Path(spec.origin).with_name('datasets.py')), init_globals=vars(tuner))
tuner.dataset_handle = datasets['dataset_handle']
tuner.dataset_rows = datasets['dataset_rows']


def deploy(workspace, rows):
    workspace.chmod(0o700)
    data = json.dumps(rows, ensure_ascii=False, separators=(',', ':')).encode()
    ident = hashlib.sha256(data).hexdigest()
    return tuner.handle(dict(workspace=str(workspace), datasets=True, action='deploy',
                             datasetId=ident, payload=base64.b64encode(data).decode()))['id']


class BenchmarkTest(unittest.TestCase):
    # SGLang benchmark.one_batch.latency_test_run_once JSONL, not console warmup.
    row = dict(run_name='agh', batch_size=4, input_len=256, output_len=64,
               prefill_latency=0.125, prefill_throughput=8192.0,
               median_decode_latency=0.016, median_decode_throughput=250.0,
               total_latency=1.25, overall_throughput=1024.0)

    def test_median_of_complete_matched_sweeps_only(self):
        rows = [dict(self.row, total_latency=2.5, overall_throughput=512.0),
                dict(self.row, total_latency=1.0, overall_throughput=1280.0), self.row]
        def score(items):
            return tuner._score(b'\n'.join(json.dumps(item).encode() for item in items))
        self.assertEqual(score(rows), 1024.0)
        with self.assertRaises(ValueError):
            score(rows[:2])
        for mismatch in [dict(output_len=32), dict(run_name='warmup'), dict(overall_throughput=250),
                         dict(overall_throughput=float('nan')), dict(total_latency=0), dict(batch_size=8)]:
            with self.subTest(mismatch=mismatch), self.assertRaises(ValueError):
                score([*rows[:2], dict(self.row, **mismatch)])

    def test_replay_scores_whole_passes_with_matching_token_streams(self):
        replay = dict(samples=5)
        row = dict(samples=5, inputs=80, digest='a' * 64, elapsed_ns=[4_000_000_000, 1_000_000_000, 2_000_000_000])
        self.assertEqual(tuner._replay_score(json.dumps(row), replay), 200)
        for invalid in (dict(samples=4), dict(inputs=4), dict(inputs=79), dict(digest='b' * 64),
                        dict(elapsed_ns=[10, 10]), dict(elapsed_ns=[10, True, 1]), dict(elapsed_ns=[1, 2, 0])):
            with self.subTest(invalid=invalid), self.assertRaises(tuner._Problem):
                tuner._replay_score(json.dumps(dict(row, **invalid)), replay)

    def test_engine_rejects_unapproved_settings(self):
        for flags in (['--trust-remote-code'], ['--max-running-requests', '9'],
                      ['--disable-cuda-graph', '--trust-remote-code']):
            with self.subTest(flags=flags), self.assertRaises(tuner._Problem):
                tuner._engine_options(flags)

    def test_failed_candidates_do_not_create_a_gain(self):
        baseline = dict(label='default', flags=[], throughput=100)
        candidate = dict(label='triton', flags=['--attention-backend', 'triton'], throughput=None)
        state = dict(trials=[baseline, candidate], best=None)
        tuner._finish(state)
        self.assertEqual(state['status'], 'failed')
        self.assertIsNone(state['best'])
        for rate, expected, gain in [(80, baseline, 0), (100, baseline, 0), (125, candidate, 25)]:
            candidate['throughput'] = rate
            tuner._finish(state)
            self.assertEqual(state['best'], dict(expected, gainPct=gain))
        baseline['throughput'] = None
        state = dict(trials=[baseline, candidate, dict(candidate, throughput=130)], best=None)
        tuner._finish(state)
        self.assertEqual(state['status'], 'failed')
        self.assertIsNone(state['best'])

    def test_diagnostics_never_echo_logs(self):
        for output in [b'ImportError', b'CUDA out of memory', b'unrecognized arguments', b'unknown failure']:
            self.assertNotIn('PRIVATE', tuner._failure(output + b' token=PRIVATE'))

    def test_ipc_trace_keeps_only_recognized_failure_and_location(self):
        output = (b'  File "/PRIVATE/network.py", line 134, in get_zmq_socket\n'
                  b'zmq.error.ZMQError: ipc path "PRIVATE" is longer than 107 characters '
                  b'(sizeof(sockaddr_un.sun_path))\ntoken=PRIVATE\n')
        failure = tuner._BenchmarkFailure(output, 1)
        self.assertIn('107', str(failure))
        self.assertIn('ZMQError', failure.diagnostic)
        self.assertIn('network.py:134', failure.diagnostic)
        self.assertNotIn('PRIVATE', str(failure) + failure.diagnostic)
        self.assertEqual(tuner._diagnostic(b'PRIVATE', -9), 'signal 9')

    def test_ipc_preflight_counts_bytes_and_fails_before_launch(self):
        with patch.object(tuner.tempfile, 'NamedTemporaryFile') as probe, patch.object(tuner.subprocess, 'Popen') as launch:
            probe.return_value.__enter__.return_value.name = '/' + '界' * 35 + 'x'
            with tuner._ipc_directory() as directory:
                self.assertEqual(os.stat(directory).st_mode & 0o777, 0o700)
            self.assertFalse(os.path.exists(directory))
            probe.return_value.__enter__.return_value.name += 'x'
            with self.assertRaisesRegex(tuner._Problem, '107'):
                tuner._benchmark(None, None, '/python', 'gpu', '/model', [], replay={'samples': 1})
            launch.assert_not_called()
            self.assertFalse(os.path.exists(probe.call_args.kwargs['dir']))
        with patch.object(tuner.tempfile, 'TemporaryDirectory', side_effect=PermissionError):
            with self.assertRaisesRegex(tuner._Problem, '/tmp'):
                with tuner._ipc_directory():
                    self.fail('must not fall back to a shared directory')


class SourceBenchmarkTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory(prefix='agh source ')
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        self.workspace = self.root / 'workspace'
        self.job = self.workspace / 'tuning' / ('a' * 32)
        self.job.parent.mkdir(mode=0o700, parents=True)
        self.job.mkdir(mode=0o700)
        self.model = self.root / 'model files'
        self.model.mkdir()
        self.repo = self.root / "SGLang user's checkout"
        self.package = self.repo / 'python/sglang'
        self.package.mkdir(parents=True)
        (self.package / 'launch_server.py').write_text('raise AssertionError("not a server")')
        (self.package / '__init__.py').write_text('''
def verify():
    import importlib.util, os, subprocess, sys
    assert subprocess.check_output(["ninja", "--version"]).strip() == b"1.12.1-test"
    assert sys.flags.isolated and sys.dont_write_bytecode
    assert "PYTHONPATH" not in os.environ and "OUTSIDE" not in os.environ
    assert importlib.util.find_spec("unapproved_sibling") is None
    assert os.environ["CUDA_VISIBLE_DEVICES"] == "GPU-test"
''')
        (self.package.parent / 'unapproved_sibling.py').write_text('raise AssertionError')

    def interpreter(self):
        env = self.root / 'python env'
        venv.EnvBuilder(symlinks=True).create(env)
        ninja = env / 'bin/ninja'
        ninja.write_text('#!/bin/sh\necho 1.12.1-test\n')
        ninja.chmod(0o700)
        site = next(env.glob('lib/python*/site-packages'))
        (site / 'numpy.py').write_text('import random')
        (site / 'sglang').mkdir()
        (site / 'sglang/__init__.py').write_text('raise AssertionError("installed copy")')
        return str(env / 'bin/python')

    def selection(self, shared_paths=''):
        source = tuner.sg_source(str(self.repo), shared_paths=shared_paths)
        req = dict(sourcePath=source['pythonPath'], sourceHash=source['fingerprint'])
        if shared_paths:
            req['sharedPaths'] = shared_paths
        return req

    def entry(self, name, target=None):
        path = self.package / name
        path.parent.mkdir(parents=True, exist_ok=True)
        if target:
            path.symlink_to(target)
        path.write_text(f'''
import multiprocessing, sys
from pathlib import Path
from sglang import verify

if __name__ == "__main__":
    verify()
    assert Path(__file__).resolve() == Path({str(target or path)!r})
    assert sys.argv[1] == "--device"
    assert sys.argv[sys.argv.index("--model-path") + 1] == {str(self.model)!r}
    child = multiprocessing.get_context("spawn").Process(target=verify)
    child.start()
    child.join(10)
    assert child.exitcode == 0
    output = Path(sys.argv[sys.argv.index("--result-filename") + 1])
    output.write_text({(json.dumps(BenchmarkTest.row) + chr(10))!r} * 3)
''')
        return path

    rows = [dict(prompt='PRIVATE 1'), dict(messages=[dict(role='system', content='PRIVATE'),
            dict(role='user', content='问')]), dict(prompt='PRIVATE 3'), dict(prompt='PRIVATE 4'),
            dict(prompt='PRIVATE 5')]

    def replay_python(self, source):
        python = self.interpreter()
        site = next(Path(python).parents[1].glob('lib/python*/site-packages'))
        (site / 'transformers.py').write_text('''
class AutoTokenizer:
    @classmethod
    def from_pretrained(cls, model, *, trust_remote_code, local_files_only):
        assert not trust_remote_code and local_files_only
        return cls()

    def encode(self, prompt, *, padding, truncation):
        assert not padding and not truncation and prompt.startswith("PRIVATE ")
        return [int(prompt[-1])]

    def apply_chat_template(self, messages, *, tokenize, add_generation_prompt, padding, truncation, return_dict):
        assert tokenize and add_generation_prompt and not padding and not truncation and not return_dict
        assert messages == [dict(role="system", content="PRIVATE"), dict(role="user", content="问")]
        return [8, 2, 9]
''', encoding='utf8')
        module = self.package / '__init__.py' if source else site / 'sglang/__init__.py'
        if not source:
            module.write_text((self.package / '__init__.py').read_text())
        with module.open('a') as f:
            f.write('''
from pathlib import Path
import sys
from types import SimpleNamespace

class Engine:
    def __init__(self, model_path, device, load_format, random_seed, trust_remote_code, disable_radix_cache, **options):
        verify()
        assert not any("PRIVATE" in arg for arg in sys.argv)
        assert (device, load_format, random_seed) == ("cuda", "safetensors", 42)
        assert not trust_remote_code and disable_radix_cache
        assert options in ({}, {"mem_fraction_static": 0.75}, {"mem_fraction_static": 0.85},
                           {"max_running_requests": 8}, {"disable_cuda_graph": True},
                           {"attention_backend": "triton"}, {"attention_backend": "flashinfer"})
        self.model = Path(model_path)
        import os, socket, tempfile
        tmp = Path(os.environ["TMPDIR"])
        assert tmp.stat().st_mode & 0o777 == 0o700
        assert tmp != Path.home()
        with tempfile.NamedTemporaryFile(delete=False) as endpoint:
            name = endpoint.name
        assert Path(name).parent.resolve() == tmp.resolve()
        with socket.socket(socket.AF_UNIX) as channel:
            channel.bind(name + ".s")
        (self.model / "ipc").write_text(str(tmp))
        self.mode = (self.model / "mode").read_text()
        context = {"overflow": 66, "unknown": None}.get(self.mode, 67)
        self.tokenizer_manager = SimpleNamespace(model_config=SimpleNamespace(context_len=context))
        self.calls = 0
        self.options = options

    def generate(self, input_ids, sampling_params):
        assert sampling_params == dict(temperature=0, ignore_eos=True, max_new_tokens=64)
        first = [[1], [8, 2, 9], [3], [4]]
        assert input_ids == ([first] + [first, [[5]]] * 3)[self.calls]
        self.calls += 1
        if self.mode == "exception":
            raise ValueError("PRIVATE prompt in engine log")
        outputs = [dict(text="PRIVATE output", output_ids=[7] * 64,
                        meta_info=dict(finish_reason=dict(type="length", length=64),
                                       prompt_tokens=len(ids), completion_tokens=64, cached_tokens=0))
                   for ids in input_ids]
        if self.calls == 7:
            item = outputs[0]
            if self.mode == "missing":
                return []
            if self.mode == "short":
                item["output_ids"].pop()
            if self.mode == "error":
                item["error"] = "PRIVATE"
            if self.mode == "aborted":
                item["meta_info"]["finish_reason"]["type"] = "abort"
            if self.mode in ("prompt_tokens", "completion_tokens", "cached_tokens"):
                item["meta_info"][self.mode] += 1
        return outputs

    def shutdown(self):
        with (self.model / "shutdown").open("a") as log:
            print((self.calls, self.options), file=log)
''')
        return python

    def test_source_worker_replays_one_snapshot_without_recording_requests_or_outputs(self):
        self.entry('bench_one_batch.py')
        python = self.replay_python(True)
        (self.model / 'mode').write_text('ok')
        ident = deploy(self.workspace, [*self.rows, dict(prompt='not sampled')])

        def change_deployment(_):
            (self.workspace / 'datasets' / ident / 'full-tasks.json').write_text('[]')

        state = dict(self.selection(), id=self.job.name, status='queued', model=str(self.model),
                     gpu=0, level='L1', trials=[], best=None, reason='',
                     datasetId=ident, datasetName='业务样本', samples=5)
        tuner._save(self.job, state)
        with (patch.object(tuner, '_idle_gpu', return_value='GPU-test'),
              patch.object(tuner.time, 'sleep', side_effect=change_deployment)):
            tuner._worker(str(self.job), python, 'GPU-test')
        result = tuner._status(self.job)
        self.assertEqual(result['status'], 'succeeded', result)
        self.assertEqual(result['datasetName'], '业务样本')
        self.assertEqual(result['samples'], 5)
        self.assertGreater(result['best']['throughput'], 0)
        self.assertNotIn('PRIVATE', json.dumps(result))
        self.assertFalse(Path((self.model / 'ipc').read_text()).exists())
        self.assertEqual((self.model / 'shutdown').read_text().splitlines(), [
            "(7, {})", "(7, {'mem_fraction_static': 0.75})", "(7, {'mem_fraction_static': 0.85})",
            "(7, {'max_running_requests': 8})"])

    def test_replay_failure_persists_redacted_diagnostic_only(self):
        python = self.replay_python(False)
        (self.model / 'mode').write_text('exception')
        ident = deploy(self.workspace, self.rows)
        tuner._save(self.job, dict(id=self.job.name, status='queued', model=str(self.model),
                                   gpu=0, level='L2', trials=[], best=None, reason='', datasetId=ident, samples=5))
        with patch.object(tuner, '_idle_gpu', return_value='GPU-test'):
            tuner._worker(str(self.job), python, 'GPU-test')
        state = tuner.handle(dict(action='list', workspace=str(self.workspace)))['jobs'][0]
        self.assertEqual(state['status'], 'failed')
        self.assertIn('ValueError', state['trials'][0]['diagnostic'])
        self.assertNotIn('PRIVATE', json.dumps(state))
        self.assertFalse(Path((self.model / 'ipc').read_text()).exists())

    def test_installed_engine_fails_closed_and_releases_gpu_on_replay_errors(self):
        python = self.replay_python(False)
        replay = dict(samples=5, payload=json.dumps(self.rows).encode())
        for mode in ('overflow', 'unknown', 'exception', 'missing', 'short', 'error', 'aborted',
                     'prompt_tokens', 'completion_tokens', 'cached_tokens'):
            with self.subTest(mode=mode):
                (self.model / 'mode').write_text(mode)
                shutdown = self.model / 'shutdown'
                with self.assertRaises(tuner._Problem) as caught:
                    tuner._benchmark(self.job, str(self.job), python, 'GPU-test', str(self.model),
                                     ['--attention-backend', 'triton'], replay=replay)
                self.assertNotIn('PRIVATE', str(caught.exception))
                calls = 0 if mode in ('overflow', 'unknown') else 1 if mode == 'exception' else 7
                self.assertEqual(shutdown.read_text().strip(), "(%d, {'attention_backend': 'triton'})" % calls)
                shutdown.unlink()

    def test_selected_entry_and_spawn_are_isolated(self):
        python = self.interpreter()
        for name in ('bench_one_batch.py', 'benchmark/one_batch.py', 'benchmark/one_batch/__main__.py'):
            with self.subTest(name=name), patch.dict(os.environ, PYTHONPATH=str(self.package.parent), OUTSIDE='yes'):
                entry = self.entry(name)
                source = tuner._source(self.selection(), self.workspace, self.model)
                rate = tuner._benchmark(self.job, str(self.job), python, 'GPU-test', str(self.model), [], source)
                self.assertEqual(rate, 1024)
                self.assertFalse(list(self.repo.rglob('__pycache__')))
                entry.unlink()

    def test_linked_initializers_and_shared_entry_are_pinned_before_import(self):
        python = self.interpreter()
        target = self.root / 'shared entry.py'
        entry = self.entry('benchmark/one_batch.py', target)
        init = self.package / '__init__.py'
        bootstrap = init.rename(self.repo / 'bootstrap.py')
        marker = self.root / 'imported'
        with bootstrap.open('a') as f:
            f.write(f'from pathlib import Path; Path({str(marker)!r}).touch()\n')
        init.symlink_to(bootstrap)
        (self.package / 'setup.py').write_text('pass')
        (entry.parent / '__init__.py').symlink_to('../setup.py')
        source = tuner._source(self.selection(str(target)), self.workspace, self.model)
        rate = tuner._benchmark(self.job, str(self.job), python, 'GPU-test', str(self.model), [], source)
        self.assertEqual(rate, 1024)
        marker.unlink()
        replacement = self.root / 'unapproved.py'
        replacement.write_bytes(target.read_bytes())
        entry.unlink()
        entry.symlink_to(replacement)
        with self.assertRaises(tuner._Problem):
            tuner._benchmark(self.job, str(self.job), python, 'GPU-test', str(self.model), [], source)
        self.assertFalse(marker.exists())

    def test_exact_shared_approval_excludes_protected_targets(self):
        target = self.root / 'shared.py'
        entry = self.entry('bench_one_batch.py', target)
        req = self.selection(str(target))
        for invalid in [dict(sharedPaths=str(target)), dict(req, sharedPaths=''),
                        dict(req, sharedPaths=str(self.root)), dict(req, sharedPaths=str(target) + '\n/extra'),
                        dict(sourcePath=req['sourcePath'], sourceHash=req['sourceHash'])]:
            with self.subTest(invalid=invalid), self.assertRaises(tuner._Problem):
                tuner._source(invalid, self.workspace, self.model)
        for directory in (self.model, self.workspace):
            protected = directory / 'shared.py'
            protected.write_text('pass')
            entry.unlink()
            entry.symlink_to(protected)
            with self.assertRaises(tuner._Problem):
                tuner._source(self.selection(str(protected)), self.workspace, self.model)

    def test_missing_entry_does_not_run_package_initializer(self):
        entry = self.entry('bench_one_batch.py')
        marker = self.root / 'executed'
        (self.package / '__init__.py').write_text(f'from pathlib import Path; Path({str(marker)!r}).touch()')
        source = tuner._source(self.selection(), self.workspace, self.model)
        entry.unlink()
        with self.assertRaises(tuner._Problem):
            tuner._benchmark(self.job, str(self.job), self.interpreter(), 'GPU-test', str(self.model), [], source)
        self.assertFalse(marker.exists())

    def test_requires_canonical_approved_source_outside_protected_trees(self):
        with self.assertRaisesRegex(tuner._Problem, '基准'):
            tuner._source(self.selection(), self.workspace, self.model)
        self.entry('bench_one_batch.py')
        req = self.selection()
        for invalid in [dict(sourcePath=req['sourcePath']), dict(sourceHash=req['sourceHash']),
                        dict(req, sourcePath=str(self.repo)), dict(req, sourceHash='0' * 64)]:
            with self.subTest(invalid=invalid), self.assertRaises(tuner._Problem):
                tuner._source(invalid, self.workspace, self.model)
        for workspace, model in [(self.root, self.model), (self.workspace, self.repo)]:
            with self.assertRaisesRegex(tuner._Problem, '重叠'):
                tuner._source(req, workspace, model)

    def test_worker_rejects_drift_before_launch_and_before_scoring(self):
        entry = self.entry('bench_one_batch.py')
        with entry.open('a') as f:
            f.write('    Path(__file__).with_name("launch_server.py").write_text("changed")\n')
        self._assert_worker_rejects_drift(self.selection())

    def test_worker_rechecks_shared_content_before_and_after_each_trial(self):
        target = self.root / 'shared.py'
        self.entry('bench_one_batch.py', target)
        with target.open('a') as f:
            f.write('    Path(__file__).write_text("changed")\n')
        self._assert_worker_rejects_drift(self.selection(str(target)))

    def _assert_worker_rejects_drift(self, selection):
        python = self.interpreter()
        state = dict(selection, id=self.job.name, status='queued', model=str(self.model),
                     gpu=0, level='L1', trials=[], best=None, reason='')
        for launched in (True, False):
            tuner._save(self.job, state)
            with patch.object(tuner, '_idle_gpu', return_value='GPU-test'):
                tuner._worker(str(self.job), python, 'GPU-test')
            result = tuner._status(self.job)
            self.assertEqual(result['status'], 'failed')
            self.assertIn('源码', result['reason'])
            self.assertEqual(result.get('sharedPaths'), selection.get('sharedPaths'))
            self.assertIsNone(result['best'])
            self.assertEqual([t['throughput'] for t in result['trials']], [None] if launched else [])


class GuardTest(unittest.TestCase):
    def test_rejects_masked_busy_and_unverifiable_devices(self):
        uuid = 'GPU-aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'
        idle = f'2, {uuid}, 48000, 128, 0, Disabled'
        self.assertEqual(tuner._device(2, idle, '', {'CUDA_VISIBLE_DEVICES': uuid}), uuid)
        for row, apps, env in [
            (idle, '784', {}), (idle.replace('128', '500'), '', {}),
            (idle.replace('0, Disabled', '9, Disabled'), '', {}),
            (idle.replace('128', '[N/A]'), '', {}), (idle.replace('Disabled', 'Enabled'), '', {}),
            (idle, '', {'NVIDIA_VISIBLE_DEVICES': '1'}), (idle, '', {'CUDA_VISIBLE_DEVICES': '-1,2'}),
            (idle, '', {'CUDA_VISIBLE_DEVICES': ''}), (idle + '\n' + idle, '', {}),
        ]:
            with self.subTest(row=row, apps=apps, env=env), self.assertRaises(ValueError):
                tuner._device(2, row, apps, env)

    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        self.workspace = self.root / 'workspace'
        self.workspace.mkdir(mode=0o700)
        (self.workspace / 'tuning').mkdir(mode=0o700)
        self.job = self.workspace / 'tuning' / ('a' * 32)
        self.request = dict(workspace=str(self.workspace), id=self.job.name)

    def test_replay_requires_a_complete_selection(self):
        self.assertIsNone(tuner._requests({}, self.workspace))
        ident = deploy(self.workspace, [dict(prompt='example')])
        for invalid in [dict(datasetName='sample'), dict(datasetId=ident), dict(samples=1),
                        dict(datasetId='../data', samples=1), dict(datasetId=ident, samples=True),
                        dict(datasetId=ident, samples=0), dict(datasetId=ident, samples=2),
                        dict(datasetId=ident, samples=1, datasetName=' ')]:
            with self.subTest(invalid=invalid), self.assertRaises(tuner._Problem):
                tuner._requests(invalid, self.workspace)

    def test_worker_rechecks_deployed_content_after_launch(self):
        base = self.workspace / 'releases/test'
        base.mkdir(mode=0o700, parents=True)
        runner, interpreter = base / 'runner.py', base / 'venv/bin/python3'
        interpreter.parent.mkdir(parents=True)
        interpreter.touch()
        runner.touch()
        ident = deploy(self.workspace, [dict(prompt='PRIVATE')])
        request = dict(self.request, action='start', gpu=0, level='L2', release='test',
                       runner=str(runner), interpreter=str(interpreter), runnerSha256=hashlib.sha256(b'').hexdigest(),
                       model='/model', python='/python', datasetId=ident, datasetName='业务样本', samples=1)
        with (patch.object(tuner.sys, 'platform', 'linux'), patch.object(tuner, '_inputs'),
              patch.object(tuner.socket, 'socket'), patch.object(tuner, '_idle_gpu', return_value='GPU-test'),
              patch.object(tuner.subprocess, 'Popen') as launch):
            queued = tuner.handle(request)
            self.assertEqual(queued['status'], 'queued')
            for key in ('datasetId', 'datasetName', 'samples'):
                self.assertEqual(queued[key], request[key])
            self.assertNotIn('PRIVATE', json.dumps(queued))
            self.assertNotIn('PRIVATE', str(launch.call_args))
            (self.workspace / 'datasets' / ident / 'full-tasks.json').write_text('[]')
            tuner._worker(str(self.job), '/python', 'GPU-test')
        result = tuner._status(self.job)
        self.assertEqual(result['status'], 'failed')
        self.assertIn('数据集', result['reason'])
        self.assertEqual(result['trials'], [])

    def test_cancel_is_cooperative_and_interrupted_worker_does_not_stay_running(self):
        self.job.mkdir(mode=0o700)
        state = dict(id=self.job.name, status='queued', gpu=2, level='L2', model='/model',
                     trials=[], best=None, reason='')
        tuner._save(self.job, state)
        fd = os.open(self.job, os.O_DIRECTORY)
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
            pending = tuner.handle(dict(self.request, action='cancel'))
            self.assertEqual(pending['status'], 'queued')
            tuner._worker(str(self.job), '/not-invoked', 'unused')
            self.assertEqual(tuner.handle(dict(self.request, action='status'))['status'], 'cancelled')
        finally:
            os.close(fd)
        tuner._save(self.job, state)
        jobs = tuner.handle(dict(self.request, action='list'))['jobs']
        self.assertEqual(jobs[0]['status'], 'failed')
        self.assertIsNone(jobs[0]['best'])

    def test_cancel_cannot_escape_workspace(self):
        outside = self.root / 'other'
        outside.mkdir(mode=0o700)
        self.job.symlink_to(outside)
        for ident in (self.job.name, '../../other', '/other'):
            with self.assertRaises(ValueError):
                tuner.handle(dict(self.request, id=ident, action='cancel'))
        self.assertFalse((outside / 'cancel').exists())

    def test_linked_or_unconfigured_model_is_not_executable(self):
        model = self.root / 'model'
        model.mkdir()
        config = model / 'config.json'
        config.write_text('{}')
        (model / 'model.safetensors').write_bytes(b'not weights')
        with self.assertRaisesRegex(ValueError, 'model_type'):
            tuner._inputs(self.workspace, model, self.root / 'python')
        config.write_text('{"model_type":"llama"}')
        (model / 'tokenizer.json').symlink_to(config)
        with self.assertRaisesRegex(ValueError, '符号链接'):
            tuner._inputs(self.workspace, model, self.root / 'python')


if __name__ == '__main__':
    unittest.main()
