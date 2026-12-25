"""Execute one frozen stage on the GPU host; inspect plans locally with --dry-run.

Stages: freeze, smoke, stress-calibrate, aa, diagnose, ab, finalize-ab, quality, probe, mechanism, dev-quality.
GATES revision 2026-11-26: sites with gates.stress calibrate the stress phase's k after the S0 smoke
(stress-calibrate: baseline launch, k = 4, 6, 8, S0/stress-calibration.json; the chosen k goes into freeze.json);
S1 and S5 then replay P1, P2 and P3. A candidate's gate_profile (run.py cand) picks its primary targets.
Runs created with the B3 holdout split run S1 quality A/A and S6 on the frozen holdout questions only;
dev-quality (S4 quick check, S6 failure attribution; report only) runs on the development questions only.
This driver never advances state.json or promotes a candidate. Use run.py after
checking each stage's evidence. Interrupted sessions are retained and not retried.
"""
import argparse
import ast
import contextlib
import fcntl
import importlib
import json
import math
import os
import signal
import subprocess
import sys
import time
import traceback
import hashlib
from pathlib import Path
from types import SimpleNamespace

from common import PKG, load, load_site, sha, validate_benchmark_selection, validate_launch_confirmation, launch_sha, pin_sglang_source, agent_source
from common import QUALITY_DEV_SIZE, QUALITY_SPLIT_SEED, quality_split, gates_revision_files, check_gates_revision, effective_gates
from common import stress_config, effective_phases, stress_gates, candidate_server_args, SERVER_ARGS_FILE, choose_stress_k, memory_launch_record, scheduler_log_stats, save

BIN = Path(__file__).resolve().parent


def put(path, value):
 path = Path(path); path.parent.mkdir(parents=True, exist_ok=True)
 with path.open('x') as f:
  json.dump(value, f, ensure_ascii=False, indent=1); f.write('\n')


def relative(run, path):
 return str(Path(path).resolve().relative_to(run.resolve()))


def checked(run, value):
 path = (run/value).resolve()
 relative(run, path)
 return path


def env_for(site):
 env = os.environ.copy()
 for key, value in site.get('remote_env', {}).items():
  if '$PATH' in value: value = value.replace('$PATH', env.get('PATH', ''))
  env[key] = value
 return env


def components(run, cid):
 """B3 D5: component ids of a combination candidate (cand/<id>/components.json), or None for an ordinary one."""
 path = checked(run, f'cand/{cid}')/'components.json'
 if not path.is_file(): return None
 ids = load(path).get('components')
 if not isinstance(ids, list) or len(ids) < 2 or len(set(ids)) != len(ids) or not all(isinstance(x, str) for x in ids):
  raise ValueError(f'{cid}/components.json must list at least two distinct component ids')
 if (path.parent/'patch.py').exists(): raise ValueError(f'{cid} is a combination: it must not have its own patch.py')
 return ids


def expand(run, ids):
 """Baseline / candidate ids -> ordinary candidate ids in load order; a combination becomes its components."""
 out = []
 for cid in ids:
  if not cid or not all(c.isalnum() or c == '_' for c in cid): raise ValueError('invalid candidate id')
  parts = components(run, cid)
  if parts is None: out.append(cid); continue
  for part in parts:
   if not part or not all(c.isalnum() or c == '_' for c in part): raise ValueError('invalid candidate id')
   if components(run, part) is not None: raise ValueError(f'{cid}: combinations do not nest ({part} is a combination)')
   out.append(part)
 if len(set(out)) != len(out): raise ValueError(f'candidate loaded twice: {out}')
 return out


def candidates(run, ids):
 result = []
 for cid in expand(run, ids):
  path = checked(run, f'cand/{cid}')
  tree = ast.parse((path/'patch.py').read_text())
  flags = [ast.literal_eval(node.value) for node in tree.body if isinstance(node, ast.Assign)
           and any(isinstance(t, ast.Name) and t.id == 'FLAG' for t in node.targets)]
  if flags != [f'CAND_{cid.upper()}']: raise ValueError(f'{cid}/patch.py must declare FLAG = CAND_{cid.upper()}')
  result.append((path, {flags[0]: '1'}))
 return result


def schedule(stage, site, n=None):
 if stage == 'aa': return [(f'AA{k}', 'O') for k in range(site['gates']['aa_launches'])] + [('qAA0', 'O'), ('qAA1', 'O')]
 if stage == 'ab': return [(f'{arm}{k}', arm) for k in range(n) for arm in ('OQ' if k % 2 == 0 else 'QO')]
 if stage == 'quality':
  r = site['quality']['rounds_per_arm']
  return [(f'q{arm}{k}', arm) for k in range(r) for arm in ('OQ','QO','QO','OQ')[k % 4]]
 if stage == 'dev-quality': return [(f'qd{arm}{k}', arm) for k in range(n) for arm in ('OQ' if k % 2 == 0 else 'QO')]
 if stage == 'smoke': return [('smoke', 'O')]
 if stage == 'stress-calibrate': return [('stress', 'O')]
 if stage == 'diagnose': return [('DIAG_NSYS', 'O'), ('DIAG_BLOG', 'O')]
 if stage == 'mechanism': return [('TRACE_O', 'O'), ('TRACE_Q', 'Q')]
 if stage == 'probe': return [('probeO', 'O'), ('probeQ', 'Q')]
 return []


