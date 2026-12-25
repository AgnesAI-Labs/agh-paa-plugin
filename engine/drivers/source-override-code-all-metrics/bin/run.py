"""Run state manager (local). state.json is the only progress record of a run.

  new    --site config/site.json --name <short> [--root DIR] [--profile PATH_OR_URL] [--gpus 2,3 --port 30022]
         GPUs in the site's gpus_ask_first (other users' cards) also need --gpu-approval '<user's words>'
         --gpus/--port pick this run's card group and port (fixed for the whole run; see EXECUTION "GPU 分组与排队")
                                                         create <root>/<YYYYMMDD>-<short>/state.json; root defaults to
                                                         $PERF_AGENT_RUNS, else <remote_root>/runs (never in the repo)
  runs-dir [--site S]                                    print that default runs directory
  status --run $RUNS/<...>                                current stage, expected evidence, next command
  done   --run R --stage S [--evidence F ...] [--verdict pass|fail] [--holdout-confirm TEXT]
  cand   --run R --id <id> [--derived-from <id>] [--combine A,B] [--gate-profile kernel|memory --gate-reason TEXT]
                                                         start a candidate after S3 (S4..S7 loop); --derived-from
                                                         names the earlier candidate it continues (same direction);
                                                         --combine makes it the combination of earlier candidates;
                                                         --gate-profile fixes its primary targets (GATES 2026-11-26);
                                                         a knowledge entry is ported as an ordinary S3 candidate
                                                         (GATES 2026-11-27: kb_refs use "移植代码", S4 port record)
  rebase --run R [--candidate ID]                        add ONE tested candidate; redo S1..S3
  declare-domain --run R --candidate C --m 2-8 [--n ...] [--k ...] --reason TEXT
                                                         dispatch candidates: declare the shape domain BEFORE
                                                         measuring it; writes cand/C/S4-domain.json once
  launch-sha --run R                                     sha256 of the run's SGLang path + GPUs + server.args/env
  launch-confirm --run R --choice default|custom --user-response TEXT
                                                         record the user's answer before EVERY server launch;
                                                         drive.py consumes it once (ask again next time)
  use-default-launch --site config/site.json             write config/launch-defaults.json into a site before `new`
  kb-draft --run R --candidate ID --user-response TEXT [--overwrite]
                                                         after S7, if S5 passed and the user agreed: knowledge draft

--profile starts from an existing profiling report: order S2 -> S3 -> S0 -> S1, so candidates are
screened first, but S0/S1 still precede any candidate. Kernel-only S2 (no batch markers) is accepted
only in this mode. After a rebase the imported profile no longer describes the baseline: normal order.
Stages only move forward. S5/S6 take --verdict; fail skips straight to S7 (report the failure).
S1 requires review.json with human acceptance bound to aa.json, plus quality_aa or quality_aa_file.
S5 is judged with the run's site gates plus the GATES revisions (freeze/gates-revision-*.json) that its contract
cand/C/S5/ab-frozen.json pinned when drive.py ab first wrote it; those revision files become S5 evidence.
S5 pass requires mechanism_file JSON containing
verified=true and sources (run-relative file paths). S6 requires long_context_probe_file;
probe results are report-only, never a determinism or quality gate. Referenced files are hashed.
S0/S4 facts and S3/S7 prose remain human-reviewed; this manager checks their presence, not truth.
S4 also requires (unless S4.json waivers.<gate> gives a reason): micro_file with a passing reference
gate (L1), launch_confirmation_file bound to launch-sha (L2), and a passing hit_share_file (L2).
dispatch candidates also need the shape domain declared before micro.py measured it, with micro rows
covering exactly the declared M (B3 D6, waivers.domain); done S4 then writes S4-domain-report.json (no gate).
S3 requires kb-lookup.json from `kb.py lookup`; S4 requires kb_refs (knowledge entries consulted, may be []).
S3 also requires closed.json from `kb.py closed --kernels S2/kernels.csv --site <run>/site.json`: every listed
closed direction answered avoided + reason or reopened + reason + candidates (soft: reopening is allowed).
S3 also requires methods.json from `kb.py methods --stage S3 --site <run>/site.json`: every non-retired S3
method answered (executed + result, or skipped + reason); methods are listed for reference, never forced.
kb-draft writes a knowledge-package draft to kb/pending/ only on request: after S7, for a candidate whose S5
verdict is pass, with the user's confirmation quoted (bin/kb_draft.py). done never writes one.
Runs created after the B3 holdout split (state.holdout) count S6 uses of the holdout set per direction: a
candidate and every candidate --derived-from it share one count. The 3rd use of a direction is refused
unless --holdout-confirm quotes the user's approval; done S6 writes cand/C/S6/holdout-usage.json and S7's
report.md must state "封存集已被同一方向使用 N 次". Runs created before the split are not counted.
Those runs also freeze a development / holdout split of the quality set at S0 (quality_split in freeze.json):
S1 quality A/A and S6 must cover exactly the holdout questions; drive.py dev-quality uses the development ones.
B3 D5 combinations (those runs only): `cand --combine A,B` checks each component (current baseline, S7 done, S4 without
reference/switch-off waivers, every S5 non-inferiority row passed, S6 not failed; no nesting) and writes components.json.
Its S4 (development_type combination) reuses the components' micro_file on the same baseline (fresh ones in
component_micro_files otherwise), and needs switch_off_file from bin/combo_off.py plus a per-component hit_share_file.
"""
import argparse,sys,time,re,math,itertools
from datetime import datetime,timezone
from pathlib import Path
from common import PKG,runs_root,inside_repo,save,load,sha,validate_benchmark_selection,launch_sha,launch_identity,default_launch,validate_launch_confirmation,sglang_source_state,sglang_source_summary,effective_gates
from common import stress_config,stress_gates,choose_stress_k,candidate_server_args,memory_launch_record,SERVER_ARGS_FILE

GLOBAL=['S0','S1','S2','S3']
CAND=['S4','S5','S6','S7']
REQUIRED={
 'S0':['S0/freeze.json','S0/benchmark-selection.json'],
 'S1':['S1/aa.json','S1/review.json'],
 'S2':['S2/breakdown.json','S2/kernels.csv'],
 'S3':['S3/candidates.md','S3/kb-lookup.json','S3/methods.json','S3/closed.json'],
 'S4':['cand/{id}/S4.json'],
 'S5':['cand/{id}/S5/analysis.json'],
 'S6':['cand/{id}/S6/analysis.json'],
 'S7':['cand/{id}/report.md'],
}
VERDICT_STAGES={'S5','S6'}

def now():return time.strftime('%Y-%m-%d %H:%M:%S')
def die(msg):sys.exit(f'run.py: {msg}')
def state_path(run):return Path(run)/'state.json'
def read(run):
 p=state_path(run)
 if not p.exists():die(f'no state.json in {run}')
 return load(p)
def write(run,st):st['updated']=now();save(state_path(run),st)

def imported(st):return bool(st.get('profile')) and not st.get('history')
def order(st):return ['S2','S3','S0','S1'] if imported(st) else GLOBAL

def next_stage(st):
 """Return (stage, cand_id) expected next, or (None, reason)."""
 c=st.get('current_cand')
 for s in order(st):
  if s not in st['stages']:return s,None
 if not c:return None,'S3 done: choose a candidate with `cand --id <id>`, or `rebase` if candidates passed'
 cs=st['cands'][c]['stages']
 for s in CAND:
  if s in cs:continue
  if s=='S6' and cs.get('S5',{}).get('verdict')=='fail':continue
  return s,c
 return None,f'candidate {c} closed'

def utc_now():return datetime.now(timezone.utc).isoformat(timespec='microseconds')
def domain_file(cid):return f'cand/{cid}/S4-domain.json'

def parse_values(spec,label):
 """'2-8', '1,2,4' or '2-8,16' -> sorted distinct positive integers."""
 out=set()
 for part in str(spec).split(','):
  m=re.fullmatch(r'\s*(\d+)\s*(?:-\s*(\d+)\s*)?',part)
  if not m:die(f'--{label}: use V, A-B or a comma list of them, got {spec!r}')
  lo=int(m.group(1));hi=int(m.group(2) or lo)
  if lo<1 or hi<lo or hi-lo>65536:die(f'--{label}: bad range {part.strip()}')
  out.update(range(lo,hi+1))
 return sorted(out)

def required(stage,cid):return [f.format(id=cid) for f in REQUIRED[stage]]

def evidence_path(run, name):
 """Resolve a regular file, never accepting paths outside this run (including symlinks)."""
 if not isinstance(name,str) or not name:die('evidence path must be a nonempty string')
 root=Path(run).resolve();path=(root/name).resolve()
 if not path.is_relative_to(root):die(f'evidence outside run: {name}')
 if path==root/'state.json':die('state.json is progress, not evidence')
 if not path.is_file():die(f'missing evidence or not a file: {name}')
 return str(path.relative_to(root))

def stage_records(st):
 yield from st['stages'].values()
 for cand in st['cands'].values():yield from cand['stages'].values()
 for history in st['history']:yield from history['stages'].values()

def check_integrity(run,st):
 snapshot=evidence_path(run,st['site'])
 if sha(Path(run)/snapshot)!=st['site_sha256']:die('site snapshot changed; open a new run')
 for rec in stage_records(st):
  for name,digest in rec['evidence'].items():
   name=evidence_path(run,name)
   if sha(Path(run)/name)!=digest:die(f'completed evidence changed: {name}; retain the original and create a revision')

def number(value,label):
 if isinstance(value,bool) or not isinstance(value,(int,float)) or not math.isfinite(value):
  die(f'{label} must be a finite number')
 return value

def document(path):
 data=load(path)
 if not isinstance(data,dict) or not data:die(f'{path}: needs a nonempty JSON object')
 return data

def reference(run,name,files):
 name=evidence_path(run,name);files.append(name)
 return Path(run)/name

def consistency(data,arms):
 """Record ordinary nondeterminism; text differences and flips are NOT gates."""
 per_run=data.get('per_run',{});pairs=data.get('pairwise',{})
 for arm in arms:
  names=data.get(arm)
  if not isinstance(names,list) or len(names)<2 or len(set(names))!=len(names):
   die(f'quality {arm} needs independent rounds and pairwise consistency')
  for name in names:
   for key in ('correct','truncated'):
    v=per_run.get(name,{}).get(key)
    if type(v) is not int or v<0:die(f'quality per_run {name}.{key} must be a nonnegative count')
  for x,y in itertools.combinations(names,2):
   row=pairs.get(f'{x}_vs_{y}',pairs.get(f'{y}_vs_{x}',{}))
   for key in ('text_diff','correct_flip'):
    v=row.get(key)
    if type(v) is not int or v<0:die(f'quality pairwise {x}/{y}.{key} must be a nonnegative count')

