import assert from 'node:assert/strict'
import childProcess, { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import test from 'node:test'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { build } from 'esbuild'

// Redirect just the Git transport to a real local repository. No Git process
// in this test may contact a network endpoint, even if validation regresses.
async function offlineSourcePack(repo) {
  const config = await build({ entryPoints: ['src/environment-source.js'], bundle: true, platform: 'node',
    format: 'esm', loader: { '.py': 'text' }, write: false })
  const exec = childProcess.execFile
  const run = promisify(exec)
  const offline = (file, args, options) => {
    const from = 'https://github.com/sgl-project/sglang.git'
    if (args.includes('fetch')) {
      assert.equal(options.env.GIT_ALLOW_PROTOCOL, 'https')
      assert.ok(args.includes(from))
    }
    return run(file, args.map(arg => arg === from ? pathToFileURL(repo).href : arg),
      { ...options, env: { ...options.env, GIT_ALLOW_PROTOCOL: 'file' } })
  }
  try {
    childProcess.execFile = Object.assign(offline, { [promisify.custom]: offline })
    syncBuiltinESMExports()
    const code = Buffer.from(config.outputFiles[0].contents).toString('base64')
    return (await import(`data:text/javascript;base64,${code}`)).sourcePack
  } finally {
    childProcess.execFile = exec
    syncBuiltinESMExports()
  }
}

test('the host delivers a self-contained one-commit pack and cleans failed fetches', async t => {
  const root = await mkdtemp(join(tmpdir(), 'paa source-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const repo = join(root, 'upstream'), cache = join(root, 'cache'), target = join(root, 'receiver')
  for (const dir of [repo, cache, target]) await mkdir(dir, { mode: 0o700 })
  const env = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot,
    GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: join(root, 'empty'), GIT_ALLOW_PROTOCOL: '' }
  const git = (cwd, args, input) => execFileSync('git', ['-c', 'user.name=Test', '-c',
    'user.email=test@example.invalid', ...args], { cwd, env, input, encoding: 'utf8' }).trim()
  git(repo, ['init', '--quiet', '--template='])
  git(repo, ['commit', '--allow-empty', '-qm', 'parent'])
  const parent = git(repo, ['rev-parse', 'HEAD'])
  await writeFile(join(repo, 'file'), 'source contents')
  git(repo, ['add', 'file'])
  git(repo, ['commit', '-qm', 'tip'])
  const tip = git(repo, ['rev-parse', 'HEAD'])
  const pack = await offlineSourcePack(repo)
  const { signal } = new AbortController()
  await assert.rejects(pack('--upload-pack=other', cache, signal), /完整/)
  await assert.rejects(pack('a'.repeat(40), cache, signal), /GitHub/)
  assert.deepEqual(await readdir(cache), [])
  const result = await pack(tip, cache, signal)
  const data = await readFile(result.path)
  assert.equal(result.bytes, data.length)
  assert.equal(result.sha256, createHash('sha256').update(data).digest('hex'))
  assert.deepEqual(await readdir(cache), [basename(result.path)])
  git(target, ['init', '--quiet', '--bare', '--template='])
  git(target, ['index-pack', '--stdin'], data)
  assert.equal(git(target, ['cat-file', '-p', `${tip}:file`]), 'source contents')
  assert.equal(git(target, ['cat-file', '--batch-check'], `${parent}\n`), `${parent} missing`)
})
