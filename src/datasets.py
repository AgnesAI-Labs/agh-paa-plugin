"""Private, content-addressed data shared by tuning and the fixed L3 protocol."""
import base64
import contextlib
import fcntl
import hashlib
import json
import os
import re
import shutil
import stat
import uuid


_DATASET_GSM = '411884fa11679ddb90848820a469c78a73c82b8eb8a401559ca31f6a6df748b7'
_DATASET_PLAN = '01119cf3d2155241e05e038084f75f81d87d2359f93fd72bc5958c04ae57f6ee'
_DATASET_RAW = 4 * 1024 * 1024
_DATASET_CANONICAL = 8 * 1024 * 1024
_DATASET_MISSING = '服务器尚未同步此数据集，请先同步到当前工作区。'
_DATASET_CHANGED = '服务器数据集的内容、文件或权限已变化，请检查工作区；不会覆盖已有副本。'


def _dataset_id(value):
    if not isinstance(value, str) or not re.fullmatch('[0-9a-f]{64}', value):
        raise _Problem('数据集编号无效。')
    return value


def _dataset_text(value):
    return isinstance(value, str) and '\0' not in value and re.search(r'[^\s\ufeff]', value)


def _dataset_row(row):
    if not isinstance(row, dict) or len(row) != 1:
        return False
    if 'prompt' in row:
        return _dataset_text(row['prompt'])
    messages = row.get('messages')
    return (isinstance(messages, list) and messages
            and all(isinstance(m, dict) and tuple(m) == ('role', 'content')
                    and m['role'] in ('user', 'assistant', 'system') and _dataset_text(m['content'])
                    for m in messages)
            and messages[-1]['role'] == 'user')


def _dataset_parse(ident, data, plan):
    builtin = ident == _DATASET_GSM
    if (hashlib.sha256(data).hexdigest() != ident
            or (builtin and hashlib.sha256(plan).hexdigest() != _DATASET_PLAN)):
        raise _Problem('数据集或评测协议摘要不符。')
    try:
        rows = json.loads(data.decode('utf8'))
        if builtin:
            suffix = json.loads(plan.decode('utf8'))['prompt_suffix']
            if not isinstance(rows, list) or len(rows) != 1319 or not _dataset_text(suffix):
                raise _Problem('内置 GSM8K-1319 题库或提示词协议无效。')
            return rows, suffix
        if not isinstance(rows, list) or not 1 <= len(rows) <= 10000:
            raise _Problem('业务数据集需要 1 至 10000 条样本。')
        for i, row in enumerate(rows, 1):
            if not _dataset_row(row):
                raise _Problem(f'第 {i} 条样本需要非空 prompt 或以 user 结尾的有效 messages。')
        # Match JSON.stringify; this also rejects duplicate keys and lone surrogates.
        if json.dumps(rows, ensure_ascii=False, separators=(',', ':')).encode() != data:
            raise _Problem('业务数据集不是规范的 UTF-8 JSON。')
        return rows, ''
    except _Problem:
        raise
    except (ValueError, RecursionError):
        raise _Problem('数据集 JSON 编码或格式无效。') from None


def _dataset_files(ident):
    if ident == _DATASET_GSM:
        return {'full-tasks.json': _DATASET_RAW, 'plan.json': _DATASET_RAW}
    return {'full-tasks.json': _DATASET_CANONICAL}


