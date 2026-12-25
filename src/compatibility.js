import { posix } from 'node:path'
import { remote, sha256, SetupError, SSHError } from './tools.js'
import releases from './release.py'
import checks from './compatibility.py'

// Property order is part of the binding stored by the original S0 worker.
export function l3Target(config) {
  const { workspace, release, manifestHash, driver, interpreter, runs, python, sourcePath, sourceHash = '', sharedPaths = '' } = config
  return { workspace, release, manifestHash, driver, interpreter, runs, python, sourcePath, sourceHash, sharedPaths }
}

const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
const driverPath = root => `${root}/engine/drivers/source-override-code/bin/run.py`

function checkInstallation(config, owner) {
  const { workspace, release, manifestHash, requestedRuns, executionRelease = release } = config
  const root = `${workspace}/releases/${release}`
  const parent = requestedRuns ? posix.join(requestedRuns, owner) : `${workspace}/runs`
  if (!config.managed || config.mode !== 'ssh' || !workspace?.endsWith(`/.agh/paa/${owner}`) ||
      !digest(release) || !digest(manifestHash) || !digest(executionRelease) ||
      config.driver !== driverPath(root) || config.interpreter !== `${root}/venv/bin/python3` ||
      config.runner !== `${root}/runner.py` || config.runs !== `${parent}/${executionRelease}`) {
    throw new SetupError('工作区、版本或实验输出目录与安装记录不一致。')
  }
}

function originalSeal(config) {
  // Before upgrades were supported the installed release was always the S0 release.
  const { id, seal, release = config.release, manifestHash = config.manifestHash } = config.bootstrap ?? {}
  const job = `${config.workspace}/bootstrap/${release}/${id}`
  if (!digest(release) || !digest(manifestHash) || !digest(seal) || typeof id !== 'string' || !/^[a-f0-9]{32}$/.test(id) ||
      release !== (config.executionRelease || config.release) ||
      (release === config.release && manifestHash !== config.manifestHash) || config.site !== `${job}/site.json` ||
      !config.reference?.startsWith(`${job}/`) || !/^\d{8}-reference$/.test(config.reference.slice(job.length + 1))) {
    throw new SetupError('向导站点、参考实验或封存标识与原安装记录不匹配。')
  }
  return { id, seal, release, manifestHash }
}

export function compatibility(owner, { engineHash, tuner }) {
  // Sent over stdin, never installed or loaded from an older workspace.
  const program = [tuner, releases, checks].join('\n')

  // The caller checked the active deployment. Verify the original engine and
  // S0 together before granting write access to their output directory.
  async function verify(config, signal) {
    checkInstallation(config, owner)
    const { id, seal, release, manifestHash } = originalSeal(config)
    const root = `${config.workspace}/releases/${release}`
    const target = l3Target({ ...config, release, manifestHash,
      driver: driverPath(root), interpreter: `${root}/venv/bin/python3` })
    const binding = sha256(JSON.stringify(target))
    const { site, reference } = config
    const result = await remote(config, program, { ...target, l3: true, action: 'verify', owner, engineHash,
      activeRelease: config.release, binding, id, seal, site, reference }, signal)
    if (result.status !== 'sealed' || result.id !== id || result.seal !== seal || result.binding !== binding ||
        result.site !== site || result.reference !== reference) {
      throw new SetupError('未收到与原始绑定一致的 S0 封存校验结果。')
    }
  }

  async function carry(previous, draft, signal) {
    try {
      checkInstallation(previous, owner)
      checkInstallation(draft, owner)
      const unchanged = ['host', 'user', 'port', 'key', 'workspace', 'python', 'sourcePath', 'sourceHash',
        'sharedPaths', 'modelPath', 'requestedRuns', 'site', 'reference']
      if (unchanged.some(key => (previous[key] ?? '') !== (draft[key] ?? '')) ||
          (previous.release === draft.release && previous.manifestHash !== draft.manifestHash)) {
        throw new SetupError('服务器、推理环境、站点或实验路径已变化，不能沿用原 S0。')
      }
      const retained = { runs: previous.runs, executionRelease: previous.executionRelease ?? previous.release,
        bootstrap: originalSeal(previous) }
      await verify({ ...draft, ...retained }, signal)
      return { ok: true, ...retained }
    } catch (error) {
      if (error instanceof SSHError || !(error instanceof SetupError)) throw error
      return { ok: false, reason: error.message }
    }
  }

  return { carry, verify }
}
