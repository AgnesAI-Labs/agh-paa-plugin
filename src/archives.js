import { existsSync } from 'node:fs'
import { join, posix } from 'node:path'
import { createRuntime } from './runtime.js'
import { remote, SetupError } from './tools.js'
import roots from './history_roots.py'

const hash = /^[a-f0-9]{64}$/
const reason = '与当前执行环境不共用已验证的 S0 和实验目录。仅可查看记录和下载已有交付物。'

// The browser can select an opaque release, never a local database or an SSH path.
export function archives(root, owner, optionsFor) {
  let catalog, reader

  async function discover(config, signal) {
    const active = config.executionRelease || config.release
    const parent = config.requestedRuns ? posix.join(config.requestedRuns, owner) : `${config.workspace}/runs`
    if (!hash.test(active) || config.runs !== `${parent}/${active}` || !config.workspace.endsWith(`/.agh/paa/${owner}`)) {
      throw new SetupError('当前实验目录不是已验证的用户工作区，无法查找历史版本。')
    }
    const result = await remote(config, roots, { owner, workspace: config.workspace, parent, active }, signal)
    const releases = []
    for (const { release, populated, modified } of result.items) {
      if (typeof release !== 'string' || !hash.test(release) || release === active) continue
      const runs = `${parent}/${release}`
      if (!populated && !existsSync(join(optionsFor({ ...config, runs }).state, 'data', 'tasks.db'))) continue
      releases.push({ release, modified, reason })
    }
    catalog = { revision: config.revision, parent, releases }
    return catalog
  }

  // Keep one warm reader for sequential list/detail/download calls. A parallel
  // tab changing releases must not abort a read already using the old process.
  async function close() {
    catalog = undefined
    const previous = reader
    reader = undefined
    if (previous) await previous.runtime.close()
  }

  async function read(config, input, c, send) {
    if (!config.managed || !config.remote || input.method && input.method !== 'GET') {
      throw new SetupError('历史版本仅支持查看当前托管 SSH 工作区。')
    }
    if (input.path === '/history') {
      const { releases } = await discover(config, c.signal)
      return { status: 200, data: { releases } }
    }
    const selected = /^\/history\/([a-f0-9]{64})(\/.*)$/.exec(input.path)
    let target = config
    if (selected) {
      const [, release, path] = selected
      const index = catalog?.revision === config.revision ? catalog : await discover(config, c.signal)
      if (!index.releases.some(row => row.release === release)) throw new SetupError('未找到此工作区的历史版本。')
      target = { ...config, runs: `${index.parent}/${release}`, reference: '' }
      input = { path }
    }
    const key = `${config.revision}:${target.runs}`
    if (reader?.key !== key) {
      const old = reader
      const options = optionsFor(target)
      options.env.PAA_DRIVER = options.env.PAA_SITE_CONFIG = ''
      reader = { key, runtime: createRuntime({ root, ...options, archive: true }), users: 0 }
      if (old && !old.users) void old.runtime.close()
    }
    const lease = reader
    lease.users++
    try {
      return await send(lease.runtime, input, c)
    } finally {
      if (!--lease.users && lease !== reader) await lease.runtime.close()
    }
  }
  return { read, close }
}
