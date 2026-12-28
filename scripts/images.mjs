import { execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { createReadStream, existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { downloadRuntime, RuntimeIntegrityError, verifyArchive } from '../src/runtime-download.js'

const root = fileURLToPath(new URL('../', import.meta.url))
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
const lockPath = join(root, 'runtime-lock.json')
const digestPattern = /^[a-f0-9]{64}$/

function releaseNumber(version) {
  const match = typeof version === 'string' && /^runtime-v([1-9]\d*)$/.exec(version)
  if (!match || !Number.isSafeInteger(Number(match[1]))) throw Error('Expected runtime-vN with a positive integer N')
  return Number(match[1])
}

export async function runtimeImages() {
  const lock = JSON.parse(await readFile(lockPath, 'utf8'))
  releaseNumber(lock.version)
  if (lock.python !== python || Object.keys(lock.images).length !== Object.keys(targets).length) {
    throw Error('Unexpected Python version or platform list in runtime-lock.json')
  }
  const images = {}
  for (const [name, target] of Object.entries(targets)) {
    const image = lock.images[name]
    if (image?.file !== `${name}.tar.gz` || image.executable !== target.executable ||
        !Number.isSafeInteger(image.bytes) || image.bytes <= 0 ||
        typeof image.sha256 !== 'string' || !digestPattern.test(image.sha256) ||
        typeof image.executableSha256 !== 'string' || !digestPattern.test(image.executableSha256)) {
      throw Error(`Invalid ${name} pin in runtime-lock.json`)
    }
    images[name] = { ...image, version: lock.version, python: lock.python }
  }
  return images
}

async function digest(stream) {
  const hash = createHash('sha256')
  let bytes = 0
  for await (const chunk of stream) {
    bytes += chunk.length
    hash.update(chunk)
  }
  return { bytes, sha256: hash.digest('hex') }
}

async function checksums(stage, images) {
  const lines = Object.values(images).map(({ sha256, file }) => `${sha256}  ${file}\n`)
  await writeFile(join(stage, 'SHA256SUMS'), lines.join(''))
  await rename(join(stage, 'SHA256SUMS'), join(dist, 'SHA256SUMS'))
}

async function provision(stage, image) {
  const path = join(dist, image.file)
  try {
    await verifyArchive(path, image)
    return
  } catch (error) {
    if (error.code !== 'ENOENT' && !(error instanceof RuntimeIntegrityError)) throw error
  }
  const temp = join(stage, image.file)
  await downloadRuntime(image, temp, AbortSignal.timeout(10 * 60_000))
  await rename(temp, path)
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

export async function images({ market }) {
  const runtimes = await runtimeImages()
  await mkdir(dist, { recursive: true })
  const stage = await mkdtemp(join(dist, '.build-'))
  try {
    const file = 'engine.tar.gz'
    const path = join(stage, file)
    execFileSync('python3', ['-I', '-B', join(root, 'scripts/engine.py'), path], { stdio: 'inherit' })
    const { sha256 } = await digest(createReadStream(path))
    await rename(path, join(dist, file))
    if (!market) {
      for (const image of Object.values(runtimes)) await provision(stage, image)
      await checksums(stage, runtimes)
    }
    return { manifest: { engine: { file, sha256 }, ...runtimes }, catalog: publicCatalog() }
  } finally {
    await rm(stage, { recursive: true, force: true })
  }
}

// Only a new release may invoke uv: rebuilding a published archive can change its bytes.
function interpreter(stage, path, { build, platform, site, files }) {
  const tools = join(root, '.tools')
  const uv = existsSync(join(tools, 'bin/uv')) ? join(tools, 'bin/uv') : 'uv'
  const lock = join(root, 'scripts/requirements.lock')
  const runtimeArchive = join(root, 'scripts/runtime.py')
  const spec = `cpython-${python}-${build}`
  const installs = join(tools, 'cpython')
  const prefix = join(installs, spec)
  const deps = join(stage, platform)
  const run = args => execFileSync(uv, args, { cwd: root, stdio: 'inherit' })
  run(['python', 'install', '--no-bin', '--install-dir', installs, spec])
  run(['pip', 'install', '--target', join(deps, site), '--python-version', python, '--python-platform', platform,
    '--only-binary', ':all:', '--require-hashes', '--link-mode', 'copy', '-r', lock])
  execFileSync('python3', ['-I', '-B', runtimeArchive, path, prefix, deps, site, ...files], { stdio: 'inherit' })
}

async function executableDigest(path, executable) {
  const tar = spawn('tar', ['-xOzf', path, executable], { stdio: ['ignore', 'pipe', 'inherit'] })
  const [[code], result] = await Promise.all([once(tar, 'close'), digest(tar.stdout)])
  if (code !== 0 || !result.bytes) throw Error(`Unable to read ${executable} from ${path}`)
  return result.sha256
}

async function release(version) {
  const number = releaseNumber(version)
  await mkdir(dist, { recursive: true })
  // Reserve the staging directory exclusively so two maintainers cannot refresh the same pins.
  const stage = join(dist, '.runtime-release')
  await mkdir(stage)
  try {
    const current = JSON.parse(await readFile(lockPath, 'utf8'))
    if (number <= releaseNumber(current.version)) throw Error(`Choose a runtime version newer than ${current.version}`)
    const images = {}
    for (const [name, target] of Object.entries(targets)) {
      const file = `${name}.tar.gz`
      const path = join(stage, file)
      interpreter(stage, path, target)
      const { executable } = target
      images[name] = { file, ...await digest(createReadStream(path)), executable,
        executableSha256: await executableDigest(path, executable) }
    }
    const next = join(stage, 'runtime-lock.json')
    await writeFile(next, JSON.stringify({ version, python, images }, null, 2) + '\n')
    for (const { file } of Object.values(images)) await rename(join(stage, file), join(dist, file))
    await checksums(stage, images)
    await rename(next, lockPath)
  } finally {
    await rm(stage, { recursive: true, force: true })
  }
}

if (import.meta.main) {
  if (process.argv.length !== 4 || process.argv[2] !== '--release') {
    throw Error('Usage: node scripts/images.mjs --release runtime-vN')
  }
  await release(process.argv[3])
}
