"""Build report-only long-context retrieval probes from a local tokenizer.

Use before drive.py freeze. These synthetic probes are not a production quality
benchmark and do not replace the frozen task-quality gate.
"""
import argparse
import json
import random
from pathlib import Path

from common import load_site
from drive import put


def build(tokenizer, lengths, seed=20261030):
 rng = random.Random(seed); probes = []
 filler = tokenizer.encode(' Ordinary background text without access codes.', add_special_tokens=False)
 if not filler: raise ValueError('tokenizer produced empty filler')
 marker = '__SCHEME_A_CONTEXT_SLOT__'
 for n in lengths:
  for position in (.1, .5, .9):
   code = str(rng.randrange(10000000, 100000000))
   prompt = f'Read the document.\n{marker}\nWhat is the access code in the document? Reply with only the code.'
   rendered = tokenizer.apply_chat_template([dict(role='user', content=prompt)], tokenize=False,
                                             add_generation_prompt=True, enable_thinking=False)
   if rendered.count(marker) != 1: raise ValueError('chat template must preserve context placeholder exactly once')
   pre, post = rendered.split(marker)
   left = tokenizer.encode(pre, add_special_tokens=False); right = tokenizer.encode(post, add_special_tokens=False)
   needle = tokenizer.encode(f'\nThe access code is {code}.\n', add_special_tokens=False)
   available = n-len(left)-len(right)-len(needle)
   if available < 1: raise ValueError('probe length too short for template')
   background = (filler*((available+len(filler)-1)//len(filler)))[:available]
   split = int(available*position)
   ids = left+background[:split]+needle+background[split:]+right
   probes.append(dict(id=f'needle-{n}-{int(position*100)}', input_ids=ids, expected=code,
                      input_len=len(ids), position=position, seed=seed, report_only=True))
 return probes


def main():
 p = argparse.ArgumentParser(description=__doc__)
 p.add_argument('--site'); p.add_argument('--out', type=Path, required=True)
 p.add_argument('--lengths', type=int, nargs='+'); p.add_argument('--seed', type=int, default=20261030)
 a = p.parse_args(); site = load_site(a.site)
 args = site['server']['args']; model = args[args.index('--model-path')+1]
 context = int(args[args.index('--context-length')+1])
 lengths = a.lengths or sorted({int(b[1]) for b in site['workload']['targets']['buckets'][1:]})
 if any(n <= 0 or n+site['quality']['max_new_tokens'] > context for n in lengths):
  p.error('probe length plus generation budget must fit configured context')
 if a.out.exists(): p.error('output exists; choose a new file')
 from transformers import AutoTokenizer
 tokenizer = AutoTokenizer.from_pretrained(model, local_files_only=True)
 probes = build(tokenizer, lengths, a.seed); put(a.out, probes)
 print(f'{len(probes)} report-only probes, lengths {lengths}: {a.out}')


if __name__ == '__main__': main()
