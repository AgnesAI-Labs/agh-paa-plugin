import html from './task-view.html'
import { preflightPath } from './model.js'
import { directoryDetails, modelPicker } from './resources.js'
import { captureAuthorization, mountCaptureChoice, mountCaptureHistory } from './automation-view.js'
import { historyPages } from './history-pages.js'
import { formatDate, raw } from './i18n.js'

const tasks = '/v1/tasks'
const validId = /^t_[a-f0-9]{12}$/
const working = new Set(['queued', 'running', 'needs_human'])
const statuses = {
  queued: '排队中', running: '运行中', needs_human: '待审批', succeeded: '优化成功',
  succeeded_no_gain: '完成 · 未获收益', failed: '执行失败', cancelled: '已取消',
}
const stages = {
  queued: '等待启动', preparing: '准备与基线', profiling: '性能分析', screening: '候选筛选',
  developing: '开发与验证', validating: '性能与质量验收', reporting: '生成报告', finished: '已结束',
}
const decisions = {
  approve: '批准', continue: '接受基线并继续', accept: '确认并继续', reject: '驳回并结束', stop: '停止任务',
}
const results = { done: '已完成', pass: '通过', fail: '未通过' }
const label = (map, key) => Object.hasOwn(map, key) ? map[key] : key
const percentage = value => Math.round(value * 1000) / 10
const stageProgress = task => `${label(stages, task.stage)} · ${percentage(task.progress)}%`

function setupDial($) {
  const dial = $('dial')
  const steps = $('stages')
  for (const [stage, name] of Object.entries(stages)) {
    if (stage === 'queued' || stage === 'finished') continue
    const item = element('li', name)
    item.dataset.stage = stage
    steps.append(item)
  }
  return (task, live) => {
    dial.hidden = false
    dial.dataset.status = task.status
    dial.classList.toggle('task-live', live)
    dial.style.setProperty('--task-remaining', 100 * (1 - task.progress))
    $('status').textContent = label(statuses, task.status)
    $('stage').textContent = label(stages, task.stage)
    const percent = percentage(task.progress)
    $('percent').textContent = `${percent}%`
    $('percent').setAttribute('aria-valuenow', percent)
    $('progress').value = task.progress
    $('report-summary').textContent = `${label(statuses, task.status)} · ${stageProgress(task)}`
    $('report-error').textContent = ''
    // The API exposes the current phase, not which optional phases ran.
    for (const step of steps.children) {
      if (step.dataset.stage === task.stage) step.setAttribute('aria-current', 'step')
      else step.removeAttribute('aria-current')
    }
  }
}

function element(tag, text, original = false) {
  const node = document.createElement(tag)
  if (original) node.translate = false
  node.textContent = text ?? '—'
  return node
}

function table(title, headings, rows, resultLabels) {
  const node = document.createElement('table')
  node.createCaption().textContent = title
  const header = node.createTHead().insertRow()
  for (const heading of headings) header.append(element('th', heading))
  const body = node.createTBody()
  for (const cells of rows) {
    const row = body.insertRow()
    cells.forEach((value, i) => {
      const localized = resultLabels && i === 2 && Object.hasOwn(resultLabels, value)
      row.append(element(i ? 'td' : 'th', localized ? resultLabels[value] : value, !localized))
    })
  }
  return node
}

function renderReport($, { metrics, changes, image_ref, note }) {
  const report = $('report')
  report.replaceChildren()
  $('overall').textContent = metrics?.overall || ''
  for (const [title, group] of [['主目标', metrics?.primary], ['非劣指标', metrics?.non_inferior]]) {
    const rows = Object.entries(group ?? {}).map(([name, metric]) => [
      name, Number.isFinite(metric.change_pct) ? `${metric.change_pct}%` : '—', metric.verdict,
    ])
    if (rows.length) report.append(table(title, ['指标', '变化', '判定'], rows))
  }
  if (metrics?.noise_margin != null) {
    const margin = element('p', '噪声容限：')
    margin.append(raw(metrics.noise_margin))
    report.append(margin)
  }
  if (changes?.length) {
    report.append(table('候选变更', ['候选', '阶段', '结果'], changes.map(change =>
      [change.candidate, change.stage, change.result]), results))
  }
  if (image_ref) {
    const image = element('p', '镜像：')
    image.append(raw(image_ref))
    report.append(image)
  }
  if (!report.childElementCount) report.append(element('p', '暂无指标或候选变更。'))
  $('report-note').textContent = note || ''
}

