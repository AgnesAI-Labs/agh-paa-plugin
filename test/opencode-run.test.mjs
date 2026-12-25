import assert from 'node:assert/strict'
import { mkdir, mkdtempDisposable, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { runOpenCode } from '../src/opencode-run.js'

// Supply the verified platform CLI to exercise its actual config parser, agent and JSONL output offline.
const binary = process.env.PAA_TEST_OPENCODE_BIN
const offline = { skip: !binary && 'Set PAA_TEST_OPENCODE_BIN to the platform OpenCode binary', timeout: 20000 }
const key = 'sk-offline-test-only-1234567890'
const args = (agent, ...tail) => ['run', '--standalone', '--agent', agent, '-m', 'deepseek/deepseek-flash', '--format', 'json', ...tail]

function stream(content, reason = 'stop') {
  const chunk = (delta, finish_reason = null) => `data: ${JSON.stringify({
    id: 'chatcmpl-offline', object: 'chat.completion.chunk', created: 1800000000, model: 'deepseek-flash',
    choices: [{ index: 0, delta, finish_reason }],
  })}\n\n`
  const delta = typeof content === 'string' ? { content } : content
  return new Response(chunk({ role: 'assistant', ...delta }) + chunk({}, reason) + 'data: [DONE]\n\n', {
    headers: { 'Content-Type': 'text/event-stream' },
  })
}

test('real OpenCode sends the review attachment and trusted role, returning HOLD unchanged', offline, async t => {
  await using home = await mkdtempDisposable(join(tmpdir(), 'paa 复核-'))
  const cwd = home.path
  const roles = join(cwd, '.opencode', 'agents')
  await mkdir(roles, { recursive: true })
  await writeFile(join(roles, 'paa-s3.md'), '---\npermissions: invalid-metadata\n---\n只复核本轮候选。')
  await writeFile(join(cwd, 'opencode.json'), 'not a trusted config')
  const file = join(cwd, 'review.txt')
  const report = '流水线复核证据：' + '候选 4221。'.repeat(4096)
  await writeFile(file, report)
  const hold = '{"decision":"HOLD","reason":"指标不足"}'
  const requests = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    requests.push({ url, init })
    return stream(hold)
  })
  const stdout = await runOpenCode({ binary, key, cwd, signal: t.signal,
    args: args('paa-s3', '-f', file, '请按附件的复核要求输出 JSON。') })
  assert.equal(requests.length, 1)
  const [{ url, init }] = requests
  assert.equal(url, 'https://api.deepseek.com/chat/completions')
  assert.equal(init.redirect, 'error')
  assert.equal(init.headers.Authorization, `Bearer ${key}`)
  const { messages, model, tools } = JSON.parse(init.body)
  assert.equal(model, 'deepseek-flash')
  assert.ok(!tools?.length)
  assert.ok(messages.some(m => m.role === 'system' && JSON.stringify(m.content).includes('只复核本轮候选。')))
  assert.ok(messages.some(m => m.role === 'user' && JSON.stringify(m.content).includes(report)))
  assert.ok(!init.body.includes('invalid-metadata') && !init.body.includes(key) && !stdout.includes(key))
  const events = stdout.trim().split('\n').map(line => JSON.parse(line))
  assert.equal(events.at(-1).type, 'step_finish')
  assert.deepEqual(events.filter(e => e.type === 'text').map(e => e.part.text), [hold])
})

test('a truncated PASS or provider error never approves a stage or discloses credentials', offline, async t => {
  await using home = await mkdtempDisposable(join(tmpdir(), 'paa-plan-'))
  const run = () => runOpenCode({ binary, key, cwd: home.path, signal: t.signal,
    args: args('plan', 'Reply with exactly PASS and no other text.') })
  const provider = t.mock.method(globalThis, 'fetch', async () => stream('PASS', 'length'))
  const safe = { message: 'OpenCode 未正常完成，请检查 DeepSeek API Key 和网络连接。' }
  await assert.rejects(run(), safe)
  assert.equal(provider.mock.callCount(), 1)
  for (const [status, message] of [[401, /API Key/], [402, /余额/], [403, /权限/], [429, /频繁/]]) {
    provider.mock.mockImplementation(async () => new Response(`unauthorized ${key}`, { status }))
    await assert.rejects(run(), error => message.test(error.message) && !error.message.includes(key))
  }
  assert.equal(provider.mock.callCount(), 5)
})

test('Linux developer can read context and write drafts but cannot write context', {
  ...offline, skip: offline.skip || process.platform !== 'linux',
}, async t => {
  await using home = await mkdtempDisposable(join(tmpdir(), 'paa-dev-'))
  const cwd = home.path
  const roles = join(cwd, '.opencode', 'agents')
  await mkdir(roles, { recursive: true })
  await mkdir(join(cwd, 'context'))
  await mkdir(join(cwd, 'draft'))
  await writeFile(join(roles, 'paa-dev.md'), '---\nmode: primary\n---\n只写草稿。')
  const task = join(cwd, 'context', 'task.md')
  const draft = join(cwd, 'draft', 'answer.py')
  await writeFile(task, '草稿任务')
  const progress = []
  const run = () => runOpenCode({ binary, key, cwd, signal: t.signal, onTool: event => progress.push(event.part),
    args: args('paa-dev', '请读取 context/task.md，按要求完成本轮任务并写入 draft。') })
  let calls
  t.mock.method(globalThis, 'fetch', async () => {
    if (!calls.length) {
      assert.equal(progress[0].state.input.path, task)
      return stream('任务结束')
    }
    const [name, input] = calls.shift()
    return stream({ tool_calls: [{ id: `call_${name}`, index: 0, type: 'function',
      function: { name, arguments: JSON.stringify(input) } }] }, 'tool_calls')
  })
  calls = [['read', { filePath: task }], ['write', { filePath: draft, content: 'answer = 42' }]]
  const events = (await run()).trim().split('\n').map(line => JSON.parse(line))
  assert.deepEqual(events.filter(e => e.type === 'tool_use').map(e => e.part.tool), ['read', 'write'])
  assert.deepEqual(progress.map(p => p.tool), ['read', 'write'])
  assert.deepEqual(progress[1].state.input, {})
  assert.equal(await readFile(draft, 'utf8'), 'answer = 42')
  calls = [['read', { filePath: task }], ['write', { filePath: task, content: '不允许覆盖任务' }]]
  await assert.rejects(run())
  assert.equal(await readFile(task, 'utf8'), '草稿任务')
})
