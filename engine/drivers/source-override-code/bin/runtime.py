"""Remote runtime: server lifecycle with GPU-exclusivity guard, open-loop replay client, quality runner. Runs on the GPU host.
Usage is through drive.py; nothing here knows about any specific candidate."""
import os,json,time,socket,signal,subprocess,threading,urllib.request,urllib.error,concurrent.futures,hashlib,math
from pathlib import Path
import numpy as np
from common import load_site,save,sglang_source_state
SITE=load_site();ROOT=SITE['remote_root'];PORT=int(os.environ.get('SCHEME_A_PORT',SITE['port']));BIN=Path(__file__).resolve().parent
proc=None;t0=time.time();DEADLINE=float(os.environ.get('SCHEME_A_DEADLINE','86400'))
def gpu_apps():
 """PIDs of compute processes on this run's GPUs (site.json gpus, nvidia-smi indices). Other cards may run other
 jobs (L7: one card group per job; gpu_lock.py queues jobs on the same cards)."""
 q=lambda f:[[c.strip() for c in l.split(',')] for l in subprocess.check_output(['nvidia-smi',f'--query-{f}','--format=csv,noheader'],text=True).splitlines() if l.strip()]
 index={u:i for i,u in q('gpu=index,uuid')};mine=set(SITE['gpus'].split(','))
 return '\n'.join(p for p,u in q('compute-apps=pid,gpu_uuid') if index.get(u) in mine)
def telemetry():return subprocess.check_output(['nvidia-smi','--query-gpu=index,temperature.gpu,clocks.sm,clocks.mem,power.draw,memory.used,utilization.gpu','--format=csv,noheader'],text=True).strip()
def guard():
 assert time.time()-t0<DEADLINE,'wall deadline'
 own=own_pids()
 assert all(int(l) in own for l in gpu_apps().splitlines() if l.strip()),'foreign GPU process; measurement stopped'
def own_pids():
 """The server's process tree (its pid and every descendant)."""
 rows=[tuple(map(int,l.split())) for l in subprocess.check_output(['ps','-eo','pid=,ppid='],text=True).splitlines()];own={proc.pid}
 for _ in range(30):own|={p for p,q in rows if q in own}
 return own
def candidate_sglang_source(cand_dirs):
 # 修改：候选可使用独立源码；固定文件和源码内容都必须与首次测量时一致。
 selected=None
 for cand,_ in cand_dirs:
  record=Path(cand)/'sglang-source.json'
  if not record.is_file():continue
  data=json.loads(record.read_text(encoding='utf-8'))
  source=data.get('sglang')
  if not isinstance(source,dict) or not isinstance(data.get('state'),dict):
   raise ValueError(f'invalid candidate SGLang source record: {record}')
  if sglang_source_state({'sglang':source})!=data['state']:
   raise ValueError(f'candidate SGLang source changed: {record}')
  if selected is not None and selected!=data:
   raise ValueError('combined candidates use different SGLang source trees')
  selected=data
 return selected

