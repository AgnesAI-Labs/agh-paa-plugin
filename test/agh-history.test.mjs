import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { mkdtemp, mkdir, realpath, rm, symlink, writeFile, readdir } from 'node:fs/promises'
import { main } from '../dist/index.js'
import { pythonCommand } from '../src/controller.js'

// Route only this isolated profile's SSH subprocess to a temporary home. Both
// the GPU-side snapshot program and packaged API run without a network or GPU.
test('managed archives use the original site DB, retain live records, paginate and refuse foreign roots',
  { skip: process.platform === 'win32' }, async t => {
    const home = await realpath(await mkdtemp(join(tmpdir(), 'paa archive-')))
    const original = { ...process.env }
    const cleanup = []
    t.after(async () => {
      await Promise.all(cleanup.map(stop => stop()))
      for (const name of Object.keys(process.env)) if (!(name in original)) delete process.env[name]
      Object.assign(process.env, original)
      await rm(home, { recursive: true, force: true })
    })
    process.env.AGH_HOME = process.env.HOME = home
    process.env.PATH = `${home}:${original.PATH}`
    for (const key of Object.keys(process.env)) if (key.startsWith('PAA_')) delete process.env[key]
    await writeFile(join(home, 'ssh'), `#!/usr/bin/env python3
import os, sys
assert sys.argv[-2] == 'worker@archive.invalid'
assert sys.argv[-1] == ${JSON.stringify(pythonCommand + ' -')}
os.execl('/bin/sh', 'sh', '-c', sys.argv[-1])
`, { mode: 0o700 })
    const services = new Map()
    main.apply({ effect(start) { cleanup.push(start()) }, services: { register: service => services.set(service.name, service) } })
    const ctx = { actor: { role: 'owner', id: 'research', org: 'lab' }, scope: { profileId: 'study' },
      source: 'client-web', signal: new AbortController().signal }
    const read = path => services.get('paa.console.read').handler({ path }, ctx)
    const get = async path => {
      const result = await read(path)
      assert.equal(result.status, 200, `${path}: ${JSON.stringify(result.data)}`)
      return result.data
    }
    await get('/settings')
    const root = join(home, 'data/paa')
    const profile = dirname(join(root, (await readdir(root, { recursive: true })).find(path => path.endsWith('settings.db'))))
    const db = new DatabaseSync(join(profile, 'settings.db'))
    const owner = db.prepare('SELECT owner FROM workspace WHERE id=1').get().owner
    const workspace = join(home, '.agh/paa', owner)
    const active = 'a'.repeat(64), prior = 'b'.repeat(64), foreign = 'c'.repeat(64)
    const runs = join(workspace, 'runs', prior)
    const config = { mode: 'ssh', managed: true, ready: true, deepReady: true, host: 'archive.invalid', port: 22,
      user: 'worker', key: '', workspace, release: active, runs: join(workspace, 'runs', active),
      driver: '/disabled', reference: '', site: '' }
    db.prepare('UPDATE server SET config=?, version=? WHERE id=1').run(JSON.stringify(config), 'first')
    db.close()
    await mkdir(runs, { recursive: true, mode: 0o700 })
    await mkdir(config.runs, { mode: 0o700 })
    await symlink(runs, join(workspace, 'runs', foreign), 'dir')
    const ids = Array.from({ length: 22 }, (_, i) => `20261225-api-${(i + 1).toString(16).padStart(24, '0')}`)
    for (const id of ids) {
      const folder = join(runs, id)
      await mkdir(folder)
      await writeFile(join(folder, 'state.json'), JSON.stringify({ name: 'research', stages: {}, cands: {} }))
      await writeFile(join(folder, 'site.json'), JSON.stringify({ stack: { model: { name: 'Qwen3.5-9B' } } }))
    }
    const identity = createHash('sha256').update(JSON.stringify(['worker@archive.invalid', 22, runs])).digest('hex')
    const data = join(profile, 'sites', identity, 'data')
    await mkdir(data, { recursive: true })
    const store = new DatabaseSync(join(data, 'tasks.db'))
    store.exec(`CREATE TABLE tasks(task_id TEXT PRIMARY KEY, status TEXT, stage TEXT, progress REAL, model TEXT,
      objective TEXT, gpu_num INTEGER, base_image TEXT, budget_minutes INTEGER, created_at REAL, updated_at REAL,
      started_at REAL, finished_at REAL, payload TEXT)`)
    const insert = store.prepare(`INSERT INTO tasks VALUES (?, ?, 'finished', 1, 'Qwen/Qwen3.5-9B', 'tpot', 1, 'sglang:baseline', 60, 10, 10, 1, 10, ?)`)
    const task = 't_000000000000'
    for (let i = 0; i < 101; i++) insert.run('t_' + i.toString().padStart(12, '0'), i ? 'cancelled' : 'running',
      JSON.stringify({ run_id: ids[0], token: 'not-for-browser' }))
    store.close()
    const logs = new DatabaseSync(join(data, 'agh-automation.db'))
    logs.exec('CREATE TABLE automation(run TEXT PRIMARY KEY, state TEXT NOT NULL); CREATE TABLE attempt_files(run TEXT, attempt INTEGER, drafts TEXT)')
    logs.prepare('INSERT INTO automation VALUES (?, ?)').run(ids[0], JSON.stringify({ phase: 'held', mode: 'autonomous',
      hours: 24, attempt: 1, attempts: 3, logs: ['已保留的分析记录'], binding: 'not-for-browser', expires: 1 }))
    logs.close()
    assert.equal((await get('/settings')).upgradeRequired, true)
    const versions = await get('/history')
    assert.deepEqual(versions.releases.map(row => row.release), [prior])
    const archive = `/history/${prior}`
    const api = `${archive}/v1/paa/runs`
    const first = await get(api), second = await get(`${api}?offset=20`)
    assert.equal(first.hasMore, true)
    assert.ok(!second.hasMore)
    assert.deepEqual([...first.runs, ...second.runs].map(run => run.run_id), ids.toReversed())
    const selected = await get(`${api}/${ids[0]}`)
    assert.deepEqual(selected.automation.logs, ['已保留的分析记录'])
    assert.doesNotMatch(JSON.stringify(selected), /not-for-browser/)
    assert.equal((await get(`${api}/${ids[0]}/report`)).next_stage, 'S0')
    const list = await get(`${archive}/v1/tasks?limit=100`)
    const rest = await get(`${archive}/v1/tasks?limit=100&offset=100`)
    assert.equal(list.hasMore, true)
    assert.equal(rest.tasks.length, 1)
    assert.equal(new Set([...list.tasks, ...rest.tasks].map(row => row.task_id)).size, 101)
    const detail = await get(`${archive}/v1/tasks/${task}`)
    assert.equal(detail.run_id, ids[0])
    assert.doesNotMatch(JSON.stringify(detail), /not-for-browser/)
    const persisted = new DatabaseSync(join(data, 'tasks.db'), { readOnly: true })
    assert.equal(persisted.prepare('SELECT status FROM tasks WHERE task_id=?').get(task).status, 'running')
    persisted.close()
    assert.equal((await read(`/history/${foreign}/v1/tasks?limit=100`)).status, 422)
    assert.equal((await read(`/history/${active}/v1/paa/runs`)).status, 422)
    assert.deepEqual((await get('/v1/paa/runs')).runs, [])
    for (const path of [`${archive}/settings`, `${archive}/v1/gpus`, `${api}?offset=-1`, `${api}?offset=1&path=other`]) {
      await assert.rejects(read(path), /ROUTE/)
    }
    const effect = services.get('paa.console.execute')
    for (const input of [{ method: 'POST', path: `${api}/${ids[0]}/resume` }, { method: 'DELETE', path: `${api}/${ids[0]}` },
      { method: 'DELETE', path: `${archive}/v1/tasks/${task}` }]) await assert.rejects(effect.prepare(input, ctx), /ROUTE/)
  })
