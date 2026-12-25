"""Draft a knowledge package (kb/SPEC.md) for a finished v4 candidate, on request.

`run.py kb-draft` calls write() after S7, only for a candidate whose S5 passed and only after the
user agreed to publish it; the user's words go into the package notes. Everything the run's evidence states is
copied verbatim; what it does not state is either taken from S4.json's `kb` object or left as a
`<待填写：…>` placeholder, which kb_validate rejects, so a reviewer must fill it before a PR.
"""
import datetime
import hashlib
import json
import os
import re
import shutil
import subprocess
from pathlib import Path

import kb as kbmod
from common import PKG, load, load_site

MARK = 'auto: run.py kb_draft'


class Refused(Exception):
    """The draft was not written; the message says why."""
TODO = '<待填写：{}>'
COPY_LIMIT = 2 * 1024 * 1024
DTYPE_ALIAS = {'torch.float32': 'fp32', 'float32': 'fp32', 'torch.bfloat16': 'bf16', 'bfloat16': 'bf16',
               'torch.float16': 'fp16', 'float16': 'fp16', 'torch.float8_e4m3fn': 'fp8_e4m3', 'fp8': 'fp8_e4m3',
               'float8_e4m3fn': 'fp8_e4m3', 'torch.float8_e5m2': 'fp8_e5m2', 'fp4': 'nvfp4'}
CATEGORY = {'dispatch': 'dispatch', 'new_kernel': 'new_kernel', 'modify_kernel': 'new_kernel'}


def _num(v, digits=4):
    return float(f'{v:.{digits}g}') if isinstance(v, (int, float)) and not isinstance(v, bool) else None


def _fmt(v):
    return f'{v}'


def _slug(text):
    s = re.sub(r'[^a-z0-9]+', '-', str(text).lower()).strip('-')
    return s


def _author():
    env = os.environ.get('PERF_AGENT_AUTHOR')
    if env:
        return env
    try:
        name = subprocess.run(['git', '-C', str(PKG), 'config', 'user.name'], capture_output=True, text=True,
                              timeout=10).stdout.strip()
    except (OSError, subprocess.SubprocessError):
        name = ''
    return name or TODO.format('作者姓名')


def _agent():
    if os.environ.get('CLAUDECODE'):
        return 'claude-code'
    if any(k.startswith('CODEX_') for k in os.environ):
        return 'codex'
    return 'other'


def _m_ranges(ms):
    ms = sorted(set(m for m in ms if isinstance(m, int)))
    out = []
    for m in ms:
        if out and m == out[-1][1] + 1:
            out[-1][1] = m
        else:
            out.append([m, m])
    return out


def _flag(patch):
    if not patch.is_file():
        return None
    m = re.search(r"^FLAG\s*=\s*['\"]([^'\"]+)['\"]", patch.read_text(errors='replace'), re.M)
    return m.group(1) if m else None


_arg = kbmod.arg_value


def _dtype(v):
    return DTYPE_ALIAS.get(str(v).lower(), str(v).lower()) if v else None


