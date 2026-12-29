import { after, test } from 'node:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { main } from '../dist/index.js'
import { execute } from '../src/transport.js'
import { validKeyPath } from '../src/local-path.js'
import { prepareUpload } from '../src/dataset-upload.js'
import { createHash } from 'node:crypto'

const services = new Map()
const home = await mkdtemp(join(tmpdir(), 'PAA 工作区-'))
process.env.AGH_HOME = home
for (const key of Object.keys(process.env)) if (key.startsWith('PAA_')) delete process.env[key]
let dispose
main.apply({ effect(setup) { dispose = setup() }, services: { register: service => services.set(service.name, service) } })
after(async () => {
  await dispose()
  await rm(home, { recursive: true, force: true })
})
const read = services.get('paa.console.read')
const effect = services.get('paa.console.execute')
const path = '/v1/paa/runs'
const run = `${path}/20261212-api-${'1'.repeat(24)}`
const signal = new AbortController().signal
const operator = { source: 'client-web', actor: { role: 'user' }, scope: { profileId: 'bridge' }, signal }

test('rejects off-service, traversal and unapproved calls before accessing PAA', async () => {
  for (const invalid of ['//example.org', `${run}/%2e%2e`, `${path}/a%2Fb`, `${run}/pause`, `${run}/report?target=x`, '/docs']) {
    await assert.rejects(read.handler({ path: invalid }, operator), /PAA_/)
  }
  await assert.rejects(read.handler({ path }, { ...operator, actor: { role: 'agent' } }), /WORKBENCH/)
  await assert.rejects(effect.handler({ method: 'DELETE', path: run, approved: true }, operator), /ADMISSION/)
  await assert.rejects(effect.prepare({ method: 'POST', path: `${run}/s6/review` }, operator), /ROUTE/)
  await assert.rejects(effect.prepare({ method: 'POST', path, body: { model: 'Qwen', gpu_num: 1, objective: 'tpot' } }, operator), /ROUTE/)
})

test('the local runtime installer requires approval and cannot accept a source or path override', async () => {
  const input = { method: 'POST', path: '/runtime/install' }
  await assert.rejects(read.handler({ path: input.path }, operator), /ROUTE/)
  for (const body of [{ url: 'https://example.org/archive' }, { path: '/tmp/python' }, { platform: 'linux-x64' }]) {
    await assert.rejects(effect.prepare({ ...input, body }, operator), /ROUTE/)
  }
  const prepared = await effect.prepare(input, operator)
  assert.match(prepared.presentation.title.en, /local Python runtime/)
  await assert.rejects(effect.handler(input, { ...operator, admission: { prepared } }), /ADMISSION/)
})

test('environment plans accept only pinned origins and never grant a free-form install or delete', async () => {
  const draft = { host: 'gpu-1', user: 'worker', port: 22, key: '', mode: 'fresh', base: '/data',
    sourcePath: '', python: '', delivery: 'host', mirror: 'tsinghua' }
  const prepare = (action, body) => effect.prepare({ path: `/environment/${action}`, method: 'POST', body }, operator)
  const plan = await prepare('plan', draft)
  assert.match(plan.presentation.title.en, /read-only/)
  await assert.rejects(effect.handler(plan.input, operator), /ADMISSION/)
  for (const change of [{ mirror: 'https://example.org' }, { host: '-Fproxy' }, { base: '/data/../etc' },
    { delivery: 'shell' }, { sourcePath: 'relative' }, { mode: 'controller' }, { commit: 'master' }, { packages: [] }]) {
    await assert.rejects(prepare('plan', { ...draft, ...change }), /PAA_/)
  }
  const planHash = 'a'.repeat(64)
  await assert.rejects(prepare('start', { planHash, ...draft }), /PAA_/)
  await assert.rejects(prepare('remove', { planHash, id: '/data' }), /PAA_/)
  await assert.rejects(prepare('start', { planHash }), /计划/)
  await assert.rejects(prepare('remove', { planHash, id: 'b'.repeat(64) }), /计划/)
  assert.deepEqual((await read.handler({ path: '/environment/current' }, operator)).data, { status: 'idle' })
  await assert.rejects(read.handler({ path: '/environment/status/malformed' }, operator), /ROUTE/)
})

