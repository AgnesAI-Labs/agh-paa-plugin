import { el } from './canvas-ui.js'
import { formatDate, raw } from './i18n.js'

const phases = {
  starting: '准备中', analysis: '分析性能热点与源码', lookup: '查阅公开知识库',
  capture_check: '核对补采条件', capture: '在本轮 GPU 上补采数据', capture_analysis: '分析补采结果',
  coding: '编写补丁', validating: '检查候选文件',
  approval: '等待补丁审批', measuring: '实测补丁效果', repair: '修复补丁', review: '复核候选',
  acceptance: '正式验证中',
  idle_timeout: '连续 10 分钟无进展，开发已停止', probe_timeout: 'GPU 实测超时，已确认停止',
  published: '已发布候选', rejected: '已拒绝补丁', held: '等待处理', expired: '已达时间上限',
  done: '自动推进结束', paused: '已暂停',
}
const active = new Set(['starting', 'analysis', 'lookup', 'capture_check', 'capture', 'capture_analysis',
  'coding', 'validating', 'approval', 'measuring', 'repair', 'review', 'published', 'acceptance'])
const files = ['plan.json', 'patch.py', 'functions.py']
const results = {
  coding: '编写补丁', validating: '静态校验中', invalid: '静态校验未通过', approval: '等待审批',
  rejected: '已拒绝', measuring: '实测中', failed: '实测失败', passed: '实测通过', unknown: '执行状态未知',
  timeout: 'GPU 实测超时，已确认停止',
}

export function automating(run) {
  return active.has(run.automation?.phase)
}

export function automationLabel({ phase, attempt, attempts, inflight, demand_inflight }) {
  if (phase === 'held' && demand_inflight) return '补采结果未知，不能续跑'
  if (phase === 'held' && inflight) return 'GPU 实测结果未知，不能重试'
  if ((phase === 'coding' || phase === 'repair') && attempt < attempts) return `${phases[phase]} · 第 ${attempt + 1} 版`
  return Object.hasOwn(phases, phase) ? phases[phase] : '状态待核对'
}

export function submissionLabel(attempt, limit) {
  const maximum = Number.isInteger(limit) && limit >= attempt ? ` / ${limit}` : ''
  return `已提交检查 ${attempt}${maximum} 次`
}

const developmentHint = '补丁提交并进入检查才计次，补采和未完成的草稿不计次。编写时连续 10 分钟无进展就停止。重复读取和日志输出不算进展。每次 GPU 开发实测最多 30 分钟。'

const captureChoices = {
  off: ['关闭自动补采', '不为补采额外占用 GPU，不影响常规测量。'],
  once: ['仅允许一次投影补采', '仅限单卡 SM120、Qwen3.5 BF16（隐藏维度 4096、中间维度 12288）。S2 批次归因覆盖率至少 95% 且解码投影热点达到初筛门槛时，自动使用本轮 GPU 回放原版，最多一次。'],
  on_demand: ['允许 AI 按需多次补采（推荐）', '保留符合条件的一次投影补采。单卡且 S2 的 NVTX 批次归因覆盖率至少 95% 时，AI 还可在预算内对前 100 个解码热点多次申请补采。优先离线分析原追踪；追踪缺失或申请独立回放时，使用本轮 GPU 回放原版的完整冻结负载，无需再次确认，可能增加耗时和费用。同一实际方式、同一行的结果会复用，连续两次全部复用则暂停开发。'],
}

export function mountCaptureChoice(select, hint) {
  for (const [value, [label]] of Object.entries(captureChoices)) select.add(new Option(label, value))
  function describe() {
    hint.textContent = captureChoices[select.value][1] + '补采授权与补丁审批相互独立。'
  }
  select.onchange = describe
  return {
    reset(disabled = false) {
      select.disabled = disabled
      select.value = 'once'
      describe()
    },
    payload() {
      return select.value === 'on_demand'
        ? { auto_capture: true, capture_policy: 'on_demand' }
        : { auto_capture: select.value === 'once' }
    },
  }
}

