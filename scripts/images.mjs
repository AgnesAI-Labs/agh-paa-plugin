import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const source = resolve(root, '../paa_api')
const revision = 'e7f7504bc054f432584f0eb54d95e84194bc95f3'
const python = '3.12.16'
const unix = { executable: 'bin/python3.12', site: 'lib/python3.12/site-packages',
  files: ['bin/python', 'bin/python3', 'bin/python3.12', 'lib'] }
const targets = {
  'darwin-arm64': { ...unix, build: 'macos-aarch64-none', platform: 'aarch64-apple-darwin' },
  'linux-x64': { ...unix, build: 'linux-x86_64-gnu', platform: 'x86_64-unknown-linux-gnu' },
  'win32-x64': {
    build: 'windows-x86_64-none', platform: 'x86_64-pc-windows-msvc',
    executable: 'python.exe', site: 'Lib/site-packages',
    files: ['python.exe', 'python3.dll', 'python312.dll', 'vcruntime140.dll', 'vcruntime140_1.dll', 'DLLs', 'Lib', 'LICENSE.txt'],
  },
}
const dist = join(root, 'dist')
const tools = join(root, '.tools')
const uv = existsSync(join(tools, 'bin/uv')) ? join(tools, 'bin/uv') : 'uv'
const lock = join(root, 'scripts/requirements.lock')

function archive(path, args) {
  execFileSync('tar', ['-czf', path, '--exclude=__pycache__', ...args], {
    env: { ...process.env, COPYFILE_DISABLE: '1' },
  })
}

// Recreate just the reviewed tree and its commit. Never package the developer checkout,
// its remotes, untracked files, credentials, databases, logs or earlier history.
async function engine(stage, path) {
  const dir = join(stage, 'engine')
  const git = (cwd, args, input) => execFileSync('git', ['-C', cwd, ...args], { input })
  git(stage, ['init', '-q', '--template=', dir])
  const objects = git(source, ['rev-list', '--objects', '--no-object-names', '-1', revision])
  git(source, ['pack-objects', join(dir, '.git/objects/pack/pack')], objects)
  await writeFile(join(dir, '.git/shallow'), revision + '\n')
  await writeFile(join(dir, '.git/HEAD'), revision + '\n')
  git(dir, ['read-tree', revision])
  git(dir, ['checkout-index', '--all'])
  archive(path, ['-C', dir, '.'])
}

// Derive the read-only UI projection from the exact bytes shipped to the GPU host.
function publicCatalog() {
  const source = 'lxe-inference-optimization'
  const path = `./drivers/knowledge/kb/network/${source}/catalog.jsonl`
  const bytes = execFileSync('tar', ['-xOzf', join(dist, 'engine.tar.gz'), path], { maxBuffer: 4 * 1024 * 1024 })
  if (createHash('sha256').update(bytes).digest('hex') !== '6d1bad95395f9d5ab66ad96293d7bf36061d3a223bb23ca2352e0c6e1c014320') {
    throw Error('Unexpected public catalog snapshot')
  }
  const items = bytes.toString().trimEnd().split('\n').map(line => {
    const { network_id: id, name: title, category, summary } = JSON.parse(line)
    return { id, title, category, summary }
  })
  return { source, license: 'CC0-1.0', items }
}

async function interpreter(stage, path, { build, platform, site, files }) {
  const spec = `cpython-${python}-${build}`
  const installs = join(tools, 'cpython')
  const prefix = join(installs, spec)
  const deps = join(stage, platform)
  const run = args => execFileSync(uv, args, { cwd: root, stdio: 'inherit' })
  run(['python', 'install', '--no-bin', '--install-dir', installs, spec])
  run(['pip', 'install', '--target', join(deps, site), '--python-version', python, '--python-platform', platform,
    '--only-binary', ':all:', '--require-hashes', '--link-mode', 'copy', '-r', lock])
  archive(path, ['--exclude=pip', '--exclude=pip-*.dist-info', '--exclude=*.pyc', '--exclude=*.a',
    '-C', prefix, ...files, '-C', deps, site])
}

export async function images() {
  await mkdir(dist, { recursive: true })
  const stage = await mkdtemp(join(dist, '.build-'))
  try {
    const inputs = createHash('sha256').update(await readFile(import.meta.filename)).update(await readFile(lock)).digest('hex')
    const manifest = {}
    for (const name of ['engine', ...Object.keys(targets)]) {
      const file = `${name}.tar.gz`
      const path = join(dist, file)
      const stamp = join(dist, `${name}.build`)
      if (!existsSync(path) || !existsSync(stamp) || await readFile(stamp, 'utf8') !== inputs) {
        const temp = join(stage, file)
        if (name === 'engine') await engine(stage, temp)
        else await interpreter(stage, temp, targets[name])
        await rename(temp, path)
        await writeFile(stamp, inputs)
      }
      const digest = createHash('sha256')
      for await (const chunk of createReadStream(path)) digest.update(chunk)
      manifest[name] = { file, sha256: digest.digest('hex') }
      if (targets[name]) manifest[name].executable = targets[name].executable
    }
    return { manifest, catalog: publicCatalog() }
  } finally {
    await rm(stage, { recursive: true, force: true })
  }
}
