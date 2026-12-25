import { mountCanvas } from './canvas.js'
import { action, el, icon } from './canvas-ui.js'
import { captureActivity } from './automation-view.js'
import { spectrum } from './spectrum.js'

const tabs = {
  runs: ['任务', '实验任务'], stage: ['阶段', '实验进度'], automation: ['开发', '开发与复核'],
  baseline: ['基线', '基线与验收'], evidence: ['实测', '测量证据与交付'],
}

export function mountExperimentCanvas(root, context, $, { inspectStage, startStage, deliver }) {
  const canvas = mountCanvas(root, context, '深度优化')
  const { scene, dock, ops, drawer } = canvas
  const layout = root.querySelector('.layout')
  const sync = $('progress-status')
  const subtitle = canvas.heading.parentElement.querySelector('p')
  canvas.heading.parentElement.querySelector('.studio-badge').after(sync)
  const placeholder = $('placeholder'), create = $('new-run')
  const tabBar = el(drawer, 'div', null, 'experiment-tabs')
  tabBar.setAttribute('role', 'group')
  tabBar.setAttribute('aria-label', '实验详情')
  const buttons = {}
  for (const [key, [label]] of Object.entries(tabs)) {
    const button = action(tabBar, label, () => inspect(key), 'experiment-tab')
    button.dataset.experimentTab = key
    buttons[key] = button
  }
  drawer.append(layout)
  let entry, view, tab = 'runs'
  function inspect(key, code) {
    if (buttons[key].hidden) return
    if (key === 'stage') inspectStage(code)
    tab = layout.dataset.tab = key
    for (const [id, button] of Object.entries(buttons)) button.setAttribute('aria-pressed', String(id === key))
    const title = key === 'automation' ? view.automation : tabs[key][1]
    canvas.open(title)
  }

  const refresh = $('refresh'), remove = $('delete-run')
  refresh.className = 'btn'
  refresh.innerHTML = icon('refresh') + '刷新任务'
  ops.append(refresh)
  action(ops, '实验任务', () => inspect('runs'), 'btn', 'history').dataset.open = 'runs'
  remove.className = 'btn danger'
  ops.append(remove)
  create.className = 'btn primary'
  const body = el(scene, 'div', null, 'investigation')
  const renderDial = mountDial(body, inspect)
  placeholder.className = 'specimen glass'
  placeholder.querySelector('.empty-graphic').replaceWith(Object.assign(document.createElement('small'), { textContent: 'L3   /   SGLang' }))
  placeholder.dataset.map = 'var(--control)'
  body.append(placeholder)
  const card = el(body, 'section', null, 'specimen glass')
  card.dataset.map = 'var(--control)'
  const label = el(card, 'div', null, 'spec-label')
  const model = el(label, 'strong'), mode = el(label, 'span')
  model.translate = false
  const capture = el(label, 'span', null, 'capture-activity')
  const title = el(card, 'h2'), copy = el(card, 'p', null, 'diagnostic')
  const proof = el(card, 'div', null, 'proof')
  const controls = el(card, 'div', null, 'spec-controls')
  const report = action(controls, '查看验收报告', () => deliver('report'), 'btn', 'file')
  const patch = action(controls, '', () => deliver('patch'), 'btn primary', 'download')
  report.dataset.delivery = 'report'
  patch.dataset.delivery = 'patch'
  const review = action(controls, '', () => inspect(view.review), 'btn primary')
  const start = action(controls, '', startStage, 'btn')
  start.dataset.stageAction = ''
  const logs = action(controls, '', () => {
    inspect('automation')
    if (view.run.automation.logs?.length) $('automation-log').open = true
  }, 'link')
  logs.dataset.open = 'automation'
  const details = action(controls, '', () => inspect('stage'), 'link')
  details.dataset.open = 'stage'
  const nav = el(dock, 'nav', null, 'sequence glass')
  nav.setAttribute('aria-label', '实验进程')

  function renderStages(stages, status) {
    for (const [i, { code, name, current, complete, skipped }] of stages.entries()) {
      let row = nav.children[i]
      if (!row) {
        row = action(nav, '', () => inspect('stage', code), 'step')
        row.dataset.stage = code
        el(row, 'i')
        el(row, 'code', code)
        el(row, 'b')
      }
      const state = complete ? '完成' : current ? status : skipped ? '已跳过' : '未开始'
      row.className = 'step ' + (complete ? 'done' : current ? 'now' : skipped ? 'skipped' : '')
      row.setAttribute('aria-current', current ? 'step' : 'false')
      row.setAttribute('aria-label', `${code} ${name}，${state}`)
      row.title = `${code} ${name} · ${state} · 查看阶段详情`
      row.firstChild.innerHTML = complete ? icon('check', 13) : ''
      row.lastChild.textContent = name
    }
  }

  function renderSummary({ run, stage, badge, status, evidence, problem, automation, submissions, review: target, runtime, start: next, hasReport, patchLabel, hasEvidence }) {
    const agent = run.automation
    const delivery = run.delivery
    model.title = run.model
    model.textContent = run.model?.split('/').filter(Boolean).at(-1) || run.model
    const policy = agent?.approval === 'auto' ? '自动审批' : '逐版审批'
    const method = run.task_managed ? 'API 任务 · 只读' : agent?.mode === 'autonomous' ? `${automation} · ${policy}` : automation ||
      (run.candidate_policy === 'research_only' ? '自主研究' : run.s3?.development ? '候选开发' : run.control ? '自动推进' : '逐阶段确认')
    const gpus = Array.isArray(run.gpus) ? run.gpus.join(', ') : run.gpus
    mode.textContent = [gpus != null && gpus !== '' && `GPU ${gpus}`, method, submissions].filter(Boolean).join(' / ')
    const activity = stage?.code === 'S3' ? captureActivity(run) : ''
    capture.textContent = activity
    capture.hidden = !activity
    const closed = run.status === 'candidate_closed'
    const result = patchLabel ? (runtime ? '运行时补丁可下载' : 'SGLang 补丁可下载')
      : delivery?.status === 'awaiting_build' ? '报告完成，暂无匹配补丁'
      : delivery?.status === 'not_eligible' ? '验收未通过，本轮不交付' : badge
    const approval = agent?.attempt ? `第 ${agent.attempt} 版补丁待审批` : '补丁待审批'
    title.replaceChildren()
    if (stage) el(title, 'em', stage.code)
    title.append(closed ? result : target === 'automation' ? approval : target === 'baseline' ? '等待基线验收'
      : stage ? `${stage.name} · ${badge}` : status)
    const commit = delivery?.base_commit
    const delivered = patchLabel ? [commit && `适用 SGLang 提交 ${commit.slice(0, 9)}。`, runtime && '尚未完成独立源码复测。'].filter(Boolean).join('')
      : delivery?.reason || evidence.s6_quality?.verdict || evidence.s5_performance?.verdict
    const development = stage?.code === 'S3' && !agent && (run.s3?.development?.reason || run.s3?.reason)
    const measuring = run.status === 'running' && status !== badge
    const detail = closed ? delivered : target === 'baseline' ? '核对性能波动与 GSM8K 测量结果，再决定是否接受本轮基线。'
      : run.control === 'stopping' ? next?.detail : agent?.detail || development || run.reason ||
        (run.task_managed && '请在「API 任务」中审批或取消。') || (measuring && status) || next?.detail
    copy.title = copy.textContent = problem || detail || status
    copy.classList.toggle('problem', Boolean(problem))
    renderMeasurements(proof, evidence, hasEvidence, inspect)
    report.hidden = !hasReport
    patch.hidden = !patchLabel
    if (patchLabel) caption(patch, patchLabel, 'download')
    review.hidden = !target
    if (target) caption(review, target === 'baseline' ? '基线验收' : '核对补丁', 'arrow')
    start.hidden = !next
    if (next) {
      start.title = next.detail
      start.classList.toggle('primary', !target)
      caption(start, next.label, next.url === '/pause' ? 'pause' : next.setup ? 'adjust' : 'play')
    }
    logs.hidden = !automation
    if (automation) caption(logs, agent.mode === 'reuse' ? '复核记录' : '开发日志', 'code')
    const primary = !(target || next || hasReport || patchLabel)
    details.className = primary ? 'btn primary' : 'link'
    caption(details, primary && stage ? '查看当前阶段' : '实验详情', 'layers')
  }

  function render(data) {
    const { run, hasEvidence, problem } = data
    const config = context.settings()
    const agent = run?.automation
    const automation = run?.task_managed ? '' : agent?.mode === 'autonomous' ? 'AGH 自主开发' : agent?.mode === 'reuse' ? '复用已有候选（历史实验）' : ''
    const review = data.readOnly || run?.task_managed ? null : run?.required_action === 'accept_baseline' ? 'baseline'
      : automation && agent.phase === 'approval' ? 'automation' : null
    const stage = data.stages?.find(row => row.current) || (run?.status === 'candidate_closed' && data.stages?.find(row => row.code === 'S7' && row.complete))
    const prior = view
    view = { ...data, automation, review, stage }
    buttons.stage.hidden = buttons.baseline.hidden = !run
    buttons.automation.hidden = !automation
    buttons.evidence.hidden = !hasEvidence
    if (canvas.isOpen() && (buttons[tab].hidden || (tab === 'automation' && prior?.automation !== automation))) {
      inspect(!run ? 'runs' : buttons[tab].hidden ? 'stage' : tab)
    }
    const target = run ? ops : placeholder
    if (create.parentElement !== target) target.append(create)
    create.hidden = Boolean(data.archive)
    card.hidden = nav.hidden = !run
    sync.hidden = !run
    placeholder.hidden = Boolean(run)
    const host = config.host || (config.configured ? '本机环境' : '服务器环境')
    subtitle.translate = !config.host || !run || Boolean(data.archive)
    if (run) {
      renderSummary(view)
      renderStages(data.stages, data.status)
      renderDial(view)
      canvas.update(data.readOnly ? '只读' : problem ? '待核对' : data.badge, problem ? 'warn' : data.readOnly ? 'idle' : data.tone,
        [host, data.archive && `历史版本 ${data.archive.slice(0, 12)}`, run.run_id].filter(Boolean).join(' / '))
    } else {
      if (problem && (config.configured || data.archive)) {
        placeholder.querySelector('h2').textContent = '暂时无法读取实验任务'
        placeholder.querySelector('p').textContent = data.archive ? '历史版本未能读取，请刷新任务或返回当前工作区。' : '请检查连接并刷新任务列表，以免重复创建实验。'
      } else if (data.archive) {
        placeholder.querySelector('h2').textContent = '历史实验 · 只读'
        placeholder.querySelector('p').textContent = `版本 ${data.archive.slice(0, 12)}。请在实验任务中选择版本和记录。`
      }
      renderDial(view, data.archive ? { tone: 'idle', label: '历史版本只读' } : entry)
      const server = config.host ? `SSH · ${host} / ${config.configured ? 'L3 已启用' : '等待配置'}` : host
      canvas.update(problem ? '读取失败' : data.archive ? '只读' : entry.badge, problem ? 'warn' : data.archive ? 'idle' : entry.tone, server)
    }
  }
  return {
    render, inspect, start, close: canvas.close,
    entry(value) {
      entry = value
      if (value.action) create.insertAdjacentHTML('afterbegin', icon(value.glyph))
      if (!view?.run) render({ run: null })
    },
  }
}

