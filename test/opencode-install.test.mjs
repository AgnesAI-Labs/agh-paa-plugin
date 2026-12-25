import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { binaryPath, ensureInstalled, installed } from '../src/opencode-install.js'

async function fixture(t) {
  const state = await mkdtemp(join(tmpdir(), 'paa-opencode-'))
  t.after(() => rm(state, { recursive: true, force: true }))
  const file = binaryPath(state)
  const root = dirname(file)
  await mkdir(root, { mode: 0o700 })
  return { state, root, file }
}

const supported = ['darwin-arm64', 'linux-x64', 'win32-x64'].includes(`${process.platform}-${process.arch}`)

test('status rejects tampered executables offline; corrupt downloads never replace them', async t => {
  const { state, root, file } = await fixture(t)
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response('truncated archive'))
  await writeFile(file, 'modified', { mode: 0o700 })
  assert.equal(await installed(state), false)
  assert.equal(fetch.mock.callCount(), 0)
  const before = await readdir(root)
  await assert.rejects(ensureInstalled(state), supported ? /安装包校验失败/ : /不支持/)
  assert.deepEqual(await readdir(root), before)
  assert.equal(await readFile(file, 'utf8'), 'modified')
})

test('installation never stages in a redirected managed directory', async t => {
  const { state, root } = await fixture(t)
  const outside = join(state, 'unrelated')
  await mkdir(outside)
  await rm(root, { recursive: true })
  await symlink(outside, root, process.platform === 'win32' ? 'junction' : 'dir')
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response('invalid'))
  assert.equal(await installed(state), false)
  await assert.rejects(ensureInstalled(state), /安装目录不可用|不支持/)
  assert.equal(fetch.mock.callCount(), 0)
  assert.deepEqual(await readdir(outside), [])
})

test('cancellation discards the partial install and preserves the abort reason', { skip: !supported }, async t => {
  const { state, root } = await fixture(t)
  const controller = new AbortController()
  const reason = Error('cancelled')
  t.mock.method(globalThis, 'fetch', async () => new Response(new ReadableStream({
    pull(stream) {
      stream.enqueue(new Uint8Array([31, 139]))
      controller.abort(reason)
      stream.close()
    },
  })))
  await assert.rejects(ensureInstalled(state, controller.signal), error => error === reason)
  assert.deepEqual(await readdir(root), [])
  assert.equal(await installed(state), false)
})
