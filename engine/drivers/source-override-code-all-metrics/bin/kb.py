#!/usr/bin/env python3
"""Knowledge base of inference optimizations (kb/SPEC.md).

  new      <id>                         create kb/pending/<id>/ from kb/template/
  validate [PKG ...] [--strict] [--tree SRC]
                                        validate packages (default: everything in kb/pending/); with --tree, also
                                        apply every `patch` item to its pre-image from that git source tree and check
                                        the result reproduces the post-image blob exactly (L17 point 8)
  accept   <id> --reviewer NAME         after review: move pending/<id> -> entries/<id>, append kb/index.jsonl
  search   [--op S] [--kernel S] [--m N] [--arch S] [--dtype S] [--status S] [--category S]
           [--phase S] [--text S] [--pending] [--json]
  index    --check                      every entry has exactly one index line with matching package_sha256
  lookup   --kernels S2/kernels.csv --site <run>/site.json --out S3/kb-lookup.json [--model-arch X ...]
           [--arch sm120] [--min-pct 1]
                                        S3: search the knowledge base for every kernel >= min-pct of GPU time,
                                        and mark each hit against the run's environment (constraints vs tested)
                                        plus every memory / kv_pool entry (memory_entries, GATES 2026-11-27)
  search   ... [--site <run>/site.json]  also mark each hit against that environment

Methods (kb/METHOD_SPEC.md): how to find an optimization direction, or how to measure and accept one.
  method-new <id>                       create kb/pending/<id>/ (method.json + METHOD.md) from kb/template/
  accept   <id> --reviewer NAME         also accepts a method: pending/<id> -> methods/<id> (status proposed)
  promote  <id> --to validated|adopted|retired --reviewer NAME --reason TEXT [--adopted-in WHERE]
                                        reviewer changes an accepted method's status; appends kb/methods-index.jsonl
  amend    <id> --reviewer NAME --reason TEXT
                                        reviewer accepts an edit of an accepted method (e.g. new evidence) after review;
                                        status cannot change here (use promote); appends kb/methods-index.jsonl
  methods  --stage S3 [--site <run>/site.json] [--model-arch X ...] [--pending] [--out S3/methods.json] [--json]
                                        list the non-retired methods for a stage, marked against the run's
                                        environment; S3 must answer every row (executed + result, or skipped + reason)

Closed directions (kb/CLOSED_SPEC.md): directions measured and dropped, with the numbers and when to reopen.
  closed-new <id>                       create kb/pending/<id>/ (closed.json + CLOSED.md + evidence/) from kb/template/
  accept   <id> --reviewer NAME         also accepts a closed direction: pending/<id> -> closed/<id>, appends kb/closed-index.jsonl
  reopen   <id> --reviewer NAME --reason TEXT
                                        reviewer marks an accepted closed direction reopened; appends kb/closed-index.jsonl
  amend    <id> ...                     also records a reviewed edit of an accepted closed direction
  closed   --kernels S2/kernels.csv --site <run>/site.json --out S3/closed.json [--model-arch X ...] [--min-pct 1]
                                        S3: list the closed directions relevant to this run (kernel family match, or no
                                        kernels = always); S3 answers each: avoided + reason, or reopened + reason + candidates.
                                        A soft constraint: nothing is blocked, reopening only needs a stated reason
The knowledge base defaults to <repo>/kb; --kb or $PERF_AGENT_KB overrides it (tests use a temp dir).
"""
import argparse
import collections
import csv
import datetime
import hashlib
import os
import json
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

PKG = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(PKG / 'kb' / 'tools'))
import kb_validate  # noqa: E402

GPU_ARCH = {'RTX 5090': 'sm120', 'RTX 5080': 'sm120', 'RTX PRO 6000': 'sm120', 'B200': 'sm100', 'GB200': 'sm100',
            'H100': 'sm90', 'H200': 'sm90', 'H20': 'sm90', 'L40S': 'sm89', 'RTX 4090': 'sm89', 'A100': 'sm80'}
QUANT_ARG = {'modelopt_fp4': 'nvfp4_block16', 'mxfp4': 'mxfp4', 'w8a8_int8': 'w8a8_int8',
             'awq': 'int4_awq', 'gptq': 'int4_gptq'}
QUANT_STACK = {'NVFP4': 'nvfp4_block16', 'MXFP4': 'mxfp4'}
WEIGHT_DTYPE = {'nvfp4_block16': 'nvfp4', 'mxfp4': 'mxfp4', 'fp8_block128': 'fp8_e4m3', 'fp8_per_tensor': 'fp8_e4m3',
                'fp8_per_channel': 'fp8_e4m3', 'w8a8_int8': 'int8', 'int4_awq': 'int4', 'int4_gptq': 'int4'}
VERDICT = {'not_applicable': '不适用：违反条目的硬性前提',
           'constraints_unknown': '前提未知：条目没有记录硬性前提，或本 run 缺少要核对的信息',
           'untested_env': '未在此环境测过：满足硬性前提，但和条目测过的环境不同，数字不能直接用',
           'same_env': '同环境：满足硬性前提，且和条目测过的环境一致'}
ID_RE = re.compile(r'^[0-9]{8}-[a-z0-9]+(-[a-z0-9]+)*$')


def die(msg):
    print(f'错误：{msg}', file=sys.stderr)
    sys.exit(1)


def default_kb():
    env = os.environ.get('PERF_AGENT_KB')
    return Path(env).resolve() if env else PKG / 'kb'


def kb_dir(a):
    return Path(a.kb).resolve() if a.kb else default_kb()


def load_entries(kb, pending=True):
    """[(where, path, entry)] for every readable package in entries/ (and pending/)."""
    out = []
    for where in ('entries', 'pending') if pending else ('entries',):
        d = kb / where
        if not d.exists():
            continue
        for p in sorted(x for x in d.iterdir() if not x.name.startswith('.') and (x / 'entry.json').is_file()):
            try:
                out.append((where, p, json.loads((p / 'entry.json').read_text())))
            except ValueError:
                continue
    return out


def known_ids(kb=None):
    """Case ids that exist in entries/ or pending/ (directory names; method packages excluded)."""
    kb = kb or default_kb()
    return {p.name for where in ('entries', 'pending') if (kb / where).exists()
            for p in (kb / where).iterdir()
            if p.is_dir() and not p.name.startswith('.') and not (p / 'method.json').is_file()
            and not (p / 'closed.json').is_file()}


# --- methods ----------------------------------------------------------------------------------
METHOD_INDEX = 'methods-index.jsonl'
STAGES = ('S2', 'S3', 'S4', 'S5', 'S6')
PROMOTE_FROM = {'validated': {'proposed'}, 'adopted': {'validated'}, 'retired': {'proposed', 'validated', 'adopted'}}
ROLES = ('found', 'missed', 'false_positive')


def is_method(pkg):
    return (Path(pkg) / 'method.json').is_file()


def load_methods(kb, pending=False):
    """[(where, path, method)] for accepted methods (kb/methods/) and, with pending=True, kb/pending/."""
    out = []
    for where in ('methods', 'pending') if pending else ('methods',):
        d = kb / where
        if not d.exists():
            continue
        for p in sorted(x for x in d.iterdir() if not x.name.startswith('.') and is_method(x)):
            try:
                out.append((where, p, json.loads((p / 'method.json').read_text())))
            except ValueError:
                continue
    return out


