"""Read-only SGLang inventory. Never run the selected interpreter or import its packages."""
import csv
import json
import os
from pathlib import Path
import re
import subprocess
import sys
from urllib.parse import unquote, urlsplit


def absolute(value):
    if (isinstance(value, str) and 1 < len(value) <= 512 and value.startswith('/')
            and not value.startswith('//') and value.isprintable() and '\\' not in value
            and '..' not in Path(value).parts and str(Path(value)) == value.rstrip('/')):
        return str(Path(value))
    return ''


def document(path):
    try:
        data = json.loads(read_file(path, 2 << 20))
        return data if isinstance(data, dict) else {}
    except (ValueError, RecursionError):
        return {}


def option(args, *names):
    for pos, arg in enumerate(args):
        key, sep, value = arg.partition('=')
        if key in names:
            if sep:
                return value
            return args[pos + 1] if pos + 1 < len(args) else ''
    return ''


def interpreter(value):
    return absolute(value) if re.fullmatch(r'python(?:3(?:\.\d{1,2})?)?', Path(value).name) else ''


def service(args, exe, cwd=''):
    # Accept actual launchers, not e.g. shell arguments containing a command line.
    if not args:
        return None
    offset = 0
    if interpreter('/' + Path(args[0]).name):
        offset = 1
        while offset < len(args) and args[offset] in ('-I', '-B', '-u', '-s', '-E', '-O'):
            offset += 1
    launch = args[offset:offset + 2]
    script = ''
    if launch == ['-m', 'sglang.launch_server']:
        offset += 2
    elif launch and Path(launch[0]).parts[-2:] == ('sglang', 'launch_server.py'):
        script = absolute(str((Path(cwd) / launch[0]).parent.parent))
        offset += 1
    elif len(launch) == 2 and Path(launch[0]).name == 'sglang' and launch[1] == 'serve':
        offset += 2
    else:
        return None
    flags = args[offset:]
    tp = option(flags, '--tp', '--tp-size', '--tensor-parallel-size')
    row = dict(python=interpreter(args[0]) or interpreter(exe),
               modelPath=absolute(option(flags, '--model-path', '--model')),
               tp=int(tp) if re.fullmatch(r'[1-9][0-9]{0,3}', tp) else 1)
    if script:
        row['sourcePath'] = script
    return row


def search_path(value):
    return [p for p in value.split(':', 16)[:16] if absolute(p)]


def process_paths(pid, row, args, flags):
    # procfs reports size zero. Ignore a truncated final field and never return
    # the environment (or even unvalidated search paths) in the inventory.
    paths = []
    try:
        with (pid / 'environ').open('rb') as stream:
            fields = stream.read(65536).split(b'\0')[:-1]
    except OSError:
        return paths
    for field in fields:
        if field.startswith(b'PYTHONPATH=') and '-I' not in flags and '-E' not in flags:
            paths = search_path(os.fsdecode(field[11:]))
        elif field.startswith((b'VIRTUAL_ENV=', b'CONDA_PREFIX=')) and not interpreter(args[0]):
            # /proc/pid/exe resolves a venv's symlink to the system Python. Recover
            # its prefix only if the process actually runs that same binary.
            prefix = absolute(os.fsdecode(field.partition(b'=')[2]))
            if prefix and row['python']:
                candidate = str(Path(prefix) / 'bin/python')
                if os.path.realpath(candidate) == os.path.realpath(row['python']):
                    row['python'] = candidate
    return paths


def services():
    found = []
    for pid in entries('/proc', 4096):
        try:
            if not pid.name.isdigit() or pid.stat().st_uid != os.getuid():
                continue
            with (pid / 'cmdline').open('rb') as stream:
                raw = stream.read(32769)
            if b'sglang' not in raw or len(raw) > 32768:
                continue
            try:
                cwd = absolute(os.readlink(pid / 'cwd'))
            except OSError:
                cwd = ''
            args = os.fsdecode(raw.rstrip(b'\0')).split('\0')
            row = service(args, os.readlink(pid / 'exe'), cwd)
            if row:
                flags = args[1:args.index('-m')] if '-m' in args else ()
                paths = [row.pop('sourcePath', ''), '' if '-I' in flags else cwd]
                paths.extend(process_paths(pid, row, args, flags))
                # Resolve hints only after every running model has been protected.
                found.append((row, paths))
                if len(found) == 12:
                    break
        except OSError:
            continue  # process exited or procfs restricted
    return found


