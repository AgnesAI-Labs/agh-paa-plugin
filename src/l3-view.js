import { validPosixPath } from './local-path.js'
import { validModel } from './model.js'
import { describeS0 } from './l3-state.js'

export function mountL3(panel, { request, settings, isVisible, signal }, { showChecks, lock, activated }) {
  const find = selector => panel.querySelector(selector)
  const toggle = find('[data-toggle]'), body = find('#l3-body'), inputs = find('[data-inputs]')
  const model = find('[name=model]'), cards = find('[data-cards]'), port = find('[name=l3Port]')
  const nsys = find('[name=nsys]'), check = find('[data-l3-check]')
  const results = find('[data-results]'), preview = find('[data-preview]'), job = find('[data-job]')
  const activate = find('[data-activate]'), reload = find('[data-reload]'), retry = find('[data-retry]')
  let revision, timer, datasetId, plan, approval, epoch = 0, pending = false, live = false
  const current = token => token === epoch && !signal.aborted && !body.hidden && isVisible() && settings().revision === revision
  const stop = () => clearTimeout(timer)
  signal.addEventListener('abort', stop, { once: true })

  function notice(text = '', error = false) {
    const message = find('[data-message]')
    message.textContent = text
    message.hidden = !text
    message.dataset.error = String(error)
  }

  function invalidate() {
    plan = null
    preview.hidden = true
    results.replaceChildren()
    check.disabled = !datasetId || !model.value || !cards.querySelector(':checked:enabled')
    notice()
  }

  function clear() {
    stop()
    epoch++
    live = false
    approval = null
    datasetId = undefined
    inputs.hidden = job.hidden = true
    invalidate()
  }

  function expand(open) {
    clear()
    body.hidden = !open
    toggle.setAttribute('aria-expanded', String(open))
    toggle.textContent = open ? '收起 L3 向导' : '打开 L3 向导'
    if (open) show()
  }

  function sync(config, available, busy) {
    if (revision !== config.revision || !available || (busy && !pending)) {
      if (!body.hidden) expand(false)
      model.replaceChildren()
      cards.replaceChildren()
      nsys.value = ''
      port.value = port.defaultValue
    }
    revision = config.revision
    toggle.disabled = busy || !available
    find('[data-hint]').textContent = config.paused ? '已断开连接。重新连接后可继续使用工作区。'
      : !available ? '请先检测并初始化 SSH 工作区，或恢复已生效的配置。L1 / L2 无需此步。'
      : config.configured ? `L3 已启用 · 当前参考实验：${config.reference}`
      : '首次使用无需手写站点文件。选择模型与显卡，检查依赖，确认冒烟后再封存 S0。已有任务可打开向导查看进度。'
    find('[data-server]').textContent = `SSH · ${config.host}:${config.port} · ${config.workspace}`
  }

  function inventory({ models, gpus, source, python, sourceIssue, datasets }) {
    datasetId = datasets?.find(item => item.builtin)?.id
    const selected = model.value
    const ready = models.filter(item => item.ready && validModel(item.path) && validPosixPath(item.path))
    model.replaceChildren(new Option(ready.length ? '请选择模型目录' : '未检测到可用模型', ''),
      ...ready.map(item => new Option([item.path, item.quant].filter(Boolean).join(' · '), item.path)))
    if (ready.some(item => item.path === selected)) model.value = selected
    model.disabled = !ready.length
    cards.replaceChildren(...gpus.toSorted((a, b) => a.index - b.index).map(gpu => {
      const label = document.createElement('label')
      const box = document.createElement('input')
      box.type = 'checkbox'
      box.value = gpu.index
      box.disabled = gpu.busy
      label.append(box, `#${gpu.index} · ${gpu.name} · ${gpu.busy ? '占用中' : `空闲 ${gpu.freeMiB} MiB`}`)
      return label
    }))
    find('[data-environment]').textContent = `Python：${python || '未检测到'} · 源码：${source?.pythonPath || '未检测到'} · Git：${source?.commit || '提交未知'}`
    find('[data-availability]').textContent = [sourceIssue?.message,
      !datasetId && '未找到内置 GSM8K-1319，请检查插件版本并刷新资源。',
      !ready.length && '没有可用模型，请在第 1 步指定包含权重和分词器的规范模型目录并重新初始化。',
      !gpus.some(gpu => !gpu.busy) && '没有空闲显卡，请核对 nvidia-smi 或等待资源释放后刷新。',
    ].filter(Boolean).join(' ')
    inputs.hidden = false
    invalidate()
  }

  function renderJob(data) {
    const { status, id, seal, reference, requests, zeroErrors, outputLengthsOk } = data
    const { phase, title } = describeS0(data, settings())
    live = phase === 'running'
    const reviewed = status === 'review' || status === 'sealed'
    approval = phase === 'review' || phase === 'sealed' ? { id, seal } : null
    find('[data-step]').textContent = live ? `${title} · 请暂缓升级插件` : title
    find('[data-evidence]').textContent = [
      data.model && `${data.model} · GPU ${data.gpus} · 端口 ${data.port}`,
      reviewed && `请求数：${requests ?? '未知'} · ${zeroErrors ? '零错误' : '错误检查未通过'} · ${outputLengthsOk ? '输出长度通过' : '输出长度未通过'}`,
      data.site && `站点：${data.site}`, reference && `参考实验：${reference}`,
      seal && `S0 SHA-256：${seal}`, data.log && `服务器日志：${data.log}`,
    ].filter(Boolean).join('\n')
    find('[data-reason]').hidden = !data.reason
    find('[data-reason]').textContent = data.reason || ''
    retry.hidden = live
    activate.hidden = find('[data-confirm]').hidden = !approval
    activate.textContent = phase === 'sealed' ? '重试启用 L3' : '确认封存 S0 并启用 L3'
    job.hidden = false
    if (live && !document.hidden) timer = setTimeout(poll, 3000)
  }

  async function load(path) {
    if (path === 'poll') stop()
    else clear()
    const token = epoch
    reload.disabled = true
    try {
      if (path !== 'resources') {
        if (!live) notice('正在读取 S0 状态…')
        const data = await request('/l3/status')
        if (!current(token)) return
        notice()
        if (data.status !== 'idle') return renderJob(data)
        live = false
        job.hidden = true
      }
      notice('正在读取服务器模型与显卡占用…')
      const info = await request('/l3/resources')
      if (current(token)) inventory(info)
    } catch (error) {
      if (current(token)) notice(`${error.message} 请刷新状态与资源。`, true)
    } finally {
      if (token === epoch) reload.disabled = false
    }
  }

  function poll() {
    if (live && !reload.disabled && current(epoch) && !document.hidden) void load('poll')
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stop()
    else poll()
  }, { signal })

  function show(open = false) {
    if (open === true && !toggle.disabled && body.hidden) return expand(true)
    if (!body.hidden && !pending) void load('status')
  }

  function renderPlan({ ready, checks, planHash, preview: data }, selection) {
    showChecks(results, checks)
    if (!ready) return notice('请按下方检测结果补齐依赖，再重新检查。', true)
    find('[data-plan]').textContent = [
      `模型：${data.model} · ${data.quant} · GPU ${data.gpus} · 端口 ${data.port}`,
      `Python：${data.python}`, `源码：${data.sourcePath}`, `nsys：${data.nsys}`,
      `内置 GSM8K-1319 · SHA-256：${selection.datasetId}`, `基准：${data.benchmark}`,
      `启动参数：${data.serverArgs.map(arg => JSON.stringify(arg)).join(' ')}`,
    ].join('\n')
    plan = { ...selection, planHash }
    preview.hidden = false
    preview.scrollIntoView({ block: 'nearest' })
  }

  async function post(action, payload) {
    if (pending || !payload || !current(epoch)) return
    pending = true
    stop()
    lock(true)
    body.inert = true
    const token = ++epoch
    if (action !== 'activate') invalidate()
    notice({ check: '正在等待授权、同步 GSM8K 并检查依赖（含执行 ninja --version）…', start: '正在等待授权或创建 S0 任务…', activate: '正在复核 S0、封存并启用站点…' }[action])
    try {
      const result = await request(`/l3/${action}`, { method: 'POST', body: payload })
      if (!current(token)) return
      notice()
      if (action === 'check') renderPlan(result, payload)
      else if (action === 'start') {
        inputs.hidden = true
        renderJob(result)
      } else activated(result)
    } catch (error) {
      if (!current(token)) return
      if (action !== 'check') clear()
      notice(action === 'check' ? error.message : `${error.message} 请刷新状态与资源，核对任务后再操作。`, true)
    } finally {
      pending = body.inert = false
      if (!signal.aborted) lock(false)
    }
  }

  toggle.onclick = () => expand(body.hidden)
  reload.onclick = show
  retry.onclick = () => load('resources')
  inputs.oninput = invalidate
  check.onclick = () => {
    const invalid = nsys.value && (!validPosixPath(nsys.value) || /[\p{Cf}\p{Cs}\p{Zl}\p{Zp}]|\/$/u.test(nsys.value))
    nsys.setCustomValidity(invalid ? '请填写规范的 Linux 绝对路径，末尾不加 /。' : '')
    if (!nsys.reportValidity() || !port.reportValidity()) return
    const gpus = [...cards.querySelectorAll(':checked:enabled')].map(card => card.value).join(',')
    void post('check', { model: model.value, gpus, datasetId, nsys: nsys.value, port: port.valueAsNumber })
  }
  find('[data-start]').onclick = () => post('start', plan)
  activate.onclick = () => post('activate', approval)
  return { sync, show }
}