def known_method_ids(kb=None):
    kb = kb or default_kb()
    return {p.name for _, p, _ in load_methods(kb, pending=True)}


def cross_ref_errors(kb, doc):
    """References that only the knowledge base can check: method evidence -> cases, case discovered_by -> methods."""
    errs = []
    if not isinstance(doc, dict):
        return errs
    if doc.get('kind') == 'closed':
        everything = known_ids(kb) | known_method_ids(kb) | known_closed_ids(kb)
        for i, r in enumerate(doc.get('related', [])):
            if r not in everything:
                errs.append(f'related[{i}] {r} 不在知识库里')
        return errs
    if doc.get('kind') == 'method':
        cases, methods = known_ids(kb), known_method_ids(kb)
        for i, ev in enumerate(doc.get('evidence', [])):
            if isinstance(ev, dict) and ev.get('case_id') and ev['case_id'] not in cases:
                errs.append(f'evidence[{i}].case_id {ev["case_id"]} 不在知识库里（kb/entries 或 kb/pending）')
        for i, r in enumerate(doc.get('related', [])):
            if r not in cases | methods:
                errs.append(f'related[{i}] {r} 不在知识库里')
    else:
        methods = known_method_ids(kb)
        for i, mid in enumerate(doc.get('discovered_by') or []):
            if mid not in methods:
                errs.append(f'discovered_by[{i}] {mid} 不是知识库里的方法（kb/methods 或 kb/pending）')
    return errs


def method_stats(kb, methods):
    """Per method: found / missed / false_positive, each counted once per case (or report). Accepted cases'
    discovered_by also counts as found, so the numbers are derived, never typed in by hand."""
    seen = {m['id']: {r: set() for r in ROLES} for _, _, m in methods}
    for _, _, m in methods:
        for ev in m.get('evidence', []):
            if ev.get('role') in ROLES:
                seen[m['id']][ev['role']].add(ev.get('case_id') or ev.get('report'))
    for _, _, e in load_entries(kb, pending=False):
        for mid in e.get('discovered_by') or []:
            if mid in seen:
                seen[mid]['found'].add(e.get('id'))
    return {mid: {r: len(v) for r, v in roles.items()} for mid, roles in seen.items()}


def method_rows(kb, stage, env=None, pending=False):
    """Rows of `kb.py methods`: every non-retired method for the stage. Rows violating applies_when stay in
    the list with a pre-filled skip, because the condition itself may be wrong."""
    methods = [x for x in load_methods(kb, pending) if x[2].get('status') != 'retired' and stage in x[2].get('stages', [])]
    stats = method_stats(kb, methods)
    rows = []
    for where, p, m in methods:
        aw = m.get('applies_when') or {}
        if env is None:
            ap = dict(verdict=None, violations=[], unverifiable=[], reason=aw.get('reason'))
        else:
            v, u = kb_validate.check_constraints(aw, env)
            ap = dict(verdict='not_applicable' if v else 'unverifiable' if u else 'applies',
                      violations=v, unverifiable=u, reason=aw.get('reason'))
        response = None
        if ap['verdict'] == 'not_applicable':
            response = dict(action='skipped', reason='不适用：' + '；'.join(ap['violations']) +
                            '（工具按适用条件自动填写；条件写错时改成执行）')
        rows.append(dict(id=m['id'], where=where, title=m.get('title'), status=m.get('status'), stages=m.get('stages'),
                         phase=m.get('phase', []), produces=m.get('produces'), stats=stats[m['id']],
                         adopted_in=m.get('adopted_in'), applicability=ap,
                         method=str(p / 'METHOD.md'), response=response))
    return rows


def index_sha256(kb):
    p = kb / 'index.jsonl'
    return hashlib.sha256(p.read_bytes()).hexdigest() if p.exists() else None


def kernel_shares(kernels_csv):
    """Kernel name -> % of all GPU time, summed over batch types and launch shapes."""
    share = collections.defaultdict(float)
    with open(kernels_csv, newline='') as f:
        for row in csv.DictReader(f):
            share[row['name']] += float(row['pct_all_gpu'])
    return dict(share)


# --- kernel names ---------------------------------------------------------------------------
# Kernel names come as full demangled names (S2 attribute.py), nsys short names (possibly truncated as
# "<prefix>_<n>..."), or torch-profiler names. Matching works on a kernel *family*: namespace, base name
# without tile/stage suffixes, and -- for generic wrappers such as cutlass::device_kernel -- the kernel
# type found in the template arguments. Numeric template arguments (shapes, tiles, flags) are ignored.
WRAPPERS = {'device_kernel', 'kernel', 'kernel2', 'kernel_entry'}
PRIMITIVE = re.compile(r'^(?:\(\w[\w ]*\))?-?\d|^(?:unsigned |signed |const )*(?:int|long|short|char|bool|float|double|'
                       r'void|size_t|__nv_bfloat16|__half|half|t\d+)\b')
TILE = re.compile(r'^\d+(?:x\d+)+$')
SUFFIX = re.compile(r'^align\d+$')
TRUNC = re.compile(r'(?:_\d+)?\.\.\.$')


def _kname(name):
    return TRUNC.sub('', str(name).strip().lower())


def _top(s):
    """(base, template_args) of a C++ name: text before the first top-level '<' or '(', and the
    top-level comma-separated items of the first <...>."""
    depth, base_end, args, cur, start = 0, None, [], '', None
    for i, ch in enumerate(s):
        if ch in '<([':
            if depth == 0 and base_end is None:
                base_end = i
                if ch != '<':
                    break
                start = i
                depth += 1
                continue
            depth += 1
        elif ch in '>)]':
            depth -= 1
            if depth == 0 and start is not None:
                args.append(cur.strip())
                break
        elif ch == ',' and depth == 1 and start is not None:
            args.append(cur.strip())
            cur = ''
            continue
        if start is not None:
            cur += ch
    return (s if base_end is None else s[:base_end]).strip(), [a for a in args if a]


def _flat(base):
    """Drop tile shapes (64x32x64), stage/alignment suffixes and numbers after the first tile."""
    out, seen_tile = [], False
    for tok in base.split('_'):
        if TILE.match(tok):
            seen_tile = True
            continue
        if SUFFIX.match(tok) or (seen_tile and tok.isdigit()):
            continue
        out.append(tok)
    return '_'.join(out).strip('_')


def kernel_family(name):
    """dict(ns, base, inner, truncated, raw_base) for a kernel name; all lowercase."""
    s = str(name).strip()
    truncated = bool(TRUNC.search(s))
    s = TRUNC.sub('', s)
    s = re.sub(r'^void\s+', '', s)
    if s.startswith('std::enable_if<'):
        _, rest = s.split('>::type', 1) if '>::type' in s else ('', s)
        s = rest.strip()
    s = s.split('_object_at_')[0]                       # CuTe DSL names carry argument layouts after this
    base_q, targs = _top(s)
    parts = [p for p in base_q.split('::') if p]
    raw = parts[-1].lower() if parts else ''
    ns = '::'.join(parts[:-1]).lower()
    inner = ''
    if raw in WRAPPERS and targs and not PRIMITIVE.match(targs[0].lower()):
        f0 = kernel_family(targs[0])
        inner = '::'.join(x for x in (f0['ns'], f0['base']) if x)
        m = (re.search(r'\b(Mainloop\w+)', s) or
             re.search(r'([A-Za-z_]\w*(?:::[A-Za-z_]\w*)*)<[^<>]*>::CollectiveMainloop', s))
        if m:
            inner += '/' + m.group(1).lower()
    return dict(ns=ns, base=_flat(raw), inner=inner, truncated=truncated, raw_base=raw)


