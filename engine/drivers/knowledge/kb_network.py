"""从 performance-analysis-agent 3161769 的 bin/kb_network.py 复用本地分词、环境匹配与排序。
仅保留检索部分，不含联网、下载或缓存更新。"""
import re


TOKEN_RE = re.compile(r'[A-Za-z0-9]+')
STOPWORDS = {
    'void', 'const', 'static', 'struct', 'class', 'template', 'typename', 'kernel', 'kernels',
    'device', 'entry', 'impl', 'params', 'param', 'align', 'cutlass', 'cute', 'tensorop',
    'warp', 'block', 'thread', 'grid', 'launch', 'bounds', 'shared', 'global', 'local',
    'mainloop', 'collective', 'builder', 'sm80', 'sm86', 'sm89', 'sm90', 'sm100', 'sm120',
    'bf16', 'fp16', 'fp32', 'f16', 'f32', 'int32', 'int64', 'uint32', 'uint64', 'half',
    'float', 'double', 'size_t', 'true', 'false', 'cuda', 'gpu', 'nvidia', 'torch',
}


def tokenize(text):
    text = str(text or '')
    text = re.sub(r'([a-z0-9])([A-Z])', r'\1 \2', text)
    text = re.sub(r'([A-Z]+)([A-Z][a-z])', r'\1 \2', text)
    out, seen = [], set()
    for raw in TOKEN_RE.findall(text):
        t = raw.lower()
        if len(t) < 3 or t in STOPWORDS or t.isdigit():
            continue
        if t.startswith('sm') and t[2:].isdigit():
            continue
        if t not in seen:
            seen.add(t)
            out.append(t)
    return out


def kernel_terms(kernel_name):
    terms = tokenize(kernel_name)
    # keep a bounded, deterministic set; long C++ names otherwise repeat template noise
    return terms[:24]


def _norm_tag(value):
    return re.sub(r'[^a-z0-9]+', ' ', str(value or '').lower()).strip()


def environment_match(row, ctx):
    """Compare a network item's hardware/model tags with the run's site context."""
    gpu = ctx.get('gpu') if isinstance(ctx, dict) else None
    model = ctx.get('model') if isinstance(ctx, dict) else None
    arch = ctx.get('arch') if isinstance(ctx, dict) else None
    hw = list(row.get('hardware_tags') or []) + list(row.get('hardware') or [])
    md = list(row.get('model_tags') or []) + list(row.get('models') or [])
    notes = []
    if not gpu or not hw:
        hardware = 'unknown'
    else:
        g = _norm_tag(gpu)
        if any(g == _norm_tag(t) or g in _norm_tag(t) for t in hw):
            hardware = 'same'
            notes.append(f'GPU {gpu} 与条目硬件标签一致')
        elif arch and any(str(arch).lower().replace('_', '') in str(t).lower().replace('_', '') for t in hw):
            hardware = 'related'
            notes.append(f'GPU 架构 {arch} 出现在条目硬件信息中')
        else:
            hardware = 'none'
            notes.append(f'条目硬件标签未包含 {gpu}')
    if not model or not md:
        model_match = 'unknown'
    else:
        m = _norm_tag(model)
        tags = [_norm_tag(t) for t in md if _norm_tag(t)]
        # 修改：纯中文名称规范化后可能为空，不能误判为匹配每个模型。
        if m and any(m == t or m in t or t in m for t in tags):
            model_match = 'same'
            notes.append(f'模型 {model} 与条目模型标签一致')
        else:
            mt = set(m.split())
            related = any(mt & set(t.split()) for t in tags)
            model_match = 'related' if related else 'none'
            if related:
                notes.append(f'模型 {model} 与条目模型标签有共同词')
            else:
                notes.append(f'条目模型标签未包含 {model}')
    return dict(hardware=hardware, model=model_match, notes=notes)


def _score_row(row, terms, ctx=None):
    if not terms:
        return 0.0, [], []
    fields = [
        ('id', str(row.get('id') or ''), 4.0),
        ('name', str(row.get('name') or ''), 4.0),
        ('category', ' '.join([str(row.get('category') or '')] + [str(x) for x in (row.get('secondary_categories') or [])]), 2.5),
        ('summary', str(row.get('summary') or ''), 1.5),
        ('tags', ' '.join([str(x) for x in (row.get('hardware_tags') or []) + (row.get('model_tags') or []) + (row.get('hardware') or []) + (row.get('models') or [])]), 1.0),
        ('features', ' '.join([str(x) for x in (row.get('hardware_features') or []) + (row.get('model_features') or [])]), 1.0),
        ('bottleneck', str(row.get('bottleneck') or ''), 0.8),
        ('projects', ' '.join(str(p.get('project') or '') + ' ' + str(p.get('result') or '') for p in (row.get('projects') or [])), 1.0),
    ]
    lowered = [(name, text.lower(), weight) for name, text, weight in fields]
    score = 0.0
    matched_by, matched_terms = [], []
    for term in terms:
        best = None
        for name, text, weight in lowered:
            if term in text:
                if best is None or weight > best[2]:
                    best = (name, text, weight)
                score += weight
        if best is not None:
            if term not in matched_terms:
                matched_terms.append(term)
            tag = f'{best[0]}:{term}'
            if tag not in matched_by:
                matched_by.append(tag)
    if not matched_terms:
        return 0.0, [], []
    if ctx:
        em = environment_match(row, ctx)
        if em['hardware'] == 'same':
            score += 0.75
        elif em['hardware'] == 'related':
            score += 0.35
        if em['model'] == 'same':
            score += 0.5
        elif em['model'] == 'related':
            score += 0.25
        if em['hardware'] in ('same', 'related'):
            matched_by.append(f"hardware:{em['hardware']}")
        if em['model'] in ('same', 'related'):
            matched_by.append(f"model:{em['model']}")
    return score, matched_by, matched_terms


def search_rows(rows, terms, ctx, limit=3):
    # 修改：只检索当前热点，保留上游按分数、日期、编号的稳定排序。
    out = []
    for row in rows:
        score, _, matched = _score_row(row, terms, ctx)
        if matched:
            out.append(dict(row, score=round(score, 4)))
    out.sort(key=lambda r: r['id'])
    out.sort(key=lambda r: r.get('date') or '', reverse=True)
    out.sort(key=lambda r: -r['score'])
    for item in out[:limit]:
        item['environment_match'] = environment_match(item, ctx)
    return out[:limit]


def site_context(site, env=None):
    stack = (site or {}).get('stack') or {}
    gpu = stack.get('gpu') or {}
    model = stack.get('model') or {}
    env = env or {}
    return {
        'gpu': gpu.get('model'),
        'arch': env.get('arch') or gpu.get('arch_code'),
        'model': model.get('name'),
        'model_arch': sorted(env.get('model_arch') or []) if isinstance(env.get('model_arch'), set) else (env.get('model_arch') or []),
    }
