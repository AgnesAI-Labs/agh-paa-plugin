import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { experimentBudget } from '../src/agh-budget.js'
import { test } from 'node:test'
import { registerModels, DevelopIdleError } from '../src/agh-models.js'
import { openChannel } from '../src/agh-channel.js'

const target = { route: 'account-lab', model: 'vendor/coder' }
const account = { ...target, api: 'openai-completions', contextWindow: 64000, maxOutputTokens: 8192, default: true }
const review = { kind: 'review', prompt: 'Review this candidate. Reply PASS or HOLD.' }
const develop = { kind: 'develop', prompt: '研究热点', files: {
  'context/task.md': '研究热点', 'context/priority.json': '{"mode":"explore"}', 'context/knowledge.json': '{}',
  'context/hotspots.json': '[{"line":2}]', 'context/srt/layers/example.py': 'x = 1',
  'context/files.txt': 'context/srt/layers/example.py', 'context/model.json': '{}', 'context/patch-template.py': '# template',
} }
const ok = text => ({ status: 'ok', finishReason: 'stop', text })
const unsent = { status: 'failed', reason: 'adapter-error', dispatch: 'not-sent', code: 'TRANSPORT',
  retryable: true, replayed: false }
const drain = () => new Promise(resolve => setImmediate(resolve))
const probeCode = call => call.messages[0].content[0].text.split('\n').at(-1)

function native(t, invoke, list = async () => [account]) {
  let shutdown
  const adapter = registerModels({ profileRuntime: { register(def) {
    const instance = def.start({ signal: t.signal, models: { list, invoke }, ready() {}, onShutdown(fn) { shutdown = fn } })
    return { get: () => instance }
  } } })
  return { ...adapter, shutdown: () => shutdown() }
}

test('native catalog refresh never exposes credentials or silently follows a changed default', async t => {
  let entries = [{ ...account, key: 'secret', endpoint: 'private' }]
  const calls = []
  const models = native(t, async call => {
    calls.push(call)
    return ok(probeCode(call))
  }, async () => entries)
  assert.deepEqual(await models.list(t.signal), [account])
  const probe = () => models.invoke(target, { kind: 'probe' }, t.signal)
  assert.deepEqual(await probe(), account)
  const next = { ...account, route: 'account-updated' }
  entries = [next, { ...account, default: false }]
  assert.equal((await probe()).default, undefined)
  assert.deepEqual(calls.map(x => x.target), [target, target])
  const nonces = calls.map(probeCode)
  assert.match(nonces[0], /^PAA-\d{9}$/)
  assert.notEqual(nonces[0], nonces[1])
  assert.ok(!JSON.stringify(calls).includes('secret'))
  entries = [next, { ...account, unavailable: 'no-credential' }]
  await assert.rejects(probe(), /凭据/)
  entries = [next]
  await assert.rejects(probe(), /重新选择/)
  assert.equal(calls.length, 2)
})

test('probe accepts standalone formatted echoes but not refusals, other codes or incomplete output', async t => {
  const replies = [
    code => ok(`  "${code}"\n`), code => ok(`“${code}”`), code => ok(`'${code}'`),
    code => ok(`校验码：\`${code}\``), code => ok(`Code: **${code}**`),
    code => ok(`\`\`\`text\r\n${code}\r\n\`\`\``), code => ok(`\`\`\`\n${code}\n\`\`\``),
  ]
  const invalid = [
    code => ok(`无法处理 ${code}`), code => ok(`${code}0`), code => ok(code.slice(0, -1)),
    code => ok(code.replace(/\d/, '0')), code => ok(`${code}\n${code}`),
    code => ok(`\`\`\`\n${code}\nnot verified\n\`\`\``),
  ]
  for (const [answer, failure] of [
    ...replies.map(reply => [reply, null]), ...invalid.map(reply => [reply, /不匹配/]),
    [code => ({ ...ok(code), finishReason: 'length' }), /截断/],
    [code => ({ ...ok(code), status: 'refused' }), /用量/],
    [() => ok(''), /完整/],
  ]) {
    const invoke = t.mock.fn(async call => answer(probeCode(call)))
    const pending = native(t, invoke).invoke(target, { kind: 'probe' }, t.signal)
    if (failure) await assert.rejects(pending, failure)
    else assert.deepEqual(await pending, account)
    assert.equal(invoke.mock.callCount(), 1)
  }
})