def family_key(name):
    f = kernel_family(name)
    key = '::'.join(x for x in (f['ns'], f['base']) if x)
    return key + (f'<{f["inner"]}>' if f['inner'] else '') + ('…' if f['truncated'] else '')


def kernel_match(a, b):
    """How two kernel names match: 'exact', 'prefix' (a truncated nsys name), 'family' (same family,
    shapes/tiles ignored), 'generic' (only a generic wrapper name such as device_kernel agrees, so the
    real kernel cannot be told apart), or None."""
    if not str(a).strip() or not str(b).strip():
        return None
    if _kname(a) == _kname(b):
        return 'exact'
    fa, fb = kernel_family(a), kernel_family(b)
    if fa['truncated'] or fb['truncated']:
        short, other = (fa, fb) if fa['truncated'] and (not fb['truncated'] or len(fa['raw_base']) <= len(fb['raw_base'])) else (fb, fa)
        if short['ns'] and other['ns'] and short['ns'] != other['ns']:
            return None
        if len(short['raw_base']) >= 16 and other['raw_base'].startswith(short['raw_base']):
            return 'prefix'
        # the cut may fall inside a tile token (nvjet_..._128x64x6_5...): drop the last token, then tiles
        head = _flat('_'.join(short['raw_base'].split('_')[:-1]))
        return 'prefix' if len(head) >= 16 and other['base'].startswith(head) else None
    if not fa['base'] or fa['base'] != fb['base']:
        # a distinctive bare identifier (>=24 chars, e.g. a mainloop type) named inside a full demangled name
        short, long_ = sorted((_kname(a), _kname(b)), key=len)
        if len(short) >= 24 and re.fullmatch(r'[a-z_]\w*', short) and re.search(rf'(?<!\w){re.escape(short)}(?!\w)', long_):
            return 'family'
        return None
    if fa['ns'] and fb['ns'] and fa['ns'] != fb['ns']:
        return None
    if fa['raw_base'] in WRAPPERS:
        if fa['inner'] and fb['inner']:
            return 'family' if fa['inner'] == fb['inner'] else None
        if not fa['inner'] and not fb['inner'] and fa['ns'] and fa['ns'] == fb['ns']:
            return 'family'
        return 'generic'
    return 'family'


def same_kernel(a, b):
    """True unless the names only share a generic wrapper name (see kernel_match)."""
    return kernel_match(a, b) in ('exact', 'prefix', 'family')


def arg_value(args, name):
    for i, x in enumerate(args):
        if x == name and i + 1 < len(args):
            return args[i + 1]
        if isinstance(x, str) and x.startswith(name + '='):
            return x.split('=', 1)[1]
    return None


def run_env(site, model_arch=None):
    """A run's environment from its site.json, keyed like entry constraints; None = cannot tell."""
    args = [str(x) for x in site.get('server', {}).get('args', [])]
    stack = site.get('stack', {})
    kv = arg_value(args, '--kv-cache-dtype')
    q = arg_value(args, '--quantization')
    quant = QUANT_ARG.get(q) if q else QUANT_STACK.get(str(stack.get('model', {}).get('quant', '')).upper())
    feats = set()
    if '--disable-cuda-graph' not in args:
        feats.add('cuda_graph')
    if '--disable-radix-cache' not in args:
        feats.add('radix_cache')
    if '--enable-hierarchical-cache' in args:
        feats.add('hierarchical_cache')
    if arg_value(args, '--chunked-prefill-size') != '-1':
        feats.add('chunked_prefill')
    if '--enable-dp-attention' in args:
        feats.add('dp_attention')
    algo = arg_value(args, '--speculative-algorithm')
    if algo:
        feats |= {'spec_decode', f'spec_decode:{algo.lower()}'}
    for flag, name in (('--tp-size', 'tp'), ('--tp', 'tp'), ('--ep-size', 'ep')):
        v = arg_value(args, flag)
        if v and v.isdigit() and int(v) > 1:
            feats.add(name)
    arch_list = model_arch or stack.get('model', {}).get('arch')
    return dict(arch=GPU_ARCH.get(stack.get('gpu', {}).get('model', '')), input_dtype=None,
                weight_dtype=WEIGHT_DTYPE.get(quant), kv_dtype=None if kv in (None, 'auto') else kv,
                quant=quant, features=feats, model_arch=set(arch_list) if arch_list else None)


def env_json(env):
    return {k: sorted(v) if isinstance(v, set) else v for k, v in env.items()}


def applicability(entry, env):
    """Compare an entry with a run environment: hard constraints first, then the tested environment."""
    c = entry.get('constraints')
    mine = kb_validate.entry_env(entry)
    diffs = []
    for dim, v in env.items():
        w = mine.get(dim)
        if v is None or w is None or v == w:
            continue
        diffs.append(f'{dim}: 条目 {sorted(w) if isinstance(w, set) else w}，本 run {sorted(v) if isinstance(v, set) else v}')
    if not isinstance(c, dict):
        violations, unverifiable, verdict = [], [], 'constraints_unknown'
    else:
        violations, unverifiable = kb_validate.check_constraints(c, env)
        empty = not c.get('requires') and not c.get('excludes')
        if violations:
            verdict = 'not_applicable'
        elif unverifiable or (empty and entry.get('unknown', {}).get('constraints')):
            verdict = 'constraints_unknown'
        else:
            verdict = 'untested_env' if diffs else 'same_env'
    return dict(verdict=verdict, label=VERDICT[verdict], violations=violations, unverifiable=unverifiable,
                differences=diffs, reason=c.get('reason') if isinstance(c, dict) else None)


def kernel_hits(name, entries, arch=None, env=None):
    hits = []
    for where, p, e in entries:
        levels = [kernel_match(name, k) for k in e.get('target', {}).get('kernels', [])]
        level = next((x for x in ('exact', 'prefix', 'family', 'generic') if x in levels), None)
        if level:
            t = e['target']
            hit = dict(id=e['id'], where=where, match=level, title=e.get('title'), status=e.get('status'),
                       category=e.get('category'), evidence_level=e.get('evidence_level'),
                       arch=e.get('hardware', {}).get('arch'), m_ranges=t.get('m_ranges'),
                       phase=t.get('phase'),
                       arch_matches=None if arch is None else e.get('hardware', {}).get('arch') == arch)
            if env is not None:
                hit['applicability'] = applicability(e, env)
            hit['package_sha256'] = kb_validate.package_sha256(p)
            hits.append(hit)
    return hits


MEMORY_TAGS = {'memory', 'kv_pool'}


def memory_rows(entries, env):
    """GATES revision 2026-11-27: entries that save memory or enlarge the KV pool (tags memory / kv_pool). Their gain is not
    kernel time, so S3 reviews them whether or not their kernels are hot; each row needs a conclusion."""
    rows = []
    for where, p, e in entries:
        if not MEMORY_TAGS & set(e.get('tags') or []):
            continue
        rows.append(dict(id=e['id'], where=where, title=e.get('title'), category=e.get('category'), tags=e.get('tags'),
                         switch=e.get('switch'), package_sha256=kb_validate.package_sha256(p),
                         applicability=applicability(e, env), conclusion=None))
    return rows