def launch(session,cand_dirs=(),observers=(),prefix=(),sglang_source=None):
 """Start a fresh server for one session directory. cand_dirs: candidate dirs to load (each gated by its own env flag in env_on).
 sglang_source: the run's pinned SGLang source state, already verified by drive.py; recorded in launch.json."""
 global proc
 assert proc is None and not gpu_apps(),'GPU busy at launch'
 with socket.socket() as s:s.setsockopt(socket.SOL_SOCKET,socket.SO_REUSEADDR,1);s.bind(('127.0.0.1',PORT))
 candidate_source=candidate_sglang_source(cand_dirs)  # 修改：启动前核对候选源码哈希。
 if candidate_source and sglang_source and candidate_source['state']['commit']!=sglang_source['commit']:
  raise ValueError('candidate SGLang must start from the pinned baseline commit')  # 修改：固定官方起点。
 d=Path(session);assert not d.exists(),f'{d} exists';d.mkdir(parents=True)
 env=os.environ.copy();env.update(SITE['server']['env']);env.update(CUDA_VISIBLE_DEVICES=SITE['gpus'],CUDA_DEVICE_ORDER='PCI_BUS_ID',SCHEME_A_SESSION=str(d))
 sg=candidate_source['sglang'] if candidate_source else SITE.get('sglang')  # 修改：只给候选臂换源码。
 if sg:  # Selected SGLang source tree (user-confirmed per launch), ahead of the env's installed package.
  assert Path(sg['pythonpath']).is_dir(),f"SGLang path missing: {sg['pythonpath']}"
  env['PYTHONPATH']=os.pathsep.join(filter(None,[sg['pythonpath'],env.get('PYTHONPATH','')]))
 for k in list(env):
  if k.startswith('CAND_') or k in('SCHEME_A_NVTX','SCHEME_A_BATCHLOG'):env.pop(k)
 env['SCHEME_A_CANDIDATES']=os.pathsep.join(str(Path(c).resolve()) for c,_ in cand_dirs)
 for _,flags in cand_dirs:env.update(flags)
 for o in observers:env[o]='1'
 from common import candidate_server_args   # GATES revision 2026-11-26: a loaded candidate's server_args.json only appends
 extra={str(c):candidate_server_args(c,SITE['server']['args']) for c,_ in cand_dirs};extra={k:v for k,v in extra.items() if v}
 argv=[*prefix,SITE['python'],str(BIN/'server.py'),*SITE['server']['args'],*[x for v in extra.values() for x in v],'--host','127.0.0.1','--port',str(PORT)]
 try:
  import gpu_lock;concurrent=gpu_lock.others(SITE['gpus'],PORT)
 except Exception as e:concurrent=dict(error=repr(e)[:200])
 save(d/'launch.json',dict(argv=argv,concurrent_jobs=concurrent,sglang=sg,sglang_source=sglang_source,candidate_sglang_source=candidate_source['state'] if candidate_source else None,cand=[[str(c),f] for c,f in cand_dirs],cand_server_args=extra,observers=list(observers),**(dict(watchdog_override_s=1800,watchdog_override_reason='nsys writes the trace inside cudaProfilerStop; server.py raises the scheduler hard watchdog in SCHEME_A_NVTX sessions only') if 'SCHEME_A_NVTX' in observers else {}),server_env=SITE['server']['env']))
 proc=subprocess.Popen(argv,env=env,stdout=(d/'server.log').open('w'),stderr=subprocess.STDOUT,start_new_session=True)
 limit=float(SITE['server']['startup_timeout_s']);start=time.monotonic()
 while time.monotonic()-start<limit:
  assert proc.poll() is None,f'server exited during startup: see {d}/server.log'
  try:
   with urllib.request.urlopen(f'http://127.0.0.1:{PORT}/health',timeout=2) as f:
    if f.status==200:
     guard();info=json.loads((d/'launch.json').read_text());info['startup_s']=round(time.monotonic()-start,1);save(d/'launch.json',info);return d
  except (urllib.error.URLError,TimeoutError,ConnectionError):pass
  time.sleep(1)
 raise StartupTimeout(f'server not ready after {time.monotonic()-start:.0f} s (startup_timeout_s={limit:g}); see {d}/server.log; last line: {last_line(d/"server.log")}')
class StartupTimeout(TimeoutError):pass
def last_line(path,size=8192):
 """Last non-empty line of a log; progress bars rewrite one line with carriage returns, so split on those too."""
 try:
  with open(path,'rb') as f:
   f.seek(0,os.SEEK_END);f.seek(max(0,f.tell()-size));tail=f.read().decode('utf-8','replace')
 except OSError as e:return f'<unreadable: {e}>'
 lines=[l.strip() for l in tail.replace('\r','\n').split('\n') if l.strip()]
 return lines[-1][:300] if lines else '<empty>'
