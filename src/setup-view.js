import template from './setup-view.html'
import { mountDesk } from './setup-desk.js'
import { frameworkVersion, mountEnvironment } from './environment-view.js'
import { formatDate, raw, validity } from './i18n.js'
import { keyError, keyHint, validPosixPath } from './local-path.js'
import { mountL3 } from './l3-view.js'
import { mountAI } from './opencode-view.js'

const remotePaths = ['python', 'sourcePath', 'modelPath', 'site', 'reference', 'runs']
const names = ['host', 'user', 'port', 'key', ...remotePaths]

function element(tag, text, className) {
  const node = document.createElement(tag)
  node.textContent = text
  if (tag === 'code') node.translate = false
  if (className) node.className = className
  return node
}

function showChecks(container, checks) {
  container.replaceChildren(...checks.map(({ label, ok, detail, optional }) => {
    const row = element('div', '', 'setup-check')
    const state = element('strong', ok ? '通过' : optional ? '待配置' : '未通过')
    if (optional && !ok) state.className = 'muted'
    else state.dataset.ok = String(ok)
    row.append(state, element('span', label), element('span', detail, 'muted'))
    return row
  }))
}

function showLinks(container, links) {
  const total = links && links.files + links.directories + links.repository + links.external
  container.hidden = !total
  if (!total) return
  const { files, directories, repository, external, examples } = links
  container.querySelector('strong').textContent = `源码检测通过 · ${total} 个软链接已纳入完整性校验`
  container.querySelector('[data-counts]').textContent = `包内文件 ${files} · 包内目录 ${directories} · 仓库内其他路径 ${repository} · 仓库外 ${external}`
  const scopes = { package: '包内', repository: '仓库内', external: '仓库外' }
  container.querySelector('ol').replaceChildren(...examples.slice(0, 5).map(({ path, target, scope, directory }) => {
    const row = element('li', `${scopes[scope]}${directory ? '目录' : '文件'} · `)
    row.append(element('code', path), ' → ', element('code', target))
    return row
  }))
}

function mountLocalPython(card, ctx, node) {
  const state = card.querySelector('[data-python-state]')
  const meta = card.querySelector('[data-python-meta]')
  const detail = card.querySelector('[data-python-error]')
  const check = card.querySelector('[data-python-check]')
  const install = card.querySelector('[data-python-install]')
  const label = node.querySelector('[data-runtime-label]')
  const caption = node.querySelector('[data-python-caption]')
  function update(kind, text) {
    label.dataset.state = state.dataset.state = kind
    label.textContent = state.textContent = text
  }
  let epoch = 0
  async function refresh(prepare = false) {
    const ticket = ++epoch
    check.disabled = install.disabled = true
    detail.hidden = true
    update('pending', prepare ? '正在准备…' : '检测中…')
    try {
      const info = prepare ? await ctx.request('/runtime/install', { method: 'POST' }) : await ctx.request('/runtime/info')
      if (ticket !== epoch || ctx.signal.aborted) return
      const { platform, python, bytes } = info
      const message = { ready: '已就绪', bundled: '内置包待安装', missing: '未下载' }[info.state]
      if (!message) throw Error('无法读取 PAA 服务回执。')
      update(info.state, message)
      caption.textContent = `${python} · ${platform}`
      meta.textContent = `Python ${python} · ${platform}` +
        (info.state === 'ready' ? '' : ` · ${(bytes / 1048576).toFixed(1)}\u00a0MiB`)
      install.hidden = info.state === 'ready'
      card.querySelector('[data-python-help]').hidden = info.state === 'ready'
      install.textContent = info.state === 'bundled' ? '从内置包安装' : '下载并安装'
    } catch (error) {
      if (ticket !== epoch || ctx.signal.aborted) return
      update('error', prepare ? '安装未完成' : '检测失败')
      detail.textContent = error.message
      detail.hidden = false
      if (!prepare) {
        caption.textContent = ''
        meta.textContent = ''
        install.hidden = true
      }
    } finally {
      if (ticket === epoch) check.disabled = install.disabled = false
    }
  }
  check.onclick = () => refresh()
  install.onclick = () => refresh(true)
  return refresh
}

