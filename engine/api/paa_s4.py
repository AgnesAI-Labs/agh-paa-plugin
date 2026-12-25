"""Launch a reviewed PAA candidate through the formal S4 gates.

For a new site, place S3/candidates/<ID>/manifest.json beside patch.py and
micro.py. The manifest supplies study, reference_patch, signature_map, flag,
op_signature, m_values, n, k, optional batch_types, and SHA-256 pins for all input files. The ID
must appear in the registered S3/candidates.md.
"""

from .candidate_profiles import COMPATIBILITY
from .dev_s4 import DEV_CHECKS, DEV_WORKER

# 新增：开发候选与已登记的固定补丁共用同一套输入校验。
S4_COMMON = COMPATIBILITY + DEV_CHECKS + r"""
import csv
import hashlib
import json
import re
from collections import defaultdict
from pathlib import Path

S4_SITE_SHA = '599b0c16b46e60871dd4aa834a0245ad1e91d50969a3bae64fb9ac83519817ad'
S4_SOURCE_COMMIT = '75f5732866aa93dff5810aea16928be3bc52a6ce'
S4_CANDIDATE_RECORD = 'S3/candidates.md'

# 每个候选的形状、参考 bundle 与归属签名。worker 按 id 取参数，
# 不再把一个候选写死在模块顶层，否则换候选时 run.py cand 必然冲突。
S4_CANDIDATES = {
    'FFN_DOWN_LT': dict(
        study='S3/ffn-down-proj-study',
        reference_patch='cand/FFN_DOWN_LT/patch.py',
        flag='CAND_FFN_DOWN_LT',
        m_values=(4, 8),
        n=4096,
        k=12288,
        op_signature='ffn_down',
        pins={
            'cand/FFN_DOWN_LT/patch.py': 'aac538b54f32a937c06750c0d7702f51250d5f9763f2b824cad99b93ea5868e8',
            'cand/FFN_DOWN_LT/micro.py': '10430e98e86b6fe1deab635e512a2017986760a79ea236f276972f49b4c901cf',
            'S3/qwen9b_linear_screen.py': 'f2c0ec421ef081a1bcf0871a8c2b862d3b4b4563ea93538dd62c16025105c9ad',
            'S3/linear-kernel-map.json': '414ca5115ad7c03567abcd6e2ebedcb93a954c03a638f56d07fe9171d6723c42',
            'S3/ffn-down-proj-study/algorithm-screen.json': '1c10f03cb636c946696f6da0e5e2b3e3639f3d94af2610360479c1c2e80f3f7e',
            'S3/ffn-down-proj-study/serving-ab-r3/candidate/patch.py': '141b7aa0c3badd1e2284464972df2058d2030064cd1d51229586c8ebbc63fc67',
            'S3/ffn-down-proj-study/serving-ab-r2/candidate/patch.py': 'b591c27951bc6e1fe97614d4a93597840d6b16f0ad3c90c5c502b6201b142dee',
            'S3/ffn-down-proj-study/down_proj_probe.py': '72e3462a73b9b09661d34c6abd22dfb51b12d7437a9c4c87de31ca662f92464a',
            'S3/ffn-down-proj-study/lt_probe.so': 'c3c01c1c04b8370ac98fd57798eda3aeefc8edd609c831c8fbfd57d0ff616405',
        },
    ),
}


def s4_spec(run, cid):
    if not re.fullmatch(r'[A-Z][A-Z0-9_]{1,63}', cid):
        raise ValueError('Invalid S4 candidate ID')
    # 新增：先阻止旧候选，开发候选仍需核验代码、模型和本轮证据。
    if not cid.startswith('DEV_') and json.loads((run/'state.json').read_bytes()).get('candidate_policy') == 'research_only':
        raise ValueError('自主研究任务不接受已有补丁')
    if cid in S4_CANDIDATES and json.loads((run / 'state.json').read_text())['site_sha256'] == S4_SITE_SHA:
        return S4_CANDIDATES[cid]
    manifest = run / 'S3' / 'candidates' / cid / 'manifest.json'
    # 修改：配置及哈希来自同一次读取。
    manifest_bytes = manifest.read_bytes()
    spec = json.loads(manifest_bytes)
    spec['manifest_sha256'] = hashlib.sha256(manifest_bytes).hexdigest()
    for key in ('study', 'reference_patch', 'signature_map', 'flag', 'op_signature'):
        if not isinstance(spec.get(key), str) or not spec[key]:
            raise ValueError(f'S4 manifest is missing {key}')
    if not isinstance(spec.get('pins'), dict) or not spec['pins']:
        raise ValueError('S4 manifest has no pinned files')
    for name, digest in spec['pins'].items():
        path = (run / name).resolve()
        if not path.is_relative_to(run.resolve()) or not path.is_file() or not re.fullmatch(r'[0-9a-f]{64}', digest):
            raise ValueError(f'Invalid S4 pinned file: {name}')
        # 修改：任何参考输入都不能位于本次候选输出目录中。
        if path.is_relative_to((run / 'cand' / cid).resolve()):
            raise ValueError(f'S4 input overlaps candidate output: {name}')
        if hashlib.sha256(path.read_bytes()).hexdigest() != digest:
            raise ValueError(f'S4 pinned file changed: {name}')
    for name in (spec['reference_patch'], spec['signature_map']):
        if not (run / name).resolve().is_relative_to(run.resolve()) or name not in spec['pins']:
            raise ValueError(f'Unpinned S4 input: {name}')
    if not (run / spec['study']).resolve().is_relative_to(run.resolve()):
        raise ValueError('S4 study is outside the run')
    # 修改：开发清单固定使用 /，Windows 预检和 Linux 实测引用同一路径。
    micro_file = Path(spec['reference_patch']).with_name('micro.py')
    micro_path = micro_file.as_posix() if cid.startswith('DEV_') else str(micro_file)
    if micro_path not in spec['pins']:
        raise ValueError('S4 micro.py is not pinned')
    if not isinstance(spec.get('m_values'), list) or not spec['m_values'] or not all(type(m) is int and m > 0 for m in spec['m_values']):
        raise ValueError('Invalid S4 M values')
    if not all(type(spec.get(key)) is int and spec[key] > 0 for key in ('n', 'k')):
        raise ValueError('Invalid S4 N/K values')
    if ('batch_types' in spec and
            (not isinstance(spec['batch_types'], list) or not spec['batch_types']
             or not all(isinstance(value, str) and value for value in spec['batch_types']))):
        raise ValueError('Invalid S4 batch types')
    spec['manifest_path'] = str(manifest.relative_to(run))
    if cid.startswith('DEV_'):
        verify_dev_pool(run, cid, spec)
    return spec


def s4_available_ids(run, state):
    # state 里已经存在 S4 记录的候选，按创建顺序。
    return [cid for cid in state.get('cands', {}) if s4_candidate_available(run, state, cid)]
"""