test('server settings only accept typed SSH fields, never shell input, credentials or local programs', async () => {
  const body = { host: 'gpu-1', user: 'worker', port: 22, key: '' }
  const prepare = draft => effect.prepare({ path: '/settings/connect', method: 'POST', body: draft }, operator)
  for (const invalid of [{ host: '-oProxyCommand=x' }, { host: 'host; echo' }, { user: '-bad' }, { port: 65536 },
    { port: 0 }, { key: 'relative' }, { password: 'no' }, { opencode: '/bin/sh' }]) {
    await assert.rejects(prepare({ ...body, ...invalid }), /PAA_/)
  }
  const input = { path: '/settings/save', method: 'POST', body: {
    ...body, mode: 'ssh', site: '/srv/site.json', reference: '/srv/ref', runs: '/srv/runs',
    driver: '/srv/source-override-code/bin/run.py',
  } }
  for (const invalid of [{ driver: '/usr/bin/python' }, { reference: '/srv/runs/' }, { runs: '/../tmp' }, { site: 'a' }]) {
    await assert.rejects(effect.prepare({ ...input, body: { ...input.body, ...invalid } }, operator), /PAA_/)
  }
  await assert.rejects(read.handler({ path: '/settings/check' }, operator), /ROUTE/)
  await assert.rejects(read.handler({ path: '/internal/busy' }, operator), /ROUTE/)
  const before = await read.handler({ path: '/settings' }, operator)
  const prepared = await effect.prepare(input, operator)
  await assert.rejects(effect.handler(input, { ...operator, admission: { prepared } }), /ADMISSION/)
  assert.deepEqual(await read.handler({ path: '/settings' }, operator), before)
})

