"""Read-only setup inventory. The inference interpreter is never invoked."""
from functools import lru_cache
from itertools import chain


def _environment_repo(path):
    if not path or not absolute(str(path)):
        return ''
    root = Path(path)
    if root.name == 'python' and not os.path.exists(root / '.git'):
        root = root.parent
    git = root / '.git'
    if (_sensitive(root) or root != Path(os.path.realpath(root)) or os.path.islink(git)
            or not os.path.isdir(git / 'objects') or os.path.islink(git / 'objects')):
        return ''
    return str(root)


def _environment_commit(repo, revision):
    # Never pass a user-provided ref name, or accept a tag/branch named like
    # a hash. Short IDs must identify one object, which must itself be a commit.
    oid = revision
    if len(oid) < 40:
        oid = _sg_git(repo, 'rev-parse', '--disambiguate=' + revision)
    if (re.fullmatch(r'[a-f0-9]{40}', oid) and oid.startswith(revision)
            and _sg_git(repo, 'cat-file', '-t', oid) == 'commit'
            and _sg_git(repo, 'cat-file', '-t', oid + ':python/pyproject.toml') == 'blob'):
        return oid
    return ''


def _environment_match(distributions, repos, lookup):
    if len(distributions) != 1 or not distributions[0][1]:
        return '', '', ''
    item, version = distributions[0]
    direct = item / 'direct_url.json'
    origin = document(direct)
    identities = {p['commit'] for p in ENV_PROFILES if p['version'] == version}
    if 'vcs_info' in origin:
        vcs = origin['vcs_info']
        if not isinstance(vcs, dict) or vcs.get('vcs') != 'git' or not isinstance(vcs.get('commit_id'), str):
            return '', version, ''
        identities.add(vcs['commit_id'].lower())
    elif not origin and os.path.lexists(direct):
        return '', version, ''
    local = version.lower().partition('+')[2]
    hashes = [part[1:] for part in re.split(r'[._-]', local) if part.startswith('g')]
    if len(hashes) > 1 or (hashes and not re.fullmatch(r'[0-9a-f]{7,40}', hashes[0])):
        return '', version, ''
    prefix = hashes[0] if hashes else ''
    if len(prefix) == 40:
        identities.add(prefix)
    if len(identities) > 1:
        return '', version, ''
    commit = next(iter(identities), '')
    if identities and (not re.fullmatch('[0-9a-f]{40}', commit) or not commit.startswith(prefix)):
        return '', version, ''
    if not commit and not prefix:
        return '', version, ''
    revision = commit or prefix
    found = ''
    for repo in repos:
        oid = lookup(repo, revision)
        if not oid:
            continue
        if commit and commit != oid:
            return '', version, ''
        commit, found = oid, found or repo
        if identities:
            break
    return commit, version, found


def environment_revision(python, repo):
    records = []
    if not python or packages(str(python), records) is None:
        return '', ''
    root = _environment_repo(repo)
    commit, version, _ = _environment_match(records, [root] if root else (), _environment_commit)
    return commit, version


def _environment_profile_conflicts(commit, versions):
    # A tested nightly configuration is an observation, not a requirement.
    # Only enforce pins from an audited release manifest before source exists.
    for profile in ENV_PROFILES:
        if profile['commit'] != commit or profile.get('validation') != 'manifest':
            continue
        problems = []
        pins = [('CUDA', profile['cuda'] + '.*'), *profile['packages'].items()]
        for name, target in pins:
            key = 'cuda' if name == 'CUDA' else _site_distribution(name)
            try:
                _site_requirement(name, '==' + target, versions.get(key))
            except _Problem as exc:
                problems.append(str(exc))
        return problems
    return []


