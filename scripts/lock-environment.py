"""Refresh the inference lock with Python 3.12, packaging 26.4 and uv 0.14.0."""
from itertools import chain
import json
import os
from pathlib import Path
import subprocess
import tomllib
from urllib.parse import urlsplit

from packaging.tags import compatible_tags, cpython_tags
from packaging.utils import parse_wheel_filename


ROOT = Path(__file__).resolve().parents[1]
NVIDIA = 'https://pypi.nvidia.com/cuda-tile/'
# PyPI's cuda-tile 1.6.0rc5 sdist just redirects to NVIDIA. Its wheel index
# publishes SHA-256 but not size, so pin the corresponding HEAD Content-Length.
TILE_SHA256 = 'b74c20348210d2182cd998a0ecb60c518989a79b28592d72eb8294b38ddb93d7'
TILE_BYTES = 353300


def resolve():
    uv = ROOT / '.tools/bin/uv'
    lock = subprocess.check_output([
        uv if uv.exists() else 'uv', 'pip', 'compile', '--no-config', '--no-python-downloads',
        '--python-version', '3.12.16', '--python-platform', 'x86_64-manylinux_2_34',
        '--only-binary', ':all:', '--exclude-newer', '2026-12-28T00:00:00Z',
        '--default-index', 'https://pypi.org/simple', '--find-links', NVIDIA,
        '--format', 'pylock.toml', '-',
    ], input='sglang==0.5.22\nninja\n', text=True,
       env={k: v for k, v in os.environ.items() if not k.startswith('UV_')})
    return tomllib.loads(lock)['packages']


def wheel_rank():
    # uv emits all compatible wheels. Match pip's native/ABI3/pure preference
    # for the Linux target, not the machine refreshing the lock.
    platforms = [f'manylinux_2_{minor}_x86_64' for minor in range(34, 4, -1)]
    platforms.extend(['manylinux2014_x86_64', 'manylinux2010_x86_64', 'manylinux1_x86_64', 'linux_x86_64'])
    tags = chain(cpython_tags((3, 12), ['cp312'], platforms), compatible_tags((3, 12), 'cp312', platforms))
    return {tag: i for i, tag in enumerate(tags)}


def select(package, rank):
    name, version = package['name'], package['version']

    def preference(wheel):
        filename = wheel['url'].rsplit('/', 1)[1]
        tags = parse_wheel_filename(filename)[3]
        return min(rank[tag] for tag in tags if tag in rank)

    wheel = min(package['wheels'], key=preference)
    url, sha256 = wheel['url'], wheel['hashes']['sha256']
    filename = url.rsplit('/', 1)[1]
    if name == 'cuda-tile':
        if sha256 != TILE_SHA256 or urlsplit(url).hostname not in ('pypi.nvidia.com', 'pypi.nvidia.cn'):
            raise ValueError(f'Unexpected NVIDIA artifact: {url}')
        url, size = NVIDIA + filename, TILE_BYTES
    else:
        if not url.startswith('https://files.pythonhosted.org/packages/'):
            raise ValueError(f'Unexpected PyPI artifact: {url}')
        size = wheel['size']
    return dict(name=name, version=version, file=filename, sha256=sha256, bytes=size, url=url)


if __name__ == '__main__':
    rank = wheel_rank()
    wheels = [select(package, rank) for package in resolve()]
    (ROOT / 'src/environment-wheels.json').write_text(json.dumps(wheels, indent=2) + '\n', encoding='utf-8')
    print(f"{len(wheels)} wheels, {sum(w['bytes'] for w in wheels)} bytes")
