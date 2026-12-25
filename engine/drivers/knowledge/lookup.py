"""对 S3 已筛出的热点查本地快照，给开发和复核提供有界参考，不执行外部代码。"""
import hashlib
import json
from pathlib import Path
import re
import sys

from kb_network import kernel_terms, search_rows, site_context

KB = Path(__file__).resolve().parent/'kb'
CATALOG_SHA256 = '6d1bad95395f9d5ab66ad96293d7bf36061d3a223bb23ca2352e0c6e1c014320'


def excerpt(value, limit):
    # 新增：只传文本，过滤网址、本机路径和可能的凭据，避免原始资料进入提示词。
    text = ' '.join(str(value or '').split())
    text = re.sub(r'(?i)https?://\S+|/(?:mnt\d*|root|home|srv|opt|tmp)/\S+', '[省略]', text)
    text = re.sub(r'(?i)(?:sk-|ghp_|github_pat_|Bearer\s+|(?:api[_-]?key|password|secret|token)\s*[:=]\s*)\S+',
                  '[已隐藏]', text)
    return text[:limit]


def network_references(site, lookup):
    # 新增：不联网。条目正文、工程代码和链接不进入候选或模型上下文。
    folder = KB/'network/lxe-inference-optimization'
    meta = json.loads((folder/'meta.json').read_bytes())
    raw = (folder/'catalog.jsonl').read_bytes()
    digest = hashlib.sha256(raw).hexdigest()
    if digest != CATALOG_SHA256 or digest != meta['catalog_sha256']:
        raise ValueError('外部知识目录与发布快照不符')
    catalog = [json.loads(line) for line in raw.splitlines() if line.strip()]
    if len(catalog) != meta['total'] or len({r['network_id'] for r in catalog}) != len(catalog):
        raise ValueError('外部知识目录条数不符或编号重复')
    ctx = site_context(site, lookup['env'])
    ctx['arch'] = lookup.get('arch') or ctx['arch']
    matches = []
    for row in lookup['rows']:
        terms = kernel_terms(row['kernel'])
        if not terms:
            continue
        hits = search_rows(catalog, terms, ctx)
        matches.append((row, hits))
    # 先取每个高耗时热点的最佳线索，再补充次优，最多八条。
    selected = {}
    for rank in range(3):
        for row, hits in matches:
            if rank >= len(hits):
                continue
            hit = hits[rank]
            key = hit['network_id']
            match = hit['environment_match']
            selected.setdefault(key, dict(
                id=key, title=excerpt(hit['name'], 140), summary=excerpt(hit['summary'], 320),
                kernel=excerpt(row['kernel'], 128), pct_gpu=row['pct_all_gpu'],
                hardware_match=match['hardware'], model_match=match['model']))
            if len(selected) == 8:
                break
        if len(selected) == 8:
            break
    return dict(source=meta['source_id'], catalog_sha256=digest, catalog_size=len(catalog),
                network=list(selected.values()))


if __name__ == '__main__':
    # 修改：只查已校验的外部目录，无需加载团队事实、索引或校验脚本。
    site_path, lookup_path = map(Path, sys.argv[1:])
    lookup = json.loads(lookup_path.read_bytes())
    result = network_references(json.loads(site_path.read_bytes()), lookup)
    print(json.dumps(result, ensure_ascii=True))
