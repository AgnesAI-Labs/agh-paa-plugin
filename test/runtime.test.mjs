import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import { pythonRuntime } from '../src/python-runtime.js'
import { downloadRuntime, RuntimeIntegrityError } from '../src/runtime-download.js'

const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const signal = new AbortController().signal
const platform = `${process.platform}-${process.arch}`
const windows = process.platform === 'win32'
const spec = { version: 'runtime-v1', file: `${platform}.tar.gz`, executable: windows ? 'python.exe' : 'bin/python3.12' }
async function temp(t) {
  const path = await mkdtemp(join(tmpdir(), 'paa-host-'))
  t.after(() => rm(path, { recursive: true, force: true }))
  return path
}

async function fixture(t) {
  const root = await temp(t)
  const prefix = join(root, 'tree')
  await mkdir(join(prefix, 'bin'), { recursive: true })
  const bytes = Buffer.from('test interpreter')
  await writeFile(join(prefix, spec.executable), bytes, { mode: 0o700 })
  const archive = execFileSync('tar', ['-czf', '-', '-C', prefix, '.'])
  const image = { ...spec, bytes: archive.length, sha256: sha(archive), executableSha256: sha(bytes) }
  const cache = join(root, windows ? 'py' : 'python')
  return { root, cache, image, archive, bytes }
}

async function poll(get) {
  const timeout = AbortSignal.timeout(10_000)
  for (;;) {
    const value = await get()
    if (value.status !== 202) return value
    await delay(10, null, { signal: timeout })
  }
}

async function pending(session) {
  let id
  await assert.rejects(session.get(signal, true), err => {
    id = err.output.data.runtime.job
    return err.output.status === 202 && err.output.data.runtime.platform === platform
  })
  return id
}

test('shared download releases query callers, isolates status, never queues a write and survives one session closing', async t => {
  const { root, cache, archive, image, bytes } = await fixture(t)
  const a = pythonRuntime(root, image), b = pythonRuntime(root, image)
  const gate = Promise.withResolvers()
  const fetch = t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(init.redirect, 'manual')
    assert.equal(init.credentials, 'omit')
    if (url === `https://github.com/AgnesAI-Labs/agh-paa-plugin/releases/download/${spec.version}/${spec.file}`) {
      return Response.redirect('https://release-assets.githubusercontent.com/pin', 302)
    }
    assert.equal(url, 'https://release-assets.githubusercontent.com/pin')
    await gate.promise
    return new Response(archive)
  })
  const job = await pending(a)
  assert.equal(b.status(job).status, 404)
  assert.equal(await pending(b), job)
  await assert.rejects(a.get(signal), err => err.output.status === 503 && err.output.data.runtimeError)
  await a.close()
  gate.resolve()
  assert.deepEqual(await poll(() => b.status(job)), { status: 200, data: { ready: true } })
  const file = await b.get(signal)
  assert.equal((await b.inspect(signal)).data.state, 'ready')
  assert.deepEqual(await readFile(file), bytes)
  assert.equal(b.status(job).status, 200)
  const next = pythonRuntime(root, image)
  assert.equal(await next.get(signal), file)
  assert.equal(fetch.mock.callCount(), 2)
  assert.deepEqual(await readdir(cache), [windows ? image.sha256.slice(0, 32) : image.sha256])
  await writeFile(file, 'tampered')
  assert.equal((await b.inspect(signal)).status, 503)
  await assert.rejects(b.get(signal), err => err.output.data.detail.includes('缓存'))
  await assert.rejects(pythonRuntime(root, image).get(signal), err => err.output.data.detail.includes('缓存'))
})

test('manual preparation is optional, shares an automatic download and rechecks missing cache files', async t => {
  const { root, cache, image, archive } = await fixture(t)
  const a = pythonRuntime(root, image), b = pythonRuntime(root, image)
  const gate = Promise.withResolvers()
  const network = t.mock.method(globalThis, 'fetch', async () => { await gate.promise; return new Response(archive) })
  assert.equal((await a.inspect(signal)).data.state, 'missing')
  assert.equal((await pythonRuntime(root, undefined).inspect(signal)).status, 501)
  assert.equal(pythonRuntime(root, undefined).prepare().status, 501)
  await assert.rejects(readdir(cache), { code: 'ENOENT' })
  assert.equal(network.mock.callCount(), 0)
  const id = a.prepare().data.runtime.job
  assert.equal(a.prepare().data.runtime.job, id)
  assert.equal((await b.inspect(signal)).data.runtime.job, id)
  assert.equal(await pending(b), id)
  gate.resolve()
  assert.equal((await poll(() => a.status(id))).data.ready, true)
  assert.equal((await a.inspect(signal)).data.state, 'ready')
  assert.equal(b.status(id).status, 200)
  assert.equal(network.mock.callCount(), 1)
  await rm(cache, { recursive: true })
  assert.equal((await a.inspect(signal)).data.state, 'missing')
  const retry = await pending(a)
  assert.equal((await poll(() => a.status(retry))).data.ready, true)
  assert.equal(network.mock.callCount(), 2)
})

test('rejects tampered and interrupted archives without publishing; refresh starts a clean download', async t => {
  const { root, cache, image, archive } = await fixture(t)
  const session = pythonRuntime(root, image)
  const queue = [new Response(Buffer.alloc(archive.length)), new Response(archive.subarray(0, 50)),
    Response.redirect('https://example.com/?secret=never-display'), new Response(archive)]
  t.mock.method(globalThis, 'fetch', async () => queue.shift())
  for (const text of ['校验失败', '校验失败', '下载失败']) {
    const id = await pending(session)
    const response = await poll(() => session.status(id))
    assert.equal(response.status, 503)
    assert.ok(response.data.detail.includes(text))
    assert.doesNotMatch(response.data.detail, /never-display/)
    assert.deepEqual(await readdir(cache), [])
  }
  const id = await pending(session)
  assert.equal((await poll(() => session.status(id))).status, 200)
})

