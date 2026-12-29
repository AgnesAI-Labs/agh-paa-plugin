import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const harness = createRequire(new URL('../../../agnes-harness/package.json', import.meta.url))
const web = createRequire(new URL('../../../agnes-harness/packages/web-client/package.json', import.meta.url))
const { chromium, expect } = harness('@playwright/test')
const original = new URL('../engine/api/console/', import.meta.url)
const api = '/v1/paa/runs'
const small = 'Qwen/Qwen3.5-9B'
const large = 'Qwen/Qwen3.8-27B-NVFP4-RadixArk'
const manual = '/models/.cache/实验 权重+1@v2/'
const stalePath = '/models/previous'
const pinnedAgent = { engine: 'agh', owner: true, ready: true, route: 'route-a', model: 'model-a' }
const builtin = { id: '411884fa11679ddb90848820a469c78a73c82b8eb8a401559ca31f6a6df748b7',
  name: 'GSM8K-1319', builtin: true, count: 1319, bytes: 800000 }
const publicKnowledge = {
  source: 'lxe-inference-optimization', license: 'CC0-1.0',
  items: [
    { id: 'lxe:example', title: '注意力内核', summary: '检查 <prefill> 阶段耗时', category: 'Attention' },
    { id: 'lxe:other', title: '量化矩阵乘法', summary: '验证精度变化', category: 'GEMM' },
  ],
}
const patch = Buffer.from('diff --git a/算子.py b/算子.py\n')

async function browserHost(initialLanguage = 'zh-CN') {
  const { outputFiles } = await build({
    bundle: true, write: false, platform: 'browser', format: 'iife',
    alias: { react: web.resolve('react'), 'react-dom/client': web.resolve('react-dom/client') },
    stdin: {
      resolveDir: import.meta.dirname,
      contents: `
        import React from 'react'
        import { createRoot } from 'react-dom/client'
        import { apply } from '../client/index.js'
        const entries = new Map()
        const store = value => ({ getSnapshot: () => value, subscribe: () => () => {} })
        let language = ${JSON.stringify(initialLanguage)}
        const listeners = new Set()
        window.setPaaLanguage = next => {
          language = next
          listeners.forEach(listener => listener())
        }
        const scheme = matchMedia('(prefers-color-scheme: dark)')
        const theme = {
          getSnapshot: () => scheme.matches ? 'dark' : 'light',
          subscribe(listener) {
            scheme.addEventListener('change', listener)
            return () => scheme.removeEventListener('change', listener)
          },
        }
        apply({
          theme, availability: store({ lifetime: 'profile', availability: 'active' }),
          locale: { register: () => () => {}, getSnapshot: () => language,
            subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener) } },
          effect: setup => setup(),
          homeEntries: { register(entry) { entries.set(entry.id, entry); return () => entries.delete(entry.id) } },
          profile: { services: { query: window.queryPaa, effect: window.executePaa, readOperation: window.readPaa } }
        })
        const { component } = entries.get('paa-workbench')
        createRoot(document.getElementById('root')).render(React.createElement(component, { context: { t: key => key } }))
      `,
    },
  })
  return outputFiles[0].text
}

function run(run_id, stage, fields) {
  return {
    run_id, model: small, managed: true, status: 'running', next_stage: `S${stage}`,
    completed_stages: Array.from({ length: stage }, (_, i) => `S${i}`), ...fields,
  }
}

// One isolated experiment history per UI. The first progress read advances past the list snapshot.
function experiments() {
  const comparison = run('05', 5, { control: 'pause', s5: { worker_step: 'ab', planned_sessions: 8, completed_sessions: 2 } })
  const runs = [
    comparison,
    run('04', 5, { status: 'needs_human', required_action: 'review_api_s5' }),
    run('03', 3, { control: 'pause', candidate_policy: 'research_only', auto_capture: false, s3: { development: {
      status: 'running', step: 'repair', attempt: 2, max_attempts: 3, files: ['<kernel>.py'],
    } } }),
    run('02', 1, { status: 'needs_human', required_action: 'accept_baseline' }),
    run('01', 8, { status: 'candidate_closed', next_stage: null,
      s3: { development: { step: 'port', status: 'ready' } },
      delivery: { kind: 'runtime_patch', status: 'patch_ready', base_commit: 'abc123', knowledge_draft: true } }),
  ]
  const evidence = {
    '01': { s7_report: true, s3_screening: { kernel_count: 8, knowledge_hits: 99,
      categories: [{ name: 'GEMM', pct_gpu: 38.62 }, { name: 'Attention', pct_gpu: 27.51 }, { name: 'RMSNorm', pct_gpu: 13.04 }],
      supplemental: { facts: [{ title: '私有记录' }] } },
      s5_performance: { verdict: '性能通过', metrics: { 'P1:tpot_tokw': { change_pct: -11.82 } } },
      s5_stress: { arms: { O: { e2e_mean_s: 8.14 }, Q: { e2e_mean_s: 7.54 } } },
      s6_quality: { accuracy: { diff_pp: 0.08 } },
    },
    '02': { baseline_performance: { aa_sha256: 'a'.repeat(64), phases: { P1: { errors: 0, mean_tpot_tokw_s: 0.012 } } } },
    '03': { s3_screening: { kernel_count: 7, categories: [], supplemental: {
      facts: [{ title: '私有记录' }],
      network: [
        { title: '<b>矩阵乘法</b>', url: 'https://example.invalid/detail', summary: '不展示摘要' },
        { id: 'lxe:attention' }, { title: '算子融合' }, { title: '第四条参考' },
      ],
    } } },
  }
  const writes = [], keys = []
  const preflights = []
  const stale = Promise.withResolvers()
  function read(path) {
    if (path === '/settings') return { configured: true, mode: 'inherit', remote: false, revision: 'a'.repeat(64) }
    if (path === api) return { runs }
    if (path === '/v1/models') return { models: [
      { id: small, quant: 'INT8' }, { id: small, display_name: '9B', quant: 'BF16' },
      { id: 'unrelated', quant: 'BF16' }, { id: large, display_name: '27B', quant: 'NVFP4' },
    ] }
    if (path.startsWith(`${api}/preflight?`)) {
      preflights.push(path)
      const model = new URL(path, 'http://localhost').searchParams.get('model')
      if (model === stalePath) return stale.promise
      if (model.startsWith('/')) return { ready: true, quant: 'FP16', shards: 6 }
      return { ready: true, development_enabled: true }
    }
    if (path === `${api}/01/s7/report`) return '# S7 验收报告\n<未解释为 HTML>'
    if (path === `${api}/01/s7/patch`) return { filename: 'runtime.patch', base64: patch.toString('base64') }
    const [id, suffix] = path.slice(api.length + 1).split('/')
    const selected = runs.find(row => row.run_id === id)
    assert.ok(selected, path)
    if (suffix === 'report') return { run_id: id, evidence: evidence[id] ?? {} }
    assert.ok(!suffix || suffix === 'stream', path)
    if (selected === comparison) Object.assign(selected.s5, { current_session: 'Q2', completed_sessions: 3 })
    return selected
  }
  function execute({ method, path, body, key }) {
    writes.push({ method, path, body })
    if (path === `${api}/05/pause`) Object.assign(comparison, { status: 'paused', control: 'resume' })
    if (path === `${api}/05/resume`) Object.assign(comparison, { status: 'running', control: 'pause' })
    if (path === api) {
      keys.push(key)
      if (keys.length % 3) return { status: 503, data: { detail: `重试 ${keys.length}` } }
      const created = run(keys.length === 3 ? '00' : '06', 0, { model: body.model, status: 'queued',
        candidate_policy: 'research_only', auto_capture: body.auto_capture, capture_policy: body.capture_policy })
      runs.push(created)
      return { status: 201, data: created }
    }
    return { status: 200, data: { status: comparison.status } }
  }
  return { read, execute, writes, keys, preflights, stale }
}

async function openConsole(page, host, fixture) {
  // Intercept the entire origin, including the original static files. No live PAA or GPU calls.
  await page.route('**/*', async route => {
    const request = route.request()
    const { pathname, search } = new URL(request.url())
    if (host) return pathname === '/console/'
      ? route.fulfill({ contentType: 'text/html', body: '<!doctype html><meta charset="utf-8"><div id="root" style="height:100vh"></div>' })
      : route.abort()
    if (pathname.startsWith('/console/')) {
      const asset = pathname.slice('/console/'.length) || 'index.html'
      return route.fulfill({ path: fileURLToPath(new URL(asset, original)) })
    }
    if (!pathname.startsWith('/v1/')) return route.abort()
    const path = pathname + search
    if (request.method() !== 'GET') {
      const { status, data } = fixture.execute({ method: request.method(), path, body: request.postDataJSON(), key: request.headers()['idempotency-key'] })
      return route.fulfill({ status, json: data })
    }
    const data = await fixture.read(path)
    if (path.endsWith('/stream')) return route.fulfill({ contentType: 'text/event-stream', body: `retry: 60000\ndata: ${JSON.stringify(data)}\n\n` })
    if (path.endsWith('/s7/patch')) return route.fulfill({ headers: { 'content-disposition': `attachment; filename=${data.filename}` }, body: patch })
    return route.fulfill({ json: data })
  })
  await page.goto('http://localhost/console/')
  if (!host) return
  await page.exposeFunction('queryPaa', async (name, { path, revision }) => {
    assert.equal(name, 'paa.console.read')
    if (path === '/runtime/info') return fixture.runtimeInfo?.() ?? { status: 200, data: {
      state: 'ready', python: '3.12.16', platform: 'darwin-arm64', version: 'runtime-v1', bytes: 21251247,
    } }
    if (fixture.query) return fixture.query(path, revision)
    return { status: 200, data: await fixture.read(path) }
  })
  const pending = new Map()
  await page.exposeFunction('readPaa', (name, id) => {
    assert.equal(name, 'paa.console.execute')
    assert.ok(pending.has(id))
    return { state: 'approval-required', approvalStatus: fixture.approvalStatus ?? 'allowed' }
  })
  await page.exposeFunction('executePaa', (name, input, { operationId }) => {
    assert.equal(name, 'paa.console.execute')
    assert.ok(operationId)
    if ((input.path === api && !fixture.keys.length) || input.path === fixture.approvalPath) {
      if (!pending.has(operationId)) {
        pending.set(operationId, input)
        return { state: 'approval-required' }
      }
      assert.deepEqual(input, pending.get(operationId))
      pending.delete(operationId)
    }
    return { state: 'completed', output: fixture.execute(input) }
  })
  await page.addScriptTag({ content: host })
}

async function checkManualDirectory(page, fixture, prefix, capture) {
  const path = page.locator(`#${prefix}-model-path`)
  const gpus = page.locator(`#${prefix}-gpus`)
  const submit = page.getByRole('button', { name: '提交任务', exact: true })
  const message = page.locator(prefix === 'create' ? '#model-check' : '#task-check')
  await expect(path).toBeVisible()
  const before = fixture.preflights.length
  for (const value of ['/', 'Qwen', 'C:\\models']) {
    await path.fill(value)
    await expect(message).toContainText('以 / 开头')
    await expect(submit).toBeDisabled()
  }
  assert.equal(fixture.preflights.length, before)
  await gpus.fill('2')
  await path.fill(stalePath)
  await expect.poll(() => fixture.preflights.at(-1)).toBe(`${api}/preflight?model=${encodeURIComponent(stalePath)}&gpu_num=2`)
  await path.fill(manual)
  await expect(submit).toBeDisabled()
  await expect(message).toContainText('模型精度 FP16，共 6 个权重文件')
  assert.equal(fixture.preflights.at(-1), `${api}/preflight?model=${encodeURIComponent(manual)}&gpu_num=2`)
  fixture.stale.resolve({ ready: false, reason: '旧目录不可用' })
  await capture(`${prefix}-manual`)
  await expect(submit).toBeEnabled()
}

function setupStudio(page) {
  const root = page.locator('#setup .setup-view')
  const dismiss = root.locator('[data-close-setup]')
  const step = name => root.locator(`[data-jump="${name}"]`)
  const tab = name => root.locator(`[data-tab="${name}"]`).click()
  const controls = { python: '[data-open=python]', assistant: '[data-ai-toggle]', manage: '[data-manage]' }
  async function close() {
    if (await root.locator('.setup-sheet:not([inert])').count()) await dismiss.click()
    await expect(dismiss).toBeHidden()
  }
  async function open(name) {
    await expect(root).toBeVisible()
    // The drawer makes the canvas inert on narrow screens.
    await close()
    await (controls[name] ? root.locator(controls[name]) : step(name)).click()
    await expect(dismiss).toBeVisible()
  }
  const report = root.locator('[data-pane=report]')
  return {
    root, step, tab, open, close, dismiss, report,
    heading: root.locator('#setup-heading'),
    inspect: root.locator('form [type=submit]'),
    edit: report.locator('[data-open=login]'),
    next: report.locator('[data-open=workspace]'),
    install: root.locator('[data-install]'),
  }
}

async function switchTheme(page, module, colorScheme) {
  const canvas = page.locator(`#${module} .studio-main`)
  const background = () => canvas.evaluate(el => getComputedStyle(el).backgroundImage)
  const before = await background()
  await page.emulateMedia({ colorScheme })
  await expect.poll(background).not.toBe(before)
  await expect(page.locator(`[data-theme="${colorScheme}"]`).first()).toBeVisible()
}

async function selectRun(page, id) {
  await page.locator('#experiments [data-open="runs"]').click()
  await page.locator(`#runs [data-run-id="${id}"]`).click()
}

async function exercise(page, host) {
  const fixture = experiments()
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.setDefaultTimeout(6000)
  await openConsole(page, host, fixture)
  const button = name => page.getByRole('button', { name, exact: true })
  const select = id => host ? selectRun(page, id) : page.locator(`#runs [data-run-id="${id}"]`).click()
  const notice = page.locator('#notice')
  const capture = async name => {
    if (!host) return
    const dimensions = await page.locator('[aria-label="推理优化工作台"]').first().evaluate(el => [el.scrollWidth, el.clientWidth])
    assert.ok(dimensions[0] <= dimensions[1], `horizontal overflow: ${dimensions}`)
    if (process.env.PAA_SCREENSHOTS) await page.screenshot({ path: `${process.env.PAA_SCREENSHOTS}/${name}.png` })
  }
  await expect(page.locator('#run-status')).toHaveText('第 4/8 次测试中（补丁版）· 已完成 3 次', { timeout: 8000 })
  await capture('progress')
  if (host) {
    const controls = page.locator('#experiments .studio-tools')
    const scale = controls.locator('.studio-zoom')
    await expect(scale).toHaveText(/^\d+%$/)
    const fit = await scale.textContent()
    await controls.getByRole('button', { name: '放大' }).click()
    await expect(scale).not.toHaveText(fit)
    await switchTheme(page, 'experiments', 'dark')
    await expect(scale).not.toHaveText(fit)
    await controls.getByRole('button', { name: '适应画布' }).click()
    await expect(scale).toHaveText(fit)
    await capture('deep-dark')
    await switchTheme(page, 'experiments', 'light')
  }
  await button('暂停').click()
  await expect(notice).toHaveText('任务已暂停。')
  await button('继续运行').click()
  await expect(notice).toHaveText('已提交续跑请求。')

  await select('04')
  page.once('dialog', dialog => dialog.accept('太短'))
  const register = host ? page.locator('#start-stage') : button('核对并登记 S5')
  await expect(register).toHaveText('核对并登记 S5')
  await register.click()
  await expect(notice).toContainText('至少 10 个字符')
  assert.equal(fixture.writes.length, 2)
  page.once('dialog', dialog => dialog.accept('  目标算子耗时下降，机制核对通过。  '))
  await register.click()
  await expect(notice).toHaveText('S5 已登记。')

  await select('03')
  await expect(page.locator('#stage-detail')).toContainText(host ? '修复候选代码 · 第 2 版' : '修复候选代码 · 第 2/3 轮')
  if (host) await expect(page.locator('#stage-detail')).toContainText('已提交检查 1 / 3 次')
  await expect(page.locator('#stage-detail').getByText('已生成 <kernel>.py')).toBeVisible()
  const stage = page.locator('#stage-detail')
  const evidence = page.locator('#evidence-items')
  await expect(stage).toContainText('AI 自主研究')
  if (host) await expect(stage).toContainText('创建时自动补采：未授权')
  await expect(stage).toContainText('筛查 7 个热点')
  await expect(stage).toContainText('外部参考 4 条 · <b>矩阵乘法</b>、lxe:attention、算子融合')
  await expect(stage.locator('b, a')).toHaveCount(0)
  await expect(evidence).toContainText('S3 外部参考4 条')
  await expect(evidence).not.toContainText('矩阵乘法')
  await expect(page.locator('#detail')).not.toContainText(/私有记录|example\.invalid|第四条参考|不展示摘要/)
  await capture('s3-public')
  await expect(button('删除任务')).toBeDisabled()
  await page.locator('#stages [data-code="S2"]').click()
  await expect(page.locator('#start-stage')).toBeHidden()
  await select('02')
  if (host) await page.locator('[data-experiment-tab="baseline"]').click()
  await expect(page.getByText('12.00 ms', { exact: true }).first()).toBeVisible()
  await capture('baseline')
  await page.getByRole('radio', { name: '接受基线' }).check()
  await page.locator('#criteria').fill('  接受 P1 作为对照  ')
  await button('提交决定').click()
  await expect(notice).toHaveText('验收决定已提交。')

  await select('01')
  if (host) await page.locator('[data-experiment-tab="evidence"]').click()
  await expect(page.locator('#s7-report-link')).toBeVisible()
  if (host) {
    await page.locator('#experiments .studio-close').click()
    const ring = page.locator('#experiments .studio-scene')
    await expect(ring).toContainText('GEMM')
    await expect(ring).not.toContainText(/私有记录|99 项/)
    await expect(ring).toContainText('-11.82%')
    await expect(ring).toContainText('8.14 → 7.54 s')
    await expect(ring).toContainText('+0.08 个百分点')
    await expect(ring).toContainText('20.83%')
    await page.setViewportSize({ width: 1440, height: 900 })
    await capture('delivery-light')
    await switchTheme(page, 'experiments', 'dark')
    await capture('delivery-dark')
    await ring.locator('[data-hotspot="1"]').click()
    await expect(ring.locator('.dial-hub')).toContainText('Attention')
    await expect(ring.locator('.dial-hub')).toContainText('27.51%')
    await page.locator('#experiments [data-stage="S3"]').click()
  }
  else await page.locator('#stages [data-code="S3"]').click()
  await expect(stage).toContainText('筛查 8 个热点')
  await expect(evidence).toContainText('S3 热点占比 · GEMM')
  await expect(stage).not.toContainText(/外部参考|私有记录|99 项/)
  await expect(evidence).not.toContainText(/外部参考|私有记录|99 项/)
  if (host) await expect(page.locator('#detail')).not.toContainText('知识库')
  if (host) {
    await page.locator('[data-experiment-tab="evidence"]').click()
    await page.locator('#s7-report-link').click()
    await expect(page.getByRole('dialog')).toContainText('<未解释为 HTML>')
    const [report] = await Promise.all([page.waitForEvent('download'), button('下载报告').click()])
    assert.equal(report.suggestedFilename(), '01-S7.md')
    assert.equal(await readFile(await report.path(), 'utf8'), fixture.read(`${api}/01/s7/report`))
    await button('关闭报告').click()
  }
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#s7-patch-link').click()])
  assert.equal(download.suggestedFilename(), 'runtime.patch')
  assert.deepEqual(await readFile(await download.path()), patch)
  await select('03')
  await expect(page.locator('#s7-patch-link')).toBeHidden()

  const read = fixture.read
  let developmentEnabled = false
  fixture.read = path => path.startsWith(`${api}/preflight?`) ? { ready: true, development_enabled: developmentEnabled } : read(path)
  await page.locator('#new-run').click()
  await expect(page.locator('#create-model option')).toHaveText(['9B · BF16', '27B · NVFP4', '手动填写服务器模型目录'])
  await page.locator('#create-model').selectOption(':path')
  await expect(page.locator('#create-model-path')).toBeVisible()
  await page.locator('#create-model').selectOption(large)
  await expect(page.locator('#create-model-path')).toBeDisabled()
  const gpus = page.locator('#create-gpus')
  await gpus.fill('0')
  await expect(button('提交任务')).toBeDisabled()
  await gpus.fill('2')
  await expect(page.locator('#model-check')).toContainText('无法运行 AI 自主开发')
  const autoCapture = page.locator('#create-auto-capture')
  if (host) await expect(autoCapture).toHaveValue('once')
  else await expect(autoCapture).toBeChecked()
  developmentEnabled = true
  await button('重新检查').click()
  await expect(button('提交任务')).toBeEnabled()
  await capture('create')
  if (host) {
    await expect(page.locator('#capture-hint')).toContainText('单卡 SM120')
    // Upstream's checked box now grants multi-capture. Match it explicitly.
    await autoCapture.selectOption('on_demand')
    await expect(page.locator('#capture-hint')).toContainText('完整冻结负载')
  }
  assert.deepEqual(fixture.keys, [])
  for (const attempt of [1, 2, 3]) {
    if (attempt === 3) {
      if (host) await autoCapture.selectOption('off')
      else await autoCapture.uncheck()
    }
    await button('提交任务').click()
    if (host && attempt === 1) {
      await expect(notice).toContainText('允许一次')
      await expect(page.locator('#create-dialog')).toBeHidden()
    }
    if (attempt < 3) {
      await expect(page.locator('#create-error')).toHaveText(`重试 ${attempt}`)
      if (host) await expect(autoCapture).toHaveValue('on_demand')
      else await expect(autoCapture).toBeChecked()
      assert.deepEqual(fixture.writes.at(-1).body, { model: large, gpu_num: 2, objective: 'tpot', auto_capture: true, capture_policy: 'on_demand' })
    }
  }
  await expect(page.locator('#run-id')).toHaveText('00')
  const [first, retry, changed] = fixture.keys
  assert.ok(first && changed)
  assert.equal(first, retry)
  assert.notEqual(first, changed)
  assert.deepEqual(fixture.writes.at(-1).body, { model: large, gpu_num: 2, objective: 'tpot', auto_capture: false })
  if (host) await expect(page.locator('#run-policy')).toContainText('创建时自动补采：未授权')

  for (const models of [[], null]) {
    fixture.read = path => path === '/v1/models' ? { models } : read(path)
    await page.locator('#new-run').click()
    await expect(page.locator('#create-model')).toHaveValue(':path')
    await expect(page.locator('#create-model-path')).toBeEditable()
    if (models) await page.locator('#cancel-create').click()
  }
  await expect(page.locator('#create-model option')).toContainText('预置列表不可用')
  if (host) {
    await expect(autoCapture).toHaveValue('once')
    await autoCapture.selectOption('on_demand')
  } else await autoCapture.check()
  await checkManualDirectory(page, fixture, 'create', capture)
  for (const attempt of [4, 5]) {
    await button('提交任务').click()
    await expect(page.locator('#create-error')).toHaveText(`重试 ${attempt}`)
    await expect(page.locator('#create-model-path')).toHaveValue(manual)
    assert.deepEqual(fixture.writes.at(-1).body, { model: manual, gpu_num: 2, objective: 'tpot', auto_capture: true, capture_policy: 'on_demand' })
  }
  const changedDirectory = '/mnt/new model'
  await page.locator('#create-model-path').fill(changedDirectory)
  await expect(button('提交任务')).toBeDisabled()
  await button('提交任务').click()
  await expect(page.locator('#run-id')).toHaveText('06')
  assert.equal(fixture.keys[3], fixture.keys[4])
  assert.notEqual(fixture.keys[3], fixture.keys[5])
  assert.deepEqual(fixture.writes.at(-1).body, { model: changedDirectory, gpu_num: 2, objective: 'tpot', auto_capture: true, capture_policy: 'on_demand' })
  assert.deepEqual(errors, [])
  return fixture.writes
}

async function switchLanguage(page, language) {
  await page.evaluate(next => window.setPaaLanguage(next), language)
  await expect(page.locator('[data-theme]').first()).toHaveAttribute('lang', language)
}

// Read the rendered UI, including accessible names. Raw reports, identifiers
// and user data can legitimately contain Chinese in either language.
async function englishPanel(page, selector) {
  const remaining = await page.locator(selector).evaluate(root => {
    const result = []
    for (const node of [root, ...root.querySelectorAll('*')]) {
      if (node.closest('[translate=no]') || !node.checkVisibility()) continue
      const labels = ['aria-label', 'title', 'placeholder'].map(key => node.getAttribute(key))
      for (const child of node.childNodes) if (child.nodeType === Node.TEXT_NODE) labels.push(child.data)
      for (const label of labels) if (label && /\p{Script=Han}/u.test(label)) result.push(label.trim())
    }
    return [...new Set(result)]
  })
  assert.deepEqual(remaining, [], selector)
}

