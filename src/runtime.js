import { execFile, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { lstat, mkdir, mkdtemp, rename, rm, symlink } from 'node:fs/promises'
import { delimiter, dirname, join, toNamespacedPath } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import launcher from './serve.py'
import history from './history.py'
import hostBusy from './host_busy.py'
import windowsDelete from './windows-delete.py'
import { windows, system32, systemTool, toolEnv } from './host.js'
import { hostRevision, installReviewBridge, workerName } from './opencode-host.js'
import { binaryPath } from './opencode-install.js'
import { agentRevision, installAgent } from './agh-host.js'
import { inferenceRevision, installInference } from './inference-host.js'
import { openChannel } from './agh-channel.js'

const unpack = promisify(execFile)
const images = PAA_IMAGES
export const engineImage = images.engine
const platform = `${process.platform}-${process.arch}`
const privateDir = { recursive: true, mode: 0o700 }

async function installed(target) {
  try {
    return (await lstat(target)).isDirectory()
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
    return false
  }
}

async function install(root, image, data, signal, adapter) {
  // Leave room for the engine's own hashed lock names under nested Windows profiles.
  const hash = data ? createHash('sha256').update(image.sha256).update(inferenceRevision)
    .update(adapter?.revision ?? '').digest('hex') : image.sha256
  const target = join(root, windows ? hash.slice(0, 32) : hash)
  if (await installed(target)) return target
  const archive = fileURLToPath(new URL(image.file, import.meta.url))
  const digest = createHash('sha256')
  for await (const bytes of createReadStream(archive, { signal })) digest.update(bytes)
  if (digest.digest('hex') !== image.sha256) throw Error('PAA_IMAGE_INTEGRITY')
  await mkdir(root, privateDir)
  const tmp = await mkdtemp(join(root, '.install-'))
  try {
    const tar = systemTool('tar.exe', '/usr/bin/tar')
    await unpack(tar, ['-xzf', toNamespacedPath(archive)], {
      cwd: toNamespacedPath(tmp), signal, env: toolEnv(), windowsHide: true,
    })
    if (data) {
      await installInference(tmp, adapter?.install === installAgent)
      if (adapter) await adapter.install(tmp)
      await symlink(data, join(tmp, 'data'), windows ? 'junction' : 'dir')
    }
    // Multiple active generations may prepare the same immutable image concurrently.
    try {
      await rename(tmp, target)
    } catch (error) {
      // MoveFileEx can report access denied when another install won the race.
      const conflict = error.code === 'ENOTEMPTY' || error.code === 'EEXIST' ||
        (windows && (error.code === 'EPERM' || error.code === 'EACCES'))
      if (!conflict || !await installed(target)) throw error
    }
    return target
  } finally {
    await rm(tmp, { recursive: true, force: true })
  }
}

async function prepare({ root, state, env: overrides, review, managed, archive }, signal) {
  const image = images[platform]
  if (!image) throw Error('PAA_UNSUPPORTED_PLATFORM')
  if (windows && !system32) throw Error('PAA_WINDOWS_ROOT_INVALID')
  const data = join(state, 'data')
  await mkdir(data, privateDir)
  // Node sorts and deduplicates Windows env keys case-insensitively at spawn time.
  const env = windows
    ? Object.fromEntries(Object.entries(process.env).map(([key, value]) => [key.toUpperCase(), value]))
    : { ...process.env }
  Object.assign(env, overrides, { PYTHONDONTWRITEBYTECODE: '1', PYTHONNOUSERSITE: '1', PYTHONUTF8: '1' })
  delete env.PYTHONHOME
  delete env.PYTHONPATH
  env.PAA_ARCHIVE = archive ? '1' : '0'
  delete env.VIRTUAL_ENV
  delete env.PERF_AGENT_KB
  for (const name of Object.keys(env)) if (name.startsWith('PAA_AGH_')) delete env[name]
  if (windows && !env.PAA_SSH_TARGET) {
    // With no Linux target the host only serves local archives, not GPU jobs.
    delete env.PAA_SITE_CONFIG
    delete env.PAA_DRIVER
    delete env.PAA_RUN_DIR
  }
  if (!env.PAA_SSH_TARGET && !env.PAA_RUNS_ROOT) {
    env.PAA_RUNS_ROOT = toNamespacedPath(join(state, 'runs'))
    await mkdir(env.PAA_RUNS_ROOT, privateDir)
  }
  const runtime = await install(join(root, windows ? 'py' : 'python'), image, null, signal)
  const adapter = managed ? { revision: agentRevision, install: installAgent }
    : review ? { revision: hostRevision, install: installReviewBridge } : null
  const cwd = await install(join(state, windows ? 'e' : 'engine'), images.engine, data, signal, adapter)
  if (adapter) {
    // The managed key is never in Python's environment, including its SSH children.
    delete env.DEEPSEEK_API_KEY
    delete env.NODE_OPTIONS
    delete env.NODE_PATH
    for (const name of Object.keys(env)) if (name.startsWith('OPENCODE_')) delete env[name]
  }
  if (managed) {
    delete env.PAA_OPENCODE_BIN
    env.PAA_AUTO_DEVELOP = '0'
    env.PAA_AGH_BINDING = managed.binding
    if (managed.previousBinding) env.PAA_AGH_PREVIOUS_BINDING = managed.previousBinding
    env.PAA_AGH_PYTHON = managed.interpreter
  } else if (review) {
    Object.assign(env, { PAA_OPENCODE_BIN: binaryPath(review.state), PAA_REVIEW_NODE: process.execPath,
      PAA_REVIEW_STATE: review.state, PAA_REVIEW_ID: review.id, PAA_REVIEW_WORKER: join(cwd, workerName) })
  }
  const python = join(runtime, image.executable)
  const paths = [dirname(python)]
  if (windows) paths.push(join(system32, 'OpenSSH'), system32)
  if (env.PATH) paths.push(env.PATH)
  else if (!windows) paths.push('/usr/bin:/bin')
  env.PATH = paths.join(delimiter)
  return { python: toNamespacedPath(python), cwd: toNamespacedPath(cwd), env }
}

// A fresh plugin generation may have no running engine. Starting the API just
// to check for work could mark queued tasks failed during store.init().
export async function storedBusy(root, state, signal) {
  const database = join(state, 'data', 'tasks.db')
  try {
    await lstat(database)
  } catch (error) {
    if (error.code === 'ENOENT') return false
    throw error
  }
  const image = images[platform]
  const python = await install(join(root, windows ? 'py' : 'python'), image, null, signal)
  const script = `${hostBusy}
import sqlite3, sys
from pathlib import Path
database = Path(sys.argv[1])
db = sqlite3.connect(database.as_uri() + '?mode=ro', uri=True)
print(int(host_busy(database, db)))`
  const { stdout } = await unpack(toNamespacedPath(join(python, image.executable)),
    ['-I', '-B', '-S', '-X', 'utf8', '-c', script, database], { signal, windowsHide: true, timeout: 8000 })
  if (!/^[01]$/.test(stdout.trim())) throw Error('PAA_BUSY_UNKNOWN')
  return stdout.trim() === '1'
}

// A profile service owns one lazy engine, not one process per browser tab/request.
export function createRuntime(options) {
  const lifetime = new AbortController()
  let current

  async function boot(instance) {
    const signal = AbortSignal.any([lifetime.signal, AbortSignal.timeout(20000)])
    const { python, cwd, env } = await prepare(options, signal)
    signal.throwIfAborted()
    if (windows && env.PAA_SSH_TARGET) {
      // Inherited configuration bypasses the settings form. Only the SSH key is local.
      for (const key of ['PAA_DRIVER', 'PAA_SITE_CONFIG', 'PAA_RUN_DIR', 'PAA_RUNS_ROOT']) {
        const path = env[key]
        if (path && (!path.startsWith('/') || path.includes('\\'))) throw Error('PAA_INVALID_SITE')
      }
    }
    const command = windows && !env.PAA_SSH_TARGET
      ? launcher.replace('__WINDOWS_DELETE__', () => JSON.stringify(windowsDelete))
      : launcher
    const channel = options.managed && await openChannel(options.managed, lifetime.signal)
    if (channel) Object.assign(env, channel.env)
    let child
    try {
      lifetime.signal.throwIfAborted()
      child = spawn(python, ['-I', '-B', '-X', 'utf8', '-c', `${hostBusy}\n${history}\n${command}`], {
        cwd, env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'],
      })
    } catch (error) {
      channel?.close()
      throw error
    }
    instance.child = child
    child.stderr.resume()
    instance.stopped = new Promise(resolve => {
      child.once('close', () => {
        channel?.close()
        if (current === instance) current = undefined
        resolve()
      })
    })
    const ready = child.stdout
    const cancel = () => ready.destroy(signal.reason)
    signal.addEventListener('abort', cancel, { once: true })
    child.once('error', error => ready.destroy(error))
    try {
      let text = ''
      for await (const chunk of ready) {
        if (text.length + chunk.length > 1024) throw Error('PAA_HANDSHAKE_INVALID')
        text += chunk
      }
      // JSON.parse errors can quote the input, including part of the bearer token.
      let handshake
      try { handshake = JSON.parse(text) } catch { throw Error('PAA_HANDSHAKE_INVALID') }
      const { port, token } = handshake ?? {}
      if (!Number.isInteger(port) || port < 1 || port > 65535 || typeof token !== 'string' || !/^[0-9a-f]{64}$/.test(token)) {
        throw Error('PAA_HANDSHAKE_INVALID')
      }
      return { origin: `http://127.0.0.1:${port}`, token }
    } catch (error) {
      child.kill('SIGKILL')
      await instance.stopped
      throw error
    } finally {
      signal.removeEventListener('abort', cancel)
    }
  }

  return {
    async busy(signal) {
      if (!current?.child) return storedBusy(options.root, options.state, signal)
      const { origin, token } = await current.ready
      const response = await fetch(origin + '/internal/busy', {
        headers: { Authorization: `Bearer ${token}` }, signal, redirect: 'error',
      })
      if (!response.ok) throw Error('PAA_BUSY_UNKNOWN')
      return (await response.json()).busy
    },
    async request(path, init) {
      lifetime.signal.throwIfAborted()
      if (!images[platform]) throw Error('PAA_UNSUPPORTED_PLATFORM')
      if (!current) {
        const instance = {}
        current = instance
        instance.ready = boot(instance).catch(error => {
          if (current === instance) current = undefined
          throw Error('PAA_START_FAILED', { cause: error })
        })
      }
      const { origin, token } = await current.ready
      lifetime.signal.throwIfAborted()
      init.signal.throwIfAborted()
      init.headers.Authorization = `Bearer ${token}`
      return fetch(origin + path, init)
    },
    async close() {
      if (lifetime.signal.aborted) return
      const instance = current
      lifetime.abort()
      if (!instance) return
      await instance.ready.catch(() => {}) // A failed startup has already stopped its child.
      if (!instance.child || current !== instance) return
      instance.child.stdin.end()
      const force = setTimeout(() => instance.child.kill('SIGKILL'), 6000)
      try {
        await instance.stopped
      } finally {
        clearTimeout(force)
      }
    },
  }
}
