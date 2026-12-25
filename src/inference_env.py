# This code also travels inside the engine's standalone Linux stage launcher.
_SYSTEM_PATH = '/usr/bin:/bin:/usr/local/nvidia/bin:/usr/local/cuda/bin:/usr/local/bin'


def _inference_path(python, inherited=''):
    from pathlib import Path
    # A venv interpreter usually links to the system Python. Keep its lexical bin.
    executable = Path(python)
    if not executable.is_absolute() or any(c in str(executable) for c in ':\0\r\n'):
        raise ValueError('请检查推理 Python 的绝对路径，不能包含冒号或换行。')
    paths = [str(executable.parent), *_SYSTEM_PATH.split(':')]
    # Keep extra SSH tool directories, never the working directory of a candidate.
    paths.extend(p for p in inherited.split(':') if p.startswith('/'))
    return ':'.join(dict.fromkeys(paths))
