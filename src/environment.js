import { randomBytes, randomUUID } from 'node:crypto'
import { join } from 'node:path'
import wheels from './environment-wheels.json' with { type: 'json' }
import busy from './ssh_busy.py'
import lifecycle from './environment.py'
import installer from './environment_install.py'
import checkout from './environment_source.py'
import { inspection } from './environment-probe.js'
import { acquireAccess } from './connection.js'
import { sshArgs } from './diagnostics.js'
import { bootstrapController, controllerPlan } from './controller.js'
import { prepareEnvironment, inferenceImage } from './environment-transfer.js'
import { SetupError, remote, sha256 } from './tools.js'

const program = [inspection, busy, lifecycle].join('\n')
const install = [program, checkout, installer].join('\n')
const lock = sha256(JSON.stringify([wheels, inferenceImage.sha256]))
const downloadBytes = wheels.reduce((sum, w) => sum + w.bytes, inferenceImage.bytes)
const ninja = wheels.find(w => w.name === 'ninja').version
const expired = () => new SetupError('准备计划已变化，请重新检测。')
const destination = ({ host, user, port }) => sha256(JSON.stringify([host, user, port]))
const timeout = 30 * 60 * 1000

export function environmentManager(db, state, owner) {
  const cache = join(state, 'environment-cache')
  db.exec(`CREATE TABLE IF NOT EXISTS environments (
    endpoint TEXT NOT NULL, id TEXT NOT NULL, path TEXT NOT NULL, mode TEXT NOT NULL, nonce TEXT NOT NULL,
    PRIMARY KEY(endpoint, path))`)
  const registry = db.prepare('SELECT id, path, mode, nonce FROM environments WHERE endpoint = ?')
  const plans = new Map()
  let job, running, stop

  function request(config, draft) {
    const { python, sourcePath, base, mode, mirror, delivery } = draft
    return { python, sourcePath, base, mode, mirror, delivery, owner, lock, ninja, runtimeVersion: inferenceImage.version,
      downloadBytes, owned: registry.all(destination(draft)), sitePath: destination(config) === destination(draft) ? config.site : '',
      protected: [config.python, config.sourcePath, config.reference, config.site, config.runs, config.modelPath,
        ...(config.sharedPaths?.split('\n') || [])].filter(Boolean) }
  }

  const registered = draft => registry.all(destination(draft)).map(item => item.path)

  async function plan(config, draft, signal) {
    let result
    if (draft.mode === 'controller') {
      try {
        result = await controllerPlan(cmd => sshArgs(draft, cmd), signal)
        result.ready = !result.issues.length
      } catch (error) {
        signal.throwIfAborted()
        throw new SetupError('请检查 SSH、Linux x86_64、主目录写权限、tar、flock 和 sha256sum。', { cause: error })
      }
    } else {
      result = await remote(draft, program, { ...request(config, draft), action: 'plan' }, signal)
      if (result.mode !== draft.mode || !/^[a-f0-9]{64}$/.test(result.id) || !Array.isArray(result.managed) ||
          !Array.isArray(result.issues) || !Array.isArray(result.origins) || !Array.isArray(result.packages) ||
          result.ready && !/^[a-f0-9]{40}$/.test(result.commit)) throw expired()
    }
    const expires = Date.now() + timeout
    const planHash = sha256(JSON.stringify([draft, result, config.revision, expires, lock]))
    if (plans.size >= 16) plans.delete(plans.keys().next().value)
    plans.set(planHash, { draft, result, revision: config.revision, expires })
    const packages = result.mode === 'fresh' ? [...result.packages, ...wheels.map(w => `${w.name}==${w.version}`)] : result.packages
    return { ...result, packages, planHash }
  }

  function approved(body, revision) {
    const found = plans.get(body.planHash)
    if (!found || found.expires < Date.now() || found.revision !== revision) throw expired()
    const { draft, result } = found
    const row = body.id && result.managed.find(item => item.id === body.id)
    if (body.id ? !row || row.active : !result.ready) throw expired()
    return { draft, result, row }
  }

  function review(body, revision) {
    const { draft, result, row } = approved(body, revision)
    const { host, user, port, key, delivery, mirror } = draft
    if (row) return { host, user, port, key, target: row.path, mode: row.mode }
    return { host, user, port, key, mode: result.mode, target: result.target, python: result.python,
      sourcePath: result.sourcePath, commit: result.commit, packages: result.packages.join(' · '),
      origins: result.origins.join(' · '), delivery, mirror, lock: result.mode === 'fresh' ? lock : '' }
  }

  function start(config, body) {
    if (running) throw new SetupError('环境准备任务正在运行。')
    const { draft, result } = approved(body, config.revision)
    const access = acquireAccess(state, false)
    if (!access) throw expired()
    const { host, user, port, mode } = draft
    job = { id: randomUUID(), status: 'running', host, user, port, mode, progress: 0,
      python: result.python, sourcePath: result.sourcePath, detail: '正在准备隔离环境。' }
    stop = new AbortController()
    const signal = AbortSignal.any([stop.signal, AbortSignal.timeout(4 * 3600 * 1000)])
    function report(progress, detail, name) { Object.assign(job, { progress, detail, name }) }
    async function prepare() {
      if (mode === 'controller') {
        const args = cmd => sshArgs(draft, cmd)
        const checked = await controllerPlan(args, signal)
        if (checked.target !== result.target || checked.issues.length) throw expired()
        await bootstrapController(args, cache, signal)
      } else {
        const { id, target, repo, commit, python, base, packages } = result
        const endpoint = destination(draft)
        db.prepare('INSERT OR IGNORE INTO environments VALUES(?,?,?,?,?)')
          .run(endpoint, id, target, mode, randomBytes(32).toString('hex'))
        const req = request(config, draft)
        const row = req.owned.find(item => item.path === target && item.id === id && item.mode === mode)
        if (!row) throw expired()
        const expected = { id, target, repo, commit, python, base, packages, reuse: result.reuse, sourceReady: result.sourceReady }
        await prepareEnvironment(draft, install, { ...req, expected, nonce: row.nonce, reuse: result.reuse }, wheels, cache, signal, report)
      }
      report(100, '准备完成，请重新检测并确认路径。')
      job.status = 'ready'
    }
    running = prepare().catch(error => {
      job.status = 'failed'
      report(job.progress, error instanceof SetupError ? error.message : '环境准备未完成，请检查权限、磁盘和网络后重试。')
    }).finally(() => {
      access.close()
      running = stop = undefined
    })
    return { ...job }
  }

  async function remove(config, body, signal) {
    const { draft, row } = approved(body, config.revision)
    const req = request(config, draft)
    if (!req.owned.some(item => item.id === row.id && item.path === row.path)) throw expired()
    const result = await remote(draft, program, { ...req, action: 'remove', id: row.id, path: row.path }, signal)
    if (result.removed !== true) throw expired()
    db.prepare('DELETE FROM environments WHERE endpoint = ? AND path = ?').run(destination(draft), row.path)
    plans.delete(body.planHash)
    return { removed: true }
  }

  return { plan, start, remove, review, registered,
    status(id) {
      if (id && job?.id !== id) throw expired()
      return job ? { ...job } : { status: 'idle' }
    },
    async close() { stop?.abort(); await running },
  }
}