def plan(a):
 run = a.run.resolve(); state = load(run/'state.json')
 site_path = run/'site.json'
 site = load_site(site_path)
 if sha(site_path) != state['site_sha256']: raise ValueError('site snapshot changed; start a new run')
 stage = a.stage; cid = a.candidate
 baseline = state.get('baseline', [])
 for combo in baseline + ([cid] if cid else []):  # B3 D5: components.json decides what loads; it must be the one cand --combine wrote
  if components(run, combo) is not None and sha(checked(run, f'cand/{combo}')/'components.json') != state['cands'].get(combo, {}).get('components_sha256'):
   raise ValueError(f'cand/{combo}/components.json differs from the one recorded at cand --combine')
 if stage == 'smoke' and cid:
  if state.get('current_cand') != cid or not after_selection(state, cid): raise ValueError('candidate smoke requires active candidate after S3')
  if components(run, cid) is not None:
   if getattr(a, 'op_share', None) is not None or getattr(a, 'op_speedup', None) is not None:
    raise ValueError('combination smoke takes --op ID=share:speedup per component, not --op-share/--op-speedup')
   combination_ops(run, cid, getattr(a, 'op', None) or [])  # every component needs its share and speedup before launching
  elif getattr(a, 'op_share', None) is None or getattr(a, 'op_speedup', None) is None: raise ValueError('candidate smoke requires --op-share and --op-speedup for the hit-share gain bound')
 if stage in ('ab', 'finalize-ab', 'quality', 'probe', 'mechanism'):
  if not cid or state.get('current_cand') != cid: raise ValueError('select the active candidate with --candidate')
  expected = {'ab': 'S4', 'finalize-ab': 'S4', 'mechanism': 'S4', 'quality': 'S5', 'probe': 'S5'}[stage]
  cs = state['cands'][cid]['stages']
  if expected not in cs: raise ValueError(f'{stage} requires completed {expected}')
  if expected == 'S5' and cs['S5'].get('verdict') != 'pass': raise ValueError('quality/probe requires passed S5')
 if stage == 'dev-quality':
  if not state.get('holdout'): raise ValueError('dev-quality applies only to runs created with the B3 holdout split')
  if not cid or state.get('current_cand') != cid or not after_selection(state, cid): raise ValueError('dev-quality needs the active candidate after S3')
 if stage in ('aa', 'diagnose', 'ab', 'finalize-ab', 'quality', 'probe', 'mechanism', 'dev-quality') and 'S0' not in state['stages']:
  raise ValueError('complete S0 before measurement')
 if stage == 'diagnose' and 'S1' not in state['stages']: raise ValueError('complete S1 before diagnosis')
 if stage == 'stress-calibrate':
  if cid: raise ValueError('stress-calibrate runs the baseline only (no --candidate)')
  if not stress_config(site): raise ValueError('this site has no gates.stress phase to calibrate')
  if 'S0' in state['stages']: raise ValueError('stress calibration belongs to S0 (before done S0)')
  if not (run/'S0/freeze.json').is_file() or not (run/'S0/smoke.json').is_file(): raise ValueError('freeze and smoke S0 first, then calibrate')
  if load(run/'S0/freeze.json').get('stress') is not None: raise ValueError('stress k already frozen in freeze.json')
 n = None
 if stage == 'dev-quality':
  n = getattr(a, 'rounds', None) or 1
  if n not in (1, 2): raise ValueError('dev-quality runs 1 or 2 rounds per arm (report only)')
 if stage == 'ab':
  aa = load(run/'S1/aa.json')
  n = aa['N']
  if aa.get('abort') is not False or type(n) is not int or not site['gates']['n_min'] <= n <= site['gates']['n_max']:
   raise ValueError('invalid or failed A/A; A/B blocked')
  if profile_of(state, cid) == 'memory':   # GATES revision 2026-11-26: N from the stress-phase primary noise
   frozen = load(run/'S0/freeze.json').get('stress') or {}
   if frozen.get('saturated') is not True: raise ValueError('gate_profile memory: S0 calibration did not saturate the KV pool or queue; A/B blocked')
   mem = aa.get('memory') or {}
   n = mem.get('N')
   if mem.get('abort') is not False or type(n) is not int or not site['gates']['n_min'] <= n <= site['gates']['n_max']:
    raise ValueError('gate_profile memory: stress-phase primary noise missing or above aa_max_sd; A/B blocked (lower k needs a new run)')
  if 'S1' not in state['stages']: raise ValueError('complete S1 before A/B')
 destination = {'freeze': 'S0', 'smoke': f'cand/{cid}/S4-smoke' if cid else 'S0', 'stress-calibrate': 'S0/stress', 'aa': 'S1', 'diagnose': 'S2',
                'ab': f'cand/{cid}/S5', 'finalize-ab': f'cand/{cid}/S5', 'mechanism': f'cand/{cid}/S5/mechanism',
                'quality': f'cand/{cid}/S6', 'probe': f'cand/{cid}/S6/probes', 'dev-quality': None}[stage] or dev_quality_dir(run, cid)
 return dict(run=run, site=site, site_path=site_path, state=state, stage=stage,
             cid=cid, base=baseline, candidate=baseline+([cid] if cid else []),
             destination=checked(run, destination), n=n, sessions=schedule(stage, site, n))


def holdout(p): return bool(p['state'].get('holdout'))


def after_selection(state, cid):
 """A candidate starts S4 after S3 (GATES revision 2026-11-27: knowledge entries are ordinary S3 candidates too)."""
 return 'S3' in state['stages']


def profile_of(state, cid):
 """The candidate's gate_profile declared at run.py cand (default kernel)."""
 return (state['cands'].get(cid) or {}).get('gate_profile', 'kernel') if cid else 'kernel'


def frozen(p): return load(p['run']/'S0/freeze.json')