def editable_url(item):
    data = document(item / 'direct_url.json')
    info, url = data.get('dir_info'), data.get('url')
    if not isinstance(info, dict) or info.get('editable') is not True or not isinstance(url, str):
        return ''
    try:
        parts = urlsplit(url)
        if (parts.scheme == 'file' and parts.netloc in ('', 'localhost')
                and not parts.query and not parts.fragment):
            return absolute(unquote(parts.path, errors='strict'))
    except ValueError:
        pass
    return ''


def path_lines(item):
    # Only declarative paths. In particular, never load setuptools' editable finder.
    lines = read_file(item, 16384).decode('utf-8', 'replace').splitlines()
    for line in lines[:1 if item.suffix == '.egg-link' else 16]:
        line = line.strip()
        if not line or line.startswith(('#', 'import ', 'import\t')) or '..' in Path(line).parts:
            continue
        path = absolute(str(item.parent / line))
        if path:
            yield path


def packages(python, distributions=None):
    """Inspect a single interpreter prefix, without evaluating .pth files or mixing ABIs."""
    path = Path(python)
    binary = Path(os.path.realpath(path))
    managed = Path.home() / '.agh/paa'
    if managed in path.parents or managed in binary.parents:
        return None
    if (not interpreter(python) or not interpreter(str(binary)) or not os.access(path, os.X_OK)
            or read_file(binary, 4, prefix=True) != b'\x7fELF'):
        return None
    versions = {}
    editable, paths = [], []
    benchmark = ''
    folder = _site_packages(python, binary)
    if folder and not any(os.path.islink(p) for p in (folder, folder.parent, folder.parent.parent)):
        for index, item in enumerate(entries(folder, 8193)):
            if index == 8192:
                return None  # Cannot rule out duplicate installations in a truncated site.
            if len(paths) < 64 and (item.suffix == '.pth' or item.name.lower() == 'sglang.egg-link'):
                paths.extend(path_lines(item))
                continue
            name = item.name.partition('-')[0].lower()
            if not item.name.endswith('.dist-info'):
                continue
            if name == 'ninja':
                versions[name] = _ninja_version(item)
                continue
            if name == 'sglang' and distributions is not None:
                distributions.append((item, ''))
            if name not in ('sglang', 'torch') or os.path.islink(item):
                continue
            metadata = read_file(item / 'METADATA', 4096, prefix=True).replace(b'\r\n', b'\n').partition(b'\n\n')[0]
            metadata = metadata.decode('ascii', 'replace')
            names = re.findall(r'(?im)^Name: ([\w.-]+)$', metadata)
            values = re.findall(rf'(?im)^Version: ({_SG_VERSION})$', metadata)
            if len(names) != 1 or names[0].lower() != name or len(values) != 1:
                continue
            version = values[0]
            if name == 'sglang':
                if distributions is not None:
                    distributions[-1] = (item, version)
                url = editable_url(item) if len(editable) < 16 else ''
                if url:
                    editable.append((url, version))
                    continue
            if _sg_file(folder / name / '__init__.py', True):
                versions[name] = version
                if name == 'sglang':
                    benchmark = sg_benchmark(folder / name)
    return versions, benchmark, editable + [(p, '') for p in paths]