def validate_aa(run,data,G,files):
 if data.get('abort') is not False:die('S1 aborted or missing abort=false; A/B may not start')
 sd=data.get('log_sd',{})
 def noise(phase,metric):
  value=number(sd.get(f'{phase}:{metric}',sd.get(metric)),f'S1 log_sd {phase}:{metric}')
  if value<0:die('S1 log_sd cannot be negative')
  return value
 primary=[noise(p,m) for p,m in G['primary']]
 for p in sorted({p for p,_ in G['primary']}|{'P1'}):
  for m,_ in G['ni']:noise(p,m)
 sg=max(primary)
 if sg>G['aa_max_sd']:die('S1 primary noise exceeds frozen aa_max_sd')
 expected=min(G['n_max'],max(G['n_min'],math.ceil((1.94*math.sqrt(2)*sg/G['detect'])**2)))
 if type(data.get('N')) is not int or data['N']!=expected:die(f'S1 N must be {expected} under frozen GATES')
 if 'quality_aa_file' in data:quality=document(reference(run,data['quality_aa_file'],files))
 else:quality=data.get('quality_aa',{})
 consistency(quality,['base'])
 return quality

def validate_stress_s1(run,data,site):
 """GATES revision 2026-11-26: S1 of a site with a stress phase reports the noise and N for gate_profile memory candidates."""
 if not stress_config(site):return
 import analyze_perf
 expected=analyze_perf.memory_noise(data.get('log_sd',{}),stress_gates(site['gates'],load(Path(run)/'S0/freeze.json')))
 if json_eq(data.get('memory'),expected) is False:die('S1 aa.json memory (stress-phase primary noise, N) contradicts its log_sd')

def json_eq(a,b):
 import json
 return json.loads(json.dumps(a))==json.loads(json.dumps(b))

def validate_stress_s0(run,frozen,site):
 """GATES revision 2026-11-26: with a stress phase, S0 needs the baseline calibration and its k frozen in freeze.json."""
 cfg=stress_config(site)
 if not cfg:return []
 name='S0/stress-calibration.json';path=Path(run)/name
 if not path.is_file():die('S0 of a site with a stress phase needs S0/stress-calibration.json (drive.py stress-calibrate)')
 cal=document(path);fz=frozen.get('stress')
 if not isinstance(fz,dict) or fz.get('calibration_sha256')!=sha(path):die('S0 freeze.json stress does not record this stress-calibration.json')
 levels=cal.get('levels')
 if not isinstance(levels,list) or sorted(x.get('k') for x in levels)!=cfg['k_candidates']:die(f"stress calibration must try k = {cfg['k_candidates']}")
 choice=choose_stress_k(levels,cfg)
 for key in ('k','saturated'):
  if cal.get(key)!=choice[key] or fz.get(key)!=choice[key]:die(f'stress calibration {key} contradicts the rule (expected {choice[key]})')
 if fz.get('phase')!=cfg['phase']:die('freeze.json stress phase differs from gates.stress.phase')
 return [name]

def validate_s1_review(run):
 review=document(Path(run)/'S1/review.json')
 if review.get('decision')!='continue':die('S1 requires human performance acceptance; stop or reconfigure keeps S1 pending')
 for key in ('criteria','user_response'):
  if not isinstance(review.get(key),str) or not review[key].strip():die(f'S1 review needs {key}')
 if review.get('aa_sha256')!=sha(Path(run)/'S1/aa.json'):die('S1 review does not match current aa.json')


def prediction_record(run,c,analysis,G):
 """TODO L17 N4 / L5: put the three predictions of one candidate side by side with what S5 measured:
 micro-benchmark speedup (S4 micro_file) -> end-to-end gain bound (S4 hit_share_file) -> S5 primary change.
 Missing or waived inputs become null with a note; this never blocks done. Change is in %, negative = faster."""
 run=Path(run);notes=[]
 def doc(name):
  if not isinstance(name,str):return None
  try:return load(run/evidence_path(run,name))
  except (OSError,ValueError,SystemExit):notes.append(f'cannot read {name}');return None
 s4=doc(f'cand/{c}/S4.json') or {}
 micro=doc(s4.get('micro_file'));hits=doc(s4.get('hit_share_file'))
 if micro is None:notes.append('no micro_file (waived or missing)')
 if hits is None:notes.append('no hit_share_file (waived or missing)')
 per_m=[dict(M=r.get('M'),cold=r.get('timing',{}).get('cold',{}).get('speedup'),hot=r.get('timing',{}).get('hot',{}).get('speedup'))
        for r in (micro or {}).get('rows',[]) if isinstance(r,dict)]
 bound=hits.get('gain_bound') if hits else None
 measured={}
 for p,m in G['primary']:
  row=analysis.get('results',{}).get(f'{p}:{m}',{})
  measured[f'{p}:{m}']=dict(change_pct=row.get('change_pct'),lower95_pct=row.get('lower95_pct'),upper95_pct=row.get('upper95_pct'),verdict=row.get('verdict'))
 realized={k:(-v['change_pct']/(100*bound) if bound and isinstance(v['change_pct'],(int,float)) else None) for k,v in measured.items()}
 return dict(schema=1,candidate=c,kind='prediction_vs_actual',
  micro=dict(per_m=per_m,source=s4.get('micro_file')),
  bound=dict(op_time_share=hits.get('op_time_share') if hits else None,op_speedup=hits.get('op_speedup') if hits else None,
             hit_share=hits.get('hit_share') if hits else None,gain_bound_pct=None if bound is None else 100*bound,source=s4.get('hit_share_file')),
  measured=measured,realized_over_bound=realized,notes=notes,
  use='S7 report three-level table (L5) and calibration of S3 rule 3 budgets (N4); not a gate')

def validate_perf(run,data,G,files,expected_n):
 results=data.get('results',{})
 invalid=data.get('invalid_pairs')
 if not isinstance(invalid,list):die('S5 needs invalid_pairs from analyze_perf.ab')
 phases=G.get('ni_phases') or sorted({p for p,_ in G['primary']}|{'P1'})
 gates=[(f'{p}:{m}','primary',None) for p,m in G['primary']]
 gates += [(f'{p}:{m}','ni',thr*100) for p,m,thr in G.get('ni_phase',[])]
 gates += [(f'{p}:{m}','ni',thr*100) for p in phases for m,thr in G['ni']]
 seen=set();gates=[g for g in gates if not (g[0] in seen or seen.add(g[0]))]   # first role wins, as in analyze_perf
 used=data.get('gates_used')
 if used is not None and (used.get('ni')!=G['ni'] or used.get('primary')!=G['primary'] or used.get('gate_profile',G.get('gate_profile','kernel'))!=G.get('gate_profile','kernel')):
  die('S5 analysis was made with other gates than this S5 contract (site snapshot plus its GATES revisions and gate_profile)')
 # 新增：按冻结规则独立重算容错项，拒绝与分析记录不一致的规则。
 from analyze_perf import ni_exceptions
 if (used or {}).get('ni_policy')!=G.get('ni_policy'):die('S5 NI policy mismatch')
 exceptions=ni_exceptions(results,G)
 passed=not invalid
 for key,role,threshold in gates:
  row=results.get(key,{})
  if row.get('role')!=role:die(f'S5 missing or wrong role for {key}')
  if row.get('verdict')=='数据不足':passed=False;continue
  upper=number(row.get('upper95_pct'),f'S5 {key}.upper95_pct')
  pairs=row.get('pairs')
  if type(pairs) is not int or pairs<2:die(f'S5 {key}: invalid pair count')
  if role=='primary':
   word='达到3%目标' if upper<=-3 else '≥1%改善' if upper<=-1 else '确认改善' if upper<0 else '证据不足'
  elif key in exceptions:word='容错通过'  # 新增：两个主指标不使用容错。
  else:word='非劣通过' if upper<=threshold else '证据不足'
  if G.get('ni_policy') and pairs!=expected_n:passed=False
  if row.get('verdict')!=word:die(f'S5 {key}: verdict contradicts frozen gate bound')
  passed=passed and word!='证据不足'
 expected='性能通过' if passed else '性能未通过'
 if data.get('overall')!=expected:die('S5 overall contradicts analysis gate results')
 if passed:
  if len(data.get('base',[]))!=expected_n or len(data.get('cand',[]))!=expected_n:
   die(f'S5 pass requires the frozen S1 N={expected_n} pairs')
  if any(results[key].get('pairs')!=expected_n for key,_,_ in gates):
   die('S5 pass requires all planned pairs in every gate')
  mechanism=document(reference(run,data.get('mechanism_file'),files))
  if mechanism.get('verified') is not True or not mechanism.get('sources'):
   die('S5 pass requires verified mechanism evidence and sources')
  if not isinstance(mechanism['sources'],list):die('S5 mechanism sources must be a list')
  for source in mechanism['sources']:reference(run,source,files)
 return 'pass' if passed else 'fail'

def pct(x,signed=True):return '—' if not isinstance(x,(int,float)) or isinstance(x,bool) else (f'{x:+.2f}' if signed else f'{x:.2f}')

