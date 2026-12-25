#!/usr/bin/env python3
"""Validate an inference-optimization knowledge package (kb/SPEC.md) or a method package (kb/METHOD_SPEC.md)
or a closed-direction package (kb/CLOSED_SPEC.md).

    python3 kb/tools/kb_validate.py <package-dir> [...] [--strict] [--json]

Standard library only, so colleagues can run it anywhere. Exit 0: no errors (warnings allowed
unless --strict); 1: errors; 2: bad usage.
"""
import argparse
import hashlib
import json
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
SCHEMAS = {'1.0': HERE.parent / 'schema' / 'entry-1.0.schema.json',
           '1.1': HERE.parent / 'schema' / 'entry.schema.json'}
VOCAB = HERE.parent / 'vocab.json'
# constraint dimension -> vocabulary section; set dimensions hold several values at once
DIMS = {'arch': 'arch', 'input_dtype': 'dtype', 'weight_dtype': 'dtype', 'kv_dtype': 'dtype',
        'quant': 'quant', 'features': 'feature', 'model_arch': 'model_arch'}
SET_DIMS = {'features', 'model_arch'}
MAX_BYTES = 5 * 1024 * 1024
FORBIDDEN_SUFFIXES = {'.sqlite', '.nsys-rep', '.qdrep', '.ncu-rep', '.safetensors', '.pt', '.pth',
                      '.ckpt', '.bin', '.so', '.o'}
SECTIONS = ['1. 做了什么', '2. 为什么有效', '3. 生效条件与不生效的情况', '4. 正确性验证',
            '5. 性能结果', '6. 质量结果', '7. 已放弃的方案', '8. 已知限制与风险', '9. 复现步骤']
TYPES = {'string': str, 'object': dict, 'array': list, 'boolean': bool, 'null': type(None)}


def _type_ok(value, name):
    if name == 'integer':
        return isinstance(value, int) and not isinstance(value, bool)
    if name == 'number':
        return isinstance(value, (int, float)) and not isinstance(value, bool)
    return isinstance(value, TYPES[name])


def check_schema(value, schema, path, errors):
    """Interpret the JSON Schema subset used by entry.schema.json."""
    types = schema.get('type')
    if types is not None:
        names = types if isinstance(types, list) else [types]
        if not any(_type_ok(value, n) for n in names):
            errors.append(f'{path}: 类型应为 {"/".join(names)}')
            return
    if 'enum' in schema and value not in schema['enum']:
        errors.append(f'{path}: 取值应为 {schema["enum"]} 之一，实际为 {value!r}')
    if isinstance(value, str):
        if len(value) < schema.get('minLength', 0):
            errors.append(f'{path}: 不能为空')
        if 'pattern' in schema and not re.search(schema['pattern'], value):
            errors.append(f'{path}: 格式不符合 {schema["pattern"]}')
    if isinstance(value, list):
        if len(value) < schema.get('minItems', 0):
            errors.append(f'{path}: 至少 {schema["minItems"]} 项')
        if 'items' in schema:
            for i, item in enumerate(value):
                check_schema(item, schema['items'], f'{path}[{i}]', errors)
    if isinstance(value, dict):
        for key in schema.get('required', []):
            if key not in value:
                errors.append(f'{path}: 缺少字段 {key}')
        props = schema.get('properties', {})
        for key, item in value.items():
            if key in props:
                check_schema(item, props[key], f'{path}.{key}', errors)
            elif schema.get('additionalProperties') is False:
                errors.append(f'{path}: 不认识的字段 {key}')


