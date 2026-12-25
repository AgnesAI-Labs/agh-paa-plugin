#!/usr/bin/env python3
# 修改：省略历史实验名称与日期。
"""Report-only side captures for a run: token forcing and long-output consistency.

Neither is a v4 stage or a gate. Both start their own servers on the run's card group, so run them only after the
user approved the exact launch (the run's command plus EXTRA_FORCING_ARGS for forcing), never during S1 or S5 timing.

  forcing         --run R --label tfA0 --user-response "<原话>" [--ref S1/qAA0/responses.json] [--limit N] [--disable-overlap]
  forcing-check   --session R/side/tfA0 [--out R/side/tfA0/check.json]
  longout         --run R --label loA0 --user-response "<原话>" [--n 16 --tokens 4096 --min-input 4000]
  longout-compare --a R/side/loA0 --b R/side/loA1 --out R/side/longout-AA.json
  accept-rate     --session R/S1/AA0           (speculative-decoding acceptance per phase, from replay rows)

forcing teacher-forces every holdout question along a reference continuation (default: the S1 quality A/A output
of qAA0) and logs, per logits row, the unforced top-16 distribution. Under DFLASH a verify call sees one row per draft
position and does not know how many drafts will be accepted, so the processor logs every row with the request's
committed length at call time; forcing-check keeps only the rows the next call proves were committed, checks every
position is covered exactly once with the reference token, and writes steps.jsonl in bin/token_forcing.py's format.
If the committed length lags (overlap scheduling), the check fails; repeat with --disable-overlap.
Then: python3 bin/token_forcing.py --baseline A/steps.jsonl --candidate B/steps.jsonl --lengths A/forced.json --out ..."""
import argparse
import json
import os
import sys
from pathlib import Path

BIN = Path(__file__).resolve().parent
sys.path.insert(0, str(BIN))

EXTRA_FORCING_ARGS = ['--enable-custom-logit-processor']
TOP_K = 16

PROCESSOR_SRC = r'''
from sglang.srt.sampling.custom_logit_processor import CustomLogitProcessor

class Force(CustomLogitProcessor):
    """Teacher forcing along params['ref']; TP rank 0 appends raw rows to $SCHEME_A_FORCING_OUT.
    Everything lives on the class (dill serializes it by value; no module globals)."""

    @staticmethod
    def plan(meta, calls):
        """meta: [(rid, committed_len, middle_prefill_chunk)] per logits row. calls: per-rid call counter (mutated).
        Rows of one request in one invocation are its verify positions j = 0, 1, ...  Returns
        [(call, j, committed, ref_index)]; ref_index -1 for a middle prefill chunk (sample discarded, not a call)."""
        out, seen = [], {}
        for rid, committed, middle in meta:
            if middle:
                out.append((-1, 0, committed, -1)); continue
            if rid not in seen:
                seen[rid] = [calls.get(rid, 0), 0]; calls[rid] = seen[rid][0] + 1
            call, j = seen[rid]; seen[rid][1] += 1
            out.append((call, j, committed, committed + j))
        return out

    def __call__(self, logits, custom_param_list=None):
        import json, os, torch
        C = type(self)
        if not hasattr(C, 'STATE'):
            C.STATE = dict(calls={})
        meta = []
        for p in custom_param_list:
            r = p['__req__']; er = getattr(r, 'extend_range', None)
            meta.append((r.rid, len(r.output_ids), er is not None and er.end < len(r.origin_input_ids)))
        plan = C.plan(meta, C.STATE['calls'])
        ref = [p['ref'][min(max(k, 0), len(p['ref']) - 1)] for p, (_, _, _, k) in zip(custom_param_list, plan)]
        idx = torch.tensor(ref, device=logits.device)
        if torch.cuda.current_device() == 0:
            lp = torch.log_softmax(logits.float(), -1); top = lp.topk(16, -1); ent = -(lp.exp() * lp).sum(-1)
            rl = lp.gather(1, idx[:, None])[:, 0].tolist(); ti = top.indices.tolist(); tv = top.values.tolist(); en = ent.tolist()
            rows = [[m[0], c, j, n, len(custom_param_list), ref[i], rl[i], en[i], ti[i], [round(v, 6) for v in tv[i]]]
                    for i, (m, (c, j, n, k)) in enumerate(zip(meta, plan)) if k >= 0]
            if rows:
                with open(os.environ['SCHEME_A_FORCING_OUT'], 'a') as f:
                    f.write(''.join(json.dumps(x) + '\n' for x in rows))
        out = torch.full_like(logits, float('-inf')); out.scatter_(1, idx[:, None], 0.0)
        return out
'''