class Draft:
    def __init__(self, run, st, cid, stage, user_response=None):
        self.run, self.st, self.cid, self.stage = Path(run).resolve(), st, cid, stage
        self.user_response = user_response
        self.cand = st['cands'][cid]
        self.cdir = self.run / 'cand' / cid
        self.s4 = self._json(self.cdir / 'S4.json') or {}
        self.meta = self.s4.get('kb') if isinstance(self.s4.get('kb'), dict) else {}
        self.site = load_site(self.run / 'site.json')
        self.files = {}       # package-relative path -> source path
        self.external = []
        self.unknown = {}

    def _json(self, path):
        try:
            return load(path) if path and Path(path).is_file() else None
        except ValueError:
            return None

    def _ref(self, name):
        return self.run / name if isinstance(name, str) else None

    def attach(self, rel, src):
        """Copy small files into the package; record large ones as external files."""
        src = Path(src)
        if not src.is_file():
            return None
        size = src.stat().st_size
        if size > COPY_LIMIT or src.suffix.lower() in {'.sqlite', '.nsys-rep', '.qdrep', '.ncu-rep'}:
            self.external.append(dict(path=str(src), sha256=hashlib.sha256(src.read_bytes()).hexdigest(), bytes=size))
            return None
        self.files[rel] = src
        return rel

    def build(self, pid):
        site, meta, s4 = self.site, self.meta, self.s4
        stack = site.get('stack', {})
        args = site.get('server', {}).get('args', [])
        micro_src = self._ref(s4.get('micro_file'))
        micro = self._json(micro_src)
        hits = self._json(self._ref(s4.get('hit_share_file')))
        s5 = self._json(self.cdir / 'S5' / 'analysis.json')
        s6 = self._json(self.cdir / 'S6' / 'analysis.json') if 'S6' in self.cand['stages'] else None
        verdicts = {s: self.cand['stages'].get(s, {}).get('verdict') for s in ('S5', 'S6')}

        # code
        code = []
        parts = self.cand.get('components') or []  # B3 D5: a combination is one package holding every component's code
        if self.attach('code/patch.py', self.cdir / 'patch.py'):
            code.append(dict(path='code/patch.py', kind='source'))
        for part in parts:
            if self.attach(f'code/{part}/patch.py', self.run / 'cand' / part / 'patch.py'):
                code.append(dict(path=f'code/{part}/patch.py', kind='source'))
        for name in meta.get('code_files', []):
            src = self._ref(name)
            if src and src.is_file() and self.attach(f'code/{src.name}', src):
                code.append(dict(path=f'code/{src.name}', kind='source'))
        if not code:
            code.append(dict(path=TODO.format('code/ 下的补丁文件'), kind='source'))

        # evidence attachments
        for rel, src in (('evidence/S4.json', self.cdir / 'S4.json'), ('evidence/candidate.md', self.cdir / 'README.md'),
                         ('evidence/report.md', self.cdir / 'report.md')):
            self.attach(rel, src)
        if parts:
            self.attach('evidence/components.json', self.cdir / 'components.json')
            self.attach('evidence/combination.json', self.cdir / 'S5' / 'combination.json')
        mech = s5.get('mechanism_file') if isinstance(s5, dict) else None
        if mech:
            self.attach('evidence/mechanism.json', self._ref(mech))

        # target from micro metadata
        md = (micro or {}).get('metadata', {}) if isinstance(micro, dict) else {}
        src_meta = md.get('source', {}) if isinstance(md.get('source'), dict) else {}
        layer = src_meta.get('layer')
        rows = micro.get('rows', []) if isinstance(micro, dict) else []
        m_ranges = meta.get('m_ranges') or _m_ranges([r.get('M') for r in rows])
        kernels = meta.get('kernels', [])
        if not kernels:
            self.unknown['kernels'] = 'S4 证据里没有 kernel 名；需从 S5 机制核对的 nsys 结果补上'
        if not m_ranges:
            self.unknown['m_ranges'] = 'micro.py 输出里没有 M，S4.json 的 kb.m_ranges 也没写'
        env = kbmod.run_env(site)
        dtype = {k: _dtype(v) for k, v in (('input', md.get('dtype')), ('weight', md.get('weight_dtype'))) if v}
        if 'weight' not in dtype and env['weight_dtype']:
            dtype['weight'] = env['weight_dtype']
        tested = dict(kv_dtype=env['kv_dtype'], quant=env['quant'], features=sorted(env['features']),
                      model_arch=meta.get('model_arch') or sorted(env['model_arch'] or [])
                      or [TODO.format('模型结构，取值见 kb/vocab.json 的 model_arch')])
        if tested['kv_dtype'] is None:
            self.unknown['kv_dtype'] = 'site 启动参数没有 --kv-cache-dtype，或为 auto'
        if tested['quant'] is None:
            self.unknown['quant'] = 'site 启动参数和 stack.model.quant 都没有可识别的量化方法'
        constraints = meta.get('constraints') if isinstance(meta.get('constraints'), dict) else dict(
            requires={}, excludes={}, reason=TODO.format('硬性前提及依据（必须满足的 arch/dtype/特性，及不适用的特性）；'
                                                         '没有就写"无硬性前提"和理由；不清楚就清空本句并写 unknown.constraints'))
        shapes = {k: md[k] for k in ('N', 'K') if k in md}

        # correctness and op-level performance from micro.py
        correctness, perf = None, []
        if micro and rows:
            self.attach('bench/micro.json', micro_src)
            errs = [(r['numerical'][mode]['reference'].get('err_original'), r['numerical'][mode]['reference'].get('err_candidate'))
                    for r in rows for mode in ('eager', 'cold', 'hot')
                    if isinstance(r.get('numerical', {}).get(mode, {}).get('reference'), dict)]
            ref = micro.get('reference', {})
            base_errs = [x for x, _ in errs if isinstance(x, (int, float))]
            cand_errs = [y for _, y in errs if isinstance(y, (int, float))]
            if base_errs and cand_errs and isinstance(ref, dict) and ref.get('kind'):
                correctness = dict(reference=ref['kind'] if ref['kind'] in ('fp64', 'fp32', 'dequant_fp64', 'fp64_long', 'discrete') else 'other',
                                   metric='reference_err（每个 M 的 eager/冷/热中取最大）',
                                   baseline_err=_num(max(base_errs)), candidate_err=_num(max(cand_errs)),
                                   source='bench/micro.json')
            for r in rows:
                for mode, label in (('cold', '冷'), ('hot', '热')):
                    t = r.get('timing', {}).get(mode, {})
                    o, c = t.get('original', {}).get('median_us'), t.get('candidate', {}).get('median_us')
                    if o is not None and c is not None:
                        perf.append(dict(level='op', workload=f'M={r["M"]}，{label} L2，CUDA Graph，micro.py 中位数', metric='latency',
                                         unit='us', baseline=_num(o), candidate=_num(c), source='bench/micro.json'))
        if correctness is None:
            self.unknown['correctness'] = 'S4 没有可用的 micro.py 参考误差输出（可能被豁免）'

        # e2e performance from S5
        if isinstance(s5, dict):
            self.attach('bench/S5-analysis.json', self.cdir / 'S5' / 'analysis.json')
            for key, row in sorted(s5.get('results', {}).items()):
                if isinstance(row, dict) and 'change_pct' in row and 'base' in row and 'cand' in row:
                    item = dict(level='e2e', workload=f'{key}，{row.get("role")}，S0 冻结负载，配对启动',
                                metric=key, baseline=_num(row['base']), candidate=_num(row['cand']),
                                source='bench/S5-analysis.json')
                    if isinstance(row.get('pairs'), int) and not isinstance(row.get('pairs'), bool):
                        item['pairs'] = row['pairs']
                    perf.append(item)
        if not perf:
            self.unknown['performance'] = '没有 micro.py 计时和 S5 结果'

        # quality from S6
        quality = None
        if isinstance(s6, dict) and isinstance(s6.get('accuracy'), dict):
            self.attach('bench/S6-analysis.json', self.cdir / 'S6' / 'analysis.json')
            acc = s6['accuracy']
            sel = self._json(self.run / 'S0' / 'benchmark-selection.json') or {}
            quality = dict(benchmark=sel.get('benchmark') or TODO.format('benchmark 名称'), metric='accuracy',
                           baseline=_num(acc.get('base')), candidate=_num(acc.get('cand')), delta_pp=_num(acc.get('diff_pp')),
                           ci95_low_pp=_num(min(acc.get('t_lower95_pp', 0), acc.get('boot_lower95_pp', 0))),
                           runs=len(s6.get('base', [])) + len(s6.get('cand', [])), source='bench/S6-analysis.json')
            quality = {k: v for k, v in quality.items() if v is not None}
        else:
            self.unknown['quality'] = ('S5 未通过，按流程不做质量验收' if verdicts['S5'] == 'fail'
                                       else '质量验收（S6）尚未完成')

        if hits:
            self.attach('bench/hit-share.json', self._ref(s4.get('hit_share_file')))
        limits = [f'S5 判定：{s5.get("overall")}'] if isinstance(s5, dict) and s5.get('overall') else []
        if isinstance(s6, dict) and s6.get('verdict'):
            limits.append(f'S6 判定：{s6["verdict"]}')
        if hits and isinstance(hits.get('hit_share'), (int, float)):
            limits.append(f'S4 冒烟时目标算子的命中份额 {hits["hit_share"] * 100:.1f}%，其余调用走原路径')

        # which S3 methods found this candidate (S3/methods.json response.candidates); kb/METHOD_SPEC.md
        mdoc = self._json(self.run / 'S3' / 'methods.json') or {}
        discovered = sorted({r['id'] for r in mdoc.get('rows', []) if isinstance(r, dict) and isinstance(r.get('response'), dict)
                             and r['response'].get('action') == 'executed' and self.cid in (r['response'].get('candidates') or [])})

        gpu = stack.get('gpu', {}).get('model')
        arch = meta.get('arch') or env['arch']
        fw = stack.get('framework', {})
        tp = _arg(args, '--tp-size') or _arg(args, '--tp')
        model = _arg(args, '--served-model-name') or stack.get('model', {}).get('name')
        hardware = dict(gpu=gpu or TODO.format('GPU 型号'), arch=arch or TODO.format('GPU 架构，例如 sm120'))
        if isinstance(stack.get('gpu', {}).get('count'), int):
            hardware['count'] = stack['gpu']['count']
        if tp and str(tp).isdigit():
            hardware['tp'] = int(tp)
        flags = [_flag(self.run / 'cand' / part / 'patch.py') for part in parts]
        flag = ' + '.join(flags) if parts and all(flags) else None if parts else _flag(self.cdir / 'patch.py')
        op = meta.get('op') or (layer.rsplit('.', 1)[-1] if layer else None) or md.get('id')

        entry = dict(
            spec_version='1.1', id=pid,
            title=meta.get('title') or TODO.format(f'一句话说明候选 {self.cid} 做了什么'),
            author=_author(), agent=dict(tool=_agent()), date=f'{pid[:4]}-{pid[4:6]}-{pid[6:8]}',
            status='experimental',
            category=meta.get('category') or CATEGORY.get(s4.get('development_type'), TODO.format('category')),
            framework=dict(name=fw.get('name') or 'sglang', version=fw.get('version') or TODO.format('框架版本'),
                           base=meta.get('framework_base') or TODO.format('框架分支@commit')),
            hardware=hardware, models=[model] if model else [TODO.format('模型名')],
            target=dict(op=op or TODO.format('算子名'), kernels=kernels, layers=[layer] if layer else [],
                        phase=meta.get('phase') or [TODO.format('prefill | decode | verify | draft | other')],
                        m_ranges=m_ranges, shapes=shapes, dtype=dtype),
            tested=tested, constraints=constraints, tags=meta.get('tags', []), discovered_by=discovered,
            switch=dict(kind='env', name=flag or TODO.format('开关环境变量'), default=False, production=False),
            requires=[], conflicts=[], code=code, correctness=correctness, performance=perf, quality=quality,
            evidence_level='A', v4_run=str(self.run), limits=limits,
            abandoned=meta.get('abandoned', []), reproduce=[], external_files=self.external, unknown=self.unknown,
            notes=(f'{MARK}；run={self.run}；cand={self.cid}；生成于 {self.stage} 之后；development_type={s4.get("development_type")}'
                   + (f'；用户确认：{self.user_response}' if self.user_response else '')),
        )
        return entry, self.knowledge(entry, s4, hits, verdicts)

    def knowledge(self, e, s4, hits, verdicts):
        t = e['target']
        lines = [f'# {e["title"]}', '', f'<!-- {MARK}：由 run.py kb-draft 在 {self.stage} 之后经用户确认生成。补全占位符后按 kb/SPEC.md 走 PR。 -->', '']
        lines += ['## 1. 做了什么', '',
                  f'方案A v4 候选 `{self.cid}`，开发类型 `{s4.get("development_type")}`，开关 `{e["switch"]["name"]}`（默认关闭）。代码见 `code/`。',
                  '', f'分类依据：{s4.get("type_reason") or "S4.json 未写 type_reason"}', '']
        lines += ['## 2. 为什么有效', '', self.meta.get('summary') or 'S2→S3 的来源、筛查规则和收益预估见 `evidence/candidate.md`。', '']
        cond = f'M 范围 {t["m_ranges"] or "未知"}，阶段 {", ".join(t["phase"])}。'
        if hits and isinstance(hits.get('hit_share'), (int, float)):
            cond += f'S4 冒烟时命中份额 {hits["hit_share"] * 100:.1f}%，见 `bench/hit-share.json`。'
        tested, c = e['tested'], e['constraints']
        cond += (f'\n\n测过的环境：{e["hardware"]["gpu"]}（{e["hardware"]["arch"]}），KV {tested["kv_dtype"]}，'
                 f'量化 {tested["quant"]}，特性 {", ".join(tested["features"]) or "无"}。'
                 f'\n\n硬性前提：requires {json.dumps(c["requires"], ensure_ascii=False)}，'
                 f'excludes {json.dumps(c["excludes"], ensure_ascii=False)}。{c["reason"]}')
        lines += ['## 3. 生效条件与不生效的情况', '', cond, '']
        c = e['correctness']
        lines += ['## 4. 正确性验证', '',
                  (f'参考 `{c["reference"]}`：原路径误差 {_fmt(c.get("baseline_err"))}，候选误差 {_fmt(c.get("candidate_err"))}（`bench/micro.json`）。'
                   if c else f'未做：{self.unknown.get("correctness")}'), '']
        lines += ['## 5. 性能结果', '']
        if e['performance']:
            lines += ['| 层级 | 负载 | 指标 | 基线 | 优化版 | 来源 |', '|---|---|---|---|---|---|']
            lines += [f'| {p["level"]} | {p["workload"]} | {p.get("metric", "")} {p.get("unit", "")} | {_fmt(p.get("baseline"))} | {_fmt(p.get("candidate"))} | `{p["source"]}` |'
                      for p in e['performance']]
        else:
            lines.append(f'未做：{self.unknown.get("performance")}')
        lines.append('')
        q = e['quality']
        lines += ['## 6. 质量结果', '']
        if q:
            lines.append(f'{q["benchmark"]}：基线 {_fmt(q.get("baseline"))}%，优化版 {_fmt(q.get("candidate"))}%，差 {_fmt(q.get("delta_pp"))}pp，'
                         f'95% 下界 {_fmt(q.get("ci95_low_pp"))}pp，共 {q.get("runs")} 轮（`bench/S6-analysis.json`）。')
        else:
            lines.append(f'未做：{self.unknown.get("quality")}')
        lines += ['', '## 7. 已放弃的方案', '']
        lines += [f'- {a["approach"]}：{a["result"]}' for a in e['abandoned']] or ['自动生成时没有记录；评审前补充，确实没有就写"无"。']
        lines += ['', '## 8. 已知限制与风险', '']
        lines += [f'- {x}' for x in e['limits']] or ['无']
        lines += ['', '## 9. 复现步骤', '',
                  f'在方案A v4 仓库中按 run `{self.run}` 复现：S4 微基准见 `evidence/S4.json` 的 `micro_file`；'
                  f'S5 用 `python3 bin/ab.py --run {self.run} --candidate {self.cid}`；S6 用 `python3 bin/drive.py quality --run {self.run} --candidate {self.cid}`。', '']
        return '\n'.join(lines)


