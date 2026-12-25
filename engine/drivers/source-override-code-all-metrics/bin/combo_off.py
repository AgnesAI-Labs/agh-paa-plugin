#!/usr/bin/env python3
"""B3 D5: whole-combination switch-off check at the micro-benchmark level.

With every component's switch OFF, loading all component patches together must leave each component's
target op bit-exact with the unpatched original (user decision 2026-11-20: micro level, because two
server launches of the original itself do not reproduce each other's text).

  combo_off.py --run R --candidate AB [--out cand/AB/S4-switch-off.json] [--micro A=cand/A/micro2.json]

For each component (its cand/<id>/micro.py; M values from its S4 micro_file, or --micro for a fresh one):
 1. before any patch is applied: inputs = make_inputs(M), before = original(*inputs);
 2. every component's patch.py is applied with all CAND_* unset; any log() call means a patch is active: fail;
 3. original(*inputs) and candidate_off(*inputs) must both equal `before` bit for bit.
Runs on the GPU host like micro.py. Output is append-only; done S4 of the combination reads its passed flag.
"""
import argparse
import hashlib
import importlib.util
import json
import os
import sys
from datetime import datetime, timezone
from pathlib import Path


def sha(path): return hashlib.sha256(Path(path).read_bytes()).hexdigest()
def load(path): return json.loads(Path(path).read_text())


def module(path, name):
 spec = importlib.util.spec_from_file_location(name, path)
 mod = importlib.util.module_from_spec(spec); spec.loader.exec_module(mod)
 return mod


def same(a, b):
 """Bit-exact equality for tensors (dtype, shape, raw bytes); plain == for anything else (tests)."""
 if hasattr(a, 'dtype') and hasattr(a, 'shape') and hasattr(a, 'view'):
  import torch
  return (a.dtype == b.dtype and tuple(a.shape) == tuple(b.shape)
          and torch.equal(a.contiguous().view(torch.uint8), b.contiguous().view(torch.uint8)))
 return a == b


def snapshot(x): return x.clone() if hasattr(x, 'clone') else x


def inside(run, name):
 path = (Path(run)/name).resolve()
 if not path.is_relative_to(Path(run).resolve()) or not path.is_file(): raise ValueError(f'not a file inside the run: {name}')
 return path


def check(run, cid, micro_override=None):
 run = Path(run).resolve(); cdir = run/'cand'/cid
 spec = load(cdir/'components.json'); parts = spec.get('components')
 if spec.get('kind') != 'combination' or not isinstance(parts, list) or len(parts) < 2: raise ValueError(f'{cid} is not a combination')
 micro_override = micro_override or {}
 plan = []
 for p in parts:
  name = micro_override.get(p) or load(run/'cand'/p/'S4.json').get('micro_file')
  if not isinstance(name, str): raise ValueError(f'{p}: no micro_file in its S4.json; give --micro {p}=<file>')
  ms = [r['M'] for r in load(inside(run, name)).get('rows', []) if isinstance(r, dict) and type(r.get('M')) is int]
  if not ms: raise ValueError(f'{p}: {name} has no M rows')
  plan.append((p, name, ms, module(run/'cand'/p/'micro.py', f'combo_off_micro_{p}')))
 for key in [k for k in os.environ if k.startswith('CAND_')]: os.environ.pop(key)
 cases = []
 for p, _, ms, mod in plan:
  for m in ms:
   inputs = mod.make_inputs(m)
   cases.append((p, m, inputs, snapshot(mod.original(*inputs))))
 calls = []
 def log(**shape): calls.append(shape)
 for p, *_ in plan: module(run/'cand'/p/'patch.py', f'combo_off_patch_{p}').apply(log)
 rows = {p: dict(id=p, micro_file=name, micro_sha256=sha(inside(run, name)), M=ms, original_failed_m=[], off_failed_m=[])
         for p, name, ms, _ in plan}
 mods = {p: mod for p, _, _, mod in plan}
 for p, m, inputs, before in cases:
  if not same(before, snapshot(mods[p].original(*inputs))): rows[p]['original_failed_m'].append(m)
  if not same(before, snapshot(mods[p].candidate_off(*inputs))): rows[p]['off_failed_m'].append(m)
 failures = [f"{r['id']}: not bit-exact with every switch off at M={sorted(set(r['original_failed_m'] + r['off_failed_m']))}"
             for r in rows.values() if r['original_failed_m'] or r['off_failed_m']]
 if calls: failures.append(f'{len(calls)} log() call(s) with every switch off: a component patch is active while off')
 return dict(schema=1, kind='combo_switch_off', candidate=cid, components=parts, components_sha256=sha(cdir/'components.json'),
             script_sha256=sha(__file__), created_at=datetime.now(timezone.utc).isoformat(timespec='microseconds'),
             rows=list(rows.values()), logged_calls=len(calls), failures=failures, passed=not failures)


def main(argv=None):
 ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
 ap.add_argument('--run', type=Path, required=True)
 ap.add_argument('--candidate', required=True)
 ap.add_argument('--out', help='run-relative output (default cand/<candidate>/S4-switch-off.json)')
 ap.add_argument('--micro', action='append', default=[], help='ID=run-relative micro.py output measured on the current baseline')
 a = ap.parse_args(argv)
 try:
  override = dict(x.split('=', 1) for x in a.micro)
  out = a.run/(a.out or f'cand/{a.candidate}/S4-switch-off.json')
  if out.exists(): raise ValueError(f'{out} exists; evidence is append-only')
  result = check(a.run, a.candidate, override)
 except (OSError, ValueError, KeyError, TypeError) as e:
  print(f'combo_off.py: {e}', file=sys.stderr); return 1
 out.parent.mkdir(parents=True, exist_ok=True)
 with out.open('x') as f: json.dump(result, f, ensure_ascii=False, indent=1); f.write('\n')
 print(f"{out}: {'PASS' if result['passed'] else 'FAIL: ' + '; '.join(result['failures'])}")
 return 0 if result['passed'] else 1


if __name__ == '__main__': sys.exit(main())
