import { createHash, randomUUID } from 'node:crypto'
import { accessSync, constants, mkdirSync, statSync } from 'node:fs'
import { isIP } from 'node:net'
import { homedir } from 'node:os'
import { delimiter, isAbsolute, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { diagnose } from './diagnostics.js'
import { validDrivePath, validKeyPath, validPosixPath as validPath } from './local-path.js'
import { createRuntime, hostPython, storedBusy } from './runtime.js'
import { RuntimeResponse } from './python-runtime.js'
import { SetupError, SSHError } from './tools.js'
import { acquireAccess, connectionActions, connectionState } from './connection.js'
import { managedSite } from './managed.js'
import { environmentManager } from './environment.js'
import { inspectEnvironment } from './environment-probe.js'
import { validModel } from './model.js'
import { datasetStore, gsmId, validPart } from './datasets.js'
import { datasetId, maxRows } from './dataset-format.js'
import { windows } from './host.js'
import { openCode } from './opencode.js'
import { agentSelection } from './agent-config.js'
import { ModelError } from './agh-models.js'
import { experimentBudget } from './agh-budget.js'
import { archives } from './archives.js'

const paths = { driver: 'PAA_DRIVER', site: 'PAA_SITE_CONFIG', reference: 'PAA_RUN_DIR', runs: 'PAA_RUNS_ROOT' }
const connection = ['host', 'user', 'port', 'key']
const driverSuffix = '/source-override-code/bin/run.py'
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const fail = (status, detail) => ({ status, data: { detail } })
const conflict = () => fail(409, '服务器配置已更改，请在服务器配置页重新读取配置后再操作。')
const changing = new Set([...Object.keys(connectionActions), '/settings/save', '/setup/install', '/l3/activate'])
const inProgress = () => fail(409, '有操作正在执行，请稍后再试。')
const busy = () => fail(409, '任务仍在执行，请暂缓升级或切换工作区。请先暂停实验或等待调优和 S0 任务结束。')

const emptyServer = { mode: 'none', host: '', user: '', port: 22, key: '', site: '', reference: '', driver: '', runs: '' }

const sourcePin = body => validPath(body.sourcePath) && validPath(body.python) &&
  typeof body.sourceHash === 'string' && /^[a-f0-9]{64}$/.test(body.sourceHash)

function addSharedPaths(fields, body) {
  if (!body || !Object.hasOwn(body, 'sharedPaths')) return
  const value = body.sharedPaths
  if (!validPath(body.sourcePath) || typeof value !== 'string' || value.length > 2048) throw Error('PAA_INVALID_SHARED_PATHS')
  const grants = value.split('\n')
  if (grants.length > 8 || grants.length !== new Set(grants).size ||
      grants.some(path => !validPath(path) || path.endsWith('/') || /[\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(path))) {
    throw Error('PAA_INVALID_SHARED_PATHS')
  }
  fields.push('sharedPaths')
}

export function validateAction(path, body) {
  const keys = names => body && names.length === Object.keys(body).length && names.every(k => Object.hasOwn(body, k))
  if (path.startsWith('/environment/')) {
    const hash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
    if (path === '/environment/start' && keys(['planHash']) && hash(body.planHash)) return
    if (path === '/environment/remove' && keys(['planHash', 'id']) && hash(body.planHash) && hash(body.id)) return
    const fields = ['python', 'sourcePath', 'base']
    if (path !== '/environment/plan' || !keys([...connection, ...fields, 'mode', 'mirror', 'delivery']) ||
        !fields.every(k => body[k] === '' || (validPath(body[k]) && !/[\p{Cf}\p{Cs}\p{Zl}\p{Zp}]|\/$/u.test(body[k]))) ||
        !['source', 'fresh', 'controller'].includes(body.mode) || !['pypi', 'tsinghua'].includes(body.mirror) ||
        !['host', 'remote'].includes(body.delivery) || (body.mode !== 'fresh' && body.mirror !== 'pypi') ||
        (body.mode === 'controller' && (body.base || body.delivery !== 'host'))) throw Error('PAA_INVALID_ACTION')
    const { host, user, port, key } = body
    return validateDraft('/settings/connect', { host, user, port, key })
  }
  if (path.startsWith('/ai/')) {
    if ((path === '/ai/remove' || path === '/ai/test') && keys([])) return
    if ((path === '/ai/save' || path === '/ai/test') && keys(['token', 'payload']) &&
        typeof body.token === 'string' && /^[a-f0-9]{32}$/.test(body.token) &&
        typeof body.payload === 'string' && /^[A-Za-z0-9+/]{56,384}={0,2}$/.test(body.payload)) return
    throw Error('PAA_INVALID_ACTION')
  }
  if (path.startsWith('/setup/')) {
    const fields = ['python', 'sourcePath', 'modelPath', 'site', 'reference', 'runs']
    const expected = [...connection, ...fields]
    addSharedPaths(expected, body)
    if (path === '/setup/install' && body?.sourcePath) {
      if (!sourcePin(body)) throw Error('PAA_INVALID_SITE')
      expected.push('sourceHash')
    }
    if (!keys(expected) ||
        !fields.every(k => body[k] === '' || validPath(body[k])) || body.runs.length > 410 ||
        (body.runs && body.runs.replace(/\/$/, '') === body.reference.replace(/\/$/, ''))) throw Error('PAA_INVALID_SITE')
    const { host, user, port, key } = body
    return validateDraft('/settings/connect', { host, user, port, key })
  }
  if (path.startsWith('/datasets/')) {
    if (path === '/datasets/upload') {
      if (keys(['name', 'token', 'count', 'bytes', 'datasetId', 'part', 'parts', 'payload']) && validPart(body)) return
    } else if (keys(['datasetId']) && datasetId(body.datasetId) &&
        (path === '/datasets/deploy' || (path === '/datasets/remove' && body.datasetId !== gsmId))) return
    throw Error('PAA_INVALID_ACTION')
  }
  if (path.startsWith('/l3/')) {
    const hash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
    const absolute = value => validPath(value) && !/[\p{Cf}\p{Cs}\p{Zl}\p{Zp}]|\/$/u.test(value)
    if (path === '/l3/activate') {
      if (keys(['id', 'seal']) && typeof body.id === 'string' && /^[a-f0-9]{32}$/.test(body.id) && hash(body.seal)) return
    } else {
      const fields = ['model', 'gpus', 'datasetId', 'nsys', 'port']
      if (path === '/l3/start') fields.push('planHash')
      if (keys(fields) && (path === '/l3/check' || hash(body.planHash)) &&
          absolute(body.model) && validModel(body.model) && body.datasetId === gsmId &&
          (body.nsys === '' || absolute(body.nsys)) &&
          Number.isInteger(body.port) && body.port >= 1024 && body.port <= 65535 &&
          typeof body.gpus === 'string' && body.gpus.length <= 512 && /^\d+(,\d+)*$/.test(body.gpus) &&
          body.gpus.split(',').every((id, i, ids) => Number.isSafeInteger(+id) && String(+id) === id &&
            (!i || +id > +ids[i - 1]))) return
    }
    throw Error('PAA_INVALID_ACTION')
  }
  if (path === '/tune/start') {
    const fields = ['model', 'level', 'gpu', 'python']
    if (datasetId(body?.datasetId) && Number.isSafeInteger(body.samples) && body.samples > 0 && body.samples <= maxRows) {
      fields.push('datasetId', 'samples')
    }
    if (body?.sourcePath && sourcePin(body)) fields.push('sourcePath', 'sourceHash')
    addSharedPaths(fields, body)
    if (keys(fields) && validPath(body.model) && validPath(body.python) &&
        ['L1', 'L2'].includes(body.level) && Number.isSafeInteger(body.gpu) && body.gpu >= 0) return
  } else if (path === '/tune/cancel') {
    if (keys(['id']) && typeof body.id === 'string' && /^[a-f0-9]{32}$/.test(body.id)) return
  }
  throw Error('PAA_INVALID_ACTION')
}

export function validateDraft(path, body) {
  if (!body || typeof body !== 'object') throw Error('PAA_SETTINGS_REQUIRED')
  if (Object.hasOwn(connectionActions, path)) {
    if (Array.isArray(body) || Object.keys(body).length) throw Error('PAA_SETTINGS_FIELDS')
    return
  }
  if (path === '/settings/save' && body.mode === 'inherit' && Object.keys(body).length === 1) return
  const full = path !== '/settings/connect'
  const fields = full ? [...connection, 'mode', ...Object.keys(paths)] : connection
  if (Object.keys(body).length !== fields.length || fields.some(k => !Object.hasOwn(body, k))) throw Error('PAA_SETTINGS_FIELDS')
  const { host, user, port, key } = body
  if (typeof host !== 'string' || host.length > 253 || (!isIP(host) && !/^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/.test(host)) ||
      typeof user !== 'string' || (user && !/^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,63}$/.test(user)) ||
      !Number.isInteger(port) || port < 1 || port > 65535 || (key !== '' && !validKeyPath(key, process.platform))) throw Error('PAA_INVALID_SSH')
  if (full && (body.mode !== 'ssh' || Object.keys(paths).some(k => !validPath(body[k])) ||
      !body.driver.endsWith(driverSuffix) || body.runs.replace(/\/$/, '') === body.reference.replace(/\/$/, ''))) throw Error('PAA_INVALID_SITE')
}

function inherited() {
  const env = process.env
  const [host, user = ''] = (env.PAA_SSH_TARGET || '').split('@').reverse()
  const values = Object.fromEntries(Object.entries(paths).map(([k, name]) => [k, windows && !host ? '' : env[name] || '']))
  const key = env.PAA_SSH_KEY || ''
  return { mode: 'inherit', host, user, port: Number(env.PAA_SSH_PORT || 22), key: validKeyPath(key, process.platform) ? key : '', ...values }
}

function executable(path) {
  try {
    if (!windows) accessSync(path, constants.X_OK)
    return statSync(path, { throwIfNoEntry: false })?.isFile() === true
  } catch (error) {
    if (['ENOENT', 'ENOTDIR', 'EACCES', 'EPERM'].includes(error.code)) return false
    throw error
  }
}

function hasOpenCode() {
  const { PAA_OPENCODE_BIN: override, PATH = '', PATHEXT, LOCALAPPDATA } = process.env
  const bin = override || 'opencode'
  const suffixes = windows ? (PATHEXT || '.COM;.EXE;.BAT;.CMD').toLowerCase().split(delimiter).filter(Boolean) : ['']
  if (windows && suffixes.some(ext => bin.toLowerCase().endsWith(ext))) suffixes.unshift('')
  const found = path => suffixes.some(ext => executable(path + ext))
  if (isAbsolute(bin)) return found(bin)
  if (PATH.split(delimiter).some(dir => isAbsolute(dir) && found(join(dir, bin)))) return true
  // Match the Windows installation fallback used by auto_drive.driver_env.
  return Boolean(windows && !override && LOCALAPPDATA && isAbsolute(LOCALAPPDATA) &&
    executable(join(LOCALAPPDATA, 'PAA', 'OpenCode', 'v2.5.1', 'opencode.exe')))
}

export function targetName(config) {
  return config.host ? `${config.user ? config.user + '@' : ''}${config.host}` : 'AGH 本机'
}

function siteState(state, config) {
  if (config.mode !== 'ssh') return state
  // Keep task history and driver locks bound to the original server, not the connection status.
  const identity = digest([targetName(config), config.port, config.runs.replace(/\/$/, '')])
  return windows ? join(state, 's', identity.slice(0, 32)) : join(state, 'sites', identity)
}

function engineOptions(state, config) {
  if (config.mode === 'inherit') {
    if (config.host && process.env.PAA_SSH_KEY && !config.key) {
      throw new SetupError('PAA_SSH_KEY 无效，请指定 AGH 主机上的私钥绝对路径或移除此环境变量。')
    }
    return { state, env: { PAA_SSH_KEY: config.key } }
  }
  const target = targetName(config)
  const env = { PAA_SSH_TARGET: target, PAA_SSH_PORT: String(config.port), PAA_SSH_KEY: config.key }
  for (const [key, name] of Object.entries(paths)) env[name] = config[key]
  // drive.py freezes absolute script paths, not just their digests. The
  // original deployment is verified against the current engine before use.
  if (config.bootstrap && config.executionRelease && config.executionRelease !== config.release) {
    env.PAA_DRIVER = config.driver.replace(`/releases/${config.release}/`, `/releases/${config.executionRelease}/`)
  }
  return { state: siteState(state, config), env }
}

function profileState(root, profile, actor) {
  // Bound engine path depth; case-sensitive IDs cannot be directory names on Windows.
  if (windows) return join(root, 'p', digest([profile, actor.org, actor.id]).slice(0, 32))
  const state = join(root, 'profiles', Buffer.from(profile).toString('base64url'))
  // Preserve the original machine owner's profile, never share it with another principal.
  const local = [process.env.USER, process.env.USERNAME, process.env.LOGNAME].find(v => v?.trim())?.trim() || 'local'
  if (actor.org === 'local' && actor.role === 'owner' && actor.id === local) return state
  return join(state, 'principals', digest([actor.org, actor.id]))
}

// AGH can overlap two plugin generations. A compare-and-swap in SQLite prevents a stale
// settings page or a delayed approval from overwriting a newer selection.
export function createSession(actor, models) {
  let profile, root, state, db, datasets, ai, runtime, revision, site, switching = false, writing = 0, closed = false
  let history, interpreter, environments
  let reviewJob, agents, observation
  function settings(profileId) {
    if (closed || !profileId || (profile && profile !== profileId)) throw Error('PAA_PROFILE_MISMATCH')
    if (!db) {
      const home = process.env.AGH_HOME || join(homedir(), '.agh')
      if (windows ? !validDrivePath(home, true) : !isAbsolute(home)) throw Error('PAA_HOME_INVALID')
      profile = profileId
      root = join(home, 'data/paa')
      state = profileState(root, profile, actor)
      mkdirSync(state, { recursive: true, mode: 0o700 })
      const file = join(state, 'settings.db')
      db = new DatabaseSync(file)
      db.exec(`CREATE TABLE IF NOT EXISTS server(id INTEGER PRIMARY KEY, version TEXT NOT NULL, config TEXT);
               INSERT OR IGNORE INTO server VALUES(1, '', NULL);
               CREATE TABLE IF NOT EXISTS workspace(id INTEGER PRIMARY KEY, owner TEXT NOT NULL);
               INSERT OR IGNORE INTO workspace VALUES(1, lower(hex(randomblob(16))))`)
      datasets = datasetStore(db)
      ai = openCode(db, state)
      agents = agentSelection(db, actor, models, Boolean(ai.id()))
      const owner = db.prepare('SELECT owner FROM workspace WHERE id=1').get().owner
      site = managedSite(owner, datasets)
      environments = environmentManager(db, state, owner)
      interpreter = hostPython(root)
      history = archives(owner, target => ({ ...engineOptions(state, target), interpreter }))
    }
    const row = db.prepare('SELECT version, config FROM server WHERE id=1').get()
    const stored = row.config && JSON.parse(row.config)
    // An explicit deletion must not silently connect to PAA_SSH_TARGET.
    const config = stored?.mode === 'inherit'
      ? process.env.PAA_SSH_TARGET ? { ...inherited(), paused: true } : emptyServer
      : stored || inherited()
    if (config.managed && config.release !== site.release) {
      // Keep the old connection and job handles, not its retired library selection.
      delete config.kbId
      delete config.kbName
      config.ready = config.deepReady = false
    }
    const remote = Boolean(config.host)
    const configured = !config.paused && config.ready !== false &&
      (config.managed ? config.deepReady : Boolean(config.site && (!remote || config.driver)))
    const autoDevelop = !remote && process.platform === 'linux' && (process.env.PAA_AUTO_DEVELOP ?? '1') === '1'
    return { ...config, version: row.version, remote, configured, autoDevelop,
      revision: digest([row.version, config, autoDevelop]) }
  }

  async function view({ version, ...config }) {
    const status = await ai.status(hasOpenCode())
    const opencode = status.saved ? status.installed : status.external
    const agent = agents.current()
    if (agent.engine === 'opencode') agent.ready = opencode
    const last = observation?.revision === config.revision ? observation : null
    const upgradeRequired = Boolean(config.managed && config.release !== site.release)
    return { status: 200, data: { ...config, ...(upgradeRequired && { upgradeRequired }), paused: Boolean(config.paused), connection: connectionState(config, last),
      ...(last?.error && { connectionDetail: last.error }), hostPlatform: process.platform, ai: status, opencode, agent } }
  }

  // Profile effects have a 30 s deadline, shorter than some first downloads.
  // Only an admitted effect starts work. Status queries never restart a job.
  function startReview(config, path, body) {
    if (reviewJob && !reviewJob.result) return fail(409, '当前已有连接测试，请等待完成。')
    const key = path.startsWith('/agent/') ? body : ai.unlock(path, body, config.revision)
    const controller = new AbortController()
    const job = { id: randomUUID(), controller }
    reviewJob = job
    job.done = configureAI(config, path, key, controller.signal).then(
      result => { job.result = result },
      error => { job.result = fail(422, error instanceof SetupError ? error.message : '复核配置未完成，请刷新后检查。') },
    )
    return reviewStatus(job.id)
  }
  function reviewStatus(id) {
    if (reviewJob?.id !== id) return fail(404, '测试回执已失效，请刷新配置。')
    return reviewJob.result ?? { status: 202, data: { job: id } }
  }

  async function configureAI(config, path, key, signal) {
    const selection = path.startsWith('/agent/')
    const tested = selection ? key.engine === 'agh' : path !== '/ai/remove'
    let target
    if (tested) {
      writing++
      try {
        if (selection) target = await agents.test(key, signal)
        else await ai.test(key, signal)
      } finally {
        writing--
      }
    }
    if (!path.endsWith('/test')) {
      if (writing || switching) return fail(409, '有操作正在执行，请稍后再更新 AI 配置。')
      switching = true
      try {
        if (runtime && await runtime.busy(signal)) return fail(409, '任务仍在执行，请先暂停实验或等待任务结束再更新 AI 配置。')
        signal.throwIfAborted()
        if (closed || !(selection ? agents.save(config.version, key, target) : ai.change(config.version, key))) return conflict()
        await runtime?.close()
        runtime = revision = undefined
      } finally {
        switching = false
      }
    }
    const { data: saved } = await view(settings(profile))
    return { status: 200, data: { settings: saved, tested } }
  }
  async function idle(config, signal, query = false) {
    // Check the persisted task DB too: a freshly loaded generation may not have
    // started its own API while a driver is still running in the old generation.
    try {
      if (runtime && await runtime.busy(signal, query)) return false
      if ((!runtime || revision !== config.revision) && config.remote && !config.paused &&
          await storedBusy(interpreter, siteState(state, config), signal, query)) return false
    } catch (error) {
      signal.throwIfAborted()
      if (error instanceof RuntimeResponse) throw error
      throw new SetupError('无法核实本地实验任务是否结束，未切换服务器。', { cause: error })
    }
    return config.paused || !config.managed || !await site.busy(config, signal)
  }

  async function switchTo(config, draft, signal, action) {
    if (writing) return fail(409, '有操作正在执行，请稍后再切换服务器。')
    switching = true
    try {
      if (action ? !(await idle(config, signal)) : runtime && await runtime.busy(signal)) return busy()
      signal.throwIfAborted()
      if (closed || config.revision !== settings(profile).revision) return conflict()
      let inspection
      if (Object.hasOwn(connectionActions, action)) {
        const { version, revision: previous, remote, configured, autoDevelop, paused, ...saved } = config
        if (action === '/settings/delete') {
          draft = emptyServer
        } else if (action === '/settings/disconnect') {
          draft = { ...saved, paused: true }
        } else {
          draft = { ...saved, ...await site.reconnect(config, signal) }
        }
      } else if (action === '/l3/activate') {
        const { site: template, reference } = await site.l3(config, { path: action, body: draft }, signal)
        const { checks } = await diagnose({ ...config, site: template, reference }, true, signal)
        const failed = checks.find(row => !row.ok)
        if (failed || !checks.length) throw new SetupError(failed ? `${failed.label}：${failed.detail}` : '未收到 L3 站点检查结果。')
        const { version, revision: previous, configured, autoDevelop, remote, executionRelease, ...saved } = config
        const runs = executionRelease ? `${config.runs.slice(0, -executionRelease.length)}${config.release}` : config.runs
        draft = { ...saved, runs, site: template, reference, deepReady: true, bootstrap: draft }
      } else if (action === '/setup/install') {
        inspection = await site.inspect(draft, true, signal)
        const { deployment, deepReady } = inspection
        const { workspace, runner, interpreter, manifestHash, release, driver } = deployment
        if (release !== site.release || ![workspace, runner, interpreter, driver, deployment.runs].every(validPath) ||
            !driver.endsWith(driverSuffix) || !/^[a-f0-9]{64}$/.test(manifestHash)) throw new SetupError('远程安装未返回有效的工作区路径和版本。')
        draft = { ...draft, mode: 'ssh', managed: true, ready: true, deepReady, workspace,
          requestedRuns: draft.runs, runs: deployment.runs, runner, interpreter, manifestHash, release, driver }
        const wizard = [draft.site, draft.reference].some(path => /\/\.agh\/paa\/[a-f0-9]{32}\/bootstrap\//.test(path))
        if (wizard) {
          const carry = config.bootstrap && deepReady && draft.site === config.site && draft.reference === config.reference
            ? await site.carry(config, draft, signal) : null
          if (carry?.ok) {
            draft.bootstrap = carry.bootstrap
            draft.executionRelease = carry.executionRelease
            draft.runs = deployment.runs = carry.runs
            deployment.checks.push({ label: 'L3 · 兼容性', ok: true,
              detail: '已核对引擎、推理环境与封存证据，沿用 S0 和原实验目录。暂停的实验可手动续跑。' })
          } else {
            draft.site = draft.reference = ''
            draft.deepReady = inspection.deepReady = false
            deployment.checks.push({ label: 'L3 · 兼容性', ok: false, optional: true,
              detail: `${carry?.reason || '未能验证原站点与 S0 的绑定。'} 已保留历史记录，请重新执行 S0 并确认封存。` })
          }
        }
      }
      if (action) {
        signal.throwIfAborted()
        if (closed || config.revision !== settings(profile).revision) return conflict()
      }
      if (draft) {
        const { version } = config
        const saved = draft.mode !== 'inherit' ? draft : draft.paused ? { mode: 'inherit', paused: true } : null
        const result = db.prepare('UPDATE server SET version=?, config=? WHERE id=1 AND version=?')
          .run(randomUUID(), saved && JSON.stringify(saved), version)
        if (!result.changes) return conflict()
      }
      await Promise.all([runtime?.close(), history.close()])
      runtime = undefined
      revision = undefined
      const current = settings(profile)
      if (action) {
        observation = ['/setup/install', '/l3/activate', '/settings/reconnect'].includes(action)
          ? { revision: current.revision } : undefined
      }
      const result = await view(current)
      return inspection ? { status: 200, data: { settings: result.data, inspection } } : result
    } finally {
      switching = false
    }
  }

  async function dispatch(input, c, send) {
      const { path, body } = input
      const config = settings(c.scope.profileId)
      if (path.startsWith('/ai/status/')) return reviewStatus(path.slice('/ai/status/'.length))
      if (path.startsWith('/runtime/status/')) return interpreter.status(path.slice('/runtime/status/'.length))
      if (path === '/environment/current' || path.startsWith('/environment/status/')) {
        return { status: 200, data: environments.status(path === '/environment/current' ? undefined : path.split('/').at(-1)) }
      }
      if (input.revision && config.revision !== input.revision) return conflict()
      if (switching) return fail(409, '正在切换服务器，请稍后重试。')
      if (path === '/runtime/info') return interpreter.inspect(c.signal)
      if (path === '/runtime/install') return interpreter.prepare()
      if (path === '/settings') return view(config)
      if (path === '/agent/models') {
        if (!agents.current().owner) return fail(403, '仅本机 AGH 所有者可以查看模型账户。')
        return { status: 200, data: { models: await models.list(c.signal) } }
      }
      if (path === '/ai/key') return { status: 200, data: ai.issue(config.revision) }
      if (path === '/agent/save' && body.engine === 'opencode') return configureAI(config, path, body, c.signal)
      if (path === '/agent/test' || path === '/agent/save') return startReview(config, path, body)
      if (path === '/ai/remove') return configureAI(config, path, null, c.signal)
      if (path === '/ai/test' || path === '/ai/save') return startReview(config, path, body)
      if (path === '/datasets') return { status: 200, data: { items: datasets.list() } }
      if (path === '/datasets/key') return { status: 200, data: datasets.key() }
      if (path === '/datasets/upload') return { status: 200, data: datasets.upload(body) }
      if (path === '/datasets/remove') {
        if (writing) return fail(409, '正在使用评测数据，请稍后再移除。')
        return { status: 200, data: datasets.remove(body.datasetId) }
      }
      const command = Object.hasOwn(connectionActions, path)
      if (command) {
        if (!config.remote || (path === '/settings/delete' && config.mode !== 'ssh') ||
            (path === '/settings/disconnect' && config.paused)) return conflict()
      } else if (config.paused) {
        return fail(409, 'SSH 已断开，请先在「服务器环境」重新连接。')
      } else if (config.mode === 'none' && !path.startsWith('/settings/') && !path.startsWith('/setup/') && !path.startsWith('/environment/')) {
        return fail(409, '请先在「服务器环境」配置服务器。')
      }
      const change = changing.has(path)
      const access = acquireAccess(state, change || path === '/environment/remove')
      if (!access) return inProgress()
      try {
        // Another generation may have committed between the first read and lock acquisition.
        if (db.prepare('SELECT version FROM server WHERE id=1').get().version !== config.version) return conflict()
        if (path === '/environment/plan') return { status: 200, data: await environments.plan(config, body, c.signal) }
        if (path === '/environment/start') return { status: 200, data: environments.start(config, body) }
        if (path === '/environment/remove') {
          if (writing || !await idle(config, c.signal)) return busy()
          return { status: 200, data: await environments.remove(config, body, c.signal) }
        }
        if (change) return await switchTo(config, body, c.signal, path)
        return await online(config, input, c, send)
      } catch (error) {
        const probing = path.startsWith('/setup/') || path.startsWith('/environment/') || path === '/settings/check' || path === '/settings/connect'
        if ((error instanceof SSHError || (path === '/settings/reconnect' && error instanceof SetupError)) &&
            (!probing || connection.every(k => config[k] === body[k]))) {
          observation = { revision: config.revision, error: error.message }
          return { status: 422, data: { connection: 'error', detail: error.message } }
        }
        throw error
      } finally {
        access.close()
      }
  }

  async function online(config, input, c, send) {
      const { path, method = 'GET', body } = input
      if (path === '/upgrade/status') {
        return { status: 200, data: { busy: Boolean(writing) || !await idle(config, c.signal, true) } }
      }
      if (path === '/history' || path.startsWith('/history/')) return history.read(config, input, c, send)
      // Before a new installation has verified the sealed site, even opening
      // the old task list must not boot a driver or recover orphaned tasks.
      if (config.managed && !config.configured && (path.startsWith('/v1/paa/runs') ||
          path.startsWith('/v1/tasks') || path.startsWith('/agent/'))) {
        if (method !== 'GET' || path.startsWith('/v1/paa/runs/preflight')) {
          return fail(422, '当前 L3 工作区尚未验证，仅可查看历史记录。请在服务器环境完成初始化。')
        }
        return history.read(config, input, c, send)
      }
      if (path === '/setup/inspect') {
        const draft = { ...body, registered: environments.registered(body) }
        return { status: 200, data: await inspectEnvironment(site, draft, c.signal) }
      }
      if (path.startsWith('/tune/') || path.startsWith('/l3/') || path.startsWith('/datasets/')) {
        if (method !== 'GET') writing++
        try {
          const operation = path.startsWith('/datasets/') ? site.dataset
            : path.startsWith('/l3/') && path !== '/l3/resources' ? site.l3 : site.tune
          const data = await operation(config, input, c.signal)
          observation = { revision: config.revision }
          return { status: 200, data }
        } finally {
          if (method !== 'GET') writing--
        }
      }
      if (path === '/settings/connect' || path === '/settings/check') {
        const full = path === '/settings/check'
        const data = await diagnose(body, full, c.signal)
        if (connection.every(k => config[k] === body[k])) {
          observation = { revision: config.revision, error: data.checks[0].ok ? undefined : data.checks[0].detail }
        }
        if (full) {
          const { data: { agent } } = await view(config)
          const managed = agent.engine === 'agh'
          const detail = managed ? agent.ready ? '已选择 AGH 后台模型。' : '请在服务器环境选择并测试 AGH 模型。'
            : agent.ready ? '已选择 OpenCode 兼容模式。' : '请检查 OpenCode 或在服务器环境切换为 AGH。'
          data.checks.push({ label: managed ? 'AGH 后台模型' : 'OpenCode 兼容模式', ok: agent.ready, optional: true, detail })
        }
        return { status: 200, data }
      }
      const agent = agents.current()
      const create = method === 'POST' && path === '/v1/paa/runs'
      const needsAI = create || (method === 'POST' && path.endsWith('/resume'))
      if (needsAI && agent.engine === 'agh' && !agent.ready) return fail(422, '请先在服务器环境测试并保存 AGH 模型，或显式选择 OpenCode 兼容模式。')
      if (create && agent.engine === 'agh' && body.optimization !== 'autonomous') {
        return fail(422, '新建 AGH 实验必须明确授权发送本轮源码，并选择自主开发的预算和补丁审批方式。')
      }
      const autonomous = agent.ready && config.remote && config.managed && config.configured && Boolean(config.interpreter)
      if ((path === '/agent/decision' || (create && body.optimization === 'autonomous')) && !autonomous) {
        return fail(422, '自主开发需要已选择的 AGH 模型和已激活 L3 的受管 SSH 工作区。')
      }
      if (create && body.optimization && agent.engine !== 'agh') return fail(422, '此策略需要 AGH 后台模型，请刷新配置。')
      if (needsAI && agent.engine === 'agh') {
        await models.target(agent, c.signal)
        if (closed || switching || settings(profile).revision !== config.revision) return conflict()
      }
      if (runtime && revision !== config.revision) {
        const result = await switchTo(config, null, c.signal)
        if (result.status !== 200 || result.data.revision !== config.revision) return result.status === 200 ? conflict() : result
      }
      if (!runtime) {
        revision = config.revision
        const id = agent.engine === 'opencode' && ai.id()
        const binding = identity => digest([identity, config.workspace, config.executionRelease || config.release,
          config.site, config.reference, config.sourceHash])
        const previous = agent.ready && agents.previous(agent)
        const managed = agent.ready ? {
          selection: { ...agent, autonomous }, invoke: models.invoke,
          reserve: experimentBudget(db),
          interpreter: autonomous ? config.interpreter : '',
          binding: binding([agent.engine, agent.route, agent.model]),
          previousBinding: previous && binding(previous),
          current: () => !closed && settings(profile).revision === config.revision,
        } : null
        const options = engineOptions(state, config)
        // Never delegate a missing AGH account to an unrelated OpenCode found on PATH.
        if (agent.engine === 'agh' && !managed) options.env.PAA_AUTO_DEVELOP = '0'
        runtime = createRuntime({ interpreter, ...options, review: id ? { state, id } : null, managed })
      }
      if (method !== 'GET') writing++
      try {
        if (config.managed && method === 'POST' && !path.endsWith('/pause') &&
            !(path === '/agent/decision' && body.decision === 'reject')) await site.checkDeep(config, c.signal)
        return await send(runtime, input, c)
      } finally {
        if (method !== 'GET') writing--
      }
  }

  return {
    settings,
    environmentReview: (body, revision) => environments.review(body, revision),
    agent: () => agents.current(),
    datasetInfo: id => datasets.list().find(item => item.id === id),
    async dispatch(input, c, send) {
      try {
        return await dispatch(input, c, send)
      } catch (error) {
        if (error instanceof RuntimeResponse) return error.output
        if (error instanceof SetupError || error instanceof ModelError) return fail(422, error.message)
        throw error
      }
    },
    async close() {
      closed = true
      ai?.close()
      reviewJob?.controller.abort()
      await environments?.close()
      await reviewJob?.done
      db?.close()
      await Promise.all([runtime?.close(), history?.close(), interpreter?.close()])
    },
  }
}