def processor_namespace():
    """Exec PROCESSOR_SRC as a __main__ module so dill pickles the class by value."""
    ns = {'__name__': '__main__'}
    exec(compile(PROCESSOR_SRC, '<forcing-processor>', 'exec'), ns)
    return ns


def load(path): return json.loads(Path(path).read_text())


def put(path, value):
    Path(path).write_text(json.dumps(value, ensure_ascii=False, indent=1) + '\n')


# ---------------- pure analysis (CPU) ----------------
def reconstruct(raw_rows, refs):
    """raw_rows: [rid, call, j, committed, batch, ref_tok, ref_lp, entropy, top_ids, top_lps].
    refs: {rid: reference ids}. Returns (steps rows for token_forcing.py, per-rid report)."""
    by = {}
    for r in raw_rows:
        by.setdefault(r[0], {}).setdefault(r[1], []).append(r)
    steps, report = [], {}
    for rid, ref in refs.items():
        n = len(ref); calls = by.get(rid, {}); problems = []
        order = sorted(calls)
        if order != list(range(len(order))):
            problems.append(f'call numbers not contiguous: {order[:5]}')
        commit = []
        for c in order:
            rows = sorted(calls[c], key=lambda x: x[2])
            if [x[2] for x in rows] != list(range(len(rows))): problems.append(f'call {c}: rows not 0..k-1')
            if len({x[3] for x in rows}) != 1: problems.append(f'call {c}: mixed committed lengths')
            commit.append((rows[0][3], rows))
        live = [(p, rows) for p, rows in commit if p < n]
        phantom = len(commit) - len(live)
        if commit and any(p < n for p, _ in commit[len(live):]): problems.append('call after a phantom call')
        if not live or live[0][0] > 1: problems.append('first call is past committed length 1')
        prefill = bool(live) and live[0][0] == 0
        if prefill and len(live[0][1]) != 1: problems.append('prefill call has more than one row')
        seen = {}
        for k, (p, rows) in enumerate(live):
            nxt = live[k + 1][0] if k + 1 < len(live) else n
            used = nxt - p
            if used < 1 or used > len(rows):
                problems.append(f'call {k}: committed {p} then {nxt} with {len(rows)} rows (lagging committed length?)'); continue
            for x in rows[:used]:
                pos = p + x[2]
                if x[5] != ref[pos]: problems.append(f'position {pos}: forced {x[5]} but reference is {ref[pos]}')
                seen[pos] = seen.get(pos, 0) + 1
                steps.append([rid, pos, x[4], x[5], x[6], x[7], x[8], x[9]])
        missing = [i for i in range(1, n) if seen.get(i, 0) == 0]; dup = [i for i, v in seen.items() if v > 1]
        if missing: problems.append(f'{len(missing)} positions missing, first {missing[:5]}')
        if dup: problems.append(f'{len(dup)} positions duplicated, first {sorted(dup)[:5]}')
        report[rid] = dict(n=n, calls=len(live), phantom_calls=phantom, prefill_logged=prefill, ok=not problems, problems=problems[:10])
    return steps, report


def accept_rate(rows):
    """Token-weighted speculative acceptance over replay rows (report only)."""
    ok = [r for r in rows if 'error' not in r and r.get('spec_verify_ct')]
    if not ok: return None
    ver = sum(r['spec_verify_ct'] for r in ok); toks = sum(r['completion_tokens'] for r in ok)
    cor = sum(r.get('spec_num_correct_drafts') or 0 for r in ok); prop = sum(r.get('spec_num_proposed_drafts') or 0 for r in ok)
    return dict(requests=len(ok), of_rows=len(rows), accept_length=toks / ver,
                accept_rate=cor / prop if prop else None, verify_calls=ver, completion_tokens=toks)


def select_long(requests, n=16, min_input=4000):
    """n requests spread evenly by input length over those >= min_input, longest included (deterministic)."""
    pool = sorted((r for r in requests if r['input_len'] >= min_input), key=lambda r: (r['input_len'], r['id']))
    if len(pool) < n: raise ValueError(f'only {len(pool)} requests have input >= {min_input}; need {n}')
    picks = sorted({round(k * (len(pool) - 1) / (n - 1)) for k in range(n)}) if n > 1 else [len(pool) - 1]
    if len(picks) != n: raise ValueError('selection collapsed; lower --n')
    return [pool[i] for i in picks]


def first_divergence(a, b):
    for i, (x, y) in enumerate(zip(a, b)):
        if x != y: return i
    return None if len(a) == len(b) else min(len(a), len(b))


def reconverges(a, b, d, window=256, gram=32):
    """After divergence d: does some gram-token run reappear in both within the next window tokens?"""
    if d is None: return True
    seen = {tuple(a[i:i + gram]) for i in range(d, min(len(a), d + window) - gram + 1)}
    return any(tuple(b[i:i + gram]) in seen for i in range(d, min(len(b), d + window) - gram + 1))


