"""S2: attribute nsys kernel time to CPU launch-thread NVTX batch ranges.

python3 bin/attribute.py --sqlite trace.sqlite --batch-log batch-log.jsonl --out $RUNS/<run>/S2
python3 bin/attribute.py --sqlite existing.sqlite --kernel-only --source <path-or-URL> --out $RUNS/<run>/S2
Exit 0: NVTX time coverage >=95% (or kernel-only output written); exit 2: insufficient coverage (outputs retained);
exit 1: invalid input or existing output. Uses only the Python standard library.
"""
import argparse
import bisect
import collections
import csv
import hashlib
import json
import math
import re
import sqlite3
import sys
from pathlib import Path

TAG = re.compile(r'^(?:OB:)?([A-Z][A-Z0-9_]*):(\d+):ext(\d+):ctx(\d+)$')
RULES = [
 ('nccl/allreduce', r'nccl|allreduce|all_reduce|cross_device|custom_ar'),
 ('attn-full(flashinfer)', r'flashinfer|batchprefill|batchdecode|prefill_with_kv|decode_with_kv|paged'),
 ('gdn/linear-attn', r'chunk_|fused_recurrent|gated_delta|delta_rule|l2norm|solve_tril|recompute_w_u|fwd_kernel_o|causal_conv|conv1d|mamba|ssm'),
 ('gemm-fp4', r'fp4|e2m1'),
 ('gemm-fp8', r'fp8|e4m3|skinny'),
 ('gemm-other', r'gemm|gemv|cutlass|cublas|matmul|sm90|sm100|sm120|xmma|ampere|turing'),
 ('sampling', r'sampl|topk|top_k|argmax'),
 ('norm/act/rope/elementwise', r'norm|silu|gelu|act|rope|rotary|elementwise|vectorized|add|mul|copy|cast|reduce|softmax|index|gather|scatter|fill|cat|arange'),
]
PATTERNS = [(name, re.compile(pattern, re.I)) for name, pattern in RULES]
KERNEL_COLUMNS = ['start', 'end', 'deviceId', 'shortName', 'correlationId', 'globalPid',
                  'gridX', 'gridY', 'gridZ', 'blockX', 'blockY', 'blockZ']
CSV_FIELDS = ['name', 'category', 'grid_x', 'grid_y', 'grid_z', 'block_x', 'block_y',
              'block_z', 'batch_type', 'bs', 'count', 'total_ms', 'mean_us', 'pct_all_gpu']
KERNEL_ONLY_BATCH = 'ALL(kernel-only)'


def sha(path):
 h = hashlib.sha256()
 with Path(path).open('rb') as f:
  for block in iter(lambda: f.read(1024 * 1024), b''): h.update(block)
 return h.hexdigest()


def category(name):
 return next((name_ for name_, pattern in PATTERNS if pattern.search(name)), 'other')


def batch_type(tag):
 mode, bs, ext, ctx = tag
 context = '<32K' if ctx < 32000 else '32-128K' if ctx < 128000 else '>=128K'
 if mode.startswith('DECODE'): return f'DECODE ctx{context}'
 extend = '<1K' if ext < 1024 else '1-4K' if ext <= 4096 else '>4K'
 return f'{mode} ext{extend} ctx{context}'


def columns(db, table, required):
 found = {r[1] for r in db.execute(f'PRAGMA table_info("{table}")')}
 missing = set(required) - found
 if missing: raise ValueError(f'{table}: missing columns {", ".join(sorted(missing))}')
 return found


class Ranges:
 def __init__(self, rows):
  self.rows = sorted(rows)
  self.starts = [r[0] for r in self.rows]
  self.max_ends = []
  end = -1
  for row in self.rows:
   end = max(end, row[1]); self.max_ends.append(end)

 def at(self, timestamp):
  i = bisect.bisect_right(self.starts, timestamp) - 1
  matches = []
  while i >= 0 and self.max_ends[i] > timestamp:
   start, end, tag = self.rows[i]
   if start <= timestamp < end: matches.append((start, end, tag))
   i -= 1
  if not matches: return None, 'outside_batch'
  # Nested batch ranges use the innermost tag; crossing ranges are ambiguous.
  chosen = max(matches, key=lambda r: (r[0], -r[1]))
  if any(r[0] > chosen[0] or r[1] < chosen[1] or
         (r[:2] == chosen[:2] and r[2] != chosen[2]) for r in matches):
   return None, 'ambiguous_batch'
  return chosen[2], None


