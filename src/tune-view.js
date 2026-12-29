import { mountCanvas } from './canvas.js'
import { el, action, icon } from './canvas-ui.js'
import { mountBench, state, live, flags, measured, measuring, rate, delta, groups, visibleJob } from './tune-board.js'
import { historyPages } from './history-pages.js'
import { raw, validity } from './i18n.js'

const setupPrompt = '请在服务器环境中检测并初始化 SGLang 运行器。'
const requestInfo = job => job.datasetId ? [raw(job.datasetName), ' · ', `前 ${job.samples} 条`] : ['模拟请求 · 输入 256、输出 64 tokens']

function showFlags(parent, trial) {
  el(parent, 'code', flags(trial)).translate = !trial.flags.length
}

function showFailure(parent, trial) {
  el(parent, 'span', trial.error, 'tune-error')
  if (!trial.diagnostic) return
  const details = el(parent, 'details', null, 'tune-diagnostic')
  el(details, 'summary', '查看脱敏诊断')
  el(details, 'code', trial.diagnostic).translate = false
}

function report(job, cancel, compare) {
  const card = document.createElement('article')
  card.className = 'tune-box tune-job'
  const head = el(card, 'div', null, 'tune-line')
  el(head, 'h3', `${job.level} · GPU ${job.gpu}`)
  el(head, 'span', state[job.status], 'tune-status').dataset.status = job.status
  if (cancel && live(job)) action(head, '取消调优', () => cancel(job.id), 'btn danger')
  action(head, '查看对比', () => compare(job.id)).dataset.compare = ''
  el(card, 'code', job.id.slice(0, 12))
  el(card, 'p', job.model, 'tune-model').translate = false
  const workload = el(card, 'p', null, 'muted')
  workload.append(...requestInfo(job))
  if (job.datasetId) {
    workload.append(' · ', '仅测吞吐')
    el(card, 'code', `SHA-256 · ${job.datasetId}`)
  }
  if (job.sourcePath) el(card, 'code').append('SGLang 源码', ' · ', raw(job.sourcePath))
  if (job.best) {
    const { label, gainPct, flags } = job.best
    const result = el(card, 'div', flags.length ? `${label} · 较默认基准` : '未超过默认基准，保留默认参数', 'tune-result')
    if (flags.length) el(result, 'strong', `+${gainPct.toFixed(2)}%`)
  }
  const peak = job.trials.reduce((max, trial) => measured(trial) ? Math.max(max, trial.throughput) : max, 0)
  for (const trial of job.trials) {
    const row = el(card, 'div', null, 'tune-trial')
    if (job.best?.label === trial.label) row.classList.add('tune-best')
    el(row, 'strong', trial.label)
    showFlags(row, trial)
    if (measured(trial)) {
      const meter = el(row, 'progress')
      meter.setAttribute('aria-label', `${trial.label}吞吐量`)
      meter.max = peak
      meter.value = trial.throughput
      meter.setAttribute('aria-valuetext', rate(trial))
      el(row, 'span', rate(trial), 'tune-rate')
    } else if (trial.error) {
      showFailure(row, trial)
    } else {
      el(row, 'span', measuring(job, trial) ? '测量中' : '无结果', 'muted')
    }
  }
  if (job.reason) el(card, 'p', job.reason, job.status === 'failed' ? 'tune-error' : 'muted')
  return card
}

// A worker appends a trial, then fills in its throughput or error. Keep focus
// and running animations intact between writes during long GPU measurements.
function unchanged(job, previous) {
  if (job.id !== previous.id || job.status !== previous.status || job.reason !== previous.reason ||
      job.trials.length !== previous.trials.length) return false
  const last = job.trials.at(-1), before = previous.trials.at(-1)
  return last?.throughput === before?.throughput && last?.error === before?.error && last?.diagnostic === before?.diagnostic
}

function fill(select, options) {
  const old = select.value
  select.replaceChildren(...options.map(([name, value]) => new Option(name, value)))
  if (options.some(([, value]) => String(value) === old)) select.value = old
  select.disabled = !options.length
}