function caption(button, label, glyph) {
  button.textContent = label
  button.insertAdjacentHTML('afterbegin', icon(glyph))
}

function renderMeasurements(proof, evidence, hasEvidence, inspect) {
  proof.replaceChildren()
  function row(name, value, tab, code, tone) {
    const button = action(proof, '', () => inspect(tab, code), 'proof-row')
    el(button, 'span', name)
    const reading = el(button, 'b', value, tone)
    button.insertAdjacentHTML('beforeend', icon('right', 14))
    return reading
  }
  const perf = evidence.s5_performance, stress = evidence.s5_stress?.arms, quality = evidence.s6_quality
  const p1 = perf?.metrics?.['P1:tpot_tokw']?.change_pct
  const diff = quality?.accuracy?.diff_pp
  const signed = n => (n > 0 ? '+' : '') + n.toFixed(2)
  const tone = n => n > 0 ? 'positive' : n < 0 ? 'negative' : ''
  if (Number.isFinite(p1) || stress || quality) {
    if (Number.isFinite(p1)) row('P1 · 每 token 耗时', signed(p1) + '%', 'evidence', null, tone(-p1))
    if (stress) {
      const seconds = value => Number.isFinite(value) ? value.toFixed(2) : '—'
      row('P2 · 端到端耗时', `${seconds(stress.O?.e2e_mean_s)} → ${seconds(stress.Q?.e2e_mean_s)} s`, 'evidence')
    }
    if (quality) row('GSM8K · 正确率', Number.isFinite(diff) ? signed(diff) + ' 个百分点' : quality.verdict || '—', 'evidence', null, tone(diff))
    else row('GSM8K · 正确率', perf?.verdict === '性能未通过' ? '已跳过' : '等待验收', 'stage', 'S6')
  } else {
    const smoke = evidence.s0_smoke?.requests
    const noise = evidence.baseline_performance?.noise_log_sd
    const rounds = Object.entries(evidence.baseline_quality?.rounds || {})
    row('S0 · 冻结协议', Number.isInteger(smoke) ? `${smoke} 条冒烟` : 'GSM8K · 1,319 题', 'stage', 'S0')
    row('S1 · 启动间波动', Number.isFinite(noise) ? (noise * 100).toFixed(3) + '%' : '尚无数据', 'baseline')
    const correct = rounds.map(([name, round]) => `${name} ${round?.correct ?? '—'}`).join(' / ')
    row('GSM8K · 正确题数', correct || '尚无数据', 'baseline').translate = !rounds.length
  }
  const links = el(proof, 'div', null, 'proof-links')
  action(links, '查看基线', () => inspect('baseline'), 'link', 'chart').dataset.open = 'baseline'
  if (hasEvidence) action(links, '实测证据', () => inspect('evidence'), 'link', 'layers').dataset.open = 'evidence'
}