function setupCreate($, { request, signal }, submit, canCreate) {
  const form = $('create')
  const sheet = $('create-sheet')
  const model = $('model')
  const path = $('model-path')
  const picker = modelPicker(model, path)
  const gpus = $('gpus')
  const check = $('check')
  const recheck = $('recheck')
  const send = $('submit')
  const capture = mountCaptureChoice($('auto-capture'), $('capture-hint'))
  let sequence = 0
  let timer
  let checked

  function invalidate() {
    clearTimeout(timer)
    checked = null
    send.disabled = true
    return ++sequence
  }
  sheet.onclose = () => { if (!sheet.open) invalidate() }
  function preflight(delay = 0) {
    const ticket = invalidate()
    const invalid = picker.validate()
    const id = picker.value()
    const count = gpus.valueAsNumber
    recheck.textContent = '重新预检'
    recheck.disabled = true
    check.dataset.state = ''
    if (invalid) {
      check.textContent = invalid
      return
    }
    if (!Number.isSafeInteger(count) || count < 1) {
      check.textContent = 'GPU 张数须为正整数。'
      return
    }
    check.textContent = '正在检查权重和可用 GPU…'
    timer = setTimeout(async () => {
      try {
        const info = await request(preflightPath(id, count))
        if (signal.aborted || ticket !== sequence) return
        if (!info.ready || info.busy) throw Error(info.reason || '当前没有足够的可用 GPU。')
        checked = { model: id, gpu_num: count }
        check.dataset.state = 'ready'
        check.textContent = `预检通过 · ${count} 张 GPU。${directoryDetails(id, info)}`
        send.disabled = false
      } catch (error) {
        if (signal.aborted || ticket !== sequence) return
        check.dataset.state = 'error'
        check.textContent = error.message
      } finally {
        if (!signal.aborted && ticket === sequence) recheck.disabled = false
      }
    }, delay)
  }
  async function loadModels() {
    const ticket = invalidate()
    const current = () => !signal.aborted && ticket === sequence
    gpus.disabled = recheck.disabled = true
    check.dataset.state = ''
    check.textContent = '正在获取服务器模型…'
    await picker.load(request, current)
    if (!current()) return
    gpus.disabled = false
    preflight()
  }
  $('new').onclick = () => {
    if (!canCreate()) return
    form.querySelector('.dialog-error').textContent = ''
    capture.reset()
    sheet.showModal()
    form.querySelector('.task-sheet-body').scrollTop = 0
    void loadModels()
  }
  model.onchange = () => preflight()
  path.oninput = () => preflight(350)
  gpus.oninput = () => preflight(350)
  recheck.onclick = () => preflight()
  form.onsubmit = event => {
    event.preventDefault()
    if (!sheet.open || !checked || !canCreate() || checked.model !== picker.value() || checked.gpu_num !== gpus.valueAsNumber) return
    const body = { ...checked, objective: 'tpot', base_image: 'sglang:baseline', budget_minutes: $('budget').valueAsNumber,
      ...capture.payload() }
    invalidate()
    check.dataset.state = ''
    check.textContent = '再次提交前，请先核对最近任务并重新预检。'
    void submit(tasks, { method: 'POST', body: JSON.stringify(body) })
  }
  signal.addEventListener('abort', invalidate, { once: true })
}

