import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { lstat, mkdtempDisposable, readFile, realpath } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { basename, isAbsolute, join, relative } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { toolEnv } from './host.js'

const model = 'deepseek-flash'
const modelID = `deepseek/${model}`
const maxBytes = 16 * 1024 * 1024
const providerErrors = new Map([
  [401, 'DeepSeek 拒绝了 API Key，请检查密钥是否正确或已失效。'],
  [402, 'DeepSeek 账户余额不足，请充值后重试。'],
  [403, 'DeepSeek 拒绝访问，请检查账户与模型权限。'],
  [429, 'DeepSeek 请求过于频繁，请稍后重试。'],
])

async function textFile(path, signal) {
  const stat = await lstat(path)
  if (!stat.isFile() || stat.size > maxBytes) throw Error()
  const text = await readFile(path, { encoding: 'utf8', signal })
  if (!text.trim()) throw Error()
  return text
}

async function invocation(args, cwd, signal) {
  const [run, standalone, flag, agent, m, id, format, json] = args
  if (!isAbsolute(cwd) || run !== 'run' || standalone !== '--standalone' || flag !== '--agent' ||
      m !== '-m' || id !== modelID || format !== '--format' || json !== 'json') throw Error()
  const review = agent === 'paa-review' || agent === 'paa-s3'
  const dev = agent === 'paa-dev' && process.platform === 'linux'
  if (!review && !dev && agent !== 'plan') throw Error()
  let input = args.at(-1)
  if (args.length !== (review ? 11 : 9) || typeof input !== 'string' || !input.trim()) throw Error()
  if (review) {
    if (args[8] !== '-f' || !isAbsolute(args[9]) || basename(args[9]) !== 'review.txt') throw Error()
    // Pass the actual evidence as text, not a path the read-only reviewer would need a tool to open.
    input += '\n\n' + await textFile(args[9], signal)
  }
  const role = { mode: 'primary' }
  if (agent !== 'plan') {
    const md = await textFile(join(cwd, '.opencode', 'agents', `${agent}.md`), signal)
    role.prompt = /^---\r?\n[\s\S]*?\r?\n---\r?\n([\s\S]+)$/.exec(md)?.[1].trim()
    if (!role.prompt || /\{(?:file|env):/.test(role.prompt)) throw Error()
  }
  if (dev) {
    cwd = await realpath(cwd)
    if (/[?*{}]/.test(cwd)) throw Error()
    // OpenCode 1.19 resolves permission patterns relative to / in a non-Git workspace.
    const paths = dir => ({ [`${dir}/**`]: 'allow', [`${relative('/', cwd)}/${dir}/**`]: 'allow' })
    const draft = paths('draft')
    role.permission = { read: { ...paths('context'), ...draft }, edit: draft }
  }
  return { agent, input, role, workspace: dev ? cwd : undefined }
}

function environment(home, agent, role, baseURL, token) {
  const config = {
    enabled_providers: ['deepseek'], model: modelID, small_model: modelID,
    provider: { deepseek: {
      api: baseURL, npm: '@ai-sdk/openai-compatible', options: { baseURL, apiKey: token },
      whitelist: [model], models: { [model]: { id: model, tool_call: true, limit: { context: 1048576, output: 393216 } } },
    } },
    default_agent: agent, permission: 'deny',
    agent: { [agent]: role, title: { disable: true }, summary: { disable: true } },
    share: 'disabled', autoupdate: false, snapshot: false, formatter: false, lsp: false,
    compaction: { auto: false, prune: false },
  }
  return {
    ...toolEnv(), HOME: home, USERPROFILE: home, APPDATA: home, LOCALAPPDATA: home,
    TMP: home, TEMP: home, TMPDIR: home, LANG: 'C.UTF-8',
    XDG_CACHE_HOME: join(home, 'cache'), XDG_CONFIG_HOME: join(home, 'config'),
    XDG_DATA_HOME: join(home, 'data'), XDG_STATE_HOME: join(home, 'state'),
    OPENCODE_CONFIG_CONTENT: JSON.stringify(config), OPENCODE_TEST_MANAGED_CONFIG_DIR: join(home, 'managed'),
    OPENCODE_DISABLE_PROJECT_CONFIG: '1', OPENCODE_DISABLE_DEFAULT_PLUGINS: '1',
    OPENCODE_DISABLE_CLAUDE_CODE: '1', OPENCODE_DISABLE_EXTERNAL_SKILLS: '1',
    OPENCODE_DISABLE_AUTOUPDATE: '1', OPENCODE_DISABLE_MODELS_FETCH: '1',
    OPENCODE_DISABLE_LSP_DOWNLOAD: '1', OTEL_SDK_DISABLED: 'true', DO_NOT_TRACK: '1',
  }
}

// Check complete SSE lines, even when the network splits a credential across chunks.
async function* safeStream(body, key, token) {
  let pending = ''
  for await (const chunk of body.pipeThrough(new TextDecoderStream())) {
    pending += chunk
    if (pending.includes(key) || pending.includes(token) || pending.length > maxBytes) throw Error()
    const end = pending.lastIndexOf('\n') + 1
    if (end) {
      yield pending.slice(0, end)
      pending = pending.slice(end)
    }
  }
  if (pending) yield pending
}

async function relay(req, res, key, token, signal) {
  if (req.method !== 'POST' || req.url !== '/chat/completions' || req.headers.authorization !== `Bearer ${token}`) {
    res.writeHead(404).end()
    return false
  }
  const disconnected = new AbortController()
  res.once('close', () => disconnected.abort())
  let body = ''
  for await (const chunk of req.setEncoding('utf8')) {
    body += chunk
    if (body.length > maxBytes) throw Error()
  }
  const request = JSON.parse(body)
  if (request.model !== model || request.stream !== true || body.includes(token)) throw Error()
  const response = await fetch('https://api.deepseek.com/chat/completions', {
    method: 'POST', redirect: 'error', body,
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    signal: AbortSignal.any([signal, disconnected.signal]),
  })
  if (!response.ok || !/^text\/event-stream\b/i.test(response.headers.get('content-type'))) {
    await response.body?.cancel()
    throw Error('provider', { cause: response.status })
  }
  res.writeHead(200, { 'Content-Type': 'text/event-stream' })
  await pipeline(safeStream(response.body, key, token), res)
  return true
}

function toolProgress(line, key, token, onTool) {
  if (!line.trim()) return
  if (line.includes(key) || line.includes(token)) throw Error()
  const { type, part } = JSON.parse(line)
  if (type !== 'tool_use' || part?.state?.status !== 'completed') return
  const { tool, state } = part
  const input = {}
  if (tool === 'read') {
    const path = state.input?.path || state.input?.filePath
    if (typeof path !== 'string' || path.includes(key) || path.includes(token)) throw Error()
    input.path = path
    input.offset = state.input.offset ?? 1
    if (!Number.isSafeInteger(input.offset) || input.offset < 0) throw Error()
  } else if (!['write', 'edit', 'apply_patch'].includes(tool)) throw Error()
  // Emit writes too: the supervisor checks which evidence was read BEFORE the first edit.
  onTool({ type, part: { tool, state: { status: 'completed', input } } })
}

async function execute(binary, agent, input, cwd, env, signal, progress) {
  signal.throwIfAborted()
  const child = spawn(binary, ['run', '--pure', '--agent', agent, '-m', modelID, '--format', 'json', '--title', 'PAA'], {
    cwd, env, stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true, signal, killSignal: 'SIGKILL',
  })
  let stdout = ''
  let cursor = 0
  let failed = false
  function fail() {
    failed = true
    child.kill('SIGKILL')
  }
  child.once('error', fail)
  child.stdin.once('error', fail)
  child.stdout.once('error', fail)
  child.stdout.setEncoding('utf8').on('data', chunk => {
    if (failed || stdout.length + chunk.length > maxBytes) return fail()
    const start = stdout.length
    stdout += chunk
    if (!progress) return
    try {
      for (let end = stdout.indexOf('\n', start); end !== -1; end = stdout.indexOf('\n', cursor)) {
        progress(stdout.slice(cursor, end))
        cursor = end + 1
      }
    } catch {
      fail()
    }
  })
  child.stdin.end(input)
  // Abort emits error before close; wait for the child to release its private files.
  const code = await new Promise(resolve => child.once('close', resolve))
  if (failed || code !== 0) throw Error()
  return stdout
}

function validate(stdout, dev, key, token) {
  if (stdout.includes(key) || stdout.includes(token)) throw Error()
  let text = false
  let finished = false
  for (const line of stdout.split('\n')) {
    if (!line.trim()) continue
    const { type, part } = JSON.parse(line)
    if (type === 'step_start' || (type === 'step_finish' && part.reason === 'tool-calls')) text = false
    finished = type === 'step_finish'
    if (type === 'text') {
      if (typeof part.text !== 'string' || part.text.includes(key) || part.text.includes(token)) throw Error()
      if (part.text.trim()) text = true
    } else if (type === 'tool_use') {
      if (!dev || part.state?.status !== 'completed' || !['read', 'write', 'edit', 'apply_patch'].includes(part.tool)) throw Error()
    } else if (finished) {
      if (part.reason !== 'stop' && !(dev && part.reason === 'tool-calls')) throw Error()
      finished = part.reason === 'stop'
    } else if (type !== 'step_start') throw Error()
  }
  if (!finished || !text) throw Error()
}

export async function runOpenCode({ binary, key, args, cwd, signal, onTool }) {
  let diagnosis
  try {
    if (!isAbsolute(binary) || typeof key !== 'string' || !key.trim()) throw Error()
    const { agent, input, role, workspace } = await invocation(args, cwd, signal)
    if (input.includes(key) || role.prompt?.includes(key)) throw Error()
    if (!workspace) {
      const timeout = AbortSignal.timeout(300000)
      signal = signal ? AbortSignal.any([timeout, signal]) : timeout
    }
    signal ??= new AbortController().signal
    signal.throwIfAborted()
    await using home = await mkdtempDisposable(join(tmpdir(), 'paa-oc-'))
    const token = randomBytes(32).toString('hex')
    let reached = false
    let failed = false
    // Only the host knows the credential. Never forward caller headers or provider error bodies.
    const server = createServer(async (req, res) => {
      try {
        if (await relay(req, res, key, token, signal)) reached = true
      } catch (error) {
        diagnosis ??= providerErrors.get(error.cause)
        failed = true
        if (!res.headersSent) res.writeHead(400).end()
        else res.destroy()
      }
    })
    try {
      server.listen(0, '127.0.0.1')
      await once(server, 'listening')
      const baseURL = `http://127.0.0.1:${server.address().port}`
      const env = environment(home.path, agent, role, baseURL, token)
      const stdout = await execute(binary, agent, input, workspace ?? home.path, env, signal,
        workspace && onTool ? line => toolProgress(line, key, token, onTool) : undefined)
      if (!reached || failed) throw Error()
      validate(stdout, !!workspace, key, token)
      return stdout
    } finally {
      server.close()
      server.closeAllConnections()
    }
  } catch {
    throw Error(signal?.aborted ? 'OpenCode 调用已取消或超时。' :
      diagnosis ?? 'OpenCode 未正常完成，请检查 DeepSeek API Key 和网络连接。')
  }
}