def python_candidates(home):
    for key in ('VIRTUAL_ENV', 'CONDA_PREFIX', 'UV_PROJECT_ENVIRONMENT'):
        prefix = absolute(os.environ.get(key))
        if prefix:
            yield str(Path(prefix) / 'bin/python')
    yield str(home / '.venv/bin/python')
    yield '/opt/venv/bin/python'
    yield sys.executable
    prefixes = read_file(home / '.conda/environments.txt', 32768).decode('utf-8', 'replace')
    for line in prefixes.splitlines()[:24]:
        if absolute(line.strip()):
            yield str(Path(line.strip()) / 'bin/python')
    for base in (home / '.conda', home / 'miniconda3', home / 'anaconda3', home / 'miniforge3',
                 home / 'mambaforge', home / 'micromamba', Path('/opt/conda'), Path('/opt/miniconda3'),
                 Path('/opt/anaconda3'), Path('/opt/miniforge3')):
        yield str(base / 'bin/python')
        for env in entries(base / 'envs', 24):
            if not env.name.startswith('.'):
                yield str(env / 'bin/python')


def choose_python(candidates, hints, resolve, explicit, shared_paths, home, distributions=None):
    # A site, process or editable mapping belongs to its interpreter only.
    # Consult unrelated filesystem hints only after checking installed packages.
    fixed, fixed_issue = resolve(explicit, shared_paths) if explicit else (None, None)
    best = ('', None, fixed, '', fixed_issue)
    score = (-1,)
    for python in dict.fromkeys(candidates):
        if not python:
            continue
        inventory = packages(python, distributions)
        if inventory is None:
            continue
        versions, benchmark, editable = inventory
        source, issue = fixed, fixed_issue
        if fixed:
            # An approved editable checkout comes back as an explicit path on reinspection.
            for path, version in editable:
                if os.path.realpath(path) in (fixed['root'], fixed['pythonPath']):
                    source = dict(fixed, kind='editable', version=fixed['version'] or version)
                    break
        elif not explicit:
            for path in hints.get(python, ()):
                source, issue = resolve(path)
                if source or issue:
                    break
            if not source and not issue:
                for path, version in editable:
                    source, issue = resolve(path)
                    if issue:
                        break
                    if source:
                        source = dict(source, kind='editable', version=source['version'] or version)
                        break
        if source or issue or explicit:
            benchmark = source['benchmark'] if source else ''
            if not source:
                versions.pop('sglang', None)
        torch = versions.get('torch', '')
        rank = (bool(torch and '+cpu' not in torch), bool(benchmark), bool(source or issue or 'sglang' in versions))
        if rank > score:
            score = rank
            best = (python, versions, source, benchmark, issue)
            if rank[0] and benchmark:
                break
    python, versions, source, benchmark, issue = best
    if not explicit and not source and not benchmark and not issue and not distributions:
        paths = search_path(os.environ.get('PYTHONPATH', '')) + hints.get('', [])
        paths.extend(str(base / 'sglang') for base in (home, home / 'src', home / 'workspace',
                                                      Path('/data'), Path('/opt'), Path('/workspace'), Path('/sgl-workspace')))
        for path in paths:
            source, issue = resolve(path)
            if issue:
                if versions:
                    versions.pop('sglang', None)
                break
            if source:
                benchmark = source['benchmark']
                break
    return python, versions, source, benchmark, issue


def weights(root):
    index = root / 'model.safetensors.index.json'
    if os.path.lexists(index):
        mapping = document(index).get('weight_map')
        if not isinstance(mapping, dict) or not mapping:
            return '权重索引无效或超过 2 MiB'
        names = set()
        for name in mapping.values():
            if not isinstance(name, str) or not re.fullmatch(r'[A-Za-z0-9_.-]{1,240}\.safetensors', name):
                return '权重索引包含无效分片名'
            names.add(name)
            if len(names) > 1024:
                return '分片数超过检测上限（1024）'
    else:
        names = ['model.safetensors']
    for name in names:
        # Read only the length and opening brace, never materialize tensor data.
        path = root / name
        header = read_file(path, 9, prefix=True)
        try:
            if header[8:] != b'{' or not 2 < int.from_bytes(header[:8], 'little') < path.stat().st_size - 8:
                return '缺少、无法读取或不完整的 safetensors 权重或分片'
        except OSError:
            return '无法访问权重文件'
    return ''


