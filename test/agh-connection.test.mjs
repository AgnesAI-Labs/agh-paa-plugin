import test from 'node:test'
import assert from 'node:assert/strict'
import childProcess from 'node:child_process'
import { syncBuiltinESMExports } from 'node:module'
import { PassThrough } from 'node:stream'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { main } from '../dist/index.js'

const actor = { role: 'user', id: 'researcher', org: 'lab' }
const login = { host: 'gpu.invalid', user: 'worker', port: 2222, key: '' }
const site = { ...login, modelPath: '/models', python: '/venv/bin/python', sourcePath: '/sg/python',
  sourceHash: '1'.repeat(64), site: '/site.json', reference: '/ref', runs: '/custom' }

function session(t, principal = actor) {
  const context = { source: 'client-web', actor: principal, scope: { profileId: 'lab' }, signal: new AbortController().signal }
  const services = new Map()
  main.apply({ effect(start) { t.after(start()) }, services: { register: item => services.set(item.name, item) } })
  const effect = services.get('paa.console.execute')
  const read = (path, revision) => services.get('paa.console.read').handler({ path, revision }, context)
  const prepare = (path, body = {}, revision) => effect.prepare({ path, method: 'POST', body, revision,
    ...(path === '/v1/paa/runs' && { key: crypto.randomUUID() }) }, context)
  const run = prepared => effect.handler({}, { ...context, admission: { prepared, approval: { option: 'allowed-once' } } })
  return { read, prepare, run, post: async (...args) => run(await prepare(...args)),
    settings: async () => (await read('/settings')).data }
}

