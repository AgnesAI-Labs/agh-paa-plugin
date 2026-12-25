"""Shared helpers: site config with {root} templating, json save, sha256. Imported by both local (run.py) and remote drivers."""
import json,hashlib,os,time,subprocess
from pathlib import Path
PKG=Path(__file__).resolve().parent.parent
def load_site(path=None):
 p=Path(path or os.environ.get('SCHEME_A_SITE') or PKG/'config/site.json');s=json.loads(p.read_text());root=s['remote_root']
 def sub(x):
  if isinstance(x,str):return x.replace('{root}',root)
  if isinstance(x,list):return [sub(v) for v in x]
  if isinstance(x,dict):return {k:sub(v) for k,v in x.items()}
  return x
 return sub(s)
def runs_root(site_path=None):
 """Parent directory for runs: $PERF_AGENT_RUNS, else <site remote_root>/runs. Never inside this repo."""
 env=os.environ.get('PERF_AGENT_RUNS')
 root=Path(env) if env else Path(load_site(site_path)['remote_root'])/'runs'
 return root.resolve()
def inside_repo(path):return Path(path).resolve().is_relative_to(PKG)
def save(path,obj):
 p=Path(path);p.parent.mkdir(parents=True,exist_ok=True);t=p.with_suffix(p.suffix+'.tmp');t.write_text(json.dumps(obj,ensure_ascii=False,indent=1)+'\n');t.replace(p)
def load(path):return json.loads(Path(path).read_text())
def sha(p):return hashlib.sha256(Path(p).read_bytes()).hexdigest()
def validate_benchmark_selection(run):
 run=Path(run);path=run/'S0/benchmark-selection.json';review=load(path)
 if not isinstance(review,dict) or review.get('decision')!='continue':
  raise ValueError('S0 requires user benchmark selection before freezing test conditions')
 for key in ('searched_at','search_summary','benchmark','protocol','user_response'):
  if not isinstance(review.get(key),str) or not review[key].strip():raise ValueError(f'S0 selection needs {key}')
 options=review.get('options')
 if not isinstance(options,list) or not options:raise ValueError('S0 selection needs benchmark options with sources')
 names=[]
 for option in options:
  if not isinstance(option,dict):raise ValueError('invalid benchmark option')
  for key in ('name','source','suitability','cost','limitations'):
   if not isinstance(option.get(key),str) or not option[key].strip():raise ValueError(f'benchmark option needs {key}')
  names.append(option['name'])
 if review['benchmark'] not in names:raise ValueError('selected benchmark is not among reviewed options')
 if review.get('site_sha256')!=sha(run/'site.json'):raise ValueError('S0 selection has stale site_sha256')
 if review.get('quality')!=load_site(run/'site.json')['quality']:
  raise ValueError('selected quality configuration differs from frozen site; approve configuration and start a new run at S0')
 return path

LAUNCH_DEFAULTS=PKG/'config/launch-defaults.json'
def launch_identity(site):
 """What the server launch depends on: SGLang source, GPUs, server args and env."""
 return dict(sglang=site.get('sglang'),gpus=site['gpus'],args=site['server']['args'],env=site['server']['env'])
def launch_sha(site):
 return hashlib.sha256(json.dumps(launch_identity(site),sort_keys=True,ensure_ascii=False).encode()).hexdigest()
def default_launch(path=None):
 d=load(path or LAUNCH_DEFAULTS)
 return dict(sglang=d['sglang'],gpus=d['gpus'],args=d['server']['args'],env=d['server']['env'])