test('SSH keys use host syntax, never the browser or the remote model path syntax', async () => {
  for (const key of ['C:\\Users\\测试 用户\\.ssh\\id_ed25519', 'D:/keys/worker key']) {
    assert.ok(validKeyPath(key, 'win32'), key)
    assert.ok(!validKeyPath(key, 'linux'), key)
    assert.ok(!validKeyPath(key, 'darwin'), key)
  }
  for (const key of ['C:relative', '/keys/a', '\\keys\\a', '\\\\host\\share\\key', '\\\\?\\C:\\key',
    'C:\\a\\..\\key', 'C:\\a\\.\\key', 'C:\\keys\\NUL.txt', 'D:\\keys\\key:other', 'C:\\key.', 'C:\\key ', 'C:\\bad\\key\n']) {
    assert.ok(!validKeyPath(key, 'win32'), key)
  }
  const draft = { host: 'gpu-test', user: '', port: 22, key: process.platform === 'win32' ? 'C:\\Users\\用户 1\\.ssh\\id_ed25519' : '/home/用户 1/.ssh/id_ed25519',
    modelPath: '/mnt/models', python: '/opt/sglang/bin/python', sourcePath: '', site: '', reference: '', runs: '' }
  const inspect = body => effect.prepare({ method: 'POST', path: '/setup/inspect', body }, operator)
  const { input, presentation } = await inspect(draft)
  assert.equal(input.body.key, draft.key)
  assert.ok(presentation.reviewFields.some(field => field.value === draft.key))
  await assert.rejects(inspect({ ...draft, modelPath: 'C:\\models' }), /INVALID_SITE/)
  await assert.rejects(inspect({ ...draft, python: 'D:/venv/python.exe' }), /INVALID_SITE/)
  await assert.rejects(inspect({ ...draft, sourcePath: 'D:/sglang' }), /INVALID_SITE/)
  await assert.rejects(inspect({ ...draft, sourcePath: '/data/../sglang' }), /INVALID_SITE/)
  const pin = { sourcePath: '/mnt/推理 服务/sglang/python', sourceHash: 'e'.repeat(64) }
  await inspect({ ...draft, sourcePath: '/mnt/推理 服务/sglang' })
  await assert.rejects(inspect({ ...draft, ...pin }), /INVALID_SITE/)
  const install = body => effect.prepare({ method: 'POST', path: '/setup/install', body: { ...draft, ...body } }, operator)
  await assert.rejects(install({ kbId: 'default' }), /INVALID_SITE/)
  const sharedPaths = '/data/共享 算子\n/opt/lib/ops.py'
  for (const request of [body => inspect({ ...draft, ...body }), install]) {
    const { presentation } = await request({ sourcePath: pin.sourcePath, ...(request === install && pin), sharedPaths })
    for (const path of sharedPaths.split('\n')) assert.ok(presentation.reviewFields.some(field => field.value === path))
    for (const invalid of ['', 'relative', '/a/../b', '/a\n/a', '/a\n', '/', '/etc/\u202Epy',
      Array.from({ length: 9 }, (_, n) => `/path/${n}`).join('\n')]) {
      await assert.rejects(request({ ...pin, sharedPaths: invalid }), /INVALID_SHARED_PATHS/)
    }
    await assert.rejects(request({ sharedPaths }), /INVALID_SHARED_PATHS/)
  }
  const start = body => effect.prepare({ method: 'POST', path: '/tune/start',
    body: { level: 'L2', python: draft.python, model: '/mnt/models/demo', gpu: 0, ...body } }, operator)
  assert.equal((await start({ ...pin, sharedPaths })).input.body.sharedPaths, sharedPaths)
  await assert.rejects(start({ sharedPaths }), /INVALID_SHARED_PATHS/)
  for (const submit of [install, start]) {
    const { presentation } = await submit(pin)
    for (const value of Object.values(pin)) assert.ok(presentation.reviewFields.some(field => field.value === value))
    for (const invalid of [{ sourcePath: pin.sourcePath }, { sourceHash: pin.sourceHash }, { ...pin, sourceHash: 'bad' },
      { ...pin, python: '' }, { ...pin, sourcePath: '../sglang' }, { ...pin, PYTHONPATH: '/tmp' }]) {
      await assert.rejects(submit(invalid), /PAA_INVALID_/)
    }
  }
})

test('public catalog is offline, read-only, and contains only the projected reference fields', async () => {
  const scoped = { ...operator, actor: { role: 'user', org: 'org', id: '用户' } }
  const query = path => read.handler({ path }, scoped)
  const [book, health] = await Promise.all([query('/knowledge/public'), query('/v1/health')])
  assert.equal(health.status, 200, JSON.stringify(health))
  assert.equal(health.data.status, 'ok')
  assert.equal(book.status, 200, book.data.detail)
  assert.equal(book.data.license, 'CC0-1.0')
  assert.equal(new Set(book.data.items.map(item => item.id)).size, 905)
  assert.equal(new Set(book.data.items.map(item => item.category)).size, 20)
  assert.ok(Buffer.byteLength(JSON.stringify(book)) < read.maxResultBytes)
  for (const item of book.data.items) {
    assert.deepEqual(Object.keys(item).sort(), ['category', 'id', 'summary', 'title'])
    assert.match(item.id, /^lxe:/)
  }
  for (const action of ['list', 'preview', 'download/default', 'inspect/default']) {
    await assert.rejects(query(`/kb/${action}`), /ROUTE/)
  }
  for (const action of ['upload', 'select', 'validate', 'delete']) {
    await assert.rejects(effect.prepare({ method: 'POST', path: `/kb/${action}`, body: {} }, scoped), /ROUTE/)
  }
  await assert.rejects(effect.prepare({ method: 'POST', path: '/knowledge/public' }, scoped), /ROUTE/)
})

