"""S0: deterministic production-shaped replay workload. All targets come from site.json 'workload'; same config + seed => byte-identical output.
Token ids are not stored: each request is a list of [seed, n] segments materialized by runtime.Workload (negative seed = shared doc prefix).
Classes: 'high' = multi-turn continuation of the next-shorter request (ratio .90-.995); 'partial' = first p tokens of one of `docs` documents;
'zero' = fresh. Outputs follow a log-linear fit through the production quantiles; the top tail is fitted to the target mean.
Usage: gen_workload.py <out.json> [--site config/site.json]"""
import json,math,random,sys,argparse
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parent))
from common import load_site
def strat(n,ps):
 c=[int(n*p) for p in ps];r=sorted(range(len(ps)),key=lambda i:-(n*ps[i]-c[i]))
 for i in r[:n-sum(c)]:c[i]+=1
 return c
def logu(rng,a,b,k):return [int(math.exp(math.log(a)+(math.log(b)-math.log(a))*(j+rng.random())/k)) for j in range(k)]
def outq(u,pts,top):
 pts=pts+[(.99,top),(1,int(top*1.5))]
 for (u0,v0),(u1,v1) in zip(pts,pts[1:]):
  if u<=u1:return max(1,int(round(math.exp(math.log(v0)+(math.log(v1)-math.log(v0))*(u-u0)/(u1-u0)))))
def lengths(rng,W):
 B=W['targets']['buckets'];ks=strat(W['n'],[b[2] for b in B]);L=[];split=W['targets'].get('short_split')
 a,b,_=B[0]
 if split and a<split<b:
  lo=round(ks[0]*.94);L+=logu(rng,a,split,lo)+logu(rng,split,b,ks[0]-lo)
 else:L+=logu(rng,a,b,ks[0])
 for (a,b,_),k in list(zip(B,ks))[1:]:L+=logu(rng,a,b,k)
 return sorted(L)
def build(W,alpha,top):
 T=W['targets'];N=W['n'];rng=random.Random(W['seed']);L=lengths(rng,W);nz,npart,nh=strat(N,[T['classes'][k] for k in ('zero','partial','high')])
 ok=[c for c in range(1,N) if .90<=L[c-1]/L[c]<=.995 and L[c]-L[c-1]>=16];kids=set()
 assert len(ok)>=nh,'not enough continuation pairs for the high-hit share; widen buckets or lower n'
 while len(kids)<nh:kids.add(rng.choices(ok,[L[j]**alpha for j in ok])[0])
 parent={c:c-1 for c in kids};roots=[i for i in range(N) if i not in kids];partial=set(rng.sample(roots,npart))
 seg=[1000];info={}
 def nseg():seg[0]+=1;return seg[0]
 for i in range(N):
  if i in kids:info[i]=dict(cls='high',segments=info[parent[i]]['segments']+[[nseg(),L[i]-L[parent[i]]]],expected_hit=L[parent[i]]/L[i],parent=parent[i])
  elif i in partial:
   p=min(max(int(rng.uniform(.05,.90)*L[i]),512),W['doc_prefix_max'],L[i]-64)
   info[i]=dict(cls='partial',segments=[[-(1+rng.randrange(W['docs'])),p],[nseg(),L[i]-p]],expected_hit=p/L[i])
  else:info[i]=dict(cls='zero',segments=[[nseg(),L[i]]],expected_hit=0.0)
 order=[i for i in range(N) if i not in kids];rng.shuffle(order)
 for c in sorted(kids):
  pos=order.index(parent[c]);order.insert(min(pos+rng.randint(1,4),len(order)),c)
 us=[(k+.5)/N for k in range(N)];rng.shuffle(us);reqs=[];t=0.0;pts=[tuple(x) for x in T['out_quantiles']]
 for n,(i,u) in enumerate(zip(order,us)):
  t+=rng.expovariate(W['rate']);reqs.append(dict(id=i,seq=n,input_len=L[i],output_len=min(outq(u,pts,top),W['ctx']-L[i]-16),arrival_s=round(t,3),**info[i]))
 return reqs
def score(W,reqs):
 T=W['targets'];B=T['buckets'];n=len(reqs)
 def b_of(x):return next(i for i,(a,b,_) in enumerate(B) if x<b or i==len(B)-1)
 bs=[0]*len(B)
 for r in reqs:bs[b_of(r['input_len'])]+=1
 bs=[x/n for x in bs];cov=sum(r['input_len']*r['expected_hit'] for r in reqs)/sum(r['input_len'] for r in reqs)
 o=sorted(r['output_len'] for r in reqs);ins=sorted(r['input_len'] for r in reqs)
 s=dict(bucket_share=[round(x,3) for x in bs],token_cov=round(cov,3),out_median=o[n//2],out_mean=round(sum(o)/n,1),out_p90=o[int(.9*n)],out_p95=o[int(.95*n)],
  in_median=ins[n//2],in_mean=round(sum(ins)/n),in_p95=ins[int(.95*n)],in_max=ins[-1],class_share={k:round(sum(r['cls']==k for r in reqs)/n,3) for k in T['classes']},
  makespan_s=reqs[-1]['arrival_s'],total_in_tokens=sum(ins),uncached_in_tokens=round(sum(r['input_len']*(1-r['expected_hit']) for r in reqs)),total_out_tokens=sum(o))
 s['bucket_dev_pp']=[round(100*(a-b[2]),1) for a,b in zip(bs,B)]
 return abs(cov-T['token_cov'])+abs(s['out_mean']-T['out_mean'])/T['out_mean'],s
def main():
 ap=argparse.ArgumentParser();ap.add_argument('out');ap.add_argument('--site');ap.add_argument('--seed',type=int,help='override workload.seed (B3 D3: S0 development workload)')
 a=ap.parse_args();W=load_site(a.site)['workload']
 if a.seed is not None:W=dict(W,seed=a.seed)
 best=None
 for alpha in [0,.5,1,1.5,2,2.5,3,4]:
  for top in W['targets'].get('out_top_candidates',[8000,10000,12000]):  # P99 output candidates; must exceed the P95 target
   e,s=score(W,build(W,alpha,top))
   if best is None or e<best[0]:best=(e,alpha,top,s)
 e,alpha,top,s=best;reqs=build(W,alpha,top)
 with Path(a.out).open('x') as f:f.write(json.dumps(dict(seed=W['seed'],params=dict(alpha=alpha,out_top=top,rate=W['rate'],n=W['n'],docs=W['docs'],doc_prefix_max=W['doc_prefix_max']),
  achieved=s,targets=W['targets'],requests=reqs)))
 print(json.dumps(dict(err=round(e,3),alpha=alpha,top=top,**s)))
 bad=[d for d in s['bucket_dev_pp'] if abs(d)>2]
 if bad:print('WARNING: bucket share deviates >2pp from target:',s['bucket_dev_pp'],file=sys.stderr)
if __name__=='__main__':main()