def validate_launch_confirmation(path,site):
 """User's per-use answer to: which SGLang and production launch command? Must match the run's site."""
 conf=load(path)
 if not isinstance(conf,dict):raise ValueError('launch confirmation must be a JSON object')
 for key in ('confirmed_at','user_response'):
  if not isinstance(conf.get(key),str) or not conf[key].strip():raise ValueError(f'launch confirmation needs {key}')
 if conf.get('choice') not in ('default','custom'):raise ValueError('launch confirmation choice must be default or custom')
 if conf.get('launch_sha256')!=launch_sha(site):
  raise ValueError('launch confirmation is for a different SGLang/command; a changed command needs a new run')
 if conf['choice']=='default' and launch_identity(site)!=default_launch():
  raise ValueError('user chose the default, but this run does not use config/launch-defaults.json; start a new run with the default')
 return conf

def sglang_source_state(site):
 """Content identity of the selected SGLang source tree (N3): commit, plus a hash of every uncommitted change.
 A dirty tree is allowed (user decision 2026-11-18) but must stay identical for the whole run. None if site has no sglang."""
 sg=site.get('sglang')
 if not sg:return None
 path=Path(sg['path'])
 def git(*args):
  r=subprocess.run(['git','-C',str(path),*args],capture_output=True)
  if r.returncode:raise ValueError(f'SGLang source {path} is not a readable git tree: git {" ".join(args)}: {r.stderr.decode(errors="replace").strip()}')
  return r.stdout
 commit=git('rev-parse','HEAD').decode().strip()
 changed=sorted(x for x in git('diff','HEAD','--name-only','-z').decode().split('\0') if x)
 untracked=sorted(x for x in git('ls-files','--others','--exclude-standard','-z').decode().split('\0') if x)
 merge=(path/git('rev-parse','--git-path','MERGE_HEAD').decode().strip()).exists()
 h=hashlib.sha256(git('diff','HEAD','--binary'))
 for name in untracked:
  f=path/name;h.update(b'\0untracked\0'+name.encode()+b'\0'+(hashlib.sha256(f.read_bytes()).hexdigest().encode() if f.is_file() else b'-'))
 clean=not changed and not untracked
 return dict(path=str(path),commit=commit,clean=clean,merge_in_progress=merge,changed_files=len(changed),
             untracked_files=len(untracked),dirty_sha256=None if clean else h.hexdigest())
def sglang_source_summary(state):
 if state is None:return 'SGLang source: not pinned (site has no sglang entry)'
 if 'error' in state:return 'SGLang source: UNREADABLE: '+state['error']
 s=f"SGLang source {state['path']} @ {state['commit'][:12]}"
 if state['clean']:return s+', clean'
 return s+(f", DIRTY: {state['changed_files']} changed + {state['untracked_files']} untracked files"
           +(', merge in progress' if state['merge_in_progress'] else '')+f", changes sha256 {state['dirty_sha256'][:12]}")
def pin_sglang_source(run,site):
 """First server-starting stage pins <run>/sglang-source.json; every later check must match it exactly."""
 cur=sglang_source_state(site);path=Path(run)/'sglang-source.json'
 if not path.exists():save(path,dict(pinned_at=time.time(),state=cur));return cur
 pinned=load(path)['state']
 if pinned!=cur:
  raise ValueError('SGLang source changed since this run pinned it; measurements are no longer comparable, start a new run.\n'
                   f'  pinned : {sglang_source_summary(pinned)}\n  current: {sglang_source_summary(cur)}')
 return cur
def agent_source(root=PKG):
 """v4 code identity for every stage contract (L17 point 4; SpecPilot's controller is callable, not editable):
 the repo commit, and bin/ (every measuring and judging script) must have no uncommitted or untracked change."""
 def git(*args):
  r=subprocess.run(['git','-C',str(root),*args],capture_output=True)
  if r.returncode:raise ValueError(f'v4 package {root} is not a readable git tree: git {" ".join(args)}: {r.stderr.decode(errors="replace").strip()}')
  return r.stdout.decode()
 commit=git('rev-parse','HEAD').strip()
 dirty=[line[3:] for line in git('status','--porcelain','--untracked-files=all','--','bin').splitlines() if line.strip()]
 if dirty:raise ValueError('v4 bin/ has uncommitted changes; commit them before a measurement stage so the contract names exact code: '+', '.join(dirty[:10]))
 return dict(commit=commit)