test('preflight and both task routes preserve the same model reference across approval', async () => {
  const probe = model => `${path}/preflight?model=${encodeURIComponent(model)}&gpu_num=2`
  const start = (route, model) => effect.prepare({ method: 'POST', path: route,
    ...(route === path && { key: crypto.randomUUID() }), body: { model, gpu_num: 2, objective: 'tpot' } }, operator)
  for (const model of ['/mnt/.cache/模型 库/A+B@2/', 'Qwen/Qwen3.5-9B', '/' + 'a'.repeat(4094)]) {
    assert.equal((await read.handler({ path: probe(model) }, operator)).status, 503)
    for (const route of [path, '/v1/tasks']) {
      const prepared = await start(route, model)
      assert.equal(prepared.input.body.model, model)
      assert.equal(prepared.presentation.reviewFields.filter(field => field.label['zh-CN']?.startsWith('模型')).map(f => f.value).join(''), model)
    }
  }
  for (const model of ['/', '/a//b', '/a/./b', '/a/../b', '/a/%2e%2e/b', 'a/b', '/a/$x', '/a\\b', '/a?x', '/' + 'a'.repeat(4095)]) {
    await assert.rejects(read.handler({ path: probe(model) }, operator), /PREFLIGHT/)
    for (const route of [path, '/v1/tasks']) await assert.rejects(start(route, model), /ROUTE/)
  }
  await assert.rejects(read.handler({ path: probe('/models/X') + '&model=other' }, operator), /PREFLIGHT/)
})

test('creation grants are closed and S3 capture is independent of code execution', async () => {
  const base = { model: '/weights/Qwen', gpu_num: 1, objective: 'tpot' }
  const prepare = (route, body) => effect.prepare({ method: 'POST', path: route, body,
    ...(route === path && { key: crypto.randomUUID() }) }, operator)
  const fields = async (route, body) => (await prepare(route, body)).presentation.reviewFields
    .map(({ label, value }) => ({ label: label['zh-CN'] ?? label, value: value['zh-CN'] ?? value }))
  const capture = review => review.find(field => field.label === 'S3 自动补采').value
  for (const route of [path, '/v1/tasks']) {
    for (const change of [{ autoCapture: true }, { candidate_policy: 'research_only' }, { candidate_policy: 'reuse' },
      { capture_policy: 'on_demand' }, { auto_capture: false, capture_policy: 'on_demand' },
      ...['once', 'replay', null, 1, true].map(capture_policy => ({ auto_capture: true, capture_policy })),
      { task_managed: true }, { task_owner: 't_123456789abc' }, { optimization: 'reuse' }, { token: 'private' },
      ...[null, 1, 0, 'true', 'false', undefined].map(auto_capture => ({ auto_capture }))]) {
      await assert.rejects(prepare(route, { ...base, ...change }), /PAA_INVALID/)
    }
    for (const body of [base, { ...base, auto_capture: false }]) assert.match(capture(await fields(route, body)), /未授权/)
    const review = await fields(route, { ...base, auto_capture: true })
    assert.match(capture(review), /GPU.*原版.*最多一次.*不授权执行生成代码/)
    const multi = await fields(route, { ...base, auto_capture: true, capture_policy: 'on_demand' })
    assert.match(capture(multi), /多次按需补采.*离线分析.*GPU.*完整回放原版.*不授权执行生成代码/)
    assert.ok(review.some(({ value }) => /公开经验.*不复用预置补丁/.test(value)))
  }
  const policy = { ...base, optimization: 'autonomous', attempts: 3, hours: 6,
    sourceConsent: 'yes', approval: 'manual', auto_capture: true }
  const manual = await fields(path, policy)
  assert.match(capture(manual), /最多一次/)
  assert.ok(manual.some(({ value }) => /静态检查.*逐版人工批准/.test(value)))
  const onDemand = await fields(path, { ...policy, capture_policy: 'on_demand' })
  assert.match(capture(onDemand), /多次按需补采/)
  assert.ok(onDemand.some(({ value }) => /逐版人工批准/.test(value)))
  const automatic = await fields(path, { ...policy, approval: 'auto', executionConsent: 'yes', auto_capture: false })
  assert.match(capture(automatic), /未授权/)
  assert.ok(automatic.some(({ value }) => /静态检查.*不再逐版询问/.test(value)))
  for (const change of [{ optimization: 'reuse', sourceConsent: 'no' }, { candidate_policy: 'research_only' },
    { auto_capture: 1 }, { executionConsent: 'yes' }, { sourceConsent: 'no' }]) {
    await assert.rejects(prepare(path, { ...policy, ...change }), /INVALID_OPTIMIZATION/)
  }
  await assert.rejects(prepare('/v1/tasks', policy), /INVALID_TASK/)
  for (const route of [`${run}/resume`, '/v1/tasks/t_123456789abc/approve?decision=continue']) {
    const review = await fields(route, {})
    assert.ok(review.some(({ value }) => /不新增或重置 S3 补采授权/.test(value)))
    for (const change of [{ auto_capture: true }, { candidate_policy: 'reuse' }, { approval: 'auto' }]) {
      await assert.rejects(prepare(route, change), /ROUTE/)
    }
  }
})