test('local Python setup works without SSH, preserves drafts and retries only by approval', async t => {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1250, height: 900 } })
  const errors = [], writes = []
  page.on('pageerror', err => errors.push(err.message))
  const revision = 'a'.repeat(64)
  const runtime = { job: '79092a66-938c-48bf-b473-52d5281c3ba0', phase: 'download',
    platform: 'darwin-arm64', version: 'runtime-v1', received: 10625623, bytes: 21251247 }
  const pending = { status: 202, data: { runtime } }
  let state = 'missing', result = pending
  await openConsole(page, await browserHost(), {
    approvalPath: '/runtime/install',
    runtimeInfo: () => ({ status: 200, data: { state, python: '3.12.16', platform: runtime.platform, version: runtime.version, bytes: runtime.bytes } }),
    query(path) {
      if (path === '/settings') return { status: 200, data: { configured: false, mode: 'none', revision, port: 22 } }
      if (path === `/runtime/status/${runtime.job}`) return result
      assert.fail(path)
    },
    execute(input) { writes.push(input); return pending },
  })
  const studio = setupStudio(page)
  const card = studio.root.locator('[data-local-python]')
  const action = card.locator('[data-python-install]')
  const check = card.locator('[data-python-check]')
  const input = page.locator('#setup [name=host]')
  await studio.open('login')
  await input.fill('lab-gpu')
  await studio.open('python')
  await expect(card).toBeVisible()
  await expect(card).toContainText('未下载')
  await expect(card).toContainText('Python 3.12.16 · darwin-arm64 · 20.3 MiB')
  await check.click()
  await expect(check).toBeEnabled()
  assert.deepEqual(writes, [])
  if (process.env.PAA_SCREENSHOTS) await page.screenshot({ path: `${process.env.PAA_SCREENSHOTS}/python-setup.png` })
  await action.click()
  const banner = page.locator('#runtime-progress')
  await expect(banner).toContainText('49%')
  await expect(action).toBeDisabled()
  await switchLanguage(page, 'en')
  await expect(studio.heading).toHaveText('Local Python runtime')
  await englishPanel(page, '#setup')
  await expect(banner).toContainText('Downloading')
  await page.emulateMedia({ colorScheme: 'dark' })
  if (process.env.PAA_SCREENSHOTS) await page.screenshot({ path: `${process.env.PAA_SCREENSHOTS}/python-download-dark.png` })
  result = { status: 503, data: { runtimeError: true, detail: 'Python 运行时下载失败。请检查 AGH 主机能否访问 GitHub Releases，刷新重试或安装完整离线包。' } }
  await expect(card).toContainText('Python runtime download failed')
  await expect(action).toBeEnabled()
  assert.equal(writes.length, 1)
  await action.click()
  await expect(banner).toBeVisible()
  result = { status: 200, data: { ready: true } }
  state = 'ready'
  await expect(card).toContainText('Ready')
  await expect(action).toBeHidden()
  await studio.open('login')
  await expect(input).toHaveValue('lab-gpu')
  await studio.open('python')
  assert.deepEqual(writes, Array(2).fill({ path: '/runtime/install', method: 'POST', revision }))
  state = 'bundled'
  await check.click()
  await expect(action).toHaveText('Install from bundle')
  await page.setViewportSize({ width: 390, height: 850 })
  await switchLanguage(page, 'zh-CN')
  await expect(action).toHaveText('从内置包安装')
  assert.ok(await card.evaluate(el => el.scrollWidth <= el.clientWidth))
  if (process.env.PAA_SCREENSHOTS) await page.screenshot({ path: `${process.env.PAA_SCREENSHOTS}/python-mobile.png` })
  assert.deepEqual(errors, [])
})

test('Python runtime progress follows AGH language and only replays the blocked GET after readiness', async t => {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1250, height: 900 } })
  await page.clock.install({ time: new Date('2026-01-01T00:00:00Z') })
  await page.clock.pauseAt(new Date('2026-01-01T00:01:00Z'))
  const runtime = { job: '79092a66-938c-48bf-b473-52d5281c3ba0', phase: 'download',
    platform: 'darwin-arm64', version: 'runtime-v1', received: 25, bytes: 100 }
  const pending = fields => ({ status: 202, data: { runtime: { ...runtime, ...fields } } })
  const status = `/runtime/status/${runtime.job}`
  const revision = 'a'.repeat(64)
  const reads = [], writes = [], errors = []
  page.on('pageerror', error => errors.push(error.message))
  let response = pending({ received: 74 })
  let list = pending()
  await openConsole(page, await browserHost(), {
    query(path, rev) {
      reads.push([path, rev])
      if (path === '/settings') return { status: 200, data: { configured: true, mode: 'inherit', revision } }
      if (path === status) return response
      if (path === '/v1/gpus' || path === '/v1/models') return pending()
      if (path === '/knowledge/public') return { status: 200, data: publicKnowledge }
      if (path === api) return list
      assert.fail(path)
    },
    execute(input) { writes.push(input) },
  })
  const banner = page.locator('#runtime-progress')
  await expect(banner).toContainText('正在为 AGH 主机下载 Python 运行时 · darwin-arm64 · 25%')
  await switchLanguage(page, 'en')
  await expect(banner).toContainText('Downloading the Python runtime for the AGH host')
  await page.clock.fastForward(31000)
  await expect(banner).toContainText('74%')
  await expect(page.locator('#placeholder')).not.toContainText('Could not')
  if (process.env.PAA_SCREENSHOTS) await page.screenshot({ path: `${process.env.PAA_SCREENSHOTS}/runtime-download-en.png` })
  response = pending({ phase: 'install', received: 100 })
  await page.clock.fastForward(1000)
  await expect(banner).toContainText('Installing the Python runtime on the AGH host')
  await switchLanguage(page, 'zh-CN')
  await expect(banner).toContainText('正在为 AGH 主机安装 Python 运行时')
  response = { status: 503, data: { runtimeError: true, detail: '内置 PAA 连接中断，请刷新重试。' } }
  await page.clock.fastForward(1000)
  await expect(page.locator('#placeholder')).toContainText(response.data.detail)
  await expect(banner).toBeHidden()
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await page.clock.fastForward(60000)
  assert.deepEqual(reads, [['/settings', undefined], [api, revision], ...Array(3).fill([status, undefined])])
  reads.length = 0

  await page.locator('#refresh').click()
  await expect(banner).toContainText('25%')
  response = { status: 200, data: { ready: true } }
  list = { status: 200, data: { runs: [] } }
  await page.clock.fastForward(1000)
  await expect(page.locator('#placeholder')).toContainText('暂无优化实验')
  await expect(page.locator('#runs-empty')).toHaveText('还没有实验任务。')
  await expect(banner).toBeHidden()
  assert.deepEqual(reads, [['/settings', undefined], [api, revision], [status, undefined], [api, revision]])
  reads.length = 0

  // Both resource sections need the same runtime. A late poll must not follow
  // the user into the public knowledge page or replay either retired GET.
  const late = Promise.withResolvers()
  response = late.promise
  await page.locator('#navigation [data-page=resources]').click()
  await expect(banner).toContainText('25%')
  await expect.poll(() => reads.length).toBe(3)
  await page.clock.fastForward(1000)
  await expect.poll(() => reads.length).toBe(4)
  await page.locator('#navigation [data-page=knowledge]').click()
  await expect(banner).toBeHidden()
  late.resolve(pending({ phase: 'install', received: 100 }))
  await page.clock.fastForward(2000)
  await expect(banner).toBeHidden()
  await expect(page.locator('#notice')).toBeHidden()
  assert.deepEqual(reads.slice(3), [[status, undefined], ['/knowledge/public', revision]])
  assert.deepEqual(writes, [])
  assert.deepEqual(errors, [])
})

test('AGH language changes preserve the running canvas, open dialog, pending approval and raw report', async t => {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  const fixture = experiments()
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  const reads = []
  const { read } = fixture
  fixture.read = path => {
    reads.push(path)
    if (path === `${api}/01/s7/report`) return '运行中'
    return read(path)
  }
  await openConsole(page, await browserHost(), fixture)
  const progress = page.locator('#run-status')
  await expect(progress).toContainText('第 4/8 次测试中')
  const zoom = page.locator('#experiments .studio-zoom')
  await page.getByRole('button', { name: '放大', exact: true }).click()
  const before = await zoom.textContent()
  const configReads = () => reads.filter(path => path === '/settings').length
  const count = configReads()
  await switchLanguage(page, 'en')
  await expect(zoom).toHaveText(before)
  await expect(progress).toContainText('4/8')
  await expect(progress).not.toHaveText(/\p{Script=Han}/u)
  await expect(page.locator('#navigation button')).toHaveText(['Server setup', 'GPUs & models', 'Evaluation data',
    'Public knowledge', /Auto tuning/, /Deep optimization/, 'API tasks', 'Manual setup'])
  if (process.env.PAA_SCREENSHOTS) await page.screenshot({ path: `${process.env.PAA_SCREENSHOTS}/deep-en.png` })
  await englishPanel(page, '#experiments')
  await selectRun(page, '01')
  await page.locator('[data-experiment-tab="evidence"]').click()
  await page.locator('#s7-report-link').click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.locator('pre')).toHaveText('运行中')
  await dialog.getByRole('button', { name: 'Close report' }).click()
  await page.locator('#new-run').click()
  await page.locator('#create-model').selectOption(':path')
  await page.locator('#create-gpus').fill('2')
  await page.locator('#create-auto-capture').selectOption('on_demand')
  const path = page.locator('#create-model-path')
  await path.fill(manual)
  const submit = page.locator('#create-form [type=submit]')
  await expect(submit).toBeEnabled()
  const preflights = fixture.preflights.length
  await switchLanguage(page, 'zh-CN')
  await expect(submit).toHaveText('提交任务')
  await expect(path).toBeFocused()
  await switchLanguage(page, 'en')
  await expect(dialog).toBeVisible()
  await expect(path).toHaveValue(manual)
  await expect(page.locator('#create-auto-capture')).toHaveValue('on_demand')
  await expect(page.locator('#create-gpus')).toHaveValue('2')
  await englishPanel(page, '#create-dialog')
  assert.equal(fixture.preflights.length, preflights)
  assert.equal(configReads(), count)
  assert.equal(fixture.writes.length, 0)
  fixture.approvalStatus = 'pending'
  await submit.click()
  await expect(page.locator('#notice')).toContainText('Needs attention → Plugin requests')
  await expect(page.locator('#notice')).toContainText('Allow once or Reject')
  await switchLanguage(page, 'zh-CN')
  await expect(page.locator('#notice')).toContainText('允许一次')
  fixture.approvalStatus = 'allowed'
  await expect(page.locator('#create-error')).toHaveText('重试 1')
  assert.deepEqual(fixture.writes.map(w => w.body), [{ model: manual, gpu_num: 2, objective: 'tpot',
    auto_capture: true, capture_policy: 'on_demand' }])
  assert.deepEqual(errors, [])
})

test('English startup localizes new pages, field validation and timestamps without changing data', async t => {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1200, height: 860 }, timezoneId: 'UTC' })
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  const task = { task_id: 't_123456789abc', model: '已完成', status: 'needs_human', stage: 'preparing',
    progress: 0.1, objective: 'tpot', created_at: 10, elapsed_seconds: 38, options: ['approve', 'reject'] }
  const host = await browserHost('en')
  const fixture = experiments()
  await openConsole(page, host, {
    read(path) {
      if (path === '/settings') return { configured: true, mode: 'inherit', port: 22, revision: 'a'.repeat(64) }
      if (path === '/knowledge/public') return { ...publicKnowledge, items: [{ ...publicKnowledge.items[0], title: '自动调优' }] }
      if (path === '/datasets') return { items: [builtin] }
      if (path === '/v1/gpus') return { total_gpus: 1, free_gpus: 1, available_gpus: 1, gpus: [
        { index: 0, name: 'Test GPU', available: true, supported: true, memory_total_mib: 24000, memory_used_mib: 1600, utilization_pct: 5 }] }
      if (path === '/v1/tasks?limit=100') return { tasks: [task] }
      if (path === `/v1/tasks/${task.task_id}`) return task
      return fixture.read(path)
    },
  })
  const tab = name => page.locator(`#navigation [data-page=${name}]`).click()
  await tab('setup')
  const studio = setupStudio(page)
  await expect(studio.root).toBeVisible()
  await expect(studio.dismiss).toBeHidden()
  await englishPanel(page, '#setup')
  if (process.env.PAA_SCREENSHOTS) await page.screenshot({ path: `${process.env.PAA_SCREENSHOTS}/setup-canvas-en.png` })
  await studio.open('login')
  const input = page.locator('#setup [name=host]')
  await input.fill('gpu-test')
  const key = page.locator('#setup [name=key]')
  await key.fill('relative')
  const validity = () => key.evaluate(node => node.validationMessage)
  assert.match(await validity(), /[A-Za-z]/)
  assert.doesNotMatch(await validity(), /\p{Script=Han}/u)
  await switchLanguage(page, 'zh-CN')
  assert.match(await validity(), /\p{Script=Han}/u)
  await switchLanguage(page, 'en')
  await expect(input).toHaveValue('gpu-test')
  await expect(key).toHaveValue('relative')
  await expect(key).toBeFocused()
  if (process.env.PAA_SCREENSHOTS) await page.screenshot({ path: `${process.env.PAA_SCREENSHOTS}/setup-en.png` })
  await englishPanel(page, '#setup')
  for (const name of ['paths', 'advanced', 'ssh']) {
    await studio.tab(name)
    await englishPanel(page, '#setup')
  }
  await expect(key).toBeVisible()
  await expect(key).toHaveValue('relative')
  await studio.close()
  await tab('server')
  await expect(page.locator('#server')).toBeVisible()
  await englishPanel(page, '#server')
  await tab('resources')
  await expect(page.locator('#resources')).toContainText('Test GPU')
  await englishPanel(page, '#resources')
  await tab('datasets')
  await expect(page.locator('#datasets')).toContainText('GSM8K')
  await englishPanel(page, '#datasets')
  await tab('knowledge')
  await expect(page.locator('#kb-items')).toContainText('自动调优')
  await englishPanel(page, '#knowledge')
  await tab('tasks')
  const time = page.locator('#task-list time')
  await expect(time).toContainText('AM')
  await expect(page.locator('#task-list strong')).toHaveText('已完成')
  await expect(page.locator('#task-status')).not.toHaveText(/\p{Script=Han}/u)
  await englishPanel(page, '#tasks')
  await switchLanguage(page, 'zh-CN')
  await expect(time).not.toContainText('AM')
  await expect(page.locator('#task-status')).toHaveText('待审批')
  await switchLanguage(page, 'en')
  await expect(time).toContainText('AM')
  await page.setViewportSize({ width: 390, height: 844 })
  assert.ok(await page.locator('[data-theme]').first().evaluate(el => el.scrollWidth <= el.clientWidth))
  assert.deepEqual(errors, [])
})

test('resource selection follows a GPU across reordered inventories and clears when no GPUs remain', async t => {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1280, height: 880 }, colorScheme: 'dark' })
  const fixture = experiments()
  const gpus = [0, 2, 5, 7, 8].map(index => ({
    index, uuid: `id-${index}`, name: `Adapter ${index}`, supported: true, available: index === 2,
    busy: index === 0, reserved: index === 5, locked: index === 7, pending: index === 8,
    utilization_pct: index === 0 ? 71 : null, memory_total_mib: 24000, memory_used_mib: index === 0 ? 19000 : null,
  }))
  await openConsole(page, await browserHost(), {
    read: path => path === '/v1/gpus'
      ? { total_gpus: gpus.length, available_gpus: gpus.length ? 1 : 0, free_gpus: gpus.length ? 2 : 0, gpus }
      : fixture.read(path),
  })
  const root = page.locator('#resources')
  const selected = root.locator('#gpu-details')
  const refresh = root.getByRole('button', { name: '刷新GPU 清单' })
  await page.locator('#navigation [data-page=resources]').click()
  await expect(selected).toContainText('71%')
  if (process.env.PAA_SCREENSHOTS) await page.screenshot({ path: `${process.env.PAA_SCREENSHOTS}/gpu-stack.png`, animations: 'disabled' })
  await root.getByRole('button', { name: /GPU 5/ }).click()
  await expect(selected).toContainText('服务器保留卡')
  await expect(selected).toContainText('未知')
  await expect(selected.locator('progress')).toHaveCount(0)
  await root.getByRole('button', { name: '下一页' }).click()
  await expect(selected).toContainText('任务启动预留')
  gpus.reverse()
  gpus[0].utilization_pct = 17
  await refresh.click()
  await expect(selected).toContainText('17%')
  await expect(selected).toContainText('Adapter 8')
  gpus.length = 0
  await refresh.click()
  await expect(root).toContainText('未发现可见 GPU')
  await expect(selected).toBeEmpty()
  await expect(root).not.toContainText('Adapter 8')
})

test('bundled catalog filters clusters, pages and summaries together across locale changes', async t => {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 }, colorScheme: 'dark' })
  const snapshot = new URL('../engine/drivers/knowledge/kb/network/lxe-inference-optimization/catalog.jsonl', import.meta.url)
  const items = (await readFile(snapshot, 'utf8')).trimEnd().split('\n').map(line => {
    const { network_id: id, name: title, summary, category } = JSON.parse(line)
    return { id, title, summary, category }
  })
  await openConsole(page, await browserHost(), {
    read(path) {
      if (path === '/settings') return { mode: 'none', revision: 'b'.repeat(64) }
      if (path === '/knowledge/public') return { ...publicKnowledge, items }
      assert.fail(path)
    },
  })
  await page.locator('#navigation [data-page=knowledge]').click()
  const root = page.locator('#knowledge')
  const total = root.locator('#kb-total')
  await expect(total).toHaveText(String(items.length))
  const map = root.locator('#kb-map')
  const cluster = map.locator('button').first()
  const moving = () => cluster.locator('svg').evaluate(svg =>
    svg.getAnimations().some(animation => animation.playState === 'running'))
  await expect(map.locator('circle')).toHaveCount(items.length)
  await expect.poll(moving).toBe(true)
  const pose = () => cluster.locator('svg').evaluate(svg => getComputedStyle(svg).rotate)
  const initial = await pose()
  await expect.poll(pose).not.toBe(initial)
  await cluster.hover()
  await expect.poll(moving).toBe(false)
  await cluster.focus()
  await page.mouse.move(0, 0)
  await expect.poll(moving).toBe(false)
  await root.getByRole('button', { name: '暂停动效' }).click()
  await expect.poll(moving).toBe(false)
  if (process.env.PAA_SCREENSHOTS) await page.screenshot({ path: `${process.env.PAA_SCREENSHOTS}/catalog.png`, animations: 'disabled' })
  const category = items[0].category
  const group = items.filter(item => item.category === category)
  await root.getByRole('button', { name: `${category} (${group.length})`, exact: true }).click()
  await expect(total).toHaveText(String(group.length))
  await root.locator('#kb-next').click()
  const entry = root.locator('#kb-items button').first()
  await expect(entry).toContainText(group[20].title)
  await root.locator('#kb-query').fill(group[0].id)
  await switchLanguage(page, 'en')
  await root.getByRole('button', { name: 'Resume motion' }).click()
  await expect.poll(moving).toBe(true)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect(root.locator('#kb-motion')).toBeHidden()
  await expect.poll(moving).toBe(false)
  await expect(entry).toContainText(group[0].title)
  await entry.click()
  const detail = root.getByRole('dialog', { name: 'Knowledge summary' })
  await expect(detail).toContainText(group[0].summary)
  await page.keyboard.press('Escape')
  await root.locator('#kb-query').fill('no-match-for-this-id')
  await expect(total).toHaveText('0')
  await expect(root.locator('#kb-empty')).toBeVisible()
  await root.locator('#kb-clear').click()
  await expect(total).toHaveText(String(items.length))
})

test('AGH preserves PAA console actions, review evidence, downloads and retry semantics', async t => {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const originalWrites = await exercise(await browser.newPage())
  const pluginWrites = await exercise(await browser.newPage(), await browserHost())
  assert.deepEqual(pluginWrites, originalWrites)
  const mobile = await browser.newPage({ viewport: { width: 390, height: 844 }, colorScheme: 'dark' })
  await openConsole(mobile, await browserHost(), experiments())
  await expect(mobile.locator('#run-status')).toContainText('第 4/8 次测试中')
  const pane = mobile.locator('[data-theme=dark]').first()
  assert.ok(await pane.evaluate(el => el.scrollWidth <= el.clientWidth))
  if (process.env.PAA_SCREENSHOTS) await mobile.screenshot({ path: `${process.env.PAA_SCREENSHOTS}/mobile.png` })
})

test('upgrade history pages preserve version on task links, disable writes and retain downloads', async t => {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1568, height: 900 } })
  page.setDefaultTimeout(6000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  const fixture = experiments(), read = fixture.read
  const release = 'a'.repeat(64), prefix = `/history/${release}`
  const config = { ...read('/settings'), mode: 'ssh', managed: true, ready: true, remote: true,
    host: 'gpu-demo', user: 'worker', port: 22, workspace: '/work', release: 'f'.repeat(64) }
  const archived = run('05', 3, { status: 'paused', control: 'resume', model: '历史模型',
    automation: { mode: 'autonomous', phase: 'approval', logs: ['已保留的分析记录'], attempt: 1, attempts: 3, hours: 6 } })
  const task = { task_id: 't_123456789abc', status: 'running', model: small, stage: 'preparing', progress: 0.1,
    objective: 'tpot', created_at: 10, elapsed_seconds: 38, run_id: '05' }
  const job = { id: '1'.repeat(32), status: 'running', model: '/models/Qwen', gpu: 0, level: 'L1', trials: [] }
  fixture.read = path => {
    if (path === '/settings') return config
    if (path === '/upgrade/status') return { busy: true }
    if (path === '/history') return { releases: [{ release, reason: '旧版引擎未通过验证。' }] }
    if (path === '/tune/resources') return { checks: [], models: [], gpus: [], datasets: [], tunable: false }
    if (path === '/tune/list') return { jobs: [job], hasMore: true }
    if (path === '/tune/list?offset=1') return { jobs: [{ ...job, id: '2'.repeat(32), status: 'failed', level: 'L2' }] }
    const history = path.startsWith(prefix)
    const url = history ? path.slice(prefix.length) : path
    const record = history ? { ...task, status: 'needs_human', options: ['approve', 'reject'] } : task
    if (url === '/v1/tasks?limit=100') return { tasks: [record], hasMore: true }
    if (url === '/v1/tasks?limit=100&offset=1') return { tasks: [{ ...record, task_id: 't_000000000002' }] }
    if (url === `/v1/tasks/${task.task_id}` || url === `/v1/tasks/${task.task_id}/report`) return record
    if (url === api) return { runs: [history ? archived : read(`${api}/05`)], hasMore: history }
    if (history && url === `${api}?offset=1`) return { runs: [read(`${api}/01`)] }
    if (history && url === `${api}/05`) return archived
    if (url.startsWith(`${api}/01`)) assert.ok(history, 'download must stay within the archive')
    return read(url)
  }
  await openConsole(page, await browserHost(), fixture)
  const click = selector => page.locator(selector).click()
  const shot = async name => {
    if (process.env.PAA_SCREENSHOTS) await page.screenshot({ path: `${process.env.PAA_SCREENSHOTS}/${name}.png` })
  }
  await expect(page.locator('#tune [data-upgrade]')).toBeVisible()
  await click('#tune [data-open-history]')
  await click('#tune [data-load-more]')
  await expect(page.locator('#tune [data-job]')).toHaveCount(2)
  await click('[data-page=setup]')
  await setupStudio(page).open('manage')
  await click('[data-upgrade-check]')
  await expect(page.locator('[data-upgrade-result]')).toContainText('暂缓升级')
  await click('[data-page=tasks]')
  await expect(page.locator('#task-busy')).toBeVisible()
  await click('#task-history')
  await page.locator('#task-release').selectOption(release)
  await expect(page.locator('#task-readonly')).toContainText('旧版引擎')
  await click('#task-more')
  await expect(page.locator('#task-list button')).toHaveCount(2)
  await expect(page.locator('#task-cancel')).toBeHidden()
  await expect(page.locator('#task-review')).toBeHidden()
  await shot('archive-tasks')
  await click('#task-run')
  await expect(page.locator('#run-advice')).toContainText('只读')
  await expect(page.locator('#run-id')).toHaveText('05')
  await expect(page.locator('#experiments')).toContainText('历史模型')
  for (const id of ['new-run', 'delete-run', 'start-stage', 'approve-patch']) await expect(page.locator(`#${id}`)).toBeHidden()
  await shot('archive-run')
  await click('#experiments [data-open=automation]')
  await expect(page.locator('#automation-log pre')).toContainText('已保留的分析记录')
  await click('#experiments [data-open=runs]')
  await click('#run-history')
  await expect(page.locator('#run-release')).toHaveValue(release)
  await click('#run-more')
  await expect(page.locator('#runs [data-run-id]')).toHaveCount(2)
  await shot('archive-versions')
  await click('#runs [data-run-id="01"]')
  await click('[data-experiment-tab=evidence]')
  await click('#s7-report-link')
  await expect(page.getByRole('dialog')).toContainText('S7 验收报告')
  await page.getByRole('button', { name: '关闭报告' }).click()
  const [download] = await Promise.all([page.waitForEvent('download'), click('#s7-patch-link')])
  assert.deepEqual(await readFile(await download.path()), patch)
  await click('#experiments [data-open=runs]')
  await page.locator('#run-release').selectOption('')
  await expect(page.locator('#run-id')).toHaveText('05')
  await expect(page.locator('#run-advice')).toContainText('暂缓升级')
  await expect(page.locator('#run-more')).toBeHidden()
  assert.deepEqual(errors, [])
  assert.deepEqual(fixture.writes, [])
})