export function captureAuthorization(run) {
  const allowed = run.auto_capture ?? run.automation?.auto_capture
  if (allowed === true) return (run.capture_policy ?? run.automation?.capture_policy) === 'on_demand'
    ? '已授权（AI 按需多次）' : '已授权（最多一次）· 仅投影'
  if (allowed === false) return '未授权'
  return ''
}

export function captureSummary(run) {
  const permission = captureAuthorization(run)
  if (!permission || run.candidate_policy !== 'research_only') return ''
  const result = (run.auto_capture ?? run.automation?.auto_capture) === true && run.automation?.capture_result
  const outcome = result === 'available' ? ' · 投影补采证据可用' : result === 'not_applicable' ? ' · 投影补采本轮不适用' : ''
  return `创建时自动补采：${permission}${outcome}`
}

const captureStates = {
  checking: '核对中', replay: 'GPU 回放中', analysis: '分析中', completed: '已完成',
  reused: '全部复用', unknown: '结果未知', blocked: '已阻止',
}
const captureMode = mode => mode === 'latency' ? '离线分析' : 'GPU 回放'
const captureState = status => Object.hasOwn(captureStates, status) ? captureStates[status] : '待核对'

export function captureActivity(run) {
  const history = run.automation?.mode === 'autonomous' ? run.automation.capture_history : run.s3?.capture_history
  const last = history?.at(-1)
  if (!last) return ''
  const reuse = last.reused?.length ? `复用 ${last.reused.length} 行` : ''
  const mode = last.status !== 'replay' && last.actual_mode && captureMode(last.actual_mode)
  return [`按需补采 #${history.length}`, captureState(last.status), mode, reuse]
    .filter(Boolean).join(' · ')
}

const statSources = new WeakMap()
function renderStats(container, rows) {
  rows.forEach((row, i) => {
    const line = container.children[i] || el(container, 'p')
    const text = `S2 第 ${row.line} 行 · ${row.count} 次调用 · 批量 ${row.bs} · 总计 ${row.total_ms} ms\n` +
      `耗时（μs） 均值 ${row.mean_us} · P50 ${row.p50_us} · P95 ${row.p95_us} · 最大 ${row.max_us}\n` +
      `上下文长度（最小 / P50 / 最大） ${row.ctx_min} / ${row.ctx_p50} / ${row.ctx_max}`
    if (statSources.get(line) !== text) {
      statSources.set(line, text)
      line.replaceChildren(...text.split(/(\n)/))
    }
  })
  while (container.childElementCount > rows.length) container.lastChild.remove()
}

function captureRow(list, number, open) {
  const item = document.createElement('details')
  list.prepend(item)
  const heading = el(item, 'summary')
  const body = el(item, 'div')
  const modes = el(body, 'p', '', 'muted')
  const lines = el(body, 'p')
  const reason = raw('')
  el(body, 'p', '原因：', 'diagnostic').append(reason)
  const result = el(body, 'p', '', 'capture-outcome')
  const stats = el(body, 'div', '', 'capture-stats')
  item.open = open
  let rows
  item.ontoggle = () => { if (item.open) renderStats(stats, rows) }
  return {
    item,
    update(entry) {
      const { attempt, mode, actual_mode, status, collected, reused } = entry
      const version = attempt ? ` · 第 ${attempt} 版草稿` : ''
      heading.textContent = `请求 #${number}${version} · ${captureState(status)}`
      heading.classList.toggle('dev-reason', status === 'unknown' || status === 'blocked')
      modes.textContent = `申请：${mode === 'latency' ? '耗时分布' : '独立回放'}` +
        (actual_mode ? ` · 实际：${captureMode(actual_mode)}` : '')
      lines.textContent = `S2 热点行：${entry.lines.join('、')}`
      reason.textContent = entry.reason
      result.textContent = [collected?.length && `新增行：${collected.join('、')}`, reused?.length && `复用行：${reused.join('、')}`]
        .filter(Boolean).join(' · ')
      rows = entry.rows ?? []
      if (item.open) renderStats(stats, rows)
    },
  }
}

