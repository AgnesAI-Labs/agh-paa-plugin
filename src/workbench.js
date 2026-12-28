import { mountConsole } from './console.js'
import { mountServer } from './server-view.js'
import { mountTasks } from './task-view.js'
import { mountResources } from './resources.js'
import { mountSetup } from './setup-view.js'
import { mountTune } from './tune-view.js'
import { mountKnowledge } from './knowledge-view.js'
import { mountDatasets } from './datasets-view.js'
import { execute, read } from './transport.js'

const connectionLabels = {
  connected: '已连接（上次检测通过）', pending: '待初始化', unchecked: '待检测',
  disconnected: '已断开', error: '连接异常',
}
const remotePages = ['tune', 'experiments', 'tasks', 'resources']

export function mountWorkbench(root, services, signal) {
  const find = id => root.querySelector(`#${id}`)
  const nav = find('navigation')
  const tabs = [...nav.querySelectorAll('button')]
  const experiments = find('experiments').firstElementChild.content
  const feedback = find('notice')
  const status = find('connection')
  const progress = find('runtime-progress')
  const phase = find('runtime-phase')
  const meter = progress.querySelector('progress')
  const changes = new BroadcastChannel('agh-paa-settings')
  signal.addEventListener('abort', () => changes.close(), { once: true })
  let config, scope, active, runtimeJob, effectPending = false, syncPending = false, navigation = 0
  const pages = {}

  function notice(message = '', failed = false) {
    feedback.textContent = message
    feedback.dataset.error = String(failed)
    feedback.hidden = !message
  }

  function showTarget() {
    const state = config.host ? config.connection || (config.managed && config.ready === false ? 'pending' : 'unchecked') : 'none'
    const label = state === 'error' && config.paused ? '已断开 · 连接异常' : connectionLabels[state]
    status.dataset.state = state
    status.textContent = config.host ? `${label} · SSH · ${config.host}` : config.configured ? '本机环境' : '未配置 SSH'
    status.title = config.host ? 'SSH 按需连接，状态表示最近一次检测结果，不代表持续在线。' : ''
  }

  function recordConnection(connection, connectionDetail) {
    if (config.connection === connection && config.connectionDetail === connectionDetail) return
    config = { ...config, connection, connectionDetail }
    showTarget()
    pages.setup.connection()
    changes.postMessage(null)
  }

  function blocked(page) {
    return page === 'server' ? config?.paused : remotePages.includes(page) && (config?.paused || config?.mode === 'none')
  }

  function clearRuntime() {
    if (!runtimeJob) return
    runtimeJob = undefined
    progress.hidden = true
    phase.textContent = ''
  }
  signal.addEventListener('abort', clearRuntime, { once: true })

  const invalidRuntime = () => Object.assign(Error('无法读取 PAA 服务回执。'), { runtimeError: true })

  // Parallel reads (e.g. GPUs and models) share one status request per tick.
  async function pollRuntime(runtime, checkCurrent) {
    const { job } = runtime
    const path = `/runtime/status/${encodeURIComponent(job)}`
    let previous
    while (true) {
      if (!job || runtime?.job !== job) throw invalidRuntime()
      const percent = runtime.phase === 'download' ? Math.floor(100 * runtime.received / runtime.bytes) : null
      const label = runtime.phase === 'check' ? '正在检测本地 Python 运行时…'
        : percent === null ? `正在为 AGH 主机安装 Python 运行时 · ${runtime.platform}`
          : `正在为 AGH 主机下载 Python 运行时 · ${runtime.platform} · ${percent}%`
      if (label !== previous) {
        previous = label
        phase.textContent = label
        if (percent === null) meter.removeAttribute('value')
        else meter.value = percent
        progress.hidden = false
      }
      await new Promise(resolve => setTimeout(resolve, 1000))
      checkCurrent()
      const result = await read(services, path)
      checkCurrent()
      if (result.status !== 202) return result
      runtime = result.data?.runtime
    }
  }

  async function request(path, options, query = read) {
    signal.throwIfAborted()
    const previous = config?.revision
    const previousScope = scope
    const ticket = navigation
    const revision = path === '/settings' ? undefined : previous
    let result, runtimeFailure = false
    if (options) {
      if (effectPending) throw Error('请先完成当前操作的审批。')
      const input = { path, ...options, revision }
      if (typeof input.body === 'string') input.body = JSON.parse(input.body)
      if (input.body === undefined) delete input.body
      effectPending = true
      nav.inert = true
      try {
        result = await execute(services, input, signal, message => {
          const dialog = find('create-dialog')
          if (dialog?.open && find('cancel-create').disabled) dialog.close()
          notice(message)
        })
        const agent = path === '/agent/test' || path === '/agent/save'
        if (agent || path === '/ai/test' || path === '/ai/save') {
          const job = result.data?.job
          while (result.status === 202) {
            if (!job || result.data?.job !== job) throw Error('测试回执无效，请重新读取配置。')
            notice(agent ? '已批准，正在测试 AGH 模型…'
              : '已批准，正在准备 OpenCode 并测试 DeepSeek 连接。首次下载约 64–80 MB，请稍候。')
            await new Promise(resolve => setTimeout(resolve, 800))
            signal.throwIfAborted()
            result = await read(services, `/ai/status/${encodeURIComponent(job)}`)
          }
        }
      } finally {
        effectPending = false
        nav.inert = false
        notice()
        if (syncPending) void syncSettings()
      }
    } else {
      result = await query(services, path, revision)
    }
    if ((!options || path === '/runtime/install') && result.status === 202 && result.data?.runtime) {
      const checkCurrent = () => {
        signal.throwIfAborted()
        if (ticket !== navigation || previous !== config?.revision || scope !== previousScope) throw Error('配置已切换，请重新读取。')
      }
      checkCurrent()
      const { runtime } = result.data
      if (!runtimeJob || runtimeJob.job !== runtime.job) {
        const done = pollRuntime(runtime, checkCurrent).finally(() => {
          if (runtimeJob?.done === done) clearRuntime()
        })
        runtimeJob = { job: runtime.job, done }
      }
      result = await runtimeJob.done
      checkCurrent()
      if (result.status >= 400) runtimeFailure = true
      else {
        if (result.status !== 200 || result.data?.ready !== true) throw invalidRuntime()
        // Re-read the installed state after a manual install; never replay the POST.
        result = await query(services, options ? '/runtime/info' : path, revision)
        if (result.status === 202 && result.data?.runtime) throw invalidRuntime()
      }
    }
    signal.throwIfAborted()
    if (previous !== config?.revision || scope !== previousScope) throw Error('配置已切换，请重新读取。')
    const { status, data } = result
    if (status < 200 || status >= 300) {
      const detail = typeof data?.detail === 'string' ? data.detail : `请求失败（HTTP ${status}）。`
      if (status === 409 && revision) void syncSettings()
      else if (data?.connection === 'error' && config?.host) recordConnection('error', detail)
      throw Object.assign(Error(detail), { status, runtimeError: runtimeFailure || data?.runtimeError === true })
    }
    if (config?.host && !config.paused) {
      if (path.startsWith('/tune/') || path.startsWith('/l3/') || path === '/datasets/status' || path === '/datasets/deploy') {
        recordConnection(config.managed && !config.ready ? 'pending' : 'connected')
      } else if (path === '/settings/connect' || path === '/settings/check') {
        // The manual SSH draft may be a different server; only the service knows if it matched.
        void syncSettings()
      }
    }
    return data
  }

  async function show(page, id, sync = false) {
    if (effectPending || signal.aborted) return
    const ticket = ++navigation
    clearRuntime()
    if (sync && active === 'experiments' && page === active) {
      // A refresh is not a navigation. Retire this canvas only on a real target change.
      return pages.experiments.reload(latest => {
        if (ticket !== navigation || effectPending) return false
        if (!bind(latest)) return true
        void show('experiments', id)
        return false
      }, id)
    }
    if (active === 'setup') pages.setup.leave()
    if (active === 'experiments') pages.experiments?.leave()
    if (active === 'tune') pages.tune?.leave?.()
    if (active === 'tune' || active === 'experiments') find(active).dispatchEvent(new Event('studio-leave'))
    if (sync && page !== 'knowledge') {
      // Never enter a remote page using a target retired in another workbench.
      if (active) find(active).hidden = true
      active = undefined
      notice('正在读取服务器配置…')
      try {
        const latest = await request('/settings')
        if (ticket !== navigation) return
        bind(latest)
      } catch (error) {
        if (ticket === navigation && !signal.aborted) notice(`无法刷新服务器配置：${error.message} 请重试。`, true)
        return
      }
    }
    if (blocked(page)) page = 'setup'
    active = page
    notice()
    for (const tab of tabs) {
      const selected = tab.dataset.page === page
      tab.setAttribute('aria-current', selected ? 'page' : 'false')
      find(tab.dataset.page).hidden = !selected
    }
    root.getRootNode().host.scrollTop = 0
    pages[page](id)
  }

  // Only send invalidations: other tabs may belong to different AGH profiles.
  async function syncSettings() {
    if (!config || signal.aborted) return
    syncPending = effectPending
    if (syncPending) return
    const previous = config
    try {
      const latest = await request('/settings')
      if (previous !== config && latest.revision === config.revision) return
      if (effectPending) {
        syncPending = true
        return
      }
      if (bind(latest)) show(active === 'datasets' || active === 'knowledge' ? active : 'setup')
    } catch (error) {
      if (!signal.aborted && previous === config) notice(`无法同步服务器配置：${error.message}`, true)
    }
  }
  changes.onmessage = syncSettings
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) void syncSettings()
  }, { signal })

  const common = {
    request, signal, settings: () => config,
    onSaved(value, resetConnection = false) {
      bind(value, resetConnection)
      changes.postMessage(null)
      if (blocked(active)) show('setup')
    },
    openAgent: () => show('setup', 'agent'),
    openServer: () => show('server'), openResources: () => show('resources'),
    openSetup: () => show('setup', 'login'), openKB: () => show('knowledge'), openTune: () => show('tune'),
    openDatasets: () => show('datasets'),
    openWorkspace: () => show('setup', 'workspace'), openL3: () => show('setup', 'l3'),
    reloadExperiments: () => show('experiments', undefined, true),
    openRun: (id, release = '') => show('experiments', id ? { id, release } : undefined, !id),
    newRun: id => { show('experiments'); if (active === 'experiments') void pages.experiments.create(id) },
  }
  pages.server = mountServer(find('server'), common)
  pages.setup = mountSetup(find('setup'), { ...common, connectionLabels, isVisible: () => active === 'setup' })
  pages.knowledge = mountKnowledge(find('knowledge'), { ...common, isVisible: () => active === 'knowledge' })

  function bind(value, resetConnection = false) {
    const reset = resetConnection || Boolean(config?.paused) !== Boolean(value.paused) ||
      (value.mode === 'none' && config?.mode !== 'none')
    const changed = reset || !config || config.revision !== value.revision
    config = value
    showTarget()
    if (reset) {
      pages.server.reset(value)
      pages.setup.reset(value)
    } else pages.setup.connection()
    if (!changed) return false
    clearRuntime()
    for (const tab of tabs) tab.disabled = Boolean(blocked(tab.dataset.page))
    scope?.abort()
    scope = new AbortController()
    const local = { ...common, openServer: value.managed || !value.configured ? common.openSetup : common.openServer,
      signal: AbortSignal.any([scope.signal, signal]),
      request(path, options, query) {
        local.signal.throwIfAborted()
        return request(path, options, query)
      } }
    pages.datasets = mountDatasets(find('datasets'), { ...local, isVisible: () => active === 'datasets' })
    if (value.paused || value.mode === 'none') {
      for (const page of remotePages) {
        find(page).replaceChildren()
        delete pages[page]
      }
      return true
    }
    pages.tune = mountTune(find('tune'), { ...local, isVisible: () => active === 'tune' })
    const panel = find('experiments')
    panel.replaceChildren(experiments.cloneNode(true))
    pages.experiments = mountConsole(panel, {
      ...local, canvas: true, isVisible: () => active === 'experiments',
      notice: (...args) => { if (active === 'experiments' && !local.signal.aborted) notice(...args) },
    })
    pages.tasks = mountTasks(find('tasks'), { ...local, isVisible: () => active === 'tasks' })
    pages.resources = mountResources(find('resources'), local)
    return true
  }

  for (const tab of tabs) {
    tab.disabled = tab.dataset.page !== 'server'
    tab.onclick = () => show(tab.dataset.page, undefined, true)
  }
  nav.inert = true
  request('/settings').then(value => {
    bind(value)
    nav.inert = false
    show(value.paused || value.mode === 'none' || value.connection === 'error' ? 'setup'
      : value.managed ? (value.ready === false ? 'setup' : 'tune') : value.configured ? 'experiments' : 'setup')
  }, error => {
    if (signal.aborted) return
    nav.inert = false
    status.textContent = '配置读取失败'
    status.dataset.state = 'error'
    show('server')
    notice(`无法读取服务器配置：${error.message}`, true)
  })
}
