import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { main } from '../dist/index.js'
import { aiAction } from '../src/opencode-client.js'
import { challenges, changeKey, readKey } from '../src/opencode-vault.js'

const secret = () => 'sk-' + randomBytes(16).toString('hex')

async function stateFor(t) {
  const state = await mkdtemp(join(tmpdir(), 'PAA AI 隔离-'))
  t.after(() => rm(state, { recursive: true, force: true }))
  return state
}

test('a single-use browser envelope binds the profile, exact action, revision and timeout', async t => {
  const vault = challenges()
  const key = secret()
  const pack = () => aiAction((path, options) => options?.body ?? vault.issue('first'), 'save', key)
  const body = await pack()
  assert.ok(!JSON.stringify(body).includes(key))
  assert.throws(() => challenges().consume('/ai/save', body, 'first'))
  assert.throws(() => vault.consume('/ai/test', body, 'first'))
  assert.throws(() => vault.consume('/ai/save', body, 'first'))
  const stale = await pack()
  assert.throws(() => vault.consume('/ai/save', stale, 'second'))
  const intact = await pack()
  assert.equal(vault.consume('/ai/save', intact, 'first'), key)
  assert.throws(() => vault.consume('/ai/save', intact, 'first'))
  const expired = await pack()
  const now = Date.now()
  t.mock.method(Date, 'now', () => now + 11 * 60 * 1000)
  assert.throws(() => vault.consume('/ai/save', expired, 'first'))
})

test('encrypted local credentials persist, reject stale updates and retire previous workers', async t => {
  const state = await stateFor(t)
  const path = join(state, 'settings.db')
  let db = new DatabaseSync(path)
  t.after(() => db.close())
  db.exec(`CREATE TABLE server(id INTEGER PRIMARY KEY, version TEXT); INSERT INTO server VALUES (1,'v1');
    CREATE TABLE review_key(id TEXT PRIMARY KEY, sealed BLOB)`)
  const current = () => db.prepare('SELECT id FROM review_key').get()?.id
  const revision = () => db.prepare('SELECT version FROM server').get().version
  const first = secret(), next = secret()
  assert.ok(changeKey(db, state, 'v1', first))
  const previous = current()
  assert.equal(changeKey(db, state, 'v1', next), false)
  db.close()
  db = new DatabaseSync(path)
  assert.equal(readKey(db, state, previous), first)
  assert.ok(!(await readFile(path)).includes(first))
  assert.ok(changeKey(db, state, revision(), next))
  assert.throws(() => readKey(db, state, previous))
  const latest = current()
  assert.equal(readKey(db, state, latest), next)
  assert.deepEqual(await readdir(join(state, '.credentials')), [latest])
  db.exec('UPDATE review_key SET sealed=randomblob(length(sealed))')
  assert.throws(() => readKey(db, state, latest))
  assert.ok(changeKey(db, state, revision(), null))
  assert.throws(() => readKey(db, state, latest))
  assert.deepEqual(await readdir(join(state, '.credentials')), [])
})

test('AGH rejects unapproved, foreign and tampered credentials without installing or disclosing secrets', async t => {
  const home = await stateFor(t)
  const prior = process.env.AGH_HOME
  process.env.AGH_HOME = home
  const services = new Map()
  let dispose
  main.apply({ effect(setup) { dispose = setup() }, services: { register(service) { services.set(service.name, service) } } })
  t.after(async () => {
    await dispose()
    if (prior == null) delete process.env.AGH_HOME
    else process.env.AGH_HOME = prior
  })
  const query = services.get('paa.console.read'), effect = services.get('paa.console.execute')
  const ctx = { scope: { profileId: 'test' }, actor: { role: 'user', org: 'acme', id: 'a' }, source: 'client-web', signal: new AbortController().signal }
  const post = (path, body) => effect.prepare({ path, method: 'POST', body }, ctx)
  const execute = (prepared, context = ctx) => effect.handler(prepared.input, { ...context, admission: { prepared, approval: { option: 'allowed-once' } } })
  const read = async path => (await query.handler({ path }, ctx)).data
  const key = secret()
  const network = t.mock.method(globalThis, 'fetch', () => { throw Error('unexpected network') })
  await assert.rejects(post('/ai/save', { key }), /INVALID_ACTION/)
  await assert.rejects(post('/ai/test', { payload: key }), /INVALID_ACTION/)
  await assert.rejects(post('/ai/save', {}), /INVALID_ACTION/)
  await assert.rejects(post('/ai/remove', { token: 'x' }), /INVALID_ACTION/)
  await assert.rejects(query.handler({ path: '/ai/key' }, { ...ctx, actor: { role: 'agent' } }), /WORKBENCH/)
  const request = (path, options) => options ? post(path, options.body) : read(path)
  const save = await aiAction(request, 'save', key)
  assert.ok(!JSON.stringify(save).includes(key))
  await assert.rejects(effect.handler(save.input, ctx), /ADMISSION/)
  const peer = { ...ctx, actor: { ...ctx.actor, id: 'b' } }
  const foreign = await effect.prepare({ path: '/ai/save', method: 'POST', body: save.input.body }, peer)
  assert.equal((await execute(foreign, peer)).status, 422)
  const { payload, token } = save.input.body
  const changed = await post('/ai/save', { token, payload: (payload[0] === 'A' ? 'B' : 'A') + payload.slice(1) })
  assert.equal((await execute(changed)).status, 422)
  assert.equal((await execute(save)).status, 422)
  assert.equal((await execute(await post('/ai/test', {}))).status, 422)
  assert.equal(network.mock.callCount(), 0)
  const config = await read('/settings')
  assert.equal(config.ai.saved, false)
  assert.ok(!JSON.stringify(config).includes(key))
})
