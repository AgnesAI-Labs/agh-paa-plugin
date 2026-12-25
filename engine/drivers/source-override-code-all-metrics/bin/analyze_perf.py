"""S1/S5 performance analysis per docs/GATES.md. Metrics and thresholds come from site.json 'gates'.
  aa mode: analyze_perf.py aa <run_dir> --sessions AA0 AA1 AA2 AA3 [--phase P1]
  ab mode: analyze_perf.py ab <run_dir> --base O0 O1 .. --cand Q0 Q1 ..   (pair k = base[k], cand[k])
  ab mode also takes --aa <S1 aa.json> to report the shadow noise rule (L4 / SpecPilot point 3, report only).
Each session dir holds <phase>.json written by runtime.replay().
Robust figures (medians, trimmed means, outlier requests, paired log-ratio medians, the shadow rule) are reported
next to the gate figures and never change a verdict; changing the gates follows the GATES revision rule.
Per-request paired metrics (ttft_pr, ttft_long_pr; GATES revision 2026-11-26) have no per-launch value: within a pair
they take, over the request ids that succeeded in both launches, the median of log(TTFT_cand / TTFT_base) as d.
A metric's role comes from the gates: listed in gates.ni -> 'ni', otherwise 'report'."""
import json,math,statistics as st,sys,argparse
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parent))
from common import load_site,save,stress_gates
T95={1:6.314,2:2.920,3:2.353,4:2.132,5:2.015,6:1.943,7:1.895,8:1.860,9:1.833}  # one-sided 95% t by df
OUTLIER_TTFT_X=5     # report requests whose TTFT exceeds 5x the session median
SHADOW_MIN_PCT=1.0   # shadow rule: gain lower bound must exceed 1% + 2 x A/A pair noise
def trimmed(v,p=.1):
 v=sorted(v);k=int(len(v)*p);return st.mean(v[k:len(v)-k] or v)
def outliers(ph):
 ok=[x for x in ph['rows'] if 'error' not in x]
 if not ok:return []
 med=st.median(x['ttft_s'] for x in ok)
 return [dict(id=x.get('id'),ttft_s=x['ttft_s'],e2e_s=x['e2e_s'],ttft_x_median=round(x['ttft_s']/med,2) if med else None)
         for x in ok if med and x['ttft_s']>OUTLIER_TTFT_X*med]
def q(v,p):v=sorted(v);return v[min(len(v)-1,math.ceil(p*len(v))-1)]
def metrics(ph,long_input):
 ok=[x for x in ph['rows'] if 'error' not in x];tp=[x for x in ok if x.get('tpot_s') is not None]
 ttft=[x['ttft_s'] for x in ok];lng=[x['ttft_s'] for x in ok if x['input_len']>=long_input];itl=[x['itl_p99_s'] for x in ok if x.get('itl_p99_s')]
 return dict(n_err=len(ph['rows'])-len(ok),
  tpot_tokw=sum(x['tpot_s']*(x['completion_tokens']-1) for x in tp)/sum(x['completion_tokens']-1 for x in tp),
  e2e_mean=st.mean(x['e2e_s'] for x in ok),ttft_p50=q(ttft,.5),ttft_p95=q(ttft,.95),
  ttft_long_p50=q(lng,.5) if lng else None,itl_p99_med=st.median(itl) if itl else None,
  tpot_mean=st.mean(x['tpot_s'] for x in tp),
  e2e_median=st.median(x['e2e_s'] for x in ok),e2e_trim10=trimmed([x['e2e_s'] for x in ok]),
  tpot_median=st.median(x['tpot_s'] for x in tp) if tp else None,
  cached_cov=sum(x.get('cached_tokens') or 0 for x in ok)/sum(x['input_len'] for x in ok),
  out_tok_s=out_tok_s(ok),
  **spec_metrics(tp))
def out_tok_s(ok):
 """Throughput of one phase (GATES revision 2026-11-26, P3): completion tokens of all successful requests / (last
 finish - first send). Higher is better; HIGHER_BETTER flips the pair log ratio so that gain is negative as for times.
 None when rows carry no send times."""
 if not ok or any(x.get('sent_s') is None for x in ok):return None
 span=max(x['sent_s']+x['e2e_s'] for x in ok)-min(x['sent_s'] for x in ok)
 return sum(x['completion_tokens'] for x in ok)/span if span>0 else None