// Keep expanded receipts and keyboard focus while live progress is polled.
export function mountCaptureHistory(section) {
  const title = el(section, 'h3')
  el(section, 'p', '同一版草稿可多次请求，不扣开发次数。补采结果仅用于定位热点，不代表提速。', 'muted')
  const list = el(section, 'div')
  const records = []
  let owner
  return (id, history = []) => {
    if (owner !== id) {
      owner = id
      list.replaceChildren()
      records.length = 0
    }
    section.hidden = !history.length
    while (records.length > history.length) records.pop().item.remove()
    if (section.hidden) return
    title.textContent = `按需补采记录 · ${history.length} 次请求`
    // Receipts carry metrics only for newly collected lines. A latency
    // request may actually replay; never mix its samples with the S2 trace.
    const samples = { latency: new Map(), replay: new Map() }
    history.forEach((entry, i) => {
      const row = records[i] ??= captureRow(list, i + 1, i === history.length - 1)
      const mode = samples[entry.actual_mode]
      if (mode) {
        for (const sample of entry.rows ?? []) mode.set(sample.line, sample)
        if (entry.reused?.length) {
          const rows = entry.lines.map(line => mode.get(line)).filter(Boolean)
          return row.update({ ...entry, rows })
        }
      }
      row.update(entry)
    })
  }
}

function unavailable({ agent, managed, remote, ready, configured }) {
  if (!managed || !remote || !ready || !configured) return 'AGH 自主开发需要托管 SSH。请在「服务器环境」初始化工作区并启用 L3。'
  if (agent?.owner !== true) return '仅 AGH 所有者可使用 AGH 模型自主开发。'
  if (agent.engine !== 'agh' || !agent.ready) return '如需自主开发，请在「服务器环境」测试并保存 AGH 模型。'
  return ''
}

export function mountOptimization($, { settings, openWorkspace, openAgent }, changed) {
  const fields = $('optimization-fields'), options = $('autonomous-options')
  const capture = mountCaptureChoice($('create-auto-capture'), $('capture-hint'))
  const setup = $('optimization-setup')
  $('development-hint').textContent = developmentHint
  const attempts = $('attempts'), hours = $('hours'), consent = $('source-consent')
  const approval = $('patch-approval'), execution = $('execution-consent')
  const managedAgent = () => settings().agent?.engine === 'agh'
  const automatic = () => managedAgent() && approval.value === 'auto'
  const blocked = () => managedAgent() ? unavailable(settings()) : settings().remote
    ? 'OpenCode 在 SSH 模式下仅支持复核，不能自主开发新补丁。请在「服务器环境」启用托管 SSH 和 AGH 助手，或改用同机 Linux 上的 OpenCode。'
    : ''

  function clearConsent() {
    consent.checked = execution.checked = false
  }

  function syncApproval() {
    execution.parentElement.hidden = execution.disabled = !automatic()
  }

  function reset() {
    const config = settings()
    const reason = blocked()
    const agh = managedAgent()
    options.hidden = options.disabled = !agh || Boolean(reason)
    capture.reset(Boolean(reason))
    setup.hidden = !reason
    $('development-hint').hidden = Boolean(reason)
    const workspace = !config.remote || !config.managed || !config.ready
    setup.textContent = workspace ? '配置托管 SSH' : '配置 AGH 助手'
    setup.onclick = workspace ? openWorkspace : openAgent
    $('optimization-title').textContent = agh ? 'AGH 自主开发' : 'OpenCode 兼容模式'
    const note = $('optimization-note')
    note.classList.toggle('dev-reason', Boolean(reason))
    note.textContent = reason || (agh
      ? '按本轮实测热点查阅公开资料，编写新补丁，只与原版对比。补丁审批不替代正式验收。'
      : '同机 Linux 上的 OpenCode 可按本轮热点查阅公开资料，编写新补丁并与原版对比。开发时可能向模型服务发送框架源码。')
    attempts.value = attempts.defaultValue
    hours.value = hours.defaultValue
    approval.value = 'manual'
    clearConsent()
    const agent = config.agent
    $('optimization-model').textContent = agh && !reason ? `${agent.route} / ${agent.model}` : ''
    syncApproval()
  }

  function valid() {
    return !blocked() && (!managedAgent() || (consent.checked && attempts.validity.valid && hours.validity.valid &&
      (approval.value === 'manual' || (automatic() && execution.checked))))
  }

  fields.oninput = event => {
    if (event.target === attempts || event.target === hours) execution.checked = false
    if (event.target === approval) {
      clearConsent()
      syncApproval()
    }
    changed()
  }
  return {
    fields, reset, valid, clearConsent, blocked,
    payload() {
      if (!managedAgent()) return capture.payload()
      return {
        optimization: 'autonomous', ...capture.payload(),
        attempts: attempts.valueAsNumber, hours: hours.valueAsNumber,
        sourceConsent: 'yes', approval: approval.value,
        ...(automatic() && execution.checked ? { executionConsent: 'yes' } : {}),
      }
    },
  }
}