# 新增：S3 安装前和 S4 实测复用同一套算子归属规则。
KERNEL_MATCH = r"""
def matched_kernel_rows(kernels, mapping, spec):
    signatures = defaultdict(set)
    groups = spec.get('signature_groups', {})  # 修改：先取得显式映射。
    # 修改：安装前使用已校验的包内容，已登记候选仍从文件读取。
    data = mapping if isinstance(mapping, bytes) else mapping.read_bytes()
    for tag, entries in json.loads(data).items():
        # 按清单解释组合签名；旧清单仍使用原来的第二段。
        # 修改：只有未提供显式映射时，才解析旧格式。
        operator = groups[tag] if tag in groups else tag.split('|')[1]
        for entry in entries:
            signatures[tuple(entry)].add(operator)
    rows = []
    with kernels.open(encoding='utf-8', newline='') as table:
        for line, row in enumerate(csv.DictReader(table), 2):
            dimensions = ('grid_x', 'grid_y', 'grid_z', 'block_x', 'block_y', 'block_z')
            signature = (row['name'], *(int(row[k]) for k in dimensions))
            if (row['batch_type'].startswith(tuple(spec.get('batch_types', ('DECODE',))))
                    and signatures[signature] == {spec['op_signature']}):
                rows.append(dict(line=line, pct_gpu=float(row['pct_all_gpu'])))
    return rows
"""