def phases(p):
 """Replay phases: site workload.phases with the stress phase's k frozen at S0 (GATES revision 2026-11-26)."""
 stress = stress_config(p['site'])
 if stress and (frozen(p).get('stress') or {}).get('k') is None: raise ValueError('stress phase not calibrated: run drive.py stress-calibrate before done S0')
 return effective_phases(p['site'], frozen(p))


def split_indices(p, part):
 """B3: 'holdout' questions for the S1/S6 quality gates, 'dev' for S4 checks and S6 failure attribution; None = all (old runs)."""
 return verify_inputs(p)['quality_split'][part] if holdout(p) else None


def dev_quality_dir(run, cid):
 k = 0
 while (run/f'cand/{cid}/dev-quality/{k}/dev-quality.json').exists(): k += 1
 return f'cand/{cid}/dev-quality/{k}'


def dev_seed(site): return site['workload'].get('dev_seed', site['workload']['seed'] + 1)


def split_for(site):
 q = site['quality']
 if len(load(q['inputs'])) != len(load(q['tasks'])): raise ValueError('quality inputs and tasks differ in length')
 return quality_split(load(q['tasks']), q.get('split_seed', QUALITY_SPLIT_SEED), q.get('dev_size', QUALITY_DEV_SIZE))


def freeze_inputs(a, p):
 run, site = p['run'], p['site']
 dest = run/'S0'; dest.mkdir(parents=True, exist_ok=True)
 if (dest/'freeze.json').exists(): raise ValueError('S0 already frozen')
 selection = validate_benchmark_selection(run)
 if a.dev_workload and not holdout(p): raise ValueError('--dev-workload applies only to runs created with the B3 holdout split')
 workload = dest/'workload.json'
 if a.workload:
  put(workload, load(a.workload))
 elif not workload.exists():
  subprocess.run([sys.executable, str(BIN/'gen_workload.py'), str(workload), '--site', str(p['site_path'])], check=True)
 else: raise ValueError('unfinished freeze contains workload.json; keep it and start a new run')
 w = load(workload)
 if any(abs(v) > 2 for v in w['achieved']['bucket_dev_pp']): raise ValueError('workload bucket deviation exceeds 2pp')
 dev, extra = dest/'workload-dev.json', {}
 if holdout(p):
  if a.dev_workload: put(dev, load(a.dev_workload))
  elif not dev.exists():
   subprocess.run([sys.executable, str(BIN/'gen_workload.py'), str(dev), '--site', str(p['site_path']), '--seed', str(dev_seed(site))], check=True)
  if any(abs(v) > 2 for v in load(dev)['achieved']['bucket_dev_pp']): raise ValueError('development workload bucket deviation exceeds 2pp')
  if sha(dev) == sha(workload) or load(dev)['requests'] == w['requests']: raise ValueError('development workload must differ from the frozen workload')
  extra = dict(dev_workload_sha256=sha(dev), dev_seed=load(dev).get('seed'), dev_achieved=load(dev)['achieved'])
 if not a.probes: raise ValueError('freeze requires --probes (JSON containing length-coverage probes)')
 probes = load(a.probes); validate_probes(probes)
 put(dest/'probes.json', probes)
 q = site['quality']
 if sha(q['inputs']) != q['input_sha256']: raise ValueError('quality input SHA mismatch')
 if holdout(p): extra['quality_split'] = split_for(site)  # B3 D1: development / holdout questions, frozen before S1
 files = [p['site_path'], selection, workload, dest/'probes.json', Path(q['inputs']), Path(q['tasks']), Path(q['grader'])] + ([dev] if extra else [])
 put(dest/'freeze.json', dict(at=time.time(), site=site, baseline=p['base'], achieved=w['achieved'],
     files={str(f): sha(f) for f in files}, workload_sha256=sha(workload),
     benchmark_selection_sha256=sha(selection), quality_input_sha256=sha(q['inputs']), probe_sha256=sha(dest/'probes.json'), **extra,
     note='Freeze only; S0 also requires smoke.json and confirmation of production assumptions.'))


def verify_inputs(p):
 run = p['run']; record = load(run/'S0/freeze.json')
 # S0 records may be created on the GPU host; the immutable site snapshot remains run-local.
 for filename, digest in record['files'].items():
  path = Path(filename)
  if not path.is_file() or sha(path) != digest: raise ValueError(f'frozen input changed or missing: {path}')
 if holdout(p) and record.get('quality_split') != split_for(p['site']):
  raise ValueError('frozen quality split is missing or does not match its rule (tasks, split_seed, dev_size)')
 return record


def contract(p):
 verify_inputs(p)
 files = list(BIN.glob('*.py')) + [p['run']/'S0/freeze.json']
 for path, flags in candidates(p['run'], p['candidate']):
  files.extend(path.glob('*.py'))
  if (path/SERVER_ARGS_FILE).is_file():   # appended launch arguments are part of the contract
   candidate_server_args(path, p['site']['server']['args']); files.append(path/SERVER_ARGS_FILE)
 for cid in p['candidate']:
  if components(p['run'], cid) is not None: files.append(checked(p['run'], f'cand/{cid}')/'components.json')
 body = dict(stage=p['stage'], baseline=p['base'], candidate=p['cid'], sessions=p['sessions'],
             site_sha256=sha(p['site_path']), files={str(f): sha(f) for f in sorted(set(files))},
             sglang_source=pin_sglang_source(p['run'], p['site']),
             agent_source=agent_source(),
             pairs=p['n'], quality_rounds_per_arm=p['site']['quality']['rounds_per_arm'], seed=20261030)
 # Record an explicitly supplied capture window in the measurement contract.
 if 'nsys_window_s' in p: body['nsys_window_s'] = p['nsys_window_s']
 if p['cid']: body['gate_profile'] = profile_of(p['state'], p['cid'])
 if p['stage'] == 'ab':   # GATES revision: an S5 is judged by the revisions present when its contract is first written
  revisions = gates_revision_files(p['run'])
  for name in revisions: check_gates_revision(load(p['run']/'freeze'/name), p['site']['gates'], name)
  if revisions: body['gates_revisions'] = revisions
 dest = p['destination']; dest.mkdir(parents=True, exist_ok=True)
 manifest = dest/f"{p['stage']}-frozen.json"
 if manifest.exists():
  if load(manifest) != json.loads(json.dumps(body)): raise ValueError('measurement contract changed; do not resume')
 else: put(manifest, body)
 return body