def load_ranges(db, names):
 found = columns(db, 'NVTX_EVENTS', ['start', 'end', 'globalTid'])
 if not {'text', 'textId'} & found: raise ValueError('NVTX_EVENTS needs text or textId')
 text = 'text' if 'text' in found else 'NULL'
 text_id = 'textId' if 'textId' in found else 'NULL'
 ranges = collections.defaultdict(list)
 invalid = 0
 for start, end, tid, inline, sid in db.execute(
   f'SELECT start,end,globalTid,{text},{text_id} FROM NVTX_EVENTS'):
  label = inline or names.get(sid, '')
  match = TAG.fullmatch(label)
  if not match:
   if label.startswith('OB:'): invalid += 1
   continue
  if tid is None or start is None or end is None or end <= start:
   invalid += 1; continue
  mode, bs, ext, ctx = match.groups()
  if int(bs) == 0: invalid += 1; continue
  ranges[tid].append((start, end, (mode, int(bs), int(ext), int(ctx))))
 return {tid: Ranges(rows) for tid, rows in ranges.items()}, invalid


def batch_log(path):
 counts = collections.Counter(); decode = collections.Counter()
 previous = None; first = None; last = None
 with Path(path).open() as f:
  for line_no, line in enumerate(f, 1):
   if not line.strip(): continue
   try:
    row = json.loads(line)
    if not isinstance(row, list) or len(row) != 6: raise ValueError('expected six-element array')
    timestamp, mode, bs, ext, ctx, total_ctx = row
    if type(timestamp) not in (int, float) or not math.isfinite(timestamp): raise ValueError('invalid timestamp')
    if not isinstance(mode, str) or not re.fullmatch('[A-Z][A-Z0-9_]*', mode): raise ValueError('invalid mode')
    if any(type(v) is not int or v < 0 for v in (bs, ext, ctx, total_ctx)) or bs == 0: raise ValueError('invalid batch dimensions')
    if previous is not None and timestamp < previous: raise ValueError('timestamps out of order')
   except (ValueError, TypeError) as e:
    raise ValueError(f'{path}:{line_no}: {e}') from e
   previous = timestamp
   if first is None: first = timestamp
   last = timestamp
   counts[mode] += 1
   if mode.startswith('DECODE'): decode[bs] += 1
 if not counts: raise ValueError('batch log has no records')
 n = sum(decode.values())
 return dict(records=sum(counts.values()), by_mode=dict(sorted(counts.items())),
             observed_span_s=last-first,
             decode_by_bs={str(k): dict(count=v, pct_decode_batches=100*v/n) for k, v in sorted(decode.items())},
             note='Separate replay: counts only, not GPU duration. Buffered logger may omit its final partial buffer.')


