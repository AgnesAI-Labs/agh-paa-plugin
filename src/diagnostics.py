"""Read-only SSH probe. Never import or execute a site interpreter, driver or grader."""
import base64
import hashlib
import json
import os
from pathlib import Path
import re
import signal
import stat
import subprocess
import sys


if sys.version_info < (3, 9):
    print(json.dumps([dict(label='远端 Python', ok=False, detail='python3 版本过低，请安装 Python 3.12。')]))
    sys.exit(0)

checks = []


def check(label, ok, success, failure):
    checks.append(dict(label=label, ok=bool(ok), detail=success if ok else failure))


def absolute(value):
    if not isinstance(value, str) or not value.startswith('/') or '\0' in value:
        raise ValueError('path')
    return Path(value)


def readable(path, mode=os.R_OK):
    return os.access(path, mode) and path.is_file()


def document(path):
    # Check the opened object too; a FIFO or device must not block JSON parsing.
    limit = 2 * 1024 * 1024
    try:
        if not readable(path):
            return {}
        with open(path, 'rb', opener=lambda p, flags: os.open(p, flags | os.O_NONBLOCK)) as stream:
            info = os.fstat(stream.fileno())
            if not stat.S_ISREG(info.st_mode) or not 0 < info.st_size <= limit:
                return {}
            data = json.loads(stream.read(limit + 1))
            return data if isinstance(data, dict) else {}
    except (OSError, ValueError, RecursionError):
        return {}


def query(*args):
    try:
        result = subprocess.run(args, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                                stderr=subprocess.DEVNULL, timeout=3, check=True,
                                env={'PATH': '/usr/bin:/bin', 'LC_ALL': 'C',
                                     'GIT_OPTIONAL_LOCKS': '0', 'GIT_NO_LAZY_FETCH': '1'})
        return result.stdout.strip()
    except (OSError, subprocess.SubprocessError):
        return b''


def commit(root):
    # Do not run status/diff: working-tree filters may execute repository-defined code.
    return query('git', '-C', str(root), '-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null',
                 'rev-parse', '--verify', 'HEAD^{commit}').decode('ascii', errors='ignore')


def output(path, reference):
    try:
        target = path.resolve()
        ref = reference.resolve()
        parent = path
        while not os.path.lexists(parent) and parent != parent.parent:
            parent = parent.parent
        if target == ref or ref in target.parents:
            check('实验输出', False, '', '不能把新任务写入只读参考实验目录。')
            return
        writable = parent.is_dir() and os.access(parent, os.W_OK | os.X_OK)
        check('实验输出', writable, '目录具备写入权限。' if parent == path else '目录尚未创建，最近的已有父目录具备写入权限。',
              '请确认目标是目录且有写入和进入权限，或其已有父目录允许创建目录。')
    except (OSError, RuntimeError):
        check('实验输出', False, '', '无法解析目录，请检查权限与符号链接。')


def site_shape(site):
    server = site['server']
    args = server['args']
    indices = str(site['gpus']).split(',')
    tp = int(args[args.index('--tp-size') + 1]) if '--tp-size' in args else 1
    return (isinstance(args, list) and '--model-path' in args and isinstance(server['env'], dict)
            and all(i.strip().isdigit() for i in indices) and len(indices) == tp
            and any(metric == 'tpot_tokw' for _, metric in site['gates']['primary'])
            and not site['gates'].get('stress') and site.get('source') != 'example')


def environment(site):
    python = absolute(site['python'])
    root = python.parent.parent
    if not readable(python, os.X_OK):
        return False
    if readable(root / 'pyvenv.cfg'):
        return True
    records = [p for p in (root / 'conda-meta').glob('python-3.*.json') if readable(p) and not p.is_symlink()]
    if len(records) != 1 or records[0].stat().st_size > 4 * 1024 * 1024:
        return False
    record = json.loads(records[0].read_bytes())
    return record.get('name') == 'python' and bool(re.fullmatch(r'3\.\d{1,2}\.\d+', record.get('version', '')))


def dependencies(site):
    root = absolute(site['python']).parent.parent
    return any(all(readable(folder / package / '__init__.py') for package in ('torch', 'numpy', 'transformers'))
               for folder in root.glob('lib/python3.*/site-packages'))


def source(site, reference):
    sg = site['sglang']
    root = absolute(sg['path'])
    package = absolute(sg['pythonpath']) / 'sglang'
    pinned = document(reference / 'sglang-source.json')['state']
    revision = pinned.get('commit')
    return (isinstance(revision, str) and re.fullmatch('[a-f0-9]{40}', revision) is not None
            and pinned.get('clean') is True and sg.get('commit', revision) == revision
            and readable(package / 'launch_server.py') and package.resolve().is_relative_to(root.resolve())
            and str(root) == pinned['path'] and commit(root) == revision)