def freeze(run_dir,name,files,extra=None):
 """Record sha256 of every file before a measurement stage. Refuses to overwrite an existing freeze record."""
 d=Path(run_dir)/'freeze';d.mkdir(parents=True,exist_ok=True);p=d/f'{name}.json'
 assert not p.exists(),f'freeze {name} already exists; add a revision instead'
 save(p,dict(name=name,at=time.time(),files={str(f):sha(f) for f in files},**(extra or {})));return p

GATES_REVISION_GLOB='gates-revision-*.json'
def gates_revision_files(run):
 """GATES revisions frozen in a run (<run>/freeze/gates-revision-*.json), name -> sha256. The run's site.json snapshot
 is pinned by state.json and never edited, so an approved gate change for later data of the same run lives here."""
 d=Path(run)/'freeze'
 return {p.name:sha(p) for p in sorted(d.glob(GATES_REVISION_GLOB))} if d.is_dir() else {}
def check_gates_revision(doc,gates,name):
 if not isinstance(doc,dict) or doc.get('kind')!='gates_revision':raise ValueError(f'{name}: kind must be gates_revision')
 for key in ('title','reason','basis','approved','user_response','applies_to'):
  if not isinstance(doc.get(key),str) or not doc[key].strip():raise ValueError(f'{name}: needs {key}')
 new=doc.get('gates')
 if not isinstance(new,dict) or not new:raise ValueError(f'{name}: gates must be a nonempty object')
 unknown=set(new)-set(gates)
 if unknown:raise ValueError(f'{name}: unknown gate keys {sorted(unknown)}')
 if 'ni' in new and not (isinstance(new['ni'],list) and all(isinstance(x,list) and len(x)==2 and isinstance(x[0],str)
                          and isinstance(x[1],(int,float)) and not isinstance(x[1],bool) and x[1]>0 for x in new['ni'])):
  raise ValueError(f'{name}: ni must be [[metric, bound], ...] with positive bounds')
 known={'ttft_pr','ttft_long_pr','ttft_p50','ttft_long_p50','ttft_p95','itl_p99_med','e2e_mean','tpot_tokw','tpot_mean','e2e_median','e2e_trim10','tpot_median'}
 if 'ni' in new and any(m not in known for m,_ in new['ni']):raise ValueError(f'{name}: unknown metric in ni')
 return new
def effective_gates(run,gates,contract):
 """Site gates with the revisions an S5 contract (ab-frozen.json) recorded when it was written, applied in name order.
 A contract without gates_revisions (written before any revision) keeps the site gates. Revision files must be unchanged."""
 out=dict(gates)
 for name,digest in sorted(((contract or {}).get('gates_revisions') or {}).items()):
  p=Path(run)/'freeze'/name
  if not p.is_file() or sha(p)!=digest:raise ValueError(f'gates revision {name} missing or changed since the S5 contract')
  doc=load(p)
  out.update(check_gates_revision(doc,gates,name))
  # 新增：只有新任务冻结的修订可启用容错。
  if name=='gates-revision-ni-budget.json':
   if doc.get('ni_policy')!={'max_exceptions':2,'ceiling_pct':5}:raise ValueError('Invalid S5 NI policy')
   out['ni_policy']=doc['ni_policy']
 return out
