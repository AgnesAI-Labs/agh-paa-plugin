import { el, action, icon } from './canvas-ui.js'
import { formatNumber, raw } from './i18n.js'
import { channel, fan, glyphs, hues } from './lanes.js'
import { processor } from './processor.js'

export const state = { queued: '排队中', running: '执行中', succeeded: '已完成', failed: '失败', cancelled: '已取消' }
export const live = job => job?.status === 'queued' || job?.status === 'running'
export const flags = trial => trial.flags.join(' ') || 'SGLang 默认参数'
export const measured = trial => Number.isFinite(trial.throughput) && trial.throughput > 0
export const measuring = (job, trial) => job?.status === 'running' && trial.throughput === null && !trial.error
export const rate = trial => `${trial.throughput.toFixed(2)} tokens/s`

// Only preview groups that tuner.py has not reported yet. Recorded arguments and
// recommendations belong to the job, not the current selections in the drawer.
const baseline = { label: '默认基准', flags: [] }
const plans = {
  L1: [baseline,
    { label: '静态显存 75%', flags: ['--mem-fraction-static', '0.75'] },
    { label: '静态显存 85%', flags: ['--mem-fraction-static', '0.85'] },
    { label: '限制并发 8', flags: ['--max-running-requests', '8'] },
  ],
  L2: [baseline,
    { label: '关闭 CUDA Graph', flags: ['--disable-cuda-graph'] },
    { label: 'Triton 注意力', flags: ['--attention-backend', 'triton'] },
    { label: 'FlashInfer 注意力', flags: ['--attention-backend', 'flashinfer'] },
  ],
}
export function groups(job, level) {
  if (!job) return plans[level]
  return plans[job.level].map((candidate, i) => job.trials[i] ?? candidate)
}

export function delta(trial, base) {
  const gain = 100 * (trial.throughput / base.throughput - 1)
  return `${gain > 0 ? '+' : ''}${gain.toFixed(2)}%`
}

const precision = { minimumFractionDigits: 2, maximumFractionDigits: 2 }
const ticks = { maximumSignificantDigits: 5 }
const modelName = path => path.split('/').at(-1)
const fields = [['model', '本地模型'], ['gpu', '运行环境'], ['datasetId', '评测数据'], ['level', '调优策略']]

function showHardware(model, gpu, job, draft) {
  const path = job?.model || draft.model
  const card = job ? `GPU ${job.gpu}` : draft.gpu
  const label = path || draft.missing || '暂无模型'
  model.translate = !path
  model.textContent = modelName(label)
  model.title = label
  gpu.translate = !card
  gpu.textContent = gpu.title = card || draft.missing || '无空闲显卡'
}

function mountDock(dock, { configure, detail, toggle, readOnly }) {
  const strip = el(dock, 'section', null, 'tune-settings glass')
  const tabs = el(strip, 'div', null, 'tune-tabs')
  const current = action(tabs, '任务配置', () => toggle(false), 'tune-tab')
  const next = action(tabs, '下次配置', () => toggle(true), 'tune-tab')
  const title = el(tabs, 'strong', readOnly ? '任务配置' : '下次配置')
  const items = fields.map(([name], i) => {
    const button = el(strip, 'button', null, 'tune-setting')
    button.type = 'button'
    button.dataset.setting = name
    button.innerHTML = glyphs[i]
    const copy = el(button, 'span')
    const label = el(copy, 'small')
    const value = el(copy, 'strong')
    button.insertAdjacentHTML('beforeend', icon('right', 15))
    return { button, label, value, edit: () => configure(name) }
  })
  return (job, editing, draft) => {
    strip.hidden = readOnly && !job
    current.hidden = next.hidden = readOnly || !job
    title.hidden = !readOnly && !!job
    const actual = editing ? null : job
    current.setAttribute('aria-pressed', String(!!actual))
    next.setAttribute('aria-pressed', String(!actual))
    showHardware(items[0].value, items[1].value, actual, draft)
    const { datasetName, samples, level } = actual || draft
    const data = items[2].value
    if (datasetName) {
      const name = raw(datasetName)
      name.title = datasetName
      data.removeAttribute('title')
      data.replaceChildren(name, ' · ', samples ? `前 ${samples} 条` : '核对样本数')
    } else data.textContent = data.title = '模拟请求 · 256 → 64'
    const strategy = items[3].value
    strategy.textContent = strategy.title = level === 'L1' ? 'L1 · 显存与并发' : 'L2 · 图与注意力'
    items.forEach(({ button, label, edit }, i) => {
      button.onclick = actual ? detail : edit
      label.textContent = actual && i === 1 ? '任务显卡' : fields[i][1]
    })
  }
}