def read_index(kb):
    p = kb / 'index.jsonl'
    if not p.exists():
        return []
    return [json.loads(line) for line in p.read_text().splitlines() if line.strip()]


def cmd_new(a):
    kb = kb_dir(a)
    if not ID_RE.match(a.id):
        die('id 格式应为 YYYYMMDD-作者-简称，只用小写字母、数字和连字符')
    for sub in ('pending', 'entries'):
        if (kb / sub / a.id).exists():
            die(f'{kb / sub / a.id} 已存在')
    dest = kb / 'pending' / a.id
    dest.mkdir(parents=True)
    for d in ('code', 'bench'):
        (dest / d).mkdir()
    d = a.id[:8]
    entry = (kb / 'template' / 'entry.json').read_text()
    entry = entry.replace('<id>', a.id).replace('<待填写：YYYY-MM-DD>', f'{d[:4]}-{d[4:6]}-{d[6:]}')
    (dest / 'entry.json').write_text(entry)
    shutil.copy(kb / 'template' / 'KNOWLEDGE.md', dest / 'KNOWLEDGE.md')
    print(dest)


def cmd_method_new(a):
    kb = kb_dir(a)
    if not ID_RE.match(a.id):
        die('id 格式应为 YYYYMMDD-作者-简称，只用小写字母、数字和连字符')
    for sub in ('pending', 'entries', 'methods', 'closed'):
        if (kb / sub / a.id).exists():
            die(f'{kb / sub / a.id} 已存在')
    dest = kb / 'pending' / a.id
    dest.mkdir(parents=True)
    d = a.id[:8]
    text = (kb / 'template' / 'method.json').read_text()
    (dest / 'method.json').write_text(text.replace('<id>', a.id).replace('<待填写：YYYY-MM-DD>', f'{d[:4]}-{d[4:6]}-{d[6:]}'))
    shutil.copy(kb / 'template' / 'METHOD.md', dest / 'METHOD.md')
    print(dest)


DIFF_GIT = re.compile(r'^diff --git a/(\S+) b/(\S+)$')
INDEX = re.compile(r'^index ([0-9a-f]+)\.\.([0-9a-f]+)')
PLUS = re.compile(r'^\+\+\+ b/(\S+)')


def patch_files(text):
    """[(path, pre_blob, post_blob)] touched by a unified diff. Blob ids come from git 'index' lines; plain
    diffs give None for both. '0000000' (git) or a /dev/null source marks a new file."""
    out, cur, new_file = {}, None, False
    for line in text.splitlines():
        m = DIFF_GIT.match(line)
        if m:
            cur = m.group(2); out[cur] = [None, None]; continue
        m = INDEX.match(line)
        if m and cur:
            out[cur] = [m.group(1), m.group(2)]; continue
        if line.startswith('--- '):
            new_file = line.strip() == '--- /dev/null'; continue
        m = PLUS.match(line)
        if m:
            path = m.group(1)
            if path not in out: out[path] = [None, None]
            if new_file and out[path][0] is None: out[path][0] = '0000000'
    return [(k, v[0], v[1]) for k, v in out.items()]


def _base_by_sha(git, path, want, limit=300):
    """Content of `path` whose sha256 is `want`: the working file, then that path's history on all refs."""
    commits = git('log', '--all', '--format=%H', f'-n{limit}', '--', path).stdout.decode().split()
    for c in commits:
        r = git('show', f'{c}:{path}')
        if r.returncode == 0 and hashlib.sha256(r.stdout).hexdigest() == want:
            return r.stdout, c
    return None, None


def apply_check(pkg, tree):
    """L17 point 8 (SpecPilot): a patch counts when applying it to its exact base reproduces the source code.
    For every `patch` item: rebuild each touched file's pre-image from git tree `tree` (by the diff's blob id, else
    the applies_to file's base_sha256 found in that file's history), check base_sha256, apply in a scratch dir, and
    when the diff records post-image blob ids require the result to hash to them.
    Returns (errors, warnings, reproduced): base missing from the tree is a warning (cannot verify here)."""
    pkg = Path(pkg); errors, warnings, done = [], [], []
    doc = json.loads((pkg / 'entry.json').read_text()) if (pkg / 'entry.json').exists() else {}
    def git(*args):
        return subprocess.run(['git', '-C', str(tree), *args], capture_output=True)
    if git('rev-parse', '--git-dir').returncode:
        return [f'--tree {tree} 不是可读的 git 仓库'], [], []
    for item in doc.get('code', []):
        if item.get('kind') != 'patch':
            continue
        name = item['path']; files = patch_files((pkg / name).read_text())
        if not files:
            errors.append(f'{name}：没有找到被改文件（缺 +++ b/ 行）'); continue
        main_commit = None; missing = None
        with tempfile.TemporaryDirectory() as tmp:
            for path, pre, post in sorted(files, key=lambda f: f[0] != item.get('applies_to')):
                if pre and set(pre) == {'0'}:
                    continue
                content = None
                if pre:
                    r = git('cat-file', 'blob', pre)
                    content = r.stdout if r.returncode == 0 else None
                if content is None and path == item.get('applies_to'):
                    content, main_commit = _base_by_sha(git, path, item.get('base_sha256'))
                if content is None and main_commit:
                    r = git('show', f'{main_commit}:{path}'); content = r.stdout if r.returncode == 0 else None
                if content is None:
                    missing = path; break
                if path == item.get('applies_to') and hashlib.sha256(content).hexdigest() != item.get('base_sha256'):
                    errors.append(f'{name}：{path} 的基线内容与 base_sha256 不符'); missing = ''; break
                dest = Path(tmp) / path; dest.parent.mkdir(parents=True, exist_ok=True); dest.write_bytes(content)
            if missing is not None:
                if missing: warnings.append(f'{name}：{tree} 里找不到 {missing} 的基线内容，无法在此核对')
                continue
            r = subprocess.run(['git', 'apply', '--whitespace=nowarn', str((pkg / name).resolve())], cwd=tmp, capture_output=True)
            if r.returncode:
                errors.append(f'{name}：套到基线上失败：{r.stderr.decode(errors="replace").strip()[:200]}'); continue
            exact = True; unknown = False
            for path, pre, post in files:
                if not post:
                    unknown = True; continue
                if set(post) == {'0'}:
                    continue
                got = subprocess.run(['git', 'hash-object', str(Path(tmp) / path)], capture_output=True).stdout.decode().strip()
                if not got.startswith(post):
                    errors.append(f'{name}：{path} 套用后与源系统不一致（{got[:12]} ≠ {post}）'); exact = False
            if exact and unknown:
                warnings.append(f'{name}：能套到基线上，但 diff 没有 index 行，无法核对是否逐字复现源系统；建议用 git diff 重新导出')
            elif exact:
                done.append(name)
    return errors, warnings, done