test('probe rejects forged success; review rejects clipped PASS, incomplete calls and unrecorded usage', async t => {
  let reply = ok('PASS')
  const models = native(t, async () => reply)
  await assert.rejects(models.invoke(target, { kind: 'probe' }, t.signal), /不匹配/)
  const ask = () => models.invoke(target, review, t.signal)
  assert.equal(await ask(), 'PASS')
  for (const [fields, error] of [
    [{ finishReason: 'length' }, /截断/], [{ finishReason: undefined }, /完整/],
    [{ status: 'failed', reason: 'invalid-output' }, /有效/], [{ status: 'failed', reason: 'deadline' }, /超时/],
    [{ status: 'failed', reason: 'cancelled' }, /取消/], [{ status: 'failed', code: 'RATE_LIMIT' }, /受限/],
    [{ status: 'refused', reason: 'usage-unrecorded' }, /用量/], [{ status: 'unknown' }, /完整/],
  ]) {
    reply = { ...ok('PASS'), ...fields }
    await assert.rejects(ask(), error)
  }
})

test('review honors the host wait and charges every attempt to the same experiment', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  const reserve = experimentBudget(db)
  for (let n = 0; n < 509; n++) reserve('run', 3000)
  const replies = [{ ...unsent, code: 'RATE_LIMIT', retryAfterMs: 1500 }, { ...unsent, code: 'TIMEOUT' }, ok('PASS')]
  const calls = []
  const f = native(t, async (call, signal) => {
    calls.push({ call, signal })
    return replies.shift()
  })
  const job = { ...review, reserve: estimate => reserve('run', estimate) }
  const pending = f.invoke(target, job, t.signal)
  for (const [count, delay] of [[1, 1500], [2, 2000]]) {
    await drain()
    t.mock.timers.tick(delay - 1)
    await drain()
    assert.equal(calls.length, count)
    t.mock.timers.tick(1)
  }
  assert.equal(await pending, 'PASS')
  for (const { call, signal } of calls.slice(1)) {
    assert.deepEqual(call, calls[0].call)
    assert.equal(signal, calls[0].signal)
  }
  await assert.rejects(f.invoke(target, job, t.signal), /上限/)
  assert.equal(calls.length, 3)
})

test('review retries only the current page and shares two retries across all pages', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const replies = [unsent, ok('{"evidence":["x"],"hold":false}'), unsent, unsent]
  const calls = []
  const f = native(t, async call => { calls.push(call); return replies.shift() })
  const failed = assert.rejects(f.invoke(target, { ...review, prompt: 'x'.repeat(64001) }, t.signal), /调用失败/)
  await drain()
  t.mock.timers.tick(1000)
  await drain()
  assert.equal(calls.length, 3)
  assert.equal(calls[0].output, 'json')
  assert.deepEqual(calls[1], calls[0])
  assert.match(calls[2].messages[0].content[0].text, /前页原文摘录/)
  t.mock.timers.tick(2000)
  await failed
  assert.equal(calls.length, 4)
  assert.deepEqual(calls[3], calls[2])
})

test('an unsent retry cannot bypass the material token budget', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const send = t.mock.fn(async () => unsent)
  const f = native(t, send, async () => [{ ...account, contextWindow: 800000 }])
  const failed = assert.rejects(f.invoke(target, { ...review, prompt: 'x'.repeat(700000) }, t.signal), /上限/)
  await drain()
  t.mock.timers.tick(1000)
  await failed
  assert.equal(send.mock.callCount(), 2)
})

test('no replay for ambiguous, charged, partial or permanent failures, development or probes', async t => {
  for (const fields of [
    { dispatch: 'may-have-sent' }, { dispatch: undefined }, { retryable: false }, { retryable: 'true' },
    { status: 'unknown' }, { status: 'refused' }, { reason: 'cancelled' }, { reason: 'invalid-output' },
    { replayed: true }, { usage: { unpriced: true, credits: 0 } }, { text: 'PA' }, { finishReason: 'length' },
    { json: {} }, { response: { id: 'received' } }, { code: 'AUTH' }, { code: undefined }, { retryAfterMs: -1 },
  ]) {
    const send = t.mock.fn(async () => ({ ...unsent, ...fields }))
    await assert.rejects(native(t, send).invoke(target, review, t.signal))
    assert.equal(send.mock.callCount(), 1)
  }
  const lost = t.mock.fn(async () => { throw Object.assign(Error('lost'), unsent) })
  await assert.rejects(native(t, lost).invoke(target, review, t.signal), /不可用/)
  assert.equal(lost.mock.callCount(), 1)
  const send = t.mock.fn(async () => unsent)
  const f = native(t, send)
  for (const job of [develop, { kind: 'probe' }]) await assert.rejects(f.invoke(target, job, t.signal), /调用失败/)
  assert.equal(send.mock.callCount(), 2)
})