HIGHER_BETTER={'out_tok_s'}
def spec_metrics(tp):
 """Speculative decoding: decode time per verify step and accepted tokens per step. None when the rows carry no
 spec counts (non-speculative server). Per-step time does not move with accept length, unlike TPOT and E2E."""
 sp=[x for x in tp if x.get('spec_verify_ct')]
 if not sp or len(sp)<len(tp):return dict(verify_step_s=None,accept_len=None)
 steps=sum(x['spec_verify_ct'] for x in sp)
 return dict(verify_step_s=sum(x['tpot_s']*(x['completion_tokens']-1) for x in sp)/steps,
  accept_len=sum(x['completion_tokens']-1 for x in sp)/steps)
PAIRED={'ttft_pr':False,'ttft_long_pr':True}   # per-request paired TTFT; True = only input_len >= gates.long_input
REPORT=('out_tok_s','e2e_mean','tpot_tokw','tpot_mean','e2e_median','e2e_trim10','tpot_median','verify_step_s','accept_len','ttft_p50','ttft_long_p50','ttft_p95','itl_p99_med',*PAIRED)
def by_id(ph):
 """Successful rows keyed by request id; None when ids are missing or repeated (requests cannot be paired)."""
 ok=[x for x in ph['rows'] if 'error' not in x];ids=[x.get('id') for x in ok]
 if any(i is None for i in ids) or len(set(ids))!=len(ids):return None
 return dict(zip(ids,ok))
def paired_ids(a,b,m,long_input):
 if a is None or b is None:return []
 return sorted((i for i in set(a)&set(b) if not PAIRED[m] or a[i]['input_len']>=long_input),key=str)
def paired_d(a,b,m,long_input):
 """d of one pair (a = base, b = cand): median over common successful requests of log(TTFT_b / TTFT_a); None if none."""
 ids=[i for i in paired_ids(a,b,m,long_input) if a[i]['ttft_s']>0 and b[i]['ttft_s']>0]
 return st.median(math.log(b[i]['ttft_s']/a[i]['ttft_s']) for i in ids) if ids else None
def paired_level(a,b,m,long_input):
 """Report-only level of one arm for a paired metric: median TTFT of that arm over the paired requests."""
 ids=paired_ids(a,b,m,long_input);return (st.median(a[i]['ttft_s'] for i in ids),st.median(b[i]['ttft_s'] for i in ids)) if ids else (None,None)
def load_ph(run,s,phase):return json.loads((Path(run)/s/f'{phase}.json').read_text())
def load_m(run,s,phase,G):return metrics(load_ph(run,s,phase),G['long_input'])
def interval(d):
 n=len(d);mu=st.mean(d);se=st.stdev(d)/math.sqrt(n);t=T95[n-1]
 return dict(change_pct=(math.exp(mu)-1)*100,lower95_pct=(math.exp(mu-t*se)-1)*100,upper95_pct=(math.exp(mu+t*se)-1)*100,pairs_improved=sum(x<0 for x in d),pairs=n,
  median_change_pct=(math.exp(st.median(d))-1)*100)
def verdict_gain(u):return '达到3%目标' if u<=-3 else '≥1%改善' if u<=-1 else '确认改善' if u<0 else '证据不足'
def aa(a,G):
 phase=a.phase;ms=[load_m(a.run,s,phase,G) for s in a.sessions]
 keys=[k for k in ms[0] if k not in('n_err',) and all(m[k] for m in ms)]
 sd={k:st.stdev(math.log(m[k]) for m in ms) for k in keys}
 R=[by_id(load_ph(a.run,s,phase)) for s in a.sessions];pair_noise={}
 for m in PAIRED:   # A/A pair noise of the per-request paired metrics: RMS of d over all launch pairs
  d=[paired_d(R[i],R[j],m,G['long_input']) for i in range(len(R)) for j in range(i+1,len(R))]
  if d and all(x is not None for x in d):
   rms=math.sqrt(st.mean(x*x for x in d));sd[m]=rms/math.sqrt(2)   # log_sd convention: pair noise = sqrt(2) x log_sd
   pair_noise[m]=dict(pairs=len(d),rms_log=rms,pair_noise_pct=(math.exp(rms)-1)*100)
 prim=[m for p,m in G['primary'] if p==phase] or [G['primary'][0][1]]
 miss=[k for k in prim if k not in sd]
 assert not miss,f'primary metric {miss} missing in some session (verify_step_s needs speculative decoding counts)'
 sg=max(sd[k] for k in prim);N=min(G['n_max'],max(G['n_min'],math.ceil((1.94*math.sqrt(2)*sg/G['detect'])**2)))
 out_l={s:outliers(load_ph(a.run,s,phase)) for s in a.sessions}
 return dict(mode='aa',phase=phase,sessions=a.sessions,metrics=ms,outliers=out_l,log_sd=sd,paired_noise=pair_noise,gate_metrics=prim,s_gate=sg,N=N,abort=sg>G['aa_max_sd'],errors=[m['n_err'] for m in ms])