def cmd_validate(a):
    kb = kb_dir(a)
    pending = kb / 'pending'
    pkgs = a.packages or (sorted(str(p) for p in pending.iterdir() if p.is_dir() and not p.name.startswith('.'))
                         if pending.exists() else [])
    if not pkgs:
        print('kb/pending/ 里没有待校验的包')
        return 0
    report, failed = [], False
    for pkg in pkgs:
        errors, warnings, doc = kb_validate.validate(pkg)
        errors = errors + cross_ref_errors(kb, doc)
        if getattr(a, 'tree', None) and not is_method(pkg) and not is_closed(pkg):
            apply_errors, apply_warnings, applied = apply_check(pkg, a.tree)
            errors = errors + apply_errors; warnings = warnings + apply_warnings
            if applied and not a.json:
                print(f'逐字复现通过：{pkg}：{", ".join(applied)}')
        bad = bool(errors or (a.strict and warnings))
        failed |= bad
        report.append(dict(package=str(pkg), kind='method' if is_method(pkg) else 'closed' if is_closed(pkg) else 'case', ok=not bad,
                           errors=errors, warnings=warnings))
    if a.json:
        print(json.dumps(report, ensure_ascii=False, indent=1))
    else:
        for r in report:
            print(f'{"通过" if r["ok"] else "未通过"}：{r["package"]}{dict(method="（方法）", closed="（已关闭方向）").get(r["kind"], "")}')
            for e in r['errors']:
                print(f'  错误：{e}')
            for w in r['warnings']:
                print(f'  警告：{w}')
    return 1 if failed else 0


def index_line(pkg, entry, reviewer):
    t = entry['target']
    return dict(id=entry['id'], title=entry['title'], status=entry['status'], category=entry['category'],
                op=t['op'], kernels=t['kernels'], phase=t['phase'], m_ranges=t['m_ranges'],
                arch=entry['hardware']['arch'], framework=entry['framework'], models=entry['models'],
                tested=entry.get('tested'), constraints=entry.get('constraints'), tags=entry.get('tags', []),
                switch=entry['switch']['name'], evidence_level=entry['evidence_level'],
                author=entry['author'], date=entry['date'], reviewer=reviewer,
                accepted_at=datetime.datetime.now().astimezone().isoformat(timespec='seconds'),
                package_sha256=kb_validate.package_sha256(pkg))


def cmd_accept(a):
    kb = kb_dir(a)
    src = kb / 'pending' / a.id
    if not src.is_dir():
        die(f'{src} 不存在')
    if is_method(src):
        return accept_method(kb, src, a)
    if is_closed(src):
        return accept_closed(kb, src, a)
    dest = kb / 'entries' / a.id
    if dest.exists() or any(r['id'] == a.id for r in read_index(kb)):
        die(f'{a.id} 已在知识库里')
    errors, warnings, entry = kb_validate.validate(src)
    errors += cross_ref_errors(kb, entry)
    if errors:
        die('校验未通过，先运行 kb.py validate 修正：\n  ' + '\n  '.join(errors))
    for w in warnings:
        print(f'警告：{w}')
    dest.parent.mkdir(parents=True, exist_ok=True)
    shutil.move(str(src), str(dest))
    line = index_line(dest, entry, a.reviewer)
    with open(kb / 'index.jsonl', 'a') as f:
        f.write(json.dumps(line, ensure_ascii=False) + '\n')
    print(f'已收录 {dest}，package_sha256 {line["package_sha256"]}')


def read_method_index(kb):
    p = kb / METHOD_INDEX
    return [json.loads(line) for line in p.read_text().splitlines() if line.strip()] if p.exists() else []


def method_index_line(pkg, m, event, reviewer, reason=None):
    return dict(id=m['id'], title=m['title'], event=event, status=m['status'], stages=m['stages'],
                reviewer=reviewer, reason=reason, at=datetime.datetime.now().astimezone().isoformat(timespec='seconds'),
                package_sha256=kb_validate.package_sha256(pkg))


def append_method_index(kb, line):
    with open(kb / METHOD_INDEX, 'a') as f:
        f.write(json.dumps(line, ensure_ascii=False) + '\n')


def accept_method(kb, src, a):
    dest = kb / 'methods' / a.id
    if dest.exists() or any(r['id'] == a.id for r in read_method_index(kb)):
        die(f'{a.id} 已在方法库里')
    errors, warnings, m = kb_validate.validate(src)
    errors += cross_ref_errors(kb, m)
    if errors:
        die('校验未通过，先运行 kb.py validate 修正：\n  ' + '\n  '.join(errors))
    if m['status'] != 'proposed':
        die(f'新方法收录时 status 必须是 proposed（实际 {m["status"]}）；之后由评审人用 kb.py promote 升级')
    for w in warnings:
        print(f'警告：{w}')
    dest.parent.mkdir(parents=True, exist_ok=True)
    shutil.move(str(src), str(dest))
    line = method_index_line(dest, m, 'accept', a.reviewer)
    append_method_index(kb, line)
    print(f'已收录方法 {dest}（proposed），package_sha256 {line["package_sha256"]}')


def cmd_promote(a):
    kb = kb_dir(a)
    p = kb / 'methods' / a.id
    if not is_method(p):
        die(f'{p} 不是已收录的方法；新方法先用 kb.py accept 收录')
    if not a.reason.strip():
        die('--reason 不能为空')
    path = p / 'method.json'
    before = path.read_text()
    m = json.loads(before)
    if m['status'] not in PROMOTE_FROM[a.to]:
        die(f'不能从 {m["status"]} 改为 {a.to}；允许：proposed→validated→adopted，任何状态→retired')
    if a.to == 'adopted' and not (a.adopted_in or '').strip():
        die('改为 adopted 要用 --adopted-in 写明规则写进了 STAGES/GATES 的哪一处（规则只有一个权威出处）')
    old = m['status']
    m['status'] = a.to
    m['history'].append(dict(date=datetime.date.today().isoformat(), status=a.to, reviewer=a.reviewer, reason=a.reason))
    if a.to == 'adopted':
        m['adopted_in'] = a.adopted_in
    if a.to == 'retired':
        m['retired_reason'] = a.reason
    path.write_text(json.dumps(m, ensure_ascii=False, indent=1) + '\n')
    errors, _, _ = kb_validate.validate(p)
    errors += cross_ref_errors(kb, m)
    if errors:
        path.write_text(before)
        die('改后校验未通过，已还原：\n  ' + '\n  '.join(errors))
    append_method_index(kb, method_index_line(p, m, 'promote', a.reviewer, a.reason))
    print(f'{a.id}：{old} → {a.to}（评审人 {a.reviewer}）')


def cmd_amend(a):
    kb = kb_dir(a)
    if is_closed(kb / 'closed' / a.id):
        if not a.reason.strip():
            die('--reason 不能为空')
        return amend_closed(kb, kb / 'closed' / a.id, a)
    p = kb / 'methods' / a.id
    if not is_method(p):
        die(f'{p} 不是已收录的方法')
    if not a.reason.strip():
        die('--reason 不能为空')
    rows = [r for r in read_method_index(kb) if r['id'] == a.id]
    if not rows:
        die(f'{a.id} 没有 {METHOD_INDEX} 记录（应通过 kb.py accept 收录）')
    if rows[-1]['package_sha256'] == kb_validate.package_sha256(p):
        die(f'{a.id} 自最近一次收录/升级后没有改动，不需要 amend')
    errors, warnings, m = kb_validate.validate(p)
    errors += cross_ref_errors(kb, m)
    if errors:
        die('校验未通过：\n  ' + '\n  '.join(errors))
    if m['status'] != rows[-1]['status']:
        die(f'状态从 {rows[-1]["status"]} 变成了 {m["status"]}；状态只能用 kb.py promote 改')
    for w in warnings:
        print(f'警告：{w}')
    append_method_index(kb, method_index_line(p, m, 'amend', a.reviewer, a.reason))
    print(f'{a.id}：已记录修改（评审人 {a.reviewer}）')