def _dataset_decode(value, limit):
    if not isinstance(value, str) or len(value) > 4 * ((limit + 2) // 3):
        raise _Problem('数据集编码无效或超出大小限制。')
    try:
        data = base64.b64decode(value, validate=True)
    except ValueError:
        raise _Problem('数据集编码无效。') from None
    if not 0 < len(data) <= limit:
        raise _Problem('数据集为空或超出大小限制。')
    return data


@contextlib.contextmanager
def _dataset_dir(name, parent=None):
    # Anchor all descendant opens and publication to the checked directory, not
    # to a path that can be redirected between validation and use.
    fd = os.open(name, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=parent)
    try:
        info = os.fstat(fd)
        if info.st_uid != os.geteuid() or stat.S_IMODE(info.st_mode) != 0o700:
            raise _Problem(_DATASET_CHANGED)
        yield fd
    finally:
        os.close(fd)


def _dataset_read(root, name, ident):
    files = _dataset_files(ident)
    content = {}
    with _dataset_dir(name, root) as folder:
        with os.scandir(folder) as entries:
            count = 0
            for entry in entries:
                if entry.name not in files:
                    raise _Problem(_DATASET_CHANGED)
                count += 1
            if count != len(files):
                raise _Problem(_DATASET_CHANGED)
        for filename, limit in files.items():
            fd = os.open(filename, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=folder)
            with os.fdopen(fd, 'rb') as stream:
                info = os.fstat(fd)
                if (not stat.S_ISREG(info.st_mode) or info.st_uid != os.geteuid() or info.st_nlink != 1
                        or stat.S_IMODE(info.st_mode) != 0o600 or not 0 < info.st_size <= limit):
                    raise _Problem(_DATASET_CHANGED)
                data = stream.read(info.st_size + 1)
                if len(data) != info.st_size or info.st_ctime_ns != os.fstat(fd).st_ctime_ns:
                    raise _Problem(_DATASET_CHANGED)
                content[filename] = data
    return content


def _dataset_load(root, ident):
    try:
        content = _dataset_read(root, ident, ident)
        return _dataset_parse(ident, content['full-tasks.json'], content.get('plan.json', b''))
    except FileNotFoundError:
        raise _Problem(_DATASET_MISSING) from None
    except (OSError, ValueError):
        raise _Problem(_DATASET_CHANGED) from None


def _dataset_source(workspace, ident):
    _dataset_id(ident)
    try:
        with _dataset_dir(_private(workspace)) as base, _dataset_dir('datasets', base) as root:
            return _dataset_load(root, ident)
    except FileNotFoundError:
        raise _Problem(_DATASET_MISSING) from None
    except (OSError, RuntimeError):
        raise _Problem(_DATASET_CHANGED) from None


def dataset_rows(workspace, dataset_id, limit):
    if type(limit) is not int or not 1 <= limit <= 10000:
        raise _Problem('样本数必须是 1 至 10000 的整数。')
    rows, suffix = _dataset_source(workspace, dataset_id)
    if limit > len(rows):
        raise _Problem('样本数超过数据集条数。')
    del rows[limit:]
    if dataset_id == _DATASET_GSM:
        return [{'prompt': row['question'] + suffix} for row in rows]
    return rows


def _dataset_publish(root, ident, content):
    # Serialize publishers. Readers only ever see a complete immutable directory.
    fcntl.flock(root, fcntl.LOCK_EX)
    try:
        os.stat(ident, dir_fd=root, follow_symlinks=False)
    except FileNotFoundError:
        stage = '.stage-' + uuid.uuid4().hex
        os.mkdir(stage, 0o700, dir_fd=root)
        with contextlib.ExitStack() as cleanup:
            cleanup.callback(shutil.rmtree, stage, dir_fd=root)
            with _dataset_dir(stage, root) as folder:
                for name, data in content.items():
                    fd = os.open(name, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600, dir_fd=folder)
                    with os.fdopen(fd, 'wb') as stream:
                        stream.write(data)
            if _dataset_read(root, stage, ident) != content:
                raise _Problem(_DATASET_CHANGED)
            os.rename(stage, ident, src_dir_fd=root, dst_dir_fd=root)
            cleanup.pop_all()
        return dict(id=ident, reused=False)
    if _dataset_read(root, ident, ident) != content:
        raise _Problem(_DATASET_CHANGED)
    return dict(id=ident, reused=True)


def dataset_handle(req):
    try:
        workspace = _private(_absolute(req.get('workspace')))
        with _dataset_dir(workspace) as base:
            if req.get('action') == 'status':
                ids = req.get('ids')
                if not isinstance(ids, list):
                    raise _Problem('请指定待检查的数据集编号列表。')
                known = dict.fromkeys(_dataset_id(ident) for ident in ids)
                verified = []
                try:
                    with _dataset_dir('datasets', base) as root:
                        for ident in known:
                            try:
                                _dataset_load(root, ident)
                            except _Problem:
                                continue
                            verified.append(ident)
                except FileNotFoundError:
                    pass  # A new workspace has no copies. Status must never create it.
                return dict(ids=verified)
            if req.get('action') != 'deploy':
                raise _Problem('不支持的数据集操作。')
            ident = _dataset_id(req.get('datasetId'))
            files = _dataset_files(ident)
            data = _dataset_decode(req.get('payload'), files['full-tasks.json'])
            content = {'full-tasks.json': data}
            if ident == _DATASET_GSM:
                content['plan.json'] = _dataset_decode(req.get('plan'), files['plan.json'])
            elif req.get('plan', '') != '':
                raise _Problem('业务数据集不能指定评测协议。')
            _dataset_parse(ident, data, content.get('plan.json', b''))
            try:
                os.mkdir('datasets', 0o700, dir_fd=base)
            except FileExistsError:
                pass
            with _dataset_dir('datasets', base) as root:
                return _dataset_publish(root, ident, content)
    except (OSError, RuntimeError):
        raise _Problem('无法读取或同步服务器数据集，请检查工作区权限、已有副本和可用空间。') from None
