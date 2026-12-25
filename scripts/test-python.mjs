import { execFileSync } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const platform = `${process.platform}-${process.arch}`
const windows = process.platform === 'win32'
const folder = await mkdtemp(join(tmpdir(), 'paa test-'))
try {
  execFileSync('tar', ['-xzf', `dist/${platform}.tar.gz`, '-C', folder])
  const python = join(folder, windows ? 'python.exe' : 'bin/python3.12')
  // The deployment, GPU discovery and runner tests exercise Linux system calls.
  execFileSync(python, ['-I', '-X', 'utf8', '-B', '-m', 'unittest', 'discover', '-s', 'test',
    '-p', windows ? 'images_test.py' : '*_test.py'], { stdio: 'inherit' })
} finally {
  await rm(folder, { recursive: true, force: true })
}