def model(root):
    config = document(root / 'config.json') if not root.is_symlink() else {}
    quant = config.get('quantization_config')
    method = quant.get('quant_method') if isinstance(quant, dict) else None
    if not isinstance(method, str) or not re.fullmatch(r'[a-zA-Z0-9_.-]{1,40}', method):
        method = '未声明'
    if not isinstance(config.get('model_type'), str) or not config['model_type'].strip():
        reason = '需要可读的 config.json（含 model_type），不支持符号链接目录'
    elif not any(regular(root / name) for name in ('tokenizer.json', 'tokenizer.model')):
        reason = '缺少或无法读取分词器'
    else:
        reason = weights(root)
    return dict(path=str(root), name=root.name, quant=method, ready=not reason,
                reason=reason or '已检查配置、分词器与权重文件，未加载模型')


def models(roots):
    found = {}
    for root in dict.fromkeys(roots):
        if not root:
            continue
        path = Path(root)
        if os.path.realpath(path) != root:
            continue
        if os.path.lexists(path / 'config.json') or os.path.lexists(path / 'model.safetensors.index.json'):
            candidates = [path]
        else:
            candidates = sorted(p for p in entries(path, 128) if not p.name.startswith('.')
                                and not p.is_symlink() and os.path.lexists(p / 'config.json'))
        for candidate in candidates:
            if candidate not in found and absolute(str(candidate)):
                found[candidate] = model(candidate)
                if len(found) == 24:
                    return list(found.values())
    return list(found.values())


def query(*command):
    try:
        result = subprocess.run(command, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                                stderr=subprocess.DEVNULL, check=True, timeout=3, cwd='/',
                                env={'PATH': '/usr/bin:/bin:/usr/local/nvidia/bin', 'LC_ALL': 'C'})
        return result.stdout.decode('utf-8', 'replace').strip()
    except (OSError, subprocess.SubprocessError):
        return None


def visible(index, uuid, env):
    for key in ('NVIDIA_VISIBLE_DEVICES', 'CUDA_VISIBLE_DEVICES'):
        mask = env.get(key)
        if mask is None or (key == 'NVIDIA_VISIBLE_DEVICES' and mask == 'all'):
            continue
        allowed = False
        for token in mask.split(','):
            token = token.strip()
            if token in (str(index), uuid):
                allowed = True
            if not re.fullmatch(r'\d+|GPU-[a-fA-F0-9-]+', token):
                break
        if not allowed:
            return False
    return True


def gpu_rows(inventory, apps, env):
    rows = []
    active = {line.strip() for line in apps.splitlines()} if apps is not None else None
    if active and not all(re.fullmatch(r'GPU-[a-fA-F0-9-]+', value) for value in active):
        active = None
    for line in (inventory or '').splitlines():
        try:
            fields = next(csv.reader([line], skipinitialspace=True))
            index, name, uuid, free, used, total, util, mig = (f.strip() for f in fields)
            index, free, used, total = map(int, (index, free, used, total))
        except (ValueError, csv.Error):
            continue
        if (not re.fullmatch(r'GPU-[a-fA-F0-9-]+', uuid) or not visible(index, uuid, env)
                or not (0 <= index and 0 <= free <= total and 0 <= used <= total)):
            continue
        idle = (active is not None and uuid not in active and free > 0 and used <= 256
                and util == '0' and mig in ('Disabled', '[N/A]', 'N/A'))
        rows.append(dict(index=index, name=name[:96], freeMiB=free, totalMiB=total, busy=not idle))
        if len(rows) == 64:
            break
    return rows