def runtime(p):
 os.environ.update(env_for(p['site']))
 os.environ['SCHEME_A_SITE'] = str(p['site_path'])
 os.environ.pop('SCHEME_A_PORT', None)
 rt = importlib.import_module('runtime')
 if rt.SITE != p['site']: raise ValueError('runtime loaded with different site')
 return rt


def session(rt, p, label, arm, action, observers=(), prefix=()):
 d = p['destination']/label
 done = d/'done.json'
 if done.exists():
  record = load(done)
  for filename, digest in record['files'].items():
   if sha(d/filename) != digest: raise ValueError(f'completed session evidence changed: {d/filename}')
  return
 if d.exists(): raise ValueError(f'interrupted session retained: {d}; do not silently retry or add samples')
 dirs = candidates(p['run'], p['base'] if arm == 'O' else p['candidate'])
 source = pin_sglang_source(p['run'], p['site'])  # every launch: SGLang source still what the run pinned (N3)
 try:
  try:
   rt.launch(d, dirs, observers, prefix, sglang_source=source)
  except Exception as e:
   if d.is_dir(): put(d/'failure.json', dict(at=time.time(), stage='launch', type=type(e).__name__, error=str(e), traceback=traceback.format_exc()))
   raise
  action(d)
 finally:
  rt.stop()
 outputs = sorted(d.glob('*.json'))
 put(done, dict(at=time.time(), files={str(f.relative_to(d)): sha(f) for f in outputs}))


def replay_action(rt, p, phases, workload, reqs=None, observers=False):
 def action(d):
  for k, (phase, speed) in enumerate(phases):
   if k: rt.flush_cache()
   rt.prewarm(workload, f'{d.name}-{phase}')
   put(d/f'{phase}.json', rt.replay(workload, f'{d.name}-{phase}', speed, reqs=reqs))
 return action


def combination_ops(run, cid, given):
 """B3 D5: (op_share, op_speedup) per component for the combination's hit-share gain bounds. Default: the values in the
 component's own S4 hit_share_file (same baseline, same S2, reused micro-benchmark); --op ID=share:speedup overrides,
 and is required for a component whose S4 waived the hit share."""
 parts = components(run, cid); override = {}
 for item in given:
  try:
   key, value = item.split('=', 1); share, speedup = (float(x) for x in value.split(':'))
  except ValueError: raise ValueError(f'--op {item!r}: use ID=share:speedup, e.g. A=0.05:3.1') from None
  if key not in parts: raise ValueError(f'--op {key}: not a component of {cid} ({parts})')
  override[key] = (share, speedup)
 out = {}
 for part in parts:
  if part in override: out[part] = dict(op_share=override[part][0], op_speedup=override[part][1], source='--op'); continue
  name = load(checked(run, f'cand/{part}')/'S4.json').get('hit_share_file')
  doc = load(checked(run, name)) if isinstance(name, str) else {}
  share, speedup = doc.get('op_time_share'), doc.get('op_speedup')
  if not all(isinstance(x, (int, float)) and not isinstance(x, bool) for x in (share, speedup)):
   raise ValueError(f'{part}: its S4 has no hit_share_file with op_time_share and op_speedup; give --op {part}=share:speedup')
  out[part] = dict(op_share=share, op_speedup=speedup, source=name)
 return out


def combination_hits(p, a):
 """Per-component two-way hit report from the combination smoke; each component must pass the site's S4 gates."""
 from hit_share import report
 ops = combination_ops(p['run'], p['cid'], getattr(a, 'op', None) or [])
 rows, failures = {}, []
 for part, op in ops.items():
  try: r = report(p['destination']/'smoke', part, p['site']['gates'], op['op_share'], op['op_speedup'])
  except ValueError as e: r = dict(candidate=part, passed=False, failures=[str(e)])
  r['op_source'] = op['source']; rows[part] = r
  failures += [f'{part}: {x}' for x in r['failures']]
 return dict(schema=1, kind='combination_hit_share', candidate=p['cid'], components=rows,
             gates=dict(hit_share_min=p['site']['gates']['hit_share_min'], hit_gain_bound_min=p['site']['gates']['hit_gain_bound_min']),
             failures=failures, passed=not failures)


