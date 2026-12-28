import { randomUUID, createHash } from 'node:crypto'
import { constants, createReadStream } from 'node:fs'
import { access, lstat, mkdir, mkdtemp, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { windows, extract } from './host.js'
import { downloadRuntime, RuntimeIntegrityError, verifyArchive } from './runtime-download.js'

const active = new Map()
const platform = `${process.platform}-${process.arch}`
const invalid = 'Python 运行时校验失败，未启动引擎。请重新下载或使用可信的完整离线安装包。'
const unavailable = 'Python 运行时下载失败。请检查 AGH 主机能否访问 GitHub Releases，刷新重试或安装完整离线包。'
const failed = 'Python 运行时安装失败，请检查 AGH 数据目录权限、磁盘空间和解压工具。'
const corrupt = '本机 Python 运行时缓存异常，已停止启动。请管理员检查 AGH 数据目录中的运行时缓存。'
const unsupported = '内置 PAA 支持 Windows x64、Apple 芯片 Mac 和 Linux x86-64（glibc）。'
const unreadable = '无法检测本地 Python 运行时，请检查插件文件和 AGH 数据目录的访问权限。'

export class RuntimeResponse extends Error {
  constructor(output) {
    super('PAA_RUNTIME_RESPONSE')
    this.output = output
  }
}

const error = (detail, status = 503) => ({ status, data: { runtimeError: true, detail } })
const status = job => job.result ?? { status: 202, data: { runtime: { ...job.progress } } }

async function stat(path) {
  try { return await lstat(path) } catch (err) {
    if (err.code !== 'ENOENT') throw err
  }
}

async function executable(dir, image, signal) {
  const file = join(dir, image.executable)
  if (!(await stat(dir))?.isDirectory()) return false
  if (!windows && !(await stat(join(dir, 'bin')))?.isDirectory()) return false
  if (!(await stat(file))?.isFile()) return false
  if (!windows) await access(file, constants.X_OK)
  const hash = createHash('sha256')
  for await (const bytes of createReadStream(file, { signal })) hash.update(bytes)
  return hash.digest('hex') === image.executableSha256
}

async function install(cache, target, image, bundled, job) {
  const signal = AbortSignal.any([job.controller.signal, AbortSignal.timeout(300_000)])
  await mkdir(cache, { recursive: true, mode: 0o700 })
  if (!(await lstat(cache)).isDirectory()) return error(corrupt)
  if (!await stat(target)) {
    const tmp = await mkdtemp(join(cache, '.install-'))
    try {
      let archive = bundled
      if (await stat(bundled)) {
        job.progress.phase = 'install'
        // A damaged offline package must not silently switch to the network.
        await verifyArchive(archive, image, signal)
      } else {
        archive = join(tmp, image.file)
        job.progress.phase = 'download'
        job.started.resolve()
        await downloadRuntime(image, archive, signal, received => { job.progress.received = received })
        job.progress.phase = 'install'
      }
      const tree = join(tmp, 'tree')
      await mkdir(tree, { mode: 0o700 })
      await extract(archive, tree, signal)
      if (!await executable(tree, image, signal)) throw new RuntimeIntegrityError()
      signal.throwIfAborted()
      try {
        await rename(tree, target)
        return { status: 200, data: { ready: true } }
      } catch (err) {
        // Another AGH process can publish the same digest while we unpack.
        if (!['EEXIST', 'ENOTEMPTY', 'EPERM'].includes(err.code) || !await stat(target)) throw err
      }
    } finally {
      await rm(tmp, { recursive: true, force: true })
    }
  }
  return await executable(target, image, signal) ? { status: 200, data: { ready: true } } : error(corrupt)
}

function begin(cache, target, image, bundled) {
  const job = {
    progress: { job: randomUUID(), phase: 'check', platform, version: image.version, received: 0, bytes: image.bytes },
    users: new Set(), controller: new AbortController(), started: Promise.withResolvers(),
  }
  active.set(target, job)
  job.done = install(cache, target, image, bundled, job).then(
    result => { job.result = result },
    err => {
      job.result = error(err instanceof RuntimeIntegrityError ? invalid : job.progress.phase === 'download' ? unavailable : failed)
    },
  ).finally(() => {
    if (active.get(target) === job) active.delete(target)
    job.started.resolve()
  })
  return job
}

// A session may inspect only a job it joined. Its queries can return progress
// before the host's service deadline; no submitted effects are queued or replayed.
export function pythonRuntime(root, image) {
  const cache = join(root, windows ? 'py' : 'python')
  const target = image && join(cache, windows ? image.sha256.slice(0, 32) : image.sha256)
  const bundled = image && fileURLToPath(new URL(image.file, import.meta.url))
  const owner = Symbol()
  let current
  function joinJob(job) {
    job.users.add(owner)
    current = job
    return job
  }
  function start() {
    return joinJob(active.get(target) ?? begin(cache, target, image, bundled))
  }

  // Never create a cache, execute Python or access the network during inspection.
  // A completed receipt isn't evidence that the file still exists.
  async function inspect(signal) {
    if (!image) return error(unsupported, 501)
    const pending = active.get(target)
    if (pending) return status(joinJob(pending))
    const previous = current
    let ready = false
    const info = state => ({ status: 200, data: {
      state, platform, python: image.python, version: image.version, bytes: image.bytes,
    } })
    try {
      const dir = await stat(cache)
      if (dir && !dir.isDirectory()) return error(corrupt)
      if (dir && await stat(target)) {
        ready = await executable(target, image, signal)
        if (ready) return info('ready')
        return error(corrupt)
      }
      if (!await stat(bundled)) return info('missing')
      await verifyArchive(bundled, image, signal)
      return info('bundled')
    } catch (err) {
      signal.throwIfAborted()
      return error(err instanceof RuntimeIntegrityError ? invalid : unreadable)
    } finally {
      if (!ready && previous === current && current?.result?.status === 200) current = undefined
    }
  }
  return {
    inspect,
    prepare() {
      if (!image) return error(unsupported, 501)
      return status(start())
    },
    status(id) {
      return current?.progress.job === id ? status(current) : error('运行时准备记录已失效，请刷新重试。', 404)
    },
    async get(signal, query = false) {
      signal.throwIfAborted()
      if (!image) throw Error('PAA_UNSUPPORTED_PLATFORM')
      // Keep the completed receipt valid for other tabs still polling this session.
      if (current?.result?.status === 200) return join(target, image.executable)
      const job = start()
      await job.started.promise
      signal.throwIfAborted()
      if (!job.result && !query) {
        throw new RuntimeResponse(error('正在准备本机 Python 运行时，本次操作未执行。请等待安装完成后重新提交。'))
      }
      if (job.result?.status !== 200) throw new RuntimeResponse(status(job))
      return join(target, image.executable)
    },
    async close() {
      const job = current
      if (!job || job.result) return
      job.users.delete(owner)
      if (!job.users.size) {
        active.delete(target)
        job.controller.abort()
        await job.done
      }
    },
  }
}
