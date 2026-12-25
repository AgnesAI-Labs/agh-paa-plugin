#!/usr/bin/env python3
"""Token-forcing quality judgment with SpecPilot's margin-event rule (TODO L17 point 1). CPU only.

Input: per-step logs recorded while each arm is teacher-forced along the same reference continuation
(the baseline engine's own greedy output). One JSONL file per arm; each line is
  [rid, step, batch, ref_token, ref_logprob, entropy, top_ids, top_logprobs]
rid ends with "-<task index>"; top_ids/top_logprobs are the arm's own top-k at that step (k>=1).
--lengths gives each task's reference length (JSON list of {index, n}, or a forced.json with "rows");
steps 0 (prefill) and >= n (post-EOS phantom calls) are excluded, as in the 11-02 analysis.

Definitions (baseline = the original engine, candidate = one patched arm):
  disagreement: the arm's top-1 differs from the reference token.
  margin: top-1 logprob - reference-token logprob in that arm (nats, >= 0 when it disagrees).
  delta: max margin over the baseline's FIRST disagreement in each task, rounded up to 1/8 nat.
  event: a candidate disagreement with margin > 2*delta. Explained when the baseline also disagrees at
    the same (task, step). The second SpecPilot explanation (argmax changes with prefill length) needs
    extra runs; without them such events count as unexplained (conservative).
Rejection (either rule):
  R1 rate: candidate - baseline disagreement rate, 95% task-level paired bootstrap lower bound > 0.5pp.
  R2 events: unexplained candidate events vs baseline events above 2*delta, one-sided binomial p < 0.05.
Output is a JSON report. Exit 0 accept, 2 reject, 1 error.
"""
import argparse
import json
import math
import random
import sys
from pathlib import Path


def load_lengths(path):
 data = json.loads(Path(path).read_text())
 rows = data['rows'] if isinstance(data, dict) else data
 return {int(r['index']): int(r['n']) for r in rows}


def load_arm(path, lengths):
 """{(task, step): (top1, top1_lp, ref, ref_lp)} for scored steps 0 < step < n."""
 out = {}
 with open(path) as f:
  for line in f:
   if not line.strip(): continue
   rid, step, _batch, ref, ref_lp, _ent, ids, lps = json.loads(line)
   task = int(str(rid).rsplit('-', 1)[1])
   if task not in lengths or not 0 < step < lengths[task]: continue
   out[(task, step)] = (ids[0], lps[0], ref, ref_lp)
 return out


def margin(x): return max(0.0, x[1] - x[3])
def disagrees(x): return x[0] != x[2]


def ceil8(v): return math.ceil(v * 8) / 8


def binom_greater(k, n):
 """P(X >= k), X ~ Binomial(n, 1/2)."""
 if n == 0: return 1.0
 return sum(math.comb(n, i) for i in range(k, n + 1)) / 2 ** n


def judge(base, cand, rate_margin=0.005, alpha=0.05, boot=2000, seed=20261118):
 keys = sorted(set(base) & set(cand))
 if not keys: raise ValueError('no paired steps between baseline and candidate')
 first = {}
 for k in keys:
  if disagrees(base[k]) and k[0] not in first: first[k[0]] = margin(base[k])
 delta = ceil8(max(first.values())) if first else 0.125
 thr = 2 * delta
 per_task = {}
 cand_events = []; base_events = 0
 for k in keys:
  b, c = base[k], cand[k]
  t = per_task.setdefault(k[0], [0, 0, 0]); t[0] += 1; t[1] += disagrees(b); t[2] += disagrees(c)
  if disagrees(b) and margin(b) > thr: base_events += 1
  if disagrees(c) and margin(c) > thr:
   cand_events.append(dict(task=k[0], step=k[1], margin=round(margin(c), 4), cand_top1=c[0], ref=c[2],
                           explained=disagrees(b)))
 n = len(keys); db = sum(t[1] for t in per_task.values()); dc = sum(t[2] for t in per_task.values())
 tasks = list(per_task.values()); rng = random.Random(seed); diffs = []
 for _ in range(boot):
  s = [tasks[rng.randrange(len(tasks))] for _ in tasks]; m = sum(x[0] for x in s)
  diffs.append((sum(x[2] for x in s) - sum(x[1] for x in s)) / m)
 diffs.sort(); lo = diffs[int(alpha * boot)]  # one-sided 95% lower bound
 unexplained = [e for e in cand_events if not e['explained']]
 p = binom_greater(len(unexplained), len(unexplained) + base_events)
 r1 = lo > rate_margin; r2 = len(unexplained) > base_events and p < alpha
 return dict(
  steps=n, tasks=len(per_task), delta_nats=delta, event_threshold_nats=thr,
  baseline=dict(disagree=db, rate=db / n, first_disagreement_tasks=len(first), events_above_threshold=base_events),
  candidate=dict(disagree=dc, rate=dc / n, events_above_threshold=len(cand_events), unexplained_events=len(unexplained)),
  R1_rate=dict(diff=(dc - db) / n, lower95=lo, margin=rate_margin, reject=r1),
  R2_events=dict(unexplained=len(unexplained), baseline=base_events, p_one_sided=p, reject=r2),
  verdict='reject' if (r1 or r2) else 'accept',
  unexplained_examples=sorted(unexplained, key=lambda e: -e['margin'])[:20],
  limits=['prefill-length explanation not checked; such events counted as unexplained (conservative)',
          'one forced pass per arm; R1 bootstrap resamples tasks, not engine launches'])


def main(argv=None):
 ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
 ap.add_argument('--baseline', required=True, type=Path, help='steps.jsonl of the original engine')
 ap.add_argument('--candidate', required=True, type=Path, action='append', help='steps.jsonl of a candidate arm (repeatable)')
 ap.add_argument('--lengths', required=True, type=Path)
 ap.add_argument('--out', required=True, type=Path)
 ap.add_argument('--rate-margin', type=float, default=0.005)
 ap.add_argument('--bootstrap', type=int, default=2000)
 a = ap.parse_args(argv)
 try:
  if a.out.exists(): raise ValueError(f'{a.out} exists; refusing to overwrite')
  lengths = load_lengths(a.lengths); base = load_arm(a.baseline, lengths)
  arms = {str(p): judge(base, load_arm(p, lengths), a.rate_margin, boot=a.bootstrap) for p in a.candidate}
  report = dict(kind='token_forcing_margin_rule', rule='SpecPilot margin events (TODO L17 point 1)',
                baseline=str(a.baseline), lengths=str(a.lengths), arms=arms)
  a.out.parent.mkdir(parents=True, exist_ok=True); a.out.write_text(json.dumps(report, indent=1) + '\n')
 except (OSError, ValueError, KeyError, IndexError, TypeError) as e:
  print(f'token_forcing.py: {e}', file=sys.stderr); return 1
 for name, r in arms.items():
  print(f"{name}: delta {r['delta_nats']} nats; rate {r['baseline']['rate']:.4%} -> {r['candidate']['rate']:.4%} "
        f"(lower95 diff {r['R1_rate']['lower95']:+.4%}); unexplained >2delta events {r['R2_events']['unexplained']} "
        f"vs baseline {r['R2_events']['baseline']} (p={r['R2_events']['p_one_sided']:.3g}); {r['verdict'].upper()}")
 return 2 if any(r['verdict'] == 'reject' for r in arms.values()) else 0


if __name__ == '__main__': sys.exit(main())