def smoke(rt, p, workload, a):
 def action(d):
  rt.prewarm(workload, 'smoke')
  results = [rt.replay(workload, 'smoke-fast', 4, reqs=workload.reqs[:40])]
  rt.flush_cache()
  longest = dict(max(workload.reqs, key=lambda r: r['input_len']), arrival_s=0,
                 expected_hit=0.0, cls='cold_smoke')
  results.append(rt.replay(workload, 'smoke-longest', 1, reqs=[longest]))
  put(d/'replay.json', results)
  rows = [row for result in results for row in result['rows']]
  if any('error' in row or row['completion_tokens'] != row['output_len'] for row in rows):
   raise ValueError('smoke failed: request errors or output length mismatch')
  phases = [dict(name=name, requests=len(result['rows']),
                 expected_cache_tokens=sum(r['expected_hit']*r['input_len'] for r in result['rows']),
                 actual_cache_tokens=sum(r.get('cached_tokens') or 0 for r in result['rows']))
            for name, result in zip(('first40', 'cold_longest'), results)]
  put(d/'summary.json', dict(zero_errors=True, output_lengths_ok=True, requests=len(rows), phases=phases,
      expected_cache_tokens=sum(r['expected_hit']*r['input_len'] for r in rows),
      actual_cache_tokens=sum(r.get('cached_tokens') or 0 for r in rows)))
 session(rt, p, 'smoke', 'Q' if p['cid'] else 'O', action)
 if p['cid']:
  parts = components(p['run'], p['cid']) or [p['cid']]
  expected = {(rank, capturing) for rank in range(len(p['site']['gpus'].split(','))) for capturing in (False, True)}
  for part in parts:
   coverage = [json.loads(line) for path in (p['destination']/'smoke').glob(f"coverage-{part}-*.jsonl")
               for line in path.read_text().splitlines() if line.strip()]
   if not expected <= {(r['device'], r['capturing']) for r in coverage}:
    raise ValueError(f'candidate smoke lacks eager/Graph coverage of {part} on every rank; inspect coverage logs')
  # Two-way hit report (TODO L2): share of real calls of the target op that the candidate covers.
  hits = p['destination']/'hit-share.json'
  if not hits.exists():
   from hit_share import report
   put(hits, combination_hits(p, a) if len(parts) > 1 else report(p['destination']/'smoke', p['cid'], p['site']['gates'], a.op_share, a.op_speedup))
  result = load(hits)
  if not result['passed']: raise ValueError('hit share gate failed: ' + '; '.join(result['failures']))
  if profile_of(p['state'], p['cid']) == 'memory':
   mem = memory_record(p)
   if not mem['passed']: raise ValueError('gate_profile memory: KV pool tokens did not increase (S4-memory.json); S4 fails')
 output = p['destination']/'smoke.json'
 if not output.exists(): put(output, load(p['destination']/'smoke/summary.json'))


def memory_record(p):
 """GATES revision 2026-11-26: gate_profile memory candidates write S4-memory.json from the same launch command with the
 candidate off (the S0 baseline smoke) and on (this candidate smoke): KV pool tokens and cache allocation lines."""
 out = p['run']/f"cand/{p['cid']}/S4-memory.json"
 if out.exists(): return load(out)
 if p['base']: raise ValueError('S4-memory.json: the baseline changed since the S0 smoke; write it from a baseline launch of the current baseline')
 logs = dict(off=p['run']/'S0/smoke/server.log', on=p['destination']/'smoke/server.log')
 arms = {arm: dict(log=relative(p['run'], path), sha256=sha(path), **memory_launch_record(path)) for arm, path in logs.items()}
 doc = dict(schema=1, kind='s4_memory', candidate=p['cid'], arms=arms,
            gain_tokens=arms['on']['max_total_num_tokens']-arms['off']['max_total_num_tokens'],
            passed=arms['on']['max_total_num_tokens'] > arms['off']['max_total_num_tokens'],
            rule='同一启动命令，候选关（S0 基线冒烟）与开（候选冒烟）各一次；KV 池容量（max_total_num_tokens）不增加即 S4 不通过')
 put(out, doc)
 return doc


def stress_calibrate(rt, p, workload):
 """GATES revision 2026-11-26: one baseline launch, the frozen workload replayed at k x production rate for each k in
 gates.stress.k_candidates; the smallest k that saturates the KV pool or the queue is frozen into freeze.json."""
 cfg = stress_config(p['site']); dest = p['destination']
 def action(d):
  for i, k in enumerate(cfg['k_candidates']):
   if i: rt.flush_cache()
   rt.prewarm(workload, f'{d.name}-K{k}')
   log = d/'server.log'; start = log.stat().st_size
   result = rt.replay(workload, f'{d.name}-K{k}', k)
   time.sleep(2); end = log.stat().st_size
   result['server_log_bytes'] = [start, end]
   put(d/f'K{k:g}.json', result)
 session(rt, p, 'stress', 'O', action)
 from analyze_perf import metrics
 d = dest/'stress'; text = (d/'server.log').read_bytes(); levels = []
 for k in cfg['k_candidates']:
  r = load(d/f'K{k:g}.json'); a, b = r['server_log_bytes']; part = text[a:b]
  m = metrics(r, p['site']['gates']['long_input'])
  levels.append(dict(k=k, file=relative(p['run'], d/f'K{k:g}.json'), requests=len(r['rows']), errors=m['n_err'],
                     **scheduler_log_stats(part.decode('utf-8', 'replace')), ttft_p50_s=m['ttft_p50'], out_tok_s=m['out_tok_s'],
                     makespan_s=r['makespan_s'], server_log_bytes=[a, b], server_log_slice_sha256=hashlib.sha256(part).hexdigest()))
 choice = choose_stress_k(levels, cfg)
 out = p['run']/'S0/stress-calibration.json'
 if not out.exists():
  put(out, dict(schema=1, kind='stress_calibration', phase=cfg['phase'], criteria={k: cfg[k] for k in ('k_candidates', 'kv_usage_min', 'queue_frac_min')},
                levels=levels, server_log=relative(p['run'], d/'server.log'), server_log_sha256=sha(d/'server.log'), **choice,
                rule='取最小的、满足任一条件的 k：full token usage ≥ kv_usage_min，或 #queue-req > 0 的调度日志行占比 ≥ queue_frac_min'))
 cal = load(out); fz = p['run']/'S0/freeze.json'; doc = load(fz)
 if doc.get('stress') is None:
  doc['stress'] = dict(phase=cfg['phase'], k=cal['k'], saturated=cal['saturated'], calibration_file='S0/stress-calibration.json', calibration_sha256=sha(out))
  save(fz, doc)
 print(f"stress phase {cfg['phase']}: k={cal['k']:g}, saturated={cal['saturated']} -> S0/stress-calibration.json, freeze.json")