def handle(req):
    checks = []

    def check(label, ok, detail):
        checks.append(dict(label=label, ok=bool(ok), detail=detail))

    for field in ('site', 'reference', 'python', 'modelPath', 'workspace'):
        if req.get(field) and not absolute(req[field]):
            raise ValueError('请使用规范的绝对路径。')
    linux = sys.platform == 'linux'
    check('远端系统', linux, 'Linux' if linux else '需要 Linux 服务器。')
    check('远端 Python', sys.version_info[:2] == (3, 12), 'Python %d.%d.%d（部署需要 3.12）' % sys.version_info[:3])
    git = query('git', '--version')
    check('Git', git, git[:80] if git else '未找到可用的系统 Git。')
    home = Path.home()
    defaults = [str(home / 'models'), '/models', '/data/models', '/mnt/models', '/opt/models']
    roots, sites, hints = [], [], {}
    if req.get('site'):
        sites.append((Path(req['site']), ''))
    if req.get('reference'):
        reference = Path(req['reference'])
        state = document(reference / 'sglang-source.json').get('state')
        sites.append((reference / 'site.json', absolute(state.get('path')) if isinstance(state, dict) else ''))
    for path, pinned in sites:
        site = document(path)
        python = absolute(site.get('python'))
        sg = site.get('sglang')
        paths = hints.setdefault(python, [])
        if isinstance(sg, dict):
            paths.extend([absolute(sg.get('pythonpath')), absolute(sg.get('path'))])
        paths.append(pinned)
        stack = site.get('stack')
        spec = stack.get('model') if isinstance(stack, dict) else None
        if isinstance(spec, dict):
            roots.append(absolute(spec.get('path')))
        server = site.get('server')
        args = server.get('args') if isinstance(server, dict) else None
        if isinstance(args, list) and all(isinstance(arg, str) for arg in args):
            roots.append(absolute(option(args, '--model-path', '--model')))
    explicit = req.get('sourcePath', '')
    if not isinstance(explicit, str):
        raise ValueError('请使用规范的源码绝对路径。')
    shared_paths = req.get('sharedPaths', '')
    if 'sharedPaths' in req and (not absolute(explicit) or not isinstance(shared_paths, str) or not shared_paths):
        raise ValueError('共享代码授权需要明确指定源码和目标绝对路径。')
    requested = absolute(req.get('modelPath'))
    processes = services() if linux else []
    roots.extend(row['modelPath'] for row, _ in processes)
    protected = roots + defaults + [requested, req.get('workspace'), home / '.agh/paa']
    blocked = {Path(os.path.realpath(root)) for root in protected if root}
    cache = {}

    def resolve(value, grants=''):
        path = absolute(value)
        if not path:
            return None, None
        # A service hint may name the explicit checkout too. Never reuse an
        # unapproved scan for an approved selection, or vice versa.
        key = (path, grants)
        if key in cache:
            return cache[key]
        real = Path(os.path.realpath(path))
        if real.name in ('site-packages', 'dist-packages') or blocked.intersection((real, *real.parents)):
            return None, None
        issues = []
        source = sg_source(path, shared_paths=grants, blocked=blocked, issues=issues)
        if source:
            source['kind'] = 'source'
            cache[source['root'], grants] = cache[source['pythonPath'], grants] = (source, None)
        cache[key] = (source, issues[0] if issues else None)
        return cache[key]

    running = []
    for row, paths in processes:
        running.append(row)
        for path in paths:
            candidate, issue = resolve(path)
            if candidate:
                row['sourcePath'] = candidate['root']
            if candidate or issue:
                if row['python']:
                    hints.setdefault(row['python'], []).insert(0, row.get('sourcePath', path))
                break
    preferred = absolute(req.get('python'))
    environments = {}
    if 'environment_scan' in globals():
        # Reuse the exact discovery decision (including source grants and model
        # exclusions) when rendering checks for the recommended interpreter.
        scope = dict(hints=hints, resolve=resolve, blocked=blocked, services=running, choices={})
        rows = environment_scan(req, scope)
        environments['environments'] = rows
        selected_python = preferred or (rows[0]['python'] if rows else '')
        choice = scope['choices'].get(selected_python)
        if not choice:
            choice = choose_python([], hints, resolve, explicit, shared_paths, home)
    else:
        pythons = [preferred] if preferred else [*(s['python'] for s in running), *hints, *python_candidates(home)]
        choice = choose_python(pythons, hints, resolve, explicit, shared_paths, home)
    python, versions, source, benchmark, issue = choice
    python = python or absolute(req.get('python'))
    check('推理 Python', versions is not None, python if versions is not None else '请指定托管目录外可执行的 Linux Python。')
    if versions is not None:
        executable, detail = _ninja_inventory(python, versions.get('ninja', ''))
        checks.append(dict(label='ninja（JIT）', ok=executable, optional=True, detail=detail))
    versions = versions or {}
    version = versions.get('sglang') or (source['version'] if source else '')
    torch = versions.get('torch', '')
    if source:
        kind = '可编辑安装' if source['kind'] == 'editable' else '源码'
        check('SGLang', True, '%s：%s（%s）' % (kind, source['root'], source['version'] or '版本未知'))
    elif issue:
        check('SGLang', False, issue['message'])
    elif explicit:
        check('SGLang', False, '指定源码无效。请填写模型和托管目录外的仓库根目录或 python 目录，确认 sglang/__init__.py 和 launch_server.py 可读，源码包内没有特殊文件或允许所有人写入的文件。')
    else:
        check('SGLang', version, version or '未发现 SGLang，请指定安装环境或源码目录。')
    check('离线基准模块', benchmark, benchmark or '未找到 sglang.bench_one_batch 或 sglang.benchmark.one_batch，无法调优。')
    check('PyTorch', torch and '+cpu' not in torch, torch or '未找到完整的 torch 包和版本元数据。')

    candidates = models([requested] if requested else roots + defaults)
    if python:
        locations = (Path(python), Path(os.path.realpath(python)))
        for candidate in candidates:
            if any(Path(candidate['path']) in path.parents for path in locations):
                candidate.update(ready=False, reason='不能使用模型目录内的解释器')
            elif source and Path(source['root']) in Path(candidate['path']).parents:
                candidate.update(ready=False, reason='不能使用源码仓库内的模型目录')
    selected = next((m['path'] for m in candidates if m['ready']), '')
    check('模型文件', selected, '基础检查通过 %d / %d（仅检查指定目录或常用路径及一级子目录）。' %
          (sum(m['ready'] for m in candidates), len(candidates)) if candidates else '未发现模型配置，请指定本地模型或其父目录。')

    inventory = query('nvidia-smi', '--query-gpu=index,name,uuid,memory.free,memory.used,memory.total,utilization.gpu,mig.mode.current',
                      '--format=csv,noheader,nounits')
    apps = query('nvidia-smi', '--query-compute-apps=gpu_uuid', '--format=csv,noheader,nounits') if inventory else None
    cards = gpu_rows(inventory, apps, os.environ)
    cuda = re.search(r'CUDA Version:\s*(\d+\.\d+)', (query('nvidia-smi') or '') if inventory else '')
    check('CUDA 驱动', cuda, '驱动支持最高 CUDA ' + cuda[1] + '，未执行运行时测试。' if cuda else '无法从 nvidia-smi 确认驱动的 CUDA 支持。')
    idle = sum(not c['busy'] for c in cards)
    check('NVIDIA GPU', idle, '按设备可见性限制检测到 %d 张，空闲 %d 张。占用不明或启用 MIG 时不调优。' % (len(cards), idle)
          if cards else '请检查 nvidia-smi、设备权限及 CUDA_VISIBLE_DEVICES / NVIDIA_VISIBLE_DEVICES。')
    return dict(framework='sglang', version=version, python=python, modelPath=selected or absolute(req.get('modelPath')),
                checks=checks, services=running, models=candidates, gpus=cards, **environments,
                source=source, sourceIssue=issue, benchmark=benchmark,
                tunable=bool(linux and benchmark and torch and '+cpu' not in torch and selected and idle and cuda))