S4_COMMON += KERNEL_MATCH + r"""
def reviewed_order(run, state, ids):
    summary = 'S3/api-screening/summary.json'
    digest = state.get('stages', {}).get('S3', {}).get('evidence', {}).get(summary)
    if not digest:
        return ids
    raw = (run / summary).read_bytes()
    if hashlib.sha256(raw).hexdigest() != digest:
        raise ValueError('Registered S3 screening changed')
    screening = json.loads(raw)
    # 旧实验没有优先候选字段，沿用当时登记的顺序。
    if isinstance(screening, dict) and 'candidate_preference' not in screening:
        return ids
    priority = screening['candidate_preference']
    cid = priority['candidate']
    rest = [other for other in ids if other != cid]
    if cid in ids and priority['eligible']:
        if s4_spec(run, cid)['manifest_sha256'] != priority['manifest_sha256']:
            raise ValueError('Preferred candidate manifest changed')
        return [cid, *rest]
    return rest


def s4_active_id(run, state):
    # 新增：只认本轮已登记的开发候选，不从旧列表或说明文字中另选补丁。
    if state.get('candidate_policy') == 'research_only':
        try:
            review = json.loads((run/'S3/agent-candidate-review.json').read_bytes())
            cid = review['decision']['candidate']
            return cid if s4_candidate_available(run, state, cid) else None
        except (OSError, ValueError, KeyError, TypeError):
            return None
    # 当前该显示/推进哪个候选：
    # 1) current_cand；2) 最后一个已建过 S4 的候选；
    # 3) 都还没有时，从 candidates.md 里取第一个已登记但尚未创建的候选。
    current = state.get('current_cand')
    if current and s4_candidate_available(run, state, current):
        return current
    passed = [cid for cid, record in state.get('cands', {}).items()
              if record.get('result') == 'pass' and 'S7' in record.get('stages', {})]
    if passed:
        return passed[-1]
    try:
        text = (run / S4_CANDIDATE_RECORD).read_text(encoding='utf-8', errors='replace')
    except OSError:
        return None
    ids = S4_CANDIDATES if state.get('site_sha256') == S4_SITE_SHA else [
        path.parent.name for path in (run / 'S3/candidates').glob('*/manifest.json')]
    ids = sorted(ids, key=lambda candidate: text.find(candidate))
    # 只有本轮 S3 已登记的优先级结果可以调整顺序。
    ids = reviewed_order(run, state, ids)
    for cid in ids:
        if cid not in state.get('cands', {}) and re.search(r'\b' + cid + r'\b', text):
            return cid
    done = s4_available_ids(run, state)
    return done[-1] if done else None


def s4_candidate_available(run, state, cid):
    # 新增：手工指定候选和断点恢复同样受本轮来源限制。
    if state.get('candidate_policy') == 'research_only' and not cid.startswith('DEV_'):
        return False
    if not re.fullmatch(r'[A-Z][A-Z0-9_]{1,63}', cid):
        return False
    try:
        spec = s4_spec(run, cid)
        # 新增：不能靠候选名称或自算哈希替代 S3 对本次输入的审核。
        if cid.startswith('DEV_'):
            verify_dev_review(run, state, cid, spec)
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        return False
    if (state.get('candidate_policy') != 'research_only' and state.get('site_sha256') == S4_SITE_SHA
            and cid not in S4_CANDIDATES):
        return False
    if state.get('current_cand') not in (None, cid):
        return False
    recorded = state['stages'].get('S3', {}).get('evidence', {}).get(S4_CANDIDATE_RECORD)
    if not recorded:
        return False
    try:
        data = (run / S4_CANDIDATE_RECORD).read_bytes()
    except OSError:
        return False
    return (hashlib.sha256(data).hexdigest() == recorded
            and re.search(rb'\b' + cid.encode('ascii') + rb'\b', data) is not None)


def s4_work(run, cid):
    if (run / 'S3/candidates' / cid / 'manifest.json').is_file():
        return run / 'S4-api' / cid
    return run / 'S4-api'
"""