def combination_record(run,st,c,analysis,G):
 """B3 D5 report input: each component's own S5 estimate, their sum (the expectation if gains simply add), and the
 combination as measured, per primary metric. Change in %, negative = faster. Not a gate; S7 must reproduce the table."""
 run=Path(run);parts=combination_of(st,c);rows=[]
 own={p:(document(run/f'cand/{p}/S5/analysis.json').get('results') or {}) for p in parts}
 for p_,m in G['primary']:
  key=f'{p_}:{m}';comp={}
  for p in parts:
   r=own[p].get(key) or {}
   comp[p]=dict(change_pct=r.get('change_pct'),lower95_pct=r.get('lower95_pct'),upper95_pct=r.get('upper95_pct'),verdict=r.get('verdict'))
  vals=[v['change_pct'] for v in comp.values()]
  expected=sum(vals) if all(isinstance(v,(int,float)) and not isinstance(v,bool) for v in vals) else None
  r=(analysis.get('results') or {}).get(key) or {}
  measured=dict(change_pct=r.get('change_pct'),lower95_pct=r.get('lower95_pct'),upper95_pct=r.get('upper95_pct'),verdict=r.get('verdict'))
  gap=measured['change_pct']-expected if expected is not None and isinstance(measured['change_pct'],(int,float)) else None
  rows.append(dict(metric=key,components=comp,expected_sum_pct=expected,measured=measured,measured_minus_expected_pp=gap))
 def cell(v):return f"{pct(v['change_pct'])}% [{pct(v['lower95_pct'])}, {pct(v['upper95_pct'])}]"
 table=['| 主目标 | '+' | '.join(f'{p} 单独' for p in parts)+' | 相加预期 | 组合实测 | 实测−预期 |',
        '|'+'---|'*(len(parts)+4)]
 table+=[f"| {r['metric']} | "+' | '.join(cell(r['components'][p]) for p in parts)+
         f" | {pct(r['expected_sum_pct'])}% | {cell(r['measured'])} | {pct(r['measured_minus_expected_pp'])}pp |" for r in rows]
 return dict(schema=1,kind='combination_s5',candidate=c,components=parts,rows=rows,table_md=table,
             note='变化为百分比，负数为更快；相加预期是各组成部分单独 S5 估计直接相加。差距大时在 S7 报告解释（例如两项优化同一段时间、互相抵消）',
             use='S7 report.md must contain table_md line by line; not a gate')

def validate_kb_lookup(run):
 """S3 step 0: every kernel >= min_pct of GPU time was looked up; every hit has a conclusion; ids exist."""
 import kb as kbmod
 doc=document(run/'S3/kb-lookup.json')
 if doc.get('kind')!='kb_lookup' or not isinstance(doc.get('rows'),list):die('S3 kb-lookup.json must be the output of kb.py lookup')
 min_pct=number(doc.get('min_pct'),'S3 kb-lookup min_pct')
 if min_pct>1:die('S3 kb-lookup min_pct must be <= 1 (every kernel >=1% of GPU time)')
 if doc.get('kernels_csv_sha256')!=sha(run/'S2/kernels.csv'):die('S3 kb-lookup was made from a different S2/kernels.csv')
 if doc.get('site_sha256')!=sha(run/'site.json'):die("S3 kb-lookup must be made with --site <run>/site.json (environment check against entry constraints)")
 rows={r.get('kernel'):r for r in doc['rows'] if isinstance(r,dict)}
 need=[k for k,p in kbmod.kernel_shares(run/'S2/kernels.csv').items() if p>=min_pct]
 missing=[k for k in need if k not in rows]
 if missing:die(f'S3 kb-lookup misses kernels: {missing[:3]}')
 known=kbmod.known_ids()
 for name,r in rows.items():
  hits=r.get('hits')
  if not isinstance(hits,list):die(f'S3 kb-lookup {name}: hits must be a list')
  c=r.get('conclusion')
  if not isinstance(c,str) or not c.strip() or (hits and c.strip()=='知识库无相关条目'):
   die(f'S3 kb-lookup {name}: write a conclusion for its {len(hits)} knowledge hit(s)')
  for h in hits:
   if not isinstance(h,dict) or h.get('id') not in known:die(f'S3 kb-lookup {name}: unknown knowledge entry {h!r:.80}')
 # GATES revision 2026-11-27: memory / kv_pool entries are reviewed whether or not their kernels are hot
 mem=doc.get('memory_entries')
 if not isinstance(mem,list):die('S3 kb-lookup lacks memory_entries; regenerate it with the current kb.py lookup')
 want={e['id'] for _,_,e in kbmod.load_entries(kbmod.default_kb()) if kbmod.MEMORY_TAGS & set(e.get('tags') or [])}
 have={r.get('id') for r in mem if isinstance(r,dict)}
 if want-have:die(f'S3 kb-lookup memory_entries misses {sorted(want-have)[:3]}')
 for r in mem:
  if r.get('id') not in known:die(f"S3 kb-lookup memory_entries: unknown knowledge entry {r.get('id')}")
  c=r.get('conclusion')
  if not isinstance(c,str) or not c.strip():
   die(f"S3 kb-lookup memory_entries {r['id']}: write a conclusion (is it in this run's SGLang, did P3 saturate, is it a candidate)")

def validate_kb_methods(run):
 """S3 step 0: every non-retired S3 method was listed for this run and answered; nothing forces execution."""
 import kb as kbmod
 doc=document(run/'S3/methods.json')
 if doc.get('kind')!='kb_methods' or doc.get('stage')!='S3' or not isinstance(doc.get('rows'),list):
  die('S3 methods.json must be the output of kb.py methods --stage S3')
 if doc.get('site_sha256')!=sha(run/'site.json'):die('S3 methods.json must be made with --site <run>/site.json')
 rows={r.get('id'):r for r in doc['rows'] if isinstance(r,dict)}
 need={r['id'] for r in kbmod.method_rows(kbmod.default_kb(),'S3',pending=bool(doc.get('pending')))}
 missing=sorted(need-set(rows))
 if missing:die(f'S3 methods.json misses methods: {missing[:3]} (regenerate with kb.py methods)')
 known=kbmod.known_method_ids()
 for mid,r in rows.items():
  if mid not in known:die(f'S3 methods.json: unknown method {mid!r:.80}')
  resp=r.get('response')
  if not isinstance(resp,dict) or resp.get('action') not in ('executed','skipped'):
   die(f'S3 methods.json {mid}: answer it with response.action executed or skipped')
  key='result' if resp['action']=='executed' else 'reason'
  if not isinstance(resp.get(key),str) or not resp[key].strip():die(f'S3 methods.json {mid}: {resp["action"]} needs a non-empty {key}')
  c=resp.get('candidates',[])
  if not isinstance(c,list) or not all(isinstance(x,str) and x.strip() for x in c):die(f'S3 methods.json {mid}: candidates must be a list of candidate ids')

def validate_kb_closed(run):
 """S3 step 0: every closed direction relevant to this run was listed and answered. A soft constraint: S3 may
 reopen any of them, it only has to say which reopen condition holds and which candidates take it up."""
 import kb as kbmod
 doc=document(run/'S3/closed.json')
 if doc.get('kind')!='kb_closed' or not isinstance(doc.get('rows'),list):die('S3 closed.json must be the output of kb.py closed')
 min_pct=number(doc.get('min_pct'),'S3 closed.json min_pct')
 if min_pct>1:die('S3 closed.json min_pct must be <= 1 (every kernel >=1% of GPU time)')
 if doc.get('kernels_csv_sha256')!=sha(run/'S2/kernels.csv'):die('S3 closed.json was made from a different S2/kernels.csv')
 if doc.get('site_sha256')!=sha(run/'site.json'):die('S3 closed.json must be made with --site <run>/site.json')
 rows={r.get('id'):r for r in doc['rows'] if isinstance(r,dict)}
 kb=kbmod.default_kb()
 need={r['id'] for r in kbmod.closed_rows(kb,kbmod.kernel_shares(run/'S2/kernels.csv'),min_pct,None,pending=False)}
 missing=sorted(need-set(rows))
 if missing:die(f'S3 closed.json misses closed directions: {missing[:3]} (regenerate with kb.py closed)')
 known=kbmod.known_closed_ids(kb)
 for cid,r in rows.items():
  if cid not in known:die(f'S3 closed.json: unknown closed direction {cid!r:.80}')
  resp=r.get('response')
  if not isinstance(resp,dict) or resp.get('action') not in kbmod.CLOSED_ACTIONS:
   die(f'S3 closed.json {cid}: answer it with response.action avoided or reopened')
  if not isinstance(resp.get('reason'),str) or not resp['reason'].strip():
   die(f'S3 closed.json {cid}: {resp["action"]} needs a non-empty reason'
       +(' (which reopen condition holds, or why the closing numbers do not apply here)' if resp['action']=='reopened' else ''))
  if resp['action']=='reopened':
   c=resp.get('candidates')
   if not isinstance(c,list) or not c or not all(isinstance(x,str) and x.strip() for x in c):
    die(f'S3 closed.json {cid}: reopened needs candidates, the candidate ids that take the direction up again')

def validate_kb_refs(data):
 import kb as kbmod
 refs=data.get('kb_refs')
 if not isinstance(refs,list):die('S4 needs kb_refs: knowledge entries consulted, [{"id": ..., "use": ...}], or [] if none')
 known=kbmod.known_ids()
 for r in refs:
  if not isinstance(r,dict) or not isinstance(r.get('use'),str) or not r['use'].strip():die('S4 kb_refs items need id and use')
  if r.get('id') not in known:die(f"S4 kb_refs: unknown knowledge entry {r.get('id')}")

def validate_domain(run,st,c,data,files):
 """B3 D6: a dispatch candidate's micro.py rows cover exactly the shape domain declared before measuring."""
 rec=st['cands'][c].get('domain');name=domain_file(c)
 if not rec or not (Path(run)/name).exists():
  die(f'dispatch S4 needs the shape domain declared first: run.py declare-domain --run R --candidate {c} --m ... --reason ...; '
      'or waivers.domain with the user\'s reason')
 reference(run,name,files)
 if sha(Path(run)/name)!=rec['sha256']:die(f'{name} changed after declaration; start a new candidate id')
 domain=document(Path(run)/name)
 if domain.get('declared_at')!=rec['declared_at']:die(f'{name} declared_at differs from state.json')
 mname=data.get('micro_file')
 if not isinstance(mname,str):die('dispatch S4 needs micro_file measured over the declared shape domain')
 micro=document(reference(run,mname,files))
 rows=micro.get('rows')
 if not isinstance(rows,list) or not rows or not all(isinstance(r,dict) for r in rows):die('micro_file has no rows; rerun micro.py over the declared domain')
 ms=sorted(r.get('M') for r in rows if type(r.get('M')) is int)
 if len(ms)!=len(rows) or ms!=domain['M']:
  die(f"micro rows cover M={ms}, declared domain is M={domain['M']}: measure exactly the declared domain "
      '(micro.py --m-values); to change the domain start a new candidate id')
 meta=micro.get('metadata') or {}
 for key in ('N','K'):
  if domain.get(key) is not None and meta.get(key) not in domain[key]:die(f'micro metadata {key}={meta.get(key)} outside declared {key}={domain[key]}')
 # Order proof: micro.py writes its freeze record (with created_at) before any timing; the output pins its sha256.
 freeze=micro.get('freeze')
 if not isinstance(freeze,dict) or not isinstance(freeze.get('path'),str):die('micro_file lacks its freeze record; rerun micro.py')
 fpath=Path(freeze['path'])
 if fpath.is_absolute():
  try:fpath=fpath.resolve().relative_to(Path(run).resolve())
  except ValueError:die('micro freeze record must be inside the run')
 fname=reference(run,str(fpath),files)
 if sha(fname)!=freeze.get('sha256'):die('micro freeze record does not match the sha256 in micro_file')
 created=document(fname).get('created_at')
 if not isinstance(created,str):die('micro freeze record has no created_at; rerun with the current templates/candidate/micro.py')
 try:measured=datetime.fromisoformat(created);declared=datetime.fromisoformat(domain['declared_at'])
 except (TypeError,ValueError):die('shape domain or micro freeze time is not ISO 8601')
 if measured.tzinfo is None or declared.tzinfo is None:die('shape domain and micro freeze times need a timezone')
 if not declared<measured:die(f"shape domain declared at {domain['declared_at']}, after micro measurement started at {created}; "
                              'declare first, then measure (new candidate id)')
 return domain,micro

