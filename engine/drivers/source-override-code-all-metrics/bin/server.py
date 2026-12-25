"""Generic SGLang launcher with pluggable candidates and observers. Never contains candidate logic itself.
Candidates: every directory listed in SCHEME_A_CANDIDATES (os.pathsep-separated) must contain patch.py exposing apply(log) -> None.
  A candidate activates only if its own env flag (declared inside patch.py) is set; this file just imports it.
Observers (diagnostic, same overhead both arms): SCHEME_A_BATCHLOG=1 host-side batch log; SCHEME_A_NVTX=1 NVTX batch ranges gated by
  <run>/trace-start.txt / trace-stop.txt (cudaProfilerApi capture range); trace sessions also raise the scheduler hard watchdog
  to NVTX_WATCHDOG_S because nsys writes the trace inside cudaProfilerStop.
SCHEME_A_SESSION is the session directory for coverage/batch logs."""
import os,json,runpy,importlib.util,time
from pathlib import Path
import torch
D=Path(os.environ['SCHEME_A_SESSION']);D.mkdir(parents=True,exist_ok=True)
import sys,threading,atexit;sys.path.insert(0,str(Path(__file__).resolve().parent))
from hitcount import Counter
COUNTERS={};GRAPH=dict(key=None,replaying=False);HOOKS=dict(status='not_installed')
def counter(cid,dev):
 k=(cid,dev)
 if k not in COUNTERS:
  COUNTERS[k]=c=Counter(cid,dev)
  if GRAPH['key']:c.begin_capture(GRAPH['key'])
 return COUNTERS[k]
def coverage_logger(cid):
 """log(hit=True, **shape): call on EVERY dispatch decision of the target op, hit or miss.
 Hits keep the first-seen coverage jsonl (rank x eager/Graph proof); every call is counted for hit share."""
 seen=set()
 def log(hit=True,**key):
  dev=torch.cuda.current_device() if torch.cuda.is_available() else -1
  capturing=torch.cuda.is_current_stream_capturing()
  c=counter(cid,dev)
  # Warmup forwards inside capture_one run eagerly; they are not traffic.
  if not (GRAPH['key'] and not capturing):c.record(hit,key,capturing)
  if not hit:return
  k=tuple(sorted(key.items()))
  if k in seen:return
  seen.add(k)
  with (D/f'coverage-{cid}-{os.getpid()}.jsonl').open('a') as f:f.write(json.dumps(dict(key,device=dev,capturing=capturing))+'\n')
 return log
def graph_name(backend,shape_key):
 r=getattr(backend,'_cuda_graph_runner',None);mr=getattr(r,'model_runner',None)
 role='draft' if getattr(mr,'is_draft_worker',False) else 'target'
 return f'{role}:{type(r).__name__ if r else type(backend).__name__}@{id(backend):x}:{shape_key}'
def install_graph_hooks():
 """Wrap every CUDA graph backend's capture_one/replay so graph replays multiply the calls recorded at capture."""
 try:
  import importlib,inspect
  from sglang.srt.model_executor.runner_backend.base_cuda_graph_backend import BaseCudaGraphBackend
  wrapped=[]
  for name in ('full_cuda_graph_backend','breakable_cuda_graph_backend','tc_piecewise_cuda_graph_backend'):
   try:mod=importlib.import_module(f'sglang.srt.model_executor.runner_backend.{name}')
   except ImportError:continue
   for cls in vars(mod).values():
    if not (inspect.isclass(cls) and issubclass(cls,BaseCudaGraphBackend) and cls.__module__==mod.__name__):continue
    if 'capture_one' in vars(cls):
     def cap(self,shape_key,*a,_o=cls.capture_one,**k):
      if GRAPH['key']:return _o(self,shape_key,*a,**k)  # nested super() call: already tagged
      g=graph_name(self,shape_key);GRAPH['key']=g
      for c in COUNTERS.values():c.begin_capture(g)
      try:return _o(self,shape_key,*a,**k)
      finally:
       GRAPH['key']=None
       for c in COUNTERS.values():c.end_capture()
     cls.capture_one=cap
    if 'replay' in vars(cls):
     def rep(self,shape_key,*a,_o=cls.replay,**k):
      if GRAPH.get('replaying'):return _o(self,shape_key,*a,**k)  # nested super() call: count once
      g=graph_name(self,shape_key)
      for c in COUNTERS.values():
       if g in c.captured:c.replay(g)
      GRAPH['replaying']=True
      try:return _o(self,shape_key,*a,**k)
      finally:GRAPH['replaying']=False
     cls.replay=rep
    wrapped.append(cls.__name__)
  HOOKS.update(status='installed' if wrapped else 'no_backend_found',classes=wrapped)
 except Exception as e:HOOKS.update(status='failed',error=repr(e))
