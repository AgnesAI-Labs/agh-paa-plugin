# Embedded in run_control. The driver deduplicates coverage by shape alone.
# Reconstruct only a missing Graph row, never an eager hit or a measured time.
def _graph_coverage(run, record):
    import hashlib, json, os, re

    def raw(path, limit=16 << 20):
        if (path.resolve() != path or not path.is_file() or path.stat().st_size > limit
                or path.stat().st_nlink != 1):
            raise ValueError('S4 证据文件异常')
        return path.read_bytes()

    def load(path):
        return json.loads(raw(path))

    def sha(data):
        return hashlib.sha256(data).hexdigest()

    def count(n):
        return type(n) is int and n > 0

    if record.get('stage') != 'S4' or load(run/'.api-job.json') != record:
        return
    cid = record['args'][2]
    if not re.fullmatch(r'DEV_[0-9A-F]{16}', cid):
        return
    work = run/'S4-api'/cid
    cand = run/'cand'/cid
    dest = cand/'S4-smoke'
    session = dest/'smoke'
    state = load(run/'state.json')
    if (record['args'][4] != str(work) or state.get('current_cand') != cid or state.get('baseline')
            or state['cands'][cid].get('stages') or state['cands'][cid].get('result')
            or any(os.path.lexists(f) for f in (cand/'S4.json', dest/'smoke.json', dest/'hit-share.json'))
            or load(work/'status.json') != {'status': 'failed', 'step': 'smoke'}
            or f'candidate smoke lacks eager/Graph coverage of {cid} on every rank'.encode() not in raw(work/'worker.log')):
        return
    site = raw(run/'site.json')
    contract = load(dest/'smoke-frozen.json')
    if (sha(site) != state['site_sha256'] or not str(json.loads(site)['gpus']).isdigit()
            or contract['site_sha256'] != state['site_sha256'] or contract['stage'] != 'smoke'
            or contract['candidate'] != cid or contract['sessions'] != [['smoke', 'O']]
            or contract['files'][str(cand/'patch.py')] != sha(raw(cand/'patch.py'))):
        return

    # done.json freezes every JSON output, including the per-process counter
    # and hook status. It deliberately does NOT cover the first-hit JSONL.
    done = raw(session/'done.json')
    files = json.loads(done)['files']
    if set(files) | {'done.json'} != {p.name for p in session.glob('*.json')} or 'done.json' in files:
        return
    for name, digest in files.items():
        if sha(raw(session/name)) != digest:
            return
    summary = load(session/'summary.json')
    if not (summary['zero_errors'] is True and summary['output_lengths_ok'] is True and summary['requests'] == 41):
        return
    sources = [name for name in files if name.startswith('hits-')]
    if len(sources) != 1:
        return
    source = sources[0]
    hits = load(session/source)
    pid = hits['pid']
    hook = f'hit-hooks-{pid}.json'
    if (not count(pid) or source != f'hits-{cid}-{pid}-dev0.json' or hits['schema'] != 1
            or hits['candidate'] != cid or hits['device'] != 0 or 'untagged' in hits['graphs']
            or hook not in files or load(session/hook)['status'] != 'installed'):
        return
    eager = session/f'coverage-{cid}-{pid}.jsonl'
    row = load(eager)
    if (set(row) != {'M', 'N', 'K', 'device', 'capturing'} or row['device'] != 0 or row['capturing'] is not False
            or not all(count(row[k]) for k in ('M','N','K'))):
        return
    shape = {k: row[k] for k in ('M','N','K')}
    matches = [(key, graph['replays'], call['calls']) for key, graph in hits['graphs'].items()
               if key.startswith('target:DecodeCudaGraphRunner@') and count(graph['replays'])
               for call in graph['calls_per_replay'] if call['hit'] is True and count(call['calls'])
               and call['shape'] == shape and all(count(v) for v in call['shape'].values())]
    if len(matches) != 1:
        return
    graph, replays, calls = matches[0]
    proof = dict(shape, device=0, capturing=True, evidence_source='derived_from_frozen_hitcount',
                 source=source, source_sha256=files[source], done_sha256=sha(done), hook_sha256=files[hook],
                 pid=pid, graph=graph, calls_per_replay=calls, replays=replays, hit_calls=calls*replays)
    output = session/f'coverage-{cid}-derived-from-hitcount-{pid}.jsonl'
    if (set(session.glob('coverage-*.jsonl')) - {eager, output}
            or (os.path.lexists(output) and load(output) != proof)):
        return
    return output, proof


def graph_coverage(run, record):
    try:
        return _graph_coverage(run, record)
    except (OSError, ValueError, TypeError, KeyError, AttributeError, IndexError, RecursionError, RuntimeError):
        return None


def restore_graph_coverage(run, record, archive):
    # Called with the control, drive and stage locks held. Normal S4 resume
    # still verifies the worker, frozen contract and all actual gate results.
    import json, os
    extra = graph_coverage(run, record)
    if extra is None:
        raise ValueError('S4 图覆盖凭证不完整或已变化，已保留原件。')
    output, proof = extra
    work = run/'S4-api'/record['args'][2]
    if archive.resolve() != archive:
        raise ValueError('S4 留档路径无效')
    archive.mkdir(parents=True, exist_ok=False)
    for old in (run/'.api-job.json', work/'status.json', work/'worker.log', output.parent/'done.json'):
        (archive/old.name).write_bytes(old.read_bytes())
    if not os.path.lexists(output):
        with output.open('x', encoding='utf8') as stream:
            stream.write(json.dumps(proof, sort_keys=True) + '\n')
    if graph_coverage(run, record) != extra:
        raise ValueError('S4 恢复前核对失败')
