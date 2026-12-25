"""S1/S6 quality analysis per docs/GATES.md. Per question, each arm's score is the mean over its runs; paired d = cand - base;
one-sided 95% t and bootstrap bounds, stricter side gates. Thresholds from site.json 'gates'.
  analyze_quality.py <run_dir> --base qO0 qO1 .. --cand qQ0 qQ1 .. [--seed N]
  analyze_quality.py <run_dir> --base qO0 qO1            (A/A: only within-arm consistency is reported)
Each session dir holds responses.json written by runtime.quality()."""
import json,math,random,statistics as st,sys,argparse,itertools
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parent))
from common import load_site,save
def rows(run,s):return json.loads((Path(run)/s/'responses.json').read_text())['rows']
def output(row):
 ids=row.get('output_ids')
 if ids is not None:return ('ids',ids)
 if isinstance(row.get('text'),str):return ('text',row['text'])
 raise ValueError('quality response lacks both output_ids and text')
def ni(Q,base,cand,key,B,seed):
 n=len(Q[base[0]]);X=[st.mean(float(Q[s][i][key]) for s in cand) for i in range(n)];Y=[st.mean(float(Q[s][i][key]) for s in base) for i in range(n)]
 d=[x-y for x,y in zip(X,Y)];mu=st.mean(d);se=st.stdev(d)/math.sqrt(n);rng=random.Random(seed)
 bs=sorted(sum(d[rng.randrange(n)] for _ in range(n))/n for _ in range(B));lo=int(.05*B)-1;hi=int(.95*B)-1
 return dict(base=st.mean(Y)*100,cand=st.mean(X)*100,diff_pp=mu*100,t_lower95_pp=(mu-1.6449*se)*100,t_upper95_pp=(mu+1.6449*se)*100,
  boot_lower95_pp=bs[lo]*100,boot_upper95_pp=bs[hi]*100)
def main():
 ap=argparse.ArgumentParser();ap.add_argument('run');ap.add_argument('--site');ap.add_argument('--out');ap.add_argument('--base',nargs='+',required=True)
 ap.add_argument('--cand',nargs='*',default=[]);ap.add_argument('--seed',type=int,default=20261030)
 a=ap.parse_args();G=load_site(a.site)['gates'];names=a.base+a.cand;Q={s:rows(a.run,s) for s in names}
 n=len(Q[names[0]]);assert all(len(v)==n for v in Q.values()),'runs differ in question count'
 assert all([x['index'] for x in v]==list(range(n)) for v in Q.values()),'rows must be sorted by index'
 ids=lambda v:[x.get('question',x['index']) for x in v]
 assert all(ids(v)==ids(Q[names[0]]) for v in Q.values()),'runs answered different questions'
 out=dict(base=a.base,cand=a.cand,questions=n,per_run={s:dict(correct=sum(x['correct'] for x in v),truncated=sum(x['truncated'] for x in v)) for s,v in Q.items()})
 out['pairwise']={f'{x}_vs_{y}':dict(text_diff=sum(output(u)!=output(v) for u,v in zip(Q[x],Q[y])),correct_flip=sum(u['correct']!=v['correct'] for u,v in zip(Q[x],Q[y]))) for x,y in itertools.combinations(names,2)}
 if a.cand:
  acc=ni(Q,a.base,a.cand,'correct',G['bootstrap'],a.seed);tr=ni(Q,a.base,a.cand,'truncated',G['bootstrap'],a.seed)
  ok=dict(accuracy_ok=min(acc['boot_lower95_pp'],acc['t_lower95_pp'])>=G['acc_lower_pp'],truncation_ok=max(tr['boot_upper95_pp'],tr['t_upper95_pp'])<=G['trunc_upper_pp'])
  out.update(accuracy=acc,truncation=tr,gate=ok,verdict='质量统计非劣通过' if all(ok.values()) else '质量非劣未通过',
   flips=dict(base_only=sum(all(Q[s][i]['correct'] for s in a.base) and not any(Q[s][i]['correct'] for s in a.cand) for i in range(n)),
              cand_only=sum(all(Q[s][i]['correct'] for s in a.cand) and not any(Q[s][i]['correct'] for s in a.base) for i in range(n))))
 save(a.out or Path(a.run)/'analysis_quality.json',out)
 print(json.dumps(out['per_run'],ensure_ascii=False))
 if a.cand:
  for k in('accuracy','truncation'):v=out[k];print(k,f"diff {v['diff_pp']:+.3f}pp  t[{v['t_lower95_pp']:+.3f},{v['t_upper95_pp']:+.3f}]  boot[{v['boot_lower95_pp']:+.3f},{v['boot_upper95_pp']:+.3f}]")
  print('gate',out['gate'],out['verdict'],'flips',out['flips'])
 for k,v in out['pairwise'].items():print(k,v)
if __name__=='__main__':main()