STOP_GPU_WAIT_S=120
def stop():
 """Kill this server's process group, then wait until none of its processes still holds one of this run's GPUs
 (nvidia-smi lags the exit; 2026-11-25 S1 AA1 was refused 'GPU busy at launch' 1 s after AA0 stopped). Only our
 own pids are awaited, never another job's; still listed after STOP_GPU_WAIT_S -> AssertionError."""
 global proc
 if proc:
  try:own=own_pids()
  except Exception:own={proc.pid}
  try:os.killpg(proc.pid,signal.SIGTERM)
  except ProcessLookupError:pass
  try:proc.wait(timeout=60)
  except subprocess.TimeoutExpired:os.killpg(proc.pid,signal.SIGKILL);proc.wait(timeout=15)
  proc=None;end=time.monotonic()+STOP_GPU_WAIT_S
  while True:
   left=sorted(int(l) for l in gpu_apps().splitlines() if l.strip() and int(l) in own)
   if not left:break
   assert time.monotonic()<end,f'stopped server still holds GPU {SITE["gpus"]} after {STOP_GPU_WAIT_S} s: pids {left}'
   time.sleep(1)
 proc=None
def post(body,timeout=600):
 r=urllib.request.Request(f'http://127.0.0.1:{PORT}/generate',data=json.dumps(body).encode(),headers={'Content-Type':'application/json'})
 with urllib.request.urlopen(r,timeout=timeout) as f:return json.load(f)
def flush_cache():
 r=urllib.request.Request(f'http://127.0.0.1:{PORT}/flush_cache',method='POST')
 with urllib.request.urlopen(r,timeout=120) as f:return f.status
# ---------------- replay ----------------
class Workload:
 def __init__(s,path):
  w=json.loads(Path(path).read_text());s.reqs=w['requests'];s.docp=w['params']['doc_prefix_max'];s.docs=w['params']['docs'];s._c={}
 def seg(s,seed,n):
  if seed<0:
   if seed not in s._c:s._c[seed]=np.random.Generator(np.random.PCG64(10**6-seed)).integers(1000,100000,s.docp).tolist()
   return s._c[seed][:n]
  return np.random.Generator(np.random.PCG64(seed)).integers(1000,100000,n).tolist()
 def ids(s,r):
  out=[]
  for a,n in r['segments']:out+=s.seg(a,n)
  assert len(out)==r['input_len'];return out
def stream(ids,out,rid,timeout=3600):
 body=dict(input_ids=ids,rid=rid,sampling_params=dict(temperature=0,max_new_tokens=out,ignore_eos=True),stream=True)
 req=urllib.request.Request(f'http://127.0.0.1:{PORT}/generate',data=json.dumps(body).encode(),headers={'Content-Type':'application/json'})
 t=time.perf_counter();st=[];prev=0;last=None;done=False
 with urllib.request.urlopen(req,timeout=timeout) as f:
  for line in f:
   if not line.startswith(b'data:'):continue
   d=line[5:].strip()
   if d==b'[DONE]':done=True;break
   x=json.loads(d)
   if 'error' in x:raise RuntimeError(str(x['error'])[:300])
   nt=x.get('meta_info',{}).get('completion_tokens',0)
   if nt>prev:st.append(time.perf_counter()-t);prev=nt
   last=x
 assert done and st,'incomplete stream'
 m=last['meta_info'];n=m['completion_tokens'];gaps=sorted(b-a for a,b in zip(st,st[1:]))
 if n!=out:raise ValueError(f'output length mismatch: requested {out}, received {n}')
 return dict(ttft_s=st[0],e2e_s=st[-1],tpot_s=(st[-1]-st[0])/(n-1) if n>1 else None,completion_tokens=n,cached_tokens=m.get('cached_tokens'),
  itl_p99_s=gaps[min(len(gaps)-1,math.ceil(.99*len(gaps))-1)] if len(gaps)>=2 else None,finish=(m.get('finish_reason') or {}).get('type'),
  **{k:m.get(k) for k in ('spec_verify_ct','spec_num_correct_drafts','spec_num_proposed_drafts')})  # speculative decoding counts, report only