def model(site):
    root = absolute(site['stack']['model']['path'])
    return (not root.is_symlink() and readable(root / 'config.json')
            and any(readable(root / name) for name in ('model.safetensors', 'model.safetensors.index.json'))
            and any(readable(root / name) for name in ('tokenizer.json', 'tokenizer.model'))
            and (readable(root / 'chat_template.jinja') or document(root / 'tokenizer_config.json').get('chat_template')))


def quality(config):
    return all(readable(absolute(config['quality'][field])) for field in ('inputs', 'tasks', 'grader'))


def sealed(reference, selection):
    def sha(path):
        if not readable(path) or path.stat().st_size > 128 * 1024 * 1024:
            raise ValueError('invalid evidence')
        with path.open('rb') as stream:
            return hashlib.file_digest(stream, 'sha256').hexdigest()

    state = document(reference / 'state.json')
    s0 = reference / 'S0'
    freeze = document(s0 / 'freeze.json')
    if ('S0' not in state['stages'] or state['site_sha256'] != sha(reference / 'site.json')
            or selection['site_sha256'] != state['site_sha256'] or selection['decision'] != 'continue'
            or not str(selection['benchmark']).startswith('GSM8K (1319')):
        return False
    for name, field in [('benchmark-selection', 'benchmark_selection'), ('workload', 'workload'),
                        ('workload-dev', 'dev_workload'), ('probes', 'probe')]:
        if sha(s0 / (name + '.json')) != freeze[field + '_sha256']:
            return False
    for field in ('inputs', 'tasks', 'grader'):
        path = absolute(selection['quality'][field])
        if sha(path) != freeze['files'][str(path)]:
            return False
    return True


def pinned(path, expected, *previous):
    if path.is_symlink() or not readable(path):
        return False
    with open(path, 'rb', opener=lambda p, flags: os.open(p, flags | os.O_NOFOLLOW | os.O_NONBLOCK)) as stream:
        info = os.fstat(stream.fileno())
        return (stat.S_ISREG(info.st_mode) and info.st_nlink == 1 and 0 < info.st_size <= 2 * 1024 * 1024
                and hashlib.sha256(stream.read(info.st_size + 1)).hexdigest() in (expected, *previous))


def public_catalog(drivers):
    root = drivers / 'knowledge'
    network = root / 'kb/network'
    snapshot = network / 'lxe-inference-optimization'
    if any(p.is_symlink() for p in (drivers, root, root / 'kb', network, snapshot)):
        return False
    if ({p.name for p in root.iterdir()} - {'__pycache__'} != {'lookup.py', 'kb_network.py', 'kb'}
            or {p.name for p in (root / 'kb').iterdir()} != {'network'}
            or {p.name for p in network.iterdir()} != {snapshot.name, 'sources.json'}
            or {p.name for p in snapshot.iterdir()} != {'catalog.jsonl', 'meta.json'}):
        return False
    return all(pinned(*entry) for entry in (
        (root / 'lookup.py', '167e6131fe93ba93b493a666cc715920efbbb1a1a11030a36c5b1a2de4a69fae',
                             'cc06dc5e6be48ac52fe2fe368f92cfba4bfe36507ed7a3f9f1f1f9b7209a8c70'),
        (root / 'kb_network.py', 'd89d8da34409c75b55de5f72e312aa3e6debeeea9b3aaffc1bfaa3208127084f',
                                 'd1b3c521e37edb7ae393591bdcb82599237bdda8a16226a7fc8a66f547f5f5ee'),
        (network / 'sources.json', '34032e6751a8ff1538005d7f1c027b5f08563ecf801bd5dcb3bb1733c11636a8'),
        (snapshot / 'meta.json', '5e8fa0d2fdbd0b9d0b057e105f89283a71ecefc1baed7bae8e84d647c375ceab'),
        (snapshot / 'catalog.jsonl', '6d1bad95395f9d5ab66ad96293d7bf36061d3a223bb23ca2352e0c6e1c014320'),
    ))