test('deep optimization freezes the experiment and current round clock, then resumes both', async t => {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1568, height: 900 } })
  page.setDefaultTimeout(5000)
  await page.clock.install()
  const fixture = experiments()
  const read = fixture.read
  const automation = { mode: 'autonomous', phase: 'starting', hours: 6, attempts: 3, attempt: 0, elapsed_minutes: 83 }
  const current = { rounds_completed: 3, current_round: 4, round_elapsed_minutes: 23 }
  const job = run('05', 1, { s1: current, control: 'pause', automation })
  fixture.read = url => url === api ? { runs: [job] } : url === `${api}/05` ? job : read(url)
  fixture.execute = input => {
    assert.equal(input.path, `${api}/05/${job.control}`)
    const paused = job.control === 'pause'
    Object.assign(job, { status: paused ? 'paused' : 'running', control: paused ? 'resume' : 'pause' })
    Object.assign(automation, { phase: paused ? 'paused' : 'starting', clock_paused: paused })
    return { status: 200, data: { run_id: '05', status: paused ? 'paused' : 'queued' } }
  }
  await openConsole(page, await browserHost(), fixture)
  await page.locator('#experiments [data-stage=S1]').click()
  const timer = page.locator('#run-clock'), detail = page.locator('#stage-detail')
  const action = page.locator('#start-stage')
  await expect(timer).toBeVisible()
  await expect(timer).toContainText('1 小时 23 分钟 / 6 小时')
  await expect(detail).toContainText('已运行 23 分钟')
  await action.click()
  await expect(action).toHaveText('继续运行')
  await page.clock.fastForward('08:00:00')
  await page.locator('#experiments').getByRole('button', { name: '刷新任务', exact: true }).click()
  await expect(timer).toHaveText('实验用时 1 小时 23 分钟 / 6 小时 · 计时已暂停')
  await expect(detail).toContainText('第 4/4 轮已暂停 · 累计运行 23 分钟')
  if (process.env.PAA_SCREENSHOTS) await page.screenshot({ path: `${process.env.PAA_SCREENSHOTS}/paused.png` })
  await action.click()
  await expect(action).toHaveText('暂停')
  await expect(timer).not.toContainText('计时已暂停')
  current.round_elapsed_minutes++
  automation.elapsed_minutes++
  await page.clock.fastForward(60000)
  await expect(timer).toHaveText('实验用时 1 小时 24 分钟 / 6 小时')
  await expect(detail).toContainText('第 4/4 轮测试中 · 已运行 24 分钟')
  Object.assign(job, { status: 'interrupted', control: 'resume' })
  Object.assign(automation, { phase: 'held', clock_paused: true, detail: '推进器异常停止' })
  delete current.round_elapsed_minutes
  await page.clock.fastForward('08:00:00')
  await expect(timer).toHaveText('实验用时 1 小时 24 分钟 / 6 小时 · 计时已暂停')
  await expect(detail).not.toContainText('测试中')
  await expect(action).toHaveText('断点续跑')
  if (process.env.PAA_SCREENSHOTS) await page.screenshot({ path: `${process.env.PAA_SCREENSHOTS}/interrupted.png` })
  await action.click()
  await expect(timer).not.toContainText('计时已暂停')
})

test('deep optimization keeps S1 on screen through idle, background, missing list rows and read failures', async t => {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1568, height: 900 } })
  await page.clock.install()
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  const fixture = experiments()
  const s1 = { rounds_completed: 3, current_round: 4, round_elapsed_minutes: 23 }
  const job = run('14', 1, { s1, control: 'pause' })
  const path = `${api}/14`
  let failure, omitted = false, count = 0, requests = 41, delayed
  fixture.query = async url => {
    if (url === '/settings' && failure === 'settings') throw Error('连接中断')
    if (url === api) return { status: 200, data: { runs: omitted ? [] : [job] } }
    if (url === path) {
      count++
      if (failure === 'lost') return { status: 502, data: {} }
      if (failure === 'deleted') return { status: 404, data: {} }
      if (failure === 'partial') return { status: 200, data: { ...job, next_stage: null, completed_stages: [],
        status: 'failed', model: '实验记录读取失败', read_error: 'JSONDecodeError' } }
      if (delayed) return delayed.promise
      return { status: 200, data: job }
    }
    if (url === `${path}/report`) {
      if (failure === 'report') return { status: 200, data: { run_id: '14', read_error: 'OSError', evidence: {} } }
      return { status: 200, data: { run_id: '14', evidence: { s0_smoke: { requests } } } }
    }
    return { status: 200, data: fixture.read(url) }
  }
  await openConsole(page, await browserHost(), fixture)
  const root = page.locator('#experiments'), status = root.locator('#progress-status')
  const scene = root.locator('.studio-scene'), card = scene.locator('.specimen').last()
  const stage = root.locator('#stage-detail')
  const live = () => expect(status).toHaveText(/实时同步 · 上次同步 \d\d:\d\d:\d\d/)
  await live()
  await root.locator('[data-stage=S1]').click()
  await root.getByRole('button', { name: '缩小', exact: true }).click()
  const surface = await root.locator('.studio-surface').boundingBox()
  await page.mouse.move(surface.x + 20, surface.y + 42)
  await page.mouse.down()
  await page.mouse.move(surface.x + 47, surface.y + 57)
  await page.mouse.up()
  const camera = () => scene.evaluate(el => el.style.transform)
  const position = await camera()
  const intact = async minutes => {
    await expect(card).toBeVisible()
    await expect(card).toContainText('Qwen3.5-9B')
    await expect(card).toContainText('41 条冒烟')
    await expect(stage).toBeVisible()
    await expect(stage).toContainText(`第 4/4 轮测试中 · 已运行 ${minutes} 分钟`)
    assert.equal(await camera(), position)
  }
  const before = await status.textContent()
  s1.round_elapsed_minutes = 53
  await page.clock.fastForward(30 * 60000)
  await expect(status).not.toHaveText(before)
  await live()
  await intact(53)
  const reads = count
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await page.clock.fastForward(30 * 60000)
  assert.equal(count, reads)
  s1.round_elapsed_minutes = 83
  await page.evaluate(() => {
    delete document.hidden
    document.dispatchEvent(new Event('visibilitychange'))
    window.dispatchEvent(new Event('focus'))
  })
  await live()
  await intact(83)
  assert.equal(count, reads + 1)
  omitted = true
  s1.round_elapsed_minutes = 84
  await root.locator('#refresh').click()
  await live()
  await intact(84)
  if (process.env.PAA_SCREENSHOTS) await page.screenshot({ path: `${process.env.PAA_SCREENSHOTS}/s1-live.png` })
  for (failure of ['settings', 'lost', 'partial']) {
    const timestamp = (await status.textContent()).split('上次同步 ')[1]
    if (failure === 'settings') await root.locator('#refresh').click()
    else await page.clock.fastForward(4500)
    await expect(status).toHaveText(`重新连接中 · 上次同步 ${timestamp}`)
    await intact(84)
    await expect(root.locator('#start-stage')).toBeHidden()
  }
  failure = 'report'
  await page.clock.fastForward(4500)
  await expect(status).toContainText('报告重试中')
  await intact(84)
  await switchTheme(page, 'experiments', 'dark')
  if (process.env.PAA_SCREENSHOTS) await page.screenshot({ path: `${process.env.PAA_SCREENSHOTS}/s1-retry-dark.png` })
  failure = null
  requests = 42
  await page.clock.fastForward(4500)
  await live()
  await expect(card).toContainText('42 条冒烟')
  requests = 41
  s1.round_elapsed_minutes = 85
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await live()
  await intact(85)
  const pending = delayed = Promise.withResolvers()
  const previous = count
  await page.clock.fastForward(3500)
  await expect.poll(() => count).toBe(previous + 1)
  await page.clock.fastForward(31000)
  await expect(status).toContainText('重新连接中')
  await intact(85)
  delayed = null
  s1.round_elapsed_minutes = 86
  await page.clock.fastForward(4500)
  await live()
  pending.resolve({ status: 200, data: run('14', 0, { model: '旧快照' }) })
  await intact(86)
  failure = 'deleted'
  await root.locator('#refresh').click()
  await expect(card).toBeHidden()
  await expect(root.locator('#placeholder')).toContainText('暂无优化实验')
  assert.deepEqual(fixture.writes, [])
  assert.deepEqual(errors, [])
})

test('deep optimization retains a baseline report but cannot approve stale evidence', async t => {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage()
  await page.clock.install()
  const fixture = experiments()
  const read = fixture.read
  let offline = false
  fixture.read = path => {
    if (path === `${api}/02/report` && offline) throw Error('SSH timeout')
    return read(path)
  }
  await openConsole(page, await browserHost(), fixture)
  await selectRun(page, '02')
  await page.locator('[data-experiment-tab=baseline]').click()
  const submit = page.getByRole('button', { name: '提交决定' })
  await expect(submit).toBeVisible()
  await page.locator('#criteria').fill('核验备注')
  offline = true
  await page.locator('#refresh').click()
  await expect(page.locator('#progress-status')).toContainText('报告重试中')
  await expect(page.getByText('12.00 ms', { exact: true }).first()).toBeVisible()
  await expect(submit).toBeHidden()
  offline = false
  await page.clock.fastForward(4500)
  await expect(submit).toBeVisible()
  await expect(page.locator('#criteria')).toHaveValue('核验备注')
  assert.deepEqual(fixture.writes, [])
})

test('S3 resumes with recorded authorization; AGH creation retries preserve an explicit opt-out', async t => {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage()
  const fixture = experiments()
  const { read, execute, writes, keys } = fixture
  let settings = { configured: false, revision: 'a'.repeat(64) }
  const paused = run('09', 3, {
    status: 'paused', control: 'resume', candidate_policy: 'research_only', auto_capture: true,
    automation: { mode: 'autonomous', approval: 'manual', phase: 'paused', attempt: 1, attempts: 3,
      hours: 6, auto_capture: true, capture_result: 'not_applicable' },
  })
  const linked = run('08', 3, { status: 'needs_human', required_action: 'register_s3',
    task_managed: true, candidate_policy: 'research_only', auto_capture: false })
  read(api).runs.push(paused, linked)
  fixture.read = path => path === '/settings' ? settings : read(path)
  fixture.execute = input => {
    if (input.path === `${api}/09/resume`) {
      Object.assign(paused, { status: 'running', control: 'pause' })
      paused.automation.phase = 'coding'
    }
    return execute(input)
  }
  await openConsole(page, await browserHost(), fixture)
  await expect(page.locator('#setup')).toBeVisible()
  settings = { configured: true, managed: true, remote: true, ready: true, host: 'gpu-lab', mode: 'ssh',
    revision: 'b'.repeat(64), agent: pinnedAgent }
  await page.getByRole('button', { name: '深度优化（L3）', exact: true }).click()
  await selectRun(page, '08')
  await expect(page.locator('#task-managed')).toBeVisible()
  await expect(page.locator('#stage-action')).toBeHidden()
  await expect(page.locator('#experiments [data-stage-action]')).toBeHidden()
  await selectRun(page, '09')
  await expect(page.locator('#run-policy')).toContainText('仅投影')
  await expect(page.locator('#run-policy')).not.toContainText('按需多次')
  await expect(page.locator('#stage-detail')).toContainText('本轮不适用')
  await expect(page.locator('#stage-detail')).not.toContainText('补采证据可用')
  await expect(page.locator('#start-stage')).toHaveText('继续运行')
  await page.locator('#start-stage').click()
  await expect(page.locator('#run-status')).toContainText('编写补丁')
  assert.deepEqual(writes, [{ method: 'POST', path: `${api}/09/resume`, body: {} }])
  await page.locator('#new-run').click()
  const capture = page.locator('#create-auto-capture')
  const consent = page.locator('#source-consent')
  const submit = page.locator('#create-form [type=submit]')
  await capture.selectOption('off')
  await consent.check()
  await submit.click()
  await expect(page.locator('#create-error')).toHaveText('重试 1')
  await expect(capture).toHaveValue('off')
  await expect(consent).not.toBeChecked()
  await expect(submit).toBeDisabled()
  await consent.check()
  await submit.click()
  await expect(page.locator('#create-error')).toHaveText('重试 2')
  assert.deepEqual(writes[1].body, { model: small, gpu_num: 1, objective: 'tpot', auto_capture: false,
    optimization: 'autonomous', approval: 'manual', sourceConsent: 'yes', attempts: 3, hours: 6 })
  assert.deepEqual(writes[1], writes[2])
  assert.ok(keys[0])
  assert.equal(keys[0], keys[1])
  await capture.selectOption('on_demand')
  await expect(page.locator('#patch-approval')).toHaveValue('manual')
  await submit.click()
  await expect(page.locator('#run-id')).toHaveText('00')
  await expect(page.locator('#run-policy')).toContainText('已授权（AI 按需多次）')
  assert.deepEqual(writes[3].body, { ...writes[1].body, auto_capture: true, capture_policy: 'on_demand' })
  assert.notEqual(keys[1], keys[2])

  // Both allow GPU use, but changing the scope must invalidate the retry key.
  await page.locator('#new-run').click()
  await consent.check()
  await submit.click()
  await expect(page.locator('#create-error')).toHaveText('重试 4')
  await capture.selectOption('on_demand')
  await submit.click()
  await expect(page.locator('#create-error')).toHaveText('重试 5')
  assert.deepEqual(writes[4].body, { ...writes[1].body, auto_capture: true })
  assert.deepEqual(writes[5].body, writes[3].body)
  assert.notEqual(keys[3], keys[4])
})

test('configure SSH, discover resources, open selected model, review API task and restore offline mode', async t => {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.setDefaultTimeout(5000)
  const fixture = experiments()
  Object.assign(fixture.read(`${api}/02`), { task_managed: true, candidate_policy: 'research_only', auto_capture: true })
  const task = { task_id: 't_123456789abc', model: small, status: 'needs_human', stage: 'preparing',
    progress: 0.1, objective: 'tpot', created_at: 10, elapsed_seconds: 38, options: ['approve', 'reject'], run_id: '02', auto_capture: true }
  let settings = { mode: 'inherit', configured: false, remote: false, revision: 'a'.repeat(64), port: 22 }
  let gpuCalls = 0
  let created
  let attempts = 0
  let catalog
  const actions = []
  await openConsole(page, await browserHost(), {
    read(path) {
      if (path === '/settings') return settings
      if (path === '/knowledge/public') return publicKnowledge
      if (path === '/v1/models' && catalog) return catalog
      if (path === api && !settings.configured) return { runs: [] }
      if (path === '/v1/gpus') {
        gpuCalls++
        return { total_gpus: 1, free_gpus: 1, available_gpus: 1, gpus: [
          { index: 0, name: 'GPU test card', available: true, supported: true, memory_total_mib: 24000, memory_used_mib: 1600, utilization_pct: 5 },
        ] }
      }
      if (path === '/v1/tasks?limit=100') return { tasks: created ? [created, task] : [task] }
      if (created && path === `/v1/tasks/${created.task_id}`) return created
      if (path === `/v1/tasks/${task.task_id}`) return task
      if (path === `/v1/tasks/${task.task_id}/report`) return { ...task, note: '已终止任务报告' }
      return fixture.read(path)
    },
    execute(input) {
      actions.push(input)
      assert.equal(input.revision, settings.revision)
      if (input.path === '/settings/save') {
        const remote = input.body.mode === 'ssh'
        settings = { ...input.body, remote, configured: remote, revision: (remote ? 'b' : 'c').repeat(64) }
        return { status: 200, data: settings }
      }
      if (input.path === '/v1/tasks') {
        const permissions = [{ auto_capture: true }, { auto_capture: true, capture_policy: 'on_demand' },
          { auto_capture: true, capture_policy: 'on_demand' }, { auto_capture: false }]
        assert.deepEqual(input.body, { model: manual, gpu_num: 2, objective: 'tpot', base_image: 'sglang:baseline',
          budget_minutes: 30, ...permissions[attempts] })
        if (++attempts < 3) return { status: 503, data: { detail: `请先核对提交结果 ${attempts}` } }
        created = { ...task, task_id: attempts === 3 ? 't_aa3456789abc' : 't_bb3456789abc', model: input.body.model,
          status: 'running', stage: 'developing', progress: 0.4, ...permissions[attempts - 1],
          capture_history: attempts === 3 ? [{ attempt: 1, status: 'completed', mode: 'latency', actual_mode: 'latency',
            lines: [8], reason: '核对关联实验的耗时', collected: [8] }] : undefined }
        return { status: 201, data: { task_id: created.task_id, status: created.status } }
      }
      if (input.path.startsWith(`/v1/tasks/${task.task_id}/approve?`)) {
        assert.equal(new URL(input.path, 'http://localhost').searchParams.get('note'), '不通过 & 结束')
        task.status = 'cancelled'
        task.stage = 'finished'
        return { status: 200, data: task }
      }
      return { status: 200, data: { checks: [{ label: 'SSH', ok: input.path.endsWith('connect'), detail: '检查记录' }] } }
    },
  })
  const click = name => page.getByRole('button', { name, exact: true }).click()
  const field = name => page.locator(`.server-fields [name="${name}"]`)
  const capture = async name => {
    const pane = page.locator('[aria-label="推理优化工作台"]').first()
    assert.ok(await pane.evaluate(el => el.scrollWidth <= el.clientWidth))
    if (process.env.PAA_SCREENSHOTS) await page.screenshot({ path: `${process.env.PAA_SCREENSHOTS}/${name}.png`, fullPage: true })
  }
  await expect(page.locator('#setup')).toBeVisible()
  await page.locator('#setup [data-go=openServer]').click()
  await page.locator('#server [data-action=login]').click()
  await field('host').fill('gpu-demo')
  await field('user').fill('tester')
  await field('port').fill('2222')
  await field('key').fill('/home/user/.ssh/id_ed25519')
  await click('测试连接')
  await expect(page.locator('[data-connect]')).toContainText('通过')
  assert.deepEqual(actions[0].body, { host: 'gpu-demo', user: 'tester', port: 2222, key: '/home/user/.ssh/id_ed25519' })
  await page.locator('#server [data-action=next]').click()
  for (const [key, value] of Object.entries({ site: 'config/site.json', driver: 'drivers/source-override-code/bin/run.py', reference: 'reference', runs: 'runs' })) {
    await field(key).fill(`/srv/paa/${value}`)
  }
  await expect(page.locator('[data-connect]')).toContainText('通过')
  await capture('server')
  await click('检查环境')
  await expect(page.locator('[data-check]')).toContainText('未通过')
  assert.equal(settings.remote, false)
  await page.locator('#server [data-action=draft]').click()
  await click('保存配置')
  await expect(page.locator('[data-active]')).toContainText('tester@gpu-demo')
  await click('查看 GPU 资源')
  await expect(page.locator('#resources')).toContainText('GPU test card')
  await expect(page.locator('#resources .resource-item').filter({ hasText: '27B' })).toBeVisible()
  await capture('resources')
  await page.locator('#resources .resource-item').filter({ hasText: '27B' }).getByRole('button').click()
  await expect(page.locator('#resources dialog')).toContainText(large)
  await page.locator('#resources dialog .primary').click()
  await expect(page.locator('#create-model')).toHaveValue(large)
  await expect(page.locator('#optimization-note')).toContainText('SSH 模式下仅支持复核')
  await expect(page.locator('#create-form [type=submit]')).toBeDisabled()
  await page.locator('#cancel-create').click()
  await click('API 任务')
  await expect(page.locator('#task-status')).toHaveText('待审批')
  await expect(page.locator('#task-facts')).toContainText('已授权（最多一次）')
  await expect(page.locator('#task-facts')).not.toContainText('按需多次')
  await expect(page.locator('#task-captures')).toBeHidden()
  await capture('review')
  await click('查看关联实验')
  await expect(page.locator('#run-id')).toHaveText('02')
  await expect(page.locator('#delete-run')).toBeHidden()
  await expect(page.locator('#experiments .spec-controls')).not.toContainText('基线验收')
  await page.locator('#experiments [data-open="stage"]').click()
  await expect(page.locator('#task-managed')).toBeVisible()
  await expect(page.locator('#stage-action')).toBeHidden()
  await page.locator('[data-experiment-tab=baseline]').click()
  await expect(page.locator('#review-copy')).toContainText('API 任务')
  await expect(page.locator('#review-form')).toBeHidden()
  await click('API 任务')
  await page.locator('#task-open-review').click()
  await page.locator('#task-decision').selectOption('reject')
  await page.locator('#task-note').fill('不通过 & 结束')
  await page.locator('#task-approve').click()
  await page.locator('#task-open-report').click()
  await expect(page.locator('#task-report-note')).toHaveText('已终止任务报告')
  await page.locator('#task-close-report').click()
  await page.locator('#task-new').click()
  const capturePermission = page.locator('#task-auto-capture')
  await expect(capturePermission).toHaveValue('once')
  await expect(page.locator('#task-development')).toContainText('仅同机 Linux')
  await expect(page.locator('#task-capture-hint')).toContainText('最多一次')
  await capturePermission.selectOption('off')
  await expect(page.locator('#task-capture-hint')).toContainText('不影响常规测量')
  await page.locator('#task-model').selectOption(':path')
  await page.locator('#task-model-path').fill('/models/../outside')
  await expect(page.locator('#task-check')).toContainText('不允许 . 或 ..')
  await expect(page.locator('#task-submit')).toBeDisabled()
  await page.locator('#task-model').selectOption(large)
  await expect(page.locator('#task-model-path')).toBeDisabled()
  await expect(page.locator('#task-submit')).toBeEnabled()
  await page.locator('#task-close').click()
  for (const models of [[], null]) {
    catalog = { models }
    await page.locator('#task-new').click()
    await expect(page.locator('#task-model')).toHaveValue(':path')
    await expect(page.locator('#task-model-path')).toBeEditable()
    if (models) await page.locator('#task-close').click()
  }
  await page.locator('#task-budget').fill('30')
  await expect(capturePermission).toHaveValue('once')
  await checkManualDirectory(page, fixture, 'task', capture)
  await page.emulateMedia({ colorScheme: 'dark' })
  await expect(page.locator('[data-theme=dark]').first()).toBeVisible()
  await captureAgent(page, page.locator('#task-create'), 'api-task-dark')
  await page.emulateMedia({ colorScheme: 'light' })
  await page.locator('#task-submit').click()
  await expect(page.locator('#task-message')).toContainText('请先核对提交结果')
  await expect(page.locator('#task-submit')).toBeDisabled()
  await expect(capturePermission).toHaveValue('once')
  await capturePermission.selectOption('on_demand')
  await expect(page.locator('#task-capture-hint')).toContainText('无需再次确认')
  await captureAgent(page, page.locator('#task-create .capture-consent'), 'demand-task')
  await page.emulateMedia({ colorScheme: 'dark' })
  await expect(page.locator('[data-theme=dark]').first()).toBeVisible()
  await captureAgent(page, page.locator('#task-create .capture-consent'), 'demand-task-dark')
  await page.emulateMedia({ colorScheme: 'light' })
  await expect(page.locator('#task-submit')).toBeDisabled()
  await page.locator('#task-recheck').click()
  await page.locator('#task-submit').click()
  await expect(page.locator('#task-message')).toContainText('请先核对提交结果 2')
  await expect(capturePermission).toHaveValue('on_demand')
  await expect(page.locator('#task-submit')).toBeDisabled()
  await page.locator('#task-recheck').click()
  await expect(capturePermission).toHaveValue('on_demand')
  await page.locator('#task-submit').click()
  await expect(page.locator('#task-facts')).toContainText('已授权（AI 按需多次）')
  await expect(page.locator('#task-captures')).toContainText('核对关联实验的耗时')
  await page.locator('#task-new').click()
  await expect(capturePermission).toHaveValue('once')
  await page.locator('#task-model-path').fill(manual)
  await capturePermission.selectOption('off')
  await page.locator('#task-submit').click()
  await expect(page.locator('#task-name')).toHaveText(manual)
  await expect(page.locator('#task-facts')).toContainText('创建时自动补采未授权')
  await expect(page.locator('#task-create')).toBeHidden()
  await expect(page.locator('#task-captures')).toBeHidden()
  assert.equal(attempts, 4)
  await click('手动配置')
  await expect(page.getByRole('radio', { name: '远程 SSH' })).toBeChecked()
  await page.setViewportSize({ width: 390, height: 844 })
  await capture('mobile-server')
  await page.locator('#server [data-action=login]').click()
  assert.ok(await field('host').evaluate(input => input.clientWidth > 240))
  await page.locator('#server [data-action=back]').click()
  await page.getByRole('radio', { name: '继承启动环境' }).check()
  await click('恢复启动环境')
  await expect(page.locator('[data-active]')).toContainText('继承启动环境')
  await click('GPU 与模型')
  await expect(page.locator('#resources')).toContainText('请先')
  assert.equal(gpuCalls, 1)
  assert.deepEqual(errors, [])
})