test('a damaged offline runtime cannot trigger a fallback download', async t => {
  const { root, image, archive } = await fixture(t)
  const file = join(root, image.file)
  await writeFile(file, Buffer.alloc(archive.length))
  const session = pythonRuntime(root, { ...image, file: pathToFileURL(file).href })
  const network = t.mock.method(globalThis, 'fetch', () => assert.fail('unexpected download'))
  assert.match((await session.inspect(signal)).data.detail, /校验失败/)
  const job = session.prepare().data.runtime.job
  assert.match((await poll(() => session.status(job))).data.detail, /校验失败/)
  assert.equal(network.mock.callCount(), 0)
})

test('length limits, untrusted redirects and cancellation stop a download before use', async t => {
  const dir = await temp(t)
  const image = { ...spec, bytes: 1, sha256: sha('a') }
  for (const location of ['http://objects.githubusercontent.com/x', 'https://release-assets.githubusercontent.com.evil.test/',
    'https://user@release-assets.githubusercontent.com/', 'https://objects.githubusercontent.com:123/']) {
    const fetch = t.mock.method(globalThis, 'fetch', () => Response.redirect(location))
    await assert.rejects(downloadRuntime(image, join(dir, 'bad'), signal), /PAA_RUNTIME_DOWNLOAD/)
    assert.equal(fetch.mock.callCount(), 1)
    fetch.mock.restore()
  }
  const responses = [new Response('a', { headers: { 'content-length': '2' } }), new Response('ab')]
  const fetch = t.mock.method(globalThis, 'fetch', () => responses.shift())
  for (const file of ['declared', 'stream']) {
    await assert.rejects(downloadRuntime(image, join(dir, file), signal), RuntimeIntegrityError)
  }
  fetch.mock.restore()
  const { root, cache, image: install } = await fixture(t)
  t.mock.method(globalThis, 'fetch', (_, { signal }) => delay(60000, null, { signal }))
  const session = pythonRuntime(root, install)
  const id = await pending(session)
  await session.close()
  assert.equal(session.status(id).status, 503)
  assert.deepEqual(await readdir(cache), [])
})

test('market bundle downloads on demand or explicit approval, rejects failed verification and reuses its cache', async t => {
  const root = await temp(t)
  const dist = join(root, 'dist')
  await mkdir(dist)
  for (const name of ['index.js', 'engine.tar.gz']) await cp(`dist/${name}`, join(dist, name))
  const bundle = pathToFileURL(join(dist, 'index.js'))
  const original = { ...process.env }
  process.env.AGH_HOME = root
  for (const key of Object.keys(process.env)) if (key.startsWith('PAA_')) delete process.env[key]
  const bytes = await readFile(`dist/${spec.file}`)
  const loopback = globalThis.fetch
  let requests = 0
  t.mock.method(globalThis, 'fetch', (url, init) => {
    if (new URL(url).hostname === '127.0.0.1') return loopback(url, init)
    assert.equal(new URL(url).pathname.split('/').at(-1), spec.file)
    return new Response(++requests === 1 ? Buffer.alloc(bytes.length) : bytes)
  })
  const open = async (n) => {
    const { main } = await import(`${bundle.href}?generation=${n}`)
    const ctx = { source: 'client-web', actor: { role: 'user' }, scope: { profileId: 'fresh' }, signal }
    let read, effect, dispose
    main.apply({ effect(fn) { dispose = fn() }, services: { register(s) {
      if (s.name === 'paa.console.read') read = s
      else if (s.name === 'paa.console.execute') effect = s
    } } })
    const install = async () => {
      const input = { path: '/runtime/install', method: 'POST' }
      const prepared = await effect.prepare(input, ctx)
      return effect.handler(input, { ...ctx, admission: { prepared, approval: { option: 'allowed-once' } } })
    }
    return { query: path => read.handler({ path }, ctx), install, dispose }
  }
  let session
  try {
    session = await open(1)
    const { query } = session
    assert.equal((await query('/settings')).status, 200)
    assert.equal((await query('/knowledge/public')).status, 200)
    const local = await query('/runtime/info')
    assert.equal(local.data.state, 'missing')
    assert.equal(local.data.platform, platform)
    assert.match(local.data.python, /^3\.12\./)
    assert.equal(local.data.bytes, bytes.length)
    assert.equal(requests, 0)
    for (const expected of [503, 200]) {
      const result = await query('/v1/health')
      assert.equal(result.status, 202, JSON.stringify(result))
      const response = await poll(() => query(`/runtime/status/${result.data.runtime.job}`))
      assert.equal(response.status, expected, JSON.stringify(response))
    }
    assert.equal((await query('/v1/health')).data.status, 'ok')
    assert.equal((await query('/runtime/info')).data.state, 'ready')
    const warm = await session.install()
    assert.equal((await poll(() => query(`/runtime/status/${warm.data.runtime.job}`))).data.ready, true)
    await session.dispose()
    await rm(join(root, 'data/paa', windows ? 'py' : 'python'), { recursive: true })
    session = await open('manual')
    const manual = await session.install()
    assert.equal((await poll(() => session.query(`/runtime/status/${manual.data.runtime.job}`))).data.ready, true)
    assert.equal((await session.query('/runtime/info')).data.state, 'ready')
    assert.equal(requests, 3)
    await session.dispose()
    session = await open(2)
    assert.equal((await session.query('/v1/health')).data.status, 'ok')
    assert.equal(requests, 3)
  } finally {
    await session?.dispose()
    delete process.env.AGH_HOME
    Object.assign(process.env, original)
  }
})
