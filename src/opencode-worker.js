import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { binaryPath, installed } from './opencode-install.js'
import { readKey } from './opencode-vault.js'
import { runOpenCode } from './opencode-run.js'

// Detached PAA drivers can outlive the workbench. Resolve only the credential
// generation they were started with, never a later user's replacement.
async function main() {
  const [state, id, deadline, ...args] = process.argv.slice(2)
  const dev = args[3] === 'paa-dev'
  // The Python supervisor owns the idle clock and process group. Only the
  // remaining experiment budget may end an otherwise progressing developer.
  const signal = dev
    ? deadline ? AbortSignal.timeout(Math.max(0, Math.floor(Number(deadline) * 1000 - Date.now()))) : undefined
    : AbortSignal.timeout(280000)
  if (!await installed(state, signal)) throw Error('PAA_OPENCODE_INTEGRITY')
  const db = new DatabaseSync(join(state, 'settings.db'), { readOnly: true })
  let key
  try { key = readKey(db, state, id) } finally { db.close() }
  const output = await runOpenCode({ binary: binaryPath(state), key, args, cwd: process.cwd(), signal,
    onTool: dev ? event => process.stdout.write(JSON.stringify(event) + '\n') : undefined })
  // Tool records were sent in order; release the real terminal event only
  // after the provider and the complete JSONL transcript passed validation.
  if (!dev) return process.stdout.write(output)
  const transcript = output.trimEnd()
  process.stdout.write(transcript.slice(transcript.lastIndexOf('\n') + 1) + '\n')
}

main().catch(() => {
  process.stderr.write('OpenCode 复核未完成，请重新测试连接并核对配置。\n')
  process.exitCode = 1
})