def harmonic(pairs):
 """[(weight, speedup)] -> total-time speedup sum(w)/sum(w/s); None if nothing to weigh."""
 pairs=[(w,x) for w,x in pairs if w>0 and isinstance(x,(int,float)) and x>0]
 return sum(w for w,_ in pairs)/sum(w/x for w,x in pairs) if pairs else None

def domain_report(run,c,domain,micro,data):
 """B3 D6 report (no gate): speedup at each declared M, and the aggregate weighted by S4 hit counts."""
 hits={};outside=0;note=None;name=data.get('hit_share_file')
 if isinstance(name,str) and (Path(run)/name).exists():
  for r in document(Path(run)/name).get('rows') or []:
   m=(r.get('shape') or {}).get('M') if isinstance(r,dict) and isinstance(r.get('shape'),dict) else None
   h=r.get('hit') if isinstance(r,dict) else None
   if type(m) is not int or type(h) is not int:continue
   if m in domain['M']:hits[m]=hits.get(m,0)+h
   else:outside+=h
  if not hits:note='hit_share_file has no hits inside the declared domain: weighted aggregate not computed'
 else:note='no hit_share_file (waived): only the equal-weight aggregate is reported'
 per=[]
 for r in sorted(micro['rows'],key=lambda r:r['M']):
  t=r.get('timing') or {}
  per.append(dict(M=r['M'],cold_speedup=(t.get('cold') or {}).get('speedup'),
                  hot_speedup=(t.get('hot') or {}).get('speedup'),hits=hits.get(r['M'],0)))
 agg={}
 for mode in ('cold','hot'):
  agg[mode]=dict(equal_weight=harmonic([(1,x[f'{mode}_speedup']) for x in per]),
                 hit_weighted=harmonic([(x['hits'],x[f'{mode}_speedup']) for x in per]) if hits else None)
 return dict(schema=1,kind='s4_domain_report',candidate=c,gate=None,
             domain=dict(M=domain['M'],N=domain.get('N'),K=domain.get('K')),per_m=per,aggregate=agg,
             hits_in_domain=sum(hits.values()),hits_outside_domain=outside,
             method='aggregate = sum(w)/sum(w/speedup), i.e. the total-time speedup; w = 1 or S4 hit count at that M',
             note=note)

def validate_s4(run,data,site,files,st=None,c=None):
 """TODO L1/L2 S4 gates. Each needs its evidence file; a user waiver must name the reason."""
 validate_kb_refs(data)
 G=site['gates'];waivers=data.get('waivers',{})
 if not isinstance(waivers,dict):die('S4 waivers must be an object {gate: reason}')
 def waived(gate):
  reason=waivers.get(gate)
  if reason is None:return False
  if not isinstance(reason,str) or not reason.strip():die(f'S4 waiver for {gate} needs a reason')
  return True
 # L1: reference-error gate from micro.py
 if not waived('reference'):
  name=data.get('micro_file')
  if not isinstance(name,str):die('S4 needs micro_file (micro.py output with the reference gate), or waivers.reference')
  micro=document(reference(run,name,files))
  ref=micro.get('reference')
  if micro.get('fixture_identity_smoke') or not isinstance(ref,dict):die('S4 micro_file must be a real-layer micro.py v2 output')
  if ref.get('kind')=='discrete':
   if not isinstance(data.get('discrete_check_file'),str):die('discrete reference needs discrete_check_file')
   reference(run,data['discrete_check_file'],files)
  elif ref.get('passed') is not True:die(f"S4 reference gate failed at M={ref.get('failed_m')}")
  elif ref.get('err_ratio')!=G['ref_err_ratio']:die(f"micro.py --ref-err-ratio {ref.get('err_ratio')} differs from gates.ref_err_ratio {G['ref_err_ratio']}")
 # L17 point 5: with its switch off the candidate code path must reproduce the original bit for bit
 if not waived('switch_off'):
  name=data.get('micro_file')
  if not isinstance(name,str):die('S4 needs micro_file with the switch-off check, or waivers.switch_off')
  off=document(reference(run,name,files)).get('switch_off')
  if not isinstance(off,dict):die('S4 micro_file lacks switch_off; implement candidate_off in micro.py and rerun')
  if off.get('passed') is not True:die(f"S4 switch-off check failed at M={off.get('failed_m')}: with the switch off the candidate path is not bit-exact with the original")
 # L2: launch command freshness, then two-way hit share
 if not waived('launch_confirmation'):
  name=data.get('launch_confirmation_file')
  if not isinstance(name,str):die('S4 needs launch_confirmation_file (the confirmation drive.py smoke --candidate used), or waivers.launch_confirmation')
  try:validate_launch_confirmation(reference(run,name,files),site)
  except ValueError as e:die(str(e))
 if not waived('hit_share'):
  name=data.get('hit_share_file')
  if not isinstance(name,str):die('S4 needs hit_share_file (drive.py smoke --candidate output), or waivers.hit_share')
  hits=document(reference(run,name,files))
  if hits.get('passed') is not True:die('S4 hit share gate failed: '+'; '.join(hits.get('failures',[])))
  share=number(hits.get('hit_share'),'hit_share');bound=number(hits.get('gain_bound'),'gain_bound')
  if share<G['hit_share_min'] or bound<G['hit_gain_bound_min']:die('S4 hit share below site gates')
 # B3 D6: dispatch candidates are scored over a shape domain declared before measuring
 if data.get('development_type')=='dispatch' and not waived('domain'):return validate_domain(run,st,c,data,files)

def validate_combination_s4(run,st,c,data,site,files):
 """B3 D5 S4 of a combination: components' micro-benchmarks are reused on the same baseline and must be redone after a
 baseline change; the combination redoes the smoke, each component's hit share (each passes the S4 gates) and the
 whole switch-off check (combo_off.py: every switch off, all patches loaded, bit-exact with the original)."""
 run=Path(run);G=site['gates'];cand=st['cands'][c];parts=combination_of(st,c)
 validate_kb_refs(data)
 waivers=data.get('waivers',{})
 if not isinstance(waivers,dict):die('S4 waivers must be an object {gate: reason}')
 for gate,reason in waivers.items():
  if gate in ('reference','switch_off','domain'):die(f'combination S4 cannot waive {gate}')
  if not isinstance(reason,str) or not reason.strip():die(f'S4 waiver for {gate} needs a reason')
 spec=f'cand/{c}/components.json';reference(run,spec,files)
 if sha(run/spec)!=cand.get('components_sha256') or document(run/spec).get('components')!=parts:
  die(f'{spec} changed after cand --combine; start a new combination id')
 fresh=data.get('component_micro_files') or {}
 if not isinstance(fresh,dict) or set(fresh)-set(parts):die('component_micro_files must map component ids to micro.py outputs')
 used={}
 for p in parts:
  rec=st['cands'][p]['stages']['S4']
  same=rec.get('baseline')==cand['evaluated_baseline'] and rec.get('baseline_revision')==cand['evaluated_revision']
  if same and p not in fresh:
   name=document(run/f'cand/{p}/S4.json').get('micro_file')
   if not isinstance(name,str) or name not in rec['evidence']:die(f'{p}: no micro_file registered in its S4; it cannot be reused')
   used[p]=document(reference(run,name,files));continue
  if p not in fresh:
   die(f"{p}: its micro-benchmark was measured on baseline {rec.get('baseline')} rev {rec.get('baseline_revision')}, "
       f"this combination is evaluated on {cand['evaluated_baseline']} rev {cand['evaluated_revision']}: rerun micro.py for {p} "
       'on the current baseline and list it in component_micro_files')
  micro=document(reference(run,fresh[p],files));ref=micro.get('reference') or {}
  if micro.get('fixture_identity_smoke') or ref.get('passed') is not True or ref.get('err_ratio')!=G['ref_err_ratio']:
   die(f'{p}: fresh micro_file must pass the reference gate with gates.ref_err_ratio')
  if (micro.get('switch_off') or {}).get('passed') is not True:die(f'{p}: fresh micro_file switch-off check not passed')
  freeze=micro.get('freeze') or {};fpath=Path(str(freeze.get('path','')))
  if fpath.is_absolute():
   try:fpath=fpath.resolve().relative_to(run.resolve())
   except ValueError:die(f'{p}: micro freeze record must be inside the run')
  fname=reference(run,str(fpath),files)
  if sha(fname)!=freeze.get('sha256'):die(f'{p}: micro freeze record does not match its sha256')
  try:measured=datetime.fromisoformat(document(fname).get('created_at'));started=datetime.fromisoformat(cand.get('started_utc'))
  except (TypeError,ValueError):die(f'{p}: fresh micro freeze or combination start time missing or not ISO 8601')
  if not started<measured:die(f'{p}: fresh micro_file was measured before this combination started; measure it again')
  used[p]=micro
 # whole switch-off check
 name=data.get('switch_off_file')
 if not isinstance(name,str):die(f'combination S4 needs switch_off_file from bin/combo_off.py --run R --candidate {c}')
 off=document(reference(run,name,files))
 if off.get('kind')!='combo_switch_off' or off.get('candidate')!=c or off.get('components')!=parts or off.get('components_sha256')!=cand['components_sha256']:
  die('switch_off_file is not combo_off.py output for this combination')
 if off.get('passed') is not True:die('combination switch-off check failed: '+'; '.join(off.get('failures',[])))
 rows={r.get('id'):r for r in off.get('rows',[]) if isinstance(r,dict)}
 for p in parts:
  ms=sorted(r.get('M') for r in used[p].get('rows',[]) if isinstance(r,dict))
  if p not in rows or sorted(rows[p].get('M') or [])!=ms:die(f'switch_off_file does not cover {p} at M={ms}; rerun combo_off.py (with --micro for fresh files)')
 # launch freshness and per-component hit share
 if 'launch_confirmation' not in waivers:
  name=data.get('launch_confirmation_file')
  if not isinstance(name,str):die('S4 needs launch_confirmation_file (the confirmation drive.py smoke --candidate used), or waivers.launch_confirmation')
  try:validate_launch_confirmation(reference(run,name,files),site)
  except ValueError as e:die(str(e))
 if 'hit_share' not in waivers:
  name=data.get('hit_share_file')
  if not isinstance(name,str):die('S4 needs hit_share_file (drive.py smoke --candidate output), or waivers.hit_share')
  hits=document(reference(run,name,files))
  comps=hits.get('components')
  if hits.get('kind')!='combination_hit_share' or not isinstance(comps,dict) or sorted(comps)!=sorted(parts):
   die('combination hit_share_file must report every component (drive.py smoke --candidate on the combination)')
  for p in parts:
   r=comps[p]
   if r.get('passed') is not True:die(f'S4 hit share gate failed for component {p}: '+'; '.join(r.get('failures',[])))
   if number(r.get('hit_share'),f'{p} hit_share')<G['hit_share_min'] or number(r.get('gain_bound'),f'{p} gain_bound')<G['hit_gain_bound_min']:
    die(f'S4 hit share of component {p} below site gates')
  if hits.get('passed') is not True:die('S4 combination hit share failed: '+'; '.join(hits.get('failures',[])))