S4_PROGRESS = S4_COMMON + r"""

def s4_progress(run, read, site, state):
    cid = s4_active_id(run, state)
    if cid is None:
        return None
    stage = state['cands'].get(cid, {}).get('stages', {})
    if 'S4' in stage:
        return dict(status='completed', eligible_candidate=cid, worker_step='registered')
    if not s4_candidate_available(run, state, cid):
        return None
    try:
        worker = read(str(s4_work(run, cid).relative_to(run) / 'status.json'))
    except FileNotFoundError:
        worker = {'status': 'pending', 'step': None}
    current = worker['status']
    # 冒烟由官方 PAA 驱动排队，端口锁确认实际启动。
    if current == 'queued' and worker['step'] == 'smoke':
        directory = Path(os.environ.get('SCHEME_A_LOCK_DIR', '/var/tmp/scheme-a-locks'))
        lock = directory / f"port{site.get('port')}.lock"
        owner = flock_owner(lock, write_lock_owners())
        if owner is not None:
            try:
                holder = json.loads(lock.with_suffix('.json').read_text(encoding='utf-8'))
            except (OSError, ValueError):
                holder = {}
            if (holder.get('pid') == owner and holder.get('run') == str(run)
                    and holder.get('stage') == 'smoke'):
                current = 'running'
    return dict(status=current, eligible_candidate=cid, worker_step=worker['step'])
"""