def analyze_quality(p, directory, base, cand, out):
 subprocess.run([sys.executable, str(BIN/'analyze_quality.py'), str(directory), '--site', str(p['site_path']),
                 '--base', *base, *(('--cand', *cand) if cand else ()), '--out', str(out)], check=True)


def aa(rt, p, workload):
 from analyze_perf import aa as analyze_aa
 site = p['site']; dest = p['destination']; questions = split_indices(p, 'holdout')
 for label, arm in p['sessions']:
  action = (lambda d, label=label: rt.quality(label, d, questions)) if label.startswith('q') else replay_action(rt, p, phases(p), workload)
  session(rt, p, label, arm, action)
 names = [label for label, _ in p['sessions'] if not label.startswith('q')]
 result = dict(log_sd={}, phases={}, N=site['gates']['n_min'], abort=False)
 for phase, _ in phases(p):
  report = analyze_aa(SimpleNamespace(run=dest, sessions=names, phase=phase), site['gates'])
  result['phases'][phase] = report
  result['log_sd'].update({f'{phase}:{k}': v for k, v in report['log_sd'].items()})
 required = [result['log_sd'][f'{ph}:{metric}'] for ph, metric in site['gates']['primary']]
 s = max(required); gates = site['gates']
 result.update(s_gate=s, N=min(gates['n_max'], max(gates['n_min'], math.ceil((1.94*math.sqrt(2)*s/gates['detect'])**2))),
               abort=s > gates['aa_max_sd'] or any(any(r['errors']) for r in result['phases'].values()))
 if stress_config(site):   # GATES revision 2026-11-26: N and abort for gate_profile memory candidates (P3 primary noise)
  from analyze_perf import memory_noise
  result['memory'] = memory_noise(result['log_sd'], stress_gates(gates, frozen(p)))
 qout = dest/'quality_aa.json'
 if not qout.exists(): analyze_quality(p, dest, ['qAA0', 'qAA1'], [], qout)
 result['quality_aa_file'] = relative(p['run'], qout)
 if not (dest/'aa.json').exists(): put(dest/'aa.json', result)
 if result['abort']: raise ValueError('A/A noise/errors fail; later stages blocked')


def ab(rt, p, workload):
 from analyze_perf import ab as analyze_ab
 for label, arm in p['sessions']:
  session(rt, p, label, arm, replay_action(rt, p, phases(p), workload))
 dest = p['destination']
 aa_file = p['run']/'S1'/'aa.json'
 aa_log_sd = load(aa_file).get('log_sd') if aa_file.is_file() else None   # shadow noise rule, report only
 gates = stress_gates(effective_gates(p['run'], p['site']['gates'], load(dest/'ab-frozen.json')), frozen(p))
 result = analyze_ab(SimpleNamespace(run=dest, base=[f'O{k}' for k in range(p['n'])], cand=[f'Q{k}' for k in range(p['n'])],
                                     aa_log_sd=aa_log_sd, gate_profile=profile_of(p['state'], p['cid'])), gates)
 result.update(evaluated_baseline=p['base'], baseline_revision=p['state'].get('baseline_revision',0))
 if not (dest/'statistics.json').exists(): put(dest/'statistics.json', result)
 if result['overall'] != '性能通过':
  if not (dest/'analysis.json').exists(): put(dest/'analysis.json', result)
  raise ValueError('performance gates not passed; stop and report')
 print('Numerical gates passed. Capture/review mechanism evidence, then use finalize-ab to create S5 analysis.json.')


def finalize_ab(a, p):
 if not a.mechanism_file: raise ValueError('finalize-ab requires --mechanism-file')
 source=checked(p['run'],a.mechanism_file)
 evidence=load(source)
 if evidence.get('verified') is not True or not evidence.get('sources'): raise ValueError('mechanism must be verified with source evidence')
 for filename in evidence['sources']:
  if not checked(p['run'],filename).is_file(): raise ValueError(f'mechanism source missing: {filename}')
 result=load(p['destination']/'statistics.json')
 if result['overall']!='性能通过': raise ValueError('numerical performance gates did not pass')
 result['mechanism_file']=relative(p['run'],source)
 put(p['destination']/'analysis.json',result)


def validate_probes(probes):
 if not isinstance(probes, list) or not probes: raise ValueError('probe list must be nonempty')
 seen = set()
 for row in probes:
  if not isinstance(row.get('id'), str) or row['id'] in seen: raise ValueError('unique string probe ids required')
  seen.add(row['id'])
  ids = row.get('input_ids'); answer = row.get('expected')
  if not isinstance(ids, list) or not ids or any(type(x) is not int or x < 0 for x in ids): raise ValueError('probe input_ids invalid')
  if not isinstance(answer, str) or not answer.strip(): raise ValueError('probe expected string required')