# ---- GATES revision 2026-11-26: stress phase P3, gate_profile, candidate server args ----
STRESS_DEFAULT=dict(k_candidates=[4,6,8],kv_usage_min=0.8,queue_frac_min=0.2)
def stress_config(site):
 """The site's stress phase or None. Site: workload.phases has [name, null] (k is calibrated at S0 and frozen in
 freeze.json) and gates.stress = {"phase": name, "k_candidates": [4,6,8], "kv_usage_min": 0.8, "queue_frac_min": 0.2}."""
 s=site.get('gates',{}).get('stress')
 if s is None:return None
 if not isinstance(s,dict) or not isinstance(s.get('phase'),str):raise ValueError('gates.stress needs phase')
 c=dict(STRESS_DEFAULT,**s);ks=c['k_candidates']
 if not (isinstance(ks,list) and ks and all(isinstance(k,(int,float)) and not isinstance(k,bool) and k>0 for k in ks) and ks==sorted(set(ks))):
  raise ValueError('gates.stress.k_candidates must be increasing positive numbers')
 rows=[p for p in site['workload']['phases'] if p[0]==c['phase']]
 if len(rows)!=1 or rows[0][1] is not None:raise ValueError(f"workload.phases needs exactly one [\"{c['phase']}\", null]: k is calibrated at S0")
 return c
def effective_phases(site,freeze_doc=None):
 """workload.phases with the stress phase's k from freeze.json; before calibration the stress phase is left out."""
 c=stress_config(site);out=[]
 for name,speed in site['workload']['phases']:
  if c and name==c['phase']:
   k=((freeze_doc or {}).get('stress') or {}).get('k')
   if k is None:continue
   speed=k
  out.append([name,speed])
 return out
def stress_gates(gates,freeze_doc):
 """Gates with the frozen stress calibration (k, saturated) merged into gates.stress, as analyze_perf expects."""
 g=dict(gates)
 if isinstance(g.get('stress'),dict):g['stress']={**STRESS_DEFAULT,**g['stress'],**((freeze_doc or {}).get('stress') or {})}
 return g
SERVER_ARGS_FILE='server_args.json'
FORBIDDEN_ARGS={'--host','--port','--model-path','--model','--tp-size','--tp'}
def candidate_server_args(cand_dir,site_args):
 """Arguments a candidate appends to the site launch command (cand/<id>/server_args.json {"add": [...], "reason": ...}),
 [] without the file. Only appends: a flag already in the site command (or host/port/model/tp) is refused."""
 p=Path(cand_dir)/SERVER_ARGS_FILE
 if not p.is_file():return []
 d=load(p)
 if not isinstance(d,dict) or set(d)-{'add','reason'}:raise ValueError(f'{p}: only "add" and "reason" are allowed')
 add=d.get('add')
 if not isinstance(add,list) or not add or not all(isinstance(x,str) and x for x in add):raise ValueError(f'{p}: add must be a nonempty list of strings')
 if not isinstance(d.get('reason'),str) or not d['reason'].strip():raise ValueError(f'{p}: needs reason')
 if not add[0].startswith('--'):raise ValueError(f'{p}: add must start with a flag')
 have={str(x).split('=',1)[0] for x in site_args if str(x).startswith('--')}
 flags=[x.split('=',1)[0] for x in add if x.startswith('--')]
 bad=sorted((set(flags)&have)|(set(flags)&FORBIDDEN_ARGS))
 if bad:raise ValueError(f'{p}: may only append new arguments; {bad} already set by the site command or not allowed')
 if len(set(flags))!=len(flags):raise ValueError(f'{p}: a flag appears twice')
 return list(add)
SCHED_LINE=('Decode batch','Prefill batch')
def scheduler_log_stats(text):
 """Max 'full token usage' and the share of scheduler log lines with '#queue-req' > 0, over SGLang server log text.
 Only TP0 lines count when ranks are tagged (one line per scheduling decision)."""
 import re
 lines=[l for l in text.splitlines() if any(k in l for k in SCHED_LINE)]
 if any(' TP0]' in l for l in lines):lines=[l for l in lines if ' TP0]' in l]
 use=[float(m.group(1)) for l in lines for m in [re.search(r'full token usage: ([0-9.]+)',l)] if m]
 queued=sum(1 for l in lines for m in [re.search(r'#queue-req: (\d+)',l)] if m and int(m.group(1))>0)
 return dict(sched_lines=len(lines),max_full_token_usage=max(use) if use else None,queue_lines=queued,
             queue_line_frac=queued/len(lines) if lines else None)
