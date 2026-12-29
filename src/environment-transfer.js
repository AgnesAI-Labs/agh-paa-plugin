import { spawn } from 'node:child_process'
import { createReadStream } from 'node:fs'
import { createInterface } from 'node:readline'
import { mkdir } from 'node:fs/promises'
import { sshArgs } from './diagnostics.js'
import { systemTool } from './host.js'
import { SetupError } from './tools.js'
import { sourcePack } from './environment-source.js'
import { pythonCommand } from './controller.js'


// Unlike the small AGH controller image, this archive includes Python.h for JIT.
export const inferenceImage = {
  file: 'inference-python.tar.gz', version: '3.12.16', bytes: 31010528,
  sha256: '482ab7e324d42b0701f9ae88a8a86e9591b84a9a89d69e91d760796474609aad',
  url: 'https://github.com/astral-sh/python-build-standalone/releases/download/20261215/cpython-3.12.16%2B20261215-x86_64-unknown-linux-gnu-install_only_stripped.tar.gz',
}
const messages = {
  source: '正在核对并准备独立源码。', download: '正在传输并校验依赖。',
  install: '正在隔离安装锁定依赖。', verify: '正在复核源码与依赖版本。',
}

async function wheelStream(item, offset, signal) {
  const download = url => fetch(url, { credentials: 'omit', signal, redirect: 'manual',
    headers: { 'Accept-Encoding': 'identity', ...(offset ? { Range: `bytes=${offset}-` } : {}) } })
  let response = await download(item.url)
  if ([301, 302, 303, 307, 308].includes(response.status)) {
    await response.body?.cancel()
    const url = new URL(response.headers.get('location'))
    const allowed = item === inferenceImage ? ['https://release-assets.githubusercontent.com', 'https://objects.githubusercontent.com']
      : item.url.startsWith('https://pypi.nvidia.com/') ? ['https://pypi.nvidia.cn'] : []
    if (!allowed.includes(url.origin) || url.username || url.password) throw new SetupError('依赖下载发生未授权的重定向。')
    response = await download(url)
  }
  const range = response.headers.get('content-range')
  if (!response.body || !(response.status === 200 || (response.status === 206 && range?.startsWith(`bytes ${offset}-`)))) {
    await response.body?.cancel()
    throw new SetupError('AGH 主机下载依赖失败，请检查网络或切换镜像。')
  }
  return { stream: response.body, skip: response.status === 206 ? 0 : offset }
}

async function transfer(child, item, offset, signal) {
  const { stream, skip } = item.path ? { stream: createReadStream(item.path, { start: offset, signal }), skip: 0 }
    : await wheelStream(item, offset, signal)
  // A mirror may ignore Range. Never write the already verified prefix twice.
  let drop = skip, left = item.bytes - offset
  // All files share one SSH stdin. A pipeline per file leaves listeners on
  // that socket; await the write callback instead, keeping one chunk in flight.
  for await (const chunk of stream) {
    const ignore = Math.min(drop, chunk.length)
    drop -= ignore
    if (ignore === chunk.length) continue
    left -= chunk.length - ignore
    if (left < 0) throw Error('PAA_ENV_TOO_LARGE')
    const bytes = ignore ? chunk.subarray(ignore) : chunk
    await new Promise((resolve, reject) => {
      child.stdin.write(bytes, error => error ? reject(error) : resolve())
    })
  }
  if (left) throw Error('PAA_ENV_TRUNCATED')
}

export async function prepareEnvironment(draft, source, req, wheels, cache, signal, report) {
  const files = []
  if (draft.delivery === 'host' && !req.expected.repo && !req.expected.sourceReady) {
    report(1, messages.source)
    await mkdir(cache, { recursive: true, mode: 0o700 })
    const pack = await sourcePack(req.expected.commit, cache, signal)
    files.push({ ...pack, file: 'source.pack' })
  }
  if (draft.mode === 'fresh' && !req.reuse) {
    report(2, messages.download)
    files.push(inferenceImage)
    for (const item of wheels) files.push(draft.mirror === 'pypi' ? item : {
      ...item, url: item.url.replace('https://files.pythonhosted.org/', 'https://pypi.tuna.tsinghua.edu.cn/'),
    })
  }
  // stdin first contains a program of known length, then *only* approved bytes. No
  // shell interpolation of a path, URL, repository revision or wheel filename.
  const manifest = files.map(({ path, ...rest }) => rest)
  const payload = Buffer.from(JSON.stringify({ ...req, files: manifest })).toString('base64')
  const program = Buffer.from(`${source}\nimport base64\ninstall_environment(json.loads(base64.b64decode('${payload}')))\n`)
  const command = `${pythonCommand} -c 'import sys;exec(sys.stdin.buffer.read(${program.length}))'`
  const child = spawn(systemTool('OpenSSH/ssh.exe', 'ssh'), sshArgs(draft, command), {
    stdio: ['pipe', 'pipe', 'ignore'], signal, windowsHide: true,
  })
  const done = new Promise(resolve => {
    child.once('error', () => resolve(false))
    child.once('close', code => resolve(code === 0))
  })
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity })
  child.stdin.on('error', () => child.kill())
  child.stdin.write(program)
  let ready = false, last = -1
  try {
    for await (const line of lines) {
      if (line.length > 4096 || ready) throw Error('PAA_ENV_PROTOCOL')
      const event = JSON.parse(line)
      if (event.error) throw new SetupError(String(event.error).slice(0, 360))
      if (event.ready === true) ready = true
      else if (Object.hasOwn(messages, event.step) && Number.isInteger(event.progress) && event.progress < 100) {
        const name = event.name && files.find(f => f.file === event.name)?.name
        report(event.progress, messages[event.step], name)
      } else {
        const { get, offset } = event
        if (!Number.isSafeInteger(get) || get <= last || get >= files.length || !Number.isSafeInteger(offset) ||
            offset < 0 || offset >= files[get].bytes || (!files[get].path && draft.delivery !== 'host')) throw Error('PAA_ENV_PROTOCOL')
        last = get
        await transfer(child, files[get], offset, signal)
      }
    }
    if (!await done || !ready) throw new SetupError('传输中断，重试将复用已下载的数据。')
  } finally {
    lines.close()
    child.stdin.destroy()
    if (child.exitCode === null) child.kill()
    await done
  }
}