def probe(rt, p):
 probes = load(p['run']/'S0/probes.json'); validate_probes(probes)
 for label, arm in schedule('probe', p['site']):
  def action(d):
   rows = []
   for item in probes:
    rt.flush_cache()
    response = rt.post(dict(input_ids=item['input_ids'], rid=item['id'],
      sampling_params=dict(temperature=0, max_new_tokens=p['site']['quality']['max_new_tokens'])), timeout=3600)
    rows.append(dict(id=item['id'], input_len=len(item['input_ids']), expected=item['expected'],
                     text=response['text'], matched=response['text'].strip() == item['expected'].strip(),
                     finish=response.get('meta_info', {}).get('finish_reason')))
   put(d/'responses.json', dict(report_only=True, rows=rows))
  session(rt, p, label, arm, action)
 dest = p['destination']; output = dest/'long_context.json'
 if not output.exists(): put(output, dict(report_only=True, arms={arm: load(dest/f'probe{arm}/responses.json') for arm in 'OQ'}))
 return output


def quality(rt, p):
 dest = p['destination']; questions = split_indices(p, 'holdout')
 for label, arm in p['sessions']:
  session(rt, p, label, arm, lambda d, label=label: rt.quality(label, d, questions))
 output = dest/'analysis.json'
 # Keep the statistical analysis immutable; attach probe provenance in the stage evidence.
 numeric = dest/'quality-statistics.json'
 r = p['site']['quality']['rounds_per_arm']
 if not numeric.exists(): analyze_quality(p, dest, [f'qO{k}' for k in range(r)], [f'qQ{k}' for k in range(r)], numeric)
 result = load(numeric)
 result.update(evaluated_baseline=p['base'], baseline_revision=p['state'].get('baseline_revision',0))
 pp = dict(p, destination=dest/'probes')
 probe_file = probe(rt, pp)
 result['long_context_probe_file'] = relative(p['run'], probe_file)
 if not output.exists(): put(output, result)
 if result['verdict'] != '质量统计非劣通过': raise ValueError('quality gates not passed; no additional rounds allowed')


def dev_quality(rt, p):
 """Development questions only, report only: never an S6 gate and never a use of the holdout set."""
 dest = p['destination']; questions = split_indices(p, 'dev')
 for label, arm in p['sessions']:
  session(rt, p, label, arm, lambda d, label=label: rt.quality(label, d, questions))
 r = len(p['sessions']) // 2; numeric = dest/'dev-quality-statistics.json'
 if not numeric.exists(): analyze_quality(p, dest, [f'qdO{k}' for k in range(r)], [f'qdQ{k}' for k in range(r)], numeric)
 output = dest/'dev-quality.json'
 if not output.exists():
  put(output, dict(report_only=True, split='dev', questions=len(questions), rounds_per_arm=r, statistics_file=relative(p['run'], numeric),
                   note='开发集质量检查，只报告：不是 S6 门槛，不计封存集使用次数'))
 print(f'Development-set quality check written to {relative(p["run"], output)} (report only, not an S6 gate).')


def trace(rt, p, label, arm, workload):
 dest = p['destination']; marks = dest
 start_marker = marks/'trace-start.txt'; stop_marker = marks/'trace-stop.txt'
 if not (dest/label/'done.json').exists():
  for path in (start_marker, stop_marker):
   if path.exists(): raise ValueError(f'stale trace marker: {path}; inspect interrupted run')
 # S2 can supply its capture window separately from the frozen site.
 window = p.get('nsys_window_s', p['site']['server'].get('nsys_window_s'))
 prefix = [p['site']['nsys'], 'profile', '--trace=cuda,nvtx', '--sample=none', '--cpuctxsw=none',
  '--cuda-graph-trace=node', '--capture-range=cudaProfilerApi', '--capture-range-end=stop',
  '--kill=none', '--wait=all', '--output='+str(dest/label/'trace')]
 def mark(path):
  def write():
   with path.open('x') as f: f.write(str(time.time()))
  return write
 def action(d):
  rt.prewarm(workload, label)
  hooks = [(window[0], mark(start_marker)), (window[1], mark(stop_marker))]
  put(d/'P1.json', rt.replay(workload, label, 1, hooks=hooks))
  if not stop_marker.exists(): raise ValueError('replay ended before profiler stop; choose a representative window before freezing')
  rt.stream(workload.ids(workload.reqs[0])[:1024], 1, label+'-flush')
  deadline = time.monotonic()+600
  while not (d/'trace.nsys-rep').exists():
   rt.guard()
   if time.monotonic() > deadline: raise TimeoutError('nsys export timeout')
   time.sleep(1)
 session(rt, p, label, arm, action, observers=('SCHEME_A_NVTX',), prefix=prefix)
 for path in (start_marker, stop_marker):
  if path.exists(): path.rename(dest/label/path.name)
 db = dest/label/'trace.sqlite'
 if not db.exists(): subprocess.run([p['site']['nsys'], 'export', '--type=sqlite', '--output='+str(db), str(dest/label/'trace.nsys-rep')], check=True)
 return db


def diagnose(rt, p, workload):
 db = trace(rt, p, 'DIAG_NSYS', 'O', workload)
 session(rt, p, 'DIAG_BLOG', 'O', replay_action(rt, p, [('P1', 1)], workload), observers=('SCHEME_A_BATCHLOG',))
 output = p['destination']/'breakdown.json'
 if not output.exists():
  subprocess.run([sys.executable, str(BIN/'attribute.py'), '--sqlite', str(db), '--batch-log',
   str(p['destination']/'DIAG_BLOG/batch-log.jsonl'), '--out', str(p['destination'])], check=True)
 if not load(output)['coverage_pass']: raise ValueError('attribution coverage failed; S2 incomplete')