test('English approvals retain execution and capture limits without translating request values', async () => {
  const body = { model: '/weights/运行中', gpu_num: 1, objective: 'tpot', optimization: 'autonomous',
    attempts: 3, hours: 6, sourceConsent: 'yes', approval: 'auto', executionConsent: 'yes', auto_capture: false }
  const request = { method: 'POST', path, key: crypto.randomUUID(), body }
  const { presentation, input } = await effect.prepare(request, operator)
  assert.deepEqual(input.body, body)
  assert.deepEqual((await effect.prepare(request, operator)).presentation, presentation)
  assert.match(presentation.title.en, /GPU/)
  assert.match(presentation.title['zh-CN'], /本次实验/)
  assert.ok(presentation.reviewFields.length <= 16)
  const fields = presentation.reviewFields.map(({ label, value }) => ({ label: label.en ?? label, value: value.en ?? value }))
  assert.ok(fields.some(f => f.value === body.model))
  assert.ok(fields.some(f => /3.*6.*SSH.*sandbox/.test(f.value)))
  assert.ok(fields.some(f => /GPU.*not authorized/.test(f.value)))
  assert.doesNotMatch(JSON.stringify(fields).replace(body.model, ''), /\p{Script=Han}/u)
  const review = await effect.prepare({ method: 'POST', path: `${run}/s5/review`,
    body: { finding: '评测数据', confirmation: '已完成' } }, operator)
  assert.deepEqual(review.presentation.reviewFields.slice(-2).map(f => f.value), ['评测数据', '已完成'])
})

test('API task defaults, field limits and boolean capture survive admission without AGH policy fields', async t => {
  const path = '/v1/tasks'
  const base = { model: 'Qwen/Qwen3.5-9B', objective: 'tpot' }
  const prepare = body => effect.prepare({ method: 'POST', path, body }, operator)
  for (const change of [{ objective: 'throughput' }, { base_image: 'other' }, { gpu_num: 0 }, { gpu_num: '1' },
    { gpu_num: 1.2 }, { budget_minutes: 9 }, { budget_minutes: 4321 }, { budget_minutes: 20.5 }, { budget_minutes: '30' }]) {
    await assert.rejects(prepare({ ...base, ...change }), /INVALID_TASK/)
  }
  const sent = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(new URL(url).pathname, path)
    sent.push(JSON.parse(init.body))
    return Response.json({ detail: 'GPU 忙' }, { status: 409 })
  })
  const bodies = [base, { ...base, budget_minutes: 10, auto_capture: false },
    { ...base, auto_capture: true, capture_policy: 'on_demand' },
    { ...base, gpu_num: 2, budget_minutes: 4320, base_image: 'sglang:baseline', auto_capture: true }]
  for (const body of bodies) {
    const prepared = await prepare(body)
    const result = await effect.handler({}, { ...operator, admission: { prepared, approval: { option: 'allowed-once' } } })
    assert.equal(result.status, 409)
  }
  assert.deepEqual(sent, bodies)
})