export function mountSetup(panel, ctx) {
  panel.innerHTML = template
  const find = selector => panel.querySelector(selector)
  const form = find('form')
  const fields = form.elements
  const report = find('[data-report]')
  const status = find('[role="status"]')
  const install = find('[data-install]')
  const approve = find('[data-approve-link]')
  const nextWorkspace = report.parentElement.querySelector('[data-open="workspace"]')
  const quickCheck = find('[data-quick-check]')
  const inspect = find('[data-inspect]')
  const connection = find('[data-connection]')
  const changes = panel.querySelectorAll('[data-change]')
  const upgrade = find('[data-upgrade-check]'), probe = find('[data-upgrade-result]')
  const checkPython = mountLocalPython(find('[data-local-python]'), ctx, find('.node.left'))
  const steps = [...panel.querySelectorAll('.setup-guide li button')]
  const { signal } = ctx
  let base, inspected, busy = false, changing = false, sharedPaths = ''
  let statusMessage = ''
  let operation, s0, available = false
  let preparing
  const desk = mountDesk(panel, ctx, name => {
    if (name === 'report') environment.watch()
    if (name === 'agent') ai.sync(ctx.settings(), busy || changing)
    if (name === 'l3' && available && !busy && !changing && !ai.pending) l3.show()
  })
  const environments = find('[data-environments]')
  const environment = mountEnvironment(environments, ctx, {
    fields,
    open: () => desk.current === 'report' && !environments.inert,
    manual: () => desk.open('login', fields.python),
    use({ python, sourcePath }, mode) {
      if (mode !== 'controller') {
        fields.python.value = python
        fields.sourcePath.value = sourcePath
        invalidate('')
      }
      void perform(false)
    },
    activity(title) {
      if (preparing?.title === title || (!preparing && !title)) return
      preparing = title ? { pane: 'report', title } : null
      refresh()
    },
    removed: () => invalidate('已删除托管目录，请重新检测环境。'),
  })
  const ai = mountAI(find('[data-ai]'), ctx, {
    refresh,
    saved(settings) {
      ctx.onSaved(settings)
      // AI changes rotate the revision but leave the SSH draft and inspection valid.
      environment.clear()
      base = settings
    },
  })
  const l3 = mountL3(find('[data-l3]'), ctx, {
    showChecks,
    activity(state) {
      s0 = state
      if (base) renderEquipment()
    },
    lock(value) {
      busy = value
      refresh()
    },
    activated(settings) {
      ctx.onSaved(settings)
      fill(settings)
      environment.show(null)
      inspected = null
      notify('S0 已封存，站点与参考实验已保存。可直接选择实验资源。')
    },
  })

  function notify(text = '', error = false) {
    statusMessage = text
    status.textContent = text
    status.hidden = !text
    status.dataset.error = String(error)
  }

  function value(config, name) {
    if (name === 'runs' && config.managed) return config.requestedRuns || ''
    return String(config[name] ?? (name === 'port' ? 22 : ''))
  }

  function dirty() {
    return sharedPaths !== (base.sharedPaths || '') || names.some(name => fields[name].value !== value(base, name))
  }

  function validatePaths() {
    validity(fields.key, keyError(fields.key.value, base.hostPlatform))
    for (const name of remotePaths) {
      const input = fields[name]
      validity(input, input.value && !validPosixPath(input.value) ? '请填写规范的 Linux 绝对路径，不含反斜线、重复分隔符或相对路径段。' : '')
    }
  }

  function fill(config) {
    base = config
    for (const name of names) fields[name].value = value(config, name)
    sharedPaths = config.managed && config.sourcePath ? config.sharedPaths || '' : ''
    const hint = keyHint(config.hostPlatform)
    fields.key.placeholder = hint.placeholder
    fields.key.title = hint.title
    find('[data-ssh-help]').textContent = hint.help
    validatePaths()
  }

  function renderEquipment() {
    const config = ctx.settings()
    const changed = dirty() || base.revision !== config.revision
    const task = operation || preparing
    desk.equipment(config, inspected, changed, task, s0)
    const working = task?.pane || (s0?.phase === 'running' ? 'l3' : '')
    for (const button of steps) button.classList.toggle('working', button.dataset.jump === working)
  }

  function showConnection() {
    const config = ctx.settings()
    desk.connection(config)
    find('[data-upgrade-hint]').hidden = !config.upgradeRequired
    upgrade.hidden = config.paused || !config.managed
    if (probe.dataset.revision !== config.revision) probe.textContent = ''
    connection.hidden = !config.host
    if (connection.hidden) {
      find('[data-change="reconnect"]').hidden = true
      find('[data-connection-detail]').hidden = true
      return
    }
    find('[data-change="disconnect"]').hidden = Boolean(config.paused)
    find('[data-change="reconnect"]').hidden = !config.paused && ['connected', 'pending'].includes(config.connection)
    find('[data-delete-row]').hidden = config.mode !== 'ssh'
    for (const button of changes) button.disabled = changing || busy || ai.pending
    const help = config.paused ? '已暂停远程访问。重新连接只读校验环境，不会重新部署。'
      : 'SSH 按需连接，断开后保留配置。'
    find('[data-connection-help]').replaceChildren(config.mode === 'inherit' ? '使用启动环境中的 SSH。 ' : '', help)
    const detail = find('[data-connection-detail]')
    const reason = config.connection === 'error' ? config.connectionDetail || '' : ''
    detail.textContent = reason
    detail.hidden = !reason || statusMessage === reason
  }

  async function changeConnection(action) {
    if (changing || busy || ai.pending || signal.aborted || !ctx.isVisible()) return
    changing = true
    operation = { pane: 'manage', title: action === 'reconnect' ? '重新连接' : action === 'disconnect' ? '断开连接' : '删除配置' }
    notify(action === 'reconnect' ? '正在等待授权或只读校验已保存的服务器…' : '请在 AGH 中核对并批准操作。')
    refresh()
    try {
      const result = await ctx.request(`/settings/${action}`, { method: 'POST', body: {} })
      if (signal.aborted) return
      ctx.onSaved(result, true)
      notify(action === 'delete' ? '已删除 SSH 配置。可重新配置服务器，或在高级手动配置中选择继承启动环境。'
        : action === 'disconnect' ? '已断开连接，服务器配置已保留。'
        : result.connection === 'pending' ? 'SSH 检测通过，工作区待初始化。'
        : '重新连接成功，已恢复使用保存的配置。')
    } catch (error) {
      if (!signal.aborted) notify(error.message, true)
    } finally {
      changing = false
      operation = null
      if (!signal.aborted) refresh()
    }
  }

  function invalidSource() {
    if (!inspected) return false
    if (inspected.sourceIssue) return true
    const { source, python } = inspected
    return source ? !source.pythonPath || !source.fingerprint || !python : Boolean(fields.sourcePath.value)
  }

  function showSteps(config, changed, current, deepReady, blocked, locked) {
    const saved = !changed && Boolean(config.host)
    const problem = !changed && config.connection === 'error'
    const checked = inspected || current
    const labels = [
      inspected && !saved ? '草稿' : changed ? '编辑中' : config.paused ? '已保留' : saved ? '已保存' : '待填写',
      problem ? '连接异常' : blocked ? '需处理' : checked ? '已检测' : '待检测',
      current ? '已就绪' : config.paused && config.ready ? '已保留' : '待初始化',
      deepReady ? '已启用' : '选填',
    ]
    const done = [saved || inspected, checked && !blocked && !problem, current, deepReady]
    const next = done.findIndex(value => !value)
    for (const [index, button] of steps.entries()) {
      button.querySelector('small').textContent = labels[index]
      button.dataset.step = config.paused ? 'paused' : index === next ? 'current' : done[index] ? 'done' : 'later'
      button.disabled = locked && operation?.pane !== button.dataset.jump && !(index === 3 && s0)
    }
  }

  function refresh() {
    const config = ctx.settings()
    const changed = dirty() || config.revision !== base.revision
    const host = find('[data-host]')
    host.translate = !config.host
    host.textContent = config.host || (config.configured ? 'AGH 本机' : '未配置 SSH')
    const currentTarget = find('[data-current]')
    if (config.host) currentTarget.replaceChildren(config.user ? raw(config.user) : '默认用户', ' · ', `端口 ${config.port || 22}`)
    else currentTarget.textContent = config.configured ? '使用启动环境' : '连接 SGLang 服务器'
    const release = find('[data-release]')
    release.hidden = !config.release
    release.title = config.release || ''
    release.textContent = config.release ? `版本 ${config.release.slice(0, 12)}` : ''
    const locked = changing || busy || ai.pending
    find('[data-draft]').hidden = !changed
    find('[data-reset]').disabled = locked || config.paused
    quickCheck.disabled = inspect.disabled = locked || config.paused
    quickCheck.hidden = Boolean(config.paused)
    quickCheck.querySelector('span').textContent = fields.host.value ? '检测环境' : '配置 SSH'
    showConnection()
    renderEquipment()
    form.querySelector('fieldset').disabled = locked || config.paused
    form.querySelector('[type=submit]').disabled = locked || config.paused
    find('[data-l3]').inert = ai.pending || changing
    ai.sync(config, busy || changing)
    find('[data-grants]').hidden = !sharedPaths
    find('[data-grants] code').textContent = sharedPaths
    report.inert = locked
    environments.inert = locked || config.paused
    for (const link of panel.querySelectorAll('[data-go]')) link.disabled = locked
    find('[data-go="openServer"]').disabled = locked || config.paused
    const controllerMissing = inspected?.controller?.ready === false
    report.hidden = !inspected || controllerMissing
    const blocked = controllerMissing || invalidSource()
    install.disabled = nextWorkspace.disabled = locked || blocked || !inspected || config.paused || Boolean(preparing)
    nextWorkspace.hidden = !inspected
    inspect.hidden = Boolean(inspected && !blocked)
    find('[data-deploy]').hidden = !inspected
    find('[data-report-hint]').textContent = config.paused ? '请先重新连接服务器。'
      : !inspected ? '只读检测，不切换服务器' : changed ? '草稿未生效' : ''
    const current = !config.paused && !changed && config.managed && config.ready && config.host && !blocked &&
      (!inspected || (inspected.deployment.ready && config.release === inspected.deployment.release && config.sourceHash === inspected.source?.fingerprint))
    const deepReady = current && config.configured && (!inspected || inspected.deepReady)
    showSteps(config, changed, current, deepReady, blocked, locked)
    available = Boolean(current)
    const savedWorkspace = find('[data-saved-workspace]')
    savedWorkspace.hidden = Boolean(inspected || !current || !config.workspace)
    savedWorkspace.textContent = savedWorkspace.hidden ? '' : config.workspace
    l3.sync(config, current, busy)
    find('[data-install-note]').textContent = config.paused ? '请先重新连接服务器。'
      : !inspected ? '请先检测环境。'
      : controllerMissing ? '请先在第 2 步准备远端工作区 Python 3.12。'
      : preparing ? '正在准备环境'
      : inspected.sourceIssue ? '源码检测未通过，请查看软链接详情。'
      : blocked ? '无法确认指定源码或 Python，请核对路径后重新检测。'
      : current ? '已生效，可重新初始化。' : '完成后将保存配置并切换到此服务器。'
  }

  function invalidate(message, config) {
    if (config) fill(config)
    else sharedPaths = ''
    validatePaths()
    inspected = null
    environment.show(null)
    notify(message)
    refresh()
  }

  function item(title, detail, choice) {
    const row = element('div', '', 'setup-item')
    const heading = element('strong', title || '未知模型')
    if (title) heading.translate = false
    const note = element('p', '', 'muted')
    note.append(...detail)
    row.append(heading, note)
    if (choice) {
      const button = element('button', '填入路径', 'text-button')
      button.onclick = () => {
        if (busy) return
        if (choice.python) fields.python.value = choice.python
        if (choice.sourcePath) fields.sourcePath.value = choice.sourcePath
        if (choice.modelPath) fields.modelPath.value = choice.modelPath
        invalidate('已填入检测到的路径，请重新检测环境。')
        desk.open('login', fields.modelPath)
      }
      row.append(button)
    }
    return row
  }

  function showIssue(issue) {
    const box = find('[data-source-issue]')
    box.hidden = !issue
    if (!issue) return
    const { kind, message, path, target, pythonPath } = issue
    const external = kind === 'external'
    box.querySelector('strong').textContent = external ? '仓库外共享源码 · 等待授权' : '源码检测未通过'
    find('[data-reason]').textContent = message
    find('[data-import]').textContent = pythonPath
    find('[data-link]').textContent = path
    find('[data-link-target]').textContent = target
    const paths = sharedPaths ? sharedPaths.split('\n') : []
    let reason = ''
    if (!external) reason = '请修复软链接或选择其他源码目录后重新检测。'
    else if (!validPosixPath(pythonPath) || !validPosixPath(target) || target.endsWith('/'))
      reason = '无法授权该路径，请使用规范的 Linux 绝对路径，每条不超过 512 个字符。'
    else if (sharedPaths && (fields.sourcePath.value !== pythonPath || paths.includes(target)))
      reason = '源码路径或授权信息已变化，请清除草稿授权后重新检测。'
    else if (paths.length >= 8 || sharedPaths.length + 1 + target.length > 2048)
      reason = '仓库外路径最多授权 8 条，总长不超过 2048 个字符。请整理共享源码后重新检测。'
    approve.hidden = Boolean(reason)
    find('[data-advice]').textContent = reason || '尚未读取此目标。授权后将读取该文件或目录内容，调优与 L3 冒烟可能执行其中的代码。仅在信任此路径时授权，初始化后将保存授权。'
  }

  function display(result) {
    const { deployment, gpus, services, models, source } = result
    find('[data-version]').replaceChildren('SGLang · ', frameworkVersion(result))
    find('[data-target]').replaceChildren('Python：', result.python ? raw(result.python) : '未识别',
      ' · ', '模型：', result.modelPath ? raw(result.modelPath) : '未选择')
    const detail = find('[data-source]')
    detail.hidden = !source
    if (source) {
      const dirty = source.dirty == null ? '修改状态未知' : source.dirty ? '源码包有修改' : '源码包无修改'
      detail.replaceChildren(source.kind === 'editable' ? '可编辑安装（editable）：' : '源码（source）：', raw(source.root),
        ' · ', 'Python 导入目录：', raw(source.pythonPath), ' · ', 'Git：', source.commit || '提交未知', ' · ', dirty)
    }
    showLinks(find('[data-links]'), source?.links)
    showIssue(result.sourceIssue)
    if (!result.sourceIssue) sharedPaths = source?.sharedPaths || ''
    find('[data-benchmark]').replaceChildren('L1 / L2 · ', result.tunable ? '可调优' : '暂不可调优',
      ' · ', '基准模块：', result.benchmark ? raw(result.benchmark) : '未检测到')
    showChecks(find('[data-checks]'), result.checks)
    find('[data-gpus]').replaceChildren(...gpus.map(gpu => item(`#${gpu.index} · ${gpu.name}`,
      [gpu.busy ? '占用中' : '空闲', ` · ${gpu.freeMiB} / ${gpu.totalMiB} MiB`])))
    find('[data-services]').replaceChildren(...services.map(service => {
      const detail = [`TP ${service.tp ?? '未知'}`, ' · ', service.python ? raw(service.python) : '未识别 Python']
      if (service.sourcePath) detail.push(' · ', '源码：', raw(service.sourcePath))
      return item(service.modelPath, detail,
        service.modelPath?.startsWith('/') ? service : service.sourcePath && { python: service.python, sourcePath: service.sourcePath })
    }))
    find('[data-models]').replaceChildren(...models.map(model => item(model.name,
      [raw(model.path), ' · ', model.quant ? raw(model.quant) : '量化未知', ' · ', model.ready ? '可选' : model.reason || '不可用'],
      model.ready && { modelPath: model.path })))
    find('[data-deployment]').textContent = deployment.ready ? '部署检查通过' : '未部署或需修复'
    find('[data-workspace]').textContent = deployment.workspace || '~/.agh/paa/'
    showChecks(find('[data-deploy-checks]'), deployment.checks)
    inspected = result
    environment.show(result)
  }

  async function perform(save) {
    if (changing || busy || ai.pending || signal.aborted || ctx.settings().paused || (save && install.disabled)) return
    validatePaths()
    const invalid = form.querySelector('input:invalid')
    if (invalid) {
      desk.open('login', invalid)
      invalid.reportValidity()
      return
    }
    const body = Object.fromEntries(names.map(name => [name, fields[name].value]))
    body.port = Number(body.port)
    if (save && inspected.source) {
      body.python = inspected.python
      body.sourcePath = inspected.source.pythonPath
      body.sourceHash = inspected.source.fingerprint
      if (inspected.source.sharedPaths) body.sharedPaths = inspected.source.sharedPaths
    } else if (!save && sharedPaths) {
      body.sharedPaths = sharedPaths
    }
    busy = true
    operation = save ? { pane: 'workspace', title: '初始化工作区' } : { pane: 'report', title: '环境检测' }
    environment.show(null)
    desk.open(operation.pane)
    if (!save) inspected = null
    notify(save ? '正在等待授权或初始化工作区…' : '正在等待授权或检测服务器环境…')
    refresh()
    try {
      const result = await ctx.request(save ? '/setup/install' : '/setup/inspect', { method: 'POST', body })
      if (signal.aborted) return
      if (save) {
        ctx.onSaved(result.settings)
        fill(result.settings)
      }
      display(save ? result.inspection : result)
      if (inspected.controller?.ready === false) notify('请先在第 2 步准备远端工作区 Python 3.12。')
      else if (inspected.sourceIssue) notify('源码检测未通过，请查看软链接详情。', true)
      else notify(save ? '配置已保存，请查看部署检查与调优条件。' : '检测完成，请核对路径与检查结果。')
    } catch (error) {
      if (signal.aborted) return
      inspected = null
      notify(`${error.message || '请求失败。'}${save ? ' 请重新检测后再初始化。' : ''}`, true)
    } finally {
      busy = false
      operation = null
      if (!signal.aborted) refresh()
    }
    if (ctx.isVisible() && desk.current === (save ? 'workspace' : 'report')) find('.setup-scroll').scrollTop = 0
  }

  upgrade.onclick = async () => {
    const { revision } = ctx.settings()
    upgrade.disabled = true
    probe.dataset.revision = revision
    probe.textContent = '正在核对本机任务和远端工作区…'
    try {
      const result = await ctx.request('/upgrade/status')
      probe.textContent = result.busy ? '任务运行中，请暂缓升级插件。先暂停实验或等待任务结束。'
        : `截至 ${formatDate(probe, new Date(), 'time')}，当前工作区未检测到运行中的任务。升级前请勿启动新任务。`
    } catch (error) {
      probe.textContent = `未能确认是否空闲，请暂缓升级。${error.message}`
    } finally {
      if (ctx.settings().revision !== revision) probe.textContent = ''
      upgrade.disabled = false
    }
  }

  quickCheck.onclick = inspect.onclick = () => {
    if (!fields.host.value) desk.open('login')
    else void perform(false)
  }
  for (const button of changes) {
    button.addEventListener('click', () => changeConnection(button.dataset.change), { signal })
  }
  form.addEventListener('input', () => invalidate(inspected ? '配置已修改，请重新检测。' : ''), { signal })
  form.addEventListener('submit', event => {
    event.preventDefault()
    void perform(false)
  }, { signal })
  install.addEventListener('click', () => perform(true), { signal })
  approve.addEventListener('click', () => {
    if (busy || approve.hidden || !inspected?.sourceIssue) return
    const { pythonPath, target } = inspected.sourceIssue
    fields.sourcePath.value = pythonPath
    sharedPaths = sharedPaths ? `${sharedPaths}\n${target}` : target
    void perform(false)
  }, { signal })
  find('[data-revoke]').addEventListener('click', () => {
    invalidate('已清除草稿中的仓库外路径授权，请重新检测。')
  }, { signal })
  find('[data-reset]').addEventListener('click', () => {
    invalidate('已恢复当前配置，请重新检测。', ctx.settings())
  }, { signal })
  for (const link of panel.querySelectorAll('[data-go]')) {
    link.addEventListener('click', () => {
      if (!busy && !link.disabled) ctx[link.dataset.go]()
    }, { signal })
  }

  function show(target) {
    if (busy || signal.aborted) return
    const config = ctx.settings()
    if (!config) return
    void checkPython()
    if (!base || base.revision !== config.revision) {
      const keep = base && dirty()
      if (keep) base = config
      invalidate(keep ? '生效配置已更改，已保留草稿。请核对目标服务器后重新检测。' : '', keep ? null : config)
    } else refresh()
    if (target === 'l3') {
      if (!available) {
        desk.open('login')
        if (dirty()) {
          notify('有未生效的草稿。请恢复生效配置，或检测并初始化草稿后再打开 L3 向导。', true)
          find('[data-reset]').focus()
        } else {
          notify('当前检测结果与工作区不一致，请先重新检测服务器环境。', true)
          form.querySelector('[type=submit]').focus()
        }
        return
      }
      desk.open('l3')
    } else if (target === 'agent') {
      desk.open('agent')
      const engine = find('[data-engine]')
      if (!engine.closest('[hidden]')) engine.focus()
    } else if (target === 'workspace') {
      const ready = inspected && !install.disabled
      desk.open(ready ? 'workspace' : 'login', ready ? install : form.querySelector('[type=submit]'))
    } else if (target === 'login') desk.open('login')
    else if (desk.current === 'l3' && available) l3.show()
    if (desk.current === 'report') environment.watch()
  }
  show.leave = () => {
    ai.leave()
    l3.leave()
  }
  show.connection = () => {
    showConnection()
    if (base && ctx.isVisible()) renderEquipment()
  }
  show.reset = value => {
    desk.close()
    invalidate('', value)
  }
  return show
}