def analyze(path, log_path, device=0, pid=None, kernel_only=False, source=None, *, on_sample=None):
 log = batch_log(log_path) if log_path else None
 path = Path(path).resolve()
 if not path.is_file(): raise ValueError(f'trace does not exist: {path}')
 db = sqlite3.connect(path.as_uri() + '?mode=ro', uri=True)
 try:
  columns(db, 'StringIds', ['id', 'value'])
  names = dict(db.execute('SELECT id,value FROM StringIds'))
  if kernel_only: ranges, invalid_ranges = {}, 0
  else: ranges, invalid_ranges = load_ranges(db, names)
  launches = collections.defaultdict(list)
  if not kernel_only:
   columns(db, 'CUPTI_ACTIVITY_KIND_RUNTIME', ['start', 'correlationId', 'globalTid'])
   for start, cid, tid in db.execute('SELECT start,correlationId,globalTid FROM CUPTI_ACTIVITY_KIND_RUNTIME'):
    if start is not None and tid is not None and cid is not None:
     if pid is None or tid >> 24 == pid: launches[(tid >> 24, cid)].append((start, tid))
  for key, rows in launches.items():
   rows.sort(); launches[key] = ([r[0] for r in rows], rows)
  kernel_schema = columns(db, 'CUPTI_ACTIVITY_KIND_KERNEL', KERNEL_COLUMNS)
  full_name = 'demangledName' if 'demangledName' in kernel_schema else 'NULL'
  instances = collections.defaultdict(lambda: [0, 0])
  uncovered = collections.defaultdict(lambda: [0, 0])
  total_ns = covered_ns = total_count = covered_count = 0
  query = 'SELECT ' + ','.join(KERNEL_COLUMNS) + ',' + full_name + ' FROM CUPTI_ACTIVITY_KIND_KERNEL WHERE deviceId=?'
  params = [device]
  if pid is not None: query += ' AND (globalPid >> 24)=?'; params.append(pid)
  for start, end, dev, sid, cid, global_pid, *shape in db.execute(query, params):
   if start is None or end is None or end < start: raise ValueError('invalid kernel timestamps')
   duration = end-start
   total_ns += duration; total_count += 1
   name = names.get(shape.pop()) or names.get(sid, f'<StringId:{sid}>')
   tag = None; reason = 'missing_launch'
   entry = launches.get((global_pid >> 24, cid)) if global_pid is not None and not kernel_only else None
   if entry:
    starts, rows = entry
    index = bisect.bisect_right(starts, start)-1
    if index >= 0:
     timestamp, tid = rows[index]
     lo = bisect.bisect_left(starts, timestamp)
     if len({r[1] for r in rows[lo:index+1]}) != 1: reason = 'ambiguous_launch'
     elif tid not in ranges: reason = 'no_batch_on_launch_thread'
     else: tag, reason = ranges[tid].at(timestamp)
   if tag:
    covered_ns += duration; covered_count += 1
    batch, bs = batch_type(tag), tag[1]
   elif kernel_only:
    batch, bs = KERNEL_ONLY_BATCH, None
   else:
    batch, bs = 'UNATTRIBUTED', None
    uncovered[reason][0] += 1; uncovered[reason][1] += duration
   key = (name, *shape, batch, bs)
   # 新增：可选地记录已归属的单次调用，保持 S2 默认统计与输出不变。
   if tag and on_sample is not None: on_sample(key, duration, tag[3])
   instances[key][0] += 1; instances[key][1] += duration
 finally:
  db.close()
 if not total_count or not total_ns: raise ValueError('no positive kernel time for selected device/process')
 by_batch = {}; by_category = collections.defaultdict(int); decode = collections.defaultdict(int)
 rows = []
 for key, (count, ns) in sorted(instances.items(), key=lambda item: (-item[1][1], repr(item[0]))):
  name, gx, gy, gz, bx, by, bz, batch, bs = key
  cat = category(name)
  rows.append(dict(zip(CSV_FIELDS, [name, cat, gx, gy, gz, bx, by, bz, batch, bs,
                                   count, ns/1e6, ns/count/1e3, 100*ns/total_ns])))
  record = by_batch.setdefault(batch, dict(ns=0, count=0, cats=collections.defaultdict(int)))
  record['ns'] += ns; record['count'] += count; record['cats'][cat] += ns
  by_category[cat] += ns
  if batch.startswith('DECODE'): decode[bs] += ns
 batches = {}
 for batch, r in sorted(by_batch.items(), key=lambda item: -item[1]['ns']):
  batches[batch] = dict(ms=r['ns']/1e6, pct=100*r['ns']/total_ns, count=r['count'],
                       cats={k: v/1e6 for k, v in sorted(r['cats'].items(), key=lambda item: -item[1])})
 coverage = 100*covered_ns/total_ns
 decode_ns = sum(decode.values())
 warnings = ['Kernel categories are name heuristics; inspect kernels.csv before selecting candidates.',
             'Time is summed kernel duration, not wall time or critical-path time; concurrent kernels overlap.']
 if kernel_only:
  warnings.append('Kernel-only mode: no batch attribution; batch type, decode batch size and NVTX coverage are '
                  'unavailable. Small-M problems hidden by M=1 averaging may be missed (LESSONS 1).')
 if invalid_ranges: warnings.append(f'{invalid_ranges} malformed or unclosed batch ranges were excluded.')
 if coverage < 95 and not kernel_only: warnings.append('NVTX coverage below 95%; S2 coverage criterion not met.')
 out = dict(schema_version=1, device=device, pid=pid,
            mode='kernel_only' if kernel_only else 'nvtx_batch', source=source,
            inputs={str(Path(p).resolve()): sha(p) for p in (path, log_path) if p},
            script_sha256=sha(__file__), category_rules=RULES,
            total_gpu_ms=total_ns/1e6, attributed_gpu_ms=covered_ns/1e6,
            total_kernel_count=total_count, attributed_kernel_count=covered_count,
            coverage_pct=None if kernel_only else coverage,
            coverage_pass=False if kernel_only else coverage >= 95,
            coverage_threshold_pct=95,
            unattributed={k: dict(count=v[0], ms=v[1]/1e6) for k, v in sorted(uncovered.items())},
            invalid_batch_ranges=invalid_ranges, by_batch=batches,
            by_category={k: dict(ms=v/1e6, pct=100*v/total_ns) for k, v in sorted(by_category.items(), key=lambda item: -item[1])},
            decode_by_bs={str(k): dict(ms=v/1e6, pct_decode_gpu=100*v/decode_ns, pct_all_gpu=100*v/total_ns)
                          for k, v in sorted(decode.items())},
            batch_log=log, warnings=warnings)
 return out, rows