test('only the prepared request is dispatched, preserving key, GPU count and backend refusal', async t => {
  const key = crypto.randomUUID()
  const body = { model: 'Qwen/Qwen3.5-9B', gpu_num: 1, objective: 'tpot', auto_capture: true }
  const prepared = await effect.prepare({ method: 'POST', path, body, key }, operator)
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(new URL(url).pathname, path)
    assert.equal(new URL(url).hostname, '127.0.0.1')
    assert.ok(init.headers.Authorization.startsWith('Bearer '))
    assert.equal(init.method, 'POST')
    assert.equal(init.redirect, 'error')
    assert.equal(init.headers['Idempotency-Key'], key)
    assert.deepEqual(JSON.parse(init.body), body)
    return Response.json({ detail: 'GPU 忙' }, { status: 409 })
  })
  await assert.rejects(effect.handler(prepared.input, { ...operator, admission: { prepared } }), /ADMISSION/)
  const reply = await effect.handler({ path: run, method: 'DELETE' }, { ...operator, admission: { prepared, approval: { option: 'allowed-once' } } })
  assert.deepEqual(reply, { status: 409, data: { detail: 'GPU 忙' } })
})

test('S7 downloads preserve binary ZIP and patch bytes and reject invalid filenames', async t => {
  const bytes = Uint8Array.of(0, 128, 255, 10, 13)
  let header
  t.mock.method(globalThis, 'fetch', async () => new Response(bytes, { headers: { 'content-disposition': header } }))
  const download = filename => {
    header = `attachment; filename="${filename}"`
    return read.handler({ path: `${run}/s7/patch` }, operator)
  }
  for (const filename of ['dev-ab12-runtime.zip', 'lt-small-dense.patch']) {
    const { data } = await download(filename)
    assert.equal(data.filename, filename)
    assert.deepEqual(Buffer.from(data.base64, 'base64'), Buffer.from(bytes))
  }
  await assert.rejects(download('../patch.zip'), /INVALID_ATTACHMENT/)
})

test('replays only an explicit once-approved operation and never an ambiguous result', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  for (const approvalStatus of ['allowed', 'rejected', 'withdrawn', 'expired', undefined]) {
    const calls = []
    const input = { method: 'POST', path: `${run}/s1/review`, body: { decision: 'stop' } }
    const attempt = execute({
      effect(name, payload, { operationId }) {
        calls.push([name, payload, operationId])
        return calls.length === 1 ? { state: 'approval-required' } : { state: 'completed', output: { status: 200, data: { decision: 'stop' } } }
      },
      readOperation(name, id) {
        assert.deepEqual([name, input, id], calls[0])
        return { state: 'approval-required', approvalStatus }
      },
    }, input, signal, () => {})
    await Promise.resolve()
    t.mock.timers.tick(1000)
    if (approvalStatus === 'allowed') {
      assert.equal((await attempt).data.decision, 'stop')
      assert.deepEqual(calls[0], calls[1])
    } else {
      await assert.rejects(attempt, /未获得/)
      assert.equal(calls.length, 1)
    }
  }
  await assert.rejects(execute({ effect: () => ({ state: 'unknown' }) }, {}, signal), /尚不明确/)
})