// Only the OpenSSH process boundary is substituted. The real bundled service
// performs admission, site verification, persistence and cross-generation locking.
async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'paa-connections-'))
  const original = { ...process.env }
  for (const key of Object.keys(process.env)) if (key.startsWith('PAA_')) delete process.env[key]
  process.env.AGH_HOME = root
  const ssh = { requests: [], fingerprint: site.sourceHash, manifest: '2'.repeat(64), busy: false }
  ssh.settings = async () => {
    const data = join(root, 'data/paa')
    const file = (await readdir(data, { recursive: true })).find(path => path.endsWith('settings.db'))
    return new DatabaseSync(join(data, file))
  }
  const patch = t.mock.method(childProcess, 'execFile', (file, args, _options, callback) => {
    assert.match(file, /(?:^|[\\/])ssh(?:\.exe)?$/i)
    const stdin = new PassThrough()
    let program = ''
    stdin.setEncoding('utf8').on('data', data => { program += data })
    stdin.on('end', async () => {
      const hello = args.at(-1).includes('PAA_SSH_OK')
      const request = hello ? { action: 'login' }
        : JSON.parse(Buffer.from(program.match(/_result = handle\(json.loads\(base64.b64decode\('([^']+)'/)[1], 'base64'))
      ssh.requests.push(request)
      if (ssh.failed) return callback({ code: 255 }, '', 'Permission denied')
      if (hello) return callback(null, `PAA_SSH_OK\n${program ? JSON.stringify([{ label: 'S0', ok: true, detail: 'ok' }]) : ''}`, '')
      let result
      if (request.owner && request.action === 'status') {
        const workspace = `/home/worker/.agh/paa/${request.owner}`
        const dir = `${workspace}/releases/${request.release}`
        result = { ready: true, release: request.release, workspace, manifestHash: ssh.manifest, checks: [],
          runner: `${dir}/runner.py`, interpreter: `${dir}/venv/bin/python3`, driver: `${dir}/engine/drivers/source-override-code/bin/run.py` }
      } else if (request.l3 && request.action === 'verify') {
        if (ssh.sealed === 'offline') return callback({ code: 255 }, '', 'Connection lost')
        const { id, seal, binding, site, reference } = request
        result = ssh.sealed ? { status: 'sealed', id, seal, binding, site, reference } : { _error: '原引擎摘要不匹配' }
      } else if (request.python) {
        result = { python: request.python, source: { pythonPath: request.sourcePath, fingerprint: ssh.fingerprint } }
      } else if (request.action === 'list') {
        ssh.started?.resolve()
        await ssh.release?.promise
        result = { jobs: [] }
      } else {
        assert.deepEqual(Object.keys(request), ['workspace'])
        result = { busy: ssh.busy }
      }
      callback(null, JSON.stringify(result), '')
    })
    return { stdin }
  })
  syncBuiltinESMExports()
  t.after(async () => {
    patch.mock.restore()
    syncBuiltinESMExports()
    for (const key of ['AGH_HOME', 'PAA_SSH_TARGET']) if (!(key in original)) delete process.env[key]
    Object.assign(process.env, original)
    await rm(root, { recursive: true, force: true })
  })
  return ssh
}

const disconnect = '/settings/disconnect', reconnect = '/settings/reconnect', remove = '/settings/delete'

test('disconnect persists, rejects all remote routes and stale grants, reconnect verifies without reinstalling', async t => {
  const ssh = await fixture(t)
  const a = session(t)
  for (const path of [disconnect, reconnect, remove]) {
    await assert.rejects(a.prepare(path, { host: 'other' }), /SETTINGS_FIELDS/)
    await assert.rejects(a.read(path), /ROUTE/)
    assert.equal((await a.post(path)).status, 409)
  }
  const before = (await a.post('/setup/install', site)).data.settings
  assert.equal(before.connection, 'connected')
  assert.equal(before.configured, true)
  const delayedDelete = await a.prepare(remove)
  assert.match(delayedDelete.presentation.title['zh-CN'], /删除/)
  assert.ok(delayedDelete.presentation.reviewFields.some(f => f.value === 'worker@gpu.invalid:2222'))
  const paused = (await a.post(disconnect)).data
  assert.equal(paused.connection, 'disconnected')
  assert.equal(paused.configured, false)
  assert.equal(paused.paused, true)
  assert.notEqual(paused.revision, before.revision)
  ssh.requests.length = 0
  const b = session(t)
  assert.deepEqual(await b.settings(), paused)
  assert.equal((await a.run(delayedDelete)).status, 409)
  assert.equal((await a.read('/tune/list', before.revision)).status, 409)
  for (const path of ['/tune/list', '/l3/status', '/datasets/status', '/v1/gpus', '/v1/tasks', '/v1/paa/runs']) {
    assert.equal((await b.read(path)).status, 409, path)
  }
  for (const [path, body] of [['/settings/connect', login], ['/setup/install', site], ['/settings/save', { mode: 'inherit' }],
    ['/tune/start', { gpu: 0, level: 'L1', model: '/models/Qwen', python: site.python }]]) {
    assert.equal((await b.post(path, body)).status, 409, path)
  }
  assert.equal((await b.read('/knowledge/public')).data.items.length, 905)
  assert.equal((await b.read('/datasets')).data.items[0].count, 1319)
  assert.deepEqual(ssh.requests, [])
  ssh.failed = true
  assert.equal((await b.post(reconnect)).status, 422)
  const failed = await b.settings()
  assert.equal(failed.paused, true)
  assert.equal(failed.connection, 'error')
  assert.equal(failed.revision, paused.revision)
  assert.match(failed.connectionDetail, /认证失败/)
  ssh.failed = false
  ssh.requests.length = 0
  const restored = (await b.post(reconnect)).data
  assert.equal(restored.connection, 'connected')
  assert.equal(restored.paused, false)
  for (const key of ['configured', 'deepReady', 'workspace', 'release', 'runs', 'requestedRuns', 'site', 'reference', 'sourceHash']) {
    assert.equal(restored[key], before[key], key)
  }
  assert.ok(ssh.requests.some(r => r.manifestHash === before.manifestHash))
  assert.ok(!ssh.requests.some(r => r.action === 'install' || r.action === 'start'))
  assert.equal((await a.read('/tune/list')).status, 200)
  assert.equal((await a.settings()).connection, 'connected')
})

test('remote locks, unknown status and in-flight reads in a different generation prevent disconnect and deletion', async t => {
  const ssh = await fixture(t)
  const a = session(t), b = session(t)
  const current = (await a.post('/setup/install', site)).data.settings
  for (const busy of [true, null]) {
    ssh.busy = busy
    const check = await a.read('/upgrade/status')
    if (busy) assert.equal(check.data.busy, true)
    else assert.equal(check.status, 422)
    for (const [path, body] of [[disconnect], [remove], ['/settings/save', { mode: 'inherit' }], ['/setup/install', site]]) {
      assert.equal((await b.post(path, body)).status, busy ? 409 : 422)
      assert.equal((await b.settings()).revision, current.revision)
    }
  }
  ssh.busy = false
  assert.equal((await a.read('/upgrade/status')).data.busy, false)
  ssh.started = Promise.withResolvers()
  ssh.release = Promise.withResolvers()
  const reading = a.read('/tune/list')
  await ssh.started.promise
  try {
    assert.equal((await b.post(disconnect)).status, 409)
  } finally { ssh.release.resolve() }
  assert.equal((await reading).status, 200)
  assert.equal((await b.post(disconnect)).status, 200)
  ssh.fingerprint = 'f'.repeat(64)
  const changed = (await b.post(reconnect)).data
  assert.equal(changed.connection, 'pending')
  assert.equal(changed.ready, false)
  assert.equal(changed.configured, false)
  assert.equal(changed.sourceHash, site.sourceHash)
  assert.equal((await a.post(disconnect)).status, 200)
  process.env.PAA_SSH_TARGET = 'fallback.invalid'
  ssh.requests.length = 0
  const deleted = (await b.post(remove)).data
  assert.equal(deleted.connection, 'none')
  assert.equal(deleted.mode, 'none')
  assert.equal(deleted.host, '')
  assert.ok(!JSON.stringify(deleted).includes(current.workspace))
  assert.equal((await a.read('/v1/models')).status, 409)
  assert.equal((await a.post(reconnect)).status, 409)
  assert.deepEqual(await session(t).settings(), deleted)
  assert.deepEqual(ssh.requests, [])
})

test('inherited SSH can be suspended but never deleted or replaced by reconnect parameters', async t => {
  const ssh = await fixture(t)
  process.env.PAA_SSH_TARGET = 'worker@gpu.invalid'
  const a = session(t)
  assert.equal((await a.post(remove)).status, 409)
  assert.equal((await a.post(disconnect)).data.paused, true)
  assert.equal((await session(t).read('/v1/gpus')).status, 409)
  assert.deepEqual(ssh.requests, [])
  assert.equal((await a.post(reconnect)).data.paused, false)
  assert.deepEqual(ssh.requests, [{ action: 'login' }])
})

test('manual SSH keeps paths on reconnect and distinguishes a failed login from an unchecked target', async t => {
  const ssh = await fixture(t)
  const a = session(t)
  const draft = { ...login, mode: 'ssh', driver: '/drivers/source-override-code/bin/run.py', site: '/site.json',
    reference: '/reference', runs: '/experiments' }
  assert.equal((await a.post('/settings/save', draft)).data.connection, 'unchecked')
  ssh.failed = true
  const check = await a.post('/settings/connect', login)
  assert.equal(check.data.checks[0].ok, false)
  assert.equal((await a.settings()).connection, 'error')
  assert.equal((await a.post(disconnect)).data.connection, 'disconnected')
  ssh.failed = false
  const current = (await a.post(reconnect)).data
  assert.equal(current.connection, 'connected')
  assert.equal(current.configured, true)
  for (const [key, value] of Object.entries(draft)) assert.equal(current[key], value)
  assert.equal((await a.post(remove)).data.connection, 'none')
  assert.equal((await a.post('/settings/save', draft)).data.host, draft.host)
})

test('reconnect never silently accepts a replacement installation or re-enables L3 after manifest drift', async t => {
  const ssh = await fixture(t)
  const a = session(t)
  const saved = (await a.post('/setup/install', site)).data.settings
  assert.equal((await a.post(disconnect)).status, 200)
  ssh.manifest = '9'.repeat(64)
  const result = (await a.post(reconnect)).data
  assert.equal(result.connection, 'pending')
  assert.equal(result.manifestHash, saved.manifestHash)
  assert.equal(result.ready, false)
  assert.equal(result.deepReady, false)
  assert.equal(result.configured, false)
})

test('AGH managed SSH cannot start an experiment from a plain or capture-only request', async t => {
  const ssh = await fixture(t)
  const a = session(t, { role: 'owner', id: 'owner', org: 'local' })
  const saved = (await a.post('/setup/install', site)).data.settings
  assert.equal(saved.configured, true)
  const db = await ssh.settings()
  try {
    db.prepare('UPDATE agent_settings SET selection=? WHERE id=1')
      .run(JSON.stringify({ engine: 'agh', workspace: process.env.AGH_HOME, route: 'lab', model: 'coder' }))
  } finally { db.close() }
  assert.equal((await a.settings()).agent.ready, true)
  assert.equal((await a.settings()).agent.workspace, undefined)
  ssh.requests.length = 0
  const base = { model: '/models/Qwen', gpu_num: 1, objective: 'tpot' }
  for (const body of [base, { ...base, auto_capture: true }]) {
    const refused = await a.post('/v1/paa/runs', body)
    assert.equal(refused.status, 422)
    assert.match(refused.data.detail, /授权.*源码/)
  }
  assert.deepEqual(ssh.requests, [])
})

for (const sealed of [true, false, 'offline']) test(`upgrade retains only verified S0 and original execution paths: ${sealed}`, async t => {
  const ssh = await fixture(t)
  ssh.sealed = sealed
  const a = session(t)
  const current = (await a.post('/setup/install', site)).data.settings
  const release = 'f'.repeat(64)
  const bootstrap = { id: 'b'.repeat(32), seal: 'a'.repeat(64) }
  const folder = `${current.workspace}/bootstrap/${release}/${bootstrap.id}`
  const wizard = { site: `${folder}/site.json`, reference: `${folder}/20261201-reference` }
  const db = await ssh.settings()
  try {
    const saved = JSON.parse(db.prepare('SELECT config FROM server WHERE id=1').get().config)
    db.prepare('UPDATE server SET config=?, version=? WHERE id=1').run(JSON.stringify({
      ...saved, release, bootstrap, ...wizard, runs: saved.runs.replace(current.release, release),
      driver: saved.driver.replace(current.release, release), runner: saved.runner.replace(current.release, release),
      interpreter: saved.interpreter.replace(current.release, release),
    }), crypto.randomUUID())
  } finally { db.close() }
  const old = await a.settings()
  assert.equal(old.configured, false)
  assert.equal(old.connection, 'pending')
  assert.equal((await a.read('/tune/list')).status, 200)
  assert.equal(ssh.requests.at(-1).release, release)
  ssh.requests.length = 0
  const body = { model: '/models/Qwen', objective: 'tpot', gpu_num: 1, auto_capture: true }
  for (const path of ['/v1/paa/runs', '/v1/tasks']) {
    const request = await a.prepare(path, body)
    assert.ok(request.presentation.reviewFields.some(({ value }) => /仅支持 OpenCode 复核.*不会通过 SSH 自主开发/.test(value['zh-CN'])))
    assert.equal((await a.run(request)).status, 422)
  }
  assert.equal((await a.post(`/v1/paa/runs/20261201-api-${'1'.repeat(24)}/resume`)).status, 422)
  assert.deepEqual(ssh.requests, [])
  const upgrade = await a.post('/setup/install', { ...site, ...wizard })
  if (sealed === 'offline') {
    assert.equal(upgrade.status, 422)
    assert.equal((await a.settings()).revision, old.revision)
    return
  }
  const result = upgrade.data
  assert.equal(ssh.requests.at(-1).action, 'verify')
  assert.equal(ssh.requests.at(-1).runs, old.runs)
  assert.equal(ssh.requests.at(-1).driver, old.driver)
  if (sealed) {
    for (const saved of [result.settings, (await a.post('/setup/install', { ...site, ...wizard })).data.settings]) {
      assert.equal(saved.release, current.release)
      assert.equal(saved.executionRelease, release)
      assert.equal(saved.runs, old.runs)
      assert.equal(saved.reference, old.reference)
      assert.equal(saved.site, old.site)
      assert.equal(saved.configured, true)
      assert.deepEqual(saved.bootstrap, { ...bootstrap, release, manifestHash: ssh.manifest })
    }
    return
  }
  assert.match(result.inspection.deployment.checks.at(-1).detail, /原引擎摘要不匹配/)
  assert.equal(result.inspection.deepReady, false)
  assert.equal(result.settings.ready, true)
  assert.equal(result.settings.release, current.release)
  assert.equal(result.settings.configured, false)
  assert.equal(result.settings.site, '')
  assert.equal(result.settings.reference, '')
  assert.equal(result.settings.bootstrap, undefined)
  assert.deepEqual(await session(t).settings(), { ...result.settings, connection: 'unchecked' })
})
