"""Package the embedded interpreter without the build host's installation metadata."""
import ast
import io
from pathlib import Path
import sys
import tarfile


def relocatable_config(path):
    # uv expands the install prefix when it unpacks the standalone Python distribution.
    # Resolve that prefix at import time instead, including in multi-path config values.
    assignment = ast.parse(path.read_bytes()).body[0]
    values = ast.literal_eval(assignment.value)
    prefix = values['prefix']
    if not prefix or prefix == '/':
        raise ValueError('Invalid interpreter installation prefix')
    lines = ['from sys import base_prefix as _prefix', 'build_time_vars = {']
    for key, value in values.items():
        expression = ' + _prefix + '.join(map(repr, value.split(prefix))) if isinstance(value, str) else repr(value)
        lines.append(f'    {key!r}: {expression},')
    return ('\n'.join(lines) + '\n}\n').encode()


def build(output, prefix, deps, site, *files):
    def portable(entry):
        name = Path(entry.name)
        # The standalone macOS executable is statically linked. Its optional embedding
        # library has an absolute install name. Console wrappers target the build venv.
        if (entry.name in (f'{site}/bin', f'{site}/Scripts', 'lib/libpython3.12.dylib')
                or name.name in ('__pycache__', 'pip') or name.match('pip-*.dist-info')
                or name.suffix in ('.pyc', '.a')):
            return None
        entry.uid = entry.gid = entry.mtime = 0
        entry.uname = entry.gname = ''
        if entry.isfile() and name.match('lib/python3.12/_sysconfigdata_*.py'):
            content = relocatable_config(Path(prefix) / name)
            entry.size = len(content)
            archive.addfile(entry, io.BytesIO(content))
            return None
        return entry

    with tarfile.open(output, 'x:gz', compresslevel=6) as archive:
        for name in files:
            archive.add(Path(prefix) / name, arcname=name, filter=portable)
        archive.add(Path(deps) / site, arcname=site, filter=portable)


if __name__ == '__main__':
    build(*sys.argv[1:])