test('SSH disconnect blocks busy targets, retires other tabs and preserves local data and sealed L3 until explicit deletion', async t => {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const context = await browser.newContext({ viewport: { width: 1250, height: 900 } })
  const page = await context.newPage(), other = await context.newPage()
  const host = await browserHost(), errors = [], offlineReads = [], effects = []
  for (const tab of [page, other]) tab.on('pageerror', error => errors.push(error.message))
  const workspace = '/home/demo/.agh/paa/isolated'
  const saved = {
    mode: 'ssh', remote: true, host: 'gpu-lab', port: 2222, user: 'demo', key: '/home/demo/.ssh/id_ed25519',
    managed: true, ready: true, configured: true, workspace, release: 'd'.repeat(64), python: '/opt/sg/bin/python',
    site: `${workspace}/l3/site.json`, reference: `${workspace}/l3/reference`, runs: `${workspace}/runs`,
    ai: { saved: true, installed: true, version: '1.19.6' }, paused: false, connection: 'connected',
  }
  let settings = { ...saved, revision: '1'.repeat(64) }
  const uploaded = { id: 'f'.repeat(64), name: 'example.json', count: 1, bytes: 24, builtin: false }
  const items = [builtin, uploaded], late = Promise.withResolvers()
  let busy = true, unreachable = true, mismatch = false, reading = false
  const ok = data => ({ status: 200, data })
  const failed = 'SSH 认证失败，请检查私钥。'
  const fixture = {
    approvalPath: '/settings/delete', approvalStatus: 'denied',
    query(path) {
      if (path === '/settings') return ok(settings)
      if (path === '/knowledge/public') return ok(publicKnowledge)
      if (path === '/datasets') return ok({ items })
      if (settings.paused || settings.mode === 'none') offlineReads.push(path)
      if (path === '/tune/resources') return ok({ checks: [], models: [], gpus: [], tunable: false })
      if (path === '/tune/list') return ok({ jobs: busy ? [
        { id: '4'.repeat(32), status: 'running', level: 'L1', gpu: 2, model: '/models/Qwen', trials: [] },
      ] : [] })
      if (path === '/v1/gpus') { reading = true; return late.promise }
      if (path === '/v1/models') return ok({ models: [] })
      if (path === api && settings.mode === 'inherit') {
        settings = { ...settings, connection: 'error', connectionDetail: 'SSH 连接超时' }
        return { status: 422, data: { connection: 'error', detail: settings.connectionDetail } }
      }
      if (path === api) return ok({ runs: [] })
      assert.fail(path)
    },
    execute({ path, method, body, revision }) {
      effects.push(path)
      assert.equal(method, 'POST')
      assert.equal(revision, settings.revision)
      if (path === '/datasets/remove') {
        assert.deepEqual(body, { datasetId: uploaded.id })
        items.pop()
        return ok({})
      }
      const next = (parseInt(revision[0], 16) + 1).toString(16).repeat(64)
      if (path === '/settings/save') {
        assert.deepEqual(body, { mode: 'inherit' })
        settings = { ...settings, host: 'gpu-inherited', mode: 'inherit', configured: true, remote: true,
          connection: 'unchecked', revision: next }
        return ok(settings)
      }
      assert.deepEqual(body, {})
      if (busy) return { status: 409, data: { detail: '存在正在运行的调优任务，请先结束任务。' } }
      if (path === '/settings/disconnect') {
        settings = { ...settings, paused: true, configured: false, connection: 'disconnected', revision: next }
      } else if (path === '/settings/reconnect') {
        if (unreachable) {
          settings = { ...settings, connection: 'error', connectionDetail: failed }
          return { status: 422, data: { detail: failed, connection: 'error' } }
        }
        settings = { ...saved, revision: next, ready: !mismatch, configured: !mismatch, connection: mismatch ? 'pending' : 'connected' }
      } else {
        assert.equal(path, '/settings/delete')
        settings = { mode: 'none', host: '', port: 22, configured: false, remote: false, paused: false,
          connection: 'none', revision: next, ai: saved.ai }
      }
      return ok(settings)
    },
  }
  await openConsole(page, host, fixture)
  await expect(page.locator('#tune article')).toContainText('执行中')
  await openConsole(other, host, fixture)
  const button = name => page.getByRole('button', { name, exact: true })
  const studio = setupStudio(page)
  const badge = page.locator('#connection'), setup = studio.root
  const reconnect = setup.locator('[data-change=reconnect]')
  const disconnect = setup.locator('[data-change=disconnect]')
  const remove = setup.locator('[data-change=delete]')
  const message = setup.locator('[role=status]')
  const capture = name => captureAgent(page, page.locator('[aria-label="推理优化工作台"]').first(), `connection-${name}`)
  const remote = ['自动调优（L1/L2）', '深度优化（L3）', 'GPU 与模型', 'API 任务']
  await button('服务器环境').click()
  await expect(badge).toContainText('已连接（上次检测通过）')
  await capture('active')
  await studio.open('manage')
  await disconnect.click()
  await expect(message).toContainText('正在运行的调优任务')
  await expect(studio.step('workspace')).toHaveAttribute('data-step', 'done')
  await expect(button('自动调优（L1/L2）')).toBeEnabled()
  await expect(disconnect).toBeEnabled()
  await capture('busy')

  busy = false
  await other.getByRole('button', { name: 'GPU 与模型' }).click()
  await expect.poll(() => reading).toBe(true)
  await disconnect.click()
  await expect(badge).toHaveAttribute('data-state', 'disconnected')
  await expect(other.locator('#setup')).toBeVisible()
  late.resolve({ status: 422, data: { connection: 'error', detail: '旧请求超时' } })
  await expect(other.locator('#resources')).toBeEmpty()
  await expect(other.locator('#connection')).toContainText('已断开')
  await studio.open('login')
  await expect(setup.locator('[name=host]')).toBeVisible()
  await expect(setup.locator('[name=host]')).toBeDisabled()
  await expect(setup.locator('[name=host]')).toHaveValue(saved.host)
  await studio.open('python')
  await setup.locator('[data-python-check]').click()
  await expect(setup.locator('[data-python-state]')).toHaveText('已就绪')
  await studio.close()
  for (const name of [...remote, '手动配置']) await expect(button(name)).toBeDisabled()
  await expect(setup.locator('[data-go=openServer]')).toBeDisabled()
  await expect(studio.inspect).toBeDisabled()
  await expect(setup.locator('[data-quick-check]')).toBeDisabled()
  await expect(studio.install).toBeDisabled()
  for (const name of ['login', 'report', 'workspace', 'l3']) {
    await expect(studio.step(name)).toHaveAttribute('data-step', 'paused')
  }
  await expect(reconnect).toBeEnabled()
  await capture('disconnected')
  await button('公开经验').click()
  await expect(page.locator('#kb-items')).toContainText('注意力内核')
  await expect(badge).toContainText('已断开')
  await button('评测数据').click()
  await expect(page.locator('#datasets [data-target]')).toContainText('已断开')
  await expect(button('一键部署').first()).toBeDisabled()
  await page.locator('#datasets article:not([data-builtin]) [data-pick]').click()
  await button('移除本地数据').click()
  await expect(page.locator('#datasets [data-message]')).toContainText('已从本地移除')
  await button('服务器环境').click()
  await reconnect.click()
  await expect(message).toHaveText(failed)
  await expect(badge).toContainText('已断开 · 连接异常')
  await page.reload()
  await page.addScriptTag({ content: host })
  await expect(setup.locator('[data-connection-detail]')).toHaveText(failed)
  await expect(button('手动配置')).toBeDisabled()
  await expect(setup.locator('[name=key]')).toHaveValue(saved.key)
  await capture('error')
  unreachable = false
  await reconnect.click()
  await expect(badge).toHaveAttribute('data-state', 'connected')
  await expect(button('自动调优（L1/L2）')).toBeEnabled()
  await expect(button('GPU 与模型')).toBeEnabled()
  await expect(studio.step('workspace')).toHaveAttribute('data-step', 'done')
  await expect(studio.step('l3')).toHaveAttribute('data-step', 'done')
  await expect(setup.locator('[data-l3] [data-hint]')).toContainText(saved.reference)
  await expect(setupStudio(other).step('l3')).toHaveAttribute('data-step', 'done')
  await expect(other.locator('#navigation [data-page=resources]')).toBeEnabled()
  await capture('restored')
  await button('深度优化（L3）').click()
  await expect(page.locator('#placeholder')).toContainText('暂无优化实验')
  await expect(badge).toContainText('gpu-lab')
  await button('服务器环境').click()
  await studio.open('manage')
  await disconnect.click()
  await expect(badge).toHaveAttribute('data-state', 'disconnected')
  await studio.close()
  mismatch = true
  await reconnect.click()
  await expect(badge).toContainText('待初始化')
  await expect(studio.step('workspace')).toHaveAttribute('data-step', /^(current|later)$/)
  await studio.open('login')
  await expect(studio.inspect).toBeEnabled()
  await studio.close()
  await capture('pending')

  await studio.open('manage')
  await remove.click()
  await expect(page.locator('#notice')).toContainText('允许一次')
  await expect(disconnect).toBeDisabled()
  await expect(message).toContainText('未获得有效批准')
  await expect(badge).toContainText('gpu-lab')
  fixture.approvalStatus = 'allowed'
  await remove.click()
  await expect(badge).toContainText('未配置 SSH')
  await expect(other.locator('#connection')).toContainText('未配置 SSH')
  for (const name of remote) await expect(button(name)).toBeDisabled()
  await studio.open('login')
  for (const field of ['host', 'key', 'site', 'reference']) await expect(setup.locator(`[name=${field}]`)).toHaveValue('')
  await expect(setup.locator('[name=host]')).toBeEditable()
  await studio.tab('advanced')
  await expect(setup.locator('[name=reference]')).toBeVisible()
  await studio.open('assistant')
  await expect(setup.locator('[data-ai-status]')).toContainText('密钥已保存')
  await studio.close()
  await expect(setup.locator('[data-connection]')).toHaveJSProperty('hidden', true)
  await expect(reconnect).toBeHidden()
  await capture('deleted')
  await button('手动配置').click()
  await expect(page.locator('#server [data-active]')).toContainText('未继承启动环境')
  await expect(page.locator('#server [name=key]')).toHaveValue('')
  await page.getByRole('radio', { name: '继承启动环境' }).check()
  await button('恢复启动环境').click()
  await expect(badge).toContainText('待检测')
  await button('深度优化（L3）').click()
  await expect(badge).toContainText('连接异常 · SSH · gpu-inherited')
  await button('服务器环境').click()
  await studio.open('manage')
  await expect(remove).toBeHidden()
  await studio.close()
  unreachable = true
  await reconnect.click()
  await expect(message).toHaveText(failed)
  await expect(badge).toContainText('连接异常 · SSH · gpu-inherited')
  await expect(button('手动配置')).toBeEnabled()
  await studio.open('manage')
  await expect(disconnect).toBeEnabled()
  assert.deepEqual(effects, ['/settings/disconnect', '/settings/disconnect', '/datasets/remove', '/settings/reconnect',
    '/settings/reconnect', '/settings/disconnect', '/settings/reconnect', '/settings/delete', '/settings/save', '/settings/reconnect'])
  assert.deepEqual(offlineReads, [])
  assert.deepEqual(errors, [])
})

test('SGLang setup invalidates stale drafts, enables tuning without a reference and shows comparable results', async t => {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1250, height: 900 } })
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  const revision = '1'.repeat(64)
  const model = '/data/models/Qwen-7B'
  const check = { ok: true, label: 'SGLang', detail: '0.5.22' }
  const ssh = { user: '', host: 'gpu-demo', port: 22, key: '', python: '', sourcePath: '', modelPath: '', site: '', reference: '', runs: '' }
  const deployment = { ready: false, release: '3'.repeat(64), workspace: '/home/worker/.agh/paa/isolated', checks: [] }
  const info = { version: check.detail, checks: [check], python: '/opt/sg/bin/python', models: [{ path: model, name: 'Qwen-7B', ready: true }],
    modelPath: model, tunable: true, gpus: [{ index: 2, name: 'A100', freeMiB: 80400, totalMiB: 80500, busy: false }],
    benchmark: 'sglang.bench_one_batch', source: null, services: [], deepReady: false, deployment }
  const jobs = []
  let settings = { configured: false, revision, port: 22 }
  await openConsole(page, await browserHost(), {
    read(path) {
      if (path === '/settings') return settings
      if (path === '/knowledge/public') return publicKnowledge
      if (path === '/tune/list') return { jobs }
      if (path === '/tune/resources') return info
      if (path === '/l3/status') return { status: 'idle' }
      if (path === '/l3/resources') return { ...info, datasets: [builtin] }
      assert.fail(path)
    },
    execute({ path, body }) {
      if (path === '/setup/inspect') {
        assert.deepEqual(body, ssh)
        return { status: 200, data: info }
      }
      if (path === '/setup/install') {
        assert.deepEqual(body, ssh)
        deployment.ready = true
        deployment.checks = [{ label: '运行器', ok: true, detail: '已校验' }]
        settings = { ...body, ...deployment, managed: true, remote: true, configured: false, revision: '2'.repeat(64) }
        return { status: 200, data: { inspection: info, settings } }
      }
      assert.equal(path, '/tune/start')
      assert.deepEqual(body, { level: 'L2', gpu: 2, python: info.python, model })
      const best = { label: '关闭 CUDA Graph', flags: ['--disable-cuda-graph'], gainPct: 10, throughput: 110 }
      jobs.push({ ...body, id: 'a'.repeat(32), status: 'succeeded', best, trials: [
        { label: '默认基准', flags: [], throughput: 100 }, best,
        { label: 'Triton 注意力', flags: ['--attention-backend', 'triton'], throughput: 92.5 },
        { label: 'FlashInfer 注意力', flags: ['--attention-backend', 'flashinfer'], throughput: null,
          error: '显存不足，请选择较小模型或更大显存的空闲 GPU。', diagnostic: 'exit 1 · OutOfMemoryError · CUDA out of memory · model_runner.py:512' },
      ] })
      return { status: 200, data: jobs[0] }
    },
  })
  const button = name => page.getByRole('button', { name, exact: true })
  const shot = async name => {
    const pane = page.locator('[data-theme]').first()
    assert.ok(await pane.evaluate(el => el.scrollWidth <= el.clientWidth))
    if (process.env.PAA_SCREENSHOTS) await page.screenshot({ path: `${process.env.PAA_SCREENSHOTS}/${name}.png`, animations: 'disabled' })
  }
  await page.setViewportSize({ width: 1100, height: 768 })
  const studio = setupStudio(page)
  const host = studio.root.locator('[name=host]')
  await expect(studio.root).toBeVisible()
  await expect(studio.dismiss).toBeHidden()
  await expect(studio.root.locator('[data-jump]')).toHaveCount(4)
  await expect(studio.step('login')).toBeInViewport({ ratio: 1 })
  await shot('setup-empty')
  await studio.open('login')
  await expect(host).toBeFocused()
  await expect(studio.inspect).toBeInViewport({ ratio: 1 })
  await host.fill('gpu-demo')
  await shot('setup-ssh')
  await studio.open('l3')
  await expect(studio.root.locator('[data-l3] [data-hint]')).toContainText('工作区')
  await expect(studio.root.locator('[data-l3] [data-hint]')).toBeVisible()
  await expect(studio.root.locator('#l3-body')).toBeHidden()
  await studio.open('report')
  const reportCheck = studio.report.locator('[data-inspect]')
  await expect(reportCheck).toBeFocused()
  await reportCheck.click()
  await expect(studio.next).toBeVisible()
  await expect(studio.next).toBeEnabled()
  await expect(studio.report.locator('[data-version]')).toContainText(info.version)
  await expect(studio.root.locator('[data-runtime]')).toHaveText('草稿未生效')
  await expect(studio.root.locator('[data-hardware]')).not.toContainText(info.gpus[0].name)
  await expect(studio.report.locator('[data-gpus]')).toContainText('A100')
  await expect(studio.report.locator('[data-models]')).toContainText(model)
  await shot('setup-report')
  await studio.next.click()
  await expect(studio.heading).toBeFocused()
  await expect(studio.install).toBeEnabled()
  await studio.open('login')
  await host.fill('gpu-different')
  await expect(studio.next).toBeDisabled()
  await studio.open('workspace')
  await expect(studio.install).toBeDisabled()
  await expect(studio.root.locator('[data-deploy]')).toBeHidden()
  await expect(studio.step('workspace')).toHaveAttribute('data-step', 'later')
  await studio.open('login')
  await host.fill('gpu-demo')
  await studio.root.locator('[data-go=openKB]').click()
  await expect(button('公开经验')).toHaveAttribute('aria-current', 'page')
  await expect(page.locator('#kb-items')).toContainText('注意力内核')
  await expect(page.locator('#kb-items')).toContainText('检查 <prefill> 阶段耗时')
  await expect(page.locator('#kb-items prefill')).toHaveCount(0)
  await page.locator('#kb-query').fill('lxe:other')
  await expect(page.locator('#kb-items li strong')).toHaveText('量化矩阵乘法')
  await page.locator('#kb-query').fill('')
  await expect(page.locator('#kb-items li')).toHaveCount(2)
  await shot('knowledge')
  await button('服务器环境').click()
  await expect(host).toHaveValue('gpu-demo')
  await studio.inspect.click()
  await studio.next.click()
  await studio.install.click()
  await expect(studio.root.locator('[data-deploy-checks]')).toBeVisible()
  await expect(studio.root.locator('[data-deploy-checks]')).toContainText('已校验')
  await expect(studio.step('workspace')).toHaveAttribute('data-step', 'done')
  await expect(studio.step('l3')).toHaveAttribute('data-step', 'current')
  await expect(button('自动调优（L1/L2）')).toBeEnabled()
  await shot('setup-workspace')
  await studio.close()
  await page.setViewportSize({ width: 1440, height: 900 })
  await expect(studio.root.locator('[data-hardware]')).toHaveText(`${info.gpus[0].name} × ${info.gpus.length}`)
  await expect(studio.root.locator('[data-runtime]')).toContainText(info.version)
  await shot('setup')
  await page.emulateMedia({ colorScheme: 'dark' })
  await expect(page.locator('[data-theme=dark]').first()).toBeVisible()
  await shot('setup-dark')
  await switchLanguage(page, 'en')
  await englishPanel(page, '#setup')
  await shot('setup-dark-en')
  await switchLanguage(page, 'zh-CN')
  await page.emulateMedia({ colorScheme: 'light' })
  await expect(page.locator('[data-theme=light]').first()).toBeVisible()
  await studio.open('l3')
  await expect(studio.heading).toBeFocused()
  await expect(studio.root.locator('[data-l3] [data-inputs]')).toBeVisible()
  await studio.root.locator('[data-ai-toggle]').click()
  await expect(studio.root.locator('[data-ai-toggle]')).toHaveAttribute('aria-expanded', 'true')
  await expect(studio.heading).toBeFocused()
  await expect(studio.root.locator('[data-ai]')).toBeVisible()
  await studio.close()
  await page.setViewportSize({ width: 1100, height: 768 })
  await button('自动调优（L1/L2）').click()
  const config = page.locator('#tune [data-config]')
  await config.click()
  await page.locator('#tune [name=level]').selectOption('L2')
  await switchTheme(page, 'tune', 'dark')
  await expect(page.locator('#tune [name=level]')).toHaveValue('L2')
  await switchLanguage(page, 'en')
  await expect(page.locator('#tune [name=level]')).toHaveValue('L2')
  await expect(page.locator('#tune [data-start]')).not.toHaveText(/\p{Script=Han}/u)
  await expect(page.locator('#tune [name=level]')).toBeVisible()
  await englishPanel(page, '#tune')
  await switchLanguage(page, 'zh-CN')
  await page.locator('#tune [data-start]').click()
  await expect(page.locator('#tune article')).toContainText('+10.00%')
  await expect(page.locator('#tune .studio-sheet')).toBeHidden()
  await page.setViewportSize({ width: 1440, height: 900 })
  await expect(page.locator('#tune [data-trial="2"]')).toContainText('-7.50%')
  await expect(page.locator('#tune [data-trial="3"]')).toContainText('失败')
  await expect(page.locator('#tune [data-trial="3"]')).not.toContainText('tokens/s')
  await shot('tuning-dark')
  await switchLanguage(page, 'en')
  await expect(page.locator('#tune [data-trial="3"]')).not.toHaveText(/\p{Script=Han}/u)
  await expect(page.locator('#tune article')).toContainText('+10.00%')
  await expect(page.locator('#tune article summary')).toHaveText('View redacted diagnostics')
  if (process.env.PAA_SCREENSHOTS) await page.screenshot({ path: `${process.env.PAA_SCREENSHOTS}/tune-en.png` })
  await englishPanel(page, '#tune')
  await switchLanguage(page, 'zh-CN')
  await switchTheme(page, 'tune', 'light')
  await expect(page.locator('#tune [data-trial="1"]')).toContainText('110')
  await shot('tuning')
  await page.locator('#tune [data-trial="1"]').click()
  const score = page.locator('#tune [data-score]')
  await expect(score).toBeVisible()
  await expect(score).toContainText('--disable-cuda-graph')
  await page.keyboard.press('Escape')
  await expect(page.locator('#tune .studio-sheet')).toBeHidden()
  await page.locator('#tune [data-trial="3"]').click()
  await expect(score).toContainText('显存不足')
  await expect(score).not.toContainText('--disable-cuda-graph')
  await score.locator('summary').click()
  await expect(score.locator('details code')).toContainText('OutOfMemoryError')
  await shot('tune-diagnostic')
  await page.locator('#tune [data-more]').click()
  await page.locator('#tune article summary').click()
  await expect(page.locator('#tune article details code')).toContainText('model_runner.py:512')
  await page.keyboard.press('Escape')
  await page.setViewportSize({ width: 390, height: 844 })
  await shot('mobile-tune')
  await config.click()
  await expect(button('管理评测数据')).toBeVisible()
  await button('公开经验').click()
  await expect(page.locator('#kb-items')).toContainText('注意力内核')
  await shot('mobile-knowledge')
  await button('服务器环境').click()
  await expect(studio.root).toBeVisible()
  await expect(studio.step('workspace')).toHaveAttribute('data-step', 'done')
  await expect(button('自动调优（L1/L2）')).toBeEnabled()
  await shot('mobile-setup')
  await studio.open('report')
  await expect(studio.next).toBeEnabled()
  await shot('mobile-setup-report')
  assert.deepEqual(errors, [])
})

test('DeepSeek setup needs no SSH, keeps reviewed drafts and never submits a plaintext API key', async t => {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage()
  const secret = `sk-${randomBytes(16).toString('hex')}`
  const encoded = Buffer.from(secret).toString('base64')
  const leaks = value => value.includes(secret) || value.includes(encoded)
  const errors = [], reads = [], actions = []
  page.on('console', message => { if (leaks(message.text())) errors.push('API key logged') })
  page.on('pageerror', error => errors.push(leaks(error.message) ? 'API key in error' : error.message))
  const ai = { installed: false, saved: false, version: '1.19.6', external: true }
  const settings = { mode: 'inherit', configured: false, port: 22, revision: 'a'.repeat(64), ai }
  let token
  let pendingReview
  const fixture = {
    approvalPath: '/ai/save', approvalStatus: 'pending',
    read(path) {
      reads.push(path)
      if (path === '/settings') return settings
      if (path === '/ai/status/11111111-1111-4111-8111-111111111111') {
        assert.ok(pendingReview)
        const result = pendingReview
        pendingReview = null
        return result
      }
      assert.equal(path, '/ai/key')
      assert.equal(token, undefined)
      token = randomBytes(16).toString('hex')
      return { token, key: randomBytes(32).toString('base64') }
    },
    execute(input) {
      assert.ok(!leaks(JSON.stringify(input)))
      const { method, path, body, revision } = input
      assert.equal(method, 'POST')
      assert.equal(revision, settings.revision)
      actions.push(path)
      if (path === '/setup/inspect') {
        assert.equal(body.host, 'gpu-draft')
        return { status: 200, data: { checks: [], gpus: [], services: [], models: [], deployment: { checks: [] } } }
      }
      if (path === '/ai/remove' || (path === '/ai/test' && ai.saved)) {
        assert.deepEqual(body, {})
      } else {
        assert.deepEqual(Object.keys(body).sort(), ['payload', 'token'])
        assert.equal(body.token, token)
        assert.ok(Buffer.from(body.payload, 'base64').length > secret.length)
        token = undefined
      }
      if (path === '/ai/test') ai.installed = true
      else {
        assert.ok(path === '/ai/save' || path === '/ai/remove')
        ai.saved = path === '/ai/save'
        settings.revision = (ai.saved ? 'b' : 'c').repeat(64)
      }
      if (path === '/ai/save') {
        pendingReview = { settings, tested: true }
        return { status: 202, data: { job: '11111111-1111-4111-8111-111111111111' } }
      }
      return { status: 200, data: { settings, tested: path !== '/ai/remove' } }
    },
  }
  await openConsole(page, await browserHost(), fixture)
  const studio = setupStudio(page)
  const card = page.locator('#setup [data-ai]')
  const status = card.locator('[data-ai-status]')
  const message = card.locator('[data-message]')
  const key = card.getByLabel('DeepSeek API Key')
  const button = name => page.getByRole('button', { name, exact: true })
  const capture = async name => {
    await card.scrollIntoViewIfNeeded()
    assert.ok(await card.evaluate(el => el.scrollWidth <= el.clientWidth))
    if (process.env.PAA_SCREENSHOTS) await page.screenshot({ path: `${process.env.PAA_SCREENSHOTS}/${name}.png` })
  }
  await studio.open('assistant')
  await expect(status).toContainText('待安装')
  await expect(key).toHaveAttribute('type', 'password')
  await expect(button('测试连接')).toBeDisabled()
  await expect(button('保存配置')).toBeDisabled()
  await expect(button('移除密钥')).not.toBeVisible()
  assert.deepEqual(reads, ['/settings'])
  await button('手动配置').click()
  await expect(page.locator('[data-opencode]')).toContainText('外部 OpenCode')
  await button('服务器环境').click()
  await expect(card).toBeVisible()
  await key.fill(secret)
  await button('测试连接').click()
  await expect(status).toContainText('1.19.6 已安装')
  await expect(message).toContainText('未保存')
  assert.ok(!leaks(await card.textContent()))
  await button('手动配置').click()
  await expect(page.locator('[data-opencode]')).toContainText('已安装')
  await expect(key).toHaveValue('')
  await expect(message).toBeEmpty()
  await button('服务器环境').click()
  const host = page.locator('#setup [name=host]')
  await studio.open('login')
  await host.fill('gpu-draft')
  await studio.inspect.click()
  await studio.next.click()
  await expect(studio.install).toBeEnabled()
  await studio.open('assistant')
  await key.fill(secret)
  await button('保存配置').click()
  await expect(page.locator('#notice')).toContainText('允许一次')
  await expect(button('保存配置')).toBeDisabled()
  await expect(key).toBeDisabled()
  fixture.approvalStatus = 'allowed'
  await expect(status).toContainText('密钥已保存')
  await expect(key).toHaveValue('')
  await expect(button('保存配置')).toBeDisabled()
  await expect(button('测试连接')).toBeEnabled()
  await expect(host).toHaveValue('gpu-draft')
  await expect(studio.install).toBeEnabled()
  await capture('opencode')
  // A rejected replacement must not displace the working key or invalidate the SSH inspection.
  fixture.approvalStatus = 'denied'
  await key.fill(secret)
  await button('保存配置').click()
  await expect(message).toHaveAttribute('data-error', 'true')
  await expect(status).toContainText('密钥已保存')
  await expect(studio.install).toBeEnabled()
  await key.fill('')
  await expect(message).toBeEmpty()
  await button('测试连接').click()
  await expect(message).toContainText('已保存的密钥连接测试通过')
  await page.setViewportSize({ width: 390, height: 844 })
  await capture('mobile-opencode')
  await button('移除密钥').click()
  await expect(status).toContainText('密钥未保存')
  await expect(button('测试连接')).toBeDisabled()
  await expect(button('移除密钥')).not.toBeVisible()
  await expect(host).toHaveValue('gpu-draft')
  await studio.open('workspace')
  await expect(studio.install).toBeVisible()
  await expect(studio.install).toBeEnabled()
  assert.equal(reads.filter(path => path === '/ai/key').length, 3)
  assert.ok(!reads.some(path => leaks(path)))
  assert.deepEqual(actions, ['/ai/test', '/setup/inspect', '/ai/save', '/ai/test', '/ai/remove'])
  assert.deepEqual(errors, [])
})