def validate_split(s):
 """B3 D1: runs with the holdout split freeze disjoint development and holdout question lists covering the quality set."""
 lists=isinstance(s,dict) and all(isinstance(s.get(k),list) and all(type(i) is int and i>=0 for i in s[k]) for k in ('dev','holdout'))
 if not lists or not isinstance(s.get('rule'),str) or not s['rule'].strip() or type(s.get('seed')) is not int:
  die('S0 freeze.json needs quality_split with rule, seed, dev and holdout question lists (drive.py freeze)')
 dev,hold=s['dev'],s['holdout']
 if sorted(dev+hold)!=list(range(len(dev)+len(hold))) or (len(dev),len(hold))!=(s.get('dev_size'),s.get('holdout_size')) or min(len(dev),len(hold))<2:
  die('S0 quality_split lists must be disjoint, cover every question once and match dev_size/holdout_size')

def holdout_questions(run,st,data,stage):
 """B3: on runs with the holdout split, S1 quality A/A and the S6 gate use exactly the frozen holdout questions."""
 if not st.get('holdout'):return
 n=load(Path(run)/'S0/freeze.json')['quality_split']['holdout_size']
 if data.get('questions')!=n:die(f'{stage} quality must cover exactly the {n} frozen holdout questions, got {data.get("questions")}')

def validate_quality(run,data,G,files):
 consistency(data,['base','cand'])
 acc=data.get('accuracy',{});trunc=data.get('truncation',{})
 lower=min(number(acc.get(k),f'S6 accuracy.{k}') for k in ('t_lower95_pp','boot_lower95_pp'))
 upper=max(number(trunc.get(k),f'S6 truncation.{k}') for k in ('t_upper95_pp','boot_upper95_pp'))
 flags={'accuracy_ok':lower>=G['acc_lower_pp'],'truncation_ok':upper<=G['trunc_upper_pp']}
 for key,value in flags.items():
  if data.get('gate',{}).get(key) is not value:die(f'S6 {key} contradicts frozen gate bounds')
 passed=all(flags.values());expected='质量统计非劣通过' if passed else '质量非劣未通过'
 if data.get('verdict')!=expected:die('S6 verdict contradicts analysis gate results')
 probe=data.get('long_context_probe_file')
 metadata=data.get('long_context_probe',{})
 if probe is None and isinstance(metadata,dict):probe=metadata.get('file')
 path=reference(run,probe,files)
 if isinstance(metadata,dict) and metadata.get('sha256') is not None and sha(path)!=metadata['sha256']:
  die('long-context probe sha256 mismatch')
 if not path.stat().st_size:die('long-context probe is empty')
 return 'pass' if passed else 'fail'

def check_server_args_contract(run,c,contract):
 """server_args.json is pinned by the stage contracts: the S5 contract must name the current file, or none if absent."""
 path=Path(run)/f'cand/{c}/{SERVER_ARGS_FILE}';key=[k for k in (contract or {}).get('files',{}) if Path(k).name==SERVER_ARGS_FILE and Path(k).parent.name==c]
 if path.is_file():
  if not key or contract['files'][key[0]]!=sha(path):die(f'cand/{c}/{SERVER_ARGS_FILE} differs from the one the S5 contract recorded')
 elif key:die(f'cand/{c}/{SERVER_ARGS_FILE} was removed after the S5 contract recorded it')

PORT_USE='移植代码'
def s3_package_sha(run,entry):
 """package_sha256 S3/kb-lookup.json recorded for a knowledge entry (kernel hits or memory_entries), else None."""
 p=Path(run)/'S3/kb-lookup.json'
 if not p.is_file():return None
 doc=load(p)
 for r in doc.get('rows') or []:
  for h in r.get('hits') or []:
   if isinstance(h,dict) and h.get('id')==entry and h.get('package_sha256'):return h['package_sha256']
 for r in doc.get('memory_entries') or []:
  if isinstance(r,dict) and r.get('id')==entry and r.get('package_sha256'):return r['package_sha256']
 return None

def validate_port(run,st,c,data,files):
 """GATES revision 2026-11-27 item 4: a candidate whose kb_refs say it ports a knowledge entry's code ("移植代码") records
 how it was ported; the entry was reviewed at S3 and its package is unchanged since S3/kb-lookup.json."""
 refs=[r.get('id') for r in data.get('kb_refs') or [] if isinstance(r,dict) and PORT_USE in str(r.get('use',''))]
 if not refs:
  if data.get('port_of') is not None or data.get('port') is not None:die(f'S4 port_of/port need a kb_refs item whose use is "{PORT_USE}"')
  return
 if len(set(refs))!=1:die(f'S4 kb_refs: one candidate ports one knowledge entry, got {sorted(set(refs))}')
 entry=refs[0];recorded=s3_package_sha(run,entry)
 if recorded is None:die(f'{entry} is not in S3/kb-lookup.json with its package_sha256: a ported entry must be reviewed at S3 (kb.py lookup)')
 import kb as kbmod;kb_validate=kbmod.kb_validate
 found=[(w,p,e) for w,p,e in kbmod.load_entries(kbmod.default_kb(),pending=True) if p.name==entry]
 if not found:die(f'knowledge entry {entry} not found')
 _,pkg,e=found[0]
 if kb_validate.package_sha256(pkg)!=recorded:die(f'knowledge package {entry} changed since S3/kb-lookup.json')
 if data.get('port_of')!=entry:die(f'S4 of a ported entry needs port_of: {entry}')
 if data.get('development_type')!=e.get('category'):die(f"S4 of a ported entry keeps the entry's development_type: {e.get('category')}")
 port=data.get('port')
 if not isinstance(port,dict):die('S4 of a ported entry needs port: {sglang_branch, sglang_commit, patches: [...]}')
 for key in ('sglang_branch','sglang_commit'):
  if not isinstance(port.get(key),str) or not port[key].strip():die(f'S4 port needs {key}')
 pinned=(load(Path(run)/'sglang-source.json').get('state') or {}) if (Path(run)/'sglang-source.json').is_file() else {}
 if pinned.get('commit') and pinned['commit']!=port['sglang_commit']:
  die(f"S4 port sglang_commit {port['sglang_commit'][:12]} is not the SGLang commit this run pinned ({pinned['commit'][:12]})")
 want=[x['path'] for x in e.get('code',[]) if x.get('kind')=='patch']
 rows=port.get('patches')
 if not isinstance(rows,list) or sorted(r.get('path') for r in rows if isinstance(r,dict))!=sorted(want):die(f'S4 port.patches must list every patch of the package once: {want}')
 for r in rows:
  if r.get('applied') not in ('direct','manual'):die(f"S4 port patch {r.get('path')}: applied must be direct or manual")
  if r['applied']=='manual' and (not isinstance(r.get('conflict_files'),list) or not r['conflict_files'] or not isinstance(r.get('note'),str) or not r['note'].strip()):
   die(f"S4 port patch {r['path']}: a manual port needs conflict_files and note (how the conflict was resolved)")
 files.append('S3/kb-lookup.json')

def validate_candidate_extras(run,st,c,data,site):
 """At done S4: port record (GATES 2026-11-27), appended server args and gate_profile memory evidence (2026-11-26)."""
 files=[];run=Path(run)
 validate_port(run,st,c,data,files)
 # 修改：独立候选源码必须与启动时一致，并纳入 S4 的正式证据哈希。
 source_record=run/f'cand/{c}/sglang-source.json'
 if source_record.is_file():
  selected=document(source_record);source=selected.get('sglang')
  if not isinstance(source,dict) or not isinstance(selected.get('state'),dict):
   die(f'{source_record}: invalid candidate SGLang source record')
  if sglang_source_state({'sglang':source})!=selected['state']:
   die(f'{source_record}: candidate SGLang source changed')
  if data.get('candidate_sglang_source_sha256')!=sha(source_record):
   die(f'S4.json needs candidate_sglang_source_sha256 of cand/{c}/sglang-source.json')
  launches=list((run/f'cand/{c}/S4-smoke').rglob('launch.json'))
  if not launches or any(document(path).get('candidate_sglang_source')!=selected['state'] for path in launches):
   die(f'cand/{c}/S4-smoke must launch the pinned candidate SGLang source')
  files.append(f'cand/{c}/sglang-source.json')
 elif data.get('candidate_sglang_source_sha256'):
  die(f'S4.json names candidate_sglang_source_sha256 but cand/{c}/sglang-source.json is missing')
 path=run/f'cand/{c}/{SERVER_ARGS_FILE}'
 if path.is_file():
  try:candidate_server_args(path.parent,site['server']['args'])
  except ValueError as e:die(str(e))
  if data.get('server_args_sha256')!=sha(path):die(f'S4.json needs server_args_sha256 of cand/{c}/{SERVER_ARGS_FILE}')
  contract=run/f'cand/{c}/S4-smoke/smoke-frozen.json'
  if contract.is_file():check_server_args_contract(run,c,load(contract))
  files.append(f'cand/{c}/{SERVER_ARGS_FILE}')
 elif data.get('server_args_sha256'):die(f'S4.json names server_args_sha256 but cand/{c}/{SERVER_ARGS_FILE} is missing')
 if st['cands'][c].get('gate_profile')=='memory':
  name=f'cand/{c}/S4-memory.json';doc=document(reference(run,name,files));arms=doc.get('arms') or {}
  for arm in ('off','on'):
   r=arms.get(arm) or {};log=reference(run,r.get('log'),files)
   if sha(log)!=r.get('sha256'):die(f'{name}: {arm} log changed')
   if memory_launch_record(log)['max_total_num_tokens']!=r.get('max_total_num_tokens'):die(f'{name}: {arm} max_total_num_tokens contradicts its log')
  if not arms['on']['max_total_num_tokens']>arms['off']['max_total_num_tokens']:
   die(f"gate_profile memory: KV pool tokens {arms['off']['max_total_num_tokens']} -> {arms['on']['max_total_num_tokens']} did not increase; S4 fails")
 return files