S4_WORKER = S4_COMMON + DEV_WORKER + r"""
import csv
import fcntl
import json
import os
import shutil
import subprocess
import sys
from collections import defaultdict
from pathlib import Path

run, driver, reference = map(Path, sys.argv[1:4])
cid = sys.argv[4]
is_dev = cid.startswith('DEV_')
confirmation = sys.argv[5]
# 修改：使用启动器已经选定的工作目录，清单读取失败也能登记失败。
work = Path(sys.argv[6]) if len(sys.argv) > 6 else s4_work(run, cid)
try:
    spec = s4_spec(run, cid)
    cand = run / 'cand' / cid
    study = reference / spec['study']
    reference_patch = reference / spec['reference_patch']
    pins = spec['pins']
    M_VALUES = tuple(spec['m_values'])
    N, K = spec['n'], spec['k']
    OP_SIGNATURE = spec['op_signature']
    FLAG = spec['flag']
except Exception:
    if work.is_dir():
        pending = work / 'status.tmp'
        pending.write_text('{"status":"failed","step":"setup"}', encoding='utf-8')
        pending.replace(work / 'status.json')
    raise


def read(path):
    return json.loads(path.read_text(encoding='utf-8'))


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def write_new(path, data):
    with path.open('x', encoding='utf-8') as output:
        json.dump(data, output, ensure_ascii=False, allow_nan=False, indent=2)
        output.write('\n')


def status(value, step):
    pending = work / 'status.tmp'
    pending.write_text(json.dumps(dict(status=value, step=step)), encoding='utf-8')
    pending.replace(work / 'status.json')


def paa(*arguments):
    # 修改：S4 登记时必须能查到 S3 实际引用的知识包。
    subprocess.run([sys.executable, str(driver), *arguments], cwd=driver.parent.parent, check=True,
                   env=dict(os.environ, PERF_AGENT_KB=str(kb_root(driver, run))))


def attributable_share(kernels, mapping):
    rows = matched_kernel_rows(kernels, mapping, spec)
    share = sum(r['pct_gpu'] for r in rows) / 100
    if not 0 < share <= 1:
        raise ValueError('S2 lacks attributable down_proj GPU time')
    return dict(op_share=share, matched_rows=rows, kernel_sha256=sha(kernels),
                signature_map_sha256=sha(mapping), shared_signatures_excluded=True)


def approvals():
    state = read(run / 'state.json')
    if (not s4_candidate_available(run, state, cid) or state.get('current_cand') not in (None, cid)
            or sha(run / 'site.json') != state['site_sha256']):
        raise ValueError('S4 candidate or frozen site no longer matches the selection')
    pinned = read(run / 'sglang-source.json')['state']
    original = read(reference / 'sglang-source.json')['state']
    # 新增：进入实测前再次核对，防止直接复制其他模型的候选。
    if cid in profiles and cid not in compatible_candidates(read(run/'site.json'),pinned):
        raise ValueError('候选与当前模型、卡数或源码不兼容')
    if pinned != original or not pinned.get('clean'):
        raise ValueError('SGLang source does not match the validated candidate')
    # 新增：新开发补丁只能在实测的干净原版上加载，不接受替换后的候选包。
    if is_dev:
        verify_kb_source(run,driver,spec)  # 新增：测试前重核知识库来源。
        if s4_spec(run, cid) != spec:
            raise ValueError('S4 开发清单在启动时变化')
        sys.path.insert(0, str(driver.parent))
        from common import sglang_source_state
        frozen = read(run/'site.json')
        if sglang_source_state(frozen) != pinned:
            raise ValueError('S4 实际源码与本轮固定的版本不一致')
        dev_environment(frozen)
    # 修改：首次实验的固定提交只适用于旧任务，开发补丁按本轮冻结的提交核验。
    if (state.get('candidate_policy') != 'research_only' and state['site_sha256'] == S4_SITE_SHA
            and pinned.get('commit') != S4_SOURCE_COMMIT):
        raise ValueError('SGLang source does not match the validated candidate')
    if (run / 'launch-confirmation.json').exists():
        raise ValueError('Run has an existing launch confirmation')
    if any(sha(reference / path) != digest for path, digest in pins.items()):
        raise ValueError('The validated candidate bundle or attribution map changed')
    kernels = run / 'S2' / 'kernels.csv'
    if sha(kernels) != state['stages']['S2']['evidence']['S2/kernels.csv']:
        raise ValueError('S2 kernel evidence changed')
    mapping = spec.get('signature_map', 'S3/linear-kernel-map.json')
    return pinned, attributable_share(kernels, reference / mapping)


def lt_source_inputs():
    # 新增：以已审核源码的实际 Git 状态核对候选，基线对照从固定提交读取。
    site = read(run / 'site.json')
    baseline = read(run / 'sglang-source.json')['state']
    # 新增：按候选清单选择已审核源码，旧清单仍使用原版本。
    expected = '7350956d299ba4ec264ca2be094d08bdad02ef26cc6863b25a28f32dac5ae7d1'
    root = Path(baseline['path']).with_name('sglang-official-v0.5.22-lt-small-dense')
    if 'candidate_source_sha256' in spec:
        expected = 'd1c2f271543f1894bb818e241465805198a7d67acc67450d923b07136b127b77'
        if spec['candidate_source_sha256'] != expected:
            raise ValueError('Unknown LT_SMALL_DENSE source')
        root = root.with_name('sglang-official-v0.5.22-lt-dense-decode-budget')
    source = dict(path=str(root), pythonpath=str(root / 'python'))
    sys.path.insert(0, str(driver.parent))
    from common import sglang_source_state
    record = dict(sglang=source, state=sglang_source_state(dict(sglang=source)))
    if (record['state']['commit'] != baseline['commit'] or record['state']['merge_in_progress']
            or record['state']['dirty_sha256'] != expected):  # 修改：按对应版本校验。
        raise ValueError('LT_SMALL_DENSE candidate source differs from reviewed implementation')
    rel = 'sglang/srt/layers/quantization/unquant.py'
    original = subprocess.check_output(['git', '-C', baseline['path'], 'show',
                                        baseline['commit'] + ':python/' + rel])
    if original != (Path(site['sglang']['pythonpath']) / rel).read_bytes():
        raise ValueError('LT_SMALL_DENSE baseline source differs from pinned commit')
    return record, original


def install_candidate(share):
    # 修改：在创建候选和冻结形状前验证输入。
    lt_inputs = lt_source_inputs() if cid == 'LT_SMALL_DENSE' else None
    paa('cand', '--run', str(run), '--id', cid)
    # 修改：仅分派类候选使用分派形状域，内核改动另做访存检查。
    if not is_dev or spec['development_type'] == 'dispatch':
        paa('declare-domain', '--run', str(run), '--candidate', cid,
            '--m', ','.join(str(m) for m in M_VALUES),
            '--n', str(N), '--k', '4096,12288' if lt_inputs else str(K), '--reason',
            spec['type_reason'] if is_dev else f'{OP_SIGNATURE} 分派，按本轮冻结的模型和精度验证 S4')
    source = (
        'import hashlib, runpy\nfrom pathlib import Path\n\n'
        f'FLAG = {FLAG!r}\n'
        f'STUDY = Path({str(study)!r})\n'
        f'REFERENCE = Path({str(reference)!r})\n'
        f'PINS = {pins!r}\n'
        f'VALIDATED = Path({str(reference_patch)!r})\n\n'
        'def apply(log):\n'
        '    for name, expected in PINS.items():\n'
        '        if hashlib.sha256((REFERENCE / name).read_bytes()).hexdigest() != expected:\n'
        '            raise RuntimeError(f"S4 dependency changed: {name}")\n'
        '    runpy.run_path(str(VALIDATED))["apply"](log)\n'
    )
    (cand / 'patch.py').write_text(dev_wrapper() if is_dev else source, encoding='utf-8')
    shutil.copyfile(reference_patch.with_name('micro.py'), cand / 'micro.py')
    if lt_inputs:
        record, original = lt_inputs
        write_new(cand / 'sglang-source.json', record)
        (cand / 'original-unquant.py').write_bytes(original)
    write_new(cand / 's2-op-share.json', share)


def microbench_family(site, m_values, family=None):
    interpreter = site['python']
    # 新增：微基准不继承 API 和模型服务凭据。
    development = cand.name.startswith('DEV_')
    env = dev_environment(site) if development else os.environ.copy()
    if development:
        check_dev_install()
        env['PAA_DEV_MODEL_DIR'] = site['stack']['model']['path']
    # 新增：与本轮服务使用相同的 CUDA 头文件、动态库及编译缓存。
    env.update(site.get('remote_env', {}))
    # 修改：两个形状族都从经过核验的独立源码导入实现。
    source = site['sglang'] if family is None else read(cand / 'sglang-source.json')['sglang']
    if family is not None:
        env['LT_FAMILY'] = family
    env['PYTHONPATH'] = os.pathsep.join(path for path in
        (str(driver.parent), source['pythonpath'], env.get('PYTHONPATH', '')) if path)
    micro = cand / ('down-micro.json' if family == 'down' else 'micro.json')
    before = (
        'import json, pathlib, subprocess, sys\n'
        'out = pathlib.Path(sys.argv[1]); temporary = out.with_suffix(".tmp")\n'
        'temporary.write_text(json.dumps({"status":"running","step":"micro"}))\n'
        'temporary.replace(out)\n'
        'subprocess.run(sys.argv[2:], check=True)\n'
    )
    # 修改：已生成的微基准仍须通过下面的校验。
    if not micro.exists():
        # 新增：中断后只归档同一脚本未完成的冻结记录，保留已完成结果。
        freeze = micro.with_suffix('.json.freeze.json')
        if freeze.exists():
            import time
            record = read(freeze)
            if (record.get('kind') != 'micro_freeze' or record.get('script_sha256') != sha(cand/'micro.py')
                    or record.get('scanner_sha256') != sha(driver.with_name('shape_scan.py'))):
                raise ValueError('微基准脚本已变化，保留原断点')
            archive = run/'.api-interrupted'/str(time.time_ns())/freeze.relative_to(run)
            archive.parent.mkdir(parents=True, exist_ok=True)
            freeze.rename(archive)
        status('queued', 'micro')
        subprocess.run(
            [sys.executable, str(driver.with_name('gpu_lock.py')), 'run', '--gpus', site['gpus'], '--',
             interpreter, '-c', before, str(work/'status.json'), interpreter, str(cand/'micro.py'), str(micro),
             '--scanner', str(driver.with_name('shape_scan.py')),
             '--m-values', *(str(m) for m in m_values),
             '--ref-err-ratio', str(site['gates']['ref_err_ratio']), '--rounds', '7', '--reps', '16', '--warmup', '5'],
            env=env, cwd=driver.parent.parent, check=True,
        )
    data = read(micro)
    if development:
        validate_dev_micro(site, micro)
    if (not data['reference']['passed'] or not data['switch_off']['passed']
            or sorted(row['M'] for row in data['rows']) != sorted(m_values)):
        raise ValueError('S4 reference or switch-off gate failed')
    return min(row['timing']['cold']['speedup'] for row in data['rows'])


def microbench(site):
    if cid != 'LT_SMALL_DENSE':
        return microbench_family(site, M_VALUES)
    # 新增：down 的 M=1 走回退路径，两组结果分别保存，取较小加速比。
    square = microbench_family(site, M_VALUES, 'square')
    down = microbench_family(site, [m for m in M_VALUES if m != 1], 'down')
    return min(square, down)


def smoke(site, pinned, share, speedup):
    # 新增：正式冒烟前再核对代码，保留原有负载及验收门槛。
    if is_dev:
        check_dev_install()
    paa('launch-confirm', '--run', str(run), '--choice', 'custom', '--user-response', confirmation)
    if read(run / 'launch-confirmation.json')['sglang_source'] != pinned:
        raise ValueError('SGLang changed before S4 smoke')
    status('queued', 'smoke')
    subprocess.run([site['python'], str(driver.with_name('drive.py')), 'smoke', '--run', str(run),
                    '--candidate', cid, '--op-share', str(share['op_share']),
                    '--op-speedup', str(speedup)], cwd=driver.parent.parent, check=True,
                   env=dev_environment(site) if is_dev else None)


def register():
    def relative(path):
        return str(path.relative_to(run))

    root = cand / 'S4-smoke'
    smoke_file, hits_file = root / 'smoke.json', root / 'hit-share.json'
    summary, hits = read(smoke_file), read(hits_file)
    if not (summary['zero_errors'] and summary['output_lengths_ok'] and hits['passed']):
        raise ValueError('S4 service smoke or hit share gate failed')
    # 正式形状域报告使用大写的 M/N/K，保留驱动原始命中文件。
    for row in hits['rows']:
        shape = row['shape']
        shape.update({key.upper(): shape[key] for key in ('m', 'n', 'k') if key in shape})
    hits['derived_from'] = dict(path=relative(hits_file), sha256=sha(hits_file))
    normalized = root / 'hit-share-domain.json'
    write_new(normalized, hits)
    coverages = sorted((root / 'smoke').glob(f'coverage-{cid}-*.jsonl'))
    coverage = [json.loads(line) for file in coverages for line in file.read_text().splitlines() if line.strip()]
    # 新增：将独立源码和第二组实测结果一同登记。
    lt_files = {}
    if cid == 'LT_SMALL_DENSE':
        lt_files = dict(candidate_sglang_source_sha256=sha(cand/'sglang-source.json'),
                        additional_micro_files=[relative(cand/'down-micro.json')])
    # 修改：开发候选的验证结论来自实测文件，不能使用模型自行填写的通过记录。
    checks = dev_results(hits, normalized) if is_dev else [
            dict(check='真实权重 FP64 及关闭开关检查', result='通过', evidence=relative(cand/'micro.json')),
            dict(check='服务冒烟、输出长度及实际命中份额', result='通过', evidence=relative(normalized)),
        ]
    write_new(cand/'S4.json', dict(
        development_type=spec['development_type'] if is_dev else 'dispatch',
        type_reason=spec['type_reason'] if is_dev else f'固定形状下验证 {OP_SIGNATURE} 候选实现',
        type_checks=checks,
        micro_file=relative(cand/'micro.json'), hit_share_file=relative(normalized),
        launch_confirmation_file=relative(root/'launch-confirmation-0.json'),
        kb_refs=spec.get('kb_refs', []) if is_dev else [], coverage=coverage, **lt_files,
        # 新增：真实代码移植保留逐文件记录，交给原版驱动 validate_port 二次校验。
        **({'port_of':spec['port_of'],'port':spec['port']} if is_dev and 'port_of' in spec else {}),
    ))
    evidence = [cand/'patch.py', cand/'micro.py', cand/'s2-op-share.json',
                smoke_file, hits_file, root/'smoke-frozen.json', root/'smoke'/'done.json', *coverages]
    if spec.get('manifest_path'):
        evidence.append(run / spec['manifest_path'])
    if is_dev:
        evidence.extend(run / name for name in pins)
        evidence.append(cand/'micro.json.freeze.json')
        if spec['development_type'] != 'dispatch':
            evidence.extend([cand/'memcheck.json', cand/'memcheck.json.freeze.json',
                             cand/'memcheck.log', cand/'memcheck-receipt.json'])
    if lt_files:
        evidence.extend([cand/'sglang-source.json', cand/'original-unquant.py', cand/'down-micro.json'])
    with (run / '.drive.lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        # 修改：登记前检查清单和全部输入仍与实际执行时一致。
        if s4_spec(run, cid) != spec:
            raise ValueError('S4 manifest changed during execution')
        if is_dev:
            check_dev_install()
        paa('done', '--run', str(run), '--stage', 'S4', '--evidence', *map(relative, evidence))


def main():
    step = 'setup'
    try:
        status('running', step)
        # 新增：候选建档是一个整体，避免暂停时只写入一半。
        with (run / '.api-control.lock').open('a') as guard, (run / '.drive.lock').open('a') as lock:
            fcntl.flock(guard, fcntl.LOCK_EX)
            fcntl.flock(lock, fcntl.LOCK_EX)
            pinned, share = approvals()
            # 修改：续跑时核实原候选，不能重复建候选或替换输入。
            if read(run/'state.json').get('current_cand') == cid:
                if read(cand/'s2-op-share.json') != share or sha(cand/'micro.py') != sha(reference_patch.with_name('micro.py')):
                    raise ValueError('候选数据已变化')
            else:
                install_candidate(share)
        site = read(run / 'site.json')
        step = 'micro'
        speedup = microbench(site)
        if is_dev and spec['development_type'] != 'dispatch':
            step = 'memcheck'
            status('queued', step)
            dev_memcheck(site)
        step = 'smoke'
        smoke(site, pinned, share, speedup)
        step = 'register'
        status('running', step)
        register()
        status('completed', 'registered')
    except Exception:
        status('failed', step)
        raise


if __name__ == '__main__':
    main()
"""