def cmd_index(a):
    kb = kb_dir(a)
    rows = read_index(kb)
    problems = []
    seen = {}
    for r in rows:
        if r['id'] in seen:
            problems.append(f'index.jsonl 里 {r["id"]} 重复')
        seen[r['id']] = r
    entries = sorted(p for p in (kb / 'entries').iterdir() if p.is_dir()) if (kb / 'entries').exists() else []
    for p in entries:
        r = seen.pop(p.name, None)
        if r is None:
            problems.append(f'{p.name} 没有 index 行（应通过 kb.py accept 收录）')
        elif r['package_sha256'] != kb_validate.package_sha256(p):
            problems.append(f'{p.name} 的内容与收录时不一致（package_sha256 变了）')
    for eid in seen:
        problems.append(f'index.jsonl 里的 {eid} 在 entries/ 中不存在')
    # methods: the last index line of each method holds the sha256 after its latest accept/promote
    last = {}
    for r in read_method_index(kb):
        last[r['id']] = r
    mdirs = sorted(p for p in (kb / 'methods').iterdir() if is_method(p)) if (kb / 'methods').exists() else []
    for p in mdirs:
        r = last.pop(p.name, None)
        if r is None:
            problems.append(f'方法 {p.name} 没有 {METHOD_INDEX} 行（应通过 kb.py accept 收录）')
        elif r['package_sha256'] != kb_validate.package_sha256(p):
            problems.append(f'方法 {p.name} 的内容与最近一次收录/升级/修改时不一致（评审后用 kb.py amend 记录，状态用 kb.py promote 改）')
    for mid in last:
        problems.append(f'{METHOD_INDEX} 里的 {mid} 在 methods/ 中不存在')
    last = {}
    for r in read_closed_index(kb):
        last[r['id']] = r
    cdirs = sorted(p for p in (kb / 'closed').iterdir() if is_closed(p)) if (kb / 'closed').exists() else []
    for p in cdirs:
        r = last.pop(p.name, None)
        if r is None:
            problems.append(f'已关闭方向 {p.name} 没有 {CLOSED_INDEX} 行（应通过 kb.py accept 收录）')
        elif r['package_sha256'] != kb_validate.package_sha256(p):
            problems.append(f'已关闭方向 {p.name} 的内容与最近一次收录/修改时不一致（评审后用 kb.py amend 记录，重新打开用 kb.py reopen）')
    for cid in last:
        problems.append(f'{CLOSED_INDEX} 里的 {cid} 在 closed/ 中不存在')
    for x in problems:
        print(f'问题：{x}')
    print(f'{len(entries)} 个案例、{len(mdirs)} 个方法、{len(cdirs)} 个已关闭方向，{len(problems)} 个问题')
    return 1 if problems else 0


def _matches(e, a):
    t = e.get('target', {})
    low = lambda s: str(s).lower()
    if a.op and low(a.op) not in low(t.get('op', '')):
        return False
    if a.kernel and not any(low(a.kernel) in low(k) or same_kernel(a.kernel, k) for k in t.get('kernels', [])):
        return False
    if a.m is not None and not any(lo <= a.m <= hi for lo, hi in t.get('m_ranges', [])):
        return False
    if a.arch and low(a.arch) != low(e.get('hardware', {}).get('arch', '')):
        return False
    if a.dtype and not any(low(a.dtype) in low(v) for v in t.get('dtype', {}).values()):
        return False
    if a.phase and a.phase not in t.get('phase', []):
        return False
    for key in ('status', 'category'):
        if getattr(a, key) and getattr(a, key) != e.get(key):
            return False
    if a.text:
        blob = json.dumps(e, ensure_ascii=False).lower()
        if low(a.text) not in blob:
            return False
    return True


def cmd_lookup(a):
    kb = kb_dir(a)
    out = Path(a.out)
    if out.exists():
        die(f'{out} 已存在；S3 证据不覆盖，删除前先确认')
    entries = load_entries(kb)
    env = site_env(a)
    arch = a.arch or env['arch']
    rows = []
    for name, pct in sorted(kernel_shares(a.kernels).items(), key=lambda kv: -kv[1]):
        if pct < a.min_pct:
            continue
        hits = kernel_hits(name, entries, arch, env)
        rows.append(dict(kernel=name, family=family_key(name), pct_all_gpu=round(pct, 4), hits=hits,
                         conclusion=None if hits else '知识库无相关条目'))
    doc = dict(schema_version=1, kind='kb_lookup', generated_at=datetime.datetime.now().astimezone().isoformat(timespec='seconds'),
               kb=str(kb), kb_index_sha256=index_sha256(kb), kernels_csv=str(a.kernels),
               kernels_csv_sha256=hashlib.sha256(Path(a.kernels).read_bytes()).hexdigest(),
               site=str(a.site), site_sha256=hashlib.sha256(Path(a.site).read_bytes()).hexdigest(),
               env=env_json(env), arch=arch, min_pct=a.min_pct, rows=rows, memory_entries=memory_rows(entries, env))
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(doc, ensure_ascii=False, indent=1) + '\n')
    todo = sum(1 for r in rows if r['conclusion'] is None)
    na = sum(1 for r in rows for h in r['hits'] if h['applicability']['verdict'] == 'not_applicable')
    generic = sum(1 for r in rows for h in r['hits'] if h['match'] == 'generic')
    if generic:
        print(f'注意：{generic} 条命中只对上了通用外层名（如 device_kernel），看不出是不是同一个 kernel；'
              'S2 用完整 kernel 名（demangledName）可以消除这种命中')
    print(f'{out}：{len(rows)} 个 kernel，{len(rows) - todo} 个无相关条目，{todo} 个有命中，需要逐条填写 conclusion'
          + (f'；其中 {na} 条命中违反条目的硬性前提，确认后再写结论' if na else ''))
    if doc['memory_entries']:
        print(f"另有 {len(doc['memory_entries'])} 条显存类条目（memory_entries），不论是否热点都要逐条填写 conclusion："
              '本 run 的 SGLang 是否已包含、P3 标定是否饱和、是否列为候选')
    return 0


def site_env(a):
    from common import load_site
    return run_env(load_site(Path(a.site)), a.model_arch)


def cmd_search(a):
    kb = kb_dir(a)
    hits = [(w, p, e) for w, p, e in load_entries(kb, pending=a.pending) if _matches(e, a)]
    env = site_env(a) if a.site else None
    if a.json:
        print(json.dumps([dict(where=w, path=str(p), entry=e,
                               **({'applicability': applicability(e, env)} if env else {}))
                          for w, p, e in hits], ensure_ascii=False, indent=1))
        return 0
    for where, p, e in hits:
        t = e['target']
        perf = '; '.join(f'{x["level"]} {x.get("speedup", "")}'.strip() for x in e.get('performance', []))
        print(f'{e["id"]}  [{where}] {e["status"]} {e["category"]} 证据{e["evidence_level"]}  {e["title"]}')
        print(f'    op={t["op"]} M={t["m_ranges"]} phase={t["phase"]} arch={e["hardware"]["arch"]} '
              f'开关={e["switch"]["name"]}{"  性能: " + perf if perf else ""}')
        if env:
            ap = applicability(e, env)
            print(f'    适用性：{ap["label"]}')
            for x in ap['violations'] + ap['differences']:
                print(f'      {x}')
        print(f'    {p}')
    print(f'共 {len(hits)} 条')
    return 0


