import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { prepareUpload } from '../src/dataset-upload.js'
import { aiAction } from '../src/opencode-client.js'
import { DatabaseSync } from 'node:sqlite'
import { closeSync, writeFileSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'

const plugin = fileURLToPath(new URL('../', import.meta.url))
const harness = resolve(plugin, '../../agnes-harness')
const sdk = createRequire(join(harness, 'packages/host/package.json'))
const use = name => import(pathToFileURL(sdk.resolve(name)).href)
const { createPackageManager, emptyLock, writeLock, RuntimeGenerationSnapshotStore, runtimePluginSnapshotsFromInventory } = await use('@agnes/package-manager')
const { createTestHost, startWireCapture } = await use('@agnes/host/testkit')
const { fakeModel, installLoopbackOnly, assertLoopbackOnly, restoreLoopbackOnly } = await use('@agnes/ai/testkit')
const { createPrivateDirectorySync, createPrivateFileSync } = await use('@agnes/system-node')
const { pluginRowSource, createLoader, buildCompleteRuntimeTarget } = await use('@agnes/host')
const { createPluginRow, buildRuntimeTarget } = await use('@agnes/plugin-runtime/host')
const agnesVersion = JSON.parse(await readFile(join(harness, 'packages/host/package.json'))).version
const manifest = JSON.parse(await readFile(join(plugin, 'package.json')))
const archive = resolve(process.argv[2] || `agh-paa-plugin-${manifest.version}.tgz`)
const root = await realpath(await mkdtemp(join(tmpdir(), 'paa-activation-')))
const profile = join(root, 'profiles/local-dev')
const ceiling = ['services', 'ui', 'network', 'exec', 'filesystem.read', 'filesystem.write', 'store', 'managedServices', 'model']
const runId = `20261220-api-${'a'.repeat(24)}`
process.env.AGH_HOME = root
for (const key of Object.keys(process.env)) if (key.startsWith('PAA_')) delete process.env[key]
let host, wire
const request = globalThis.fetch
const endpoints = new Set()
installLoopbackOnly()
try {
  await mkdir(profile, { recursive: true })
  writeLock(profile, {
    ...emptyLock('local-dev', agnesVersion), resolvedProfileHash: `sha256-${'0'.repeat(64)}`,
    seams: Object.fromEntries(['approval', 'checkpoint', 'billing', 'verifier', 'repair', 'artifacts', 'principals'].map(name => [name, { provider: 'local' }])),
    policySnapshot: { capabilityCeiling: ceiling, workspacePackages: 'require-project-trust' },
  })
  const manager = createPackageManager({ dataDir: root, cwd: root, agnesVersion, references: async () => [], ceiling })
  const source = { type: 'file', ref: `file:${archive}` }
  const preview = await manager.inspect(profile, source)
  assert.deepEqual(preview.blockers, [])
  assert.equal(preview.declaredCapabilities.model, true)
  assert.equal(preview.agents, undefined)
  assert.ok(!preview.provides.some(kind => kind === 'tool' || kind === 'bundle'))
  const entry = await manager.install(profile, source, { expectedIntegrity: preview.integrity })
  await manager.trust(profile, preview.id, { integrity: entry.integrity, capabilityHash: preview.capabilityHash })
  await manager.setEnabled(profile, preview.id, true)
  const inventory = await manager.inventory(profile)
  const installed = inventory.packages.find(p => p.id === preview.id)
  const client = installed.contributions.find(row => row.kind === 'client' && row.client.supportsAdditiveUi).client
  assert.deepEqual(client.homeEntries.map(e => e.id), ['paa-workbench'])
  const { agnes } = JSON.parse(await readFile(join(installed.directory, 'package.json')))
  const [row] = agnes.plugins
  assert.equal(agnes.bundles, undefined)
  assert.ok(!row.inject.includes('tools'))
  assert.equal(row.capabilities.tools, undefined)
  assert.deepEqual(row.capabilities.managedServices.map(service => service.id), ['paamodels'])
  assert.equal(row.capabilities.managedServices[0].sessions, undefined)
  assert.ok(!Object.values(row.capabilities.filesystem).flat().some(path => path.startsWith('workspace/')))
  const owner = pluginRowSource(row.id)
  const target = buildRuntimeTarget({
    rows: [createPluginRow({ id: row.id, plugin: `${preview.id}@${entry.integrity}/${row.export}`,
      snapshotDigest: entry.integrity, exportName: row.export, entryRevision: entry.integrity,
      extrasRevision: 'none', mountRevision: 'native-ui-activation:v1', runtime: row.runtime, inject: row.inject })],
    resources: { mcp: [], skills: {} }, resourceRevision: '0'.repeat(64), compositeRevision: '0'.repeat(64),
  })
  const generation = new RuntimeGenerationSnapshotStore(profile).create(target, runtimePluginSnapshotsFromInventory(inventory), 'paa-activation')

  // Real AGH provider and adapter, with only a loopback vendor and a disposable fixture credential.
  wire = await startWireCapture(({ messages }) => {
    const content = messages.at(-1).content
    const prompt = Array.isArray(content) ? content.map(part => part.text).join('') : content
    const code = prompt.match(/PAA-\d{9}$/)?.[0]
    return { text: code ? `\`\`\`text\n${code}\n\`\`\`` : 'invalid probe' }
  })
  const api = 'openai-completions'
  const baseUrl = wire.baseUrl(api)
  const secrets = join(root, 'secrets')
  createPrivateDirectorySync(secrets)
  createPrivateDirectorySync(join(secrets, 'fixture'))
  const credential = createPrivateFileSync(join(secrets, 'fixture', 'model'))
  try { writeFileSync(credential, 'synthetic-loop-fixture') } finally { closeSync(credential) }
  const routeFor = (route, id) => ({
    route, api, baseUrl, credentialRef: 'secret://fixture/model', models: [fakeModel({ id, route, api, baseUrl })],
  })
  const primary = routeFor('paa-local', 'probe-primary')
  globalThis.fetch = (url, init) => {
    if (typeof url === 'string' && url.startsWith('http://127.0.0.1:') && !url.startsWith(baseUrl)) endpoints.add(new URL(url).origin)
    return request(url, init)
  }
  // Share the installation's lock, so init.models checks the actual package trust decision.
  const kit = await createTestHost({ dataDir: root,
    profileInputs: { user: {
      name: 'local-dev', dataDir: root, cacheDir: join(root, 'cache'),
      adapters: { secrets: { kind: 'file', path: secrets } },
      provider: { package: '@agnes/ai', catalog: { include: [] }, routes: [primary] },
    } },
    packageDirs: { '@agnes/base': join(harness, 'packages/base') },
    runtimePluginCatalogue: generation.sources, extensionLoader: createLoader({ cacheDir: join(root, 'loader'), hostRoot: harness, agnesVersion }),
    serviceAuthority: { async resolve() {
      return { source: 'client-web', subjectCredential: { kind: 'local' }, grants: client.services.map(name => ({ extension: owner, name, range: '*' })) }
    } },
  })
  host = kit.host
  const base = host.extensionRows.current()
  const activeTarget = buildCompleteRuntimeTarget({
    rows: [...base, ...target.tree.rows.filter(item => item.id === row.id)],
    resources: host.runtimeTargetSnapshot().resource.resources,
  }).target
  await host.applyRuntimeTarget(activeTarget)
  const identity = { kind: 'local' }
  const invoke = (service, input, operationId) => host.profileServices.call({ extension: owner, service, input, ...(operationId ? { operationId } : {}) }, identity)
  const query = async path => (await invoke('paa.console.read', { path })).output
  // Locate the private store created for the host's local owner.
  const initialSettings = await query('/settings')
  assert.equal(initialSettings.status, 200)
  assert.equal(initialSettings.data.hostPlatform, process.platform)
  const runtime = await query('/runtime/info')
  assert.equal(runtime.data.state, 'bundled')
  assert.equal(runtime.data.platform, `${process.platform}-${process.arch}`)
  const installPython = await authorize(undefined, initialSettings.data.revision, '/runtime/install')
  assert.equal((await query('/runtime/info')).data.state, 'bundled')
  const installing = await installPython()
  assert.equal(installing.status, 202, JSON.stringify(installing))
  const runtimeDeadline = AbortSignal.timeout(20000)
  let receipt = installing
  while (receipt.status === 202) {
    await delay(50, undefined, { signal: runtimeDeadline })
    receipt = await query(`/runtime/status/${installing.data.runtime.job}`)
  }
  assert.equal(receipt.data.ready, true, JSON.stringify(receipt))
  assert.equal((await query('/runtime/info')).data.state, 'ready')
  assert.equal((await query('/settings')).data.revision, initialSettings.data.revision)
  assert.equal(endpoints.size, 0)
  const data = join(root, 'data/paa')
  const settingsFiles = (await readdir(data, { recursive: true })).filter(path => path.endsWith('settings.db'))
  assert.equal(settingsFiles.length, 1)
  const state = dirname(join(data, settingsFiles[0]))
  const directory = join(state, 'runs', runId)
  // Private on-disk experiment: no workstation config, GPU or driver.
  await mkdir(directory, { recursive: true })
  await writeFile(join(directory, 'state.json'), JSON.stringify({ name: 'isolated', stages: {}, cands: {} }))
  await writeFile(join(directory, 'site.json'), JSON.stringify({ stack: { model: { name: 'Qwen3.5-9B' } } }))
  const runs = '/v1/paa/runs'
  const results = await Promise.all([query('/v1/health'), query(runs), query('/v1/models')])
  assert.equal(results[0].status, 200, JSON.stringify(results[0]))
  assert.equal(results[1].data.runs[0].run_id, runId)
  assert.equal(results[2].data.available_gpus, 0)
  assert.equal(endpoints.size, 1)
  const [origin] = endpoints
  assert.equal((await request(`${origin}/v1/health`)).status, 403)
  assert.deepEqual(await query('/v1/health'), { status: 200, data: { status: 'ok', available_gpus: 0 } })
  assert.equal((await query('/v1/gpus')).status, 503)
  assert.equal((await query(`${runs}/preflight?model=Qwen%2FQwen3.5-9B&gpu_num=1`)).status, 503)
  assert.equal((await query(runs)).data.runs[0].run_id, runId)
  assert.equal((await query(`${runs}/${runId}/report`)).data.next_stage, 'S0')
  const book = await query('/knowledge/public')
  assert.equal(book.status, 200, book.data.detail)
  assert.equal(book.data.items.length, 905)
  assert.equal(book.data.license, 'CC0-1.0')
  const directoryModel = '/mnt/模型 目录/模型-A+B'
  assert.equal((await query(`${runs}/preflight?model=${encodeURIComponent(directoryModel)}&gpu_num=2`)).status, 503)
  // The one experiment grant still goes through AGH's human, one-time decision.
  const experimentId = randomUUID()
  const automatic = { path: runs, method: 'POST', key: randomUUID(), body: {
    model: directoryModel, objective: 'tpot', gpu_num: 1, optimization: 'autonomous',
    approval: 'auto', executionConsent: 'yes', sourceConsent: 'yes', attempts: 3, hours: 6, auto_capture: false,
  } }
  const submit = () => invoke('paa.console.execute', automatic, experimentId)
  const pending = await submit()
  assert.equal(pending.state, 'approval-required')
  const grant = (await host.profileServices.listDecisions(identity)).find(d => d.handle.id === pending.decision.id)
  const warning = grant.request.spec.subject.presentation
  assert.match(warning.title['zh-CN'], /本次实验自动执行/)
  assert.match(warning.title.en, /GPU/)
  assert.ok(warning.reviewFields.length <= 16)
  assert.ok(warning.reviewFields.some(field => /3 版草稿、6 小时.*SSH 用户权限.*不再逐版询问.*重测同一版/.test(field.value['zh-CN']) &&
    /3.*6.*SSH.*sandbox/.test(field.value.en)))
  assert.ok(warning.reviewFields.some(field => field.label['zh-CN'] === 'S3 自动补采' && /未授权/.test(field.value['zh-CN']) &&
    /GPU.*not authorized/.test(field.value.en)))
  await host.profileServices.answerDecision({ handle: grant.handle, revision: grant.revision, commandId: randomUUID(),
    response: { option: 'rejected', value: null } }, identity)
  assert.equal((await submit()).state, 'refused')
  const taskOperation = randomUUID()
  const submitTask = () => invoke('paa.console.execute', { path: '/v1/tasks', method: 'POST',
    body: { model: directoryModel, gpu_num: 1, objective: 'tpot', base_image: 'sglang:baseline', budget_minutes: 60,
      auto_capture: true, capture_policy: 'on_demand' } }, taskOperation)
  const taskReceipt = await submitTask()
  assert.equal(taskReceipt.state, 'approval-required')
  const taskDecision = (await host.profileServices.listDecisions(identity)).find(d => d.handle.id === taskReceipt.decision.id)
  const taskReview = taskDecision.request.spec.subject.presentation.reviewFields
  assert.ok(taskReview.some(field => field.label['zh-CN'] === 'S3 自动补采' && /多次按需补采.*离线分析.*完整回放原版.*不授权执行生成代码/.test(field.value['zh-CN'])))
  assert.ok(taskReview.some(field => /不复用预置补丁/.test(field.value['zh-CN'])))
  await host.profileServices.answerDecision({ handle: taskDecision.handle, revision: taskDecision.revision, commandId: randomUUID(),
    response: { option: 'rejected', value: null } }, identity)
  assert.equal((await submitTask()).state, 'refused')
  assert.deepEqual((await query('/v1/tasks')).data.tasks, [])
  assert.equal((await query(runs)).data.runs.length, 1)
  for (const option of ['rejected', 'allowed-once']) {
    const operationId = randomUUID()
    const act = () => invoke('paa.console.execute', { path: `${runs}/${runId}`, method: 'DELETE' }, operationId)
    const receipt = await act()
    assert.equal(receipt.state, 'approval-required', JSON.stringify(receipt))
    const decision = (await host.profileServices.listDecisions(identity)).find(d => d.handle.id === receipt.decision.id)
    const review = decision.request.spec.subject.presentation
    assert.match(review.title['zh-CN'], /删除.*保留实验文件/)
    assert.ok(review.reviewFields.some(field => field.value?.includes?.(runId)))
    assert.equal((await query(runs)).data.runs[0].run_id, runId)
    await host.profileServices.answerDecision({ handle: decision.handle, revision: decision.revision, commandId: randomUUID(), response: { option, value: null } }, identity)
    const outcome = await act()
    if (option === 'rejected') assert.equal(outcome.state, 'refused')
    else {
      assert.equal(outcome.state, 'completed', JSON.stringify(outcome))
      assert.equal(outcome.output.data.deleted, true)
      assert.deepEqual(await act(), outcome)
    }
  }
  assert.deepEqual((await query(runs)).data.runs, [])
  assert.equal(JSON.parse(await readFile(join(directory, 'state.json'))).name, 'isolated')
  // SQLite checkpoints its WAL when the last connection closes. Compare a task, not pages.
  const taskId = 't_123456789abc'
  const captureId = 't_123456789abd'
  const db = new DatabaseSync(join(state, 'data/tasks.db'))
  try {
    db.prepare(`INSERT INTO tasks (task_id,status,stage,model,objective,gpu_num,base_image,budget_minutes,created_at,updated_at)
      VALUES (?, 'cancelled','finished','Qwen/Qwen3.5-9B','tpot',1,'isolated',10,1,1)`).run(taskId)
    db.prepare(`INSERT INTO tasks (task_id,status,stage,model,objective,gpu_num,base_image,budget_minutes,created_at,updated_at,payload)
      VALUES (?, 'cancelled','finished','Qwen/Qwen3.5-9B','tpot',1,'isolated',10,1,1,?)`)
      .run(captureId, JSON.stringify({ auto_capture: true, capture_policy: 'on_demand', run_id: runId, token: 'private-task-marker' }))
  } finally {
    db.close()
  }
  const persisted = await query(`/v1/tasks/${taskId}`)
  assert.equal(persisted.data.task_id, taskId)
  assert.equal(persisted.data.status, 'cancelled')
  assert.equal(persisted.data.auto_capture, false)
  const captured = await query(`/v1/tasks/${captureId}`)
  assert.equal(captured.data.auto_capture, true)
  assert.equal(captured.data.capture_policy, 'on_demand')
  assert.equal(captured.data.run_id, runId)
  assert.doesNotMatch(JSON.stringify(captured), /private-task-marker/)
  await host.applyRuntimeTarget(buildCompleteRuntimeTarget({
    rows: base, resources: host.runtimeTargetSnapshot().resource.resources,
  }).target)
  await assert.rejects(request(`${origin}/v1/health`), /fetch failed/)
  const previous = new DatabaseSync(join(state, 'settings.db'))
  try {
    previous.prepare('UPDATE agent_settings SET selection=? WHERE id=1').run(JSON.stringify({
      engine: 'agh', workspace: join(root, 'retired-workspace'), route: '', model: '',
    }))
  } finally { previous.close() }
  await host.applyRuntimeTarget(activeTarget)
  await host.profileServices.managed.settle()
  const before = (await query('/settings')).data
  assert.deepEqual(before.agent, { owner: true, engine: 'agh', route: '', model: '', ready: false, legacyDefault: true })
  const listModels = async () => {
    const result = await query('/agent/models')
    assert.equal(result.status, 200, JSON.stringify(result))
    assert.doesNotMatch(JSON.stringify(result.data), /127\.0\.0\.1|synthetic-loop-fixture|secret:\/\//)
    return result.data.models
  }
  const chosen = (await listModels()).find(model => model.default)
  assert.deepEqual(chosen, { route: primary.route, model: primary.models[0].id, api, default: true,
    contextWindow: primary.models[0].contextWindow, maxOutputTokens: primary.models[0].maxTokens })
  // Change the default while the workbench is open. Saving the original selection must still
  // test and persist that exact pair, not whichever model is now first.
  const updated = structuredClone(host.profile)
  updated.provider.routes.unshift(routeFor('paa-added', 'probe-other'))
  await host.applyModelProfile(updated)
  assert.equal((await listModels()).find(model => model.default)?.model, 'probe-other')
  const selection = { engine: 'agh', route: chosen.route, model: chosen.model }
  const saveAgent = await authorize(selection, before.revision, '/agent/save')
  assert.equal(wire.requests.length, 0)
  let probe = await saveAgent()
  assert.equal(probe.status, 202, JSON.stringify(probe))
  const { job } = probe.data
  assert.ok(job)
  const deadline = AbortSignal.timeout(15000)
  while (probe.status === 202) {
    assert.equal(probe.data.job, job)
    await delay(50, undefined, { signal: deadline })
    probe = await query(`/ai/status/${encodeURIComponent(job)}`)
  }
  assert.equal(probe.status, 200, JSON.stringify(probe))
  assert.equal(probe.data.tested, true)
  // The operator chose a non-default model. Do not redirect pre-upgrade experiments to it.
  assert.deepEqual(probe.data.settings.agent, { ...selection, owner: true, ready: true, legacyDefault: true })
  assert.deepEqual((await query('/settings')).data.agent, probe.data.settings.agent)
  assert.equal(wire.requests.length, 1)
  const [{ body }] = wire.requests
  assert.equal(body.model, chosen.model)
  assert.deepEqual(body.tools ?? [], [])
  assert.equal(body.messages.filter(message => message.role === 'user').length, 1)
  assert.equal(host.kernel.sessions.size, 0)
  const usage = await host.profileServices.modelUsage(preview.id)
  assert.equal(usage.models.length, 1)
  const [charge] = usage.models
  assert.equal(charge.route, chosen.route)
  assert.equal(charge.model, chosen.model)
  assert.equal(charge.calls, 1)
  assert.ok(charge.input > 0 && charge.output > 0)
  assert.deepEqual((await query(runs)).data.runs, [])
  assert.deepEqual(await query(`/v1/tasks/${taskId}`), persisted)
  assert.deepEqual(await query(`/v1/tasks/${captureId}`), captured)
  assert.equal(JSON.parse(await readFile(join(directory, 'state.json'))).name, 'isolated')
  const initial = (await query('/settings')).data
  assert.equal(initial.configured, false)
  const marker = `sk-${randomUUID()}`
  let wrapping
  const approval = await aiAction(async (path, options) => {
    if (!options) {
      const { data } = await query(path)
      wrapping = data.key
      return data
    }
    return invoke('paa.console.execute', { path, ...options, revision: initial.revision }, randomUUID())
  }, 'save', marker)
  assert.equal(approval.state, 'approval-required')
  const aiDecision = (await host.profileServices.listDecisions(identity)).find(d => d.handle.id === approval.decision.id)
  const record = JSON.stringify(aiDecision)
  assert.ok(!record.includes(marker) && !record.includes(wrapping))
  assert.match(record, /registry\.npmjs\.org/)
  assert.match(record, /api\.deepseek\.com/)
  await host.profileServices.answerDecision({ handle: aiDecision.handle, revision: aiDecision.revision,
    commandId: randomUUID(), response: { option: 'rejected', value: null } }, identity)
  assert.deepEqual((await query('/settings')).data, initial)
  const draft = {
    mode: 'ssh', user: 'operator', host: 'gpu.invalid', port: 2222,
    key: process.platform === 'win32' ? 'C:\\Users\\测试 用户\\.ssh\\id_ed25519' : '/keys/identity',
    driver: '/srv/paa/drivers/source-override-code/bin/run.py', site: '/srv/site.json',
    reference: '/srv/reference', runs: '/srv/runs',
  }
  // Exercise the full source-install schema and consent screen, without contacting a remote host.
  const sourceInstall = { host: draft.host, user: draft.user, port: draft.port, key: draft.key,
    site: draft.site, reference: draft.reference, runs: draft.runs, python: '/opt/sg/bin/python',
    modelPath: '/data/models', sourcePath: '/data/sglang/python', sourceHash: 'c'.repeat(64),
    sharedPaths: '/data/libs/算子\n/opt/ops/shared.py' }
  const installReceipt = await invoke('paa.console.execute', {
    path: '/setup/install', method: 'POST', body: sourceInstall, revision: initial.revision,
  }, randomUUID())
  assert.equal(installReceipt.state, 'approval-required', JSON.stringify(installReceipt))
  const consent = (await host.profileServices.listDecisions(identity)).find(d => d.handle.id === installReceipt.decision.id)
  const fields = consent.request.spec.subject.presentation.reviewFields
  assert.ok(fields.some(field => field.value === sourceInstall.sourcePath))
  assert.ok(fields.some(field => field.value === sourceInstall.sourceHash))
  for (const path of sourceInstall.sharedPaths.split('\n')) assert.ok(fields.some(field => field.value === path))
  await host.profileServices.answerDecision({ handle: consent.handle, revision: consent.revision,
    commandId: randomUUID(), response: { option: 'rejected', value: null } }, identity)
  const [gsm] = (await query('/datasets')).data.items
  assert.equal(gsm.count, 1319)
  // Exercise a full-size decision and a final partial frame against AGH's
  // actual schema, approval journal and re-prepare flow, not a service stub.
  const examples = Array.from({ length: 1000 }, (_, i) => ({
    prompt: 'private-prompt:' + createHash('sha512').update(String(i)).digest('base64'),
    answer: 'private-label',
  }))
  const file = new File([JSON.stringify(examples)], '工作负载.json')
  const importPart = async (path, { body }) => {
    const id = randomUUID()
    const send = () => invoke('paa.console.execute', { path, method: 'POST', body }, id)
    const receipt = await send()
    assert.equal(receipt.state, 'approval-required')
    const decision = (await host.profileServices.listDecisions(identity)).find(d => d.handle.id === receipt.decision.id)
    const subject = decision.request.spec.subject
    assert.doesNotMatch(JSON.stringify(subject), /private-prompt:|private-label/)
    assert.ok(subject.presentation.reviewFields.some(field => field.value === body.datasetId))
    assert.equal((await query('/datasets')).data.items.length, 1)
    await host.profileServices.answerDecision({ handle: decision.handle, revision: decision.revision,
      commandId: randomUUID(), response: { option: 'allowed-once', value: null } }, identity)
    const outcome = await send()
    assert.equal(outcome.state, 'completed')
    assert.equal(outcome.output.status, 200, JSON.stringify(outcome.output))
    return outcome.output.data
  }
  const finalPart = await prepareUpload(file, (path, options) => options ? importPart(path, options) : query(path).then(r => r.data))
  assert.ok(finalPart.part > 1)
  const uploaded = await importPart('/datasets/upload', { body: finalPart })
  assert.equal(uploaded.item.count, examples.length)
  assert.equal(uploaded.item.id, finalPart.datasetId)
  const l3 = { model: '/data/models/模型 7B', gpus: '0,2', datasetId: gsm.id, nsys: '', port: 30030 }
  for (const [path, body] of [['/l3/check', l3], ['/l3/start', { ...l3, planHash: 'a'.repeat(64) }],
    ['/l3/activate', { id: 'd'.repeat(32), seal: 'e'.repeat(64) }]]) {
    const op = await invoke('paa.console.execute', { path, body, method: 'POST', revision: initial.revision }, randomUUID())
    assert.equal(op.state, 'approval-required', JSON.stringify(op))
    const decision = (await host.profileServices.listDecisions(identity)).find(d => d.handle.id === op.decision.id)
    const review = decision.request.spec.subject.presentation.reviewFields
    for (const value of Object.values(body).filter(Boolean)) assert.ok(review.some(field => field.value === String(value)))
    await host.profileServices.answerDecision({ handle: decision.handle, revision: decision.revision,
      commandId: randomUUID(), response: { option: 'rejected', value: null } }, identity)
  }
  assert.deepEqual((await query('/settings')).data, initial)
  async function authorize(body, revision, path = '/settings/save') {
    const id = randomUUID()
    const save = () => invoke('paa.console.execute', { method: 'POST', path, revision, ...(body && { body }) }, id)
    const receipt = await save()
    assert.equal(receipt.state, 'approval-required', JSON.stringify(receipt))
    const decision = (await host.profileServices.listDecisions(identity)).find(d => d.handle.id === receipt.decision.id)
    const review = decision.request.spec.subject.presentation
    if (body?.host) assert.ok(review.reviewFields.some(field => field.value === body.host))
    if (path === '/runtime/install') {
      assert.match(JSON.stringify(review), /GitHub Releases/)
      assert.doesNotMatch(JSON.stringify(review), /operator@gpu/)
    } else if (path === '/agent/save') {
      for (const value of [body.route, body.model]) assert.ok(review.reviewFields.some(field => field.value === value))
      assert.doesNotMatch(JSON.stringify(review), /retired-workspace|synthetic-loop-fixture|127\.0\.0\.1/)
    } else if (path !== '/settings/save') assert.ok(review.reviewFields.some(field => field.value === 'operator@gpu.invalid:2222'))
    await host.profileServices.answerDecision({ handle: decision.handle, revision: decision.revision,
      commandId: randomUUID(), response: { option: 'allowed-once', value: null } }, identity)
    return async () => {
      const outcome = await save()
      assert.equal(outcome.state, 'completed', JSON.stringify(outcome))
      return outcome.output
    }
  }
  const jobs = new DatabaseSync(join(state, 'data/tasks.db'))
  try {
    jobs.exec("UPDATE tasks SET status='running'")
    const blocked = await authorize(draft, initial.revision)
    assert.equal((await blocked()).status, 409)
    assert.deepEqual((await query('/settings')).data, initial)
    jobs.exec("UPDATE tasks SET status='cancelled'")
  } finally {
    jobs.close()
  }
  const delayed = await authorize({ ...draft, host: 'stale.invalid' }, initial.revision)
  const save = await authorize(draft, initial.revision)
  const saved = await save()
  assert.equal(saved.status, 200, JSON.stringify(saved))
  assert.equal(saved.data.host, draft.host)
  assert.equal(saved.data.key, draft.key)
  assert.notEqual(saved.data.revision, initial.revision)
  assert.equal((await delayed()).status, 409)
  assert.deepEqual((await query('/v1/tasks')).data.tasks, [])
  await host.applyRuntimeTarget(buildCompleteRuntimeTarget({
    rows: base, resources: host.runtimeTargetSnapshot().resource.resources,
  }).target)
  await host.applyRuntimeTarget(activeTarget)
  assert.deepEqual(saved.data.agent, probe.data.settings.agent)
  assert.deepEqual(await query('/settings'), saved)
  assert.deepEqual((await query('/datasets')).data.items, [gsm, uploaded.item])
  // A cold generation must not start a new engine (which recovers orphaned
  // tasks) to determine whether it may disconnect a previous generation.
  const siteFile = (await readdir(state, { recursive: true })).find(file =>
    file.endsWith('tasks.db') && ['sites', 's'].includes(file.split(/[\\/]/)[0]))
  const siteJobs = new DatabaseSync(join(state, siteFile))
  try {
    siteJobs.prepare(`INSERT INTO tasks (task_id,status,stage,model,objective,gpu_num,base_image,budget_minutes,created_at,updated_at)
      VALUES (?, 'running','S3','Qwen/Qwen3.5-9B','tpot',1,'isolated',10,1,1)`).run(taskId)
    for (const path of ['/settings/disconnect', '/settings/delete']) {
      const reject = await authorize({}, saved.data.revision, path)
      const refused = await reject()
      assert.equal(refused.status, 409, JSON.stringify(refused))
    }
    assert.equal(siteJobs.prepare('SELECT status FROM tasks').get().status, 'running')
    siteJobs.exec("UPDATE tasks SET status='cancelled'")
    const disconnect = await authorize({}, saved.data.revision, '/settings/disconnect')
    const paused = (await disconnect()).data
    assert.equal(paused.connection, 'disconnected')
    assert.equal(paused.host, draft.host)
    assert.equal((await query('/v1/tasks')).status, 409)
    const remove = await authorize({}, paused.revision, '/settings/delete')
    assert.equal((await remove()).data.host, '')
    assert.equal(siteJobs.prepare('SELECT status FROM tasks').get().status, 'cancelled')
    assert.deepEqual((await query('/datasets')).data.items, [gsm, uploaded.item])
  } finally { siteJobs.close() }
  const reset = await authorize({ mode: 'inherit' }, (await query('/settings')).data.revision)
  assert.equal((await reset()).data.configured, false)
  assert.deepEqual(await query(`/v1/tasks/${taskId}`), persisted)
  const legacy = new DatabaseSync(join(state, 'settings.db'))
  try {
    const old = { ...draft, managed: true, release: 'a'.repeat(64), ready: true, deepReady: true,
      kbId: 'b'.repeat(64), kbName: 'private-library-marker' }
    legacy.prepare('UPDATE server SET config=?, version=? WHERE id=1').run(JSON.stringify(old), randomUUID())
    const upgraded = (await query('/settings')).data
    assert.equal(upgraded.host, old.host)
    assert.equal(upgraded.ready, false)
    assert.equal(upgraded.configured, false)
    assert.ok(!('kbId' in upgraded) && !('kbName' in upgraded))
    assert.deepEqual(JSON.parse(legacy.prepare('SELECT config FROM server WHERE id=1').get().config), old)
  } finally {
    legacy.close()
  }
  assert.equal(host.kernel.sessions.size, 0)
  await host.close()
  host = undefined
  await assert.rejects(request(`${[...endpoints].at(-1)}/v1/health`), /fetch failed/)
  assert.equal(wire.requests.length, 1)
  assertLoopbackOnly()
  console.log('PASS: packaged AGH, sessionless model discovery, pinned save and metering, public catalog, GSM8K, encrypted multipart dataset approvals, busy guard, SSH disconnect/delete, site isolation, persistence, upgrade and shutdown')
} finally {
  globalThis.fetch = request
  try {
    await Promise.all([host?.close(), wire?.close()])
  } finally {
    restoreLoopbackOnly()
    await rm(root, { recursive: true, force: true })
  }
}