# 新增：为后台任务保存可恢复的启动信息。
from .run_control import LAUNCH

START_S4 = LAUNCH + S4_COMMON + r"""
import fcntl
import json
import os
import subprocess
import sys
from pathlib import Path

root, run_id, driver_arg, reference_arg, cid, confirmation = sys.argv[1:]
run = Path(root).resolve() / run_id
# 修改：只匹配标准任务编号，去掉旧实例的专用例外。
if (not re.fullmatch(r'\d{8}-api-[0-9a-f]{24}', run_id)
        or run.is_symlink() or not (run / 'state.json').is_file()):
    sys.exit(4)


def emit(status, **detail):
    print(json.dumps(dict(status=status, **detail)))


with (run / '.api-s4.lock').open('a') as lock:
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        emit('already_running')
    else:
        if (run / '.api-deleted').exists():
            sys.exit(4)
        state = json.loads((run / 'state.json').read_text(encoding='utf-8'))
        if not s4_candidate_available(run, state, cid):
            emit('conflict', reason='unknown_candidate')
        else:
            stage = state['cands'].get(cid, {}).get('stages', {})
            work = s4_work(run, cid)
            if 'S4' in stage:
                emit('already_completed')
            elif not all(name in state['stages'] for name in ('S0', 'S1', 'S2', 'S3')):
                emit('conflict', reason='s3_not_completed')
            elif not s4_candidate_available(run, state, cid):
                emit('conflict', reason='s4_candidate_not_eligible')
            elif work.exists() or state.get('current_cand') or cid in state['cands']:
                emit('conflict', reason='existing_s4_evidence')
            else:
                driver = Path(driver_arg).resolve(strict=True)
                # 修改：即使站点与历史实验相同，AI 生成的文件也只存在于本轮。
                reference = (run if state.get('candidate_policy') == 'research_only' or state['site_sha256'] != S4_SITE_SHA
                             else Path(reference_arg).resolve(strict=True))
                work.mkdir(parents=True)
                (work / 'status.json').write_text('{"status":"queued","step":"setup"}')
                try:
                    with (work / 'worker.log').open('x') as log:
                        launch_stage('S4',
                            # 修改：显式传入已确定的工作目录。
                            [sys.executable, '-u', '-c', WORKER, str(run), str(driver),
                             str(reference), cid, confirmation, str(work)],
                            cwd=driver.parent.parent, stdin=subprocess.DEVNULL, stdout=log,
                            stderr=subprocess.STDOUT, start_new_session=True, pass_fds=(lock.fileno(),),
                        )
                except Exception:
                    (work / 'status.json').write_text('{"status":"failed","step":"start_worker"}')
                    raise
                emit('queued', candidate=cid)
"""