def _environment_paths(home, source):
    # Bounded, one-level searches only. Venv symlinks to a common binary are
    # distinct installations; never collapse them by the real interpreter path.
    if source:
        for prefix in (source, source.parent):
            for name in ('.venv', 'venv'):
                yield str(prefix / name / 'bin/python')
    yield from python_candidates(home)
    for parent in (home / '.virtualenvs', home / '.venvs', home / 'venvs', home / 'envs',
                   home / '.local/share/uv/tools', home / '.pyenv/versions', Path('/opt/venvs'), Path('/opt/envs')):
        for folder in entries(parent, 48):
            yield str(folder / 'bin/python')
    for parent in (Path('/opt'), home, home / 'workspace', home / 'src', Path('/workspace'), Path('/data')):
        for folder in entries(parent, 64):
            if folder.name.startswith('.') or os.path.islink(folder) or not os.path.isdir(folder):
                continue
            for prefix in (folder, folder / '.venv', folder / 'venv'):
                yield str(prefix / 'bin/python')


def _environment_repos(home, source, blocked):
    if source:
        yield source
        if source.parent != Path('/') and not _sensitive(source.parent):
            for sibling in entries(source.parent, 64):
                if not sibling.name.startswith('.') and not sibling.is_symlink() and not blocked.intersection(sibling.parents):
                    yield sibling
    for parent in (home, home / 'src', home / 'workspace', Path('/opt'), Path('/data'), Path('/workspace'), Path('/sgl-workspace')):
        yield parent / 'sglang'
        for folder in entries(parent, 48):
            if 'sglang' in folder.name.lower() and not folder.name.startswith('.'):
                yield folder