def choose_stress_k(levels,cfg):
 """GATES revision 2026-11-26: the smallest k whose level reached full token usage >= kv_usage_min or had '#queue-req' > 0
 on >= queue_frac_min of the scheduler lines; none -> k = largest tried, saturated false (P3 report only)."""
 for lv in sorted(levels,key=lambda x:x['k']):
  u,q=lv.get('max_full_token_usage'),lv.get('queue_line_frac')
  by=[n for n,ok in (('kv_usage',u is not None and u>=cfg['kv_usage_min']),('queue',q is not None and q>=cfg['queue_frac_min'])) if ok]
  if by:return dict(k=lv['k'],saturated=True,saturated_by=by)
 return dict(k=max(cfg['k_candidates']),saturated=False,saturated_by=[],
             note='KV 池在本配置下不是瓶颈（并发上限先到）：P3 只作报告，显存类候选不得用 P3 主目标')
def memory_launch_record(log_path):
 """KV pool size of one launch from its server log: max_total_num_tokens and the cache allocation lines."""
 import re
 text=Path(log_path).read_text(errors='replace');vals=sorted({int(x) for x in re.findall(r'max_total_num_tokens=(\d+)',text)})
 lines=[l.strip() for l in text.splitlines() if 'max_total_num_tokens=' in l or 'Cache is allocated' in l]
 if len(vals)!=1:raise ValueError(f'{log_path}: expected one max_total_num_tokens, found {vals}')
 return dict(max_total_num_tokens=vals[0],lines=[l[:400] for l in lines][:40])
QUALITY_SPLIT_SEED=20261119;QUALITY_DEV_SIZE=319
def quality_split(tasks,seed=QUALITY_SPLIT_SEED,dev_size=QUALITY_DEV_SIZE):
 """B3 D1 (user 2026-11-19, "(a) 难度代理分层"): stratify questions by solution steps, the count of <<...>> in the
 reference answer, and draw each stratum's proportional share of the development set with a fixed seed; the rest is
 the holdout set. Model-free, so it can be frozen at S0 (the proposal's baseline-A/A strata exist only after S1)."""
 import random
 if not isinstance(tasks,list) or not all(isinstance(t,dict) and isinstance(t.get('answer'),str) for t in tasks):
  raise ValueError('quality split needs tasks with reference answer strings')
 n=len(tasks)
 if type(dev_size) is not int or not 2<=dev_size<=n-2:raise ValueError(f'quality dev_size must leave >=2 of {n} questions on each side')
 strata={}
 for i,t in enumerate(tasks):strata.setdefault(t['answer'].count('<<'),[]).append(i)
 exact={k:len(v)*dev_size/n for k,v in strata.items()};quota={k:int(x) for k,x in exact.items()}
 for k in sorted(strata,key=lambda k:(quota[k]-exact[k],k))[:dev_size-sum(quota.values())]:quota[k]+=1
 rng=random.Random(seed);dev=[]
 for k in sorted(strata):
  members=list(strata[k]);rng.shuffle(members);dev+=members[:quota[k]]
 dev=sorted(dev)
 return dict(rule='按标准答案中的计算步数（<<…>> 个数）分层，各层按比例用固定种子随机抽开发集，其余为封存集',
             modifies='提案原定按基线 A/A 是否稳定答对分层；A/A 在 S1，晚于 S0 冻结，改用不依赖模型的难度代理',
             approved='2026-11-19',seed=seed,dev_size=dev_size,holdout_size=n-dev_size,
             strata={str(k):dict(total=len(strata[k]),dev=quota[k]) for k in sorted(strata)},
             dev=dev,holdout=sorted(set(range(n))-set(dev)))
