import { join } from 'node:path'

export const windows = process.platform === 'win32'
const root = process.env.SystemRoot ?? process.env.SYSTEMROOT
export const system32 = windows && /^[a-z]:[\\/]/i.test(root) ? join(root, 'System32') : null

// Never resolve system tools against a writable working directory on Windows.
export function systemTool(name, unix) {
  if (!windows) return unix
  if (!system32) throw Error('PAA_WINDOWS_ROOT_INVALID')
  return join(system32, name)
}

export function toolEnv() {
  return windows ? { SystemRoot: root, PATH: system32, TEMP: process.env.TEMP, TMP: process.env.TMP }
    : { PATH: '/usr/bin:/bin' }
}
