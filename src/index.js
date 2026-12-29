import { agnes } from '../package.json'
import { createSession, targetName, validateAction, validateDraft } from './settings.js'
import { preflightPath, validModel } from './model.js'
import { registerModels } from './agh-models.js'
import { validateAgent, validateRun, validateTask } from './agent-config.js'
import { connectionActions } from './connection.js'
import { catalog as messages } from './messages.js'
import bridge from './locales/bridge.js'

const { services } = agnes.plugins[0].capabilities
const catalog = PAA_PUBLIC_CATALOG
const routeBase = 'http://127.0.0.1'
const english = messages(bridge)
const runs = '/v1/paa/runs'
const tasks = '/v1/tasks'
const reads = new Set(['/settings', '/agent/models', '/ai/key', '/datasets', '/datasets/key', '/datasets/status', '/l3/resources', '/l3/status',
  '/runtime/info', '/v1/health', '/v1/gpus', '/v1/models', tasks, runs])
const settingsActions = {
  ...connectionActions,
  '/settings/connect': '测试 SSH 连接',
  '/settings/check': '只读检测 GPU 实验环境',
  '/settings/save': '保存并切换 PAA 实验服务器',
}
const actions = {
  '/agent/test': '测试 AGH 后台模型（不保存选择）',
  '/agent/save': '切换 AI 引擎（不复制底座凭据）',
  '/agent/decision': '核对本轮候选补丁的 GPU 执行授权',
  '/ai/test': '测试 DeepSeek 连接（不保存密钥）',
  '/ai/save': '测试连接并为当前 AGH 用户加密保存 DeepSeek 密钥',
  '/ai/remove': '移除当前 AGH 用户保存的 DeepSeek 密钥',
  '/setup/inspect': '只读检测 SSH 主机、SGLang、模型和显卡',
  '/setup/install': '部署隔离运行器、驱动和离线公开经验并切换服务器',
  '/environment/plan': '只读核对版本、目标目录、可用空间和已托管环境',
  '/environment/start': '在服务器独立目录准备环境，不切换配置、不启动模型',
  '/environment/remove': '永久删除指定的未使用托管环境及其下载缓存',
  '/datasets/upload': '将评测请求导入当前用户的本地数据集（不发送到 GPU 服务器）',
  '/datasets/remove': '移除本地上传的数据集（保留服务器副本和历史实验）',
  '/datasets/deploy': '通过 SSH 将完整评测数据集部署到当前用户的远端工作区',
  '/l3/check': '同步内置 GSM8K-1319，执行 ninja --version（推理环境优先）并检查 L3 站点、显卡和评测依赖',
  '/l3/start': '确认 GSM8K（1319 题）、所选显卡与启动参数，执行 41 请求冒烟',
  '/l3/activate': '核对实测证据、封存 S0 并切换 L3 参考实验',
  '/tune/start': '启动 SGLang 单卡离线调优（不修改在线服务）',
  '/tune/cancel': '请求终止离线调优任务',
}
// Stage requests can never add or replace a creation-time grant.
const launch = ['launch_config', 'confirmation']
const stages = {
  s0: ['启动 S0 冒烟', [...launch, 'benchmark']], s1: ['启动 S1 基线', launch],
  's1/review': ['登记基线决定', ['decision', 'aa_sha256', 'criteria', 'confirmation']],
  s2: ['启动 S2 性能分析', launch], s3: ['生成 S3 筛选材料'], 's3/review': ['登记候选复核', ['confirmation']],
  s4: ['启动 S4 验证', [...launch, 'candidate']], s5: ['启动 S5 对照实验', [...launch, 'p2_role']],
  's5/review': ['登记机制核对', ['finding', 'confirmation']],
  s6: ['启动 S6 质量验收', launch], s7: ['生成 S7 报告'], pause: ['暂停实验'], resume: ['继续实验'],
}

function requireOperator(c) {
  if (c.source !== 'client-web' || c.actor.role === 'agent' || c.actor.role === 'extension') {
    throw Error('PAA_WORKBENCH_REQUIRED')
  }
  c.signal.throwIfAborted()
}