def mechanism(rt, p, workload):
 for label, arm in p['sessions']: trace(rt, p, label, arm, workload)
 print('Both traces captured. Compare target kernels and critical path, then record verified mechanism evidence; no automatic verification.')


def consume_launch_confirmation(p):
 """Every invocation that starts a server needs the user's fresh answer on SGLang + launch command.
 run.py launch-confirm writes <run>/launch-confirmation.json; it is moved into this stage's evidence, so the next use asks again."""
 pending = p['run']/'launch-confirmation.json'
 if not pending.exists():
  raise ValueError('ask the user which SGLang and production launch command to use (default or custom), then run.py launch-confirm')
 validate_launch_confirmation(pending, p['site'])
 dest = p['destination']; dest.mkdir(parents=True, exist_ok=True)
 k = 0
 while (dest/f'launch-confirmation-{k}.json').exists(): k += 1
 target = dest/f'launch-confirmation-{k}.json'
 pending.rename(target)
 return target


@contextlib.contextmanager
def lock(run):
 with (run/'.drive.lock').open('a') as f:
  try: fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)
  except BlockingIOError as e: raise ValueError('another driver is active for this run') from e
  try: yield
  finally: fcntl.flock(f, fcntl.LOCK_UN)


def main(argv=None):
 parser = argparse.ArgumentParser(description=__doc__)
 parser.add_argument('stage', choices=['freeze', 'smoke', 'stress-calibrate', 'aa', 'diagnose', 'ab', 'finalize-ab', 'quality', 'probe', 'mechanism', 'dev-quality'])
 parser.add_argument('--run', type=Path, required=True)
 parser.add_argument('--candidate')
 parser.add_argument('--workload', type=Path)
 parser.add_argument('--probes', type=Path)
 parser.add_argument('--dev-workload', type=Path, help='freeze: development workload for S4 (default: gen_workload with workload.dev_seed or seed+1)')
 parser.add_argument('--mechanism-file', help='run-relative reviewed mechanism JSON, for finalize-ab')
 parser.add_argument('--op-share', type=float, help='candidate smoke: target op fraction of GPU time from S2')
 parser.add_argument('--op-speedup', type=float, help='candidate smoke: micro.py speedup on hit shapes')
 parser.add_argument('--op', action='append', help="combination smoke: ID=share:speedup for one component (default: that component's S4 values)")
 parser.add_argument('--rounds', type=int, help='dev-quality: rounds per arm on the development questions, 1 or 2 (default 1)')
 # Accept a capture window specifically for S2 diagnosis.
 parser.add_argument('--nsys-window-s', nargs=2, type=float, metavar=('START', 'STOP'),
                     help='diagnose: capture start and stop in seconds after P1 replay begins')
 parser.add_argument('--dry-run', action='store_true')
 parser.add_argument('--no-wait', action='store_true', help="fail instead of queueing when the run's GPUs or port are held by another job")
 a = parser.parse_args(argv)
 try:
  if sys.flags.optimize: raise ValueError('optimized Python disables runtime safety assertions; use normal Python')
  if a.nsys_window_s is not None and a.stage != 'diagnose':
   raise ValueError('--nsys-window-s is only supported for diagnose')
  p = plan(a)
  if a.stage == 'diagnose':
   window = a.nsys_window_s if a.nsys_window_s is not None else p['site']['server'].get('nsys_window_s')
   if (not isinstance(window, (list, tuple)) or len(window) != 2
       or not all(isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value) for value in window)
       or not 0 <= window[0] < window[1]):
    raise ValueError('diagnose needs a valid capture window: --nsys-window-s START STOP')
   if a.nsys_window_s is not None:
    p['nsys_window_s'] = window
  if a.dry_run:
   print(json.dumps({k: v for k, v in p.items() if k not in ('site', 'state')}, default=str, indent=1)); return 0
  with lock(p['run']):
   if a.stage == 'freeze': freeze_inputs(a, p); return 0
   if a.stage == 'finalize-ab': verify_inputs(p); finalize_ab(a,p); return 0
   contract(p)
   import gpu_lock
   who = dict(what=f"{p['run'].name} {a.stage}" + (f" {p['cid']}" if p['cid'] else ''), run=str(p['run']), stage=a.stage)
   with gpu_lock.hold(p['site']['gpus'], p['site']['port'], who, wait=not a.no_wait):  # queue behind jobs on these cards
    consume_launch_confirmation(p)
    rt = runtime(p)
    old = signal.getsignal(signal.SIGTERM)
    def stop_signal(signum, frame): raise KeyboardInterrupt('termination requested')
    signal.signal(signal.SIGTERM, stop_signal)
    try:
     w = rt.Workload(p['run']/'S0/workload.json')
     if a.stage == 'smoke' and p['cid'] and holdout(p): w = rt.Workload(p['run']/'S0/workload-dev.json')  # S4 develops on the dev workload; S5 keeps the frozen one
     if a.stage in ('quality', 'probe', 'dev-quality'): globals()[a.stage.replace('-', '_')](rt, p)
     elif a.stage == 'smoke': smoke(rt, p, w, a)
     else: globals()[a.stage.replace('-', '_')](rt, p, w)
    finally:
     rt.stop(); signal.signal(signal.SIGTERM, old)
  return 0
 except (OSError, ValueError, KeyError, AssertionError, RuntimeError, subprocess.CalledProcessError) as e:
  print(f'drive.py: {type(e).__name__}: {e}', file=sys.stderr); return 1


if __name__ == '__main__': sys.exit(main())