def compare_longout(ra, rb):
    a = {r['id']: r for r in ra['rows']}; b = {r['id']: r for r in rb['rows']}
    if set(a) != set(b): raise ValueError('the two sessions ran different requests')
    rows = []
    for k in sorted(a, key=lambda k: a[k]['input_len']):
        x, y = a[k]['output_ids'], b[k]['output_ids']; d = first_divergence(x, y)
        rows.append(dict(id=k, input_len=a[k]['input_len'], tokens=len(x), first_divergence=d, reconverged=reconverges(x, y, d)))
    div = sorted(r['first_divergence'] for r in rows if r['first_divergence'] is not None)
    return dict(report_only=True, requests=len(rows), identical=len(rows) - len(div), diverged=len(div),
                divergence_positions=div, divergence_median=div[len(div) // 2] if div else None,
                reconverged=sum(r['reconverged'] for r in rows if r['first_divergence'] is not None), rows=rows)


# ---------------- GPU sessions ----------------
def session_runtime(run, label, extra_args, user_response):
    """Same environment, SGLang pin and locks as drive.py; the server gets the run's args plus extra_args."""
    import drive
    from common import load_site, pin_sglang_source
    site_path = run / 'site.json'; site = load_site(site_path)
    if not user_response.strip(): raise ValueError('--user-response: quote the user approving this launch')
    os.environ.update(drive.env_for(site)); os.environ['SCHEME_A_SITE'] = str(site_path); os.environ.pop('SCHEME_A_PORT', None)
    import runtime as rt
    if rt.SITE != site: raise ValueError('runtime loaded with different site')
    rt.SITE['server']['args'] = list(site['server']['args']) + list(extra_args)
    d = run / 'side' / label
    if d.exists(): raise ValueError(f'{d} exists; side captures are never resumed or overwritten')
    d.parent.mkdir(exist_ok=True)
    source = pin_sglang_source(run, site)
    return rt, d, source, dict(user_response=user_response, extra_args=list(extra_args))


def run_locked(run, what, fn):
    import drive, gpu_lock
    site = load(run / 'site.json')
    with drive.lock(run):
        with gpu_lock.hold(site['gpus'], site['port'], dict(what=f'{run.name} side {what}', run=str(run), stage='side'), wait=True):
            return fn()


def cmd_forcing(a):
    run = Path(a.run).resolve()
    ref_path = run / a.ref; ref = load(ref_path)
    refs = {r['question']: r['output_ids'] for r in ref['rows'] if r.get('output_ids')}
    split = load(run / 'S0/freeze.json').get('quality_split')
    questions = [q for q in (split['holdout'] if split else sorted(refs)) if q in refs][:a.limit or None]
    if not questions: raise ValueError('no reference outputs for the holdout questions')
    extra = EXTRA_FORCING_ARGS + (['--disable-overlap-schedule'] if a.disable_overlap else [])

    def work():
        import concurrent.futures, hashlib, time
        rt, d, source, approval = session_runtime(run, a.label, extra, a.user_response)
        Q = rt.SITE['quality']; raw = Path(Q['inputs']).read_bytes()
        if hashlib.sha256(raw).hexdigest() != Q['input_sha256']: raise ValueError('quality input hash mismatch')
        inputs = json.loads(raw); force = processor_namespace()['Force'].to_str()
        os.environ['SCHEME_A_FORCING_OUT'] = str(d / 'raw-steps.jsonl')
        rt.launch(d, sglang_source=source)
        try:
            put(d / 'side.json', dict(kind='forcing', ref=str(ref_path), questions=len(questions), started=time.time(), **approval))

            def call(q):
                body = dict(input_ids=inputs[q], rid=f'{a.label}-{q}', custom_logit_processor=force,
                            sampling_params=dict(temperature=0, max_new_tokens=len(refs[q]), custom_params=dict(ref=refs[q])))
                x = rt.post(body, timeout=1800); m = x.get('meta_info', {})
                return dict(index=q, n=len(refs[q]), match=x.get('output_ids') == refs[q],
                            finish=(m.get('finish_reason') or {}).get('type'), spec_verify_ct=m.get('spec_verify_ct'))
            rows = []
            with concurrent.futures.ThreadPoolExecutor(max_workers=a.concurrency or Q['concurrency']) as ex:
                for k, f in enumerate(concurrent.futures.as_completed([ex.submit(call, q) for q in questions])):
                    rows.append(f.result())
                    if k % 100 == 0: rt.guard()
            rows.sort(key=lambda r: r['index'])
            put(d / 'forced.json', dict(done=True, mismatch=sum(not r['match'] for r in rows), rows=rows))
        finally:
            rt.stop()
        print(d)
    run_locked(run, f'forcing {a.label}', work)


def cmd_forcing_check(a):
    d = Path(a.session); forced = load(d / 'forced.json'); side = load(d / 'side.json'); ref = load(side['ref'])
    label = d.name; want = {r['index'] for r in forced['rows']}
    refs = {f'{label}-{r["question"]}': r['output_ids'] for r in ref['rows'] if r['question'] in want}
    raw = [json.loads(line) for line in (d / 'raw-steps.jsonl').read_text().splitlines() if line.strip()]
    steps, report = reconstruct(raw, refs)
    bad = {k: v for k, v in report.items() if not v['ok']}
    (d / 'steps.jsonl').write_text(''.join(json.dumps(x) + '\n' for x in steps))
    out = dict(report_only=True, requests=len(report), positions_ok=len(report) - len(bad), output_mismatch=forced['mismatch'],
               phantom_calls=sum(v['phantom_calls'] for v in report.values()), failures=dict(list(bad.items())[:20]),
               steps_file=str(d / 'steps.jsonl'))
    put(a.out or d / 'check.json', out)
    print(f"{out['positions_ok']}/{out['requests']} requests with every position covered once; output mismatches {out['output_mismatch']}")
    return 0 if not bad and not forced['mismatch'] else 2


def cmd_longout(a):
    run = Path(a.run).resolve()
    picks = select_long(load(run / 'S0/workload.json')['requests'], a.n, a.min_input)

    def work():
        import time
        rt, d, source, approval = session_runtime(run, a.label, [], a.user_response)
        w = rt.Workload(run / 'S0/workload.json')
        rt.launch(d, sglang_source=source)
        try:
            put(d / 'side.json', dict(kind='longout', tokens=a.tokens, requests=[r['id'] for r in picks], started=time.time(), **approval))
            rows = []
            for r in picks:
                rt.flush_cache(); t = time.time()
                x = rt.post(dict(input_ids=w.ids(r), rid=f'{a.label}-{r["id"]}',
                                 sampling_params=dict(temperature=0, max_new_tokens=a.tokens, ignore_eos=True)), timeout=3600)
                m = x.get('meta_info', {})
                rows.append(dict(id=r['id'], input_len=r['input_len'], output_ids=x.get('output_ids'), seconds=time.time() - t,
                                 completion_tokens=m.get('completion_tokens'), spec_verify_ct=m.get('spec_verify_ct'),
                                 spec_num_correct_drafts=m.get('spec_num_correct_drafts'), spec_num_proposed_drafts=m.get('spec_num_proposed_drafts')))
                rt.guard()
            put(d / 'longout.json', dict(done=True, rows=rows))
        finally:
            rt.stop()
        print(d)
    run_locked(run, f'longout {a.label}', work)


def cmd_longout_compare(a):
    out = compare_longout(load(Path(a.a) / 'longout.json'), load(Path(a.b) / 'longout.json'))
    put(a.out, out); print(f"{out['identical']}/{out['requests']} identical; first divergence positions {out['divergence_positions']}")


def cmd_accept_rate(a):
    d = Path(a.session); res = {}
    for f in sorted(d.glob('P*.json')):
        res[f.stem] = accept_rate(load(f)['rows'])
    print(json.dumps(res, indent=1)); return 0


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest='cmd', required=True)
    p = sub.add_parser('forcing'); p.add_argument('--run', required=True); p.add_argument('--label', required=True)
    p.add_argument('--user-response', required=True); p.add_argument('--ref', default='S1/qAA0/responses.json')
    p.add_argument('--limit', type=int); p.add_argument('--concurrency', type=int); p.add_argument('--disable-overlap', action='store_true')
    p = sub.add_parser('forcing-check'); p.add_argument('--session', required=True); p.add_argument('--out')
    p = sub.add_parser('longout'); p.add_argument('--run', required=True); p.add_argument('--label', required=True)
    p.add_argument('--user-response', required=True); p.add_argument('--n', type=int, default=16)
    p.add_argument('--tokens', type=int, default=4096); p.add_argument('--min-input', type=int, default=4000)
    p = sub.add_parser('longout-compare'); p.add_argument('--a', required=True); p.add_argument('--b', required=True); p.add_argument('--out', required=True)
    p = sub.add_parser('accept-rate'); p.add_argument('--session', required=True)
    a = ap.parse_args(argv)
    try:
        return {'forcing': cmd_forcing, 'forcing-check': cmd_forcing_check, 'longout': cmd_longout,
                'longout-compare': cmd_longout_compare, 'accept-rate': cmd_accept_rate}[a.cmd](a) or 0
    except (OSError, ValueError, KeyError) as e:
        print(f'error: {e}', file=sys.stderr); return 1


if __name__ == '__main__':
    sys.exit(main())
