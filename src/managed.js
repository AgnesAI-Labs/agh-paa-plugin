import { randomUUID } from 'node:crypto'
import { posix } from 'node:path'
import { readFile } from 'node:fs/promises'
import { diagnose } from './diagnostics.js'
import { engineImage } from './runtime.js'
import { remote, sha256, SetupError, SSHError } from './tools.js'
import { inspection } from './environment-probe.js'
import sourceProbe from './sg_source.py'
import inferenceEnv from './inference_env.py'
import ninjaInventory from './ninja_inventory.py'
import inventoryScript from './discover.py'
import releases from './release.py'
import runnerScript from './tuner.py'
import datasetScript from './datasets.py'
import siteScript from './l3_site.py'
import smokeScript from './l3_smoke.py'
import jobScript from './l3_job.py'
import busyProbe from './ssh_busy.py'
import tuneHistory from './tune-history.py'
import { compatibility, l3Target } from './compatibility.js'

// Both SSH scripts are self-contained. The deployed runner hash includes the same
// source checks used during discovery; changing either invalidates old releases.
const discover = [sourceProbe, inferenceEnv, ninjaInventory, inventoryScript].join('\n')
const tuner = [sourceProbe, inferenceEnv, runnerScript, datasetScript, siteScript, smokeScript, jobScript].join('\n')

const runnerHash = sha256(tuner)
const engineHash = engineImage.sha256
const installerHash = sha256(releases)
const release = sha256(JSON.stringify([engineHash, runnerHash, installerHash]))
const releaseArgs = owner => ({ owner, engineHash, runnerHash, release })
const inventory = ({ python, sourcePath, sharedPaths, modelPath, site, reference, ...ssh }, signal) =>
  remote(ssh, discover, { python, sourcePath, sharedPaths, modelPath, site, reference }, signal)

const sourceChanged = 'SGLang 源码、提交或解释器已变化。请在服务器环境中重新检测并初始化，确认后再调优。'
function matchesSource(selection, { source, python, sourceIssue }) {
  if (sourceIssue || (selection.sharedPaths || '') !== (source?.sharedPaths || '')) return false
  if (!source) return !selection.sourcePath && !selection.sourceHash
  return selection.sourcePath === source.pythonPath && selection.sourceHash === source.fingerprint &&
    selection.python === python
}

async function deployment(ssh, owner, signal, manifestHash) {
  return remote(ssh, releases, { action: 'status', ...releaseArgs(owner), manifestHash }, signal)
}

async function publish(ssh, owner, signal) {
  const status = await deployment(ssh, owner, signal)
  if (status.ready) return status
  const engine = await readFile(new URL(engineImage.file, import.meta.url), { signal })
  if (sha256(engine) !== engineHash) throw new SetupError('内置引擎与发布版本的摘要不符，已停止上传。')
  const result = await remote(ssh, releases, { ...releaseArgs(owner), action: 'install',
    engine: engine.toString('base64'), runner: tuner }, signal)
  if (!result.ready) throw new SetupError(result.checks?.find(row => !row.ok)?.detail || '远程部署未通过完整性校验。')
  return result
}

// Do not release the connection gate while a sibling SSH process is still running.
async function parallel(requests) {
  const results = await Promise.allSettled(requests)
  const failure = results.find(r => r.status === 'rejected')
  if (failure) throw failure.reason
  return results.map(r => r.value)
}

async function inspect(body, owner, install, signal) {
  const scan = install ? inventory(body, signal) : remote(body, inspection, {
    python: body.python, sourcePath: body.sourcePath, sharedPaths: body.sharedPaths,
    modelPath: body.modelPath, site: body.site, reference: body.reference,
    registered: body.registered,
  }, signal)
  const [info, installed] = await parallel([scan, install
    ? scan.then(result => {
        if (!matchesSource(body, result)) throw new SetupError(sourceChanged)
        return publish(body, owner, signal)
      })
    : deployment(body, owner, signal)])
  let deepReady = false
  // A custom parent must not let a different principal or release resume these runs.
  if (body.runs) installed.runs = posix.join(body.runs, owner, installed.release)
  if (installed.ready && body.site && body.reference) {
    const { checks } = await diagnose({ ...body, driver: installed.driver, runs: installed.runs }, true, signal)
    deepReady = checks.length > 0 && checks.every(row => row.ok)
    installed.checks.push(...checks.map(row => ({ ...row, label: `L3 · ${row.label}` })))
  } else {
    installed.checks.push({ label: 'L3 · 参考实验', ok: false, optional: true, detail: '初始化后可用第 4 步向导生成站点并执行 S0，已有站点可填高级路径。不影响 L1 / L2。' })
  }
  return { ...info, deployment: installed, deepReady }
}

async function verify(config, owner, signal) {
  if (!config.managed || config.release !== release) throw new SetupError('运行器未初始化或版本已更新，请从服务器环境重新初始化。')
  const status = await deployment(config, owner, signal, config.manifestHash)
  if (!status.ready || status.workspace !== config.workspace || status.manifestHash !== config.manifestHash) {
    throw new SetupError('运行器或公开目录校验失败，请在服务器环境中重新检测。')
  }
  return status
}

