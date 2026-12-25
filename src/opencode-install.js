import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { constants, createReadStream, createWriteStream } from 'node:fs'
import { chmod, lstat, mkdir, mkdtemp, rename, rm } from 'node:fs/promises'
import { dirname, join, resolve, toNamespacedPath } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { promisify } from 'node:util'
import { windows, systemTool, toolEnv } from './host.js'

export const version = '1.19.6'
const unpack = promisify(execFile)
const executable = windows ? 'opencode.exe' : 'opencode'
const release = {
  'darwin-arm64': {
    target: 'darwin-arm64', bytes: 64025014,
    sha512: '1998c4b0e4e5aff7bc7d417e96c16d4c918d2321df51970df7e88deae5c06ec1fab753c900166b584fb92eedab697ee0fc45175c2081f4d27d2f403231c5a428',
    sha256: 'caf965f08f58574a79a9b5b579856d1cf443e8ed55d310e3529ddd5ae8cf5698',
  },
  'linux-x64': {
    target: 'linux-x64-baseline', bytes: 79341311,
    sha512: 'e75e22d5c8fc64672040a5e0dc4a807b6615579203ec42b7bba2ee22ab123e1a559d60f05a38897a363384e5876d1318a5f6d56ede831da6ecf4151bc079fbce',
    sha256: 'aab0a58cd7fc5a1f17495b76c08e79989d331653d8b63156aca2f6e9e36d1173',
  },
  'win32-x64': {
    target: 'windows-x64-baseline', bytes: 79835464,
    sha512: 'a1413dc48da24ae71b760e1a80fc9065e12947731ad3a23671c86f5a2ead52e8d214088b8f85a39187cc4b13518c8c0e9158434374a1f38d1bc1e33345313136',
    sha256: '520970e4fb362a1be91b52b79960aa5fb24031ceb33f4c47e38a751a6b8a24b9',
  },
}[`${process.platform}-${process.arch}`]

export function binaryPath(state) {
  return resolve(state, `opencode-${version}`, executable)
}

async function verified(file, signal, displayCache) {
  const info = await lstat(file)
  if (!info.isFile() || (!windows && (info.mode & 0o7777) !== 0o700)) return false
  // Only settings rendering may reuse a digest. Every execution hashes the file again.
  const stamp = displayCache && `${info.dev}:${info.ino}:${info.size}:${info.ctimeMs}:${info.mtimeMs}`
  if (displayCache && displayCache.stamp === stamp) return true
  const digest = createHash('sha256')
  const flags = constants.O_RDONLY | (windows ? 0 : constants.O_NOFOLLOW)
  for await (const chunk of createReadStream(file, { flags, signal })) digest.update(chunk)
  if (digest.digest('hex') !== release.sha256) return false
  if (displayCache) displayCache.stamp = stamp
  return true
}

export async function installed(state, signal, displayCache) {
  signal?.throwIfAborted()
  if (!release) return false
  const file = binaryPath(state)
  try {
    return (await lstat(dirname(file))).isDirectory() && await verified(file, signal, displayCache)
  } catch (error) {
    signal?.throwIfAborted()
    if (['ENOENT', 'ENOTDIR', 'ELOOP', 'EACCES', 'EPERM'].includes(error.code)) return false
    throw Error('无法验证 OpenCode，请检查 AGH 主机目录权限。')
  }
}

async function download(archive, signal) {
  const name = `opencode-${release.target}`
  const response = await fetch(`https://registry.npmjs.org/${name}/-/${name}-${version}.tgz`, {
    signal, redirect: 'error',
  })
  if (!response.ok || !response.body) {
    await response.body?.cancel()
    throw Error('OpenCode 下载失败。')
  }
  let bytes = 0
  const digest = createHash('sha512')
  await pipeline(response.body, async function* (chunks) {
    for await (const chunk of chunks) {
      bytes += chunk.length
      if (bytes > release.bytes) throw Error('OpenCode 安装包过大。')
      digest.update(chunk)
      yield chunk
    }
  }, createWriteStream(archive, { flags: 'wx', mode: 0o600 }), { signal })
  return bytes === release.bytes && digest.digest('hex') === release.sha512
}

export async function ensureInstalled(state, signal) {
  if (!release) throw Error('当前 AGH 主机平台不支持自动安装 OpenCode。')
  const file = binaryPath(state)
  if (await installed(state, signal)) return file
  const root = dirname(file)
  let failure = 'OpenCode 安装目录不可用，请检查 AGH 主机目录权限。'
  try {
    await mkdir(root, { recursive: true, mode: 0o700 })
    if (!(await lstat(root)).isDirectory()) throw Error(failure)
    const stage = await mkdtemp(join(root, '.install-'))
    try {
      const archive = join(stage, 'package.tgz')
      const entry = `package/bin/${executable}`
      const candidate = join(stage, entry)
      failure = 'OpenCode 下载失败，请检查 AGH 主机到 registry.npmjs.org 的网络连接和磁盘空间。'
      const valid = await download(archive, signal)
      failure = 'OpenCode 安装包校验失败，请重试。'
      if (!valid) throw Error(failure)
      failure = 'OpenCode 解压失败，请检查 AGH 主机的 tar 和磁盘空间。'
      await unpack(systemTool('tar.exe', '/usr/bin/tar'), [
        '-xzf', toNamespacedPath(archive), '-C', toNamespacedPath(stage), entry,
      ], { signal, env: toolEnv(), windowsHide: true })
      failure = 'OpenCode 程序校验失败，请重试。'
      if (!windows) await chmod(candidate, 0o700)
      if (!await verified(candidate, signal)) throw Error(failure)
      signal?.throwIfAborted()
      failure = 'OpenCode 安装失败，请检查 AGH 主机目录权限。'
      // Replace a corrupt file or symlink without writing through it. Windows may
      // refuse replacement if a concurrent installer already launched the CLI.
      try {
        await rename(candidate, file)
      } catch (error) {
        if (!windows || !await installed(state, signal)) throw error
      }
      return file
    } finally {
      await rm(stage, { recursive: true, force: true })
    }
  } catch {
    signal?.throwIfAborted()
    throw Error(failure)
  }
}