def cmd_methods(a):
    kb = kb_dir(a)
    env = site_env(a) if a.site else None
    rows = method_rows(kb, a.stage, env, a.pending)
    if a.out:
        out = Path(a.out)
        if out.exists():
            die(f'{out} 已存在；证据不覆盖，删除前先确认')
        doc = dict(schema_version=1, kind='kb_methods', stage=a.stage, pending=bool(a.pending),
                   generated_at=datetime.datetime.now().astimezone().isoformat(timespec='seconds'),
                   kb=str(kb), methods_index_sha256=(hashlib.sha256((kb / METHOD_INDEX).read_bytes()).hexdigest()
                                                     if (kb / METHOD_INDEX).exists() else None),
                   site=str(a.site) if a.site else None,
                   site_sha256=hashlib.sha256(Path(a.site).read_bytes()).hexdigest() if a.site else None,
                   env=env_json(env) if env else None, rows=rows)
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(json.dumps(doc, ensure_ascii=False, indent=1) + '\n')
        todo = sum(1 for r in rows if r['response'] is None)
        print(f'{out}：{a.stage} 适用的方法 {len(rows)} 条，{todo} 条需要回应'
              '（response：{"action": "executed", "result": …, "candidates": [候选 id]} 或 {"action": "skipped", "reason": …}）')
        return 0
    if a.json:
        print(json.dumps(rows, ensure_ascii=False, indent=1))
        return 0
    for r in rows:
        s = r['stats']
        print(f'{r["id"]}  [{r["where"]}] {r["status"]}  {r["title"]}')
        print(f'    阶段={",".join(r["stages"])} 产出={",".join(r["produces"])}  '
              f'案例：找到 {s["found"]}、漏报 {s["missed"]}、误报 {s["false_positive"]}')
        if r['adopted_in']:
            print(f'    已写入 {r["adopted_in"]}，按那里的规则执行')
        if env is not None:
            ap = r['applicability']
            print(f'    适用性：{ {"applies": "适用", "not_applicable": "不适用", "unverifiable": "无法核对"}[ap["verdict"]] }'
                  + ('：' + '；'.join(ap['violations'] + ap['unverifiable']) if ap['violations'] or ap['unverifiable'] else ''))
        print(f'    {r["method"]}')
    print(f'共 {len(rows)} 条（{a.stage}，不含 retired{"，含待评审" if a.pending else "，不含待评审"}）')
    return 0


# --- closed directions (kb/CLOSED_SPEC.md) ----------------------------------------------------
CLOSED_INDEX = 'closed-index.jsonl'
CLOSED_ACTIONS = ('avoided', 'reopened')


def is_closed(pkg):
    return (Path(pkg) / 'closed.json').is_file()


def load_closed(kb, pending=True):
    """[(where, path, doc)] for accepted closed directions (kb/closed/) and, with pending=True, kb/pending/."""
    out = []
    for where in ('closed', 'pending') if pending else ('closed',):
        d = kb / where
        if not d.exists():
            continue
        for p in sorted(x for x in d.iterdir() if not x.name.startswith('.') and is_closed(x)):
            try:
                out.append((where, p, json.loads((p / 'closed.json').read_text())))
            except ValueError:
                continue
    return out


def known_closed_ids(kb=None):
    kb = kb or default_kb()
    return {p.name for _, p, _ in load_closed(kb, pending=True)}


def closed_applicability(doc, env):
    """Closed directions have no hard constraints: only say whether this run is the measured environment."""
    mine = kb_validate.closed_env(doc)
    diffs = []
    for dim, v in env.items():
        w = mine.get(dim)
        if v is None or w is None or v == w:
            continue
        diffs.append(f'{dim}: 关闭时 {sorted(w) if isinstance(w, set) else w}，本 run {sorted(v) if isinstance(v, set) else v}')
    verdict = 'untested_env' if diffs else 'same_env'
    return dict(verdict=verdict, label=VERDICT[verdict], differences=diffs)


def closed_rows(kb, shares, min_pct, env, pending=True):
    """Rows of `kb.py closed`: every still-closed direction whose kernels match an S2 kernel >= min_pct of GPU
    time, plus every closed direction without kernels (runtime or scheduling directions are always listed)."""
    big = [(k, p) for k, p in shares.items() if p >= min_pct]
    rows = []
    for where, p, d in load_closed(kb, pending):
        if d.get('status') != 'closed':
            continue
        dk = d.get('direction', {}).get('kernels') or []
        matched = []
        for name, pct in big:
            levels = [kernel_match(name, k) for k in dk]
            level = next((x for x in ('exact', 'prefix', 'family', 'generic') if x in levels), None)
            if level:
                matched.append(dict(kernel=name, pct_all_gpu=round(pct, 4), match=level))
        if dk and not matched:
            continue
        rows.append(dict(id=d['id'], where=where, title=d.get('title'), direction=d.get('direction'),
                         matched_kernels=matched if dk else None,
                         applicability=closed_applicability(d, env) if env is not None else None,
                         measurements=d.get('measurements'), reason=d.get('reason'), reopen_when=d.get('reopen_when'),
                         closed=str(p / 'CLOSED.md'), response=None))
    return rows


def cmd_closed_new(a):
    kb = kb_dir(a)
    if not ID_RE.match(a.id):
        die('id 格式应为 YYYYMMDD-作者-简称，只用小写字母、数字和连字符')
    for sub in ('pending', 'entries', 'methods', 'closed'):
        if (kb / sub / a.id).exists():
            die(f'{kb / sub / a.id} 已存在')
    dest = kb / 'pending' / a.id
    (dest / 'evidence').mkdir(parents=True)
    d = a.id[:8]
    text = (kb / 'template' / 'closed.json').read_text()
    (dest / 'closed.json').write_text(text.replace('<id>', a.id).replace('<待填写：YYYY-MM-DD>', f'{d[:4]}-{d[4:6]}-{d[6:]}'))
    shutil.copy(kb / 'template' / 'CLOSED.md', dest / 'CLOSED.md')
    print(dest)


def read_closed_index(kb):
    p = kb / CLOSED_INDEX
    return [json.loads(line) for line in p.read_text().splitlines() if line.strip()] if p.exists() else []


def append_closed_index(kb, pkg, d, event, reviewer, reason=None):
    line = dict(id=d['id'], title=d['title'], event=event, status=d['status'], op=d['direction']['op'],
                kernels=d['direction']['kernels'], reviewer=reviewer, reason=reason,
                at=datetime.datetime.now().astimezone().isoformat(timespec='seconds'),
                package_sha256=kb_validate.package_sha256(pkg))
    with open(kb / CLOSED_INDEX, 'a') as f:
        f.write(json.dumps(line, ensure_ascii=False) + '\n')
    return line


def accept_closed(kb, src, a):
    dest = kb / 'closed' / a.id
    if dest.exists() or any(r['id'] == a.id for r in read_closed_index(kb)):
        die(f'{a.id} 已在已关闭方向里')
    errors, warnings, d = kb_validate.validate(src)
    errors += cross_ref_errors(kb, d)
    if errors:
        die('校验未通过，先运行 kb.py validate 修正：\n  ' + '\n  '.join(errors))
    if d['status'] != 'closed':
        die(f'收录时 status 必须是 closed（实际 {d["status"]}）')
    for w in warnings:
        print(f'警告：{w}')
    dest.parent.mkdir(parents=True, exist_ok=True)
    shutil.move(str(src), str(dest))
    line = append_closed_index(kb, dest, d, 'accept', a.reviewer)
    print(f'已收录已关闭方向 {dest}，package_sha256 {line["package_sha256"]}')


