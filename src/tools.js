import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { sshArgs, failure } from './diagnostics.js'
import { systemTool } from './host.js'
import { pythonCommand } from './controller.js'

export const sha256 = value => createHash('sha256').update(value).digest('hex')
export class SetupError extends Error {}
export class SSHError extends SetupError {}

// Stream data over stdin. Only a constant command is parsed by a remote login shell.
export async function remote(config, source, req, signal) {
  signal.throwIfAborted()
  const file = systemTool('OpenSSH/ssh.exe', 'ssh')
  const args = sshArgs(config, `${pythonCommand} -`)
  const text = Buffer.from(JSON.stringify(req)).toString('base64')
  const program = `${source}\n\nimport base64, json\ntry:\n    _result = handle(json.loads(base64.b64decode('${text}')))\nexcept ValueError as e:\n    _result = {'_error': str(e)[:360]}\nexcept (KeyError, TypeError, OSError, RuntimeError):\n    _result = {'_error': '操作未完成，请核对文件格式、版本和目录权限。'}\nprint(json.dumps(_result, allow_nan=False))\n`
  const { error, stdout, stderr } = await new Promise(resolve => {
    const child = execFile(file, args, { signal, windowsHide: true, maxBuffer: 1048576, timeout: 23500, killSignal: 'SIGKILL' },
      (error, stdout, stderr) => resolve({ error, stdout, stderr }))
    child.stdin?.on('error', () => {}).end(program)
  })
  signal.throwIfAborted()
  if (error) {
    if (error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') throw new SetupError('结果过大，请缩小目录范围。')
    if (error.code === 255 || error.code === 'ENOENT' || error.killed) throw new SSHError(failure(error, stderr))
    if (error.code === 127) throw Object.assign(new SetupError('远端缺少 python3，请在 SSH 非交互环境中准备 Python 3.12。'), { code: 'PAA_PYTHON_MISSING' })
    throw new SetupError('远程检查未完成，请核对 Python 3.12、Git 和文件权限。')
  }
  let result
  try { result = JSON.parse(stdout) } catch { throw new SetupError('工具返回格式异常，请检查登录脚本是否有多余输出。') }
  if (!result || typeof result !== 'object' || Array.isArray(result)) throw new SetupError('未收到有效的执行结果。')
  if (result._error) throw new SetupError(String(result._error).slice(0, 360))
  return result
}