function filePreviews(container) {
  return files.map(name => {
    const box = document.createElement('details')
    box.translate = false
    const title = document.createElement('summary')
    title.textContent = name
    const code = document.createElement('pre')
    box.append(title, code)
    container.append(box)
    return { box, code, name }
  })
}

function historyRow(runId, { attempt, hasDrafts, digest }, request) {
  const row = document.createElement('article')
  const heading = document.createElement('strong'), detail = document.createElement('p')
  const metadata = document.createElement('p')
  detail.className = 'diagnostic'
  metadata.className = 'muted'
  row.append(heading, detail, metadata)
  if (digest) {
    const hash = document.createElement('p')
    hash.className = 'run-id'
    hash.textContent = `候选包 SHA-256：${digest}`
    row.append(hash)
  }
  if (hasDrafts) {
    const box = document.createElement('details'), title = document.createElement('summary')
    title.textContent = `查看第 ${attempt} 版代码`
    const content = document.createElement('div')
    box.append(title, content)
    row.append(box)
    box.ontoggle = async function load() {
      if (!box.open || !row.isConnected) return
      box.ontoggle = null
      content.textContent = '读取中…'
      try {
        const { drafts } = await request(`/agent/attempt/${encodeURIComponent(runId)}/${attempt}`)
        if (!row.isConnected) return
        content.replaceChildren()
        for (const { name, code } of filePreviews(content)) {
          code.textContent = drafts[name]
        }
      } catch (error) {
        content.textContent = `读取失败：${error.message}。收起后重新展开可重试。`
        box.ontoggle = load
      }
    }
  }
  return {
    row, runId, attempt, digest, hasDrafts,
    update({ status, detail: message, candidate, approvedAt }) {
      heading.textContent = `第 ${attempt} 版 · ${results[status]}`
      detail.textContent = message
      metadata.replaceChildren()
      if (candidate) metadata.append('候选 ', raw(candidate))
      if (approvedAt != null) {
        if (candidate) metadata.append(' · ')
        metadata.append('授权时间 ', formatDate(metadata, new Date(approvedAt * 1000), 'datetime'))
      }
    },
  }
}