export function mountTune(panel, { signal, request, settings, openSetup, openDatasets, isVisible }) {
  panel.replaceChildren()
  const canvas = mountCanvas(panel, { signal, isVisible }, '自动调优')
  const { drawer, ops, dock } = canvas
  drawer.innerHTML = `
    <div class="tune-feedback" role="status" hidden></div>
    <div class="tune-feedback tune-upgrade" role="status" hidden></div>
    <section class="tune-pane" data-form hidden>
      <div class="tune-line"><button class="link" data-open>检查服务器环境</button><button class="link" data-reload>刷新资源</button></div>
      <p data-target class="muted"></p>
      <p data-summary aria-live="polite"></p>
      <label>本地模型<select name="model" translate="no"></select></label>
      <label>空闲显卡<select name="gpu" translate="no"></select></label>
      <div class="tune-data">
        <label for="tune-dataset">评测数据</label>
        <button type="button" class="link" data-datasets>管理评测数据</button>
        <select id="tune-dataset" name="datasetId" aria-describedby="tune-workload"><option value="">模拟请求（默认）</option></select>
      </div>
      <label data-samples hidden>使用前几条<input name="samples" type="number" min="1" step="1" required aria-describedby="tune-workload"></label>
      <label>策略<select name="level"><option value="L1">L1 · 显存与并发参数</option><option value="L2">L2 · CUDA Graph 与注意力后端</option></select></label>
      <details class="tune-box"><summary>默认基准与 3 组候选参数</summary><div data-plan></div></details>
      <aside class="tune-box tune-plan">
        <h3>测量方案</h3>
        <dl>
          <div><dt>每批请求</dt><dd>最多 4 条</dd></div>
          <div><dt>预热后测量</dt><dd>3 次</dd></div>
          <div><dt>单组时限</dt><dd>15 分钟</dd></div>
        </dl>
        <p id="tune-workload" aria-live="polite"></p>
      </aside>
      <p data-source hidden></p>
      <p class="muted">只加载本地 safetensors，不执行模型自定义代码，不更改在线服务。仅比较吞吐量，上线前请另行验证输出质量。</p>
      <button class="btn primary" data-start disabled>${icon('play')}开始离线调优</button>
    </section>
    <section class="tune-pane" data-records hidden>
      <div class="tune-line"><span data-title></span><button class="btn" data-refresh>刷新任务</button></div>
      <div data-history></div>
      <button type="button" class="btn" data-load-more hidden>加载更多任务</button>
    </section>
    <section class="tune-pane" data-inspect hidden>
      <div class="tune-box" data-score></div>
      <p data-context></p>
      <button class="btn" data-more></button>
      <p class="muted">只比较吞吐量，不更改在线服务。上线前请另行验证质量。</p>
    </section>`
  const get = selector => drawer.querySelector(selector)
  const config = settings(), available = Boolean(config.managed)
  const readOnly = Boolean(config.upgradeRequired)
  const pages = historyPages(request, 'jobs', 'id', live)
  const form = get('[data-form]'), records = get('[data-records]'), inspection = get('[data-inspect]')
  const model = get('[name=model]'), gpu = get('[name=gpu]'), level = get('[name=level]')
  const dataset = get('[name=datasetId]'), samples = get('[name=samples]'), start = get('[data-start]')
  const history = get('[data-history]'), summary = get('[data-summary]'), refresh = get('[data-refresh]')
  const loadMore = get('[data-load-more]')
  const feedback = get('.tune-feedback')
  const message = el(dock, 'div', null, 'tune-feedback')
  message.dataset.message = ''
  message.setAttribute('role', 'status')
  const warning = el(dock, 'div', null, 'tune-feedback tune-upgrade')
  warning.dataset.upgrade = ''
  warning.setAttribute('role', 'status')
  const drawerWarning = get('.tune-upgrade')
  const reload = readOnly ? action(ops, '查看服务器环境', openSetup, 'btn', 'adjust')
    : action(ops, '刷新资源与任务', show, 'btn', 'refresh')
  const recent = action(ops, '最近任务', () => openHistory(), 'btn', 'history')
  recent.dataset.openHistory = ''
  reload.hidden = recent.hidden = !available
  const primary = action(ops, '', null, 'btn primary')
  primary.hidden = readOnly
  const bench = mountBench(canvas, {
    configure, inspect, toggle, readOnly,
    detail: () => openHistory(selected()?.id), cancel: () => cancel(selected().id),
  })
  get('[data-open]').onclick = openSetup
  get('[data-datasets]').onclick = openDatasets
  const target = get('[data-target]')
  target.translate = !available
  target.textContent = available ? `SSH · ${config.host} · ${config.workspace}` : setupPrompt

  let timer, epoch = 0, info, working = false, receipt
  let primaryLabel, resourceProblem
  let tasks = [], hasMore = false, selectedId, editing = false, inspecting, detailId
  const clear = () => clearTimeout(timer)
  signal.addEventListener('abort', clear, { once: true })
  const current = token => token === epoch && !signal.aborted && isVisible()
  const selected = () => tasks.find(job => job.id === selectedId) || tasks[0]
  const displayed = () => visibleJob(selected(), editing)
  const item = () => info?.datasets?.find(row => row.id === dataset.value)

  function notice(text = '', error = false) {
    receipt = undefined
    for (const node of [message, feedback]) {
      node.dataset.error = String(error)
      node.textContent = text
      node.hidden = !text
    }
  }

  function paint() {
    const job = displayed(), data = item(), loading = summary.dataset.state === 'loading'
    const busy = receipt?.active || tasks.some(live)
    const caution = (busy ? '任务运行中，请暂缓升级插件。' : '') +
      (readOnly ? '当前工作区仍使用旧版运行器，调优任务只读。请在「服务器环境」升级工作区后再操作。' : '')
    for (const node of [warning, drawerWarning]) {
      node.hidden = !caution
      node.textContent = caution
    }
    if (samples.validity.customError) validity(samples, '')
    const sampleIssue = data && !samples.validity.valid ? `请输入 1 至 ${samples.max} 之间的整数。` : ''
    if (sampleIssue) validity(samples, sampleIssue)
    const problem = readOnly ? '旧版工作区只读' : !available ? setupPrompt : start.disabled ? resourceProblem
      : sampleIssue
    const card = info?.gpus.find(row => String(row.index) === gpu.value)
    const missing = readOnly ? '只读' : !available ? '待检测' : loading ? '检测中…' : summary.dataset.state === 'error' ? '检测失败' : ''
    bench(selected(), editing, {
      model: model.value, level: level.value, missing, issue: problem,
      gpu: card && `GPU ${gpu.value} · ${card.name}`,
      datasetName: data?.name, samples: sampleIssue ? null : samples.value,
    })
    const edit = job && !editing
    const label = edit ? '编辑下次配置' : loading ? '检测中…' : start.disabled ? '检查服务器环境' : problem ? '核对样本数' : '开始离线调优'
    if (primaryLabel !== label) {
      primaryLabel = label
      primary.innerHTML = icon(edit || problem ? 'adjust' : 'play')
      primary.append(label)
    }
    primary.disabled = !edit && loading
    primary.onclick = edit ? () => configure('model') : start.disabled ? openSetup : problem ? () => configure('samples') : submit
    const badge = job ? state[job.status] : readOnly ? '只读' : loading ? '检测中' : problem ? '待检查' : '待调优'
    const tone = live(job) ? 'live' : job?.status === 'failed' || (!job && problem && !loading) ? 'warn' : job?.best ? 'ready' : 'idle'
    const caption = job ? `当前任务 ${job.id.slice(0, 8)} · ${job.level} · ${job.datasetId ? `${job.datasetName} · 前 ${job.samples} 条` : '模拟请求'} · 单卡吞吐量对比`
      : problem || `${level.value} · 下次配置预览 · 尚未测量`
    canvas.update(badge, tone, caption)
  }

  function open(section, title, subtitle) {
    for (const tab of [form, records, inspection]) tab.hidden = section !== tab
    canvas.open(title, subtitle)
  }
  function toggle(next) {
    if (next && readOnly) return
    editing = next
    canvas.close()
    paint()
  }
  function configure(name) {
    if (!available || readOnly) return openSetup()
    editing = true
    paint()
    open(form, '下次配置', '单卡离线基准 · 仅测吞吐')
    form.querySelector(`[name=${name}]`).focus()
  }
  function compare(id) {
    selectedId = id
    toggle(false)
  }
  function showCards() {
    for (const card of history.children) card.hidden = !!detailId && card.dataset.job !== detailId
    loadMore.hidden = Boolean(detailId) || !hasMore
    get('[data-title]').textContent = tasks.some(live) ? '每 5 秒刷新' : '吞吐量对比'
  }
  function openHistory(id) {
    detailId = id
    showCards()
    open(records, id ? '调优详情' : '最近调优任务', id ? '单卡离线基准' : '单卡离线基准 · 每次加载 20 条')
  }
  function score() {
    const { index, id, strategy } = inspecting
    const job = tasks.find(row => row.id === id)
    const box = get('[data-score]'), more = get('[data-more]')
    box.replaceChildren()
    if (id && !job) {
      el(box, 'p', '该任务已不在最近任务中。', 'muted')
      get('[data-context]').textContent = ''
      more.textContent = '最近任务'
      more.onclick = () => openHistory()
      return
    }
    const plan = groups(job, strategy), trial = plan[index]
    showFlags(box, trial)
    if (measured(trial)) {
      el(box, 'strong', rate(trial), 'tune-score')
      if (index && measured(plan[0])) {
        const gain = delta(trial, plan[0])
        el(box, 'p', `相对默认基准 ${rate(plan[0])}：${gain}`, trial.throughput < plan[0].throughput ? 'tune-error' : 'tune-ok')
      }
      if (job.best?.label === trial.label) el(box, 'p', index ? '该组吞吐量最高，建议使用以上启动参数。' : '候选没有超过默认基准，建议保留默认参数。', 'tune-result')
    } else if (trial.error) showFailure(box, trial)
    else el(box, 'p', measuring(job, trial) ? '正在测量本组吞吐量。' : job && !live(job) ? '本组没有测量结果。' : '尚未测量。', 'muted')
    const context = get('[data-context]')
    if (job) context.replaceChildren(raw(`${job.model} · GPU ${job.gpu} · ${job.level}`), ' · ', ...requestInfo(job))
    else context.textContent = `${strategy} · 下次配置预览`
    more.textContent = job ? '任务详情' : available && !readOnly ? '调优策略' : '检查服务器环境'
    more.onclick = job ? () => openHistory(job.id) : () => configure('level')
  }
  function inspect(index) {
    const job = displayed()
    inspecting = { index, id: job?.id, strategy: level.value }
    score()
    open(inspection, groups(job, level.value)[index].label, index ? `候选 0${index} · 与本次默认基准对照` : '默认基准 · SGLang')
  }

  function workload(reset) {
    const data = item()
    get('[data-samples]').hidden = samples.disabled = !data
    if (data) {
      samples.max = data.count
      if (reset) samples.value = Math.min(32, data.count)
    }
    const load = data
      ? `按顺序处理前 1 至 ${data.count} 条，每批最多 4 条，每条输出 64 tokens。审批后会同步完整数据集到 SSH 工作区，或复用已校验的副本。`
      : '每条模拟请求输入 256、输出 64 tokens。'
    get('#tune-workload').textContent = `${load}取总吞吐量的中位数。`
  }
  function strategy() {
    const list = get('[data-plan]')
    list.replaceChildren()
    for (const trial of groups(null, level.value)) {
      const row = el(list, 'div', null, 'tune-trial')
      el(row, 'strong', trial.label)
      showFlags(row, trial)
    }
  }
  dataset.onchange = () => { workload(true); paint() }
  level.onchange = () => { strategy(); paint() }
  model.onchange = gpu.onchange = samples.oninput = paint
  workload(false)
  strategy()

  async function resources(token) {
    start.disabled = true
    const detail = get('[data-source]')
    detail.hidden = true
    summary.dataset.state = 'loading'
    summary.textContent = resourceProblem = '正在核对运行器、模型与显卡占用…'
    paint()
    try {
      const data = await request('/tune/resources')
      if (!current(token)) return
      info = data
      if (data.source) {
        const { pythonPath, commit, dirty } = data.source
        detail.replaceChildren('SGLang 源码：', raw(pythonPath), ' · ', 'Git：', commit ? raw(commit) : '提交未知',
          ' · ', dirty == null ? '修改状态未知' : dirty ? '源码包有修改' : '源码包无修改',
          ' · ', '基准模块：', data.benchmark ? raw(data.benchmark) : '未检测到')
        if (data.source.sharedPaths) detail.append(' · ', '已授权仓库外路径：', raw(data.source.sharedPaths.split('\n').join(' · ')))
        detail.hidden = false
      }
      fill(model, data.models.filter(row => row.ready).map(row => [row.path, row.path]))
      fill(gpu, data.gpus.filter(row => !row.busy).map(row => [`#${row.index} · ${row.name} · ${row.freeMiB} MiB`, row.index]))
      const previous = dataset.value
      fill(dataset, [['模拟请求（默认）', ''], ...(data.datasets || []).map(item => [
        `${item.builtin ? '内置' : '上传'} · ${item.name} · ${item.count} 条 · ${item.id.slice(0, 12)}`, item.id,
      ])])
      workload(previous !== dataset.value)
      if (previous && !dataset.value) notice('原数据集已不可用，已切换为模拟请求。请重新核对负载。')
      start.disabled = Boolean(data.sourceIssue) || !data.tunable || model.disabled || gpu.disabled || Boolean(config.sourcePath && !data.source)
      summary.dataset.state = start.disabled ? 'blocked' : 'ready'
      if (start.disabled) {
        summary.textContent = resourceProblem = data.sourceIssue ? `${data.sourceIssue.message} 请在服务器环境中重新检测。`
          : data.checks.filter(row => !row.ok).map(row => `${row.label}：${row.detail}`).join(' · ') || '没有可用模型或空闲显卡。'
      } else {
        resourceProblem = ''
        summary.replaceChildren('环境就绪', ' · ', `SGLang ${data.version || '未识别版本'}`, ' · ', raw(data.python))
      }
    } catch (error) {
      if (!current(token)) return
      summary.dataset.state = 'error'
      summary.textContent = resourceProblem = error.message
    }
    paint()
  }

  async function jobs(token, source = 'history') {
    clear()
    refresh.disabled = loadMore.disabled = true
    // A failed request for older records must not stop watching a live job.
    let tracking = source === 'more' && tasks.some(live)
    try {
      const data = await pages.load('/tune/list', () => current(token), source === 'more')
      if (!current(token)) return
      tracking = data.items.some(live)
      const previous = tasks
      if (source === 'poll' && hasMore === data.hasMore && previous.length === data.items.length &&
          data.items.every((job, i) => unchanged(job, previous[i]))) return
      const wasTracking = previous.some(live)
      tasks = data.items
      hasMore = data.hasMore
      if (receipt && tasks.some(job => job.id === receipt.id && (receipt.started || !live(job)))) notice()
      if (detailId && !tasks.some(job => job.id === detailId)) {
        detailId = null
        if (canvas.isOpen() && !records.hidden) openHistory()
      }
      for (let i = 0; i < tasks.length; i++) {
        const job = tasks[i]
        if (previous[i] && unchanged(job, previous[i])) continue
        const card = report(job, readOnly ? null : cancel, compare)
        card.dataset.job = job.id
        if (history.children[i]) history.children[i].replaceWith(card)
        else history.append(card)
      }
      while (history.childElementCount > tasks.length) history.lastElementChild.remove()
      if (!tasks.length) el(history, 'p', '当前工作区暂无调优任务。完成调优后，可在这里对比各组参数与默认基准的吞吐量。', 'tune-box muted')
      showCards()
      if (source === 'more' && !detailId) history.children[previous.length]?.scrollIntoView({ block: 'nearest' })
      if (canvas.isOpen() && !inspection.hidden) score()
      paint()
      if (!readOnly && !tracking && wasTracking && source !== 'all') void resources(token)
    } catch (error) {
      if (current(token)) notice(`无法刷新调优任务：${error.message}`, true)
    } finally {
      if (current(token)) {
        refresh.disabled = loadMore.disabled = false
        if (tracking) timer = setTimeout(() => { if (current(token)) void jobs(token, 'poll') }, 5000)
      }
    }
  }
  async function effect(operation, body) {
    if (working || readOnly) return
    working = true
    clear()
    const token = ++epoch
    panel.inert = true
    notice(operation === 'start' ? '正在提交调优任务…' : '正在取消调优任务…')
    try {
      const job = await request(`/tune/${operation}`, { method: 'POST', body })
      if (!current(token)) return
      notice(job.reason || `任务 ${job.id.slice(0, 12)} · ${state[job.status]}`, job.status === 'failed')
      if (live(job) || (job.status === 'succeeded' && !job.reason)) receipt = { id: job.id, started: operation === 'start', active: live(job) }
      if (operation === 'start') {
        selectedId = job.id
        editing = false
        canvas.close()
      }
    } catch (error) {
      if (current(token)) {
        notice(error.message, true)
        if (canvas.isOpen()) feedback.scrollIntoView({ block: 'nearest' })
      }
    } finally {
      working = false
      panel.inert = false
      if (current(token)) await Promise.all([jobs(token, 'all'), resources(token)])
    }
  }
  function cancel(id) {
    return effect('cancel', { id })
  }
  function show() {
    if (working) return
    notice()
    if (!available) return paint()
    const token = ++epoch
    if (readOnly) paint()
    else void resources(token)
    void jobs(token, 'all')
  }
  function submit() {
    if (readOnly) return
    const body = { model: model.value, gpu: Number(gpu.value), level: level.value, python: info.python }
    if (dataset.value) {
      if (!samples.reportValidity()) return
      body.datasetId = dataset.value
      body.samples = samples.valueAsNumber
    }
    if (info.source) {
      body.sourcePath = info.source.pythonPath
      body.sourceHash = info.source.fingerprint
      if (info.source.sharedPaths) body.sharedPaths = info.source.sharedPaths
    }
    return effect('start', body)
  }
  start.onclick = submit
  get('[data-reload]').onclick = show
  refresh.onclick = () => { notice(); void jobs(epoch) }
  loadMore.onclick = () => { notice(); void jobs(epoch, 'more') }
  show.leave = () => { ++epoch; clear() }
  return show
}