def cmd_new(a):
 site=Path(a.site).resolve()
 if not site.exists():die(f'site config not found: {site}')
 if not re.fullmatch(r'[A-Za-z0-9._-]+',a.name):die('name: letters, digits, . _ - only')
 doc=document(site)  # Reject invalid JSON before creating any run artifacts.
 gpus=a.gpus or doc.get('gpus')
 if a.gpus is not None and not re.fullmatch(r'\d+(,\d+)*',a.gpus):die('--gpus: like 0,1 (nvidia-smi indices)')
 tp=next((doc['server']['args'][i+1] for i,x in enumerate(doc.get('server',{}).get('args',[])[:-1]) if x in('--tp-size','--tp')),None)
 if gpus and tp and str(tp).isdigit() and len(str(gpus).split(','))!=int(tp):die(f'--gpus {gpus} has {len(str(gpus).split(","))} cards but the server runs --tp-size {tp}')
 ask=set(filter(None,str(doc.get('gpus_ask_first','')).split(',')));hit=sorted(ask&set(str(gpus or '').split(',')),key=int)
 if hit and not (a.gpu_approval or '').strip():die(f'GPU {",".join(hit)} belong to other users on this host (site gpus_ask_first): ask the user first, then pass --gpu-approval with their words')
 root=Path(a.root).resolve() if a.root else runs_root(site)
 if inside_repo(root):die(f'{root} is inside the repo; runs hold experiment data and live outside it (set --root or PERF_AGENT_RUNS)')
 run=root/f"{time.strftime('%Y%m%d')}-{a.name}"
 if run.exists():die(f'{run} already exists')
 run.mkdir(parents=True,exist_ok=False)
 for d in ['freeze','S0','S1','S2','S3','cand']:(run/d).mkdir()
 snapshot=run/'site.json';snapshot.write_bytes(site.read_bytes())
 if a.gpus or a.port:
  s=load(snapshot)
  if a.gpus:s['gpus']=a.gpus
  if a.port:s['port']=a.port
  save(snapshot,s)
 st=dict(name=a.name,created=now(),site=str(snapshot),site_source=str(site),site_sha256=sha(snapshot),
  profile=dict(source=a.profile) if a.profile else None,
  stages={},cands={},current_cand=None,baseline=[],baseline_revision=0,baseline_provenance=[],history=[],
  holdout=dict(version=1,approved='2026-11-19'))
 if hit:st['gpu_approval']=dict(gpus=','.join(hit),user_response=a.gpu_approval,at=now())  # B3 development/holdout split; runs created before it lack this key
 write(run,st);print(run)

def cmd_launch_confirm(a):
 st=read(a.run);run=Path(a.run);site=load(st['site'])
 if not a.user_response.strip():die('--user-response: quote what the user answered')
 conf=dict(choice=a.choice,user_response=a.user_response,confirmed_at=now(),launch_sha256=launch_sha(site),
           sglang=site.get('sglang'),gpus=site['gpus'],server_args=site['server']['args'],server_env=site['server']['env'])
 try:conf['sglang_source']=sglang_source_state(site)
 except ValueError as e:conf['sglang_source']=dict(error=str(e))  # recorded; drive.py refuses to launch on an unreadable tree
 c=st.get('current_cand')
 if c and (run/f'cand/{c}/{SERVER_ARGS_FILE}').is_file():   # candidate arm appends these (GATES revision 2026-11-26)
  conf['candidate_server_args']=dict(candidate=c,add=candidate_server_args(run/f'cand/{c}',site['server']['args']))
  print(f"candidate {c} arm appends: {' '.join(conf['candidate_server_args']['add'])}")
 out=run/'launch-confirmation.json';save(out,conf)
 try:validate_launch_confirmation(out,site)
 except ValueError as e:out.unlink();die(str(e))
 print(out);print(sglang_source_summary(conf['sglang_source']))
 pinned=run/'sglang-source.json'
 if pinned.exists() and load(pinned)['state']!=conf['sglang_source']:
  print('WARNING: differs from the SGLang source this run pinned; drive.py will refuse. Tell the user; a changed source needs a new run.')

def cmd_use_default_launch(a):
 path=Path(a.site);site=document(path);d=default_launch()
 site['sglang']=d['sglang'];site['gpus']=d['gpus']
 site['server'].update(args=d['args'],env=d['env'],source=load(PKG/'config/launch-defaults.json')['server']['source'])
 save(path,site);print(f'{path}: SGLang {d["sglang"]["path"]}, default launch command written; review the rest of the site before `new`')

def baseline_label(st):
 """O+P16+AB(=A+B): a combination in the baseline is one unit that loads as its components."""
 return '+'.join(['O']+[f"{c}(={'+'.join(combination_of(st,c))})" if combination_of(st,c) else c for c in st['baseline']])

def cmd_status(a):
 st=read(a.run);run=Path(a.run)
 print(f"run       {st['name']}  (created {st['created']})")
 print(f"baseline  {baseline_label(st)}")
 if imported(st):print(f"profile   existing report: {st['profile']['source']}  (order S2 S3 S0 S1)")
 cur=sha(st['site']) if Path(st['site']).exists() else None
 if cur!=st['site_sha256']:print('WARNING   site config changed since `new`; a changed production config needs a new run')
 for s in order(st):
  r=st['stages'].get(s);print(f"  {s}  {'done '+r['at'] if r else '-'}")
 for c,info in st['cands'].items():
  mark='*' if c==st.get('current_cand') else ' '
  tag=f" [{info.get('gate_profile','kernel')}]"
  print(f" {mark}cand {c}{tag}: "+'  '.join(f"{s}={info['stages'][s].get('verdict','done')}" for s in CAND if s in info['stages']))
  if info.get('result')=='pass' and c not in st['baseline'] and not current_evaluation(st,info):
   print('    stale: evaluated on a different baseline; retest under a new candidate id')
 s,c=next_stage(st)
 if s is None:print(f'next      {c}');return
 print(f"next      {s}"+(f' (cand {c})' if c else '')+'  — see docs/STAGES.md')
 for f in required(s,c):print(f"  needs   {f}  {'(exists)' if (run/f).exists() else '(missing)'}")
 if s=='S1':print('  review  wait for user acceptance of baseline performance; record S1/review.json before done')
 if s=='S4':print('  gates   micro_file (reference gate), launch_confirmation_file (consumed by smoke), hit_share_file; dispatch: declare-domain before micro.py; see STAGES S4')
 print('  launch  before every drive.py stage that starts a server: ask the user which SGLang + launch command (default or custom), then run.py launch-confirm')
 if s=='S0':print('  review  search suitable benchmarks and wait for user selection before freezing; see docs/STAGES.md')
 v=' --verdict pass|fail' if s in VERDICT_STAGES else ''
 print(f"  then    python3 bin/run.py done --run {a.run} --stage {s}{v}")