async function reconnect(config, owner, signal) {
  const current = config.managed && config.release === release
  const full = config.managed ? current && config.deepReady : config.mode === 'ssh'
  // Do not republish, change the selected model, or interpret a busy GPU as drift.
  const [login, installed, info] = await parallel([
    diagnose(config, full, signal),
    current && deployment(config, owner, signal, config.manifestHash),
    current && inventory(config, signal),
  ])
  if (!login.checks[0].ok) throw new SSHError(login.checks[0].detail)
  const verified = login.checks.every(row => row.ok)
  if (!config.managed) return full ? { ready: verified } : {}
  const ready = current && installed.ready && installed.workspace === config.workspace &&
    installed.manifestHash === config.manifestHash && matchesSource(config, info)
  return { ready, deepReady: ready && full && verified }
}

export function managedSite(owner, datasets) {
  const seals = compatibility(owner, { engineHash, tuner })
  function copies(config, ids, signal) {
    return remote(config, tuner, { datasets: true, action: 'status', workspace: config.workspace, ids }, signal)
  }

  async function deploy(config, datasetId, signal, samples) {
    const { item, data, plan } = datasets.load(datasetId)
    if (samples > item.count) throw new SetupError(`该数据集只有 ${item.count} 条请求，请调整回放数量。`)
    const status = await copies(config, [datasetId], signal)
    if (status.ids.includes(datasetId)) return { id: datasetId, name: item.name, reused: true }
    const result = await remote(config, tuner, { datasets: true, action: 'deploy', workspace: config.workspace,
      datasetId, payload: data.toString('base64'), plan: plan?.toString('base64') ?? '' }, signal)
    if (result.id !== datasetId || typeof result.reused !== 'boolean') throw new SetupError('服务器未确认评测数据摘要。')
    return { id: datasetId, name: item.name, reused: result.reused }
  }

  async function l3(config, { path, body }, signal) {
    const action = path.slice('/l3/'.length)
    if (!config.managed || !config.ready) throw new SetupError('请先从服务器环境初始化当前版本的工作区。')
    if (action !== 'status') await verify(config, owner, signal)
    if (action === 'check') await deploy(config, body.datasetId, signal)
    const target = l3Target(config)
    // A fresh S0 is bound to the active installation, not the carried namespace.
    if (config.executionRelease) target.runs = posix.join(posix.dirname(config.runs), release)
    const result = await remote(config, tuner, { ...body, ...target, l3: true, action,
      binding: sha256(JSON.stringify(target)), runnerHash,
      id: action === 'start' ? randomUUID().replaceAll('-', '') : body?.id }, signal)
    if (action === 'activate') {
      const folder = `${config.workspace}/bootstrap/${release}/${body.id}`
      if (result.status !== 'sealed' || result.id !== body.id || result.seal !== body.seal ||
          result.site !== `${folder}/site.json` || !result.reference?.startsWith(`${folder}/`) ||
          !/^\d{8}-[a-zA-Z0-9_-]+$/.test(result.reference.slice(folder.length + 1))) {
        throw new SetupError('未找到与已确认摘要对应的封存记录，请刷新后重试。')
      }
    }
    return result
  }

  return {
    release,
    carry: seals.carry,
    l3,
    reconnect: (config, signal) => reconnect(config, owner, signal),
    async busy(config, signal) {
      const result = await remote(config, busyProbe, { workspace: config.workspace }, signal)
      if (typeof result.busy !== 'boolean') throw new SetupError('无法确认远端任务状态，未切换服务器。')
      return result.busy
    },
    async dataset(config, { path, body }, signal) {
      await verify(config, owner, signal)
      if (path === '/datasets/status') return copies(config, datasets.list().map(item => item.id), signal)
      return deploy(config, body.datasetId, signal)
    },
    inspect: (body, install, signal) => inspect(body, owner, install, signal),
    async checkDeep(config, signal) {
      if (!config.configured) throw new SetupError('深度实验需要先配置并验证站点和 S0 参考实验。')
      await verify(config, owner, signal)
      if (config.bootstrap) await seals.verify(config, signal)
    },
    async tune(config, { path, body }, signal) {
      if (!config.managed) throw new SetupError('请先从服务器环境初始化 SGLang 运行器。')
      const page = /^\/tune\/list(?:\?offset=([1-9]\d{0,8}))?$/.exec(path)
      if (page) return remote(config, `${runnerScript}\n${tuneHistory}`, {
        action: 'list', workspace: config.workspace, release: config.release, offset: Number(page[1] || 0),
      }, signal)
      const [, , action, id] = path.split('/')
      if (action === 'resources' || action === 'start') {
        const [info, release] = await parallel([inventory(config, signal), verify(config, owner, signal)])
        if (!matchesSource(config, info)) {
          if (action === 'start') throw new SetupError(sourceChanged)
          info.tunable = false
          info.checks.unshift({ label: '源码确认', ok: false, detail: sourceChanged })
        }
        if (action === 'resources') return { ...info, datasets: datasets.list() }
        if (!matchesSource(body, info)) throw new SetupError(sourceChanged)
        if (!info.tunable || !info.models.some(m => m.path === body.model && m.ready) || info.python !== body.python ||
            !info.gpus.some(g => g.index === body.gpu && !g.busy)) throw new SetupError('模型、解释器或空闲显卡已变化，请刷新调优资源。')
        const dataset = body.datasetId && await deploy(config, body.datasetId, signal, body.samples)
        return remote(config, tuner, { ...body, datasetName: dataset?.name, action, workspace: release.workspace, release: config.release,
          runner: release.runner, interpreter: release.interpreter, runnerSha256: runnerHash, id: randomUUID().replaceAll('-', '') }, signal)
      }
      // Status and cooperative cancellation remain available after a plugin upgrade.
      return remote(config, tuner, { action, workspace: config.workspace, release: config.release,
        runner: config.runner, interpreter: config.interpreter, id: id || body?.id }, signal)
    },
  }
}
