"""启动降级必须在性能请求发出之前被拦住。"""
import ast
import json
from pathlib import Path
from types import SimpleNamespace
import re

import pytest

from api.paa_s5_api import S5_AB_DRIVER, S5_API_SHARED


def functions():
    namespace = {'re': re}
    exec(S5_API_SHARED, namespace)
    nodes = [node for node in ast.parse(S5_AB_DRIVER).body
             if isinstance(node, ast.FunctionDef)
             and node.name in ('check_launch_capacity', 'pausable_session')]
    exec(compile(ast.Module(body=nodes, type_ignores=[]), '<capacity>', 'exec'), namespace)
    return namespace


def prepare(path, values, argv=None):
    (path/'launch.json').write_text(json.dumps({'argv': argv if argv is not None else
                                               ['python', '--max-running-requests', '16']}))
    (path/'server.log').write_text('\n'.join(
        f'max_total_num_tokens=144256, chunked_prefill_size=4096, max_running_requests={n}, context_len=131072'
        for n in values))


@pytest.mark.parametrize('values,passed', [([16], True), ([15], False),
                                        ([16, 15], False), ([], False)])
def test_actual_capacity_and_missing_evidence(tmp_path, values, passed):
    prepare(tmp_path, values)
    check = functions()['check_launch_capacity']
    if passed:
        check(tmp_path, {})
    else:
        with pytest.raises(ValueError, match='启动并发检查未通过'):
            check(tmp_path, {})
    assert json.loads((tmp_path/'launch-capacity.json').read_text())['passed'] is passed


def test_equals_syntax(tmp_path):
    prepare(tmp_path, [15], ['--max-running-requests=16'])
    with pytest.raises(ValueError):
        functions()['check_launch_capacity'](tmp_path, {})


def test_automatic_capacity_without_explicit_setting(tmp_path):
    prepare(tmp_path, [15], ['python'])
    functions()['check_launch_capacity'](tmp_path, {})


def test_rejected_launch_does_not_measure_and_releases_resources(tmp_path):
    prepare(tmp_path, [15])
    namespace = functions()
    calls = []

    def session(rt, p, label, arm, action, observers, prefix):
        try:
            action(tmp_path)
        finally:
            calls.append('stopped')

    namespace.update(work=tmp_path, original_session=session)
    with pytest.raises(ValueError, match='启动并发检查未通过'):
        namespace['pausable_session'](None, {'site': {}, 'destination': tmp_path.parent,
                                           'sessions': [(tmp_path.name, 'O')]}, 'Q0', 'Q',
                                      lambda directory: calls.append('measured'))
    assert calls == ['stopped']


def test_accepted_launch_reaches_measurement(tmp_path):
    prepare(tmp_path, [16])
    namespace = functions()
    calls = []

    def session(rt, p, label, arm, action, observers, prefix):
        action(tmp_path)

    namespace.update(work=tmp_path, run=tmp_path, original_session=session,
                     planned={'sessions': [('O0', 'O'), ('Q0', 'Q')]},
                     fcntl=SimpleNamespace(LOCK_EX=1, flock=lambda *args: None))
    namespace['pausable_session'](None, {'site': {}, 'destination': tmp_path.parent,
                                       'sessions': [(tmp_path.name, 'O')]}, 'O0', 'O',
                                  lambda directory: calls.append('measured'))
    assert calls == ['measured']


@pytest.mark.parametrize('tokens', [135936, 145152])
def test_same_concurrency_different_cache_is_rejected(tmp_path, tokens):
    baseline, candidate = tmp_path/'O0', tmp_path/'Q0'
    baseline.mkdir()
    candidate.mkdir()
    prepare(baseline, [16])
    prepare(candidate, [16])
    log = candidate/'server.log'
    log.write_text(log.read_text().replace('144256', str(tokens)))
    with pytest.raises(ValueError, match='缓存不一致'):
        functions()['check_launch_capacity'](candidate, {}, baseline)
    assert not json.loads((candidate/'launch-capacity.json').read_text())['passed']


def test_missing_baseline_is_rejected(tmp_path):
    prepare(tmp_path, [16])
    with pytest.raises(ValueError):
        functions()['check_launch_capacity'](tmp_path, {}, tmp_path/'missing')


def test_resume_rejects_saved_mismatched_session_without_rewriting(tmp_path):
    baseline, candidate = tmp_path/'O0', tmp_path/'Q0'
    baseline.mkdir()
    candidate.mkdir()
    prepare(baseline, [16])
    prepare(candidate, [15])
    (candidate/'done.json').write_text('{}')
    before = {p.name: p.read_bytes() for p in candidate.iterdir()}
    calls = []
    namespace = functions()
    namespace.update(work=tmp_path, original_session=lambda *args: calls.append('launched'))
    with pytest.raises(ValueError):
        namespace['pausable_session'](None, {'site': {}, 'destination': tmp_path,
                                           'sessions': [('O0', 'O'), ('Q0', 'Q')]},
                                      'Q0', 'Q', lambda directory: calls.append('measured'))
    assert calls == []
    assert before == {p.name: p.read_bytes() for p in candidate.iterdir()}


def test_same_concurrency_different_cache_stops_before_measurement(tmp_path):
    baseline, candidate = tmp_path/'O0', tmp_path/'Q0'
    baseline.mkdir()
    candidate.mkdir()
    prepare(baseline, [16])
    prepare(candidate, [16])
    log = candidate/'server.log'
    log.write_text(log.read_text().replace('144256', '145152'))
    calls = []
    def session(rt, p, label, arm, action, observers, prefix):
        try:
            action(candidate)
        finally:
            calls.append('stopped')
    namespace = functions()
    namespace.update(work=tmp_path, original_session=session)
    with pytest.raises(ValueError):
        namespace['pausable_session'](None, {'site': {}, 'destination': tmp_path,
                                           'sessions': [('O0', 'O'), ('Q0', 'Q')]},
                                      'Q0', 'Q', lambda directory: calls.append('measured'))
    assert calls == ['stopped']