def write(run, st, cid, stage, kb=None, user_response=None, overwrite=False):
    """Create the candidate's pending package; raise Refused if it may not be written."""
    kb = Path(kb) if kb else kbmod.default_kb()
    cand = st['cands'][cid]
    pid = cand.get('kb_package')
    if not pid:
        author = _slug(_author()) if '待填写' not in _author() else ''
        pid = f'{datetime.date.today():%Y%m%d}-{author or "v4"}-{_slug(cid) or "cand"}'
    if (kb / 'entries' / pid).exists():
        raise Refused(f'知识包 {pid} 已被收录，不再覆盖')
    dest = kb / 'pending' / pid
    if dest.exists():
        try:
            mine = MARK in json.loads((dest / 'entry.json').read_text()).get('notes', '')
        except (OSError, ValueError):
            mine = False
        if not mine:
            raise Refused(f'{dest} 已存在且不是本候选的自动草稿，没有覆盖')
        if not overwrite:
            raise Refused(f'{dest} 已存在，可能已有人工补充；确认要重新生成时加 --overwrite')
    d = Draft(run, st, cid, stage, user_response)
    entry, knowledge = d.build(pid)
    tmp = kb / 'pending' / f'.{pid}.tmp'
    if tmp.exists():
        shutil.rmtree(tmp)
    tmp.mkdir(parents=True)
    for rel, src in d.files.items():
        (tmp / rel).parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(src, tmp / rel)
    (tmp / 'entry.json').write_text(json.dumps(entry, ensure_ascii=False, indent=1) + '\n')
    (tmp / 'KNOWLEDGE.md').write_text(knowledge)
    if dest.exists():
        shutil.rmtree(dest)
    tmp.rename(dest)
    cand['kb_package'] = pid
    errors, _, _ = kbmod.kb_validate.validate(dest)
    todo = sorted({e.split(':')[0] for e in errors})
    return (f'知识包草稿：{dest}' + (f'；还需人工补充 {len(todo)} 处：{", ".join(todo)}' if todo else '；校验已通过'))