# 新增：只对 P1/P2 的八项统计上界计数，不能跨项抵扣。
def ni_exceptions(rows,gates):
 policy=gates.get('ni_policy')
 if not policy or gates.get('gate_profile')!='kernel':return set()
 metrics={'ttft_p50','ttft_long_p50','itl_p99_med','ttft_p95'}
 keys={f'{phase}:{metric}' for phase in ('P1','P2') for metric in metrics}
 if (policy!={'max_exceptions':2,'ceiling_pct':5} or len(gates['ni'])!=4
     or dict(gates['ni'])!={m:0.02 for m in metrics}
     or {k for k,v in rows.items() if v.get('role')=='ni'}!=keys):
  raise ValueError('Unexpected S5 NI gates')
 exceptions=set()
 for key in keys:
  upper=rows[key].get('upper95_pct')
  if type(upper) not in (int,float) or not math.isfinite(upper) or upper>policy['ceiling_pct']:
   return set()
  if upper>2:exceptions.add(key)
 return exceptions if len(exceptions)<=policy['max_exceptions'] else set()

def ab(a,G):
 assert len(a.base)==len(a.cand)>=2,'need equal base/cand lists, >=2 pairs'
 unknown=[m for m,_ in G['ni'] if m not in REPORT]
 if unknown:raise ValueError(f'unknown non-inferiority metrics in gates.ni: {unknown}')
 G=gate_profile(G,getattr(a,'gate_profile','kernel'))
 phases=sorted(set(G['ni_phases'])|set(G['report_phases']))
 out=dict(mode='ab',base=a.base,cand=a.cand,sessions={},results={},invalid_pairs=[])
 M={};RAW={}
 for ph in phases:
  for s in a.base+a.cand:
   p=Path(a.run)/s/f'{ph}.json'
   if p.exists():
    raw=json.loads(p.read_text());M[s,ph]=metrics(raw,G['long_input']);out['sessions'][f'{s}-{ph}']=M[s,ph];RAW[s,ph]=by_id(raw)
    o=outliers(raw)
    if o:out.setdefault('outliers',{})[f'{s}-{ph}']=o
 for k,(b,c) in enumerate(zip(a.base,a.cand)):
  for ph in phases:   # report-only phases (P3 of a kernel candidate) never invalidate the verdict
   key='invalid_pairs' if ph in G['ni_phases'] else 'report_invalid_pairs'
   if (b,ph) not in M or (c,ph) not in M:
    out.setdefault(key,[]).append(dict(pair=k,phase=ph,reason='missing phase data'))
   elif M[b,ph]['n_err']!=M[c,ph]['n_err']:out.setdefault(key,[]).append(dict(pair=k,phase=ph,base_err=M[b,ph]['n_err'],cand_err=M[c,ph]['n_err']))
 bad={(x['pair'],x['phase']) for x in out['invalid_pairs']+out.get('report_invalid_pairs',[])}
 def pair(b,c,ph,m):
  """(d, base level, cand level) of one valid pair, or None."""
  if m in PAIRED:
   d=paired_d(RAW[b,ph],RAW[c,ph],m,G['long_input'])
   return None if d is None else (d,*paired_level(RAW[b,ph],RAW[c,ph],m,G['long_input']))
  if not (M[b,ph][m] and M[c,ph][m]):return None
  d=math.log(M[c,ph][m]/M[b,ph][m]);return (-d if m in HIGHER_BETTER else d,M[b,ph][m],M[c,ph][m])
 def run(ph,m,role,thr=None):
  rows=[pair(b,c,ph,m) for k,(b,c) in enumerate(zip(a.base,a.cand)) if (b,ph) in M and (k,ph) not in bad]
  rows=[x for x in rows if x is not None]
  if len(rows)<2:return dict(role=role,verdict='数据不足')
  r=interval([d for d,_,_ in rows]);r.update(role=role,base=st.mean(x for _,x,_ in rows),cand=st.mean(x for _,_,x in rows))
  if m in PAIRED:r['method']='每对内对两臂都成功的同一请求取 log(TTFT_cand/TTFT_base) 的中位数；base/cand 为配对请求的 TTFT 中位数（仅报告）'
  u=r['upper95_pct']
  r['verdict']=verdict_gain(u) if role=='primary' else ('非劣通过' if u<=thr*100 else '证据不足') if role=='ni' else '仅报告'
  return r
 for ph,m in G['primary']:out['results'][f'{ph}:{m}']=run(ph,m,'primary')
 for ph,m,thr in G.get('ni_phase',[]):out['results'].setdefault(f'{ph}:{m}',run(ph,m,'ni',thr))
 for ph in G['ni_phases']+G['report_phases']:
  if ph in G['ni_phases']:
   for m,thr in G['ni']:out['results'].setdefault(f'{ph}:{m}',run(ph,m,'ni',thr))
  for m in REPORT:(m in PAIRED or all(M.get((k,ph),{}).get(m) for k in a.base+a.cand)) and out['results'].setdefault(f'{ph}:{m}',run(ph,m,'report'))
 R=out['results'];prim_ok=all(R[f'{p}:{m}']['verdict'] in('确认改善','≥1%改善','达到3%目标') for p,m in G['primary'])
 # 修改：保留逐项统计，明确标记获得容错的指标。
 for key in ni_exceptions(R,G):R[key]['verdict']='容错通过'
 ni_ok=all(v['verdict'] in ('非劣通过','容错通过') for v in R.values() if v['role']=='ni')
 if G.get('ni_policy'):
  ni_ok=ni_ok and all(v.get('pairs')==len(a.base)==len(a.cand) for v in R.values() if v['role'] in ('primary','ni'))
 out['overall']='性能通过' if prim_ok and ni_ok and not out['invalid_pairs'] else '性能未通过'
 out['gates_used']=dict(primary=G['primary'],ni=G['ni'],long_input=G['long_input'],gate_profile=G['gate_profile'],ni_phase=G['ni_phase'],ni_phases=G['ni_phases'],
                     report_phases=G['report_phases'],stress={k:G['stress'][k] for k in ('phase','k','saturated') if k in G['stress']} if stress_phase(G) else None)
 if G.get('ni_policy'):out['gates_used']['ni_policy']=G['ni_policy']  # 新增：随结果保存规则。
 aa_sd=getattr(a,'aa_log_sd',None)
 if aa_sd:out['shadow_noise_rule']=shadow(R,G,aa_sd)
 return out