def flush_hits():
 for c in list(COUNTERS.values()):c.dump(D)
def flusher():
 while True:time.sleep(5);flush_hits()
CANDS=[c for c in filter(None,os.environ.get('SCHEME_A_CANDIDATES','').split(os.pathsep))]
if CANDS:
 install_graph_hooks()
 (D/f'hit-hooks-{os.getpid()}.json').write_text(json.dumps(HOOKS))
 threading.Thread(target=flusher,daemon=True).start();atexit.register(flush_hits)
for c in CANDS:
 p=Path(c)/'patch.py';spec=importlib.util.spec_from_file_location(f'cand_{Path(c).name}',p);m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
 m.apply(coverage_logger(Path(c).name))
def batch_tag(batch):
 rs=batch.reqs;ctx=max((len(x.origin_input_ids)+len(x.output_ids) for x in rs),default=0)
 return batch.forward_mode.name,len(rs),int(batch.extend_num_tokens or 0),ctx,sum(len(x.origin_input_ids)+len(x.output_ids) for x in rs)
NVTX_WATCHDOG_S=1800
if os.environ.get('SCHEME_A_NVTX')=='1':
 # nsys writes the whole trace inside cudaProfilerStop (S2 2026-11-30: 1.9 GB, ~7 min), stalling that batch past SGLang's
 # 300 s scheduler watchdog. Only in trace sessions, raise the hard watchdog to NVTX_WATCHDOG_S; the site command is unchanged.
 import sglang.srt.managers.scheduler as _sched_mod
 _ow=_sched_mod.create_scheduler_watchdog
 def _watchdog(scheduler,watchdog_timeout,soft=False):
  if not soft and watchdog_timeout is not None:watchdog_timeout=max(watchdog_timeout,NVTX_WATCHDOG_S)
  return _ow(scheduler,watchdog_timeout,soft=soft)
 _sched_mod.create_scheduler_watchdog=_watchdog
 from sglang.srt.managers.scheduler import Scheduler
 R=D.parent;st=dict(started=False,stopped=False);_o1=Scheduler.run_batch
 def run_nvtx(self,batch,*a,**k):
  if st['stopped']:return _o1(self,batch,*a,**k)
  if not st['started']:
   if not (R/'trace-start.txt').exists():return _o1(self,batch,*a,**k)
   torch.cuda.cudart().cudaProfilerStart();st['started']=True
  if (R/'trace-stop.txt').exists():torch.cuda.synchronize();torch.cuda.cudart().cudaProfilerStop();st['stopped']=True;return _o1(self,batch,*a,**k)
  m,n,ext,ctx,_=batch_tag(batch);torch.cuda.nvtx.range_push(f'OB:{m}:{n}:ext{ext}:ctx{ctx}')
  try:return _o1(self,batch,*a,**k)
  finally:torch.cuda.nvtx.range_pop()
 Scheduler.run_batch=run_nvtx
if os.environ.get('SCHEME_A_BATCHLOG')=='1':
 from sglang.srt.managers.scheduler import Scheduler as S2
 _o2=S2.run_batch;log_file=None
 def run_log(self,batch,*a,**k):
  global log_file
  if torch.cuda.current_device()==0:
   if log_file is None:log_file=(D/'batch-log.jsonl').open('a',buffering=1)
   log_file.write(json.dumps((round(time.perf_counter(),6),*batch_tag(batch)))+'\n')
  return _o2(self,batch,*a,**k)
 S2.run_batch=run_log
if __name__=='__main__':runpy.run_module('sglang.launch_server',run_name='__main__')
