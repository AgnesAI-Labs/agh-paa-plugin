import template from './server-view.html'
import { raw, validity } from './i18n.js'
import { keyError, keyHint, validPosixPath } from './local-path.js'
import { aiStatus } from './opencode-view.js'

const connectionFields = ['host', 'user', 'port', 'key']
const sshFields = [...connectionFields, 'driver', 'site', 'reference', 'runs']
const pending = {
  reload: '正在读取当前配置…',
  connect: '正在等待授权或测试 SSH 连接…',
  check: '正在等待授权或检查远程环境…',
  save: '正在等待授权或保存配置…',
}
const states = {
  passed: '通过', failed: '未通过', warning: '可选项未通过', pending: '检查中', inherit: '继承',
}

function showChecks(container, checks) {
  if (!Array.isArray(checks) || !checks.length || !checks.every(item => typeof item?.ok === 'boolean')) {
    throw Error('未收到检查结果，请重试。')
  }
  const list = document.createElement('ul')
  for (const { label, ok, detail, optional } of checks) {
    const item = document.createElement('li')
    const status = document.createElement('strong')
    status.textContent = ok ? '通过' : optional ? '可选项未通过' : '未通过'
    status.dataset.state = ok ? 'passed' : optional ? 'warning' : 'failed'
    const title = document.createElement('span')
    title.textContent = label
    const note = document.createElement('span')
    note.className = 'muted'
    note.textContent = detail
    item.append(status, title, note)
    list.append(item)
  }
  container.replaceChildren(list)
}