// Reference runs use the configured directory name, not necessarily an API-generated ID.
function route({ path, method = 'GET', key, body }) {
  const url = new URL(path, routeBase)
  if (url.origin !== routeBase || url.pathname + url.search !== path || url.hash) throw Error('PAA_INVALID_PATH')
  const run = /^\/v1\/paa\/runs\/([^/]+)(?:\/(.+))?$/.exec(url.pathname)
  const task = /^\/v1\/tasks\/t_[a-f0-9]{12}(?:\/(report|approve))?$/.exec(url.pathname)
  if (run && /[/\\\p{Cc}]/u.test(decodeURIComponent(run[1]))) throw Error('PAA_INVALID_ID')
  if (method === 'GET') {
    if (reads.has(path)) return
    if (path === '/history' || path === '/upgrade/status') return
    const archive = /^\/history\/[a-f0-9]{64}(\/.+)$/.exec(path)
    if (archive) {
      const query = archive[1]
      if (!/^\/(?:v1\/tasks(?:[?/]|$)|v1\/paa\/runs(?:\?|$|\/\d{8}-api-[a-f0-9]{24}(?:\/|$))|agent\/attempt\/)/.test(query)) {
        throw Error('PAA_ROUTE_NOT_ALLOWED')
      }
      return route({ path: query })
    }
    if (path === '/environment/current' || /^\/(?:ai|runtime|environment)\/status\/[a-f0-9-]{36}$/.test(path)) return
    if (/^\/agent\/attempt\/\d{8}-api-[a-f0-9]{24}\/[1-5]$/.test(path)) return
    if (/^\/tune\/(?:list(?:\?offset=[1-9]\d{0,8})?|resources|status\/[a-f0-9]{32})$/.test(path)) return
    if (/^\/v1\/tasks\?limit=(?:[1-9]\d?|100)(?:&offset=[1-9]\d{0,8})?$/.test(path)) return
    if (/^\/v1\/paa\/runs\?offset=[1-9]\d{0,8}$/.test(path)) return
    if (url.pathname === `${runs}/preflight`) {
      const model = url.searchParams.get('model')
      const count = url.searchParams.get('gpu_num')
      if (validModel(model) && (count === null || /^[1-9]\d*$/.test(count)) && path === preflightPath(model, count)) return
      throw Error('PAA_INVALID_PREFLIGHT')
    }
    if (!url.search && task && task[1] !== 'approve') return
    if (!url.search && run && [undefined, 'report', 's7/report', 's7/patch'].includes(run[2])) return
  } else if (method === 'DELETE' && !url.search && !key && body === undefined) {
    if (run && !run[2]) return '从控制台删除任务（保留实验文件）'
    if (task && !task[1]) return '取消任务'
  } else if (method === 'POST') {
    if (path === '/runtime/install' && key === undefined && body === undefined) return '准备 AGH 本地 Python 运行时'
    if (!key && Object.hasOwn(actions, path)) {
      if (path.startsWith('/agent/')) validateAgent(path, body)
      else validateAction(path, body)
      return actions[path]
    }
    if (!key && Object.hasOwn(settingsActions, path)) {
      validateDraft(path, body)
      return settingsActions[path]
    }
    if (path === runs && /^[a-f0-9-]{36}$/.test(key) && body?.objective === 'tpot' &&
        Number.isSafeInteger(body.gpu_num) && body.gpu_num > 0 && validModel(body.model)) {
      validateRun(body)
      return '创建并自动推进推理优化实验'
    }
    if (path === tasks && !key && validModel(body?.model)) {
      validateTask(body)
      return '提交推理优化任务'
    }
    if (task?.[1] === 'approve' && !key && !Object.keys(body ?? {}).length && url.searchParams.has('decision') &&
        [...url.searchParams.keys()].every(k => k === 'decision' || k === 'note')) return '登记人工决定'
    if (run && !url.search && !key && Object.hasOwn(stages, run[2])) {
      const [title, fields = []] = stages[run[2]]
      if (Object.keys(body ?? {}).every(field => fields.includes(field))) return title
    }
  }
  throw Error('PAA_ROUTE_NOT_ALLOWED')
}

// Match the profile service result limit, including base64 expansion for binary deliveries.
async function payload(response, binary) {
  const limit = (services[0].maxResultBytes - 256) * (binary ? 0.75 : 1)
  const chunks = []
  let length = 0
  for await (const chunk of response.body) {
    length += chunk.byteLength
    if (length > limit) throw Error('PAA_RESPONSE_TOO_LARGE')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks, length)
}