async function captureAgent(page, target, name) {
  for (const [width, height] of [[390, 844], [1250, 900]]) {
    await page.setViewportSize({ width, height })
    await target.scrollIntoViewIfNeeded()
    assert.ok(await target.evaluate(el => el.scrollWidth <= el.clientWidth), `${name} overflow at ${width}`)
    if (process.env.PAA_SCREENSHOTS) {
      const prefix = width === 390 ? 'mobile-' : ''
      await page.screenshot({ path: `${process.env.PAA_SCREENSHOTS}/${prefix}${name}.png` })
    }
  }
}

async function captureS3(page, target, name) {
  await captureAgent(page, target, name)
  await switchTheme(page, 'experiments', 'dark')
  await captureAgent(page, target, `${name}-dark`)
  await switchTheme(page, 'experiments', 'light')
}

test('S3 on-demand capture tracks live requests, mode-specific reuse, unknown receipts and local history', async t => {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage()
  await page.clock.install()
  const fixture = experiments()
  const { read, writes } = fixture
  const authorization = { auto_capture: true, capture_policy: 'on_demand', candidate_policy: 'research_only' }
  const first = { attempt: 1, mode: 'latency', lines: [8], reason: '核对 <img src=x> 尾部耗时', status: 'checking' }
  const history = [first]
  const automation = { mode: 'autonomous', phase: 'capture_check', attempt: 0, attempts: 3, hours: 6,
    approval: 'manual', ...authorization, capture_result: 'not_applicable', capture_history: history, demand_inflight: true }
  const target = run('14', 3, { ...authorization, control: 'pause', automation,
    s3: { development: { status: 'running', step: 'capture', reason: '过期回放' } } })
  const local = run('13', 3, { ...authorization, control: 'pause', task_managed: true, s3: {
    development: { status: 'running', step: 'capture_analysis', attempt: 1, reason: '分析第 43 行' },
    capture_history: [{ ...first, lines: [43], reason: 'OpenCode 申请', status: 'analysis', actual_mode: 'latency' }],
  } })
  read(api).runs.push(target, local)
  let settings = { configured: false, revision: 'a'.repeat(64) }
  fixture.read = path => path === '/settings' ? settings : read(path)
  await openConsole(page, await browserHost(), fixture)
  await expect(page.locator('#setup')).toBeVisible()
  settings = { configured: true, managed: true, remote: true, ready: true, host: 'gpu-lab', mode: 'ssh',
    revision: 'b'.repeat(64), agent: pinnedAgent }
  await page.getByRole('button', { name: '深度优化（L3）', exact: true }).click()
  const canvas = page.locator('#experiments .specimen').last()
  const panel = page.locator('#automation'), records = panel.locator('#automation-captures')
  const latest = records.locator('details').first()
  const phase = panel.locator('#automation-phase')
  const advance = async (step, inflight) => {
    Object.assign(automation, { phase: step, demand_inflight: inflight })
    await page.clock.fastForward(3500)
  }
  await expect(canvas).toContainText('按需补采 #1 · 核对中')
  await expect(canvas).not.toContainText('过期回放')
  await canvas.locator('[data-open=automation]').click()
  await expect(panel.locator('#automation-capture')).toContainText('投影补采本轮不适用')
  await expect(latest).toContainText('核对 <img src=x> 尾部耗时')
  await expect(records.locator('img')).toHaveCount(0)
  await expect(latest).toContainText('S2 热点行：8')
  await expect(latest).not.toContainText('实际：')
  Object.assign(first, { status: 'analysis', actual_mode: 'latency' })
  await advance('capture_analysis', true)
  await expect(latest).toContainText('实际：离线分析')
  await expect(phase).toHaveText('分析补采结果')
  await captureS3(page, panel, 'demand-analysis')
  const sample = { line: 8, count: 100, bs: 4, total_ms: 1.25, mean_us: 12.5, p50_us: 11, p95_us: 18,
    max_us: 24, ctx_min: 128, ctx_p50: 256, ctx_max: 512 }
  Object.assign(first, { status: 'completed', collected: [8], rows: [sample] })
  await advance('coding', false)
  await expect(latest).toContainText('100 次调用 · 批量 4 · 总计 1.25 ms')
  await expect(latest).toContainText('均值 12.5 · P50 11 · P95 18 · 最大 24')
  await expect(latest).toContainText('128 / 256 / 512')
  await latest.locator('summary').click()
  const second = { attempt: 1, mode: 'replay', actual_mode: 'replay', lines: [8], status: 'replay', reason: '独立复测' }
  history.push(second)
  await advance('capture', true)
  await expect(latest).toContainText('GPU 回放中')
  await expect(records.locator('details').last().locator('.capture-stats')).toBeHidden()
  await expect(phase).toHaveText('在本轮 GPU 上补采数据')
  Object.assign(second, { status: 'completed', collected: [8], rows: [{ ...sample, p95_us: 21 }] })
  history.push({ attempt: 1, mode: 'replay', actual_mode: 'replay', lines: [8, 43], status: 'completed',
    reason: '对比两个热点', collected: [43], reused: [8], rows: [{ ...sample, line: 43, p95_us: 19 }] })
  await advance('coding', false)
  await expect(latest).toContainText('新增行：43 · 复用行：8')
  await expect(latest).toContainText('P95 21')
  await expect(latest).not.toContainText('P95 18')
  await expect(latest).toContainText('P95 19')
  await expect(canvas).toContainText('复用 1 行')
  await captureS3(page, records, 'demand-partial-reuse')
  history.push({ attempt: 1, mode: 'replay', actual_mode: 'replay', lines: [43], status: 'reused',
    reason: '核对已有回放', reused: [43] })
  await advance('coding', false)
  await expect(latest).toContainText('全部复用')
  await expect(latest).toContainText('P95 19')
  await expect(latest).not.toContainText('新增行')
  await expect(panel.locator('#automation-budget')).toContainText('已提交检查 0 / 3 次')
  await expect(phase).toContainText('第 1 版')
  history.push({ attempt: 1, mode: 'latency', actual_mode: 'replay', lines: [51], status: 'unknown',
    reason: '原始追踪未保留' })
  Object.assign(target, { status: 'needs_human', control: 'resume' })
  await advance('held', true)
  await expect(latest).toContainText('申请：耗时分布 · 实际：GPU 回放')
  await expect(phase).toContainText('补采结果未知，不能续跑')
  await expect(canvas.locator('[data-stage-action]')).toBeHidden()
  await captureS3(page, latest, 'demand-unknown')
  await page.locator('[data-experiment-tab=stage]').click()
  await expect(page.locator('#stage-action')).toBeHidden()
  await expect(page.locator('#stage-detail')).not.toContainText('过期回放')
  await selectRun(page, '13')
  await expect(page.locator('#stage-detail')).toContainText('分析第 43 行')
  await expect(page.locator('#stage-captures')).toContainText('OpenCode 申请')
  await expect(page.locator('#stage-captures')).not.toContainText('独立复测')
  await expect(canvas).toContainText('按需补采 #1 · 分析中')
  await expect(panel).toBeHidden()
  assert.deepEqual(writes, [])
})

test('S3 distinguishes idle drafts, confirmed GPU timeouts and uncertain SSH results', async t => {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage()
  await page.clock.install()
  const fixture = experiments()
  const { read, writes } = fixture
  const hash = '9'.repeat(64)
  const retryHash = '8'.repeat(64), packageDigest = '7'.repeat(64)
  const drafts = { 'plan.json': '{}', 'patch.py': 'def apply(): pass', 'functions.py': 'def test(): pass' }
  const automation = { mode: 'autonomous', approval: 'manual', phase: 'coding', attempt: 0, attempts: 1, hours: 6,
    detail: '正在编写第 1 版补丁', history: [] }
  const item = run('12', 3, { control: 'pause', candidate_policy: 'research_only', automation })
  read(api).runs.push(item)
  const repair = { ...automation, phase: 'repair', detail: '根据上版反馈修复', attempt: 2, attempts: 3, drafts,
    history: [{ attempt: 1, status: 'coding', detail: '历史编写记录' },
      { attempt: 2, status: 'failed', detail: '实测未通过', hasDrafts: true }] }
  read(api).runs.push(run('11', 3, { control: 'pause', candidate_policy: 'research_only', automation: repair }))
  let settings = { configured: false, revision: 'a'.repeat(64) }
  const configured = { configured: true, managed: true, remote: true, ready: true, host: 'gpu-lab', mode: 'ssh',
    revision: 'b'.repeat(64), agent: pinnedAgent }
  fixture.read = path => path === '/settings' ? settings : read(path)
  fixture.execute = ({ method, path, body }) => {
    writes.push({ method, path, body })
    if (path === '/agent/decision') {
      Object.assign(automation, { phase: 'measuring', inflight: true, detail: '正在实测' })
      return { status: 200, data: { ok: true } }
    }
    assert.equal(path, `${api}/12/resume`)
    Object.assign(item, { status: 'running', control: 'pause' })
    Object.assign(automation, { phase: automation.attempt ? 'validating' : 'coding', detail: '已恢复' })
    return { status: 200, data: { status: 'running' } }
  }
  await openConsole(page, await browserHost(), fixture)
  await expect(page.locator('#setup')).toBeVisible()
  settings = configured
  await page.getByRole('button', { name: '深度优化（L3）', exact: true }).click()
  const panel = page.locator('#automation'), phase = panel.locator('#automation-phase')
  const budget = panel.locator('#automation-budget'), canvas = page.locator('#experiments .specimen').last()
  const start = page.locator('#start-stage'), action = page.locator('#experiments [data-stage-action]')
  const approve = panel.locator('#approve-patch'), reviewed = panel.locator('#patch-reviewed')
  const progress = async (next, fields, state = {}) => {
    Object.assign(item, state)
    Object.assign(automation, fields, { phase: next })
    await page.clock.fastForward(3500)
  }
  const stopped = { status: 'needs_human', control: 'resume' }
  await expect(canvas).toContainText('编写补丁 · 第 1 版')
  await expect(canvas).toContainText('已提交检查 0 / 1 次')
  await canvas.locator('[data-open=automation]').click()
  await expect(budget).toContainText('已提交检查 0 / 1 次')
  await expect(panel.locator('#attempt-history')).toBeHidden()
  await panel.locator('#automation-rules summary').click()
  await expect(panel).toContainText('每次 GPU 开发实测最多 30 分钟')
  await captureS3(page, panel, 'agh-writing')
  await panel.locator('#automation-rules summary').click()
  await progress('idle_timeout', { detail: '未读到新资料，也未生成新草稿。' }, stopped)
  await expect(phase).toContainText('连续 10 分钟无进展')
  await expect(canvas.locator('h2')).toContainText('开发已停止')
  await expect(budget).toContainText('已提交检查 0 / 1 次')
  await expect(panel).not.toContainText('第 0 版')
  await expect(approve).toBeHidden()
  await captureS3(page, panel, 'agh-idle-timeout')
  await page.locator('[data-experiment-tab=stage]').click()
  await expect(page.locator('#stage-action-copy')).toContainText('未完成的草稿不计次')
  await start.click()
  await expect(phase).toContainText('第 1 版')
  await progress('validating', { attempt: 1, drafts, detail: '检查结构' })
  await expect(canvas).toContainText('已提交检查 1 / 1 次')
  await page.locator('[data-experiment-tab=automation]').click()
  await expect(budget).toContainText('已提交检查 1 / 1 次')
  await captureS3(page, panel, 'agh-validating')
  await progress('approval', { hash, detail: '请审批' })
  await reviewed.check()
  await approve.click()
  await expect(phase).toHaveText('实测补丁效果')
  const diagnostic = 'GPU 开发实测超过 30 分钟，已停止。\n  <img src=x> 运行日志\n' + 'kernel_'.repeat(12)
  await progress('probe_timeout', { hash: '', inflight: false, detail: diagnostic, logs: ['开始实测', diagnostic],
    history: [{ attempt: 1, status: 'timeout', detail: diagnostic, hasDrafts: true, digest: packageDigest }] }, stopped)
  await expect(phase).toContainText('已确认停止')
  await expect(page.locator('#notice')).not.toContainText('等待实测')
  await expect(canvas.locator('h2')).toContainText('GPU 实测超时')
  await expect(approve).toBeHidden()
  await panel.locator('#automation-log summary').click()
  for (const field of ['#automation-detail', '#attempt-list article p:first-of-type', '#automation-log pre', '#stage-detail .capture-summary']) {
    const content = page.locator(field)
    await expect(content).toHaveCSS('white-space', 'pre-wrap')
    assert.ok((await content.textContent()).includes(diagnostic))
    await expect(content.locator('img')).toHaveCount(0)
  }
  await expect(panel.locator('#attempt-history')).toContainText('第 1 版 · GPU 实测超时')
  await captureS3(page, panel, 'agh-probe-timeout')
  await page.locator('[data-experiment-tab=stage]').click()
  await expect(page.locator('#stage-action-copy')).toContainText('重新检查同一版补丁，重新审批后再实测，不重复计次')
  await start.click()
  await expect(phase).toHaveText('检查候选文件')
  await progress('approval', { hash: retryHash, detail: '请重新审批' })
  await page.locator('[data-experiment-tab=automation]').click()
  await expect(reviewed).toBeVisible()
  await expect(reviewed).not.toBeChecked()
  await expect(approve).toBeDisabled()
  await reviewed.check()
  await approve.click()
  await expect(phase).toHaveText('实测补丁效果')
  await progress('held', { inflight: true, detail: 'SSH 连接中断，无法确认远端状态。',
    history: [{ attempt: 1, status: 'unknown', hasDrafts: true, digest: packageDigest, detail: '未收到回执' }] }, stopped)
  await expect(phase).toContainText('不能重试')
  await expect(action).toBeHidden()
  await expect(panel.locator('#attempt-history')).toContainText('执行状态未知')
  await captureS3(page, panel, 'agh-uncertain')
  await page.locator('[data-experiment-tab=stage]').click()
  await expect(page.locator('#stage-action')).toBeHidden()
  await selectRun(page, '11')
  await page.locator('[data-experiment-tab=automation]').click()
  await expect(phase).toContainText('修复补丁 · 第 3 版')
  await expect(budget).toContainText('已提交检查 2 / 3 次')
  await expect(panel.locator('#patch-title')).toContainText('第 2 版 · 已提交补丁')
  await expect(panel.locator('#attempt-history')).toContainText('第 1 版 · 编写补丁')
  await expect(approve).toBeHidden()
  await captureS3(page, panel, 'agh-repair')

  const upstream = read(api).runs.find(row => row.run_id === '03')
  Object.assign(upstream.s3.development, { step: 'coding', attempt: 1 })
  await selectRun(page, '03')
  await expect(canvas).toContainText('编写补丁和测试 · 第 1 版')
  await expect(canvas).toContainText('已提交检查 0 / 3 次')
  const reason = '连续 10 分钟无进展，已保留草稿。\n  <em>诊断</em>'
  Object.assign(upstream, stopped, { reason: '开发停止' })
  Object.assign(upstream.s3.development, { status: 'held', step: 'hold', attempt: 0, reason })
  await page.clock.fastForward(3500)
  await expect(canvas.locator('p.diagnostic')).toHaveText(reason)
  await expect(page.locator('#stage-detail .dev-reason')).toHaveCSS('white-space', 'pre-wrap')
  await expect(page.locator('#stage-detail')).toContainText('已提交检查 0 / 3 次')
  await expect(page.locator('#stage-detail em')).toHaveCount(0)
  await captureS3(page, page.locator('#stage-detail'), 'opencode-held')
  const resume = { method: 'POST', path: `${api}/12/resume`, body: {} }
  const decision = { method: 'POST', path: '/agent/decision', body: { runId: '12', hash, decision: 'approve' } }
  assert.deepEqual(writes, [resume, decision, resume, { ...decision, body: { ...decision.body, hash: retryHash } }])
})

test('AGH probes the selected model before saving, without using a legacy key or losing SSH edits', async t => {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage()
  const job = '11111111-1111-4111-8111-111111111111'
  const ai = { installed: true, saved: true, version: '1.19.6', external: true }
  const agent = { engine: 'agh', route: '', model: '', owner: true, ready: false }
  const models = [
    { route: 'denied', model: 'model-a', api: 'openai' },
    { route: 'route-b', model: 'model-a', api: 'openai', default: true, contextWindow: 128000, maxOutputTokens: 4096 },
    { route: 'route-a', model: 'model-a', api: 'openai' },
    { route: 'offline', model: 'model-b', api: 'openai', unavailable: 'no-credential' },
  ]
  let settings = { configured: false, mode: 'inherit', port: 22, revision: 'a'.repeat(64), agent, ai }
  let result, polls = 0
  const actions = [], reads = [], errors = []
  page.on('pageerror', error => errors.push(error.message))
  await openConsole(page, await browserHost(), {
    approvalPath: '/agent/test',
    query(path) {
      reads.push(path)
      if (path === '/settings') return { status: 200, data: settings }
      if (path === '/agent/models') return { status: 200, data: { models } }
      assert.equal(path, `/ai/status/${job}`)
      if (++polls === 1) return { status: 202, data: { job } }
      return result
    },
    execute({ path, body, method, revision }) {
      assert.equal(method, 'POST')
      assert.equal(revision, settings.revision)
      if (path === '/setup/inspect') {
        assert.equal(body.host, 'gpu-draft')
        return { status: 200, data: { checks: [], gpus: [], services: [], models: [], deployment: { checks: [] } } }
      }
      actions.push({ path, body })
      if (body.engine === 'opencode') {
        settings = { ...settings, revision: 'c'.repeat(64), agent: { ...settings.agent, engine: 'opencode' } }
        return { status: 200, data: { settings, tested: false } }
      }
      if (path === '/agent/test') result = { status: 200, data: { settings, tested: true } }
      else if (body.route === 'denied') result = { status: 422, data: { detail: '模型拒绝了测试请求' } }
      else {
        settings = { ...settings, revision: 'b'.repeat(64), agent: { ...agent, ...body, ready: true } }
        result = { status: 200, data: { settings, tested: true } }
      }
      return { status: 202, data: { job } }
    },
  })
  const button = name => page.getByRole('button', { name, exact: true })
  const studio = setupStudio(page)
  const card = page.locator('#setup [data-ai]')
  const mode = card.getByLabel('助手引擎'), model = card.getByRole('combobox', { name: 'AGH 模型' })
  const selected = model.locator('option:checked'), info = card.locator('#agent-info')
  const key = card.getByLabel('DeepSeek API Key')
  const status = card.locator('[data-ai-status]'), message = card.locator('[data-message]')
  const probe = button('测试模型'), save = button('测试并保存')
  const host = page.locator('#setup [name=host]')
  await expect(mode).toBeHidden()
  assert.ok(!reads.includes('/agent/models'))
  await studio.open('assistant')
  await expect(mode).toHaveValue('agh')
  await expect(key).toBeHidden()
  await expect(card).not.toContainText(/工作区|会话|grants grant/)
  await expect(selected).toHaveText('默认 · route-b / model-a')
  await expect(info).toContainText(/上下文 128,?000 tokens · 最大输出 4,?096 tokens/)
  const offline = model.locator('option').filter({ hasText: 'offline' })
  await expect(offline).toContainText('缺少凭据')
  await expect(offline).toHaveJSProperty('disabled', true)
  await studio.open('login')
  await host.fill('gpu-draft')
  await studio.inspect.click()
  await studio.next.click()
  await expect(studio.install).toBeEnabled()
  await studio.open('assistant')
  await expect(selected).toContainText('route-b / model-a')
  assert.deepEqual(actions, [])
  await probe.click()
  await expect(page.locator('#notice')).toContainText('允许一次')
  await expect(page.locator('#notice')).toContainText('正在测试 AGH')
  await expect(host).toBeDisabled()
  await expect(save).toBeDisabled()
  await expect(message).toContainText('本次测试未保存')
  const defaults = { engine: 'agh', route: 'route-b', model: 'model-a' }
  assert.deepEqual(actions[0], { path: '/agent/test', body: defaults })
  await expect(status).toContainText('待配置')
  await model.selectOption({ label: 'denied / model-a' })
  await expect(info).not.toContainText('tokens')
  await save.click()
  await expect(message).toContainText('模型拒绝了测试请求')
  await expect(status).toContainText('待配置')
  await expect(key).toBeHidden()
  await expect(mode).toHaveValue('agh')
  await studio.close()
  await expect(mode).toBeHidden()
  await studio.open('assistant')
  await expect(selected).toHaveText('denied / model-a')
  await model.selectOption({ label: 'route-a / model-a' })
  await save.click()
  await expect(status).toContainText('route-a / model-a')
  await expect(message).toContainText('已保存 AGH')
  await expect(host).toHaveValue('gpu-draft')
  await expect(studio.install).toBeEnabled()
  await captureAgent(page, card, 'agh-settings')
  await page.emulateMedia({ colorScheme: 'dark' })
  await expect(page.locator('[data-theme="dark"]').first()).toBeVisible()
  await captureAgent(page, card, 'agh-settings-dark')
  await button('手动配置').click()
  await expect(page.locator('[data-opencode]')).toContainText('route-a / model-a')
  await button('服务器环境').click()
  await expect(selected).toHaveText('route-a / model-a')
  await mode.selectOption('opencode')
  await expect(key).toBeHidden()
  await expect(status).toContainText('AGH 模型已保存')
  await button('切换到 OpenCode').click()
  await expect(key).toBeVisible()
  await expect(status).toContainText('密钥已保存')
  await expect(host).toHaveValue('gpu-draft')
  assert.deepEqual(actions.slice(1), [
    { path: '/agent/save', body: { ...defaults, route: 'denied' } },
    { path: '/agent/save', body: { ...defaults, route: 'route-a' } },
    { path: '/agent/save', body: { engine: 'opencode' } },
  ])
  assert.equal(polls, 4)
  assert.ok(!reads.includes('/ai/key'))
  await button('手动配置').click()
  const modelReads = () => reads.filter(path => path === '/agent/models').length
  const before = modelReads()
  settings = { ...settings, revision: 'd'.repeat(64), agent: { ...agent, owner: false } }
  await page.locator('#server [data-action=reload]').click()
  await expect(page.locator('[data-opencode]')).toContainText('仅所有者可用')
  await button('服务器环境').click()
  await expect(card.locator('[data-owner-note]')).toBeVisible()
  await expect(model).toBeDisabled()
  await expect(model.locator('option')).toHaveCount(0)
  await expect(button('刷新列表')).toBeDisabled()
  assert.equal(modelReads(), before)
  await expect(save).toBeDisabled()
  await expect(probe).toBeDisabled()
  assert.deepEqual(errors, [])
})

test('AGH pins the confirmed default across reload and never substitutes a changed or removed account', async t => {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage()
  const host = await browserHost()
  const first = { route: 'primary', model: 'same-model', api: 'openai' }
  const other = { ...first, route: 'secondary', default: true }
  const agent = { engine: 'agh', owner: true, ready: false, route: '', model: '', legacyDefault: true }
  let settings = { configured: false, mode: 'inherit', revision: 'a'.repeat(64), agent }
  let models = [{ ...first, default: true }]
  const actions = []
  await openConsole(page, host, {
    read(path) {
      if (path === '/settings') return settings
      assert.equal(path, '/agent/models')
      return { models }
    },
    execute({ path, body }) {
      actions.push({ path, body })
      settings = { ...settings, revision: 'b'.repeat(64), agent: { ...body, owner: true, ready: true } }
      return { status: 200, data: { settings, tested: true } }
    },
  })
  const card = page.locator('#setup [data-ai]')
  const picker = card.getByRole('combobox', { name: 'AGH 模型' })
  const selected = picker.locator('option:checked'), info = card.locator('#agent-info')
  const button = name => card.getByRole('button', { name, exact: true })
  const refresh = button('刷新列表'), testModel = button('测试模型'), save = button('测试并保存')
  await setupStudio(page).open('assistant')
  await expect(card.getByText(/旧版默认模型未记录具体账户/)).toBeVisible()
  await expect(selected).toHaveText('默认 · primary / same-model')
  await save.click()
  await expect(card.locator('[data-message]')).toContainText('已保存 AGH')
  await expect(card.getByText(/旧版默认模型未记录具体账户/)).toBeHidden()
  const saved = { path: '/agent/save', body: { engine: 'agh', route: 'primary', model: 'same-model' } }
  assert.deepEqual(actions, [saved])
  models = [other, first]
  await page.reload()
  await page.addScriptTag({ content: host })
  await setupStudio(page).open('assistant')
  await expect(selected).toHaveText('primary / same-model')
  await expect(testModel).toBeEnabled()
  models = [other, { ...first, unavailable: 'no-credential' }]
  await refresh.click()
  await expect(selected).toContainText('primary / same-model · 不可用')
  await expect(info).toContainText('补充凭据')
  await expect(testModel).toBeDisabled()
  await expect(save).toBeDisabled()
  await captureAgent(page, card, 'agh-unavailable')
  models = [other]
  await refresh.click()
  await expect(selected).toHaveText('已移除 · primary / same-model')
  await expect(info).toContainText('已不在 AGH 列表中')
  await expect(testModel).toBeDisabled()
  await expect(save).toBeDisabled()
  await picker.selectOption({ label: '默认 · secondary / same-model' })
  await expect(save).toBeEnabled()
  await expect(card.locator('[data-ai-status]')).toContainText('primary / same-model')
  models = [first, { ...other, default: false }]
  await refresh.click()
  await expect(selected).toHaveText('secondary / same-model')
  assert.deepEqual(actions, [saved])
})