// S3 returns up to five ranked classes. Keep the top three on the dial;
// the evidence tab retains each reported value, including smaller classes.
function slices(categories) {
  if (!Array.isArray(categories)) return []
  const parts = []
  let used = 0
  for (const row of categories) {
    const pct = row?.pct_gpu
    if (!Number.isFinite(pct) || pct <= 0 || pct > 100) continue
    if (used + pct > 100.01) return []
    parts.push({ name: row.name || '未分类', measured: Boolean(row.name), pct, mid: used + pct / 2, index: parts.length })
    used += pct
    if (parts.length === 3) break
  }
  if (used && 100 - used >= .005) parts.push({ name: '其余', pct: 100 - used, mid: (100 + used) / 2, index: 3 })
  return parts
}

function mountDial(body, inspect) {
  const art = el(body, 'div', null, 'experiment-analysis')
  const dial = el(art, 'div', null, 'dial')
  dial.dataset.map = 'var(--blue)'
  const graphic = el(dial, 'div', null, 'dial-graphic')
  const hub = action(dial, '', null, 'dial-hub')
  const title = el(hub, 'small'), value = el(hub, 'b'), subtitle = el(hub, 'span')
  const leaders = el(art, 'div', null, 'dial-leaders')
  const legend = el(art, 'div', null, 'dial-legend')
  const lookup = action(art, '查看 S3 热点', () => inspect('stage', 'S3'), 'link dial-lookup', 'target')
  const guide = el(art, 'p', 'S2 采集性能数据，S3 分析后显示 GPU 时间分布。', 'dial-lookup')
  let id, parts = [], sector = -1, live, chart, heading, main
  function draw() {
    const shares = parts.length ? [0, 0, 0] : []
    let selected
    for (const part of parts) {
      if (part.index < 3) shares[part.index] = part.pct
      part.button.setAttribute('aria-pressed', String(part.index === sector))
      if (part.index === sector) selected = part
    }
    // Progress polling shouldn't restart the sweep or rebuild the engraved paths.
    const key = `${shares}:${sector}:${live}`
    if (key !== chart) {
      graphic.innerHTML = spectrum(shares, sector, live)
      chart = key
    }
    title.translate = !selected?.measured
    title.textContent = selected?.name || heading
    value.textContent = selected ? selected.pct.toFixed(2) + '%' : main
    value.style.color = selected ? `var(--sector-${sector})` : ''
  }
  function choose(i) {
    sector = i === sector ? -1 : i
    draw()
  }
  graphic.onclick = event => {
    const target = event.target.closest('[data-sector]')
    if (target) choose(Number(target.dataset.sector))
  }
  return function render({ run, evidence, stage, badge, tone, problem }, entry) {
    const screen = evidence?.s3_screening
    const coverage = evidence?.profiling?.coverage_pct ?? screen?.coverage_pct
    const next = slices(screen?.categories)
    if (id !== run?.run_id || next.length !== parts.length ||
        next.some((p, i) => p.pct !== parts[i].pct || p.name !== parts[i].name || p.measured !== parts[i].measured)) {
      id = run?.run_id
      parts = next
      sector = -1
      legend.replaceChildren()
      legend.style.setProperty('--count', parts.length || 1)
      leaders.innerHTML = leadersFor(parts)
      for (const part of parts) {
        const button = part.button = action(legend, '', () => choose(part.index), 'dial-callout')
        button.dataset.hotspot = part.index
        button.translate = !part.measured
        button.title = part.name
        button.style.setProperty('--tint', `var(--sector-${part.index})`)
        button.style.setProperty('--label-y', part.y + 'px')
        button.classList.toggle('right', part.mid > 50)
        el(button, 'span', part.name)
        el(button, 'b', part.pct.toFixed(2) + '%')
      }
    }
    live = (run ? tone : entry.tone) === 'live' && !problem
    const count = screen?.kernel_count
    heading = screen ? (parts.length ? 'GPU 时间分布' : 'S3 热点分析') : run ? badge : '深度优化'
    main = screen ? (Number.isInteger(count) ? `${count} 个热点` : '查看热点')
      : run ? (stage ? `${stage.code} · ${stage.name}` : badge) : '等待实验'
    subtitle.textContent = Number.isFinite(coverage) ? `归因覆盖率 ${coverage.toFixed(2)}%` : parts.length ? '选择区段查看占比' : '尚无热点数据'
    hub.disabled = !run && !entry.action
    hub.onclick = run ? () => inspect('stage', screen ? 'S3' : stage?.code) : entry.action
    hub.title = run ? (screen ? '查看 S3 热点' : '查看阶段详情') : entry.label
    lookup.hidden = !screen
    guide.hidden = Boolean(screen)
    draw()
  }
}

// Anchor each callout to its own measured arc, including profiles dominated by a single category.
function leadersFor(parts) {
  if (!parts.length) return ''
  const left = parts.filter(p => p.mid <= 50).length
  let lines = ''
  parts.forEach((part, i) => {
    const right = i >= left
    const count = right ? parts.length - left : left
    const index = right ? parts.length - 1 - i : i
    const angle = part.mid * Math.PI / 50
    const x = Math.round(478 - 231 * Math.sin(angle)), y = Math.round(255 - 190 * Math.cos(angle))
    const top = right ? 84 : 123
    part.y = count === 1 ? Math.max(85, Math.min(y, 405)) : top + Math.round(index * 274 / (count - 1))
    const color = `var(--sector-${part.index})`
    lines += `<path d="M${right ? 770 : 164} ${part.y}H${right ? 735 : 216}L${x} ${y}" stroke="${color}"/><circle cx="${x}" cy="${y}" r="4" fill="${color}"/>`
  })
  return `<svg viewBox="0 0 900 540" fill="none" aria-hidden="true">${lines}</svg>`
}