def main(encoded):
    if hasattr(signal, 'alarm'):
        signal.alarm(15)
    config = json.loads(base64.b64decode(encoded))
    check('远端系统', sys.platform == 'linux', 'Linux', '实验驱动需要 Linux 服务器。')
    check('远端 Python', sys.version_info[:2] == (3, 12), 'Python 3.12',
          '当前为 Python %d.%d，请将 python3 配置为 3.12。' % sys.version_info[:2])
    cards = query('nvidia-smi', '--query-gpu=index', '--format=csv,noheader,nounits').splitlines()
    check('NVIDIA GPU', cards and all(index.isdigit() for index in cards),
          'nvidia-smi 可见 %d 张卡，未检查空闲状态。' % len(cards), '请检查 NVIDIA 驱动、nvidia-smi 和设备权限。')
    driver = Path(config['driver']).parents[1]
    for label, root in [('常规驱动', driver), ('全指标驱动', driver.with_name('source-override-code-all-metrics'))]:
        missing = [name for name in ('bin/run.py', 'bin/drive.py', 'bin/kb.py', 'bin/kb_draft.py', 'kb/tools/kb_validate.py')
                   if not readable(root / name) or (root / name).is_symlink()]
        kb = root / 'kb'
        try:
            clean = (not any(p.is_symlink() for p in (root, root / 'bin', kb, kb / 'tools'))
                     and {p.name for p in kb.iterdir()} == {
                         'CLOSED_SPEC.md', 'METHOD_SPEC.md', 'SPEC.md', 'schema', 'template', 'tools', 'vocab.json'}
                     and pinned(root / 'bin/kb.py', '1816c7c2e7dbbcbea49c6ffb9a9d46ae4deeb0095896dac3e762dbe61432da1c',
                                                    '3b6cac4ab45157a16b3909714254d9dc469e07296e606516188e6ba26968223b')
                     and pinned(root / 'bin/kb_draft.py', '4263a0a6bf0f32d3c98e01c47d3bac64affa24b1526797d0fe43e631d5130816',
                                                          'c63f4a72cf84cc814d661aecbb34f2b5f9d4f2c79ee6bf4a13194ec5d465a7ce')
                     and pinned(kb / 'tools/kb_validate.py', '703481761f630c16c4730a8c03cd5cdb6ec1d915e1190a50a3aba4691f1ea6fc',
                                                             '87ee0acbcdd3e96bb078092738875f4cdc9ae484f99c22a63f47087c2677ad9c'))
        except OSError:
            clean = False
        if not clean:
            missing.append('原版驱动工具与不含额外数据的 kb/ 目录')
        if not (root / 'templates').is_dir():
            missing.append('templates/')
        check(label, not missing, '入口、模板目录与驱动工具可读。', '缺少或无法读取：' + '、'.join(missing))
        check(label + ' Git', commit(root), '可读取 HEAD，未检查工作树改动。', '请安装 Git 并保留可读取当前提交的完整工作树。')
    try:
        valid = public_catalog(driver.parent)
    except OSError:
        valid = False
    check('公开经验', valid, '已核对 905 条公开经验及离线查询程序。', '请检查驱动同级的 knowledge 目录、公开快照和查询脚本。')
    reference = Path(config['reference'])
    required = ('state.json', 'site.json', 'sglang-source.json', 'S0/benchmark-selection.json',
                'S0/freeze.json', 'S0/workload.json', 'S0/workload-dev.json', 'S0/probes.json')
    missing = [name for name in required if not readable(reference / name)]
    check('参考实验', not missing, '已找到 S0 所需文件。', '缺少或无法读取：' + '、'.join(missing))
    output(Path(config['runs']), reference)
    site = document(Path(config['site']))
    check('站点 JSON', site, '已读取站点配置。', '请提供可读、非空且不超过 2 MiB 的 JSON 对象。')
    selection = document(reference / 'S0/benchmark-selection.json')
    items = [('参考 GSM8K', lambda: quality(selection), '冻结记录中的题目、任务和评分程序可读。', '请检查 S0 选择记录及其中的 quality 文件路径。')]
    if not missing and sys.version_info >= (3, 11):
        items.append(('S0 封存校验', lambda: sealed(reference, selection),
                      '参考站点、GSM8K 选择、负载、探针与质量文件符合封存记录。未校验本轮分卡。',
                      '请核对 S0 登记、GSM8K 协议及 freeze.json 中的文件摘要。单项检查限 128 MiB。'))
    if site:
        items.extend([
            ('站点参数', lambda: site_shape(site), 'GPU 数量、张量并行参数和 TPOT 目标已配置。', '请使用正式模板并检查 gpus、server.args、server.env 和 gates。'),
            ('推理虚拟环境', lambda: environment(site), '已识别可执行的虚拟环境解释器。', '请检查 python 绝对路径和虚拟环境。'),
            ('推理依赖', lambda: dependencies(site), '找到 PyTorch、NumPy、Transformers 包文件，未执行导入。', '请检查虚拟环境内的 PyTorch、NumPy 和 Transformers 安装。'),
            ('SGLang', lambda: source(site, reference), '启动模块可读，源码路径及 Git 提交与参考记录一致。', '请检查 sglang.path、pythonpath、Git 提交及参考源码记录。'),
            ('站点模型', lambda: model(site), '配置、权重或索引、分词器及对话模板可见。', '请检查 stack.model.path、配置、权重、分词器及对话模板。'),
            ('站点 GSM8K', lambda: quality(site), '题目、任务和评分程序可读。', '请检查 quality.inputs、tasks、grader 的绝对路径和读取权限。'),
            ('Nsight Systems', lambda: readable(absolute(site['nsys']), os.X_OK), 'nsys 具备执行权限，未启动采集。', '请检查 nsys 绝对路径与执行权限。'),
        ])
    for label, test, success, failure in items:
        try:
            ok = test()
        except (KeyError, IndexError, TypeError, ValueError, OSError, RuntimeError, OverflowError):
            ok = False
        if ok and label == '推理虚拟环境':
            _, detail = _ninja_inventory(site['python'])
            success += ' ninja：' + detail
        check(label, ok, success, failure)
    print(json.dumps(checks))
