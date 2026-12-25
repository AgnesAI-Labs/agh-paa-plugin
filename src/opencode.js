import { ensureInstalled, installed, version } from './opencode-install.js'
import { runOpenCode } from './opencode-run.js'
import { challenges, changeKey, readKey } from './opencode-vault.js'
import { SetupError } from './tools.js'

const args = ['run', '--standalone', '--agent', 'plan', '-m', 'deepseek/deepseek-flash', '--format', 'json',
  'Reply with exactly PASS and no other text.']

async function probe(binary, key, cwd, signal) {
  const output = await runOpenCode({ binary, key, args, cwd, signal })
  const text = output.trim().split(/\r?\n/).map(line => JSON.parse(line))
    .filter(event => event.type === 'text').map(event => event.part.text).join('').trim()
  if (text !== 'PASS') throw new SetupError('DeepSeek 未返回预期测试结果，请检查模型权限后重试。')
}

export function openCode(db, state) {
  db.exec('CREATE TABLE IF NOT EXISTS review_key (id TEXT PRIMARY KEY, sealed BLOB NOT NULL)')
  const current = db.prepare('SELECT id FROM review_key')
  const vault = challenges()
  const displayCache = {}
  const id = () => current.get()?.id
  return {
    issue: vault.issue,
    close: vault.clear,
    id,
    async status(external) {
      const ready = await installed(state, undefined, displayCache)
      return { installed: ready, saved: Boolean(id()), version, external }
    },
    unlock(path, body, revision) {
      try {
        if (body.token) return vault.consume(path, body, revision)
        const saved = id()
        if (!saved) throw Error('PAA_MISSING_CREDENTIAL')
        return readKey(db, state, saved)
      } catch {
        throw new SetupError('密钥不存在、已过期或校验失败，请重新输入 DeepSeek API Key。')
      }
    },
    async test(key, signal) {
      const timeout = AbortSignal.any([signal, AbortSignal.timeout(240000)])
      try {
        const binary = await ensureInstalled(state, timeout)
        await probe(binary, key, state, timeout)
      } catch (error) {
        signal.throwIfAborted()
        if (timeout.aborted) throw new SetupError('安装或测试连接超时，请检查 AGH 主机网络后重试。')
        // Only forward bounded local diagnostics, never SDK responses, CLI stderr or JSON parser errors.
        const safe = /^(OpenCode|DeepSeek|当前 AGH|无法验证 OpenCode)/.test(error.message) && !error.message.includes(key)
        throw new SetupError(safe ? error.message : 'OpenCode 测试失败，请检查 AGH 主机网络、DeepSeek 密钥及账户余额。')
      }
      timeout.throwIfAborted()
    },
    change(version, key) {
      try {
        const changed = changeKey(db, state, version, key)
        if (changed) vault.clear()
        return changed
      } catch {
        throw new SetupError('未能完成密钥更新，请检查 AGH 用户目录权限并刷新配置。')
      }
    },
  }
}