async function send(runtime, { path, method = 'GET', key, body }, c) {
  const headers = {}
  if (key) headers['Idempotency-Key'] = key
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  let response
  try {
    const endpoint = path === '/agent/decision' ? '/internal/decision'
      : path.startsWith('/agent/attempt/') ? path.replace('/agent/', '/internal/')
      : /^\/v1\/tasks\/t_[a-f0-9]{12}$/.test(path) && method === 'GET'
        ? path.replace('/v1/tasks/', '/internal/task/') : path
    response = await runtime.request(endpoint, {
      method, headers, signal: c.signal, redirect: 'error',
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
  } catch (error) {
    c.signal.throwIfAborted()
    if (error.message === 'PAA_UNSUPPORTED_PLATFORM') {
      return { status: 501, data: { detail: '内置 PAA 支持 Windows x64、Apple 芯片 Mac 和 Linux x86-64（glibc）。' } }
    }
    if (error.message === 'PAA_START_FAILED') {
      return { status: 503, data: { detail: '内置 PAA 启动失败，请检查插件安装包、AGH 数据目录权限及剩余空间。' } }
    }
    if (!(error instanceof TypeError)) throw error
    const detail = method === 'GET' ? '内置 PAA 连接中断，请刷新重试。' : '未收到 PAA 回执，请刷新任务列表核对执行结果。'
    return { status: 502, data: { detail } }
  }
  const { status } = response
  if (response.ok && path.endsWith('/s7/patch')) {
    const filename = /^attachment; filename="([a-z0-9-]+\.(?:patch|zip))"$/.exec(response.headers.get('content-disposition'))?.[1]
    if (!filename) {
      await response.body?.cancel()
      throw Error('PAA_INVALID_ATTACHMENT')
    }
    const bytes = await payload(response, true)
    if (!bytes.length) throw Error('PAA_EMPTY_PATCH')
    return { status, data: { filename, base64: bytes.toString('base64') } }
  }
  if (response.ok && path.endsWith('/s7/report')) return { status, data: (await payload(response, false)).toString() }
  if (!response.headers.get('content-type')?.includes('application/json')) {
    await response.body?.cancel()
    return { status: response.ok ? 502 : status, data: { detail: '服务未返回 PAA 格式的数据。' } }
  }
  return { status, data: JSON.parse((await payload(response, false)).toString()) }
}

const labels = {
  model: '模型', objective: '优化目标', gpu_num: 'GPU 数量', budget_minutes: '预算（分钟）',
  base_image: '基础镜像', candidate: '候选方案', decision: '决定', criteria: '验收口径',
  finding: '核对结论', confirmation: '确认事项', launch_config: '启动配置', p2_role: 'P2 配置',
  benchmark: '基准测试', aa_sha256: '基线摘要',
  mode: '来源', host: '服务器', user: 'SSH 用户', port: 'SSH 端口', key: 'AGH 主机密钥路径',
  driver: '驱动入口', site: '站点配置', reference: '参考实验', runs: '输出目录',
  id: '目标 ID',
  base: '数据盘目录', target: '目标目录', delivery: '下载端', mirror: '依赖镜像', commit: 'Git 提交',
  packages: '运行环境与主要版本', origins: '文件来源', lock: '依赖锁摘要（SHA-256）',
  gpus: '实验 GPU 编号', nsys: 'Nsight Systems',
  datasetId: '评测数据 SHA-256', samples: '每轮回放前 N 条', name: '文件名', count: '请求总数',
  bytes: '规范化字节数', part: '当前分片', parts: '总分片数',
  planHash: '站点计划摘要（SHA-256）', seal: '实测证据摘要（SHA-256）',
  python: '推理 Python', modelPath: '模型路径', level: '调优层级', gpu: 'GPU 编号',
  sourcePath: 'SGLang 源码导入目录', sourceHash: 'SGLang 源码指纹（SHA-256）',
  engine: 'AI 引擎', route: '底座模型路由', runId: '实验 ID',
  hash: '本次审批摘要 SHA-256', optimization: '优化模式', attempts: '草稿提交检查上限（版）',
  hours: '自动推进上限（小时）', sourceConsent: '允许发送相关源码', approval: '补丁审批方式',
  executionConsent: '授权本实验自动执行通过检查的补丁',
}

// The host chooses a language when rendering a decision, including pending
// decisions. Never bind the viewer's locale to the prepared operation.
function bilingual(zh, en = english(zh)) {
  return zh === en ? zh : { 'zh-CN': zh, en }
}

function approvalFields(fields) {
  // AGH hides the entire list above 16 rows. Group short request parameters
  // first, retaining the individual risk statements and full paths.
  const text = (value, lang) => value[lang] ?? value
  if (fields.length > 16) {
    const compact = new Set([labels.objective, labels.gpu_num, labels.budget_minutes, labels.base_image,
      labels.optimization, labels.attempts, labels.hours, labels.sourceConsent, labels.approval,
      labels.executionConsent, labels.port, labels.gpu, labels.level, labels.samples])
    const grouped = fields.filter(f => compact.has(f.label)).slice(0, fields.length - 15)
    if (grouped.length > 1) {
      const summary = translate => grouped.map(f => `${translate(f.label)}: ${f.value}`).join(' · ')
      fields = fields.filter(f => !grouped.includes(f))
      fields.push({ label: '请求参数', value: bilingual(summary(s => s), summary(english)) })
    }
  }
  const result = {}
  if (fields.length > 16) {
    result.additionalFields = fields.splice(15)
    fields.push({ label: '其他参数', value: bilingual('请展开详情核对所有附加参数。') })
  }
  const limit = (value, lang) => {
    const s = text(value, lang)
    return s.length <= 512 ? s : s.slice(0, 490) + (lang === 'en' ? '… (see details)' : '…（完整内容见详情）')
  }
  result.reviewFields = fields.map(({ label, value }) => ({
    label: bilingual(label), value: bilingual(limit(value, 'zh-CN'), limit(value, 'en')),
  }))
  return result
}

function presentation(title, input, config, dataset, environment) {
  const localData = input.path.startsWith('/ai/') || ['/agent/test', '/agent/save', '/datasets/upload', '/datasets/remove'].includes(input.path)
  const reviewFields = [
    { label: '内置 PAA 请求', value: `${input.method} ${input.path}` },
    input.path === '/runtime/install' ? { label: '保存位置', value: 'AGH 主机 · 插件运行时缓存' } :
    localData ? { label: '保存位置', value: 'AGH 本机 · 当前用户' } :
    // AGH re-prepares pending approvals. A competing save must reach the revision
    // check, not change the approved presentation and trigger an operation ID conflict.
    Object.hasOwn(settingsActions, input.path) || input.path.startsWith('/setup/') || input.path.startsWith('/environment/')
      ? { label: '原配置版本', value: input.revision.slice(0, 12) }
      : { label: '当前服务器', value: targetName(config) },
  ]
  if (input.path === '/runtime/install') {
    reviewFields.push({ label: '授权范围', value: '优先使用内置包，否则从 GitHub Releases 下载当前平台的 Python 运行时，校验后安装。不修改系统 Python 或远程服务器。' })
  }
  if (Object.hasOwn(connectionActions, input.path)) {
    const remove = input.path === '/settings/delete'
    reviewFields.push(
      { label: 'SSH 目标', value: `${targetName(config)}:${config.port}` },
      { label: '范围', value: remove
        ? '仅删除本机保存的 SSH 和工作区路径配置，不删除私钥、远端工作区、模型或实验数据，不自动切换到其他 SSH 主机。'
        : input.path === '/settings/disconnect'
          ? '确认没有任务后停止访问；保留连接、初始化和实验配置，直至主动重新连接。'
          : '使用当前配置验证非交互登录，核对已部署的工作区。不会自动部署、启动实验或恢复任务。' },
    )
  }
  if (input.path.startsWith('/agent/') && input.body.engine === 'agh') {
    reviewFields.push({ label: '授权范围', value: '向所选 AGH 模型发送一次随机校验码，费用由该账户承担。不发送实验数据，不读取账户密钥。' })
    if (config.agent.legacyDefault && input.path === '/agent/save') {
      reviewFields.push({ label: '旧实验', value: '如选择当前默认模型，原先跟随默认模型的旧实验将绑定到此账户和模型。不会自动续跑。' })
    }
  }
  if (input.path === '/setup/install') {
    reviewFields.push({ label: '升级保护', value: '任务运行中请暂缓升级。仅在引擎、环境与 S0 封存证据核对通过后沿用原实验目录；否则旧版本仅供查看，需要重新初始化 L3。不会自动续跑。' })
  }
  const create = input.path === runs || input.path === tasks
  const resume = input.path.endsWith('/resume')
  const agent = config.agent
  if (create) {
    reviewFields.push(
      { label: '候选来源', value: '只根据本轮实测热点研究新补丁，公开经验仅供参考，不复用预置补丁。无法开发时保留原版并暂停。' },
      { label: 'S3 自动补采', value: input.body.capture_policy === 'on_demand'
        ? '仅本次任务：保留适用时的一次投影补采，另允许 AI 在开发及修复中多次按需补采。优先离线分析，必要时额外占用原 GPU 和端口，完整回放原版冻结负载，无需再次确认。相同模式的热点复用结果。不授权执行生成代码，不代替 S4 验证。'
        : input.body.auto_capture === true
        ? '仅授权本次任务在命中适用热点且通过检查时，额外占用原 GPU 和端口，按冻结请求回放原版，最多一次。仅提供分析证据，不授权执行生成代码，不代替 S4 验证。'
        : '未授权额外占用 GPU 回放原版。补丁审批不包含补采授权。' },
    )
    if (input.path === tasks) {
      reviewFields.push({ label: '任务管理', value: '由 PAA 任务入口推进和审批，不授予 AGH 自主开发权限。只有同机 Linux 上启用的 OpenCode 能自动开发，否则将在 S3 暂停。' })
      for (const [name, value] of [['gpu_num', '1'], ['base_image', 'sglang:baseline'], ['budget_minutes', '1440']]) {
        if (!Object.hasOwn(input.body, name)) reviewFields.push({ label: labels[name], value })
      }
    }
  }
  if (resume || input.path.includes('/approve?')) {
    reviewFields.push({ label: '既有授权', value: '沿用创建时的策略和剩余预算，不新增或重置 S3 补采授权。' })
  }
  if (input.path === runs || resume || (input.path === tasks && agent.engine === 'opencode')) {
    reviewFields.push({ label: '复核引擎', value: agent.engine === 'agh'
      ? `AGH 后台模型 · ${agent.route ? agent.route + ' / ' + agent.model : '尚未选择'} · 发送实验摘要及候选证据，可能产生费用。`
      : 'OpenCode 兼容模式 · 发送复核材料给配置的模型，可能产生费用。' })
    if (agent.engine === 'agh') reviewFields.push({ label: '后台调用上限', value: '每个实验最多 512 次、累计预估 1600 万 token（按输入字节和预留输出计算）。暂停或重试不重置。实际费用以模型账户为准。' })
    if (input.body?.optimization === 'autonomous') {
      const auto = input.body.approval === 'auto'
      reviewFields.push({ label: '实验计时', value: '确认暂停或自动推进因报错停止后不再计时，恢复时沿用剩余时限。等待审批仍计时。' })
      reviewFields.push({ label: '自主开发', value: '向 AGH 模型发送本轮受限框架源码、模型结构、实测热点及修复反馈，用于分析、编写和复核新补丁。' })
      if (auto) {
        title = '仅授权本次实验自动执行 AI 生成的补丁并进行 GPU 实测'
        reviewFields.push({ label: '自动审批风险', value: `最多提交 ${input.body.attempts} 版草稿、${input.body.hours} 小时。通过静态检查后以 SSH 用户权限执行生成代码，失败可自动修复并再次实测，不再逐版询问。确认超时后，继续运行将重新核对并按原授权重测同一版。不是系统级沙箱，不自动上线。` })
      } else reviewFields.push({ label: '执行限制', value: '每个新补丁通过静态检查后，仍须逐版人工批准才能以 SSH 用户权限执行 GPU 实测。' })
    } else if (agent.engine === 'opencode') {
      reviewFields.push({ label: '开发范围', value: config.autoDevelop
        ? '同机 Linux 上可向模型发送相关源码、模型结构和实测热点，自动开发并运行通过检查的生成代码。不是系统级沙箱。'
        : '此环境仅支持 OpenCode 复核，不会通过 SSH 自主开发。新任务无法开发时在 S3 暂停。' })
    } else if (resume) {
      reviewFields.push({ label: '补丁审批', value: '若本实验已选自动审批，恢复后可继续以 SSH 用户权限执行静态检查通过的补丁，不逐版询问。' })
    }
  }
  if (input.path === '/agent/decision') {
    title = input.body.decision === 'approve' ? '批准此版本生成代码在 SSH 服务器执行 GPU 实测和后续验收' : '拒绝执行此候选'
    reviewFields.push({ label: '风险', value: '请先在实验中审查计划、补丁和测试代码。远端以 SSH 用户权限运行生成代码，不是系统级沙箱。' })
  }
  if (input.path === '/ai/test' || input.path === '/ai/save') {
    reviewFields.push(
      { label: '本机程序', value: '按需从 registry.npmjs.org 安装并校验 OpenCode，不修改全局环境。' },
      { label: '模型调用', value: 'api.deepseek.com · deepseek-flash · 发送固定测试消息，可能产生费用。' },
      { label: '凭据', value: input.body.token ? '本次输入的密钥' : '当前用户已保存的密钥' },
    )
    if (input.path === '/ai/save') reviewFields.push({ label: '后续使用', value: '自动复核会将实测摘要、候选材料发给 DeepSeek；本机 Linux 开发还可能发送相关代码。' })
  }
  // Localize only authored messages, never a path, model, dataset name or
  // operator's decision that happens to match a UI label.
  for (const field of reviewFields) {
    if (field.label === '内置 PAA 请求' || field.label === 'SSH 目标' ||
        (field.label === '当前服务器' && config.host)) continue
    field.value = bilingual(field.value)
  }
  if (dataset) {
    const value = bilingual(`${dataset.name} · ${dataset.count} 条 · ${dataset.bytes} 字节`,
      `${dataset.name} · ${dataset.count} requests · ${dataset.bytes} bytes`)
    reviewFields.push({ label: '评测数据', value })
    if (input.path === '/tune/start') {
      title = '同步完整数据集并在所选单卡回放真实请求（不修改在线服务）'
    }
  }
  if (environment) {
    for (const [key, value] of Object.entries(environment)) {
      if (value !== '') reviewFields.push({ label: labels[key], value: String(value) })
    }
  }
  for (const [key, value] of Object.entries(input.body ?? {})) {
    if (key === 'port' && input.path.startsWith('/l3/')) {
      reviewFields.push({ label: '实验服务端口（仅回环）', value: String(value) })
      continue
    }
    if (key === 'sharedPaths' && typeof value === 'string') {
      for (const path of value.split('\n')) {
        reviewFields.push({ label: '授权仓库外共享代码（目录含子项）', value: path })
      }
    } else if (key === 'model' && typeof value === 'string' && value.length > 512) {
      let offset = 0
      while (offset < value.length) {
        const end = offset + (/[\uD800-\uDBFF]/.test(value[offset + 511]) ? 511 : 512)
        reviewFields.push({ label: offset ? '模型（续）' : labels.model, value: value.slice(offset, end) })
        offset = end
      }
    } else if (Object.hasOwn(labels, key) && value !== '') reviewFields.push({ label: labels[key], value: String(value) })
  }
  return { title: bilingual(title), ...approvalFields(reviewFields) }
}

export const main = {
  inject: agnes.plugins[0].inject,
  apply(ctx) {
    const models = registerModels(ctx)
    const sessions = new Map()
    function session(c) {
      const key = JSON.stringify([c.scope.profileId, c.actor.org, c.actor.id, c.actor.role])
      if (!sessions.has(key)) sessions.set(key, createSession(c.actor, models))
      return sessions.get(key)
    }
    ctx.effect(() => async () => { await Promise.all([...sessions.values()].map(value => value.close())) })
    const [read, execute] = services
    ctx.services.register({ ...read, async handler({ path, revision }, c) {
      requireOperator(c)
      if (path === '/knowledge/public') return { status: 200, data: catalog }
      route({ path })
      return session(c).dispatch({ path, revision }, c, send)
    } })
    ctx.services.register({ ...execute,
      async prepare(input, c) {
        requireOperator(c)
        const action = route(input)
        if (!action) throw Error('PAA_EFFECT_REQUIRED')
        const config = session(c).settings(c.scope.profileId)
        const prepared = { ...input, revision: input.revision ?? config.revision }
        const id = input.body?.datasetId
        const item = id && input.path !== '/datasets/upload' ? session(c).datasetInfo(id) : undefined
        const environment = input.path.startsWith('/environment/') && input.body.planHash
          ? session(c).environmentReview(input.body, prepared.revision) : undefined
        return { input: prepared, presentation: presentation(action, prepared, { ...config, agent: session(c).agent() }, item, environment) }
      },
      async handler(_input, c) {
        requireOperator(c)
        if (!c.admission?.approval) throw Error('PAA_ADMISSION_REQUIRED')
        const { input } = c.admission.prepared
        if (!route(input)) throw Error('PAA_EFFECT_REQUIRED')
        return session(c).dispatch(input, c, send)
      },
    })
  },
}