def environment_scan(req, inventory):
    if 'environments' in inventory:
        return inventory['environments']
    home = Path.home()
    preferred, explicit = absolute(req.get('python')), req.get('sourcePath', '')
    hints, resolve, blocked = inventory['hints'], inventory['resolve'], inventory['blocked']
    root = Path(explicit) if absolute(explicit) else None
    if root and root.name == 'python':
        root = root.parent
    managed = []
    for name in req.get('registered', [])[-24:]:
        path = Path(name)
        if (not re.fullmatch(r'agh-paa-envs-[a-f0-9]{32}', path.parent.name) or not re.fullmatch('[a-f0-9]{64}', path.name)
                or not (path / '.ready.json').is_file() or path.resolve() != path):
            continue
        managed.append(path)
    paths = chain([preferred], (s['python'] for s in inventory['services']), hints,
                  (str(p / 'venv/bin/python') for p in managed), _environment_paths(home, root))
    seen, candidates = set(), []
    for python in paths:
        if not python or not interpreter(python) or ':' in python:
            continue
        path = Path(python)
        if _sensitive(path) or blocked.intersection(path.parents) or not os.path.isfile(path):
            continue
        binary = Path(os.path.realpath(path))
        identity = path.parent, binary
        if (identity in seen or _sensitive(binary) or blocked.intersection(binary.parents)
                or Path(os.path.realpath(path.parent)) != path.parent):
            continue
        seen.add(identity)
        records = []
        choice = choose_python([python], hints, resolve, explicit, req.get('sharedPaths', ''), home, records)
        if choice[1] is not None and (records or 'torch' in choice[1] or python == preferred or python in hints):
            candidates.append((choice, records))
        if len(seen) >= 48 or len(candidates) >= 32:
            break

    repos = {}
    checkouts = (Path(choice[2]['root']) for choice, _ in candidates if choice[2])
    for folder in chain(checkouts, (p / 'source' for p in managed), _environment_repos(home, root, blocked)):
        if folder in blocked or blocked.intersection(folder.parents) or str(folder) in repos:
            continue
        repo = _environment_repo(folder)
        if repo and os.path.isdir(folder / 'python/sglang'):
            repos[repo] = None
            if len(repos) >= 8:
                break

    lookup = lru_cache(maxsize=128)(_environment_commit)
    heads = {}

    @lru_cache(maxsize=32)
    def inspect_source(path, commit):
        error = ''
        try:
            project = _site_project(dict(path=path, commit=commit))
        except _Problem as exc:
            project, error = None, str(exc)
        try:
            clean = _site_clean(Path(path), commit)
        except (OSError, ValueError, RuntimeError, subprocess.SubprocessError):
            clean = False
        return clean, project, error

    ranked = []
    for choice, records in candidates:
        python, packages_found, source, benchmark, issue = choice
        commit, version, repo = _environment_match(records, repos, lookup)
        # Never replace a manual path, a service/editable association or a denied
        # checkout. An unrelated checkout may serve as an object store only.
        if not explicit and not source and not issue and commit:
            for path in repos:
                if path not in heads:
                    heads[path] = _sg_git(path, 'rev-parse', '--verify', 'HEAD^{commit}')
                if heads[path] != commit:
                    continue
                match, _ = resolve(path)
                if (match and match['commit'] == commit and match['dirty'] is False and not match['links']['external']
                        and inspect_source(path, commit)[0]):
                    source, benchmark = match, match['benchmark']
                    choice = python, packages_found, source, benchmark, issue
                    break
        if source and version:
            packages_found['sglang'] = version
        elif len(records) > 1:
            packages_found.pop('sglang', None)
            if not source:
                benchmark = ''
                choice = python, packages_found, source, benchmark, issue
        inventory['choices'][python] = choice
        problems, versions = [], {}
        try:
            versions = _site_python(dict(python=python), blocked, problems)
        except _Problem as exc:
            problems.append(str(exc))
        except (OSError, ValueError, RuntimeError):
            problems.append('无法确认 Python 版本，请检查 pyvenv.cfg 或 Conda 的 Python 安装记录。')
        python_version = versions.get('python', '')
        if not python_version:
            folder = _site_packages(python, Path(os.path.realpath(python)))
            if folder:
                python_version = folder.parent.name.removeprefix('python')
        source_path, actual = (source['root'], source['commit']) if source else ('', '')
        clean = False
        if (source and re.fullmatch('[a-f0-9]{40}', actual) and source['dirty'] is False
                and not source['links']['external'] and Path(source['pythonPath']) == Path(source_path) / 'python'):
            clean, project, error = inspect_source(source_path, actual)
            if error:
                problems.append(error)
            if not clean and not error:
                problems.append('请使用无暂存、未跟踪文件、未完成合并或工作树改动的 SGLang 检出。')
            if project and versions:
                problems.extend(_site_conflicts(project, versions))
        else:
            if versions and commit:
                problems.extend(_environment_profile_conflicts(commit, versions))
            problems.append('请检查系统 Git，并使用有完整提交记录的干净 SGLang 源码。')
        compatible = clean and not problems and not (commit and actual != commit)
        exact = bool(clean and actual == commit)
        if records and not version:
            problems.append('无法确认虚拟环境中的 SGLang 版本，请检查安装和版本元数据。')
        elif version and not commit:
            problems.append('无法从安装记录或本地 Git 仓库确认对应提交，请手动指定源码。')
        elif commit and actual and commit != actual:
            problems.append(f'已安装的 SGLang 对应提交 {commit[:12]}，当前源码为 {actual[:12]}。')
        row = dict(python=python, pythonVersion=python_version, version=version, commit=commit,
                   sourcePath=source_path, sourceCommit=actual, compatible=compatible, exact=exact, repo=repo,
                   issues=list(dict.fromkeys(problems)), recommended=False,
                   versions={k: v for k, v in versions.items() if v and k != 'python'})
        torch = packages_found.get('torch', '')
        rank = (compatible, exact and compatible, bool(torch and '+cpu' not in torch), bool(benchmark),
                bool(commit), bool(version or source or issue), -len(row['issues']))
        ranked.append((rank, row))
    ranked.sort(key=lambda item: item[0], reverse=True)
    if ranked:
        ranked[0][1]['recommended'] = True
    return [row for _, row in ranked]
