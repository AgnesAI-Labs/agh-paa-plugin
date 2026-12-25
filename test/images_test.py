"""Inspect the shipped interpreters even for hosts other than the build machine."""
import re
import struct
import tarfile
import unittest
from pathlib import Path, PureWindowsPath

DIST = Path(__file__).resolve().parents[1] / 'dist'


class ImageTest(unittest.TestCase):
    def test_only_public_knowledge_ships_with_the_engine(self):
        with tarfile.open(DIST / 'engine.tar.gz') as image:
            files = {m.name.removeprefix('./') for m in image if not m.isdir()}
            public = 'drivers/knowledge/'
            snapshot = 'kb/network/lxe-inference-optimization/'
            self.assertEqual({path[len(public):] for path in files if path.startswith(public)},
                             {'lookup.py', 'kb_network.py', 'kb/network/sources.json',
                              snapshot + 'catalog.jsonl', snapshot + 'meta.json'})
            for driver in ('source-override-code', 'source-override-code-all-metrics'):
                root = f'drivers/{driver}/kb/'
                self.assertIn(root + 'tools/kb_validate.py', files)
                for path in files:
                    if path.startswith(root):
                        self.assertIn(path[len(root):].split('/')[0], {
                            'tools', 'schema', 'template', 'vocab.json', 'SPEC.md', 'METHOD_SPEC.md', 'CLOSED_SPEC.md'
                        }, path)
            for path in ('./.git/HEAD', './.git/shallow'):
                self.assertEqual(image.extractfile(path).read(), b'32b537b317f2ecea651f7da276f706aa6b789033\n')
            self.assertNotIn(b'[remote ', image.extractfile('./.git/config').read())
            self.assertFalse(any(p.startswith(('data/', '.git/logs/', '.git/refs/')) for p in files))

    def test_unix_interpreters(self):
        for platform, magic, offset, machine in [('darwin-arm64', b'\xcf\xfa\xed\xfe', 4, b'\x0c\0\0\x01'),
                                                 ('linux-x64', b'\x7fELF', 18, b'\x3e\0')]:
            with self.subTest(platform=platform), tarfile.open(DIST / f'{platform}.tar.gz') as image:
                info = image.getmember('bin/python3.12')
                self.assertTrue(info.mode & 0o111)
                header = image.extractfile(info).read(32)
                self.assertEqual(header[:4], magic)
                self.assertEqual(header[offset:offset + len(machine)], machine)
                image.getmember('lib/python3.12/site-packages/fastapi/__init__.py')

    def test_windows_installation_without_symlink_privileges(self):
        for platform in ('engine', 'win32-x64'):
            files = set()
            with tarfile.open(DIST / f'{platform}.tar.gz', 'r|gz') as image:
                for entry in image:
                    name = entry.name.removeprefix('./')
                    path = PureWindowsPath(name)
                    self.assertFalse(path.anchor or '..' in path.parts or re.search(r'[<>:"\\|?*]', name), name)
                    self.assertFalse(any(part.endswith((' ', '.')) or PureWindowsPath(part).is_reserved()
                                         for part in path.parts), name)
                    if entry.isdir():
                        continue
                    self.assertTrue(entry.isfile(), name)
                    key = name.casefold()
                    self.assertNotIn(key, files)
                    files.add(key)
                    if platform != 'win32-x64':
                        continue
                    self.assertNotIn('.so', path.suffixes)
                    if key.endswith(('.pyd', '.dll', '.exe')):
                        header = image.extractfile(entry).read(4096)
                        self.assertEqual(header[:2], b'MZ', name)
                        pe = struct.unpack_from('<I', header, 60)[0]
                        self.assertEqual(header[pe:pe + 6], b'PE\0\0\x64\x86', name)
        for file in ['python.exe', 'python3.dll', 'python312.dll', 'vcruntime140.dll', 'vcruntime140_1.dll',
                     'dlls/_sqlite3.pyd', 'dlls/sqlite3.dll', 'dlls/_ssl.pyd', 'dlls/_socket.pyd',
                     'lib/encodings/utf_8.py', 'lib/site-packages/fastapi/__init__.py', 'lib/site-packages/uvicorn/__init__.py']:
            self.assertIn(file, files, file)
        for module in ('pydantic_core/_pydantic_core', 'psutil/_psutil_windows', 'httptools/parser/parser'):
            self.assertTrue(any(name.startswith(f'lib/site-packages/{module}.') and name.endswith('.pyd')
                                for name in files), module)