def prewarm(W,tag):
 for d in range(1,W.docs+1):stream(W.seg(-d,W.docp),1,f'{tag}-doc{d}')
def replay(W,tag,speed,reqs=None,hooks=()):
 """Open-loop: each request sent at arrival_s/speed; errors recorded, never retried. hooks: [(t_s, fn)] fired relative to phase start."""
 reqs=W.reqs if reqs is None else reqs
 if not reqs or speed<=0:raise ValueError('replay needs requests and positive speed')
 rows=[None]*len(reqs);allids=[W.ids(r) for r in reqs];start=time.perf_counter()+0.5
 def go(k,r):
  tgt=start+r['arrival_s']/speed
  if tgt>time.perf_counter():time.sleep(tgt-time.perf_counter())
  sent=time.perf_counter()-start
  try:x=stream(allids[k],r['output_len'],f'{tag}-{r["id"]}')
  except Exception as e:x=dict(error=repr(e)[:300])
  x.update(id=r['id'],input_len=r['input_len'],output_len=r['output_len'],cls=r['cls'],expected_hit=r['expected_hit'],sent_s=round(sent,4));rows[k]=x
 ths=[threading.Thread(target=go,args=(k,r),daemon=True) for k,r in enumerate(reqs)];[t.start() for t in ths]
 hook_errors=[]
 def hook(fn):
  try:fn()
  except Exception as e:hook_errors.append(e)
 tm=[threading.Timer(max(0,start-time.perf_counter()+a),hook,args=(f,)) for a,f in hooks];[t.start() for t in tm];g=time.time()
 try:
  while any(t.is_alive() for t in ths):
   time.sleep(2)
   if time.time()-g>30:guard();g=time.time()
 finally:
  [t.cancel() for t in tm];[t.join() for t in tm]
 if hook_errors:raise RuntimeError(f'profiler hook failed: {hook_errors[0]}')
 return dict(tag=tag,speed=speed,makespan_s=time.perf_counter()-start,rows=rows,telemetry_after=telemetry())
# ---------------- quality ----------------
def quality(label,session,indices=None):
 Q=SITE['quality'];raw=Path(Q['inputs']).read_bytes();assert hashlib.sha256(raw).hexdigest()==Q['input_sha256'],'quality input hash mismatch'
 inputs=json.loads(raw);tasks=json.loads(Path(Q['tasks']).read_text())
 if len(inputs)!=len(tasks) or not inputs:raise ValueError('quality inputs/tasks must have equal nonzero length')
 qs=list(range(len(inputs))) if indices is None else list(indices)  # B3: the frozen holdout or development questions
 if not qs or len(set(qs))!=len(qs) or not all(type(i) is int and 0<=i<len(inputs) for i in qs):raise ValueError('quality question subset invalid')
 import importlib.util;sp=importlib.util.spec_from_file_location('grading',Q['grader']);g=importlib.util.module_from_spec(sp);sp.loader.exec_module(g)
 def call(k):
  i=qs[k];a=post(dict(input_ids=inputs[i],rid=f'{label}-{i}',sampling_params=dict(temperature=0,max_new_tokens=Q['max_new_tokens'])))
  tr=(a['meta_info'].get('finish_reason') or {}).get('type')=='length';p=g.grade(a['text']);e=g.grade(tasks[i]['answer'])
  return dict(index=k,question=i,correct=p==e and not tr,truncated=tr,predicted=p,expected=e,output_ids=a.get('output_ids'),text=a['text'])
 rows=[]
 with concurrent.futures.ThreadPoolExecutor(max_workers=Q['concurrency']) as ex:
  for n,f in enumerate(concurrent.futures.as_completed([ex.submit(call,k) for k in range(len(qs))])):
   rows.append(f.result())
   if n%100==0:guard()
 rows.sort(key=lambda x:x['index']);save(Path(session)/'responses.json',dict(questions=len(qs),correct=sum(x['correct'] for x in rows),truncated=sum(x['truncated'] for x in rows),rows=rows))
