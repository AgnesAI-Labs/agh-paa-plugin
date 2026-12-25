import test from 'node:test'
import assert from 'node:assert/strict'
import { historyPages } from '../src/history-pages.js'

const current = () => true

test('a shifted boundary does not duplicate a task or advance by the rendered row count', async () => {
  const tasks = [5, 4, 3, 2, 1].map(id => ({ id }))
  const pages = historyPages(async path => {
    const url = new URL(path, 'http://localhost')
    const limit = Number(url.searchParams.get('limit'))
    const offset = Number(url.searchParams.get('offset'))
    return { tasks: tasks.slice(offset, offset + limit), hasMore: tasks.length > offset + limit }
  }, 'tasks', 'id', row => row.running)
  const load = append => pages.load('/v1/tasks?limit=2', current, append)
  const first = await load()
  first.items.push({ id: 99 }) // a linked item, not part of the server cursor
  tasks.unshift({ id: 6 })
  assert.deepEqual((await load(true)).items.map(row => row.id), [5, 4, 3])
  const last = await load(true)
  assert.deepEqual(last.items.map(row => row.id), [5, 4, 3, 2, 1])
  assert.equal(last.hasMore, false)
  assert.deepEqual((await load()).items, tasks)
})

test('polling updates a live job beyond the first page while retaining settled jobs', async () => {
  let running = true
  const pages = historyPages(async path => {
    if (path === '/tune/list') return { jobs: [{ id: 3 }], hasMore: true }
    if (path === '/tune/list?offset=1') return { jobs: [{ id: 2 }], hasMore: true }
    if (path === '/tune/list?offset=2') return { jobs: [{ id: 1, running }] }
    assert.fail(path)
  }, 'jobs', 'id', row => row.running)
  const load = append => pages.load('/tune/list', current, append)
  await load()
  await load(true)
  await load(true)
  running = false
  assert.deepEqual((await load()).items, [{ id: 3 }, { id: 2 }, { id: 1, running: false }])
})

test('a late current page cannot seed the next page of a selected archive', async () => {
  const pending = Promise.withResolvers()
  const pages = historyPages(async path => path === '/tasks' ? pending.promise
    : path === '/archive/tasks' ? { tasks: [{ id: 1, name: 'archive' }], hasMore: true }
      : { tasks: [{ id: 2 }] }, 'tasks', 'id')
  let switched = false
  const loading = pages.load('/tasks', () => !switched)
  switched = true
  pages.reset()
  await pages.load('/archive/tasks', current)
  pending.resolve({ tasks: [{ id: 1, name: 'active' }], hasMore: true })
  await loading
  assert.deepEqual((await pages.load('/archive/tasks', current, true)).items, [{ id: 1, name: 'archive' }, { id: 2 }])
})