PROFILES=('kernel','memory')
def stress_phase(G):
 """The frozen stress phase (GATES revision 2026-11-26) or None: gates.stress = {"phase": "P3", ...}."""
 s=G.get('stress');return s['phase'] if isinstance(s,dict) and s.get('phase') else None
def gate_profile(G,profile):
 """Gates for one candidate's declared gate_profile (GATES revision 2026-11-26).
 kernel: site primary unchanged; the stress phase, if any, is report only.
 memory: primary = stress-phase ttft_pr and out_tok_s; each site primary becomes non-inferiority at memory_site_ni (+1%)."""
 G=dict(G);profile=profile or 'kernel'
 if profile not in PROFILES:raise ValueError(f'gate_profile must be one of {PROFILES}')
 sp=stress_phase(G);base=sorted({p for p,_ in G['primary']}|{'P1'})
 G.update(gate_profile=profile,ni_phase=[],ni_phases=base,report_phases=[sp] if sp and sp not in base else [])
 if profile=='kernel':return G
 if not sp or G['stress'].get('saturated') is not True:
  raise ValueError('gate_profile memory needs a stress phase whose S0 calibration saturated the KV pool or the queue')
 thr=G.get('memory_site_ni',0.01)
 G['ni_phase']=[[p,m,thr] for p,m in G['primary']]
 G['primary']=[[sp,'ttft_pr'],[sp,'out_tok_s']]
 G.update(ni_phases=sorted(set(base)|{sp}),report_phases=[])
 return G
