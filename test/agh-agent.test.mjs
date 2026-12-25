import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { DatabaseSync } from 'node:sqlite'
import { mkdtemp, mkdir, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { promisify } from 'node:util'
import { build } from 'esbuild'
import { openChannel } from '../src/agh-channel.js'
import { registerModels } from '../src/agh-models.js'
import { experimentBudget } from '../src/agh-budget.js'
import { main } from '../dist/index.js'

const config = await build({ entryPoints: ['src/agent-config.js'], bundle: true, platform: 'node', format: 'esm',
  loader: { '.py': 'text' }, write: false })
const { agentSelection, validateAgent, validateRun } = await import(`data:text/javascript;base64,${Buffer.from(config.outputFiles[0].contents).toString('base64')}`)

const owner = { id: 'owner', org: 'local', role: 'owner' }
const selection = { engine: 'agh', route: 'account-lab', model: 'qwen/coder' }
const policy = { model: '/weights/Qwen', gpu_num: 1, objective: 'tpot', optimization: 'autonomous', attempts: 3,
  hours: 6, sourceConsent: 'yes', approval: 'manual' }
const automatic = { ...policy, approval: 'auto', executionConsent: 'yes' }
const run = promisify(execFile)

test('only a concrete route/model pair is accepted; no workspace or credentials', () => {
  validateAgent('/agent/test', selection)
  validateAgent('/agent/save', { ...selection, route: 'lab', model: 'qwen/coder' })
  for (const item of [{ workspace: '/old/workspace' }, { model: '' }, { route: '' }, { model: 'a\nb' }, { route: '', model: '' }, { apiKey: 'test' }]) {
    assert.throws(() => validateAgent('/agent/save', { ...selection, ...item }), /INVALID_AGENT/)
  }
  validateRun(policy)
  validateRun(automatic)
  validateRun({ ...automatic, auto_capture: false })
  validateRun({ ...policy, auto_capture: true })
  for (const value of ['true', 1, null]) {
    assert.throws(() => validateRun({ ...automatic, auto_capture: value }), /INVALID_OPTIMIZATION/)
  }
  for (const item of [{ executionConsent: 'no' }, { approval: 'manual' }, { optimization: 'reuse', sourceConsent: 'no' },
    { sourceConsent: 'no' }, { hours: 25 }, { attempts: 6 }]) {
    assert.throws(() => validateRun({ ...automatic, ...item }), /INVALID_OPTIMIZATION/)
  }
  for (const item of [{ attempts: 0 }, { attempts: 6 }, { hours: 25 }, { hours: 1.1 }, { approval: 'auto' },
    { sourceConsent: 'no' }, { optimization: 'reuse' }, { candidate_policy: 'research_only' }, { remoteCommand: 'cmd' }]) {
    assert.throws(() => validateRun({ ...policy, ...item }), /INVALID_OPTIMIZATION/)
  }
})

test('legacy choice migrates once, stale saves cannot override it and a failed probe never switches models', async t => {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  db.exec("CREATE TABLE server(id INTEGER PRIMARY KEY, version TEXT); INSERT INTO server VALUES(1, 'v1')")
  const failed = { invoke: async () => { throw Error('denied') } }
  const legacy = agentSelection(db, owner, failed, true)
  const fresh = agentSelection(db, owner, failed, false)
  assert.equal(fresh.current().engine, 'opencode')
  await assert.rejects(fresh.test(selection, new AbortController().signal), /denied/)
  assert.equal(legacy.current().engine, 'opencode')
  assert.ok(fresh.save('v1', selection))
  assert.equal(legacy.save('v1', { engine: 'opencode' }), false)
  assert.equal(legacy.current().ready, true)
  const other = agentSelection(db, { ...owner, role: 'user' }, failed)
  assert.equal(other.current().ready, false)
  await assert.rejects(other.test(selection), /所有者/)
})

test('old default is pinned only on explicit save, never rebound on later account changes', t => {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  db.exec("CREATE TABLE server(id INTEGER PRIMARY KEY, version TEXT); INSERT INTO server VALUES(1, 'v1')")
  const account = agentSelection(db, owner)
  const old = { workspace: '/old/local', route: '', model: '', engine: 'agh', owner: true, ready: true }
  db.prepare('UPDATE agent_settings SET selection=?').run(JSON.stringify({ engine: 'agh', workspace: old.workspace, route: '', model: '' }))
  assert.equal(account.current().ready, false)
  assert.equal(account.current().legacyDefault, true)
  const version = () => db.prepare('SELECT version FROM server').get().version
  account.save(version(), selection, { ...selection, default: false })
  assert.equal(account.previous(account.current()), undefined)
  account.save(version(), selection, { ...selection, default: true })
  assert.deepEqual(account.previous(account.current()), old)
  assert.ok(!JSON.stringify(account.current()).includes(old.workspace))
  account.save(version(), { ...selection, route: 'other' }, { default: true })
  assert.equal(account.previous(account.current()), undefined)
  account.save(version(), { engine: 'opencode' })
  account.save(version(), selection, selection)
  assert.equal(JSON.stringify(account.previous(account.current())), JSON.stringify(old))
})

test('console denies missing model capability, missing grants and autonomous execution without a managed L3 site', async t => {
  const root = await mkdtemp(join(tmpdir(), 'paa-agent-'))
  process.env.AGH_HOME = root
  for (const key of Object.keys(process.env)) if (key.startsWith('PAA_')) delete process.env[key]
  const services = new Map()
  let dispose
  main.apply({ effect(fn) { dispose = fn() }, services: { register: svc => services.set(svc.name, svc) } })
  t.after(async () => { await dispose(); await rm(root, { recursive: true, force: true }) })
  // A cold health request includes extraction and the runtime's own 20s
  // handshake. It must not consume the next approval's cancellation budget.
  const context = (timeout = 10000) => ({ actor: owner, source: 'client-web', scope: { profileId: 'demo' }, signal: AbortSignal.timeout(timeout) })
  const read = path => services.get('paa.console.read').handler({ path }, context(path === '/v1/health' ? 20000 : 10000))
  const execute = services.get('paa.console.execute')
  const post = async (path, body, key) => {
    const c = context()
    const prepared = await execute.prepare({ path, method: 'POST', body, key }, c)
    return execute.handler({}, { ...c, admission: { prepared, approval: { option: 'allowed-once' } } })
  }
  const before = (await read('/settings')).data
  assert.equal(before.agent.engine, 'agh')
  assert.equal(before.agent.ready, false)
  assert.equal((await read('/agent/models')).status, 422)
  const job = await post('/agent/save', selection)
  assert.equal(job.status, 202)
  assert.equal((await read(`/ai/status/${job.data.job}`)).status, 422)
  assert.deepEqual((await read('/settings')).data.agent, before.agent)
  assert.equal((await post('/v1/paa/runs', policy, crypto.randomUUID())).status, 422)
  const submission = await execute.prepare({ method: 'POST', path: '/v1/paa/runs', body: automatic, key: crypto.randomUUID() }, context())
  assert.match(submission.presentation.title['zh-CN'], /本次实验自动执行/)
  assert.ok(submission.presentation.reviewFields.some(({ value }) => /3 版草稿、6 小时.*SSH 用户权限.*不再逐版询问.*重测同一版/.test(value['zh-CN'])))
  assert.equal((await post('/v1/paa/runs', automatic, crypto.randomUUID())).status, 422)
  for (const suffix of ['0', '6', '../1', '1?run=x']) {
    await assert.rejects(read(`/agent/attempt/20261212-api-${'1'.repeat(24)}/${suffix}`), /PAA_INVALID_PATH|PAA_ROUTE_NOT_ALLOWED/)
  }
  assert.equal((await post('/agent/save', { engine: 'opencode' })).data.settings.agent.engine, 'opencode')
  assert.equal((await post('/v1/paa/runs', policy, crypto.randomUUID())).status, 422)
  // A previously saved grant must activate the packaged private AGH engine.
  const data = join(root, 'data/paa')
  const filename = (await readdir(data, { recursive: true })).find(name => name.endsWith('settings.db'))
  const db = new DatabaseSync(join(data, filename))
  try {
    const agents = agentSelection(db, owner)
    assert.ok(agents.save(db.prepare('SELECT version FROM server').get().version, selection))
  } finally { db.close() }
  assert.equal((await services.get('paa.console.read').handler({ path: '/agent/models' },
    { ...context(), actor: { ...owner, role: 'user', id: 'member' } })).status, 403)
  assert.equal((await read('/settings')).data.agent.ready, true)
  assert.equal((await read('/v1/health')).data.status, 'ok')
  assert.equal((await read(`/agent/attempt/20261212-api-${'1'.repeat(24)}/1`)).status, 404)
  assert.equal((await post('/v1/paa/runs', policy, crypto.randomUUID())).status, 422)
  if (process.platform !== 'win32') {
    const files = await readdir(data, { recursive: true })
    const python = join(data, files.find(name => name.endsWith('/bin/python3.12')))
    const engine = join(data, files.find(name => name.endsWith('/api/run_control.py')), '../..')
    await run(python, ['-I', '-B', resolve('test/stage-path.py')], { cwd: engine, env: { PATH: '/usr/bin:/bin' }, timeout: 15000 })
  }
})

test('host engine calls the private AGH channel and keeps upstream reviewer and approval gates', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'paa AGH-'))
  const life = new AbortController()
  t.after(async () => { life.abort(); await rm(dir, { recursive: true, force: true }) })
  const module = join(dir, 'install.mjs')
  await build({ entryPoints: ['src/agh-host.js'], bundle: true, platform: 'node', format: 'esm', loader: { '.py': 'text' }, outfile: module })
  const { pathToFileURL } = await import('node:url')
  const { installAgent } = await import(pathToFileURL(module))
  const engine = join(dir, 'engine')
  await mkdir(engine)
  await Promise.all([run('tar', ['-xzf', `dist/${process.platform}-${process.arch}.tar.gz`, '-C', dir]),
    run('tar', ['-xzf', 'dist/engine.tar.gz', '-C', engine])])
  const inference = join(dir, 'inference.mjs')
  await build({ entryPoints: ['src/inference-host.js'], bundle: true, platform: 'node', format: 'esm', loader: { '.py': 'text' }, outfile: inference })
  await (await import(pathToFileURL(inference))).installInference(engine, true)
  await installAgent(engine)
  await mkdir(join(engine, 'data'))
  const python = join(dir, process.platform === 'win32' ? 'python.exe' : 'bin/python3.12')
  let current = true
  const calls = []
  const source = 'context/srt/layers/example.py'
  const pages = []
  const adapter = registerModels({ profileRuntime: { register(def) {
    const runtime = def.start({ ready() {}, onShutdown() {}, signal: life.signal, models: {
      async list() { return [{ ...selection, api: 'openai-completions', contextWindow: 128000, maxOutputTokens: 8192 }] },
      async invoke({ label, target, messages, output }) {
        assert.deepEqual(target, { route: selection.route, model: selection.model })
        const prompt = messages[0].content[0].text
        calls.push(label)
        if (label === 'paa.develop') {
          assert.equal(output, 'json')
          const page = JSON.parse(prompt).pages
          const files = Object.fromEntries(page.map(({ path, text }) => [path, text]))
          pages.push(files)
          const repaired = pages.some(p => p['context/task.md']?.includes('wrong dtype') && p['draft/patch.py'] === 'def f(): return 1')
          const json = files[source] ? { 'plan.json': '{}', 'patch.py': `def f(): return ${repaired ? 2 : 1}`, 'functions.py': 'def case(): pass' }
            : { read: { path: source, offset: 0 }, notes: '核对源码' }
          return { status: 'ok', finishReason: 'stop', json, text: JSON.stringify(json) }
        }
        const text = prompt.includes('zero_errors') ? 'PASS'
          : JSON.stringify({ decision: prompt.includes('HOLD_TEST') ? 'HOLD' : 'PASS', reason: 'evidence' })
        return { status: 'ok', finishReason: 'stop', text, usage: { tokens: { input: 8, output: 2, cacheRead: 3, cacheWrite: 1 } } }
      },
    } })
    return { get: () => runtime }
  } } })
  const bound = { ...selection, autonomous: false }
  const ledger = new DatabaseSync(':memory:')
  t.after(() => ledger.close())
  const { env } = await openChannel({ selection: bound, current: () => current, invoke: adapter.invoke,
    reserve: experimentBudget(ledger) }, life.signal)
  const url = `http://127.0.0.1:${env.PAA_AGH_PORT}/invoke`
  const payload = { kind: 'develop', prompt: 'test', runId: `20261212-api-${'1'.repeat(24)}`, deadline: Math.floor(Date.now() / 1000) + 5 }
  const send = (token, data) => fetch(url, { method: 'POST', headers: { Authorization: 'Bearer ' + token }, body: JSON.stringify(data) })
  assert.equal((await send('invalid', payload)).status, 403)
  assert.equal((await send(env.PAA_AGH_TOKEN, payload)).status, 502)
  assert.deepEqual(calls, [])
  bound.autonomous = true
  await run(python, ['-I', '-B', resolve('test/agh-flow.py')], { cwd: engine, env: { ...process.env, ...env }, timeout: 15000 })
  await run(python, ['-I', '-B', resolve('test/agh-auto.py')], { cwd: engine, env: { ...process.env, ...env }, timeout: 15000 })
  assert.equal(calls.filter(label => label === 'paa.review').length, 3)
  assert.equal(pages.filter(p => p[source] === 'def forward(): return 0').length, 2)
  const usage = ledger.prepare('SELECT * FROM agent_usage WHERE run=?').get(payload.runId)
  assert.equal(usage.calls, calls.length)
  assert.equal(usage.tokens, 42)
  current = false
  assert.equal((await send(env.PAA_AGH_TOKEN, { ...payload, kind: 'review' })).status, 502)
  await rm(join(engine, 'api', 'agh_flow.py'))
  await rm(join(engine, 'api', 'agh_runs.py'))
  await rm(join(engine, 'api/agh_demand.py'))
  await rm(join(engine, 'api', 'agh_remote.py'))
  await writeFile(join(engine, 'api/opencode_stage.py'), 'unreviewed')
  await assert.rejects(installAgent(engine), /PAA_AGENT_VERSION/)
})
