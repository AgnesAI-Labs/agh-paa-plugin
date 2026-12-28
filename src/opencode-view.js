import { aiAction } from './opencode-client.js'
import { formatNumber } from './i18n.js'

export function aiStatus(config) {
  const agent = config?.agent
  if (agent?.engine === 'agh') {
    if (!agent.owner) return 'AGH 模型 · 仅所有者可用'
    if (!agent.ready) return 'AGH 模型 · 待配置'
    return `AGH 模型已保存 · ${agent.route} / ${agent.model}`
  }
  const ai = config?.ai
  if (!ai) return config?.opencode ? '检测到外部 OpenCode' : '托管 OpenCode 状态未知'
  return `托管 OpenCode ${ai.version} ${ai.installed ? '已安装' : '待安装'} · DeepSeek 密钥${ai.saved ? '已保存' : '未保存'}${ai.external ? ' · 检测到外部 OpenCode' : ''}`
}

export function mountAI(panel, ctx, { refresh, saved }) {
  const find = selector => panel.querySelector(selector)
  const controls = find('fieldset'), input = find('input[type=password]'), feedback = find('[data-message]')
  const engine = find('[data-engine]'), managed = find('[data-managed-ai]'), legacy = find('[data-legacy]')
  const picker = find('#agent-picker'), model = find('[data-agent-model]'), info = find('#agent-info')
  const reload = find('[data-agent-refresh]'), probe = find('[data-agent-test]'), pin = find('[data-agent-save]')
  const test = find('[data-test]'), save = find('[data-save]'), remove = find('[data-remove]')
  const { signal } = ctx
  let pending = false, visit = 0
  let active, catalog, choice, models = []

  function notify(message = '', error = false) {
    feedback.textContent = message
    feedback.dataset.error = String(error)
    feedback.hidden = !message
  }

  function buttons() {
    const saved = ctx.settings()?.ai?.saved
    const entered = Boolean(input.value.trim())
    test.disabled = !entered && !saved
    save.disabled = !entered
    remove.hidden = !saved
  }

  function describe(message, error = false) {
    info.textContent = message
    info.dataset.error = String(error)
    info.hidden = !message
  }

  function clearModels() {
    catalog = undefined
    models = []
    model.replaceChildren()
    model.disabled = probe.disabled = pin.disabled = true
    describe('')
  }

  function showModel() {
    const item = models[model.value]
    probe.disabled = pin.disabled = !item || Boolean(item.unavailable)
    if (!item) {
      if (choice) describe('所选模型已不在 AGH 列表中。请恢复原配置并刷新，或选择其他模型后测试并保存。', true)
      else if (!models.length) describe('AGH 中没有模型。请先在 AGH 中配置模型账户，再刷新列表。', true)
      else describe('AGH 未指定默认模型，请选择要使用的线路和模型。')
      return
    }
    if (item.unavailable) {
      describe(`线路 ${item.route} 的模型 ${item.model} 不可用。请在 AGH 中补充凭据后刷新，或选择其他模型。`, true)
      return
    }
    describe(`线路 ${item.route} · 模型 ${item.model}`)
    if (item.contextWindow) info.append(' · ', `上下文 ${formatNumber(info, item.contextWindow)} tokens`)
    if (item.maxOutputTokens) info.append(' · ', `最大输出 ${formatNumber(info, item.maxOutputTokens)} tokens`)
  }

  async function loadModels() {
    clearModels()
    const request = { revision: ctx.settings().revision }
    catalog = request
    const current = () => catalog === request && !signal.aborted && ctx.isVisible() && request.revision === ctx.settings().revision
    reload.disabled = true
    model.add(new Option('正在读取 AGH 模型…', ''))
    try {
      const data = await ctx.request('/agent/models')
      if (!current()) return
      models = data.models
      // Keep saved and explicitly chosen pairs even if a different route now offers the same model.
      const index = models.findIndex(item => choice
        ? item.route === choice.route && item.model === choice.model : item.default)
      const options = models.map((item, i) => {
        const label = [item.default && '默认', `${item.route} / ${item.model}`, item.unavailable && '不可用（缺少凭据）']
        const option = new Option(label.filter(Boolean).join(' · '), String(i))
        if (!item.default && !item.unavailable) option.translate = false
        option.disabled = Boolean(item.unavailable)
        return option
      })
      if (index < 0) {
        const missing = choice ? `已移除 · ${choice.route} / ${choice.model}` : models.length ? '请选择 AGH 模型' : '暂无模型'
        const option = new Option(missing, '')
        option.disabled = true
        options.unshift(option)
      }
      model.replaceChildren(...options)
      model.value = index < 0 ? '' : String(index)
      model.disabled = !models.length
      showModel()
    } catch (error) {
      if (!current()) return
      model.replaceChildren(new Option('无法读取模型列表', ''))
      describe(`${error.message} 请确认 AGH 支持后台模型调用且已信任此插件，再刷新列表。`, true)
    } finally {
      if (current()) reload.disabled = false
    }
  }

  function selection(config) {
    const compatibility = engine.value === 'opencode'
    picker.hidden = managed.hidden = compatibility
    picker.disabled = managed.disabled = compatibility || config.agent?.owner !== true
    if (managed.disabled) {
      if (catalog) clearModels()
    } else if (ctx.isVisible() && !controls.closest('[hidden]') && catalog?.revision !== config.revision) void loadModels()
    find('[data-owner-note]').hidden = config.agent?.owner === true
    find('[data-legacy-default]').hidden = !config.agent?.owner || !config.agent.legacyDefault
    find('[data-compatibility]').hidden = !compatibility
    const switched = !config.agent || config.agent.engine === 'opencode'
    find('[data-switch]').hidden = switched
    legacy.hidden = legacy.disabled = !compatibility || !switched
    if (legacy.hidden) input.value = ''
    buttons()
  }

  function sync(config, locked) {
    find('[data-ai-status]').textContent = aiStatus(config)
    input.placeholder = config.ai?.saved ? '留空测试已保存的密钥，输入新密钥可替换' : '输入 DeepSeek API Key'
    controls.disabled = pending || locked
    const agent = config.agent
    find('[data-engine-choice]').hidden = !agent
    if (!active || ['engine', 'route', 'model', 'owner'].some(name => agent?.[name] !== active[name])) {
      active = agent || {}
      engine.value = agent?.engine || 'opencode'
      choice = agent?.owner && agent.route && agent.model ? agent : undefined
      clearModels()
      notify()
    }
    selection(config)
  }

  async function configure(action) {
    if (controls.disabled || signal.aborted || !ctx.isVisible()) return
    const config = ctx.settings()
    const body = { engine: engine.value }
    const agh = body.engine === 'agh'
    if (agh) {
      const item = models[model.value]
      if (managed.disabled || !item || item.unavailable) return
      body.route = item.route
      body.model = item.model
    } else if (action !== 'save' || find('[data-switch]').hidden) return
    const ticket = visit
    const current = () => !signal.aborted && ticket === visit && config.revision === ctx.settings().revision
    pending = true
    notify(agh ? `正在等待授权并测试 ${body.route} / ${body.model}…` : '正在等待授权切换到 OpenCode…')
    refresh()
    try {
      const { settings, tested } = await ctx.request(`/agent/${action}`, { method: 'POST', body })
      if (!current()) return
      if (agh && tested !== true) throw Error('未收到模型测试结果，请重试。')
      if (action === 'test') {
        if (settings?.revision !== config.revision) throw Error('配置已变化，请重新加载后再测试。')
        notify('模型调用测试通过。本次测试未保存配置。')
      } else {
        if (settings?.agent?.engine !== body.engine || (agh && (!settings.agent.ready ||
          settings.agent.route !== body.route || settings.agent.model !== body.model))) {
          throw Error('未确认助手配置已生效，请重新加载配置。')
        }
        saved(settings)
        active = null
        sync(settings, false)
        notify(agh ? '模型调用测试通过，已保存 AGH 线路和模型。' : '已切换到 OpenCode 兼容模式。')
      }
    } catch (error) {
      if (current()) notify(error.message, true)
    } finally {
      pending = false
      if (!signal.aborted) refresh()
    }
  }

  async function perform(action) {
    if (controls.disabled || legacy.disabled || signal.aborted) return
    const key = action === 'remove' ? '' : input.value.trim()
    const ticket = visit
    // Navigation can still happen while acquiring the one-time encryption key.
    const request = (path, options) => {
      if (ticket !== visit) throw Error('已离开服务器环境。')
      return ctx.request(path, options)
    }
    pending = true
    notify(action === 'remove' ? '正在等待授权或移除密钥…' : '正在等待授权、准备 OpenCode 并测试 DeepSeek 连接…')
    refresh()
    try {
      const result = await aiAction(request, action, key)
      if (signal.aborted || ticket !== visit) return
      saved(result.settings)
      if (action !== 'test') input.value = ''
      if (action === 'remove') notify('已移除 DeepSeek 密钥，保留已安装的 OpenCode。')
      else if (!result.tested) notify('未收到连接测试结果，请重新测试。', true)
      else if (action === 'save') notify('连接测试通过，DeepSeek 密钥已保存。')
      else notify(key ? '连接测试通过。本次测试未保存密钥。' : '已保存的密钥连接测试通过。')
    } catch (error) {
      if (signal.aborted || ticket !== visit) return
      if (error.status === 422 && action !== 'remove') {
        // Installation can succeed even if the provider rejects the new key.
        const current = await ctx.request('/settings').catch(() => null)
        if (signal.aborted || ticket !== visit) return
        if (current && current.revision === ctx.settings()?.revision) saved(current)
      }
      const reason = error.message
      notify(!reason || (key && reason.includes(key)) ? '操作失败，请检查密钥或稍后重试。' : reason, true)
    } finally {
      pending = false
      if (!signal.aborted) refresh()
    }
  }

  function leave() {
    visit++
    clearModels()
    input.value = ''
    notify()
    buttons()
  }

  engine.addEventListener('change', () => {
    notify()
    selection(ctx.settings())
  }, { signal })
  reload.addEventListener('click', () => {
    notify()
    void loadModels()
  }, { signal })
  model.addEventListener('change', () => {
    choice = models[model.value]
    showModel()
    notify()
  }, { signal })
  probe.addEventListener('click', () => configure('test'), { signal })
  pin.addEventListener('click', () => configure('save'), { signal })
  find('[data-opencode-save]').addEventListener('click', () => configure('save'), { signal })
  input.addEventListener('input', () => {
    notify()
    buttons()
  }, { signal })
  test.addEventListener('click', () => perform('test'), { signal })
  save.addEventListener('click', () => perform('save'), { signal })
  remove.addEventListener('click', () => perform('remove'), { signal })
  signal.addEventListener('abort', leave, { once: true })
  return { sync, leave, get pending() { return pending } }
}
