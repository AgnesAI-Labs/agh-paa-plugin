import sourceProbe from './sg_source.py'
import inferenceEnv from './inference_env.py'
import ninjaInventory from './ninja_inventory.py'
import inventory from './discover.py'
import runner from './tuner.py'
import site from './l3_site.py'
import scanner from './environment_scan.py'
import profiles from './environment-profiles.json' with { type: 'json' }
import { SetupError, SSHError, remote } from './tools.js'

export const controllerProbe = `
import json, sys, platform
from pathlib import Path

def handle(req):
    return dict(version=sys.version.split()[0], ready=sys.version_info[:2] == (3, 12),
                managed=Path(sys.executable).parent.parent.name.startswith('.agh-paa-python-'),
                platform=sys.platform + '-' + platform.machine())`

export const inspection = [sourceProbe, inferenceEnv, ninjaInventory, runner, site, inventory,
  `ENV_PROFILES = ${JSON.stringify(profiles)}`, scanner, `
_scan_inventory = handle
${controllerProbe}
_probe_controller = handle

def handle(req):
    info = _scan_inventory(req)
    info['controller'] = _probe_controller(req)
    toolkit = Path('/usr/local/cuda/version.json')
    if toolkit.is_file() and not toolkit.is_symlink():
        try:
            version = _document(toolkit).get('cuda')
            if isinstance(version, dict) and re.fullmatch(r'[0-9.]{1,24}', str(version.get('version'))):
                info['toolkit'] = version['version']
        except (OSError, ValueError):
            pass
    return info`].join('\n')

// Missing or too old Python cannot parse the full inventory script. Do not turn
// permission, host-key or network failures into an invitation to install Python.
export async function inspectEnvironment(site, body, signal) {
  try {
    return await site.inspect(body, false, signal)
  } catch (error) {
    if (!(error instanceof SetupError) || error instanceof SSHError) throw error
    let controller
    try {
      controller = await remote(body, controllerProbe, {}, signal)
    } catch (probe) {
      if (probe.code !== 'PAA_PYTHON_MISSING') throw probe
      controller = { ready: false, managed: false, platform: '', version: '' }
    }
    if (controller.ready) throw error
    return { controller, checks: [{ label: '远端 Python', ok: false, detail: '请先准备远端工作区 Python 3.12。' }],
      environments: [], services: [], gpus: [], models: [], python: '', version: '', source: null,
      tunable: false, deepReady: false, deployment: { ready: false, checks: [] } }
  }
}