test('operator scope cannot supply arbitrary tuning flags', async () => {
  const other = { ...operator, actor: { id: 'other', role: 'user' } }
  const body = { model: '/srv/model', python: '/opt/sg/bin/python', gpu: 0, level: 'L1' }
  for (const invalid of [{ flags: '--trust-remote-code' }, { gpu: -1 }, { level: 'vllm' }, { model: '../data' }]) {
    await assert.rejects(effect.prepare({ method: 'POST', path: '/tune/start', body: { ...body, ...invalid } }, operator), /INVALID_ACTION/)
  }
  const start = await effect.prepare({ method: 'POST', path: '/tune/start', body }, other)
  const refusal = await effect.handler(start.input, { ...other, admission: { prepared: start, approval: { option: 'allowed-once' } } })
  assert.match(refusal.data.detail, /初始化/)
  await assert.rejects(read.handler({ path: '/setup/install' }, operator), /ROUTE/)
  await assert.rejects(read.handler({ path: '/tune/start' }, operator), /ROUTE/)
})

test('first S0 only accepts an exact plan and requires a distinct bound registration approval', async () => {
  const { items } = (await read.handler({ path: '/datasets' }, operator)).data
  const draft = { model: '/srv/模型 7B', gpus: '0,2', datasetId: items.find(item => item.builtin).id, nsys: '', port: 30030 }
  const prepare = (verb, body) => effect.prepare({ method: 'POST', path: `/l3/${verb}`, body }, operator)
  const planHash = 'a'.repeat(64)
  const confirm = { id: 'b'.repeat(32), seal: 'c'.repeat(64) }
  const plan = { ...draft, planHash }
  for (const change of [{ port: 80 }, { port: 65536 }, { port: '30030' }, { gpus: '0,0' }, { gpus: '3,1' },
    { gpus: '00' }, { gpus: 0 }, { gpus: '1,' }, { gpus: '1;echo 2' }, { model: 'Qwen' },
    { nsys: 'local' }, { gsmPath: '/data/gsm8k' }, { datasetId: '0'.repeat(64) }, { python: '/tmp/python' },
    { serverArgs: '--trust-remote-code' }, { planHash: '' }, { planHash: 'a'.repeat(63) }]) {
    await assert.rejects(prepare('start', { ...plan, ...change }), /INVALID_ACTION/)
  }
  await assert.rejects(prepare('check', plan), /INVALID_ACTION/)
  await assert.rejects(prepare('start', draft), /INVALID_ACTION/)
  await assert.rejects(prepare('activate', { ...confirm, reference: '/tmp/other' }), /INVALID_ACTION/)
  await assert.rejects(prepare('activate', { ...confirm, seal: '../run' }), /INVALID_ACTION/)
  for (const name of ['start', 'activate', 'verify']) {
    await assert.rejects(read.handler({ path: `/l3/${name}` }, operator), /ROUTE/)
  }
  const start = await prepare('start', plan)
  assert.match(start.presentation.title['zh-CN'], /1319.*41/)
  for (const value of [draft.model, draft.gpus, draft.datasetId, planHash, '30030']) {
    assert.ok(start.presentation.reviewFields.some(field => field.value === value))
  }
  for (const operation of [start, await prepare('activate', confirm), await prepare('check', draft)]) {
    await assert.rejects(effect.handler(operation.input, operator), /ADMISSION/)
    const ctx = { ...operator, admission: { prepared: operation, approval: { option: 'allowed-once' } } }
    const refused = await effect.handler(operation.input, ctx)
    assert.equal(refused.status, 422)
    assert.match(refused.data.detail, /初始化/)
  }
})