def cmd_done(a):
 st=read(a.run);run=Path(a.run)
 check_integrity(run,st)
 s,c=next_stage(st)
 if s is None:die(c)
 if c and not current_evaluation(st,st['cands'][c]):die('candidate evidence is stale against current baseline')
 if a.stage!=s:die(f'expected stage {s}, got {a.stage}; stages only move forward')
 if s in VERDICT_STAGES and a.verdict not in ('pass','fail'):die(f'{s} needs --verdict pass|fail (use the GATES.md verdict)')
 if s not in VERDICT_STAGES and a.verdict:die(f'{s} takes no --verdict')
 files=[evidence_path(run,f) for f in required(s,c)+a.evidence]
 for name in required(s,c):
  if evidence_path(run,name)!=name:die(f'required evidence must not be redirected: {name}')
  if not (run/name).stat().st_size:die(f'required evidence is empty: {name}')
 if s=='S0':
  frozen=document(run/required(s,c)[0])
  selection=validate_benchmark_selection(run)
  if frozen.get('benchmark_selection_sha256')!=sha(selection):die('S0 freeze does not match benchmark selection')
  if st.get('holdout'):validate_split(frozen.get('quality_split'))
  files+=validate_stress_s0(run,frozen,load(st['site']))
 if s=='S4':
  development=document(run/required(s,c)[0])
  if combination_of(st,c):
   if development.get('development_type')!='combination':die('S4 of a combination needs development_type: combination')
   validate_combination_s4(run,st,c,development,load(st['site']),files);scored=None
  elif development.get('development_type') not in ('new_kernel','modify_kernel','dispatch'):
   die('S4 needs development_type: new_kernel, modify_kernel or dispatch')
  else:scored=validate_s4(run,development,load(st['site']),files,st,c)
  files+=validate_candidate_extras(run,st,c,development,load(st['site']))
  if scored:
   report=f'cand/{c}/S4-domain-report.json'
   save(run/report,domain_report(run,c,*scored,development));files.append(report)
 if s=='S3':validate_kb_lookup(run);validate_kb_methods(run);validate_kb_closed(run)
 if s=='S7' and st.get('holdout') and 'S6' in st['cands'][c]['stages']:
  n=load(run/f'cand/{c}/S6/holdout-usage.json')['use']
  if usage_sentence(n) not in (run/f'cand/{c}/report.md').read_text():die(f'S7 report.md must state "{usage_sentence(n)}"')
 if s=='S7' and combination_of(st,c):
  text=(run/f'cand/{c}/report.md').read_text()
  missing=[line for line in load(run/f'cand/{c}/S5/combination.json')['table_md'] if line not in text]
  if missing:die(f'S7 report.md of a combination must contain the table of cand/{c}/S5/combination.json (table_md), '
                 f'components alone, their sum and the combination measured; missing: {missing[0]}')
 if s=='S1':
  holdout_questions(run,st,validate_aa(run,document(run/'S1/aa.json'),load(st['site'])['gates'],files),'S1')
  validate_stress_s1(run,document(run/'S1/aa.json'),load(st['site']))
  validate_s1_review(run)
 if s=='S2':
  breakdown=document(run/'S2/breakdown.json')
  if breakdown.get('mode')=='kernel_only':
   if not imported(st):die('kernel-only S2 is accepted only for runs created with --profile; capture with batch markers')
   if not isinstance(breakdown.get('source'),str) or not breakdown['source'].strip():
    die('kernel-only S2 needs --source recorded (where the existing profile came from)')
  else:
   coverage=number(breakdown.get('coverage_pct'),'S2 coverage_pct')
   if breakdown.get('coverage_pass') is not True or not 95<=coverage<=100:
    die('S2 needs coverage_pass=true and GPU-time NVTX coverage >=95%')
 if s in VERDICT_STAGES:
  analysis=document(run/required(s,c)[0])
  if 'evaluated_baseline' in analysis and analysis['evaluated_baseline']!=st['baseline']:
   die(f'{s} analysis evaluated_baseline is stale')
  if 'baseline_revision' in analysis and (type(analysis['baseline_revision']) is not int or analysis['baseline_revision']!=st.get('baseline_revision',0)):
   die(f'{s} analysis baseline_revision is stale')
 if s=='S5':
  contract=run/f'cand/{c}/S5/ab-frozen.json';contract=load(contract) if contract.is_file() else {}
  G5=effective_gates(run,load(st['site'])['gates'],contract)   # GATES revisions recorded by this S5's contract only
  for name in sorted(contract.get('gates_revisions') or {}):files.append(f'freeze/{name}')
  import analyze_perf   # GATES revision 2026-11-26: the candidate's declared gate_profile picks the primary targets
  profile=st['cands'][c].get('gate_profile','kernel')
  if contract and contract.get('gate_profile','kernel')!=profile:die('S5 contract was written for another gate_profile')
  G5=analyze_perf.gate_profile(stress_gates(G5,load(run/'S0/freeze.json')),profile)
  aa=load(run/'S1/aa.json');n=(aa.get('memory') or {}).get('N') if profile=='memory' else aa['N']
  check_server_args_contract(run,c,contract)
  verdict=validate_perf(run,analysis,G5,files,n)
  if a.verdict!=verdict:die(f'S5 --verdict {a.verdict} contradicts analysis ({verdict})')
  pred=f'cand/{c}/S5/prediction.json'
  save(run/pred,prediction_record(run,c,analysis,G5));files.append(pred)
  if combination_of(st,c):
   combo=f'cand/{c}/S5/combination.json'
   save(run/combo,combination_record(run,st,c,analysis,G5));files.append(combo)
 if s=='S6':
  verdict=validate_quality(run,analysis,load(st['site'])['gates'],files);holdout_questions(run,st,analysis,'S6')
  if a.verdict!=verdict:die(f'S6 --verdict {a.verdict} contradicts analysis ({verdict})')
  if st.get('holdout'):
   use,total=holdout_usage(st,c);confirm=(a.holdout_confirm or '').strip() or None
   if use>HOLDOUT_LIMIT and not confirm:
    die(f'holdout set already used {use-1} times by direction {lineage(st,c)}; use {use} needs the user\'s approval: '
        'ask, then rerun done S6 with --holdout-confirm "<用户原话>"')
   if total>HOLDOUT_RUN_LIMIT:print(f'warning: holdout set used {total} times in this run (> {HOLDOUT_RUN_LIMIT}); '
                                    'freeze a new holdout set in a new run before trusting further S6 results')
   usage=f'cand/{c}/S6/holdout-usage.json'
   save(run/usage,dict(direction=lineage(st,c),derived_from=st['cands'][c].get('derived_from'),use=use,limit=HOLDOUT_LIMIT,
                       run_total=total,run_limit=HOLDOUT_RUN_LIMIT,user_confirmation=confirm,sentence=usage_sentence(use),
                       combination=combination_of(st,c)))
   files.append(usage)
 elif a.holdout_confirm:die('--holdout-confirm applies only to done S6')
 rec=dict(at=now(),baseline=list(st['baseline']),baseline_revision=st.get('baseline_revision',0),
          evidence={f:sha(run/f) for f in dict.fromkeys(files)})
 if a.verdict:rec['verdict']=a.verdict
 if c:
  st['cands'][c]['stages'][s]=rec
  if s=='S7':
   cs=st['cands'][c]['stages']
   st['cands'][c]['result']='pass' if cs['S5'].get('verdict')=='pass' and cs.get('S6',{}).get('verdict')=='pass' else 'fail'
   st['current_cand']=None
 else:st['stages'][s]=rec
 write(a.run,st);print(f'{s} done'+(f' (cand {c})' if c else ''))
 if c and s=='S7' and st['cands'][c]['stages'].get('S5',{}).get('verdict')=='pass':
  print(f'S5 有收益：问用户是否生成知识包；同意后执行 run.py kb-draft --run {a.run} --candidate {c} --user-response "<原话>"')
 s2,c2=next_stage(st);print(f'next: {s2 or c2}')

def cmd_kb_draft(a):
 """Write the knowledge draft for one finished candidate, only after the user agreed."""
 import kb_draft
 st=read(a.run);run=Path(a.run)
 check_integrity(run,st)
 cand=st['cands'].get(a.candidate)
 if cand is None:die(f'no candidate {a.candidate}')
 stages=cand['stages']
 if 'S7' not in stages:die('kb-draft runs after S7 (report done)')
 if stages.get('S5',{}).get('verdict')!='pass':die('kb-draft is only for candidates with a gain: S5 verdict must be pass')
 if not a.user_response.strip():die('kb-draft needs --user-response: the user\'s confirmation, quoted')
 try:msg=kb_draft.write(run,st,a.candidate,'S7',user_response=a.user_response,overwrite=a.overwrite)
 except kb_draft.Refused as e:die(str(e))
 cand['kb_confirmation']=dict(at=now(),user_response=a.user_response,package=cand.get('kb_package'))
 write(a.run,st);print(msg)

def cmd_declare_domain(a):
 """B3 D6: a dispatch candidate fixes the shapes it will be scored on before measuring them."""
 st=read(a.run);run=Path(a.run)
 check_integrity(run,st)
 c=st.get('current_cand')
 if not c or a.candidate!=c:die(f"declare-domain is only for the open candidate ({c or 'none open'})")
 if 'S4' in st['cands'][c]['stages']:die('S4 already done: declare the shape domain before S4')
 if not a.reason.strip():die('declare-domain needs --reason: why this range (S2 M distribution, shape_scan results)')
 name=domain_file(c);path=run/name
 if st['cands'][c].get('domain') or path.exists() or path.is_symlink():
  die('shape domain already declared; it cannot change. Start a new candidate id and report the first declaration and its result')
 doc=dict(schema=1,kind='s4_shape_domain',candidate=c,M=parse_values(a.m,'m'),
          N=parse_values(a.n,'n') if a.n else None,K=parse_values(a.k,'k') if a.k else None,
          reason=a.reason.strip(),declared_at=utc_now())
 save(path,doc)
 st['cands'][c]['domain']=dict(file=name,sha256=sha(path),declared_at=doc['declared_at'])
 write(a.run,st);print(f"shape domain for {c}: M={a.m}"+(f' N={a.n}' if a.n else '')+(f' K={a.k}' if a.k else '')+f' -> {name}')

def current_evaluation(st,candidate):
 return (candidate.get('evaluated_baseline')==st['baseline'] and
         candidate.get('evaluated_revision')==st.get('baseline_revision',0))

HOLDOUT_LIMIT=2  # S6 uses of the holdout set per direction before the user must approve (B3 D2)
HOLDOUT_RUN_LIMIT=10  # beyond this many S6 uses in a run, freeze a new holdout set in a new run

def lineage(st,c):return st['cands'][c].get('lineage',c)

def holdout_usage(st,c):
 others=[k for k,v in st['cands'].items() if k!=c and 'S6' in v['stages']]
 return 1+sum(lineage(st,k)==lineage(st,c) for k in others),1+len(others)

def usage_sentence(n):return f'封存集已被同一方向使用 {n} 次'

def combination_of(st,c):
 """Component ids of a combination candidate (B3 D5), or None for an ordinary candidate."""
 return (st['cands'].get(c) or {}).get('components')

def ni_rows_pass(analysis):
 """S5 non-inferiority rows all passed and the measurement is complete (no invalid pairs, no 数据不足 anywhere)."""
 results=analysis.get('results') or {}
 if analysis.get('invalid_pairs'):return False,'S5 has invalid pairs'
 if any(isinstance(r,dict) and r.get('verdict')=='数据不足' for r in results.values()):return False,'S5 has 数据不足 rows'
 ni=[k for k,r in results.items() if isinstance(r,dict) and r.get('role')=='ni']
 if not ni:return False,'S5 has no non-inferiority rows'
 bad=[k for k in ni if results[k].get('verdict')!='非劣通过']
 return (False,f'S5 non-inferiority not passed: {bad}') if bad else (True,None)

def combination_eligibility(run,st,ids):
 """B3 D5 (user 2026-11-19, details 2026-11-20): who may join a combination. Each component passed S4 on the current
 baseline without waiving the reference or switch-off check, passed every S5 non-inferiority row (primary target may be
 证据不足 or <1%), and did not fail S6. Combinations never nest."""
 run=Path(run);rows=[]
 if len(ids)<2 or len(set(ids))!=len(ids):die('--combine needs at least two distinct candidate ids')
 for c in ids:
  info=st['cands'].get(c)
  if info is None:die(f'--combine {c}: no such candidate in this run')
  if combination_of(st,c):die(f'--combine {c}: a combination cannot be a component; list its components directly')
  if c in st['baseline']:die(f'--combine {c}: already in the baseline')
  if not current_evaluation(st,info):die(f'--combine {c}: evaluated on a different baseline; retest it on the current one first')
  stages=info['stages']
  if 'S7' not in stages:die(f'--combine {c}: finish it through S7 first')
  if 'S4' not in stages or 'S5' not in stages:die(f'--combine {c}: needs completed S4 and S5')
  waivers=document(run/f'cand/{c}/S4.json').get('waivers') or {}
  bad=[g for g in ('reference','switch_off') if g in waivers]
  if bad:die(f'--combine {c}: S4 waived {bad}; its micro-benchmark cannot be reused, so it cannot join a combination')
  ok,why=ni_rows_pass(document(run/f'cand/{c}/S5/analysis.json'))
  if not ok:die(f'--combine {c}: {why}; only candidates whose S5 non-inferiority rows all passed may join')
  if 'S6' in stages and stages['S6'].get('verdict')!='pass':die(f'--combine {c}: S6 quality failed; it cannot join a combination')
  rows.append(dict(id=c,flag=f'CAND_{c.upper()}',s4_sha256=stages['S4']['evidence'].get(f'cand/{c}/S4.json'),
                   s5_verdict=stages['S5'].get('verdict'),s6_verdict=stages.get('S6',{}).get('verdict'),
                   s4_baseline=stages['S4'].get('baseline'),s4_baseline_revision=stages['S4'].get('baseline_revision')))
 return rows