def memory_noise(sd,G):
 """S1 noise that sets N for gate_profile memory candidates: max of the stress-phase ttft_pr and out_tok_s log sd."""
 sp=stress_phase(G);keys=[f'{sp}:ttft_pr',f'{sp}:out_tok_s']
 if not sp or any(k not in sd for k in keys):return None
 s=max(sd[k] for k in keys)
 return dict(phase=sp,metrics=keys,s_gate=s,N=min(G['n_max'],max(G['n_min'],math.ceil((1.94*math.sqrt(2)*s/G['detect'])**2))),abort=s>G['aa_max_sd'])
def shadow(R,G,aa_sd):
 """Report only: would each primary target pass 'gain lower bound > 1% + 2 x noise'? noise = A/A pair noise,
 sqrt(2) x the between-launch log sd of that metric from S1 (two independent launches per pair)."""
 rows={}
 for ph,m in G['primary']:
  r=R[f'{ph}:{m}'];sd=aa_sd.get(f'{ph}:{m}')
  if sd is None or 'upper95_pct' not in r:rows[f'{ph}:{m}']=dict(verdict='无数据');continue
  noise=(math.exp(math.sqrt(2)*sd)-1)*100;thr=SHADOW_MIN_PCT+2*noise;gain_lb=-r['upper95_pct']
  rows[f'{ph}:{m}']=dict(aa_log_sd=sd,pair_noise_pct=noise,threshold_pct=thr,gain_lower95_pct=gain_lb,
                         verdict='影子规则通过' if gain_lb>thr else '影子规则不通过')
 return dict(applied=False,rule='增益 95% 下界 > 1% + 2 × A/A 配对噪声（√2 × S1 启动间 log 标准差）',rows=rows)
def main():
 ap=argparse.ArgumentParser();ap.add_argument('mode',choices=['aa','ab']);ap.add_argument('run');ap.add_argument('--site');ap.add_argument('--out')
 ap.add_argument('--aa',help='S1 aa.json: report the shadow noise rule (ab mode, report only)')
 ap.add_argument('--gate-profile',default='kernel',choices=['kernel','memory'],help='ab: the candidate\'s declared gate_profile')
 ap.add_argument('--sessions',nargs='*');ap.add_argument('--phase',default='P1');ap.add_argument('--base',nargs='*');ap.add_argument('--cand',nargs='*')
 ap.add_argument('--freeze',help='S0/freeze.json: the frozen stress calibration (k, saturated) for gate_profile memory')
 a=ap.parse_args();G=load_site(a.site)['gates']
 if a.freeze:G=stress_gates(G,json.loads(Path(a.freeze).read_text()))
 a.aa_log_sd=None
 if a.aa:   # drive.py aa.json keys are 'phase:metric'; analyze_perf aa output keys are bare metrics of its phase
  d=json.loads(Path(a.aa).read_text());a.aa_log_sd={(k if ':' in k else f"{d.get('phase','P1')}:{k}"):v for k,v in d['log_sd'].items()}
 res=aa(a,G) if a.mode=='aa' else ab(a,G)
 save(a.out or Path(a.run)/f'analysis_perf_{a.mode}.json',res)
 if a.mode=='aa':
  print('log_sd',{k:round(v,4) for k,v in res['log_sd'].items()});print('paired_noise_pct',{k:round(v['pair_noise_pct'],2) for k,v in res['paired_noise'].items()})
  print('s_gate',round(res['s_gate'],4),'N',res['N'],'abort',res['abort'],'errors',res['errors'])
 else:
  for k,v in res['results'].items():
   if 'change_pct' in v:print(f"{k:22s} {v['role']:7s} {v['change_pct']:+7.2f}% [{v['lower95_pct']:+.2f},{v['upper95_pct']:+.2f}] 中位 {v['median_change_pct']:+.2f}% {v['pairs_improved']}/{v['pairs']} {v['verdict']}")
   else:print(k,v['verdict'])
  for k,v in res.get('shadow_noise_rule',{}).get('rows',{}).items():print('shadow',k,v['verdict'],
   f"门槛 {v['threshold_pct']:.2f}% 增益下界 {v['gain_lower95_pct']:.2f}%" if 'threshold_pct' in v else '')
  for k,v in res.get('outliers',{}).items():print('outliers',k,[x['id'] for x in v])
  print('invalid_pairs',res['invalid_pairs']);print('overall',res['overall'])
if __name__=='__main__':main()