test('approved imports use canonical business inputs, deduplicate and stay private to one principal', async () => {
  const query = async (path, actor = operator) => (await read.handler({ path }, actor)).data
  const prepare = (path, body) => effect.prepare({ path, method: 'POST', body }, operator)
  const apply = (prepared, actor = operator) => effect.handler(prepared.input, {
    ...actor, admission: { prepared, approval: { option: 'allowed-once' } },
  })
  const peer = { ...operator, actor: { role: 'user', id: 'peer', org: 'team' } }
  const [gsm] = (await query('/datasets')).items
  await assert.rejects(prepare('/datasets/remove', { datasetId: gsm.id }), /INVALID_ACTION/)
  await assert.rejects(prepare('/datasets/deploy', { datasetId: '../run' }), /INVALID_ACTION/)
  const messages = [{ role: 'system', content: '保留空格 ' }, { role: 'user', content: '天气' }]
  const input = new File([`\uFEFF{"question":"示例问题","answer":"标签","flags":"--untrusted"}\r\n\n${JSON.stringify({ messages })}`], '业务.jsonl')
  const body = await prepareUpload(input, query)
  const request = await prepare('/datasets/upload', body)
  assert.doesNotMatch(JSON.stringify(request), /示例问题|标签|--untrusted|天气/)
  await assert.rejects(effect.handler(request.input, operator), /ADMISSION/)
  assert.equal((await apply(request, peer)).status, 422)
  const changed = await prepare('/datasets/upload', { ...body, name: 'changed.json' })
  assert.equal((await apply(changed)).status, 422)
  assert.deepEqual((await query('/datasets')).items, [gsm])
  const saved = (await apply(request)).data
  const rows = [{ prompt: '示例问题' }, { messages }]
  const canonical = JSON.stringify(rows)
  const id = createHash('sha256').update(canonical).digest('hex')
  assert.deepEqual(saved.item, { id, name: input.name, count: 2, bytes: Buffer.byteLength(canonical), builtin: false })
  assert.deepEqual((await query('/datasets', peer)).items, [gsm])
  const again = await prepareUpload(new File([canonical], 'duplicate.json'), query)
  const duplicate = await apply(await prepare('/datasets/upload', again))
  assert.deepEqual(duplicate.data, { item: saved.item, reused: true })
  const tune = { datasetId: id, samples: 2, level: 'L1', model: '/models/test', gpu: 0, python: '/usr/bin/python3' }
  const consent = await prepare('/tune/start', tune)
  assert.ok(consent.presentation.reviewFields.some(field => field.value.en?.includes(input.name) && field.value['zh-CN'].includes(input.name)))
  for (const change of [{ samples: 0 }, { samples: 1.1 }, { samples: 10001 }, { datasetId: '/data/model' }, { datasetName: 'other' }]) {
    await assert.rejects(prepare('/tune/start', { ...tune, ...change }), /INVALID_ACTION/)
  }
  assert.equal((await apply(await prepare('/datasets/deploy', { datasetId: id }))).status, 422)
  const removal = await prepare('/datasets/remove', { datasetId: id })
  assert.equal((await apply(removal, peer)).status, 422)
  assert.deepEqual((await query('/datasets')).items, [gsm, saved.item])
  assert.equal((await apply(removal)).status, 200)
  assert.deepEqual((await query('/datasets')).items, [gsm])
})

test('invalid datasets fail before any upload; row errors do not echo business data', async () => {
  for (const [source, name, error] of [
    ['[]', 'a.json', /10000/], ['{}', 'a.zip', /jsonl/], ['{"prompt":""}', 'a.json', /第 1/],
    ['{"prompt":"ok"}\nprivate', 'a.jsonl', /第 2 行/], [new Uint8Array([255]), 'a.json', /UTF-8/],
    ['{"messages":[{"role":"assistant","content":"private"}]}', 'a.json', /user/],
    ['{"prompt":"a","question":"b"}', 'a.json', /一种/], [new Uint8Array(4194305), 'a.json', /4 MiB/],
    [JSON.stringify(Array(10001).fill({ prompt: 'a' })), 'a.json', /10000/],
  ]) {
    await assert.rejects(prepareUpload(new File([source], name), assert.fail), e => error.test(e.message) && !e.message.includes('private'))
  }
})