test('AGH catalog refresh recovers from missing trust and ignores late lists after navigation', async t => {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage()
  const settings = { configured: false, mode: 'inherit', revision: 'a'.repeat(64),
    agent: { engine: 'agh', owner: true, ready: false, route: '', model: '' } }
  const late = Promise.withResolvers()
  let result = late.promise, reads = 0
  const actions = []
  await openConsole(page, await browserHost(), {
    query(path) {
      if (path === '/settings') return { status: 200, data: settings }
      assert.equal(path, '/agent/models')
      reads++
      return result
    },
    execute({ path, body }) {
      actions.push({ path, body })
      return { status: 200, data: { settings, tested: true } }
    },
  })
  const card = page.locator('#setup [data-ai]')
  const picker = card.getByRole('combobox', { name: 'AGH 模型' })
  const info = card.locator('#agent-info')
  const button = name => page.getByRole('button', { name, exact: true })
  const refresh = button('刷新列表'), save = button('测试并保存')
  await setupStudio(page).open('assistant')
  await expect.poll(() => reads).toBe(1)
  await expect(picker).toBeDisabled()
  await expect(save).toBeDisabled()
  await button('手动配置').click()
  result = { status: 403, data: { detail: '模型访问未授权' } }
  await button('服务器环境').click()
  await expect(info).toContainText('模型访问未授权')
  await expect(info).toContainText('信任')
  await expect(save).toBeDisabled()
  result = { status: 200, data: { models: [] } }
  await refresh.click()
  await expect(info).toContainText('请先在 AGH 中配置模型账户')
  const model = { route: 'current', model: 'model-b', api: 'openai' }
  result = { status: 200, data: { models: [model] } }
  await refresh.click()
  await expect(info).toContainText('未指定默认模型')
  await expect(save).toBeDisabled()
  await picker.selectOption({ label: 'current / model-b' })
  late.resolve({ status: 200, data: { models: [{ ...model, route: 'stale', default: true }] } })
  await button('测试模型').click()
  await expect(card.locator('[data-message]')).toContainText('本次测试未保存')
  assert.deepEqual(actions, [{ path: '/agent/test', body: { engine: 'agh', route: 'current', model: 'model-b' } }])
  await expect(picker.locator('option:checked')).toHaveText('current / model-b')
  await expect(save).toBeEnabled()
})

test('managed L3 checks consent and budgets, displays live untrusted drafts and binds each decision to its digest', async t => {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage()
  await page.clock.install()
  const errors = [], writes = [], keys = [], runs = []
  page.on('pageerror', error => errors.push(error.message))
  const agent = pinnedAgent
  const config = { configured: true, managed: true, ready: true, remote: true, host: 'gpu-lab', mode: 'ssh', port: 22, agent }
  let settings = { configured: false, revision: '0'.repeat(64), agent }
  const first = 'a'.repeat(64), second = 'b'.repeat(64), third = 'c'.repeat(64)
  const drafts = { 'plan.json': '{\"title\":\"<em>算子</em>\"}', 'patch.py': '# <img src=x>\\nprint(1)', 'functions.py': '# <svg>test</svg>' }
  const automation = { mode: 'autonomous', phase: 'analysis', attempts: 5, attempt: 0, hours: 24, auto_capture: true,
    detail: '正在分析 <em>热点</em>', logs: ['开始分析', '<strong>日志</strong>'] }
  const history = [
    { attempt: 1, status: 'invalid', detail: '缺少方案', hasDrafts: false },
    { attempt: 2, status: 'failed', detail: '精度不达标 <img src=x>', hasDrafts: true, candidate: 'DEV_2', digest: second, approvedAt: 1767225600 },
    { attempt: 3, status: 'validating', detail: '核对候选结构', hasDrafts: true },
  ]
  const autoId = '20261223-api-' + 'a'.repeat(24)
  const auto = { ...automation, approval: 'auto', attempt: 3, attempts: 3, hours: 6, phase: 'validating', auto_capture: false, detail: '核对候选结构',
    history, drafts: { ...drafts, 'patch.py': '# 当前版本' } }
  const reads = [], late = Promise.withResolvers()
  let delayed, reading = false
  const legacy = run('10', 3, { status: 'paused', control: 'resume', auto_capture: false,
    automation: { mode: 'reuse', phase: 'paused', hours: 6 } })
  runs.push(legacy)
  const fixture = {
    keys,
    read(path) {
      if (path === '/settings') return settings
      if (path === '/agent/models') return { models: [{ route: agent.route, model: agent.model, api: 'openai', default: true }] }
      if (path === api) return { runs }
      if (path === '/v1/models') return { models: [{ id: small, quant: 'BF16' }] }
      if (path.startsWith(`${api}/preflight?`)) return { ready: true }
      if (path.startsWith('/agent/attempt/')) {
        reads.push(path)
        if (path === `/agent/attempt/${autoId}/3`) return late.promise
        assert.equal(path, `/agent/attempt/${autoId}/2`)
        return { drafts }
      }
      const [id, suffix] = path.slice(api.length + 1).split('/')
      const item = runs.find(row => row.run_id === id)
      assert.ok(item, path)
      if (suffix === 'report') return { run_id: id, evidence: {} }
      if (id === '10') return item
      if (id === autoId) return { ...item, automation: auto }
      if (delayed) { reading = true; return delayed.promise }
      return { ...item, automation }
    },
    execute({ path, method, revision, body, key }) {
      assert.equal(method, 'POST')
      assert.equal(revision, settings.revision)
      writes.push({ path, body })
      if (path === api) {
        keys.push(key)
        const item = run(body.approval === 'auto' ? autoId : '11', 3, {
          status: 'needs_human', control: 'resume', candidate_policy: 'research_only', auto_capture: body.auto_capture,
          s3: { screening_ready: true, development: body.auto_capture ? { step: 'capture_check', status: 'running' } : null },
        })
        runs.push(item)
        return { status: 201, data: item }
      }
      if (path === `${api}/10/resume`) {
        Object.assign(legacy, { control: 'pause', status: 'running' })
        legacy.automation.phase = 'review'
        return { status: 200, data: { status: 'running' } }
      }
      assert.equal(path, '/agent/decision')
      automation.phase = body.decision === 'approve' ? 'measuring' : 'rejected'
      return { status: 200, data: { ok: true } }
    },
  }
  await openConsole(page, await browserHost(), fixture)
  const button = name => page.getByRole('button', { name, exact: true })
  const newRun = button('新建实验'), submit = button('提交任务')
  const dialog = page.locator('#create-dialog'), autoCapture = dialog.locator('#create-auto-capture')
  const consent = dialog.locator('#source-consent'), panel = page.locator('#automation')
  const approval = dialog.getByLabel('补丁审批方式'), execution = dialog.locator('#execution-consent')
  const approved = panel.locator('#patch-reviewed'), approve = button('批准并实测'), reject = button('拒绝此补丁')
  const phase = panel.locator('#automation-phase')
  await expect(page.locator('#setup')).toBeVisible()
  let revision = 0
  async function open(overrides) {
    settings = { ...config, ...overrides, revision: String(++revision).repeat(64) }
    await button('深度优化（L3）').click()
    await newRun.click()
    await expect(dialog).toBeVisible()
    await expect(dialog.locator('option[value=reuse]')).toHaveCount(0)
  }
  for (const owner of [true, false]) {
    settings = { ...config, agent: { ...agent, ready: false, owner }, revision: String(++revision).repeat(64) }
    await button('深度优化（L3）').click()
    await button('配置 AGH 助手').click()
    await expect(page.locator('#setup [data-engine]')).toBeFocused()
    if (!owner) await expect(button('测试模型')).toBeDisabled()
  }
  for (const unavailable of [{ managed: false }, { remote: false }, { agent: { ...agent, owner: false } }]) {
    await open(unavailable)
    await expect(submit).toBeDisabled()
    await expect(consent).toBeHidden()
    await expect(dialog.locator('#optimization-note')).toContainText(unavailable.agent ? '仅 AGH 所有者' : '需要托管 SSH')
    await button('取消').click()
  }
  await open({ agent: { ...agent, engine: 'opencode' } })
  await expect(dialog.locator('#optimization-note')).toContainText('SSH 模式下仅支持复核')
  await expect(dialog.locator('#optimization-setup')).toHaveText('配置 AGH 助手')
  await expect(submit).toBeDisabled()
  await button('取消').click()
  assert.deepEqual(writes, [])
  await open({})
  await button('取消').click()
  await page.locator('#experiments [data-open="automation"]').click()
  await expect(panel).toContainText('复用已有候选（历史实验）')
  await expect(panel.locator('#automation-capture')).toBeEmpty()
  await page.locator('[data-experiment-tab=stage]').click()
  await expect(page.locator('#stage-detail')).toContainText('S3 候选筛选')
  await expect(page.locator('#stage-action-copy')).toContainText('按本次复用策略继续')
  await page.locator('#start-stage').click()
  await expect(page.locator('#notice')).toHaveText('已提交续跑请求。')
  assert.deepEqual(writes, [{ path: `${api}/10/resume`, body: {} }])
  await newRun.click()
  await expect(autoCapture).toHaveValue('once')
  await expect(approval).toHaveValue('manual')
  await expect(execution).toBeHidden()
  await expect(consent).not.toBeChecked()
  await expect(submit).toBeDisabled()
  await expect(dialog.locator('#optimization-model')).toHaveText('route-a / model-a')
  await expect(dialog.getByLabel('提交检查上限（1–5 次）')).toBeVisible()
  await expect(dialog.locator('#development-hint')).toContainText('补丁提交并进入检查才计次')
  await expect(dialog.locator('#development-hint')).toContainText('连续 10 分钟无进展')
  await expect(dialog.locator('#development-hint')).toContainText('每次 GPU 开发实测最多 30 分钟')
  await expect(dialog.locator('#budget-hint')).toContainText('确认暂停或自动推进因报错停止后不再计时，继续运行时沿用剩余时限')
  await expect(dialog.locator('#budget-hint')).toContainText('等待审批仍计时')
  await expect(dialog.locator('#attempts')).toHaveValue('3')
  await expect(dialog.locator('#hours')).toHaveValue('6')
  await consent.check()
  await autoCapture.selectOption('off')
  await expect(submit).toBeEnabled()
  await expect(consent).toBeChecked()
  await autoCapture.selectOption('once')
  await dialog.locator('#attempts').fill('6')
  await expect(submit).toBeDisabled()
  await dialog.locator('#attempts').fill('5')
  await dialog.locator('#hours').fill('25')
  await expect(submit).toBeDisabled()
  await dialog.locator('#hours').fill('24')
  await dialog.locator('#create-gpus').fill('2')
  await expect(consent).not.toBeChecked()
  await consent.check()
  await dialog.locator('#create-gpus').fill('1')
  await expect(consent).not.toBeChecked()
  await consent.check()
  await expect(submit).toBeEnabled()
  await captureAgent(page, dialog, 'agh-create')
  await switchTheme(page, 'experiments', 'dark')
  await captureAgent(page, dialog, 'agh-create-dark')
  await switchTheme(page, 'experiments', 'light')
  await submit.click()
  await expect(phase).toHaveText('分析性能热点与源码')
  await page.locator('[data-experiment-tab="automation"]').click()
  await expect(panel).toContainText('逐版人工审批')
  assert.deepEqual(writes[1], { path: api, body: { model: small, gpu_num: 1, objective: 'tpot',
    optimization: 'autonomous', attempts: 5, hours: 24, sourceConsent: 'yes', approval: 'manual', auto_capture: true } })
  await expect(panel.locator('#automation-capture')).toContainText('已授权（最多一次）')
  await expect(panel).not.toContainText('补采证据可用')
  for (const [step, label] of [['lookup', '查阅公开知识库'], ['capture_check', '核对补采条件'],
    ['capture', '在本轮 GPU 上补采数据'], ['capture_analysis', '分析补采结果']]) {
    Object.assign(automation, { phase: step, detail: `实时进度 <${step}>` })
    await page.clock.fastForward(3500)
    await expect(phase).toHaveText(label)
    await expect(page.locator('#stage-detail')).toContainText(label)
    await expect(page.locator('#stage-detail')).toContainText(`实时进度 <${step}>`)
    if (step !== 'capture_check') await expect(page.locator('#stage-detail')).not.toContainText('核对补采条件')
    await expect(page.locator('#experiments .specimen h2').last()).toContainText(label)
    await expect(button('删除任务')).toBeDisabled()
  }
  await captureAgent(page, panel, 'agh-capture-analysis')
  Object.assign(automation, { phase: 'coding', capture_result: 'available', detail: '正在编写新补丁' })
  await page.clock.fastForward(3500)
  await expect(panel).toContainText('补采证据可用')
  await expect(page.locator('#stage-detail')).toContainText('补采证据可用')
  await expect(page.locator('#stage-detail')).not.toContainText('核对补采条件')
  await expect(button('删除任务')).toBeDisabled()
  await expect(page.locator('#start-stage')).toBeHidden()
  await panel.getByText('最近运行日志').click()
  await expect(panel).toContainText('<strong>日志</strong>')
  Object.assign(automation, { phase: 'approval', attempt: 1, hash: first, detail: '请核对草稿', drafts: { 'patch.py': drafts['patch.py'] } })
  await page.clock.fastForward(3500)
  await expect(panel).toContainText('只能拒绝此版本')
  await expect(approve).toBeDisabled()
  await expect(reject).toBeEnabled()
  automation.drafts = drafts
  await page.clock.fastForward(3500)
  await expect(approved).toBeVisible()
  for (const [name, content] of Object.entries(drafts)) {
    await panel.getByText(name, { exact: true }).click()
    await expect(panel.getByText(content, { exact: true })).toBeVisible()
  }
  await expect(panel.locator('em, img, svg, pre strong')).toHaveCount(0)
  await expect(approve).toBeDisabled()
  await approved.check()
  await expect(approve).toBeEnabled()
  await captureAgent(page, panel, 'agh-approval')
  Object.assign(automation, { hash: second, attempt: 2 })
  await page.clock.fastForward(3500)
  await expect(panel).toContainText(second)
  await expect(approved).not.toBeChecked()
  await expect(approve).toBeDisabled()
  await approved.check()
  await approve.click()
  await expect(phase).toHaveText('实测补丁效果')
  assert.deepEqual(writes[2], { path: '/agent/decision', body: { runId: '11', hash: second, decision: 'approve' } })
  await expect(approve).toBeHidden()
  Object.assign(automation, { phase: 'approval', hash: third, attempt: 3 })
  await page.clock.fastForward(3500)
  await expect(panel).toContainText(third)
  await expect(approve).toBeDisabled()
  await reject.click()
  await expect(phase).toHaveText('已拒绝补丁')
  assert.deepEqual(writes[3], { path: '/agent/decision', body: { runId: '11', hash: third, decision: 'reject' } })
  delayed = Promise.withResolvers()
  await page.clock.fastForward(3500)
  await expect.poll(() => reading).toBe(true)
  await selectRun(page, '10')
  delayed.resolve({ ...runs[1], automation: { ...automation, phase: 'approval', hash: first } })
  await expect(button('暂停')).toBeVisible()
  await expect(panel).toBeHidden()
  await expect(page.locator('#run-id')).toHaveText('10')
  settings = { ...settings, revision: 'f'.repeat(64), agent: { ...agent, owner: false } }
  await button('深度优化（L3）').click()
  await page.locator('#experiments [data-open="automation"]').click()
  await expect(panel).toContainText('仅 AGH 所有者可审批')
  await expect(approve).toBeHidden()
  await expect(reject).toBeHidden()
  assert.equal(writes.length, 4)

  await open({})
  await expect(autoCapture).toHaveValue('once')
  await approval.selectOption('auto')
  await expect(execution).not.toBeChecked()
  await consent.check()
  await expect(submit).toBeDisabled()
  await execution.check()
  await expect(submit).toBeEnabled()
  await dialog.locator('#hours').fill('5')
  await expect(execution).not.toBeChecked()
  await expect(submit).toBeDisabled()
  await execution.check()
  await approval.selectOption('manual')
  await expect(consent).not.toBeChecked()
  await approval.selectOption('auto')
  await expect(execution).not.toBeChecked()
  await consent.check()
  await execution.check()
  await autoCapture.selectOption('on_demand')
  await expect(approval).toHaveValue('auto')
  await expect(dialog.locator('#capture-hint')).toContainText('补采授权与补丁审批相互独立')
  await captureS3(page, dialog.locator('.capture-consent'), 'demand-create')
  await expect(execution).toBeChecked()
  await expect(consent).toBeChecked()
  await button('取消').click()
  await newRun.click()
  await expect(autoCapture).toHaveValue('once')
  await autoCapture.selectOption('off')
  await dialog.locator('#create-gpus').fill('2')
  await expect(approval).toHaveValue('manual')
  await approval.selectOption('auto')
  await expect(execution).not.toBeChecked()
  await execution.check()
  await expect(submit).toBeDisabled()
  await consent.check()
  await dialog.locator('#create-gpus').fill('1')
  await expect(execution).not.toBeChecked()
  await expect(consent).not.toBeChecked()
  await consent.check()
  await expect(submit).toBeDisabled()
  await execution.check()
  await expect(submit).toBeEnabled()
  await expect(autoCapture).toHaveValue('off')
  await captureAgent(page, dialog, 'agh-auto-create')
  await submit.click()
  await expect(phase).toHaveText('检查候选文件')
  await page.locator('[data-experiment-tab="automation"]').click()
  assert.deepEqual(writes[4], { path: api, body: { model: small, gpu_num: 1, objective: 'tpot',
    optimization: 'autonomous', attempts: 3, hours: 6, sourceConsent: 'yes', approval: 'auto', executionConsent: 'yes', auto_capture: false } })
  assert.notEqual(keys[0], keys[1])
  await expect(panel.locator('#automation-capture')).toHaveText('创建时自动补采：未授权')
  await expect(panel).toContainText('自动审批（仅本次实验）')
  await expect(approve).toBeHidden()
  await expect(reject).toBeHidden()
  await expect(approved).toBeHidden()
  const record = panel.locator('#attempt-history')
  await expect(record).toContainText('第 1 版 · 静态校验未通过')
  await expect(record).toContainText('精度不达标 <img src=x>')
  await expect(record).toContainText('DEV_2')
  await expect(record).toContainText('授权时间')
  await expect(record).toContainText(second)
  await expect(record.getByText('查看第 1 版代码')).toHaveCount(0)
  assert.deepEqual(reads, [])
  await record.getByText('查看第 2 版代码').click()
  for (const [name, content] of Object.entries(drafts)) {
    await record.getByText(name, { exact: true }).click()
    await expect(record.getByText(content, { exact: true })).toBeVisible()
  }
  await expect(record.locator('em, img, svg')).toHaveCount(0)
  await expect(panel.locator('#patch-files')).toContainText('# 当前版本')
  Object.assign(history[2], { status: 'measuring', detail: '已开始实测', digest: third, approvedAt: 1767225800 })
  Object.assign(auto, { phase: 'measuring', detail: '自动审批通过，正在 GPU 上验证该补丁。' })
  await page.clock.fastForward(3500)
  await expect(record).toContainText('已开始实测')
  await expect(record.getByText(drafts['patch.py'], { exact: true })).toBeVisible()
  assert.deepEqual(reads, [`/agent/attempt/${autoId}/2`])
  await captureAgent(page, record, 'agh-auto-history')
  await record.getByText('查看第 3 版代码').click()
  await expect.poll(() => reads.at(-1)).toBe(`/agent/attempt/${autoId}/3`)
  await selectRun(page, '11')
  await page.locator('[data-experiment-tab="automation"]').click()
  await expect(approved).toBeVisible()
  late.resolve({ drafts: { ...drafts, 'patch.py': '# 迟到的历史代码' } })
  await page.clock.fastForward(3500)
  await expect(record).toBeHidden()
  await expect(panel).not.toContainText('迟到的历史代码')
  await expect(panel.locator('#patch-files')).toContainText(drafts['patch.py'])
  await expect(approve).toBeDisabled()
  assert.equal(writes.length, 5)
  assert.deepEqual(errors, [])
})

test('datasets work without SSH, validate locally and require AGH approval for each encrypted part', async t => {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  const revision = '1'.repeat(64)
  const rows = Array.from({ length: 1400 }, (_, i) => ({ prompt: createHash('sha256').update(String(i)).digest('hex') }))
  const text = JSON.stringify(rows)
  const item = { name: 'tickets.jsonl', count: rows.length, bytes: Buffer.byteLength(text), builtin: false,
    id: createHash('sha256').update(text).digest('hex') }
  const parts = []
  const reads = []
  const fixture = {
    approvalPath: '/datasets/upload', approvalStatus: 'pending',
    read(path) {
      reads.push(path)
      if (path === '/settings') return { configured: false, port: 22, revision }
      if (path === '/datasets') return { items: [builtin] }
      if (path === '/datasets/key') return { key: Buffer.alloc(32, 'x').toString('base64'), token: 'f'.repeat(32) }
      assert.fail(path)
    },
    execute(input) {
      assert.equal(input.path, '/datasets/upload')
      assert.equal(input.method, 'POST')
      assert.equal(input.revision, revision)
      const { body } = input
      assert.equal(body.datasetId, item.id)
      assert.equal(body.name, item.name)
      assert.equal(body.count, item.count)
      assert.ok(body.payload && !JSON.stringify(body).includes(rows[0].prompt))
      parts.push(body.part)
      return { status: 200, data: body.part === body.parts ? { item, reused: false } : { received: body.part } }
    },
  }
  await openConsole(page, await browserHost(), fixture)
  const panel = page.locator('#datasets')
  const button = name => page.getByRole('button', { name, exact: true })
  await button('评测数据').click()
  await expect(button('评测数据')).toHaveAttribute('aria-current', 'page')
  await expect(panel).toContainText('OpenAI GSM8K')
  await expect(panel).toContainText('1319 条')
  await expect(button('一键部署')).toBeDisabled()
  await expect(button('移除本地数据')).toHaveCount(0)
  await button('上传业务请求').click()
  await panel.locator('summary').click()
  await expect(panel.locator('pre').last()).toContainText('messages')
  const file = panel.getByLabel('选择 JSON 或 JSONL 文件')
  const submit = panel.locator('[data-upload]')
  await expect(submit).toBeDisabled()
  await file.setInputFiles({ name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from('[{\"messages\":[{\"role\":\"assistant\",\"content\":\"x\"}]}]') })
  await submit.click()
  await expect(panel.locator('[data-message]')).toHaveAttribute('data-error', 'true')
  assert.deepEqual(parts, [])
  await file.setInputFiles({ name: item.name, mimeType: 'application/jsonl', buffer: Buffer.from(rows.map(row => JSON.stringify(row)).join('\n')) })
  await submit.click()
  await expect(page.locator('#notice')).toContainText('允许一次')
  await expect(panel.locator('[data-message]')).toContainText('第 1 / 2 片')
  await expect(submit).toBeDisabled()
  assert.deepEqual(parts, [])
  fixture.approvalStatus = 'allowed'
  const uploaded = panel.getByRole('article', { name: item.name })
  await expect(panel.locator('[data-digest]')).toContainText(item.id)
  await expect(uploaded).toContainText('1400 条')
  await expect(submit).toBeDisabled()
  await expect(panel.locator('dialog')).not.toBeVisible()
  assert.deepEqual(parts, [1, 2])
  assert.ok(!reads.includes('/datasets/status'))
  assert.deepEqual(errors, [])
})

test('datasets deploy only to the managed target, replay first N requests and retain history after local removal', async t => {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1250, height: 900 } })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  const revision = 'b'.repeat(64), python = '/opt/sg/bin/python', model = '/models/Example'
  const uploaded = { id: 'a'.repeat(64), name: '客服<example>.json', builtin: false, count: 2, bytes: 156 }
  const items = [builtin, uploaded], ids = [], effects = [], jobs = []
  await openConsole(page, await browserHost(), {
    read(path) {
      if (path === '/settings') return { revision, managed: true, ready: true, host: 'gpu-demo', port: 22, remote: true, workspace: '/work' }
      if (path === '/datasets') return { items }
      if (path === '/datasets/status') return { ids }
      if (path === '/tune/list') return { jobs }
      if (path === '/tune/resources') return { datasets: items, checks: [], tunable: true, python, models: [{ path: model, ready: true }],
        gpus: [{ index: 0, name: 'A100', busy: false, freeMiB: 80000 }] }
      assert.fail(path)
    },
    execute(input) {
      const { path, body } = input
      assert.equal(input.method, 'POST')
      assert.equal(input.revision, revision)
      effects.push({ path, body })
      if (path === '/datasets/deploy') {
        ids.push(body.datasetId)
        return { status: 200, data: { id: body.datasetId, reused: body.datasetId === uploaded.id } }
      }
      if (path === '/datasets/remove') {
        items.pop()
        return { status: 200, data: {} }
      }
      assert.equal(path, '/tune/start')
      const job = { ...body, id: String(jobs.length).repeat(32), status: 'succeeded', trials: [],
        datasetName: items.find(item => item.id === body.datasetId).name }
      jobs.unshift(job)
      return { status: 200, data: job }
    },
  })
  const button = name => page.getByRole('button', { name, exact: true })
  const panel = page.locator('#datasets'), tune = page.locator('#tune')
  const shot = async (name, focus) => {
    for (const width of [1250, 390]) {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 })
      await focus.evaluate(el => el.scrollIntoView({ block: 'center' }))
      assert.ok(await page.locator('[aria-label=\"推理优化工作台\"]').first().evaluate(el => el.scrollWidth <= el.clientWidth))
      if (process.env.PAA_SCREENSHOTS) await page.screenshot({ path: `${process.env.PAA_SCREENSHOTS}/${width === 390 ? 'mobile-' : ''}${name}.png` })
    }
  }
  const dataset = tune.getByRole('combobox', { name: '评测数据' })
  const samples = tune.getByRole('spinbutton', { name: '使用前几条' })
  const config = tune.locator('[data-config]')
  const start = tune.locator('[data-start]')
  await config.click()
  await expect(start).toBeEnabled()
  await expect(dataset).toHaveValue('')
  await expect(samples).toBeHidden()
  await button('管理评测数据').click()
  await expect(panel).toContainText('gpu-demo:22')
  const gsm = panel.getByRole('article', { name: builtin.name })
  const business = panel.getByRole('article', { name: uploaded.name })
  await expect(business).toContainText('2 条 · 156 B')
  await expect(panel.locator('example')).toHaveCount(0)
  await expect(gsm).toContainText('未部署')
  await button('一键部署').click()
  await expect(gsm).toContainText('已部署 · 已校验')
  await shot('datasets', business)
  ids.length = 0
  await button('刷新部署状态').click()
  await expect(gsm).toContainText('未部署')
  await business.locator('[data-pick]').click()
  await button('一键部署').click()
  await expect(panel.locator('[data-message]')).toContainText('复用服务器副本')
  assert.deepEqual(effects, [builtin, uploaded].map(item => ({ path: '/datasets/deploy', body: { datasetId: item.id } })))
  await button('进入参数调优').click()
  await config.click()
  await dataset.selectOption(builtin.id)
  await expect(samples).toHaveValue('32')
  await expect(tune).toContainText('每批最多 4 条')
  await start.click()
  await expect(tune.locator('article')).toContainText('GSM8K-1319 · 前 32 条')
  await config.click()
  await dataset.selectOption(uploaded.id)
  await expect(samples).toHaveValue('2')
  for (const value of ['0', '3', '1.5', '']) {
    await samples.fill(value)
    await start.click()
    await expect(samples).toBeFocused()
    assert.equal(effects.length, 3)
  }
  await samples.fill('1')
  await tune.locator('[name=level]').selectOption('L2')
  await start.click()
  await expect(tune.locator('article').first()).toContainText(uploaded.id)
  await expect(tune.locator('article').first()).toContainText(`${uploaded.name} · 前 1 条`)
  assert.deepEqual(effects.slice(2), [
    { path: '/tune/start', body: { model, python, gpu: 0, level: 'L1', datasetId: builtin.id, samples: 32 } },
    { path: '/tune/start', body: { model, python, gpu: 0, level: 'L2', datasetId: uploaded.id, samples: 1 } },
  ])
  await tune.locator('[data-open-history]').click()
  await tune.locator('article').filter({ hasText: builtin.id }).locator('[data-compare]').click()
  await expect(tune.locator('.studio-heading')).toContainText('GSM8K-1319 · 前 32 条')
  await config.click()
  await expect(dataset).toHaveValue(uploaded.id)
  await expect(samples).toHaveValue('1')
  await shot('tune-dataset', tune.locator('#tune-workload'))
  await button('评测数据').click()
  await expect(business).toContainText('已部署 · 已校验')
  await business.locator('[data-pick]').click()
  await button('移除本地数据').click()
  await expect(panel.locator('[data-message]')).toContainText('服务器副本和已有任务均保留')
  await expect(business).toHaveCount(0)
  assert.deepEqual(effects.slice(4), [{ path: '/datasets/remove', body: { datasetId: uploaded.id } }])
  await button('自动调优（L1/L2）').click()
  await config.click()
  await expect(dataset).toHaveValue('')
  await expect(samples).toBeHidden()
  await expect(tune.locator('article').first()).toContainText(uploaded.id)
  assert.deepEqual(errors, [])
})