def cmd_reopen(a):
    """Reviewer marks an accepted closed direction as reopened (e.g. a run measured it again and it now pays)."""
    kb = kb_dir(a)
    p = kb / 'closed' / a.id
    if not is_closed(p):
        die(f'{p} 不是已收录的已关闭方向')
    if not a.reason.strip():
        die('--reason 不能为空：写明哪个重新打开的条件成立了，或哪次 run 的数字推翻了关闭结论')
    path = p / 'closed.json'
    before = path.read_text()
    d = json.loads(before)
    if d['status'] != 'closed':
        die(f'{a.id} 已经是 {d["status"]}')
    d['status'] = 'reopened'
    d['history'].append(dict(date=datetime.date.today().isoformat(), status='reopened', reviewer=a.reviewer, reason=a.reason))
    path.write_text(json.dumps(d, ensure_ascii=False, indent=1) + '\n')
    errors, _, _ = kb_validate.validate(p)
    errors += cross_ref_errors(kb, d)
    if errors:
        path.write_text(before)
        die('改后校验未通过，已还原：\n  ' + '\n  '.join(errors))
    append_closed_index(kb, p, d, 'reopen', a.reviewer, a.reason)
    print(f'{a.id}：closed → reopened（评审人 {a.reviewer}）；之后 kb.py closed 不再列出它')


def amend_closed(kb, p, a):
    rows = [r for r in read_closed_index(kb) if r['id'] == a.id]
    if not rows:
        die(f'{a.id} 没有 {CLOSED_INDEX} 记录（应通过 kb.py accept 收录）')
    if rows[-1]['package_sha256'] == kb_validate.package_sha256(p):
        die(f'{a.id} 自最近一次收录/修改后没有改动，不需要 amend')
    errors, warnings, d = kb_validate.validate(p)
    errors += cross_ref_errors(kb, d)
    if errors:
        die('校验未通过：\n  ' + '\n  '.join(errors))
    if d['status'] != rows[-1]['status']:
        die(f'状态从 {rows[-1]["status"]} 变成了 {d["status"]}；重新打开只能用 kb.py reopen')
    for w in warnings:
        print(f'警告：{w}')
    append_closed_index(kb, p, d, 'amend', a.reviewer, a.reason)
    print(f'{a.id}：已记录修改（评审人 {a.reviewer}）')


def cmd_closed(a):
    kb = kb_dir(a)
    out = Path(a.out)
    if out.exists():
        die(f'{out} 已存在；S3 证据不覆盖，删除前先确认')
    env = site_env(a)
    rows = closed_rows(kb, kernel_shares(a.kernels), a.min_pct, env)
    idx = kb / CLOSED_INDEX
    doc = dict(schema_version=1, kind='kb_closed', generated_at=datetime.datetime.now().astimezone().isoformat(timespec='seconds'),
               kb=str(kb), closed_index_sha256=hashlib.sha256(idx.read_bytes()).hexdigest() if idx.exists() else None,
               kernels_csv=str(a.kernels), kernels_csv_sha256=hashlib.sha256(Path(a.kernels).read_bytes()).hexdigest(),
               site=str(a.site), site_sha256=hashlib.sha256(Path(a.site).read_bytes()).hexdigest(),
               env=env_json(env), min_pct=a.min_pct, rows=rows)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(doc, ensure_ascii=False, indent=1) + '\n')
    same = sum(1 for r in rows if r['applicability']['verdict'] == 'same_env')
    print(f'{out}：{len(rows)} 个已关闭方向与本 run 相关（{same} 个同环境），每个都要回应：'
          '{"action": "avoided", "reason": …} 或 {"action": "reopened", "reason": 哪个重新打开的条件成立, "candidates": [候选 id]}')
    return 0


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument('--kb', help='knowledge base directory (default: $PERF_AGENT_KB, else <repo>/kb)')
    sub = p.add_subparsers(dest='cmd', required=True)
    x = sub.add_parser('new'); x.add_argument('id')
    x = sub.add_parser('method-new'); x.add_argument('id')
    x = sub.add_parser('validate'); x.add_argument('packages', nargs='*')
    x.add_argument('--strict', action='store_true'); x.add_argument('--json', action='store_true')
    # 修改：命令帮助不包含机器上的源码路径示例。
    x.add_argument('--tree', help='git source tree holding the patch bases: also apply each patch and check it reproduces the source exactly')
    x = sub.add_parser('accept'); x.add_argument('id'); x.add_argument('--reviewer', required=True)
    x = sub.add_parser('index'); x.add_argument('--check', action='store_true', required=True)
    x = sub.add_parser('lookup'); x.add_argument('--kernels', required=True); x.add_argument('--out', required=True)
    x.add_argument('--site', required=True, help="the run's site.json")
    x.add_argument('--model-arch', action='append', help='model structure from kb/vocab.json, repeatable')
    x.add_argument('--arch'); x.add_argument('--min-pct', type=float, default=1.0)
    x = sub.add_parser('search')
    for k in ('op', 'kernel', 'arch', 'dtype', 'status', 'category', 'phase', 'text'):
        x.add_argument(f'--{k}')
    x.add_argument('--m', type=int); x.add_argument('--pending', action='store_true'); x.add_argument('--json', action='store_true')
    x.add_argument('--site'); x.add_argument('--model-arch', action='append')
    x = sub.add_parser('promote'); x.add_argument('id')
    x.add_argument('--to', required=True, choices=sorted(PROMOTE_FROM)); x.add_argument('--reviewer', required=True)
    x.add_argument('--reason', required=True); x.add_argument('--adopted-in')
    x = sub.add_parser('amend'); x.add_argument('id'); x.add_argument('--reviewer', required=True)
    x.add_argument('--reason', required=True)
    x = sub.add_parser('closed-new'); x.add_argument('id')
    x = sub.add_parser('reopen'); x.add_argument('id'); x.add_argument('--reviewer', required=True)
    x.add_argument('--reason', required=True)
    x = sub.add_parser('closed'); x.add_argument('--kernels', required=True); x.add_argument('--out', required=True)
    x.add_argument('--site', required=True, help="the run's site.json")
    x.add_argument('--model-arch', action='append', help='model structure from kb/vocab.json, repeatable')
    x.add_argument('--min-pct', type=float, default=1.0)
    x = sub.add_parser('methods'); x.add_argument('--stage', required=True, choices=STAGES)
    x.add_argument('--site'); x.add_argument('--model-arch', action='append')
    x.add_argument('--pending', action='store_true', help='also list methods still under review in kb/pending/')
    x.add_argument('--out'); x.add_argument('--json', action='store_true')
    a = p.parse_args()
    fn = dict(new=cmd_new, validate=cmd_validate, accept=cmd_accept, index=cmd_index, search=cmd_search,
              lookup=cmd_lookup, promote=cmd_promote, methods=cmd_methods, amend=cmd_amend, reopen=cmd_reopen, closed=cmd_closed,
              **{'method-new': cmd_method_new, 'closed-new': cmd_closed_new})[a.cmd]
    sys.exit(fn(a) or 0)


if __name__ == '__main__':
    main()