def main(argv=None):
 p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
 p.add_argument('--sqlite', required=True, type=Path)
 p.add_argument('--batch-log', type=Path, help='host batch log; required unless --kernel-only')
 p.add_argument('--kernel-only', action='store_true',
                help='existing profile without OB: NVTX batch markers: rank kernels only, no batch attribution')
 p.add_argument('--source', help='where an existing profile came from (path/URL, capture config); recorded in breakdown.json')
 p.add_argument('--out', required=True, type=Path, help='S2 output directory; existing result files are never overwritten')
 p.add_argument('--device', type=int, default=0)
 p.add_argument('--pid', type=int, help='optional OS process ID filter (not encoded globalPid)')
 a = p.parse_args(argv)
 if not a.kernel_only and not a.batch_log: p.error('--batch-log is required unless --kernel-only')
 try:
  for filename in ('breakdown.json', 'kernels.csv'):
   if (a.out/filename).exists(): raise ValueError(f'output exists: {a.out/filename}; use a new directory')
  out, rows = analyze(a.sqlite, a.batch_log, a.device, a.pid, a.kernel_only, a.source)
  a.out.mkdir(parents=True, exist_ok=True)
  with (a.out/'kernels.csv').open('x', newline='') as f:
   writer = csv.DictWriter(f, fieldnames=CSV_FIELDS); writer.writeheader(); writer.writerows(rows)
  with (a.out/'breakdown.json').open('x') as f:
   json.dump(out, f, ensure_ascii=False, indent=1); f.write('\n')
 except (OSError, ValueError, sqlite3.Error) as e:
  print(f'attribute.py: {e}', file=sys.stderr); return 1
 if a.kernel_only:
  print(f"device {a.device}: {out['total_gpu_ms']:.3f} kernel-ms, kernel-only (no batch attribution); outputs: {a.out}")
  return 0
 print(f"device {a.device}: {out['total_gpu_ms']:.3f} kernel-ms, NVTX coverage {out['coverage_pct']:.2f}%")
 print(f"coverage: {'pass' if out['coverage_pass'] else 'fail'}; outputs: {a.out}")
 return 0 if out['coverage_pass'] else 2


if __name__ == '__main__':
 sys.exit(main())