test('a deadline, shutdown or changed selection during backoff stops before the next reservation', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  for (const cause of ['deadline', 'shutdown', 'selection']) {
    let current = true
    const cancel = new AbortController()
    const reserve = t.mock.fn()
    const send = t.mock.fn(async () => unsent)
    const f = native(t, send)
    const pending = f.invoke(target, { ...review, reserve }, cancel.signal, () => current)
    await drain()
    if (cause === 'deadline') cancel.abort(new DOMException('expired', 'TimeoutError'))
    else if (cause === 'shutdown') await f.shutdown()
    else { current = false; t.mock.timers.tick(1000) }
    await assert.rejects(pending, cause === 'deadline' ? /超时/ : cause === 'shutdown' ? /取消/ : /配置已变化/)
    assert.equal(send.mock.callCount(), 1)
    assert.equal(reserve.mock.callCount(), 1)
  }
})

test('capability loss, unknown target and stale settings stop before further content is sent', async t => {
  const f = native(t, t.mock.fn(async () => ok('PASS')))
  await assert.rejects(f.invoke(target, review, t.signal, () => false), /配置已变化/)
  for (const [code, reason] of [['CAPABILITY_DENIED', /重新信任/], ['E_MODEL_UNKNOWN', /重新选择/], ['E_ENVELOPE', /接口限制/]]) {
    const rejected = native(t, async () => { throw Object.assign(Error('sensitive'), { code }) })
    await assert.rejects(rejected.invoke(target, review, t.signal), reason)
  }
})

for (const cause of ['caller', 'shutdown', 'idle']) test(`${cause} cancels the active native call and discards its answer`, async t => {
  if (cause === 'idle') t.mock.timers.enable({ apis: ['setTimeout'] })
  const started = Promise.withResolvers(), late = Promise.withResolvers(), cancel = new AbortController()
  const f = native(t, async (_, signal) => { started.resolve(signal); return late.promise })
  const pending = f.invoke(target, cause === 'idle' ? develop : review, cancel.signal)
  const failed = assert.rejects(pending, cause === 'idle' ? DevelopIdleError : /取消/)
  const signal = await started.promise
  if (cause === 'caller') cancel.abort()
  else if (cause === 'shutdown') await f.shutdown()
  else t.mock.timers.tick(600000)
  assert.equal(signal.aborted, true)
  await failed
  late.resolve(ok('PASS'))
})

test('the private channel denies invalid grants, keeps native errors separate from arbitrary peer errors', async t => {
  let calls = 0
  const models = native(t, async () => { calls++; return { ...ok('PASS'), finishReason: 'length' } })
  async function send(job, autonomous = true, invoke = models.invoke) {
    const { env, close } = await openChannel({ selection: { ...target, autonomous }, invoke, current: () => true }, t.signal)
    try {
      const res = await fetch(`http://127.0.0.1:${env.PAA_AGH_PORT}/invoke`, { method: 'POST',
        headers: { Authorization: `Bearer ${env.PAA_AGH_TOKEN}` },
        body: JSON.stringify({ ...job, deadline: Math.floor(Date.now()/1000) + 60 }) })
      return [res.status, await res.text()]
    } finally { close() }
  }
  for (const allowCapture of [null, 1, 'true']) assert.deepEqual(await send({ ...develop, allowCapture }), [502, ''])
  assert.deepEqual(await send({ ...review, allowCapture: true }), [502, ''])
  assert.deepEqual(await send(develop, false), [502, ''])
  assert.deepEqual(await send(develop, true, async () => { throw Error('sensitive') }), [502, ''])
  assert.equal(calls, 0)
  const [code, detail] = await send(review)
  assert.equal(code, 422)
  assert.match(detail, /截断/)
  assert.doesNotMatch(detail, /PASS/)
  assert.equal(calls, 1)
})

test('restarting and failed answers cannot recycle an experiment budget', async t => {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  const reserve = experimentBudget(db)
  for (let n = 0; n < 512; n++) reserve('many', 3000)
  for (let n = 0; n < 8; n++) reserve('large', 2000000)
  const reopened = experimentBudget(db)
  const send = t.mock.fn(async () => ok('PASS'))
  const f = native(t, send)
  const invoke = id => f.invoke(target, { ...review, reserve: estimate => reopened(id, estimate) }, t.signal)
  for (const id of ['large', 'many']) await assert.rejects(invoke(id), /上限/)
  assert.equal(send.mock.callCount(), 0)
  assert.equal(await invoke('different'), 'PASS')
})
