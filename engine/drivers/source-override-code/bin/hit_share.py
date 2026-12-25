#!/usr/bin/env python3
"""S4 two-way hit report from a candidate smoke session (TODO L2).

Reads hits-<cid>-*.json written by server.py (per process, per device) and reports, per
(rank, shape, eager/graph), how many calls of the target op hit the candidate and how many fell
back. Graph calls = calls recorded at capture x replays of that graph. Combined with the S2
time share of the op, gives an upper bound on the end-to-end gain:
  bound = op_time_share x hit_share x (1 - 1/op_speedup)
Fails (exit 1) when hit share or the bound is below the site gates, or when graph replays could
not be counted (graph hooks not installed, or calls captured outside a tagged graph).

  hit_share.py <session_dir> --cid C --site site.json --op-share 0.05 --op-speedup 3.7 --out hits.json
"""
import argparse
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import load_site, save


def aggregate(session, cid):
    files = sorted(Path(session).glob(f'hits-{cid}-*.json'))
    if not files:
        raise ValueError(f'no hits-{cid}-*.json in {session}; patch must call log(hit=..., ...) on every decision')
    rows = {}
    problems = []

    def add(device, shape, hit, mode, calls):
        key = (device, json.dumps(shape, sort_keys=True), mode)
        r = rows.setdefault(key, dict(device=device, shape=shape, mode=mode, hit=0, miss=0))
        r['hit' if hit else 'miss'] += calls

    for path in files:
        dump = json.loads(path.read_text())
        dev = dump['device']
        for x in dump['eager']:
            add(dev, x['shape'], x['hit'], 'eager', x['calls'])
        for graph, g in dump['graphs'].items():
            if graph == 'untagged':
                problems.append(f'{path.name}: calls captured outside a tagged graph backend; replays not countable')
                continue
            for x in g['calls_per_replay']:
                add(dev, x['shape'], x['hit'], 'graph', x['calls'] * g['replays'])
    for path in sorted(Path(session).glob('hit-hooks-*.json')):
        hooks = json.loads(path.read_text())
        if hooks.get('status') != 'installed':
            problems.append(f'{path.name}: graph hooks {hooks.get("status")}: {hooks.get("error", "")}'.rstrip(': '))
    table = sorted(rows.values(), key=lambda r: (r['device'], r['mode'], -(r['hit'] + r['miss'])))
    for r in table:
        r['calls'] = r['hit'] + r['miss']
    return table, problems, [p.name for p in files]


def report(session, cid, gates, op_share, op_speedup):
    table, problems, files = aggregate(session, cid)
    hit = sum(r['hit'] for r in table)
    total = sum(r['calls'] for r in table)
    share = hit / total if total else 0.0
    if op_share is None or op_speedup is None:
        bound = None
    else:
        if not 0 <= op_share <= 1:
            raise ValueError('--op-share is a fraction of GPU time in [0, 1]')
        if op_speedup <= 0:
            raise ValueError('--op-speedup must be positive')
        bound = op_share * share * (1 - 1 / op_speedup)
    by_mode = {m: dict(hit=sum(r['hit'] for r in table if r['mode'] == m),
                       calls=sum(r['calls'] for r in table if r['mode'] == m)) for m in ('eager', 'graph')}
    fails = list(problems)
    if total == 0:
        fails.append('target op was never called')
    if share < gates['hit_share_min']:
        fails.append(f'hit share {share:.4f} < gates.hit_share_min {gates["hit_share_min"]}')
    if bound is None:
        fails.append('missing --op-share/--op-speedup: gain bound not computed')
    elif bound < gates['hit_gain_bound_min']:
        fails.append(f'gain bound {bound:.5f} < gates.hit_gain_bound_min {gates["hit_gain_bound_min"]}')
    return dict(schema=1, candidate=cid, session=str(session), files=files,
                calls=total, hit_calls=hit, hit_share=share, by_mode=by_mode,
                op_time_share=op_share, op_speedup=op_speedup, gain_bound=bound,
                gates=dict(hit_share_min=gates['hit_share_min'], hit_gain_bound_min=gates['hit_gain_bound_min']),
                rows=table, failures=fails, passed=not fails)


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('session', type=Path)
    ap.add_argument('--cid', required=True)
    ap.add_argument('--site', type=Path, required=True)
    ap.add_argument('--op-share', type=float, help="target op's fraction of GPU time from S2")
    ap.add_argument('--op-speedup', type=float, help='candidate/original speedup on hit shapes from micro.py')
    ap.add_argument('--out', type=Path, required=True)
    a = ap.parse_args(argv)
    try:
        if a.out.exists():
            raise ValueError(f'{a.out} exists; evidence is append-only')
        result = report(a.session, a.cid, load_site(a.site)['gates'], a.op_share, a.op_speedup)
    except (OSError, ValueError, KeyError) as e:
        print(f'hit_share.py: {e}', file=sys.stderr)
        return 1
    save(a.out, result)
    print(f'hit share {result["hit_share"]:.2%} of {result["calls"]} calls; gain bound '
          f'{"n/a" if result["gain_bound"] is None else f"{result["gain_bound"]:.3%}"}; '
          f'{"PASS" if result["passed"] else "FAIL: " + "; ".join(result["failures"])}')
    return 0 if result['passed'] else 1


if __name__ == '__main__':
    sys.exit(main())
