import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, existsSync } from 'node:fs'
import { mkdtemp, readdir, rename, rm } from 'node:fs/promises'
import { delimiter, isAbsolute, join } from 'node:path'
import { promisify } from 'node:util'
import { toolEnv, windows } from './host.js'
import { SetupError } from './tools.js'

const run = promisify(execFile)
const origin = 'https://github.com/sgl-project/sglang.git'
const localFailure = '请在 AGH 主机安装 Git，并确认下载目录可写、空间充足。'

function gitProgram() {
  if (!windows) return 'git'
  // Git for Windows is not a System32 component. Never search the working directory.
  for (const dir of (process.env.PATH || '').split(delimiter)) {
    if (isAbsolute(dir) && existsSync(join(dir, 'git.exe'))) return join(dir, 'git.exe')
  }
  throw new SetupError(localFailure)
}

export async function sourcePack(commit, cache, signal) {
  signal.throwIfAborted()
  if (typeof commit !== 'string' || !/^[0-9a-f]{40}$/.test(commit)) {
    throw new SetupError('需要完整的 SGLang Git 提交。请重新检测，或指定包含该提交的服务器仓库。')
  }
  const program = gitProgram()
  let stage, failure = localFailure
  try {
    stage = await mkdtemp(join(cache, '.source-'))
    const env = { ...toolEnv(), HOME: stage, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: windows ? 'NUL' : '/dev/null',
      GIT_ATTR_NOSYSTEM: '1', GIT_NO_REPLACE_OBJECTS: '1', GIT_NO_LAZY_FETCH: '1', GIT_TERMINAL_PROMPT: '0',
      GIT_ALLOW_PROTOCOL: 'https' }
    const git = (...args) => run(program, [
      '-c', `core.hooksPath=${join(stage, 'no-hooks')}`, '-c', 'core.fsmonitor=false', '-c', 'gc.auto=0',
      '-c', 'http.followRedirects=false', ...(windows ? ['-c', 'http.sslBackend=schannel'] : []), ...args,
    ], { cwd: stage, env, windowsHide: true, timeout: 300000, signal })
    await git('init', '--bare', '--quiet', '--template=', '.')
    failure = 'GitHub 无法提供该提交。请检查 AGH 主机网络，或指定包含该提交的服务器仓库。'
    // An empty bare repository has no delta bases. Keep the one shallow pack
    // intact instead of unpacking and re-compressing hundreds of MB on the host.
    await git('-c', 'fetch.unpackLimit=1', '-c', 'fetch.fsckObjects=true', 'fetch', '--quiet',
      '--depth=1', '--no-tags', '--no-recurse-submodules', origin, commit)
    const { stdout } = await git('rev-parse', '--verify', 'FETCH_HEAD^{commit}')
    if (stdout.trim() !== commit) throw new SetupError(failure)
    failure = localFailure
    const folder = join(stage, 'objects', 'pack')
    const packs = (await readdir(folder)).filter(name => /^pack-[a-f0-9]{40}\.pack$/.test(name))
    if (packs.length !== 1) throw new SetupError(failure)
    const file = join(folder, packs[0])
    const digest = createHash('sha256')
    let bytes = 0
    for await (const chunk of createReadStream(file, { signal })) {
      bytes += chunk.length
      if (bytes > 1024 ** 3) throw new SetupError(failure)
      digest.update(chunk)
    }
    const sha256 = digest.digest('hex')
    const path = join(cache, `source-${sha256}.pack`)
    signal.throwIfAborted()
    await rename(file, path)
    return { path, bytes, sha256 }
  } catch {
    signal.throwIfAborted()
    throw new SetupError(failure)
  } finally {
    if (stage) await rm(stage, { recursive: true, force: true })
  }
}