export function mountTasks(panel, context) {
  const { request, settings, signal, openServer, openRun, isVisible } = context
  panel.innerHTML = html
  const $ = name => panel.querySelector(`#task-${name}`)
  const list = $('list')
  const history = $('history'), release = $('release'), more = $('more')
  let versions = [], archive
  const readOnly = () => Boolean(archive || settings().upgradeRequired)
  const canCreate = () => settings().configured && !readOnly()
  const review = $('review-sheet'), reportSheet = $('report-sheet'), cancel = $('cancel-dialog')
  const renderDial = setupDial($)
  setupCreate($, context, submit, canCreate)
  for (const button of panel.querySelectorAll('[data-dismiss]')) {
    button.onclick = () => button.closest('dialog').close()
  }
  const pages = historyPages(async path => {
    const data = await request(path)
    if (!Array.isArray(data.tasks) || data.tasks.some(row => !validId.test(row.task_id))) throw Error('任务列表格式无效。')
    return data
  }, 'tasks', 'task_id', row => working.has(row.status))
  const renderCaptures = mountCaptureHistory($('captures'))
  let rows = []
  let selected
  let current
  let reviewKey
  let pending = false
  let version = 0
  let timer

  function showTask(dialog) {
    dialog.querySelector('.task-identity').textContent = `${current.model} · ${selected}`
    dialog.showModal()
    const body = dialog.querySelector('.task-sheet-body')
    if (body) body.scrollTop = 0
  }
  function clearDetail() {
    current = reviewKey = null
    review.close()
    reportSheet.close()
    cancel.close()
    $('detail').hidden = $('dial').hidden = true
    $('empty').hidden = false
  }
  function message(text, error = false) {
    $('message').textContent = text
    $('message').dataset.error = String(error)
    $('message').hidden = !text
  }
  function access() {
    history.hidden = !settings().managed
    $('list-title').textContent = archive ? '历史任务' : '最近任务'
    $('offline').hidden = Boolean(settings().configured) || readOnly()
    $('new').hidden = !canCreate()
    $('readonly').hidden = !readOnly()
    $('readonly').textContent = archive ? `历史版本只读，无法新建、审批或取消任务。${archive.reason}`
      : settings().upgradeRequired ? '当前工作区仍使用旧版运行器，任务只读。请在「服务器环境」升级工作区后再操作。' : ''
  }
  history.onclick = async () => {
    history.disabled = release.disabled = true
    message('')
    try {
      const { releases } = await request('/history')
      if (signal.aborted) return
      if (!Array.isArray(releases) || releases.some(item => !/^[a-f0-9]{64}$/.test(item.release))) throw Error('历史版本列表格式无效。')
      versions = releases
      const options = versions.map(item => {
        const option = new Option(`历史版本 · ${item.release.slice(0, 12)}（只读）`, item.release)
        option.title = item.release
        return option
      })
      // Refreshing the catalog must never switch an open archive to the writable target.
      if (archive) {
        const match = versions.find(item => item.release === archive.release)
        if (match) archive = match
        else {
          const missing = new Option(`已不可用 · ${archive.release.slice(0, 12)}`, archive.release)
          missing.disabled = true
          options.push(missing)
        }
      }
      release.replaceChildren(new Option('当前工作区', ''), ...options)
      release.value = archive?.release || ''
      $('versions').hidden = false
      $('history-info').textContent = versions.length ? `共 ${versions.length} 个历史版本` : '暂无历史版本。'
      history.querySelector('span').textContent = '刷新历史版本'
      access()
    } catch (error) {
      if (!signal.aborted) message(`无法读取历史版本：${error.message}`, true)
    } finally {
      history.disabled = release.disabled = false
    }
  }
  release.onchange = () => {
    if (pending) {
      release.value = archive?.release || ''
      return
    }
    archive = versions.find(item => item.release === release.value)
    $('create-sheet').close()
    pages.reset()
    rows = []
    selected = undefined
    more.hidden = true
    clearDetail()
    $('empty').textContent = '正在读取任务…'
    list.scrollTop = 0
    message('')
    access()
    renderList()
    void load()
  }
  function renderList() {
    // The list is newest first. Keep buttons and keyboard focus during progress updates.
    if (list.children.length > rows.length || rows.some((row, i) => list.children[i] && list.children[i].value !== row.task_id)) {
      list.replaceChildren()
    }
    let busy = false
    rows.forEach((row, i) => {
      let button = list.children[i]
      if (!button) {
        button = document.createElement('button')
        button.className = 'run-button'
        button.value = row.task_id
        const time = document.createElement('time')
        time.textContent = formatDate(time, new Date(row.created_at * 1000), 'datetime')
        const badge = document.createElement('span')
        badge.className = 'studio-badge'
        button.append(element('strong', row.model, true), badge, document.createElement('span'), element('small', row.task_id, true), time)
        button.onclick = () => {
          if (selected === row.task_id || pending) return
          message('')
          void load(row.task_id)
        }
        list.append(button)
      }
      const active = row.task_id === selected
      button.setAttribute('aria-current', String(active))
      const data = active && current ? current : row
      if (data.status === 'queued' || data.status === 'running') busy = true
      if (button.dataset.status !== data.status) {
        button.dataset.status = data.status
        button.children[1].textContent = label(statuses, data.status)
      }
      const summary = stageProgress(data)
      if (button.dataset.summary !== summary) {
        button.dataset.summary = summary
        button.children[2].textContent = summary
      }
    })
    $('busy').hidden = !busy || Boolean(archive)
    $('count').textContent = `已加载 ${rows.length} 条`
  }
  function renderReview(task) {
    const options = !readOnly() && task.status === 'needs_human' ? task.options : null
    const key = options?.length && JSON.stringify([task.task_id, task.stage, task.reason, options])
    if (key === reviewKey) return
    reviewKey = key
    review.close()
    $('open-review').hidden = !key
    $('detail-title').textContent = key ? '人工审批' : '任务详情'
    $('note').value = ''
    if (!key) return
    $('review-reason').textContent = task.reason || ''
    $('decision').replaceChildren(new Option('请选择决定', ''), ...options.map(value =>
      new Option(label(decisions, value), value)))
  }
  function renderDetail(task) {
    current = task
    $('empty').hidden = true
    $('detail').hidden = false
    $('name').textContent = task.model
    $('id').textContent = task.task_id
    renderDial(task, !archive)
    const seconds = task.elapsed_seconds
    const facts = $('facts')
    facts.replaceChildren()
    function fact(name, value, original = false) {
      const item = document.createElement('div')
      item.append(element('dt', name), element('dd', value, original))
      facts.append(item)
    }
    fact('优化目标', task.objective.toUpperCase(), true)
    const permission = captureAuthorization(task)
    if (permission) fact('创建时自动补采', permission)
    renderCaptures(`${archive?.release || ''}/${task.task_id}`, task.capture_history)
    fact('已用时间', `${Math.floor(seconds / 3600)} 时 ${Math.floor(seconds / 60) % 60} 分 ${seconds % 60} 秒`)
    if (task.current_operator) fact('当前算子', task.current_operator, true)
    $('reason').hidden = !task.reason
    $('reason').textContent = task.reason || ''
    $('cancel').hidden = readOnly() || !working.has(task.status)
    if ($('cancel').hidden) cancel.close()
    $('run').hidden = !task.run_id
    $('run').title = task.run_id || ''
    renderReview(task)
    renderReport($, task)
    renderList()
  }
  async function load(id, mode = 'refresh') {
    if (pending || signal.aborted) return
    clearTimeout(timer)
    const ticket = ++version
    const stale = () => signal.aborted || ticket !== version
    const endpoint = archive ? `/history/${archive.release}${tasks}` : tasks
    $('refresh').disabled = more.disabled = true
    $('error').hidden = true
    try {
      if (!id) {
        const append = mode === 'more'
        const result = await pages.load(`${endpoint}?limit=100`, () => !stale(), append)
        if (stale()) return
        const previous = rows.length
        rows = result.items
        more.hidden = !result.hasMore
        if (append) {
          renderList()
          list.children[previous]?.scrollIntoView({ block: 'nearest' })
          return
        }
        id = rows.find(row => row.task_id === selected)?.task_id ?? rows[0]?.task_id
      }
      if (id !== selected || !id) {
        selected = id
        clearDetail()
        $('empty').textContent = id ? '正在读取任务详情…' : archive ? '此历史版本没有 API 任务。' : '暂无简化任务。实验页创建的实验不会列在这里。'
      }
      renderList()
      if (!id || (mode === 'poll' && current && !working.has(current.status))) return
      const task = await request(`${endpoint}/${id}`)
      if (stale()) return
      if (task.task_id !== id) throw Error('任务详情与选择不符，请刷新。')
      renderDetail(task)
      // Live task snapshots already carry all measurements. Read the final report once settled.
      if (!working.has(task.status)) {
        const report = await request(`${endpoint}/${id}/report`)
        if (stale()) return
        if (report.task_id !== id) throw Error('任务报告与选择不符，请刷新。')
        renderReport($, report)
      }
    } catch (error) {
      if (stale()) return
      $('error').textContent = error.message
      $('error').hidden = false
      if (id && current) $('report-error').textContent = error.message
      if (!current) $('empty').textContent = '未能读取任务，请刷新重试。'
    } finally {
      if (!stale()) {
        $('refresh').disabled = more.disabled = false
        if (!archive && rows.some(row => working.has(row.task_id === selected && current ? current.status : row.status))) {
          timer = setTimeout(() => { if (isVisible()) void load(null, 'poll') }, 10000)
        }
      }
    }
  }
  async function submit(path, options) {
    if (pending || signal.aborted || readOnly()) return
    pending = true
    // A modal would block AGH's approval controls while the request is pending.
    const dialog = panel.querySelector('dialog[open]')
    dialog?.close()
    ++version
    clearTimeout(timer)
    panel.inert = true
    message('正在等待操作回执…')
    try {
      const result = await request(path, options)
      if (signal.aborted) return
      if (!validId.test(result.task_id) || (path !== tasks && result.task_id !== selected)) throw Error('回执中的任务编号无效，请核对最近任务。')
      if (path === tasks) {
        selected = result.task_id
        clearDetail()
        $('empty').textContent = '正在读取任务详情…'
        list.scrollTop = 0
        message(`任务 ${selected} 已提交。`)
      } else {
        renderDetail(result)
        message(result.status === 'cancelled' ? '已取消任务，停止后续推进。' : '审批决定已提交。')
      }
    } catch (error) {
      if (signal.aborted) return
      message(error.message, true)
      const feedback = dialog?.querySelector('.dialog-error')
      if (feedback && isVisible() && !readOnly()) {
        feedback.textContent = error.message
        dialog.showModal()
      }
    } finally {
      pending = false
      panel.inert = false
      if (!signal.aborted) await load()
    }
  }
  $('open-report').onclick = () => showTask(reportSheet)
  $('open-review').onclick = () => {
    review.querySelector('.dialog-error').textContent = ''
    showTask(review)
  }
  $('review').onsubmit = event => {
    event.preventDefault()
    const decision = $('decision').value
    if (!review.open || readOnly() || current?.status !== 'needs_human' || !current.options?.includes(decision)) return
    const params = new URLSearchParams({ decision })
    const note = $('note').value.trim()
    if (note) params.set('note', note)
    const path = `${tasks}/${selected}/approve?${params}`
    if (path.length > 2048) {
      review.querySelector('.dialog-error').textContent = '审批备注编码后超出请求长度，请缩短备注。'
      return
    }
    void submit(path, { method: 'POST' })
  }
  $('cancel').onclick = () => showTask(cancel)
  $('confirm-cancel').onclick = () => {
    if (cancel.open && !readOnly() && working.has(current?.status)) void submit(`${tasks}/${selected}`, { method: 'DELETE' })
  }
  $('run').onclick = () => { if (current?.run_id) openRun(current.run_id, archive?.release) }
  if (settings().host && !settings().configured) {
    $('offline').querySelector('p').textContent = 'SSH 服务器已配置。可查看已有任务，启用 L3 后才能新建任务。'
    $('server').textContent = '查看深度优化状态'
    $('server').onclick = () => openRun()
  } else $('server').onclick = () => openServer()
  $('refresh').onclick = () => load()
  more.onclick = () => load(null, 'more')
  signal.addEventListener('abort', () => {
    clearTimeout(timer)
    panel.querySelector('dialog[open]')?.close()
  }, { once: true })
  return () => {
    access()
    if (!$('refresh').disabled) void load()
  }
}