export function mountServer(panel, { request, signal, settings, onSaved, openResources }) {
  panel.innerHTML = template
  const find = selector => panel.querySelector(selector)
  const editor = find('.server-editor')
  const pane = find('.studio-pane')
  const title = editor.querySelector('h2')
  const summary = find('[data-summary]')
  const login = find('[data-step="login"]')
  const remote = find('[data-step="remote"]')
  const fields = editor.elements
  const sshMode = find('input[value="ssh"]')
  const inheritedMode = find('input[value="inherit"]')
  const button = action => find(`[data-action="${action}"]`)
  const feedback = find('[data-feedback]')
  const message = feedback.querySelector('p')
  const connect = find('[data-connect]')
  const check = find('[data-check]')
  let current = null
  const results = { connect: '', check: '' }
  let busy = false
  let stale = false

  function inform(text, error = false, next = false) {
    feedback.hidden = !text
    message.textContent = text
    message.dataset.error = String(error)
    button('gpu').hidden = !next
    if (text) {
      pane.scrollTop = 0
      feedback.scrollIntoView({ block: 'nearest' })
    }
  }

  function showActive(value) {
    const target = value?.remote ? `${value.user ? `${value.user}@` : ''}${value.host} · 端口 ${value.port}` : '本机'
    const source = value?.mode === 'ssh' ? 'SSH' : '继承启动环境'
    find('[data-active]').textContent = !value ? '尚未读取配置' : value.mode === 'none' ? '未配置 SSH · 未继承启动环境'
      : `${source} · ${target}${value.paused ? ' · 已断开' : value.configured ? '' : ' · 尚未配置完整'}`
    const root = find('[data-root]')
    if (value?.runs) root.replaceChildren('任务目录：', raw(value.runs))
    else root.replaceChildren()
    find('[data-opencode]').replaceChildren('AGH 主机', ' · ', aiStatus(value))
  }

  function changed() {
    if (!current) return false
    if (!sshMode.checked) return current.mode !== 'inherit'
    return current.mode === 'inherit' || sshFields.some(name => fields[name].value !== String(current[name] || (name === 'port' ? 22 : '')))
  }

  function showStep(step, focus = true) {
    summary.hidden = Boolean(step)
    login.hidden = step !== 'login'
    remote.hidden = step !== 'remote'
    if (!step) showDraft()
    title.textContent = !step ? '连接方式' : step === 'login' ? 'SSH 登录' : '远程实验环境'
    find('.server-actions').hidden = button('back').hidden = !step
    button('connect').hidden = login.hidden
    button('check').hidden = remote.hidden
    button('next').hidden = login.hidden || results.connect !== 'passed'
    pane.scrollTop = 0
    if (focus) title.focus()
  }

  function showState(action, link, idle) {
    const state = sshMode.checked ? results[action] : 'inherit'
    for (const item of [find(`[data-node="${action}"]`), button(link)]) {
      if (item.dataset.state === state) continue
      item.dataset.state = state
      item.querySelector('[data-state-label]').textContent = states[state] || idle
    }
  }

  function showDraft() {
    const host = fields.host.value
    const user = fields.user.value
    const port = fields.port.value
    const target = host.includes(':') ? `[${host}]` : host
    const address = host && `${user ? `${user}@` : ''}${target}${port ? `:${port}` : ''}`
    const runs = fields.runs.value
    button('login').querySelector('[data-target]').replaceChildren(address ? raw(address) : '尚未配置')
    button('remote').querySelector('[data-target]').replaceChildren(runs ? raw(runs) : '尚未配置')
  }

  function refresh() {
    const ssh = sshMode.checked
    find('[data-ssh]').hidden = !ssh
    find('[data-inherit]').hidden = ssh
    find('[data-route]').textContent = ssh ? 'SSH 连接' : '启动环境'
    showState('connect', 'login', '待测试')
    showState('check', 'remote', '待检查')
    const connected = results.connect === 'passed'
    button('continue').querySelector('span').textContent = connected ? '检查环境' : '测试连接'
    button('next').hidden = login.hidden || !connected
    find('[data-warning]').hidden = !ssh || (results.connect !== 'failed' && results.check !== 'failed')
    const dirty = changed()
    const badge = find('[data-draft]')
    badge.textContent = stale ? '配置已变化' : !current ? '' : dirty ? '草稿 · 未保存'
      : current.mode === 'none' ? '尚未配置' : '与生效配置一致'
    badge.dataset.tone = stale || dirty ? 'warn' : current?.configured ? 'ready' : ''
    button('discard').disabled = stale || !dirty
    button('reload').disabled = busy
    button('reload').querySelector('span').textContent = dirty ? '放弃草稿并重新加载' : '重新加载配置'
    button('save').disabled = stale || !dirty
    button('save').querySelector('span').textContent = ssh ? '保存配置' : '恢复启动环境'
    // A stale draft can still be opened and copied before reloading.
    editor.disabled = busy || !current || current.paused
    for (const group of editor.querySelectorAll('fieldset')) group.disabled = stale
    button('check').disabled = button('connect').disabled = stale
  }

  function clearResults(clearLogin = true) {
    if (clearLogin) {
      results.connect = ''
      connect.replaceChildren()
    }
    results.check = ''
    check.replaceChildren()
    inform('')
  }

  function reset(value) {
    current = value
    stale = false
    showActive(value)
    if (value?.mode === 'inherit') inheritedMode.checked = true
    else sshMode.checked = true
    for (const name of sshFields) {
      fields[name].value = value?.[name] || (name === 'port' ? '22' : '')
      validity(fields[name], '')
    }
    const hint = keyHint(value?.hostPlatform)
    fields.key.placeholder = hint.placeholder
    fields.key.title = hint.title
    find('[data-ssh-help]').textContent = hint.help
    validity(fields.key, keyError(fields.key.value, value?.hostPlatform))
    clearResults()
    showStep(null, false)
    refresh()
  }

  function draft(action) {
    if (inheritedMode.checked) return { mode: 'inherit' }
    const login = action === 'connect'
    const body = login ? {} : { mode: 'ssh' }
    for (const name of login ? connectionFields : sshFields) {
      const input = fields[name]
      validity(input, '')
      if (name === 'host' && !/^[A-Za-z0-9_][A-Za-z0-9_.-]{0,252}$/.test(input.value)) {
        try {
          if (!input.value.includes(':') || !new URL(`http://[${input.value}]`).hostname.endsWith(']')) throw TypeError()
        } catch {
          validity(input, '请输入主机名或 IP，不含用户名、协议、端口或方括号。')
        }
      }
      if (name === 'user' && input.value && !/^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,63}$/.test(input.value)) {
        validity(input, '请输入有效的 SSH 用户名。')
      }
      if (['site', 'driver', 'reference', 'runs'].includes(name) && input.value && !validPosixPath(input.value)) {
        validity(input, '请填写规范的绝对路径，不含反斜线、重复分隔符或相对路径段。')
      }
      if (name === 'key') validity(input, keyError(input.value, current.hostPlatform))
      if (name === 'runs' && input.value.replace(/\/$/, '') === body.reference.replace(/\/$/, '')) {
        validity(input, '任务根目录与参考实验目录必须不同。')
      }
      if (!input.validity.valid) {
        const step = connectionFields.includes(name) ? 'login' : 'remote'
        if (input.closest('[data-step]').hidden) showStep(step)
        input.reportValidity()
        return null
      }
      body[name] = name === 'port' ? input.valueAsNumber : input.value
    }
    return body
  }

  async function perform(action) {
    if (busy || signal.aborted) return
    const reload = action === 'reload'
    if (!reload && (stale || settings()?.paused)) return
    const body = reload ? null : draft(action)
    if (!reload && !body) return
    const output = action === 'connect' ? connect : action === 'check' ? check : null
    busy = true
    if (output) {
      clearResults(action === 'connect')
      results[action] = 'pending'
      output.dataset.error = 'false'
      output.textContent = pending[action]
      output.scrollIntoView({ block: 'nearest' })
    } else inform(pending[action])
    refresh()
    try {
      const result = reload ? await request('/settings') : await request(`/settings/${action}`, {
        method: 'POST', body: JSON.stringify(body),
      })
      if (signal.aborted) return
      if (output) {
        showChecks(output, result.checks)
        const { checks } = result
        results[action] = checks.some(item => !item.ok && !item.optional) ? 'failed'
          : checks.some(item => !item.ok) ? 'warning' : 'passed'
        if (action === 'check') {
          // A full diagnostic starts with the SSH handshake, even on failure.
          results.connect = checks[0].ok ? 'passed' : 'failed'
          showChecks(connect, [checks[0]])
        }
      } else {
        reset(result)
        onSaved(result)
        inform(reload ? '已重新加载当前配置。' : '配置已保存并生效。', false, !reload)
      }
    } catch (error) {
      if (signal.aborted) return
      const reason = error.message || '请求失败，请重试。'
      const timeout = /timeout|timed?[_ ]?out|超时/i.test(reason)
      const text = timeout ? `请求超时。${action === 'save' ? '请重新加载配置，确认保存是否生效。' : '请检查连接或授权后重试。'}` : reason
      if (output) {
        results[action] = 'failed'
        output.dataset.error = 'true'
        output.textContent = text
      } else inform(text, true)
    } finally {
      busy = false
      if (!signal.aborted) {
        refresh()
        if (output) output.scrollIntoView({ block: 'nearest' })
      }
    }
  }

  editor.addEventListener('input', event => {
    if (event.target === fields.key) validity(fields.key, keyError(fields.key.value, current.hostPlatform))
    clearResults(!remote.contains(event.target))
    refresh()
  }, { signal })
  function overview() {
    showStep(null)
  }
  button('login').addEventListener('click', () => showStep('login'), { signal })
  button('remote').addEventListener('click', () => showStep('remote'), { signal })
  button('continue').addEventListener('click', () => showStep(results.connect === 'passed' ? 'remote' : 'login'), { signal })
  button('next').addEventListener('click', () => showStep('remote'), { signal })
  button('draft').addEventListener('click', overview, { signal })
  button('back').addEventListener('click', overview, { signal })
  editor.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !busy && summary.hidden) {
      event.preventDefault()
      overview()
    }
  }, { signal })
  for (const action of Object.keys(pending)) {
    button(action).addEventListener('click', () => perform(action), { signal })
  }
  button('discard').addEventListener('click', () => reset(current), { signal })
  button('gpu').addEventListener('click', () => openResources(), { signal })

  function show() {
    if (busy || signal.aborted) return
    const value = settings()
    if (!value) {
      if (!current) reset(null)
      return perform('reload')
    }
    if (current && current.revision === value.revision) return showActive(value)
    if (!changed()) {
      const onboarding = !current && !value.configured && !value.remote
      reset(value)
      if (onboarding) {
        sshMode.checked = true
        refresh()
      }
      return
    }
    stale = true
    clearResults()
    showActive(value)
    inform('生效配置已更改。请先记录需要保留的草稿内容，再重新加载配置。', true)
    refresh()
  }
  show.reset = reset
  return show
}