test('L3 binds a reviewed plan to exact idle GPUs and enables a sealed reference only after separate approval', async t => {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1250, height: 900 } })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.clock.install()
  const workspace = '/home/demo/.agh/paa/isolated'
  const model = '/data/models/模型 Qwen'
  const source = { pythonPath: '/srv/sglang/python', commit: '783af667fbfac46de4c3e914122e7f8daf0cb23d', fingerprint: 'd'.repeat(64), sharedPaths: '/srv/shared/lib' }
  const python = '/opt/sg/bin/python'
  const inventory = { source, python, models: [{ path: stalePath, ready: false }, { path: model, ready: true, quant: 'BF16' }],
    checks: [], gpus: [], tunable: false }
  let settings = { revision: '1'.repeat(64), managed: true, ready: true, configured: false, remote: true, host: 'gpu-demo', port: 22,
    workspace, python, sourcePath: source.pythonPath, sourceHash: source.fingerprint, sharedPaths: source.sharedPaths }
  const chosen = { model, gpus: '0,2', datasetId: builtin.id, nsys: '/opt/nsight/bin/nsys', port: 30030 }
  const planHash = '2'.repeat(64)
  const preview = { ...chosen, sourcePath: source.pythonPath, python, quant: 'BF16', benchmark: 'GSM8K',
    serverArgs: ['--model-path', model, '--tp-size', '2', '--port', '30030'] }
  const id = '3'.repeat(32), seal = '4'.repeat(64)
  const site = `${workspace}/l3/${id}/site.json`, reference = `${workspace}/l3/${id}/20261223-000001`
  let job = { status: 'idle' }
  let reads = 0, scans = 0
  const effects = []
  await openConsole(page, await browserHost(), {
    read(path) {
      if (path === '/settings') return settings
      if (path === api) return { runs: [] }
      if (path === '/tune/list') return { jobs: [] }
      if (path === '/tune/resources') return inventory
      if (path === '/knowledge/public') return publicKnowledge
      if (path === '/l3/status') { reads++; return job }
      if (path === '/l3/resources') { scans++; return inventory }
      if (path === '/v1/gpus') return { gpus: [] }
      if (path === '/v1/models') return { models: [] }
      assert.fail(path)
    },
    execute({ path, body, revision }) {
      effects.push({ path, body })
      assert.equal(revision, settings.revision)
      if (path === '/l3/check') {
        const ready = Boolean(body.nsys)
        return { status: 200, data: { ready, preview: ready ? preview : {}, planHash: ready ? planHash : '',
          checks: [
            { label: 'ninja', ok: ready, detail: ready ? '/opt/sg/bin/ninja · 1.12.1' : 'ninja 不可执行，请修复执行权限或重新安装：/opt/sg/bin/ninja' },
            { label: 'Nsight Systems', ok: ready, detail: ready ? body.nsys : '请指定 nsys 可执行文件' },
          ] } }
      }
      if (path === '/l3/start') {
        job = { ...chosen, sourceCommit: preview.sourceCommit, sourceOfficial: preview.sourceOfficial, status: 'queued', step: 'check', id }
        return { status: 200, data: job }
      }
      assert.equal(path, '/l3/activate')
      if (job.status === 'review') {
        job.status = 'sealed'
        return { status: 503, data: { detail: '保存配置失败' } }
      }
      settings = { ...settings, configured: true, deepReady: true, site, reference, revision: '5'.repeat(64) }
      return { status: 200, data: settings }
    },
  })
  const button = name => page.getByRole('button', { name, exact: true })
  const studio = setupStudio(page)
  const wizard = page.locator('#setup [data-l3]')
  const field = name => wizard.locator(`[name=${name}]`)
  const gpu = index => wizard.locator(`[type=checkbox][value="${index}"]`)
  const check = button('同步 GSM8K 并检查依赖与启动参数')
  const start = button('确认 GSM8K（1319 题）、所选显卡与启动参数，执行 41 请求冒烟')
  const activate = button('确认封存 S0 并启用 L3')
  const shot = async (name, section, width, height) => {
    await page.setViewportSize({ width, height })
    await wizard.locator(section).evaluate(el => el.scrollIntoView({ block: 'center' }))
    assert.ok(await page.locator('#setup').evaluate(el => el.scrollWidth <= el.clientWidth))
    if (process.env.PAA_SCREENSHOTS) await page.screenshot({ path: `${process.env.PAA_SCREENSHOTS}/${name}.png` })
  }
  await button('服务器环境').click()
  assert.equal(reads, 0)
  await studio.open('l3')
  await expect(wizard).toContainText('没有空闲显卡')
  await expect(wizard).toContainText('未找到内置 GSM8K-1319')
  await expect(check).toBeDisabled()
  inventory.gpus = [2, 1, 0].map(index => ({ index, name: 'H100', freeMiB: 80000, busy: index === 1 }))
  inventory.datasets = [{ ...builtin, builtin: false, id: 'f'.repeat(64) }]
  await button('刷新状态与资源').click()
  await field('model').selectOption(model)
  await gpu(0).check()
  await expect(check).toBeDisabled()
  inventory.datasets.push(builtin)
  await button('刷新状态与资源').click()
  await expect(gpu(1)).toBeDisabled()
  await expect(field('model').locator(`option[value="${stalePath}"]`)).toHaveCount(0)
  await field('model').selectOption(model)
  await expect(field('gsmPath')).toHaveCount(0)
  await field('nsys').press('Enter')
  await expect(check).toBeDisabled()
  await gpu(2).check()
  await gpu(0).check()
  await field('nsys').fill('relative/nsys')
  await check.click()
  await field('nsys').fill('')
  await field('l3Port').fill('1023')
  await check.click()
  await field('l3Port').fill('30030')
  await field('l3Port').press('Enter')
  assert.deepEqual(effects, [])
  await expect(wizard.locator('[data-inputs]')).toContainText('执行 ninja --version')
  await check.click()
  await expect(wizard).toContainText('请指定 nsys 可执行文件')
  const ninja = wizard.locator('[data-results] .setup-check').filter({ hasText: 'ninja' })
  await expect(ninja).toContainText('未通过')
  await expect(ninja).toContainText('请修复执行权限或重新安装：/opt/sg/bin/ninja')
  await shot('mobile-l3-ninja-error', '[data-results]', 390, 844)
  await expect(start).toBeHidden()
  assert.deepEqual(effects[0], { path: '/l3/check', body: { ...chosen, nsys: '' } })
  await field('nsys').fill(chosen.nsys)
  await check.click()
  await expect(start).toBeVisible()
  const plan = wizard.locator('[data-plan]')
  await expect(plan).not.toContainText('官方基线版本')
  await expect(plan).not.toContainText('其他提交')
  await expect(wizard.locator('[data-inputs]')).toBeHidden()
  await expect(ninja).toContainText('/opt/sg/bin/ninja · 1.12.1')
  await expect(ninja).not.toContainText('未通过')
  await shot('l3-ninja', '[data-results]', 1250, 900)
  await wizard.locator('[data-edit-resources]').click()
  await gpu(0).uncheck()
  await expect(start).toBeHidden()
  await gpu(0).check()
  preview.sourceCommit = 'baa9befa381511cd4d56f83980951e5a45fffc6d'
  preview.sourceOfficial = true
  await check.click()
  await expect(start).toBeVisible()
  await expect(plan).toContainText(`${preview.sourceCommit} · 官方基线版本`)
  await studio.open('login')
  await page.locator('#setup [name=host]').fill('different')
  await expect(start).toBeHidden()
  await studio.open('l3')
  await expect(wizard.locator('[data-hint]')).toContainText('工作区')
  await expect(wizard.locator('#l3-body')).toBeHidden()
  await studio.open('login')
  await button('恢复生效配置').click()
  await studio.open('l3')
  await expect(field('nsys')).toHaveValue('')
  await field('model').selectOption(model)
  await gpu(2).check()
  await gpu(0).check()
  await field('nsys').fill(chosen.nsys)
  preview.sourceCommit = source.commit
  preview.sourceOfficial = false
  await check.click()
  await expect(plan).toContainText(`${source.commit} · 其他提交 · 独立 S0 验证`)
  await switchLanguage(page, 'en')
  await expect(plan).toContainText(`${source.commit} · Other commit · Separate S0 validation`)
  await expect(wizard).toContainText('Patches cannot be applied across commits.')
  await expect(wizard).toContainText('search public knowledge offline')
  await switchLanguage(page, 'zh-CN')
  await expect(wizard.locator('[data-plan]')).toContainText(model)
  await expect(wizard.locator('[data-plan]')).toContainText(builtin.id)
  await expect(wizard.locator('[data-plan]')).toContainText('--tp-size')
  await expect(wizard.locator('[data-plan]')).toContainText(`"--model-path" "${model}"`)
  await wizard.locator('[data-edit-resources]').click()
  await field('nsys').press('Enter')
  await shot('l3-plan', '[data-preview]', 1250, 900)
  await shot('mobile-l3-plan', '[data-preview]', 390, 844)
  assert.deepEqual(effects.slice(1), Array(3).fill({ path: '/l3/check', body: chosen }))
  await start.click()
  await expect(wizard.locator('[data-step]')).toContainText('排队中')
  assert.deepEqual(effects[4], { path: '/l3/start', body: { ...chosen, planHash } })
  job = { ...job, status: 'running', step: 'smoke' }
  await page.clock.fastForward(4000)
  await expect(wizard.locator('[data-step]')).toContainText('执行 41 请求冒烟')
  await button('公开经验').click()
  const before = reads
  await page.clock.fastForward(10000)
  assert.equal(reads, before)
  job = { ...job, status: 'review', step: 'review', requests: 41, zeroErrors: true, outputLengthsOk: true, seal, site, reference }
  await button('服务器环境').click()
  await expect(activate).toBeVisible()
  await expect(wizard.locator('[data-evidence]')).toContainText('请求数：41 · 零错误 · 输出长度通过')
  await expect(wizard.locator('[data-evidence]')).toContainText(seal)
  await expect(wizard.locator('[data-evidence]')).toContainText(`${source.commit} · 其他提交 · 独立 S0 验证`)
  await shot('mobile-l3-review', '[data-job]', 390, 844)
  await shot('l3-review', '[data-job]', 1250, 900)
  assert.equal(scans, 4)
  assert.equal(effects.length, 5)
  await expect(studio.step('l3')).toHaveAttribute('data-step', 'current')
  await activate.click()
  await expect(wizard).toContainText('保存配置失败')
  await button('刷新状态与资源').click()
  await button('重试启用 L3').click()
  await expect(studio.step('l3')).toHaveAttribute('data-step', 'done')
  await expect(button('GPU 与模型')).toBeEnabled()
  assert.deepEqual(effects.slice(5), Array(2).fill({ path: '/l3/activate', body: { id, seal } }))
  await studio.open('login')
  await studio.tab('advanced')
  await expect(page.locator('#setup [name=site]')).toBeVisible()
  await expect(page.locator('#setup [name=site]')).toHaveValue(site)
  await expect(page.locator('#setup [name=reference]')).toHaveValue(reference)
  await expect(page.locator('#setup [data-grants]')).toContainText(source.sharedPaths)
  await expect(button('自动调优（L1/L2）')).toBeEnabled()
  await studio.close()
  await button('深度优化（L3）').click()
  await expect(page.locator('#placeholder')).toContainText('暂无优化实验')
  await button('新建实验').click()
  await expect(page.locator('#create-dialog')).toBeVisible()
  await page.locator('#cancel-create').click()
  await button('服务器环境').click()
  await button('GPU 与模型').click()
  await expect(page.locator('#resources')).toContainText('未发现可见 GPU')
  assert.equal(effects.length, 7)
  assert.deepEqual(errors, [])
})

test('L3 ignores late resources after a draft switch, resumes a running S0 and blocks incomplete evidence', async t => {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage()
  await page.clock.install()
  const stale = Promise.withResolvers()
  let readStarted = false
  const info = { checks: [], models: [], gpus: [], tunable: false }
  const effects = []
  let status = { status: 'failed', step: 'launch', reason: '启动失败：端口被占用', log: '/work/s0/worker.log' }
  await openConsole(page, await browserHost(), {
    read(path) {
      if (path === '/settings') return { managed: true, ready: true, host: 'gpu-demo', remote: true,
        port: 22, revision: 'e'.repeat(64), workspace: '/work' }
      if (path === '/tune/resources') return info
      if (path === '/tune/list') return { jobs: [] }
      if (path === '/l3/status') return status
      if (path === '/l3/resources') {
        readStarted = true
        return stale.promise
      }
      assert.fail(path)
    },
    execute(input) {
      effects.push(input)
      return { status: 409, data: { detail: '不应提交' } }
    },
  })
  const button = name => page.getByRole('button', { name, exact: true })
  const wizard = page.locator('#setup [data-l3]')
  await button('服务器环境').click()
  const studio = setupStudio(page)
  await studio.open('l3')
  await expect(wizard.locator('[data-reason]')).toHaveText('启动失败：端口被占用')
  await expect(wizard.locator('[data-evidence]')).toHaveText('服务器日志：/work/s0/worker.log')
  await button('重新选择资源').click()
  await expect.poll(() => readStarted).toBe(true)
  await studio.open('login')
  await page.locator('#setup [name=host]').fill('other')
  await button('恢复生效配置').click()
  status = { status: 'running', id: 'b'.repeat(32), model: '/models/Qwen', gpus: '0', port: 30030, step: 'build' }
  await studio.open('l3')
  await expect(wizard.locator('[data-step]')).toContainText('生成站点')
  stale.resolve(info)
  status = { ...status, status: 'review', step: 'review', requests: 40, zeroErrors: true, outputLengthsOk: true, seal: '6'.repeat(64) }
  await page.clock.fastForward(4000)
  await expect(wizard.locator('[data-step]')).toContainText('核验信息不完整')
  await expect(wizard.locator('[data-inputs]')).toBeHidden()
  await expect(wizard.locator('[data-activate]')).toBeHidden()
  assert.deepEqual(effects, [])
})

test('deep optimization directs each SSH and S0 state to its next step without side effects', async t => {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1250, height: 850 } })
  await page.clock.install()
  const errors = [], writes = []
  page.on('pageerror', error => errors.push(error.message))
  let config = { configured: false, revision: '1'.repeat(64), port: 22 }
  let job = { status: 'idle' }, statusReads = 0
  const complete = { status: 'review', requests: 41, zeroErrors: true, outputLengthsOk: true,
    id: 'a'.repeat(32), seal: 'b'.repeat(64), reference: '/work/reference' }
  await openConsole(page, await browserHost(), {
    read(path) {
      if (path === '/settings') return config
      if (path === api) return { runs: [] }
      if (path === '/v1/tasks?limit=100') return { tasks: [] }
      if (path === '/l3/status') {
        statusReads++
        if (job instanceof Error) throw job
        return job
      }
      if (path === '/l3/resources') return { models: [], gpus: [], datasets: [builtin] }
      if (path === '/v1/models') return { models: [] }
      assert.fail(path)
    },
    execute(input) { writes.push(input); assert.fail(input.path) },
  })
  const button = name => page.getByRole('button', { name, exact: true })
  const deep = button('深度优化（L3）')
  const empty = page.locator('#placeholder')
  const wizard = page.locator('#setup [data-l3]')
  const studio = setupStudio(page)
  const capture = async name => {
    assert.ok(await empty.evaluate(el => el.scrollWidth <= el.clientWidth))
    if (process.env.PAA_SCREENSHOTS) await page.screenshot({ path: `${process.env.PAA_SCREENSHOTS}/${name}.png` })
  }
  const refresh = () => page.locator('#refresh').click()
  await deep.click()
  await expect(empty).toContainText('尚未配置 SSH')
  await button('配置服务器').click()
  await expect(page.locator('#setup [name=host]')).toBeVisible()

  config = { ...config, remote: true, host: 'gpu-lab', ready: false, managed: true, revision: '2'.repeat(64) }
  await deep.click()
  await expect(empty).toContainText('SSH 已配置')
  await button('初始化工作区').click()
  await expect(page.locator('#setup [name=host]')).toHaveValue('gpu-lab')
  await expect(studio.inspect).toBeFocused()
  assert.equal(statusReads, 0)

  config = { ...config, ready: true, workspace: '/work', revision: '3'.repeat(64) }
  await deep.click()
  await expect(empty).toContainText('工作区已就绪，尚未启用 L3')
  await expect(page.locator('#connection')).toContainText('gpu-lab')
  await button('初始化 L3').click()
  await expect(wizard.locator('[data-inputs]')).toBeVisible()
  await studio.open('login')
  await page.locator('#setup [name=host]').fill('unsaved')
  await deep.click()
  await button('初始化 L3').click()
  await expect(page.locator('#setup [name=host]')).toHaveValue('unsaved')
  await expect(wizard.locator('#l3-body')).toBeHidden()
  await expect(studio.root.locator('[data-reset]')).toBeFocused()
  await button('恢复生效配置').click()

  job = { status: 'queued' }
  await button('GPU 与模型').click()
  await button('查看深度优化状态').click()
  await expect(empty).toContainText('排队中')
  job = { status: 'running', step: 'smoke', model: '/mnt2/Qwen3.5-9B', gpus: '0' }
  await page.clock.fastForward(3500)
  await expect(empty).toContainText('执行 41 请求冒烟')
  await expect(empty).toContainText('GPU 0')
  await capture('deep-running')
  await button('查看执行进度').click()
  await expect(wizard.locator('[data-step]')).toContainText('执行 41 请求冒烟')
  await button('API 任务').click()
  await expect(page.locator('#task-offline')).toContainText('SSH 服务器已配置')
  const reads = statusReads
  await page.clock.fastForward(7000)
  assert.equal(statusReads, reads)
  await button('查看深度优化状态').click()
  await expect(empty).toContainText('执行 41 请求冒烟')
  job = complete
  await page.clock.fastForward(3500)
  await expect(empty).toContainText('等待确认封存')
  await page.setViewportSize({ width: 390, height: 844 })
  await capture('mobile-deep-review')
  await button('确认封存 S0').click()
  await expect(wizard.locator('[data-activate]')).toBeVisible()
  assert.deepEqual(writes, [])

  job = { ...complete, requests: 40 }
  await deep.click()
  await expect(empty).toContainText('核验信息不完整')
  await expect(button('确认封存 S0')).toHaveCount(0)
  job = { status: 'failed', reason: 'GPU 被占用' }
  await refresh()
  await expect(empty).toContainText('GPU 被占用')
  job = new Error('SSH 暂不可用')
  await refresh()
  await expect(empty).toContainText('暂时无法读取 L3 状态')
  job = { ...complete, status: 'sealed' }
  await button('刷新状态').click()
  await expect(empty).toContainText('尚未启用')
  await button('重试启用 L3').click()
  await expect(wizard.locator('[data-activate]')).toHaveText('重试启用 L3')
  await deep.click()
  await expect(empty).toContainText('尚未启用')
  config = { ...config, configured: true, deepReady: true, reference: job.reference, revision: '4'.repeat(64) }
  await refresh()
  await expect(empty).toContainText('暂无优化实验')
  await button('新建实验').click()
  await expect(page.locator('#create-dialog')).toBeVisible()
  assert.deepEqual(writes, [])
  assert.deepEqual(errors, [])
})

test('a late S0 response cannot overwrite a different server or re-enable a retired action', async t => {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage()
  const pending = Promise.withResolvers()
  let reading = false
  let config = { revision: 'a'.repeat(64), host: 'gpu-1', port: 22, managed: true, ready: true, remote: true }
  await openConsole(page, await browserHost(), {
    read(path) {
      if (path === '/settings') return config
      if (path === '/tune/resources') return { checks: [], models: [], gpus: [], tunable: false }
      if (path === '/tune/list') return { jobs: [] }
      if (path === api) return { runs: [] }
      if (path === '/l3/status') { reading = true; return pending.promise }
      assert.fail(path)
    },
  })
  const action = page.locator('#new-run')
  await page.getByRole('button', { name: '深度优化（L3）' }).click()
  await expect.poll(() => reading).toBe(true)
  config = { ...config, host: 'gpu-2', ready: false, revision: 'b'.repeat(64) }
  await page.locator('#refresh').click()
  await expect(action).toHaveText('初始化工作区')
  pending.resolve({ status: 'running', step: 'smoke', model: 'old-model' })
  await action.click()
  await expect(setupStudio(page).inspect).toBeFocused()
  await expect(page.locator('#setup [name=host]')).toHaveValue('gpu-2')
  await expect(page.locator('#l3-body')).toBeHidden()
})

async function environmentStudio(t, fixture) {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1320, height: 900 } })
  const settings = { configured: false, revision: '9'.repeat(64), port: 22 }
  const effects = []
  const ssh = { host: 'gpu-demo', user: 'test', key: '', port: 2222 }
  const controller = { ready: true, version: '3.12.10', platform: 'linux-x64', managed: false }
  const info = { version: '', python: '', modelPath: '', source: null, environments: [], controller,
    deployment: { ready: false, checks: [] }, services: [], checks: [], gpus: [], models: [], tunable: false, deepReady: false }
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  t.after(() => assert.deepEqual(errors, []))
  await openConsole(page, await browserHost(), {
    approvalPath: fixture.approvalPath,
    read(path) {
      if (path === '/settings') return settings
      if (path === '/knowledge/public') return publicKnowledge
      return fixture.read(path)
    },
    execute({ path, body, revision }) {
      assert.equal(revision, settings.revision)
      effects.push({ path, body })
      if (path === '/setup/inspect') return { status: 200, data: { ...info, ...fixture.inspect(body) } }
      if (path === '/environment/plan') {
        const { mode, python, sourcePath, base } = body
        return { status: 200, data: { mode, python, sourcePath, base, planHash: '8'.repeat(64), target: `${base || '/home/test'}/.agh/env`,
          requiredBytes: 2 ** 33, freeBytes: 2 ** 36, packages: [], origins: [], issues: [], managed: [], ready: true, ...fixture.plan(body) } }
      }
      return { status: 200, data: fixture.apply(path, body) }
    },
  })
  const studio = setupStudio(page)
  const env = name => studio.report.locator(`[data-env-${name}]`)
  const field = name => studio.root.locator(`form [name=${name}]`)
  async function shot(name, target) {
    await target.evaluate(el => el.scrollIntoView({ block: 'center' }))
    assert.ok(await studio.root.locator('.setup-scroll').evaluate(el => el.scrollWidth <= el.clientWidth))
    if (process.env.PAA_SCREENSHOTS) await page.screenshot({ path: `${process.env.PAA_SCREENSHOTS}/${name}.png`, animations: 'disabled' })
  }
  await studio.open('login')
  for (const [name, value] of Object.entries(ssh)) if (value) await field(name).fill(String(value))
  await studio.inspect.click()
  await expect(env('options')).toBeVisible()
  return { page, studio, env, field, shot, effects, ssh }
}