def cmd_cand(a):
 st=read(a.run)
 check_integrity(a.run,st)
 if any(s not in st['stages'] for s in GLOBAL):die('candidates are chosen after S3')
 profile=a.gate_profile or 'kernel'
 if profile=='memory':   # GATES revision 2026-11-26 item 2
  if not (a.gate_reason or '').strip():die('--gate-profile memory needs --gate-reason: why it saves memory (expected KV pool tokens change)')
  if not stress_config(load(st['site'])):die('--gate-profile memory needs a site with a stress phase (gates.stress)')
  fz=load(Path(a.run)/'S0/freeze.json').get('stress') or {}
  if fz.get('saturated') is not True:die('--gate-profile memory: the S0 stress calibration did not saturate the KV pool or queue, so P3 cannot be its primary target')
 elif a.gate_reason:die('--gate-reason goes with --gate-profile memory')
 if st.get('current_cand'):die(f"candidate {st['current_cand']} still open; finish it through S7 first")
 if not re.fullmatch(r'[A-Za-z0-9_]+',a.id):die('id: letters, digits, _ only (it becomes CAND_<ID>)')
 if a.id in st['cands']:die(f'candidate {a.id} already used in this run')
 if a.derived_from:
  if not st.get('holdout'):die('--derived-from applies only to runs created with the B3 holdout split')
  if a.derived_from not in st['cands']:die(f'--derived-from {a.derived_from}: no such candidate in this run')
 rows=None
 if a.combine is not None:
  if not st.get('holdout'):die('--combine applies only to runs created with the B3 holdout split')
  rows=combination_eligibility(a.run,st,[x.strip() for x in a.combine.split(',') if x.strip()])
 directory=Path(a.run)/'cand'/a.id
 if not directory.resolve().is_relative_to(Path(a.run).resolve()):die('candidate directory outside run')
 directory.mkdir(parents=True,exist_ok=False)
 st['cands'][a.id]=dict(started=now(),stages={},result=None,
                       evaluated_baseline=list(st['baseline']),evaluated_revision=st.get('baseline_revision',0),gate_profile=profile)
 if profile=='memory':st['cands'][a.id]['gate_profile_reason']=a.gate_reason.strip()
 if a.derived_from:st['cands'][a.id].update(derived_from=a.derived_from,lineage=lineage(st,a.derived_from))
 if rows:
  doc=dict(schema=1,kind='combination',candidate=a.id,components=[r['id'] for r in rows],eligibility=rows,
           baseline=list(st['baseline']),baseline_revision=st.get('baseline_revision',0),created_at=utc_now(),
           note='组合候选没有自己的 patch.py：加载时按顺序展开各组成部分的补丁，各用自己的开关')
  path=directory/'components.json';save(path,doc)
  st['cands'][a.id].update(components=doc['components'],components_sha256=sha(path),started_utc=doc['created_at'])
 st['current_cand']=a.id
 write(a.run,st)
 if rows:print(f"cand {a.id} = {' + '.join(r['id'] for r in rows)} started (combination: no patch.py; components load with their own switches); begin S4")
 else:print(f'cand {a.id} started (gate_profile {profile}); copy templates/candidate/ to {a.run}/cand/{a.id}/ and begin S4')

def cmd_rebase(a):
 st=read(a.run);run=Path(a.run)
 check_integrity(run,st)
 if st.get('current_cand'):die(f"candidate {st['current_cand']} still open")
 eligible=[c for c,i in st['cands'].items() if i['result']=='pass' and c not in st['baseline'] and current_evaluation(st,i)]
 if a.candidate:
  if a.candidate not in eligible:die('candidate not passed, already rebased, or stale against current baseline')
  selected=a.candidate
 else:
  if not eligible:die('no passed candidate evaluated against the current baseline to merge')
  if len(eligible)>1:die('multiple independent passes; choose ONE with --candidate (combination must be tested separately)')
  selected=eligible[0]
 if any(s not in st['stages'] for s in GLOBAL):die('redo S1 through S3 before rebase')
 revision=st.get('baseline_revision',0);prev=run/'prev'/str(len(st['history']))
 if not prev.resolve().is_relative_to(run.resolve()):die('archive directory outside run')
 if prev.exists() or prev.is_symlink():die(f'archive already exists: {prev}')
 for stage in ('S1','S2','S3'):
  if not (run/stage).is_dir() or (run/stage).is_symlink():die(f'{stage} must be a local evidence directory')
 prev.mkdir(parents=True,exist_ok=False)
 # Rename whole directories: raw data is preserved, including unregistered diagnostics.
 for stage in ('S1','S2','S3'):
  (run/stage).rename(prev/stage);(run/stage).mkdir()
 archive=str(prev.relative_to(run))
 entry=dict(at=now(),baseline=list(st['baseline']),baseline_revision=revision,applied_candidate=selected,
            moved_to=archive,stages={s:st['stages'].pop(s) for s in ('S1','S2','S3')})
 st['history'].append(entry)
 # Registered cross-stage references move too; old hashes continue to be verified.
 for rec in stage_records(st):
  rec['evidence']={(f'{archive}/{name}' if Path(name).parts[0] in ('S1','S2','S3') else name):digest
                   for name,digest in rec['evidence'].items()}
 st.setdefault('baseline_provenance',[]).append(dict(candidate=selected,evaluated_baseline=list(st['baseline']),
                                                    evaluated_revision=revision,history=archive))
 parts=combination_of(st,selected)
 if parts:  # B3 D5: merged as one unit; drive.py loads it as its components
  st['baseline_provenance'][-1].update(components=list(parts),record=f"{selected} = {' + '.join(parts)}",
                                       components_sha256=st['cands'][selected]['components_sha256'])
  entry['components']=list(parts)
 st['baseline'].append(selected);st['baseline_revision']=revision+1
 write(a.run,st);print(f"baseline now {baseline_label(st)}; redo S1 (A/A), S2 and S3 before the next candidate")

def main():
 p=argparse.ArgumentParser(description=__doc__,formatter_class=argparse.RawDescriptionHelpFormatter)
 sub=p.add_subparsers(dest='cmd',required=True)
 x=sub.add_parser('new');x.add_argument('--site',required=True);x.add_argument('--name',required=True);x.add_argument('--root',help='parent directory for runs (default: $PERF_AGENT_RUNS, else <remote_root>/runs)')
 x.add_argument('--profile',help='existing profiling report (path or URL): start at S2, then S3, S0, S1')
 x.add_argument('--gpus',help="this run's card group, nvidia-smi indices (default: the site's gpus)");x.add_argument('--port',type=int,help="this run's server port (default: the site's port)")
 x.add_argument('--gpu-approval',help="the user's words approving GPUs listed in the site's gpus_ask_first")
 x=sub.add_parser('status');x.add_argument('--run',required=True)
 x=sub.add_parser('runs-dir');x.add_argument('--site')
 x=sub.add_parser('done');x.add_argument('--run',required=True);x.add_argument('--stage',required=True)
 x.add_argument('--evidence',nargs='*',default=[]);x.add_argument('--verdict')
 x.add_argument('--holdout-confirm',help="S6 beyond the 2nd holdout use of a direction: the user's approval, quoted")
 x=sub.add_parser('cand');x.add_argument('--run',required=True);x.add_argument('--id',required=True)
 x.add_argument('--derived-from',help='earlier candidate of this run that this one continues (shares its holdout count)')
 x.add_argument('--combine',help='B3 D5: make this candidate the combination of earlier candidates A,B[,...] (no patch.py of its own)')
 x.add_argument('--gate-profile',choices=['kernel','memory'],help='GATES 2026-11-26: kernel (default) or memory; fixed for the candidate')
 x.add_argument('--gate-reason',help='--gate-profile memory: why it reduces memory (e.g. expected KV pool tokens change)')
 x=sub.add_parser('launch-sha');x.add_argument('--run',required=True)
 x=sub.add_parser('launch-confirm');x.add_argument('--run',required=True);x.add_argument('--choice',required=True,choices=['default','custom'])
 x.add_argument('--user-response',required=True,help="the user's answer, quoted")
 x=sub.add_parser('kb-draft');x.add_argument('--run',required=True);x.add_argument('--candidate',required=True)
 x.add_argument('--user-response',required=True,help="the user's confirmation to write a knowledge package, quoted");x.add_argument('--overwrite',action='store_true')
 x=sub.add_parser('use-default-launch');x.add_argument('--site',required=True)
 x=sub.add_parser('rebase');x.add_argument('--run',required=True);x.add_argument('--candidate',help='select one passed candidate evaluated on the current baseline')
 x=sub.add_parser('declare-domain');x.add_argument('--run',required=True);x.add_argument('--candidate',required=True)
 x.add_argument('--m',required=True,help='M values: 2-8, 1,2,4 or 2-8,16');x.add_argument('--n');x.add_argument('--k')
 x.add_argument('--reason',required=True,help='why this range: S2 M distribution, shape_scan results')
 a=p.parse_args()
 try:
  dict(new=cmd_new,status=cmd_status,**{'runs-dir':lambda a:print(runs_root(a.site))},**{'launch-sha':lambda a:print(launch_sha(load(read(a.run)['site']))),'launch-confirm':cmd_launch_confirm,'use-default-launch':cmd_use_default_launch,'kb-draft':cmd_kb_draft,'declare-domain':cmd_declare_domain},done=cmd_done,cand=cmd_cand,rebase=cmd_rebase)[a.cmd](a)
 except (OSError,ValueError,TypeError,KeyError,AttributeError,IndexError) as exc:
  die(f'invalid input or state: {exc}')

if __name__=='__main__':main()