function mountLane(chart, i, inspect) {
  const row = action(chart, '', () => inspect(i), 'tune-lane')
  row.dataset.trial = i
  row.style.setProperty('--tint', hues[i])
  const name = el(row, 'span', null, 'tune-lane-name')
  el(name, 'small', i ? `候选 0${i}` : '基准')
  const label = el(name, 'b')
  const badge = el(name, 'em', i ? '推荐' : '保留默认')
  const track = el(row, 'span', null, 'tune-track')
  const result = el(row, 'span', null, 'tune-lane-rate')
  return (job, trial, base, max) => {
    const testing = measuring(job, trial), done = measured(trial)
    const winner = done && job?.best?.label === trial.label
    row.classList.toggle('testing', testing)
    row.classList.toggle('winner', winner)
    label.textContent = trial.label
    badge.hidden = !winner
    track.dataset.map = done || testing ? hues[i] : 'var(--control)'
    track.innerHTML = channel(i, done ? trial.throughput / max : 0, testing, winner)
    if (measured(base)) el(track, 'i').style.left = `${base.throughput / max * 100}%`
    result.replaceChildren()
    if (done) {
      el(result, 'strong', formatNumber(result, trial.throughput, precision))
      el(result, 'small', 'tokens/s')
      if (!i) el(result, 'em', '默认基准')
      else if (measured(base)) el(result, 'em', delta(trial, base), trial.throughput < base.throughput ? 'tune-error' : 'tune-ok')
    } else {
      const status = trial.error ? '失败' : testing ? '测量中' : !job || live(job) ? '待测' : '未测'
      el(result, 'b', status, trial.error ? 'tune-error' : '')
    }
    result.insertAdjacentHTML('beforeend', icon('right', 16))
  }
}

export const visibleJob = (selected, editing) => editing && !live(selected) ? null : selected

export function mountBench({ scene, dock }, handlers) {
  const updateDock = mountDock(dock, handlers)
  const bench = el(scene, 'section', null, 'tune-bench')
  bench.setAttribute('aria-label', '单卡吞吐量对比')
  bench.innerHTML = '<svg class="tune-fan" viewBox="0 0 1340 540" aria-hidden="true"></svg>'
  const wires = bench.firstElementChild
  const device = action(bench, '', handlers.readOnly ? handlers.detail : () => handlers.configure('gpu'), 'tune-device')
  device.dataset.config = ''
  device.dataset.map = '#5483c9'
  device.setAttribute('aria-label', handlers.readOnly ? '查看调优任务' : '配置下次调优')
  const chip = el(device, 'span', null, 'tune-chip')
  chip.innerHTML = processor(false)
  const caption = el(device, 'span', null, 'tune-caption')
  const gpu = el(caption, 'strong'), model = el(caption, 'small')
  const chart = el(bench, 'div', null, 'tune-lanes')
  const lanes = hues.map((_, i) => mountLane(chart, i, handlers.inspect))
  const ruler = el(chart, 'div', null, 'tune-ruler')
  ruler.setAttribute('aria-hidden', 'true')
  ruler.translate = false
  const outcome = el(bench, 'div', null, 'tune-outcome')
  const text = el(outcome, 'span')
  const command = el(outcome, 'code')
  const progress = el(outcome, 'progress')
  progress.setAttribute('aria-label', '已测组数')
  const stop = action(outcome, '取消调优', handlers.cancel, 'link', 'stop')
  const details = action(outcome, '任务详情', handlers.detail, 'link', 'arrow')
  const back = action(outcome, '返回任务', () => handlers.toggle(false), 'link', 'history')
  let previousJob, previousLevel
  return (selected, editing, draft) => {
    updateDock(selected, editing, draft)
    // Keep an in-flight run visible while its next configuration is being edited.
    const job = visibleJob(selected, editing)
    const active = live(job)
    showHardware(model, gpu, job, draft)
    stop.hidden = handlers.readOnly || !active
    details.hidden = !job || (active && !handlers.readOnly)
    back.hidden = !selected || !!job
    progress.hidden = !active
    command.hidden = !job?.best
    if (job?.best) {
      text.title = text.textContent = job.best.flags.length ? '推荐参数' : '建议保留默认参数'
      command.translate = !job.best.flags.length
      command.textContent = flags(job.best)
    } else if (active) {
      const count = job.trials.filter(t => measured(t) || t.error).length
      progress.max = 4
      progress.value = count
      text.title = text.textContent = `${state[job.status]} · 已测 ${count} / 4 组`
    } else {
      text.title = text.textContent = job ? job.reason || state[job.status] : draft.issue || '依次测量默认基准和三组候选，仅比较吞吐量。'
    }
    if (job === previousJob && draft.level === previousLevel) return
    previousJob = job
    previousLevel = draft.level
    const plan = groups(job, draft.level)
    const peak = Math.max(...plan.map(t => measured(t) ? t.throughput : 0))
    const step = peak >= 200 ? 200 : peak ? 4 * 10 ** Math.floor(Math.log10(peak / 4)) : 1
    const max = Math.ceil(peak / step) * step || 1
    chip.firstElementChild.classList.toggle('ocp-live', active)
    wires.innerHTML = plan.map((t, i) => fan(i, measuring(job, t), measured(t))).join('')
    lanes.forEach((draw, i) => draw(job, plan[i], plan[0], max))
    ruler.replaceChildren()
    if (peak) for (let i = 0; i <= 4; i++) el(ruler, 'span', formatNumber(ruler, max * i / 4, ticks))
    const symbol = outcome.querySelector(':scope > svg')
    symbol?.remove()
    outcome.insertAdjacentHTML('afterbegin', icon(active ? 'pulse' : job?.best ? 'code' : 'target', 18))
  }
}