test('environment matching keeps L1/L2 independent and rechecks exact source only after approval', async t => {
  const commit = 'a1'.repeat(20)
  const path = '/data/managed/source'
  const python = '/opt/env/bin/python'
  const source = { root: path, pythonPath: `${path}/python`, commit, dirty: false, fingerprint: '4'.repeat(64) }
  const exact = { python: '/opt/other/bin/python', pythonVersion: '3.12', version: '', commit, sourceCommit: commit,
    sourcePath: '/opt/other/source', repo: '', exact: true, compatible: true, recommended: false, issues: [] }
  const broken = { ...exact, python, pythonVersion: '3.10', version: '0.5.19.dev20260901+ga1a1a1a1a1', repo: '/srv/sglang',
    sourcePath: '/srv/sglang', sourceCommit: 'b'.repeat(40), compatible: false, exact: false, recommended: true,
    versions: { torch: '2.13.0+cu130', flashinfer: '0.6.18' }, issues: ['Python 3.10 < 3.11', 'torch 2.13 < 2.14'] }
  const id = 'da7079ce-7fa6-47b0-8c6c-4bdd98d4d6ea'
  const { page, studio, env, effects, ssh, shot } = await environmentStudio(t, {
    approvalPath: '/environment/start',
    inspect(body) {
      if (body.sourcePath === path) return { python, source, environments: [{ ...exact, python, sourcePath: path, recommended: true }] }
      return { python: body.python || python, environments: [exact, broken], tunable: true, toolkit: '13.0' }
    },
    plan() { return { commit, packages: ['sglang 0.5.19.dev'], origins: ['/srv/sglang'] } },
    apply(route) {
      assert.equal(route, '/environment/start')
      return { id, status: 'running', progress: 47, detail: 'Checking source' }
    },
    read(route) {
      assert.equal(route, `/environment/status/${id}`)
      return { id, status: 'ready', progress: 100, python, sourcePath: path }
    },
  })
  await expect(env('select')).toHaveValue('1')
  await expect(env('mode')).toHaveValue('source')
  await expect(studio.next).toBeEnabled()
  await env('diff').locator('summary').click()
  await expect(env('issues').locator('li')).toHaveText(broken.issues)
  await expect(env('packages')).toContainText('0.6.18')
  await shot('environment-mismatch', env('candidate'))
  await env('select').selectOption('0')
  await expect(env('match')).toContainText('静态匹配')
  await env('use').click()
  await expect.poll(() => effects.at(-1).body.sourcePath).toBe(exact.sourcePath)
  await expect(env('select')).toHaveValue('0')
  await env('recommended').click()
  await expect(env('comparing')).toBeVisible()
  await expect(env('mode')).toHaveValue('source')
  await env('review').click()
  await expect(env('facts')).toContainText(commit)
  assert.deepEqual(effects.at(-1), { path: '/environment/plan', body: {
    ...ssh, mode: 'source', python, sourcePath: broken.repo, base: '', delivery: 'remote', mirror: 'pypi',
  } })
  await env('select').selectOption('0')
  await expect(env('start')).toBeHidden()
  await env('select').selectOption('1')
  await env('review').click()
  await expect(env('start')).toBeVisible()
  await switchLanguage(page, 'en')
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.setViewportSize({ width: 390, height: 844 })
  await env('guide').locator('summary').click()
  await expect(env('guide')).toContainText('CUDA Toolkit · 13.0')
  await englishPanel(page, '#setup')
  await shot('environment-source-plan-mobile-dark-en', env('preview'))
  assert.equal(effects.filter(e => e.path === '/environment/start').length, 0)
  await env('start').click()
  await expect(env('progress')).toHaveAttribute('value', '47')
  await expect(studio.install).toBeDisabled()
  await expect(env('match')).toContainText('Static check')
  assert.deepEqual(effects.at(-2), { path: '/environment/start', body: { planHash: '8'.repeat(64) } })
  assert.deepEqual(effects.at(-1), { path: '/setup/inspect', body: { ...effects[0].body, python, sourcePath: path } })
  await expect(studio.next).toBeEnabled()
  await expect(studio.root.locator('[data-host]')).not.toContainText(ssh.host)
})

test('environment setup prepares the controller first and keeps managed cleanup available with insufficient space', async t => {
  let controllerReady = false
  const managed = [{ mode: 'fresh', path: '/data/<old>/env', active: false, id: 'a'.repeat(64) },
    { mode: 'source', path: '/data/active', active: true, id: 'b'.repeat(64) }]
  const { page, studio, env, field, effects, ssh, shot } = await environmentStudio(t, {
    inspect: () => controllerReady ? {} : { controller: { ready: false, version: '', managed: false, platform: 'linux-x64' } },
    plan({ mode, base }) {
      if (mode === 'controller') return { packages: ['Python 3.12.10'], origins: ['github.com'] }
      return { managed, ready: !base, freeBytes: base ? 2 ** 30 : 2 ** 35, issues: base ? ['Insufficient disk space'] : [],
        packages: ['Python 3.12.10', 'sglang==0.5.22', 'torch==2.14.1'], origins: ['https://pypi.org/'] }
    },
    apply(route) {
      if (route === '/environment/remove') return { removed: true }
      assert.equal(route, '/environment/start')
      controllerReady = true
      return { id: 'ff8939da-d431-498d-bbe0-8fc1b22d02fa', status: 'ready', progress: 100, python: '/controller/bin/python', sourcePath: '' }
    },
  })
  await expect(studio.next).toBeDisabled()
  await expect(env('inference')).toBeHidden()
  await env('review').click()
  await expect(env('versions')).toContainText('Python 3.12')
  assert.deepEqual(effects.at(-1).body, { ...ssh, mode: 'controller', base: '', python: '', sourcePath: '', mirror: 'pypi', delivery: 'host' })
  await shot('environment-controller', env('preview'))
  await env('start').click()
  await expect(env('empty')).toBeVisible()
  assert.deepEqual(effects.at(-1), effects[0])
  await env('review').click()
  await expect(env('versions')).toContainText('sglang==0.5.22')
  await expect(env('facts')).toContainText('https://pypi.org/')
  await env('storage').locator('summary').click()
  await env('base').fill('/data/../unsafe')
  await expect(env('start')).toBeHidden()
  await env('review').click()
  assert.ok(await env('base').evaluate(el => !el.validity.valid))
  await env('base').fill('/data')
  await env('mirror').selectOption('tsinghua')
  await env('delivery').selectOption('host')
  await env('review').click()
  await expect(env('blockers')).toContainText('Insufficient disk space')
  assert.deepEqual(effects.at(-1).body, { ...ssh, mode: 'fresh', base: '/data', python: '', sourcePath: '', mirror: 'tsinghua', delivery: 'host' })
  await expect(env('start')).toBeHidden()
  await env('managed').locator('summary').first().click()
  await expect(env('list').locator('button')).toHaveCount(1)
  await expect(env('list').locator('old')).toHaveCount(0)
  await env('list').locator('summary').click()
  await switchLanguage(page, 'en')
  await englishPanel(page, '#setup')
  await shot('environment-disk-cleanup-en', env('managed'))
  assert.equal(effects.at(-1).path, '/environment/plan')
  await env('list').locator('button').click()
  await expect(studio.next).toBeHidden()
  assert.deepEqual(effects.at(-1), { path: '/environment/remove', body: { planHash: '8'.repeat(64), id: managed[0].id } })
  await studio.edit.click()
  await studio.tab('paths')
  await expect(field('python')).toHaveValue('')
})

test('fresh environment retries only after review and never applies stale or unbound job paths', async t => {
  const id = '6ab69ecb-beae-4043-b233-61aeb58fcbc2'
  const ready = { id, status: 'ready', progress: 100, python: '/data/env/bin/python', sourcePath: '/data/env/source' }
  const late = Promise.withResolvers()
  let started = false, attempts = 0
  const { studio, env, field, effects } = await environmentStudio(t, {
    inspect: () => ({}),
    plan: () => ({ packages: ['sglang==0.5.22'] }),
    apply(route) {
      assert.equal(route, '/environment/start')
      if (++attempts === 1) return { id, status: 'failed', progress: 15, detail: 'Connection interrupted' }
      return { id, status: 'running', progress: 25, detail: 'Downloading' }
    },
    read(route) {
      if (route === '/environment/current') return { ...ready, host: 'gpu-demo', user: 'test', port: 2222 }
      assert.equal(route, `/environment/status/${id}`)
      started = true
      return late.promise
    },
  })
  await env('review').click()
  await env('start').click()
  await expect(env('detail')).toHaveText('Connection interrupted')
  await env('retry').click()
  await expect(env('start')).toBeVisible()
  assert.equal(attempts, 1)
  await env('start').click()
  await expect.poll(() => started).toBe(true)
  await studio.edit.click()
  await field('host').fill('another-server')
  late.resolve(ready)
  await studio.open('report')
  await env('current').click()
  await expect(env('result')).toContainText('gpu-demo')
  await studio.edit.click()
  await expect(field('host')).toHaveValue('another-server')
  await studio.tab('paths')
  await expect(field('python')).toHaveValue('')
  await expect(field('sourcePath')).toHaveValue('')
  assert.deepEqual(effects.map(e => e.path), ['/setup/inspect', '/environment/plan', '/environment/start', '/environment/plan', '/environment/start'])
})

test('source inspection binds installation and L1 tuning to the selected checkout and interpreter', async t => {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1250, height: 900 } })
  const model = '/models/Example'
  const python = '/opt/env/bin/python'
  const source = {
    root: '/srv/sglang', pythonPath: '/srv/sglang/python', kind: 'source', version: '',
    commit: 'ab'.repeat(20), dirty: true, benchmark: 'sglang.benchmark.one_batch', fingerprint: 'd'.repeat(64),
    sharedPaths: '', links: { files: 4, directories: 1, repository: 1, external: 0, examples: [
      { path: 'python/sglang/<ops>.py', target: '/srv/sglang/python/sglang/kernels.py', scope: 'package', directory: false },
      { path: 'python/sglang/srt', target: '/srv/sglang/python/sglang/runtime', scope: 'package', directory: true },
      { path: 'python/sglang/common', target: '/srv/sglang/common', scope: 'repository', directory: true },
      ...[1, 2, 3].map(n => ({ path: `python/sglang/mod${n}`, target: `/srv/sglang/python/sglang/file${n}`, scope: 'package', directory: false })),
    ] },
  }
  const pin = { python, sourcePath: source.pythonPath, sourceHash: source.fingerprint }
  const info = {
    source, python, version: '', benchmark: source.benchmark, checks: [], modelPath: model, tunable: true, deepReady: false,
    services: [{ modelPath: model, python, sourcePath: source.root, tp: 1 }],
    models: [{ name: 'Example', path: model, ready: true }], gpus: [{ index: 0, name: 'A100', freeMiB: 80000, totalMiB: 80500, busy: false }],
    deployment: { ready: false, checks: [], workspace: '/home/demo/.agh/paa', release: '3'.repeat(64) },
  }
  const calls = []
  let settings = { configured: false, revision: '1'.repeat(64), port: 22 }
  await openConsole(page, await browserHost(), {
    read(path) {
      if (path === '/settings') return settings
      if (path === '/knowledge/public') return publicKnowledge
      if (path === '/tune/list') return { jobs: [] }
      if (path === '/tune/resources') return info
      assert.fail(path)
    },
    execute({ path, body }) {
      calls.push({ path, body })
      if (path === '/setup/inspect') {
        if (!body.sourcePath) return { status: 200, data: { ...info, source: { ...source, kind: 'editable', dirty: null } } }
        if (body.sourcePath !== source.root) return { status: 200, data: { ...info, source: null, tunable: false } }
        return { status: 200, data: info }
      }
      if (path === '/setup/install') {
        info.deployment.ready = true
        settings = { ...body, ...info.deployment, managed: true, remote: true, configured: false, revision: '2'.repeat(64) }
        return { status: 200, data: { settings, inspection: info } }
      }
      assert.equal(path, '/tune/start')
      return { status: 200, data: { id: 'c'.repeat(32), status: 'queued' } }
    },
  })
  const button = name => page.getByRole('button', { name, exact: true })
  const field = name => page.locator(`#setup [name=${name}]`)
  const detail = page.locator('#setup [data-source]')
  const studio = setupStudio(page)
  const { install } = studio
  await studio.open('login')
  await field('host').fill('gpu-demo')
  await studio.inspect.click()
  await expect(detail).toBeVisible()
  await expect(detail).toContainText('editable')
  await expect(detail).toContainText('修改状态未知')
  assert.equal(calls[0].body.sourcePath, '')
  await studio.edit.click()
  await studio.tab('paths')
  await field('sourcePath').fill('/invalid')
  await expect(install).toBeHidden()
  await studio.inspect.click()
  await expect(studio.next).toBeVisible()
  await expect(studio.next).toBeDisabled()
  await expect(install).toBeDisabled()
  await expect(detail).toBeHidden()
  assert.equal(calls[1].body.sourcePath, '/invalid')
  await page.locator('#setup [data-services] button').click()
  await expect(field('modelPath')).toBeVisible()
  await expect(field('sourcePath')).toHaveValue(source.root)
  await expect(field('python')).toHaveValue(python)
  await expect(field('modelPath')).toHaveValue(model)
  await expect(install).toBeHidden()
  await field('python').fill('')
  await studio.inspect.click()
  await expect(detail).toBeVisible()
  await expect(detail).toContainText(source.pythonPath)
  await expect(detail).toContainText(source.commit)
  await expect(detail).toContainText('源码包有修改')
  const links = page.locator('#setup [data-links]')
  await expect(links).toContainText('6 个软链接已纳入完整性校验')
  await expect(links).toContainText('包内文件 4 · 包内目录 1 · 仓库内其他路径 1 · 仓库外 0')
  await expect(links).toContainText('python/sglang/<ops>.py')
  await expect(links.locator('ops')).toHaveCount(0)
  await expect(links.locator('li')).toHaveCount(5)
  await expect(links).toContainText('仓库内目录 · python/sglang/common → /srv/sglang/common')
  await expect(page.locator('#setup [data-benchmark]')).toContainText(source.benchmark)
  await expect(page.locator('#setup [data-version]')).toContainText(`Git ${source.commit.slice(0, 12)}`)
  assert.equal(calls[2].body.sourcePath, source.root)
  assert.equal(calls[2].body.python, '')
  assert.ok(!('sourceHash' in calls[2].body))
  for (const [name, width, height] of [['source', 1250, 900], ['mobile-source', 390, 844]]) {
    await page.setViewportSize({ width, height })
    await detail.evaluate(el => el.scrollIntoView({ block: 'center' }))
    assert.ok(await page.locator('#setup').evaluate(el => el.scrollWidth <= el.clientWidth))
    if (process.env.PAA_SCREENSHOTS) await page.screenshot({ path: `${process.env.PAA_SCREENSHOTS}/${name}.png` })
  }
  await studio.next.click()
  await install.click()
  await expect(studio.step('workspace')).toHaveAttribute('data-step', 'done')
  await expect(studio.step('l3')).toHaveAttribute('data-step', 'current')
  await expect(button('自动调优（L1/L2）')).toBeEnabled()
  assert.deepEqual(calls[3], { path: '/setup/install', body: { ...calls[2].body, ...pin } })
  await studio.open('login')
  await studio.tab('paths')
  await expect(field('sourcePath')).toHaveValue(source.pythonPath)
  await studio.close()
  await button('自动调优（L1/L2）').click()
  await page.locator('#tune [data-config]').click()
  await expect(page.locator('#tune [data-source]')).toContainText(source.pythonPath)
  await page.locator('#tune [data-start]').click()
  await expect(page.locator('#tune [data-message]')).toContainText('排队中')
  assert.deepEqual(calls[4], { path: '/tune/start', body: { model, gpu: 0, level: 'L1', ...pin } })
  await page.locator('#tune [data-config]').click()
  await button('检查服务器环境').click()
  await studio.tab('paths')
  await field('sourcePath').fill('/srv/other')
  await expect(studio.step('workspace')).toHaveAttribute('data-step', 'later')
  await expect(install).toBeDisabled()
  await button('恢复生效配置').click()
  await expect(field('sourcePath')).toHaveValue(source.pythonPath)
  await expect(install).toBeHidden()
  await expect(studio.step('workspace')).toHaveAttribute('data-step', 'done')
})

test('external source links require individual approvals bound to the inspected checkout and SSH draft', async t => {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1250, height: 900 } })
  const pythonPath = '/srv/sglang/python'
  const python = '/opt/sg/bin/python'
  const model = '/models/Example'
  const targets = ['/srv/shared/算子 <gpu>', '/opt/common/kernel.py']
  const sharedPaths = targets.toReversed().join('\n')
  const examples = targets.map((target, i) => ({ path: `python/sglang/ops${i}`, target, directory: !i, scope: 'external' }))
  const source = { root: '/srv/sglang', pythonPath, kind: 'source', fingerprint: 'd'.repeat(64), sharedPaths,
    links: { files: 0, directories: 0, repository: 0, external: 2, examples } }
  const info = { source, sourceIssue: null, python, version: '0.5.22', benchmark: 'sglang.bench_one_batch', checks: [], tunable: true,
    services: [], models: [{ name: 'Example', path: model, ready: true }], gpus: [{ index: 0, name: 'A100', freeMiB: 80000, totalMiB: 80500 }],
    deployment: { ready: false, checks: [], workspace: '/home/demo/.agh/paa', release: '3'.repeat(64) } }
  const calls = []
  let settings = { configured: false, revision: '1'.repeat(64), port: 22 }
  await openConsole(page, await browserHost(), {
    read(path) {
      if (path === '/settings') return settings
      if (path === '/knowledge/public') return publicKnowledge
      if (path === '/tune/list') return { jobs: [] }
      if (path === '/tune/resources') return info
      assert.fail(path)
    },
    execute({ path, body }) {
      calls.push({ path, body })
      if (path === '/setup/inspect') {
        const next = examples.find(row => !body.sharedPaths?.split('\n').includes(row.target))
        const sourceIssue = body.host === 'gpu-cycle'
          ? { kind: 'invalid', path: 'python/sglang/loop', target: '../sglang', pythonPath, message: '软链接循环：python/sglang/loop' }
          : next && { kind: 'external', path: next.path, target: next.target, pythonPath, message: `软链接指向仓库外：${next.path}` }
        return { status: 200, data: sourceIssue ? { ...info, source: null, sourceIssue, tunable: false } : info }
      }
      if (path === '/setup/install') {
        info.deployment.ready = true
        settings = { ...body, ...info.deployment, managed: true, remote: true, configured: false, revision: '2'.repeat(64) }
        return { status: 200, data: { settings, inspection: info } }
      }
      assert.equal(path, '/tune/start')
      return { status: 200, data: { id: 'c'.repeat(32), status: 'queued' } }
    },
  })
  const button = name => page.getByRole('button', { name, exact: true })
  const host = page.locator('#setup [name=host]')
  const issue = page.locator('#setup [data-source-issue]')
  const studio = setupStudio(page)
  const { inspect, next, install } = studio
  const approve = button('授权此路径并重新检测')
  const grants = page.locator('#setup [data-grants]')
  await studio.open('login')
  await host.fill('gpu-cycle')
  await inspect.click()
  await expect(issue).toBeVisible()
  await expect(issue).toContainText('软链接循环：python/sglang/loop')
  await expect(issue).toContainText('../sglang')
  await expect(approve).toBeHidden()
  await expect(next).toBeVisible()
  await expect(next).toBeDisabled()
  await expect(install).toBeDisabled()
  await studio.edit.click()
  await studio.tab('ssh')
  await host.fill('gpu-demo')
  await inspect.click()
  await expect(next).toBeVisible()
  await expect(next).toBeDisabled()
  await expect(install).toBeDisabled()
  await expect(issue).toContainText(targets[0])
  await expect(issue.locator('gpu')).toHaveCount(0)
  await expect(issue).toContainText(pythonPath)
  assert.equal(calls.length, 2)
  assert.equal(calls[1].body.sourcePath, '')
  assert.ok(!('sharedPaths' in calls[1].body))
  for (const [name, width, height] of [['source-approval', 1250, 900], ['mobile-source-approval', 390, 844]]) {
    await page.setViewportSize({ width, height })
    await issue.evaluate(el => el.scrollIntoView({ block: 'center' }))
    assert.ok(await page.locator('#setup').evaluate(el => el.scrollWidth <= el.clientWidth))
    if (process.env.PAA_SCREENSHOTS) await page.screenshot({ path: `${process.env.PAA_SCREENSHOTS}/${name}.png` })
  }
  await approve.click()
  await expect(issue).toContainText(targets[1])
  await expect(next).toBeDisabled()
  await expect(grants).toContainText(targets[0])
  await expect(install).toBeDisabled()
  const draft = { ...calls[1].body, sourcePath: pythonPath }
  assert.deepEqual(calls[2], { path: '/setup/inspect', body: { ...draft, sharedPaths: targets[0] } })
  await studio.edit.click()
  await studio.tab('paths')
  await expect(grants).toBeVisible()
  await page.locator('#setup [name=modelPath]').fill(model)
  await expect(grants).toBeHidden()
  await expect(issue).toBeHidden()
  await inspect.click()
  await expect(issue).toContainText(targets[0])
  assert.ok(!('sharedPaths' in calls[3].body))
  await approve.click()
  await expect(issue).toContainText(targets[1])
  await approve.click()
  await expect(next).toBeEnabled()
  await expect(install).toBeEnabled()
  await expect(issue).toBeHidden()
  await expect(page.locator('#setup [data-links]')).toContainText('仓库外 2')
  assert.deepEqual(calls[5], { path: '/setup/inspect', body: { ...draft, modelPath: model, sharedPaths: targets.join('\n') } })
  const pin = { python, sourcePath: pythonPath, sourceHash: source.fingerprint, sharedPaths }
  await next.click()
  await install.click()
  await expect(studio.step('workspace')).toHaveAttribute('data-step', 'done')
  await expect(button('自动调优（L1/L2）')).toBeEnabled()
  assert.deepEqual(calls[6], { path: '/setup/install', body: { ...draft, modelPath: model, ...pin } })
  await studio.close()
  await button('自动调优（L1/L2）').click()
  await page.locator('#tune [data-config]').click()
  await expect(page.locator('#tune [data-source]')).toContainText(targets[0])
  await page.locator('#tune [data-start]').click()
  await expect(page.locator('#tune [data-message]')).toContainText('排队中')
  assert.deepEqual(calls[7], { path: '/tune/start', body: { model, gpu: 0, level: 'L1', ...pin } })
  await page.locator('#tune [data-config]').click()
  await button('检查服务器环境').click()
  await host.fill('gpu-other')
  await inspect.click()
  await expect(issue).toContainText(targets[0])
  assert.ok(!('sharedPaths' in calls[8].body))
  await studio.edit.click()
  await studio.tab('ssh')
  await button('恢复生效配置').click()
  await expect(host).toHaveValue('gpu-demo')
  await inspect.click()
  await expect(next).toBeEnabled()
  await expect(install).toBeEnabled()
  assert.equal(calls[9].body.sharedPaths, sharedPaths)
  await studio.edit.click()
  await expect(grants).toBeVisible()
  await button('清除草稿授权').click()
  await expect(install).toBeHidden()
  await expect(grants).toBeHidden()
  await inspect.click()
  await expect(issue).toContainText(targets[0])
  await expect(next).toBeDisabled()
  await expect(install).toBeDisabled()
  assert.ok(!('sharedPaths' in calls[10].body))
})

test('a Windows AGH host accepts a local drive key in both forms while model directories remain Linux paths', async t => {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage()
  const key = 'C:\\Users\\测试 用户\\.ssh\\id_ed25519'
  const calls = []
  await openConsole(page, await browserHost(), {
    read(path) {
      if (path === '/settings') return { hostPlatform: 'win32', configured: false, mode: 'inherit', port: 22, revision: 'b'.repeat(64) }
      if (path === '/knowledge/public') return publicKnowledge
      assert.fail(path)
    },
    execute(input) {
      calls.push(input)
      return { status: 422, data: { detail: 'SSH 目标不可达' } }
    },
  })
  const button = name => page.getByRole('button', { name, exact: true })
  const field = name => page.locator(`#setup [name=${name}]`)
  const studio = setupStudio(page)
  await studio.open('login')
  await field('host').fill('gpu-test')
  await field('key').fill('C:relative')
  await studio.inspect.click()
  assert.equal(calls.length, 0)
  await field('key').fill(key)
  await studio.tab('paths')
  await field('modelPath').fill('C:\\models')
  await studio.inspect.click()
  assert.equal(calls.length, 0)
  await field('modelPath').fill('/mnt/models')
  await field('sourcePath').fill('D:\\sglang\\python')
  await studio.inspect.click()
  assert.equal(calls.length, 0)
  await field('sourcePath').fill('/srv/sglang')
  await studio.inspect.click()
  await expect(page.locator('#setup [role=status]')).toContainText('SSH 目标不可达')
  assert.equal(calls[0].body.key, key)
  assert.equal(calls[0].body.modelPath, '/mnt/models')
  assert.equal(calls[0].body.sourcePath, '/srv/sglang')
  await page.setViewportSize({ width: 390, height: 844 })
  const pane = page.locator('[aria-label="推理优化工作台"]').first()
  assert.ok(await pane.evaluate(el => el.scrollWidth <= el.clientWidth))
  if (process.env.PAA_SCREENSHOTS) await page.screenshot({ path: `${process.env.PAA_SCREENSHOTS}/windows-mobile.png` })
  await page.setViewportSize({ width: 1280, height: 900 })
  if (process.env.PAA_SCREENSHOTS) await page.screenshot({ path: `${process.env.PAA_SCREENSHOTS}/windows-setup.png` })
  await studio.close()
  await studio.root.locator('[data-go=openServer]').click()
  await page.locator('#server [data-action=login]').click()
  const manual = name => page.locator(`.server-fields [name=${name}]`)
  await manual('host').fill('gpu-test')
  await manual('key').fill('\\\\host\\share\\id')
  await button('测试连接').click()
  assert.equal(calls.length, 1)
  await manual('key').fill(key)
  await button('测试连接').click()
  await expect(page.locator('[data-connect]')).toContainText('SSH 目标不可达')
  assert.equal(calls[1].body.key, key)
  assert.equal(calls[1].path, '/settings/connect')
  if (process.env.PAA_SCREENSHOTS) await page.screenshot({ path: `${process.env.PAA_SCREENSHOTS}/windows-manual.png` })
})