export function mountAutomation($, { settings, signal, isVisible, notice, request }, post, refresh) {
  const panel = $('automation'), actions = $('patch-actions'), confirm = $('patch-reviewed')
  const approve = $('approve-patch'), reject = $('reject-patch')
  const previews = filePreviews($('patch-files'))
  const renderCaptures = mountCaptureHistory($('automation-captures'))
  const rows = []
  $('automation-rules').querySelector('p').textContent = developmentHint

  function renderHistory(runId, history = []) {
    $('attempt-history').hidden = !history.length
    while (rows.length > history.length) rows.pop().row.remove()
    history.forEach((entry, index) => {
      const item = rows[index]
      if (!item || item.runId !== runId || item.attempt !== entry.attempt || item.digest !== entry.digest || item.hasDrafts !== entry.hasDrafts) {
        const next = historyRow(runId, entry, request)
        if (item) item.row.replaceWith(next.row)
        else $('attempt-list').append(next.row)
        rows[index] = next
      }
      rows[index].update(entry)
    })
  }
  let current, pending, submitted

  function invalidate() {
    current = null
    confirm.checked = false
    actions.hidden = true
  }

  function clear() {
    invalidate()
    renderHistory(null)
    renderCaptures(null)
  }

  function render(run, fresh, readOnly) {
    const info = run.automation
    const autonomous = info?.mode === 'autonomous'
    panel.hidden = Boolean(run.task_managed) || (!autonomous && info?.mode !== 'reuse')
    if (panel.hidden) return clear()
    const automatic = info.approval === 'auto'
    renderHistory(run.run_id, autonomous ? info.history : [])
    renderCaptures(run.run_id, autonomous ? info.capture_history : [])
    const { phase, attempt, attempts, hours, hash, drafts, logs } = info
    const same = current?.runId === run.run_id && current.hash === hash
    if (!same || !fresh || phase !== 'approval') invalidate()
    $('automation-title').textContent = autonomous ? 'AGH 自主开发' : '复用已有候选（历史实验）'
    $('automation-phase').textContent = automationLabel(info)
    $('automation-phase').classList.toggle('dev-reason', ['idle_timeout', 'probe_timeout', 'held'].includes(phase))
    $('automation-rules').hidden = !autonomous
    const policy = automatic ? '自动审批（仅本次实验）' : '逐版人工审批'
    $('automation-budget').textContent = (autonomous ? `${submissionLabel(attempt, attempts)} · ${policy} · ` : '') + `自动推进上限 ${hours} 小时`
    $('automation-capture').textContent = captureSummary(run)
    $('automation-detail').textContent = info.detail || ''
    $('automation-log').hidden = !logs?.length
    $('automation-log').querySelector('pre').textContent = Array.isArray(logs) ? logs.join('\n') : logs || ''
    $('patch-hash').textContent = hash && !automatic ? `审批 SHA-256：${hash}` : ''
    let complete = true
    for (const { box, code, name } of previews) {
      const source = drafts?.[name]
      box.hidden = typeof source !== 'string' || !source.trim()
      if (box.hidden) complete = false
      if (code.textContent !== source) {
        code.textContent = box.hidden ? '' : source
        confirm.checked = false
        box.open = false
      }
    }
    const waiting = !readOnly && autonomous && !automatic && phase === 'approval'
    $('patch-title').hidden = !hash && !files.some(name => drafts?.[name])
    $('patch-title').textContent = attempt ? `第 ${attempt} 版 · ${readOnly ? '历史补丁' : waiting ? '当前待审批补丁' : '已提交补丁'}` : '未提交的草稿'
    $('patch-warning').hidden = !waiting
    const reason = !fresh ? '正在核对最新审批状态。'
      : settings().agent?.owner !== true ? '仅 AGH 所有者可审批补丁。'
      : unavailable(settings()) ? '当前配置不支持此实验，请恢复实验使用的 AGH 模型和服务器。'
      : !/^[a-f0-9]{64}$/.test(hash) ? '未收到有效的补丁摘要，无法审批。'
      : submitted?.runId === run.run_id && submitted.hash === hash ? '已提交决定，正在等待状态更新。' : ''
    $('patch-blocked').textContent = waiting ? reason || (!complete ? '未收到完整方案和代码，只能拒绝此版本。' : '') : ''
    if (!waiting || reason) return invalidate()
    current = { runId: run.run_id, hash, complete }
    actions.hidden = false
    confirm.parentElement.hidden = !complete
    buttons()
  }

  function buttons() {
    actions.disabled = Boolean(pending)
    approve.disabled = !current?.complete || !confirm.checked
  }

  async function decide(decision) {
    if (!current || pending || signal.aborted || !isVisible() || (decision === 'approve' && approve.disabled)) return
    const { runId, hash } = current
    pending = current
    buttons()
    try {
      const result = await post('/agent/decision', { runId, hash, decision })
      if (!result?.ok) throw Error('未收到有效审批回执，请刷新后核对。')
      submitted = { runId, hash }
      // The refreshed phase owns progress; a persistent “waiting” banner would
      // contradict a later timeout or lost receipt.
      if (current?.runId === runId && current.hash === hash) notice()
    } catch (error) {
      if (current?.runId === runId && current.hash === hash) notice(error.message, true)
    } finally {
      pending = null
      buttons()
      if (current?.runId === runId && current.hash === hash) {
        invalidate()
        refresh(runId)
      }
    }
  }

  confirm.onchange = buttons
  approve.onclick = () => decide('approve')
  reject.onclick = () => decide('reject')
  return { render, invalidate, clear }
}