def file_sha256(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def package_sha256(pkg):
    """Hash over sorted (relative path, file sha256) pairs; independent of mtimes."""
    h = hashlib.sha256()
    # 修改：按路径各段的原始大小写排序，与 Linux 上原知识库的顺序一致。
    files = (p for p in Path(pkg).rglob('*') if p.is_file())
    for f in sorted(files, key=lambda p: p.parts):
        h.update(f'{f.relative_to(pkg).as_posix()}\0{file_sha256(f)}\n'.encode())
    return h.hexdigest()


def _inside(pkg, rel, label, errors, must_exist=True):
    if not isinstance(rel, str) or not rel or rel.startswith('/') or '..' in Path(rel).parts:
        errors.append(f'{label}: 路径必须是包内相对路径，实际为 {rel!r}')
        return None
    p = pkg / rel
    if must_exist and not p.is_file():
        errors.append(f'{label}: 文件不存在 {rel}')
        return None
    return p


def _number_forms(v, percent=False):
    forms = {f'{v}', f'{v:g}'}
    if isinstance(v, float):
        for d in (1, 2, 3):
            forms.add(f'{v:.{d}f}')
    if percent:
        pct = (v - 1) * 100
        for d in (0, 1, 2):
            forms.add(f'{abs(pct):.{d}f}%')
        forms.add(f'{v:g}×')
    return forms if v == 0 else {f for f in forms if f not in ('0', '0.0')}


def _check_files(pkg, errors):
    total = 0
    for p in sorted(pkg.rglob('*')):
        rel = p.relative_to(pkg).as_posix()
        if p.is_symlink():
            errors.append(f'不允许符号链接：{rel}')
            continue
        if any(part.startswith('.') or part == '__pycache__' for part in p.relative_to(pkg).parts):
            errors.append(f'不允许隐藏文件或缓存：{rel}')
            continue
        if p.is_file():
            total += p.stat().st_size
            if p.suffix.lower() in FORBIDDEN_SUFFIXES:
                errors.append(f'不允许放进包的文件类型：{rel}（放包外，记入 external_files）')
    if total > MAX_BYTES:
        errors.append(f'包大小 {total} 字节，超过上限 {MAX_BYTES}')


def _check_code(pkg, entry, errors):
    for i, c in enumerate(entry.get('code', [])):
        label = f'code[{i}]'
        p = _inside(pkg, c.get('path'), label, errors)
        if p is None:
            continue
        text = p.read_text(errors='replace')
        if not text.strip():
            errors.append(f'{label}: 文件为空')
        if c.get('kind') == 'patch':
            for key in ('applies_to', 'base_sha256'):
                if key not in c:
                    errors.append(f'{label}: patch 必须写 {key}')
            if not (re.search(r'^--- ', text, re.M) and re.search(r'^\+\+\+ ', text, re.M)
                    and re.search(r'^@@ -\d+(,\d+)? \+\d+(,\d+)? @@', text, re.M)):
                errors.append(f'{label}: 不是 unified diff（缺少 ---/+++/@@ 行）')


def _check_sources(pkg, entry, errors):
    refs = []
    if isinstance(entry.get('correctness'), dict):
        refs.append(('correctness.source', entry['correctness'].get('source')))
    if isinstance(entry.get('quality'), dict):
        refs.append(('quality.source', entry['quality'].get('source')))
    for i, item in enumerate(entry.get('performance', [])):
        refs.append((f'performance[{i}].source', item.get('source')))
        if 'speedup' not in item and not ('baseline' in item and 'candidate' in item):
            errors.append(f'performance[{i}]: 要么写 speedup，要么同时写 baseline 和 candidate')
    for i, item in enumerate(entry.get('abandoned', [])):
        if item.get('source') is not None:
            refs.append((f'abandoned[{i}].source', item['source']))
    for i, rel in enumerate(entry.get('reproduce', [])):
        refs.append((f'reproduce[{i}]', rel))
    for label, rel in refs:
        p = _inside(pkg, rel, label, errors)
        if p is not None and p.suffix == '.json':
            try:
                json.loads(p.read_text())
            except (ValueError, UnicodeDecodeError) as e:
                errors.append(f'{label}: JSON 无法解析：{e}')
    for i, r in enumerate(entry.get('target', {}).get('m_ranges', [])):
        if isinstance(r, list) and len(r) == 2 and all(isinstance(x, int) for x in r) and r[0] > r[1]:
            errors.append(f'target.m_ranges[{i}]: 下限大于上限')
        elif isinstance(r, list) and len(r) != 2:
            errors.append(f'target.m_ranges[{i}]: 应为 [下限, 上限]')


def _check_rules(pkg, entry, errors):
    eid, date = entry.get('id', ''), entry.get('date', '')
    if pkg.name != eid:
        errors.append(f'目录名 {pkg.name} 必须等于 id {eid}')
    if eid[:8] != date.replace('-', ''):
        errors.append(f'id 的日期部分 {eid[:8]} 必须等于 date {date}')
    unknown = entry.get('unknown', {})
    if not isinstance(unknown, dict):
        return
    for key, missing in (('correctness', entry.get('correctness') is None),
                         ('quality', entry.get('quality') is None),
                         ('performance', entry.get('performance') == []),
                         ('kernels', entry.get('target', {}).get('kernels') == []),
                         ('m_ranges', entry.get('target', {}).get('m_ranges') == [])):
        if missing and not (isinstance(unknown.get(key), str) and unknown[key].strip()):
            errors.append(f'{key} 为空，unknown.{key} 必须写明原因')
    for key, why in unknown.items():
        if not isinstance(why, str) or not why.strip():
            errors.append(f'unknown.{key}: 原因不能为空')
    level = entry.get('evidence_level')
    if level == 'A' and not entry.get('v4_run'):
        errors.append('evidence_level A 必须写 v4_run')
    if level == 'B':
        if not entry.get('reproduce'):
            errors.append('evidence_level B 必须至少有一个 reproduce 脚本')
        if not entry.get('performance') and entry.get('correctness') is None:
            errors.append('evidence_level B 必须至少有一项正确性或性能数据')


def _check_knowledge(pkg, entry, errors, warnings):
    p = pkg / 'KNOWLEDGE.md'
    if not p.is_file():
        errors.append('缺少 KNOWLEDGE.md')
        return
    text = p.read_text(errors='replace')
    if PLACEHOLDER in text:
        errors.append('KNOWLEDGE.md 里还有未替换的占位符（<待填写…>）')
    heads = [m.group(1).strip() for m in re.finditer(r'^## (.+)$', text, re.M)]
    pos = -1
    for s in SECTIONS:
        if s not in heads:
            errors.append(f'KNOWLEDGE.md 缺少章节 "## {s}"')
        elif heads.index(s) < pos:
            errors.append(f'KNOWLEDGE.md 章节顺序不对："## {s}"')
        else:
            pos = heads.index(s)
    checks = []
    for i, item in enumerate(entry.get('performance', [])):
        for key in ('speedup', 'baseline', 'candidate'):
            if isinstance(item.get(key), (int, float)):
                checks.append((f'performance[{i}].{key}', item[key], key == 'speedup'))
    q = entry.get('quality')
    if isinstance(q, dict):
        for key in ('delta_pp', 'ci95_low_pp', 'baseline', 'candidate'):
            if isinstance(q.get(key), (int, float)):
                checks.append((f'quality.{key}', q[key], False))
    for label, v, pct in checks:
        if not any(f in text for f in _number_forms(v, pct)):
            warnings.append(f'KNOWLEDGE.md 里找不到 {label} 的数值 {v}')


PLACEHOLDER = '<待填写'


def load_vocab(path=VOCAB):
    data = json.loads(Path(path).read_text())
    return {k: set(v) for k, v in data.items() if isinstance(v, dict)}


def entry_env(entry):
    """The environment an entry was tested in, keyed like constraints (spec 1.1; None = not recorded)."""
    t, tested = entry.get('target', {}), entry.get('tested') or {}
    dtype = t.get('dtype') if isinstance(t.get('dtype'), dict) else {}
    return dict(arch=entry.get('hardware', {}).get('arch'), input_dtype=dtype.get('input'),
                weight_dtype=dtype.get('weight'), kv_dtype=tested.get('kv_dtype'), quant=tested.get('quant'),
                features=set(tested['features']) if 'features' in tested else None,
                model_arch=set(tested['model_arch']) if tested.get('model_arch') else None)


def check_constraints(constraints, env):
    """(violations, unverifiable) of an entry's hard constraints against an environment.

    Scalar dimensions: requires = value must be one of the list, excludes = must not be.
    Set dimensions (features, model_arch): requires = all present, excludes = none present.
    A dimension whose value is unknown (None) cannot be checked and is reported as unverifiable."""
    violations, unverifiable = [], []
    for side in ('requires', 'excludes'):
        for dim, values in (constraints.get(side) or {}).items():
            v = env.get(dim)
            if v is None:
                unverifiable.append(f'{side}.{dim}')
                continue
            if dim in SET_DIMS:
                bad = set(values) - set(v) if side == 'requires' else set(values) & set(v)
                if bad:
                    violations.append(f'{side}.{dim}: {"缺少" if side == "requires" else "存在"} {sorted(bad)}')
            elif (v not in values) if side == 'requires' else (v in values):
                violations.append(f'{side}.{dim}: 实际为 {v}，要求{"属于" if side == "requires" else "不属于"} {values}')
    return violations, unverifiable


def _check_env(entry, errors):
    """spec 1.1: controlled vocabulary, unknown for missing environment, constraints consistent with tested."""
    vocab = load_vocab()

    def need(value, section, label):
        if value is not None and value not in vocab[section]:
            errors.append(f'{label}: {value!r} 不在词表 kb/vocab.json 的 {section} 里（新增取值走 PR）')

    need(entry['hardware']['arch'], 'arch', 'hardware.arch')
    for k, v in entry['target']['dtype'].items():
        need(v, 'dtype', f'target.dtype.{k}')
    tested = entry['tested']
    need(tested['kv_dtype'], 'dtype', 'tested.kv_dtype')
    need(tested['quant'], 'quant', 'tested.quant')
    for i, v in enumerate(tested['features']):
        need(v, 'feature', f'tested.features[{i}]')
    for i, v in enumerate(tested['model_arch']):
        need(v, 'model_arch', f'tested.model_arch[{i}]')
    c = entry['constraints']
    for side in ('requires', 'excludes'):
        for dim, values in c[side].items():
            for i, v in enumerate(values):
                need(v, DIMS[dim], f'constraints.{side}.{dim}[{i}]')
    unknown = entry.get('unknown', {})
    for key, missing in (('kv_dtype', tested['kv_dtype'] is None), ('quant', tested['quant'] is None),
                         ('model_arch', tested['model_arch'] == [])):
        if missing and not unknown.get(key):
            errors.append(f'tested.{key} 为空，unknown.{key} 必须写明原因')
    empty = not c['requires'] and not c['excludes']
    if not c['reason'].strip() and not (empty and unknown.get('constraints')):
        errors.append('constraints.reason 必须写明依据；确实没有硬性前提就写"无硬性前提"及理由，'
                      '不清楚就把 requires/excludes 留空并写 unknown.constraints')
    violations, _ = check_constraints(c, entry_env(entry))
    for v in violations:
        errors.append(f'测过的环境违反了自己的硬性前提 {v}')


def _placeholders(value, path, errors):
    if isinstance(value, str) and PLACEHOLDER in value:
        errors.append(f'{path}: 占位符未替换（{value}）')
    elif isinstance(value, list):
        for i, v in enumerate(value):
            _placeholders(v, f'{path}[{i}]', errors)
    elif isinstance(value, dict):
        for k, v in value.items():
            _placeholders(v, f'{path}.{k}', errors)


def validate(pkg):
    """Return (errors, warnings, doc) for one package directory: a case (entry.json) or a method (method.json)."""
    pkg = Path(pkg).resolve()
    errors, warnings = [], []
    if not pkg.is_dir():
        return [f'不是目录：{pkg}'], [], None
    ep = pkg / 'entry.json'
    kinds = [n for n in ('entry.json', 'method.json', 'closed.json') if (pkg / n).is_file()]
    if len(kinds) > 1:
        return [f'同一个包里不能同时有 {"、".join(kinds)}（entry.json、method.json、closed.json 只能有一个）'], [], None
    if (pkg / 'closed.json').is_file():
        return validate_closed(pkg)
    if (pkg / 'method.json').is_file():
        if ep.is_file():
            return ['同一个包里不能同时有 entry.json 和 method.json'], [], None
        return validate_method(pkg)
    if not ep.is_file():
        return ['缺少 entry.json（案例）、method.json（方法）或 closed.json（已关闭方向）'], [], None
    try:
        entry = json.loads(ep.read_text())
    except (ValueError, UnicodeDecodeError) as e:
        return [f'entry.json 无法解析：{e}'], [], None
    version = entry.get('spec_version') if isinstance(entry, dict) else None
    if version not in SCHEMAS:
        return [f'不支持的 spec_version {version!r}，支持 {sorted(SCHEMAS)}'], [], entry
    check_schema(entry, json.loads(SCHEMAS[version].read_text()), 'entry', errors)
    _placeholders(entry, 'entry', errors)
    if errors:
        return errors, warnings, entry
    _check_files(pkg, errors)
    _check_code(pkg, entry, errors)
    _check_sources(pkg, entry, errors)
    _check_rules(pkg, entry, errors)
    if version != '1.0':
        _check_env(entry, errors)
    _check_knowledge(pkg, entry, errors, warnings)
    return errors, warnings, entry


# --- methods (kb/METHOD_SPEC.md) -------------------------------------------------------------
METHOD_SCHEMA = HERE.parent / 'schema' / 'method.schema.json'
METHOD_SECTIONS = ['1. 适用情境', '2. 现象与信号', '3. 检查步骤', '4. 产出', '5. 误判与局限', '6. 案例证据']


def _sections(text, wanted, name, errors):
    heads = [m.group(1).strip() for m in re.finditer(r'^## (.+)$', text, re.M)]
    pos = -1
    for s in wanted:
        if s not in heads:
            errors.append(f'{name} 缺少章节 "## {s}"')
        elif heads.index(s) < pos:
            errors.append(f'{name} 章节顺序不对："## {s}"')
        else:
            pos = heads.index(s)


def validate_method(pkg):
    """Return (errors, warnings, method) for a method package. Whether evidence.case_id exists in the
    knowledge base is checked by kb.py, which knows the knowledge base; this file stays standalone."""
    pkg = Path(pkg).resolve()
    errors, warnings = [], []
    try:
        m = json.loads((pkg / 'method.json').read_text())
    except (ValueError, UnicodeDecodeError) as e:
        return [f'method.json 无法解析：{e}'], [], None
    if not isinstance(m, dict) or m.get('kind') != 'method':
        return ['method.json 的 kind 必须是 "method"'], [], m
    check_schema(m, json.loads(METHOD_SCHEMA.read_text()), 'method', errors)
    _placeholders(m, 'method', errors)
    if errors:
        return errors, warnings, m
    _check_files(pkg, errors)
    mid, date = m['id'], m['date']
    if pkg.name != mid:
        errors.append(f'目录名 {pkg.name} 必须等于 id {mid}')
    if mid[:8] != date.replace('-', ''):
        errors.append(f'id 的日期部分 {mid[:8]} 必须等于 date {date}')
    if len(set(m['stages'])) != len(m['stages']):
        errors.append('stages 有重复项')
    vocab = load_vocab()
    aw = m['applies_when']
    for side in ('requires', 'excludes'):
        for dim, values in aw[side].items():
            for i, v in enumerate(values):
                if v not in vocab[DIMS[dim]]:
                    errors.append(f'applies_when.{side}.{dim}[{i}]: {v!r} 不在词表 kb/vocab.json 的 {DIMS[dim]} 里（新增取值走 PR）')
    if not aw['reason'].strip():
        errors.append('applies_when.reason 必须写明依据；对所有环境都适用就写"无前提"及理由')
    for i, ev in enumerate(m['evidence']):
        if not (ev['case_id'] or '').strip() and not (ev['report'] or '').strip():
            errors.append(f'evidence[{i}]: case_id 和 report 至少写一个（不收没有案例支撑的方法）')
    for key, why in m['unknown'].items():
        if not isinstance(why, str) or not why.strip():
            errors.append(f'unknown.{key}: 原因不能为空')
    status = m['status']
    if status in ('validated', 'adopted') and not any(ev['role'] == 'found' and ev['case_id'] for ev in m['evidence']):
        errors.append(f'status {status} 要求至少一条 role=found 且有 case_id 的证据')
    if status == 'adopted' and not (m.get('adopted_in') or '').strip():
        errors.append('status adopted 必须写 adopted_in（写进了 STAGES/GATES 的哪一处）')
    if status == 'retired' and not (m.get('retired_reason') or '').strip():
        errors.append('status retired 必须写 retired_reason')
    if status != 'proposed' and (not m['history'] or m['history'][-1]['status'] != status):
        errors.append(f'status {status} 必须由评审人用 kb.py promote 设置（history 最后一项的 status 应为 {status}）')
    p = pkg / 'METHOD.md'
    if not p.is_file():
        errors.append('缺少 METHOD.md')
    else:
        text = p.read_text(errors='replace')
        if PLACEHOLDER in text:
            errors.append('METHOD.md 里还有未替换的占位符（<待填写…>）')
        _sections(text, METHOD_SECTIONS, 'METHOD.md', errors)
        for ev in m['evidence']:
            if ev['case_id'] and ev['case_id'] not in text:
                warnings.append(f'METHOD.md 第 6 节没有提到证据案例 {ev["case_id"]}')
    return errors, warnings, m


# --- closed directions (kb/CLOSED_SPEC.md) ---------------------------------------------------
CLOSED_SCHEMA = HERE.parent / 'schema' / 'closed.schema.json'
CLOSED_SECTIONS = ['1. 关闭的方向', '2. 测过的环境', '3. 实测数字', '4. 关闭理由', '5. 重新打开的条件', '6. 证据来源']


def closed_env(doc):
    """The environment a closed direction was measured in, keyed like entry constraints (None = not recorded)."""
    env = doc.get('environment') or {}
    tested = env.get('tested') or {}
    return dict(arch=(env.get('hardware') or {}).get('arch'), input_dtype=None, weight_dtype=None,
                kv_dtype=tested.get('kv_dtype'), quant=tested.get('quant'),
                features=set(tested['features']) if 'features' in tested else None,
                model_arch=set(tested['model_arch']) if tested.get('model_arch') else None)


def validate_closed(pkg):
    """Return (errors, warnings, doc) for a closed-direction package. Closing needs measured numbers with raw
    files and at least one reopen condition; whether related ids exist is checked by kb.py."""
    pkg = Path(pkg).resolve()
    errors, warnings = [], []
    try:
        d = json.loads((pkg / 'closed.json').read_text())
    except (ValueError, UnicodeDecodeError) as e:
        return [f'closed.json 无法解析：{e}'], [], None
    if not isinstance(d, dict) or d.get('kind') != 'closed':
        return ['closed.json 的 kind 必须是 "closed"'], [], d
    check_schema(d, json.loads(CLOSED_SCHEMA.read_text()), 'closed', errors)
    _placeholders(d, 'closed', errors)
    if errors:
        return errors, warnings, d
    _check_files(pkg, errors)
    if pkg.name != d['id']:
        errors.append(f'目录名 {pkg.name} 必须等于 id {d["id"]}')
    if d['id'][:8] != d['date'].replace('-', ''):
        errors.append(f'id 的日期部分 {d["id"][:8]} 必须等于 date {d["date"]}')
    vocab = load_vocab()
    env = d['environment']
    tested = env['tested']

    def need(value, section, label):
        if value is not None and value not in vocab[section]:
            errors.append(f'{label}: {value!r} 不在词表 kb/vocab.json 的 {section} 里（新增取值走 PR）')

    need(env['hardware']['arch'], 'arch', 'environment.hardware.arch')
    need(tested['kv_dtype'], 'dtype', 'environment.tested.kv_dtype')
    need(tested['quant'], 'quant', 'environment.tested.quant')
    for i, v in enumerate(tested['features']):
        need(v, 'feature', f'environment.tested.features[{i}]')
    for i, v in enumerate(tested['model_arch']):
        need(v, 'model_arch', f'environment.tested.model_arch[{i}]')
    unknown = d['unknown']
    for key, missing in (('kv_dtype', tested['kv_dtype'] is None), ('quant', tested['quant'] is None),
                         ('model_arch', tested['model_arch'] == [])):
        if missing and not unknown.get(key):
            errors.append(f'environment.tested.{key} 为空，unknown.{key} 必须写明原因')
    for key, why in unknown.items():
        if not isinstance(why, str) or not why.strip():
            errors.append(f'unknown.{key}: 原因不能为空')
    for i, (lo, hi, *_) in enumerate(d['direction']['m_ranges']):
        if lo > hi:
            errors.append(f'direction.m_ranges[{i}]: 下限 {lo} 大于上限 {hi}')
    numbers = []
    for i, m in enumerate(d['measurements']):
        label = f'measurements[{i}]'
        has = [k for k in ('speedup', 'change_pct') if k in m] + (['baseline+candidate'] if 'baseline' in m and 'candidate' in m else [])
        if not has:
            errors.append(f'{label}: 要有实测数字：speedup、change_pct，或同时写 baseline 和 candidate（关闭方向必须有数字）')
        if ('baseline' in m) != ('candidate' in m):
            errors.append(f'{label}: baseline 和 candidate 要同时写')
        p = _inside(pkg, m['source'], f'{label}.source', errors)
        if p is not None and p.suffix == '.json':
            try:
                json.loads(p.read_text())
            except ValueError as e:
                errors.append(f'{label}.source {m["source"]} 无法解析：{e}')
        numbers += [(label, k, m[k]) for k in ('baseline', 'candidate', 'speedup', 'change_pct') if k in m]
    status = d['status']
    if status != 'closed' and (not d['history'] or d['history'][-1]['status'] != status):
        errors.append(f'status {status} 必须由评审人用 kb.py reopen 设置（history 最后一项的 status 应为 {status}）')
    p = pkg / 'CLOSED.md'
    if not p.is_file():
        errors.append('缺少 CLOSED.md')
    else:
        text = p.read_text(errors='replace')
        if PLACEHOLDER in text:
            errors.append('CLOSED.md 里还有未替换的占位符（<待填写…>）')
        _sections(text, CLOSED_SECTIONS, 'CLOSED.md', errors)
        for label, k, v in numbers:
            if not any(f in text for f in _number_forms(v)):
                warnings.append(f'CLOSED.md 里找不到 {label}.{k} = {v}')
    return errors, warnings, d


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('packages', nargs='+')
    ap.add_argument('--strict', action='store_true', help='treat warnings as errors')
    ap.add_argument('--json', action='store_true', help='machine-readable report')
    a = ap.parse_args(argv)
    report, failed = [], False
    for pkg in a.packages:
        errors, warnings, _ = validate(pkg)
        bad = bool(errors or (a.strict and warnings))
        failed |= bad
        report.append(dict(package=str(pkg), ok=not bad, errors=errors, warnings=warnings))
    if a.json:
        print(json.dumps(report, ensure_ascii=False, indent=1))
    else:
        for r in report:
            print(f'{"通过" if r["ok"] else "未通过"}：{r["package"]}')
            for e in r['errors']:
                print(f'  错误：{e}')
            for w in r['warnings']:
                print(f'  警告：{w}')
    return 1 if failed else 0


if __name__ == '__main__':
    sys.exit(main())
