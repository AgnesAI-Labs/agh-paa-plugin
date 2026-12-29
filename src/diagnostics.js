import { execFile } from 'node:child_process'
import { systemTool } from './host.js'
import { pythonCommand } from './controller.js'
import inferenceEnv from './inference_env.py'
import ninjaInventory from './ninja_inventory.py'
import diagnostics from './diagnostics.py'

const probe = [inferenceEnv, ninjaInventory, diagnostics].join('\n')

const marker = /^PAA_SSH_OK\r?\n/

export function failure(error, stderr) {
  if (error.code === 'ENOENT') return process.platform === 'win32'
    ? '请在 AGH 主机的 Windows「可选功能」中安装 OpenSSH 客户端。' : '请在 AGH 主机安装 OpenSSH 客户端。'
  if (error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') return '响应过大，请检查登录脚本是否输出了额外内容。'
  if (error.killed || /timed out/i.test(stderr)) return '检查超时，请确认网络、端口和服务器负载。'
  if (/host key verification|host identification has changed|host key is known/i.test(stderr)) {
    return '主机密钥未受信任或已变更。请向管理员核对指纹后，在 AGH 主机更新 known_hosts。'
  }
  if (/permission denied|identity file|load key|authentication failed/i.test(stderr)) {
    return '认证失败，请检查用户名、密钥路径与权限，确认可通过 SSH 非交互登录。'
  }
  if (/could not resolve|name or service not known/i.test(stderr)) return '无法解析服务器地址，请检查主机名和 DNS。'
  if (/connection refused|no route|network is unreachable/i.test(stderr)) return '无法连接，请检查服务器地址、端口、防火墙和 SSH 服务。'
  return 'SSH 会话失败，请在 AGH 主机确认可通过 OpenSSH 非交互连接。'
}

export function sshArgs({ host, user, port, key }, command) {
  const args = ['-T', '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=yes', '-o', 'ConnectTimeout=5',
    '-o', 'UpdateHostKeys=no', '-o', 'ClearAllForwardings=yes', '-o', 'ForwardAgent=no', '-p', String(port)]
  if (key) args.push('-i', key)
  args.push('--', user ? `${user}@${host}` : host, command)
  return args
}

export async function diagnose(config, full, signal) {
  signal?.throwIfAborted()
  const { driver, site, reference, runs } = config
  const hello = "printf 'PAA_SSH_OK\\n'"
  const args = sshArgs(config, full ? `${hello}; ${pythonCommand} -` : hello)
  // Only the fixed command reaches a shell; paths travel as data over stdin.
  const input = full ? `${probe}\nmain('${Buffer.from(JSON.stringify({ driver, site, reference, runs })).toString('base64')}')\n` : ''
  const { error, stdout, stderr } = await new Promise(resolve => {
    const child = execFile(systemTool('OpenSSH/ssh.exe', 'ssh'), args, {
      windowsHide: true,
      signal, timeout: full ? 22000 : 9000, killSignal: 'SIGKILL', maxBuffer: 32768,
    }, (error, stdout, stderr) => resolve({ error, stdout, stderr }))
    // SSH may close stdin before consuming the script on authentication failure.
    child.stdin?.on('error', () => {}).end(input)
  })
  signal?.throwIfAborted()
  const connected = marker.exec(stdout)
  const checks = []
  const fail = (label, detail) => ({ checks: [...checks, { label, ok: false, detail }] })
  if (!connected || (!full && error)) {
    return fail('SSH 连接', error ? failure(error, stderr) : '登录响应异常，请检查远端登录脚本的额外输出。')
  }
  checks.push({ label: 'SSH 连接', ok: true, detail: '已通过主机密钥验证和非交互登录。' })
  if (!full) return { checks }
  if (error) return fail('远端检查', error.code === 127 ? '请安装 Python 3.12 并确认 python3 在 PATH 中。'
    : error.killed || typeof error.code === 'string' ? failure(error, stderr) : '检查中断，请确认远端 python3 可用、负载正常且会话未断开。')
  let results
  try {
    results = JSON.parse(stdout.slice(connected[0].length))
  } catch {
    return fail('远端检查', '无法解析结果，请检查远端 Python 和登录脚本。')
  }
  if (!Array.isArray(results) || !results.length || results.length > 40 || !results.every(item =>
    typeof item?.ok === 'boolean' && typeof item.label === 'string' && item.label.length <= 60 &&
    typeof item.detail === 'string' && item.detail.length <= 500)) return fail('远端检查', '服务器返回了无效的检查结果。')
  return { checks: checks.concat(results.map(({ label, ok, detail }) => ({ label, ok, detail }))) }
}
