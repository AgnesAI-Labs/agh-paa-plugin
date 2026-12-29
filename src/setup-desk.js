import rack from './setup-rack.html'
import { raw } from './i18n.js'
import { frameworkVersion } from './environment-view.js'

const headings = {
  login: '连接设置', report: '环境检测', workspace: '初始化工作区', l3: 'L3 环境初始化向导',
  manage: '连接管理', agent: 'L3 智能助手', python: '本地 Python 运行时',
}

export function mountDesk(panel, { signal, connectionLabels }, onOpen) {
  const find = selector => panel.querySelector(selector)
  const root = find('.setup-view')
  const desk = find('.setup-desk')
  const sheet = find('.setup-sheet')
  const scroll = find('.setup-scroll')
  const heading = find('#setup-heading')
  const assembly = find('.assembly')
  assembly.insertAdjacentHTML('afterbegin', rack)
  const server = find('.rack')
  const panes = panel.querySelectorAll('[data-pane]')
  const tabs = [...panel.querySelectorAll('[data-tab]')]
  const next = find('[data-next-tab]')
  const steps = [...panel.querySelectorAll('[data-jump]')]
  const triggers = panel.querySelectorAll('[data-open], [data-jump]')
  const status = find('[role=status]')
  const notices = find('.setup-notices')
  let current, previous, tab = 0

  function select(name) {
    tab = tabs.findIndex(button => button.dataset.tab === name)
    for (const button of tabs) button.setAttribute('aria-pressed', String(button.dataset.tab === name))
    for (const fields of panel.querySelectorAll('[data-fields]')) fields.hidden = fields.dataset.fields !== name
    next.hidden = tab === tabs.length - 1
    scroll.scrollTop = 0
  }
  for (const button of tabs) button.onclick = () => select(button.dataset.tab)
  next.onclick = () => select(tabs[tab + 1].dataset.tab)
  select('ssh')

  // AGH's sidebar can resize the workbench independently of the window.
  function syncOverlay() {
    desk.inert = Boolean(current && root.clientWidth <= 1100)
  }
  const observer = new ResizeObserver(syncOverlay)
  observer.observe(root)
  signal.addEventListener('abort', () => observer.disconnect(), { once: true })

  function open(name, focus) {
    if (!current && name) previous = panel.getRootNode().activeElement
    current = name
    const visible = Boolean(name)
    sheet.inert = !visible
    root.classList.toggle('sheet-open', visible)
    syncOverlay()
    for (const pane of panes) pane.hidden = pane.dataset.pane !== name
    for (const button of steps) button.setAttribute('aria-current', button.dataset.jump === name ? 'step' : 'false')
    for (const [key, selector] of [['python', '.node.left'], ['agent', '.node.right'], ['manage', '[data-manage]']]) {
      const button = find(selector)
      button.classList.toggle('active', key === name)
      button.setAttribute('aria-expanded', String(key === name))
    }
    server.classList.toggle('active', name === 'workspace')
    if (!visible) {
      notices.append(status)
      if (previous && panel.contains(previous)) previous.focus({ preventScroll: true })
      previous = null
      return
    }
    const step = steps.findIndex(button => button.dataset.jump === name)
    find('[data-kicker]').textContent = step === -1 ? '服务器环境' : `环境配置 · 第 ${step + 1} / 4 步`
    heading.textContent = headings[name]
    if (name === 'login') select(focus?.closest('[data-fields]')?.dataset.fields || 'ssh')
    if (['login', 'workspace', 'report', 'manage'].includes(name)) scroll.prepend(status)
    else notices.append(status)
    scroll.scrollTop = 0
    onOpen(name)
    const target = focus || (name === 'login' ? find('[name=host]') : name === 'report' && find('[data-report]').hidden ? find('[data-inspect]') : null)
    const destination = target && !target.matches(':disabled') && !target.closest('[hidden]') ? target : heading
    destination.focus({ preventScroll: true })
  }
  function close() { if (current) open(null) }
  for (const button of triggers) button.onclick = () => open(button.dataset.open || button.dataset.jump)
  for (const button of panel.querySelectorAll('[data-edit-login]')) button.onclick = () => open('login')
  find('[data-ai-toggle]').onclick = () => open('agent')
  find('[data-manage]').onclick = () => open('manage')
  find('[data-close-setup]').onclick = find('.setup-veil').onclick = close
  panel.addEventListener('keydown', event => {
    if (event.key === 'Escape' && current && !event.defaultPrevented) {
      event.stopPropagation()
      close()
    }
  }, { signal })
  server.onpointermove = event => {
    if (event.pointerType !== 'mouse') return
    const r = server.getBoundingClientRect()
    server.style.setProperty('--pitch', `${(.5 - (event.clientY - r.top) / r.height) * 11}deg`)
    server.style.setProperty('--yaw', `${((event.clientX - r.left) / r.width - .5) * 16}deg`)
  }
  server.onpointerleave = () => {
    server.style.removeProperty('--pitch')
    server.style.removeProperty('--yaw')
  }

  function connection(config) {
    const badge = find('[data-state-badge]')
    const state = config.paused ? 'disconnected' : config.connection || 'unchecked'
    badge.hidden = !config.host
    badge.dataset.state = state
    badge.textContent = connectionLabels[state] || '待检测'
    assembly.classList.toggle('hold', state !== 'connected')
  }

  function equipment(config, inspection, changed, operation, s0) {
    const { agent, ai } = config
    const managed = agent?.engine === 'agh'
    const saved = managed ? agent.owner && agent.ready : ai?.saved
    const state = find('[data-agent-state]')
    state.dataset.ready = String(Boolean(saved))
    state.textContent = managed && !agent.owner ? '仅所有者可用' : saved ? '已保存' : '待配置'
    const caption = find('[data-agent-caption]')
    if (managed && saved && agent.model) caption.replaceChildren(raw(agent.model))
    else caption.textContent = managed ? 'AGH 模型' : agent || ai || config.opencode ? 'OpenCode' : '未检测到'

    const title = find('[data-hardware]')
    const subtitle = find('[data-runtime]')
    const running = operation || s0?.phase === 'running'
    assembly.classList.toggle('running', Boolean(running))
    title.parentElement.dataset.open = operation ? operation.pane : s0 ? 'l3' : 'report'
    if (operation || s0) {
      title.textContent = operation?.title || s0.title
      subtitle.textContent = operation ? '请稍候…' : 'L3 环境向导'
      return
    }
    // Only label the active machine with inventory from this inspected target.
    const inventory = !changed && !config.paused && config.connection !== 'error' && inspection
    if (!inventory) {
      title.textContent = config.paused ? '已断开' : config.host ? 'GPU 服务器' : config.configured ? 'AGH 本机' : '连接 SGLang 服务器'
      subtitle.textContent = config.paused ? '请先重新连接服务器。' : changed ? '草稿未生效' : '环境检测'
    } else {
      const names = new Map()
      for (const gpu of inventory.gpus) names.set(gpu.name, (names.get(gpu.name) || 0) + 1)
      if (names.size) title.replaceChildren(raw([...names].map(([name, n]) => `${name} × ${n}`).join(' · ')))
      else title.textContent = '未检测到显卡'
      subtitle.replaceChildren('SGLang · ', frameworkVersion(inventory))
    }
  }
  return { open, close, connection, equipment, get current() { return current } }
}
