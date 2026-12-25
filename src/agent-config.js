import { randomUUID } from 'node:crypto'
import { modelId } from './agh-models.js'
import { SetupError } from './tools.js'

const exact = (body, names) => body && Object.keys(body).length === names.length && names.every(name => Object.hasOwn(body, name))

export function validateAgent(path, body) {
  if (path === '/agent/decision') {
    if (exact(body, ['runId', 'hash', 'decision']) && typeof body.runId === 'string' && /^\d{8}-api-[a-f0-9]{24}$/.test(body.runId) &&
      typeof body.hash === 'string' && /^[a-f0-9]{64}$/.test(body.hash) && ['approve', 'reject'].includes(body.decision)) return
  } else if (path === '/agent/save' && exact(body, ['engine']) && body.engine === 'opencode') return
  else if (exact(body, ['engine', 'route', 'model']) && body.engine === 'agh' && modelId(body.route) && modelId(body.model)) return
  throw Error('PAA_INVALID_AGENT_ACTION')
}

function validateCapture(body) {
  if ((Object.hasOwn(body, 'auto_capture') && typeof body.auto_capture !== 'boolean') ||
      (Object.hasOwn(body, 'capture_policy') && (body.capture_policy !== 'on_demand' || body.auto_capture !== true))) {
    throw Error('PAA_INVALID_OPTIMIZATION_POLICY')
  }
}

const taskFields = new Set(['model', 'objective', 'gpu_num', 'base_image', 'budget_minutes', 'auto_capture', 'capture_policy'])

export function validateTask(body) {
  validateCapture(body)
  const { gpu_num, budget_minutes } = body
  if (Object.keys(body).every(field => taskFields.has(field)) && body.objective === 'tpot' &&
      (!Object.hasOwn(body, 'gpu_num') || (Number.isSafeInteger(gpu_num) && gpu_num >= 1)) &&
      (!Object.hasOwn(body, 'base_image') || body.base_image === 'sglang:baseline') &&
      (!Object.hasOwn(body, 'budget_minutes') || (Number.isInteger(budget_minutes) && budget_minutes >= 10 && budget_minutes <= 4320))) return
  throw Error('PAA_INVALID_TASK')
}

export function validateRun(body) {
  validateCapture(body)
  const base = ['model', 'objective', 'gpu_num']
  if (Object.hasOwn(body, 'auto_capture')) base.push('auto_capture')
  if (Object.hasOwn(body, 'capture_policy')) base.push('capture_policy')
  if (exact(body, base)) return
  const policy = [...base, 'optimization', 'attempts', 'hours', 'sourceConsent', 'approval']
  const authorized = body.approval === 'manual' ? exact(body, policy)
    : body.approval === 'auto' && body.executionConsent === 'yes' && exact(body, [...policy, 'executionConsent'])
  if (authorized && body.optimization === 'autonomous' && body.sourceConsent === 'yes' &&
    Number.isInteger(body.attempts) && body.attempts >= 1 && body.attempts <= 5 &&
    Number.isInteger(body.hours) && body.hours >= 1 && body.hours <= 24) return
  throw Error('PAA_INVALID_OPTIMIZATION_POLICY')
}

export function agentSelection(db, actor, models, legacyKey) {
  db.exec('CREATE TABLE IF NOT EXISTS agent_settings(id INTEGER PRIMARY KEY CHECK(id=1), selection TEXT NOT NULL)')
  const owner = actor.role === 'owner' && actor.org === 'local'
  const get = db.prepare('SELECT selection FROM agent_settings WHERE id=1')
  if (!get.get()) {
    const engine = legacyKey || !owner ? 'opencode' : 'agh'
    db.prepare('INSERT OR IGNORE INTO agent_settings VALUES(1,?)').run(JSON.stringify({ engine }))
  }
  function stored() {
    const value = JSON.parse(get.get().selection)
    // The old path is only an input to the v0.20 site fingerprint. Never open
    // it or pass it to the UI, the model or the Python driver.
    if (value.engine === 'agh' && value.workspace) {
      const { workspace, route, model } = value
      value.legacy = { workspace, route, model }
    }
    return value
  }
  function current() {
    const { engine, route = '', model = '', legacy } = stored()
    return { engine, route, model, owner, ready: engine === 'agh' && owner && modelId(route) && modelId(model),
      ...(owner && legacy && !legacy.route && !legacy.pinned && { legacyDefault: true }) }
  }
  function previous(agent) {
    const { legacy } = stored()
    if (!legacy || !agent.ready) return
    const target = legacy.pinned || legacy
    if (target.route !== agent.route || target.model !== agent.model) return
    const { workspace, route, model } = legacy
    return { workspace, route, model, engine: 'agh', owner: true, ready: true }
  }
  function save(version, selection, tested) {
    db.exec('BEGIN IMMEDIATE')
    try {
      const changed = db.prepare('UPDATE server SET version=? WHERE id=1 AND version=?').run(randomUUID(), version)
      if (changed.changes) {
        const { legacy } = stored()
        if (legacy && !legacy.route && !legacy.pinned && tested?.default && selection.engine === 'agh') {
          legacy.pinned = { route: selection.route, model: selection.model }
        }
        db.prepare('UPDATE agent_settings SET selection=? WHERE id=1').run(JSON.stringify({ ...selection, legacy }))
      }
      db.exec('COMMIT')
      return changed.changes === 1
    } finally {
      if (db.isTransaction) db.exec('ROLLBACK')
    }
  }
  async function test(selection, signal) {
    if (!owner) throw new SetupError('请由本机 AGH 所有者选择并测试模型。')
    try {
      return await models.invoke(selection, { kind: 'probe' }, signal)
    } catch (error) {
      signal.throwIfAborted()
      throw new SetupError(error.message || '底座模型测试失败，请检查模型账户及插件信任。')
    }
  }
  return { current, previous, save, test }
}
