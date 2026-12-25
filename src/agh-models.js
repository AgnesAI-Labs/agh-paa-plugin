import { randomInt } from 'node:crypto'
import timers from 'node:timers/promises'
import { MaterialError, runMaterial } from './agh-material.js'

export class ModelError extends Error {}
export class DevelopIdleError extends ModelError {}
const missing = '所选模型已不在 AGH 账户列表中，请刷新并重新选择。'
const denied = '请在 AGH 重新信任插件的模型调用权限。'
const cancelled = 'AGH 模型调用已取消。'
const timeout = 'AGH 模型调用超时，未采用本次结果。'
const invalid = 'AGH 模型未返回完整、有效的结果。'

export function validCaptureFlag(kind, allowCapture) {
  return allowCapture === undefined || (kind === 'develop' && typeof allowCapture === 'boolean')
}

export const modelId = value => typeof value === 'string' && value.length > 0 && value.length <= 512 &&
  value.trim() === value && !/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(value)

// list() and service startup don't take a signal. Release their callers on shutdown too.
async function wait(pending, signal) {
  const { promise, reject } = Promise.withResolvers()
  const abort = () => reject(signal.reason)
  if (signal.aborted) abort()
  else signal.addEventListener('abort', abort, { once: true })
  try { return await Promise.race([pending, promise]) } finally { signal.removeEventListener('abort', abort) }
}

function watchdog() {
  const controller = new AbortController()
  let timer
  function progress() {
    clearTimeout(timer)
    timer = setTimeout(() => controller.abort(new DevelopIdleError('AGH 开发连续 10 分钟无有效进展。')), 600000)
  }
  progress()
  return { signal: controller.signal, progress, [Symbol.dispose]() { clearTimeout(timer) } }
}

// Only the host can attest that a failed call never left the adapter. A
// retryable flag alone also covers interrupted, potentially billable streams.
function retryableReview(result) {
  const { retryAfterMs = 0 } = result
  return result.status === 'failed' && result.reason === 'adapter-error' &&
    result.dispatch === 'not-sent' && result.retryable === true && !result.replayed &&
    ['TRANSPORT', 'TIMEOUT', 'RATE_LIMIT'].includes(result.code) &&
    result.usage === undefined && result.text === undefined && result.finishReason === undefined &&
    result.json === undefined && result.response === undefined &&
    Number.isSafeInteger(retryAfterMs) && retryAfterMs >= 0 && retryAfterMs <= 3_600_000
}

function checked(result) {
  if (result.finishReason === 'length') throw new ModelError('模型输出被截断，未采用本次结果。请选择输出上限更高的模型。')
  if (result.status === 'refused') throw new ModelError('AGH 无法登记模型用量或预算不足，未发出请求。')
  if (result.status === 'failed') {
    if (result.reason === 'deadline') throw new ModelError(timeout)
    if (result.reason === 'cancelled') throw new ModelError(cancelled)
    if (result.reason === 'invalid-output') throw new ModelError(invalid)
    if (result.code === 'RATE_LIMIT') throw new ModelError('AGH 模型请求受限，请稍后重试。')
    throw new ModelError('AGH 模型调用失败，请检查账户、额度和模型上下文限制。')
  }
  if (result.status !== 'ok' || result.finishReason !== 'stop' || typeof result.text !== 'string' || !result.text.trim()) {
    throw new ModelError(invalid)
  }
  return result.text
}

// Only unwrap a standalone answer. A refusal quoting the prompt is not a successful echo.
function matchesProbe(reply, code) {
  const answer = reply.trim().replace(/^(?:校验码|验证码|测试码|code|verification code)\s*[:：]\s*/iu, '')
  if (answer === code) return true
  const fenced = /^```(?:text|plaintext)?[ \t]*\r?\n([\s\S]*?)\r?\n```$/i.exec(answer)
  if (fenced) return fenced[1].trim() === code
  return [['`', '`'], ['**', '**'], ['"', '"'], ["'", "'"], ['“', '”']]
    .some(([left, right]) => answer === left + code + right)
}

function catalog(entries) {
  return entries.filter(item => modelId(item.route) && modelId(item.model)).map(item => {
    const { route, model, api, contextWindow, maxOutputTokens } = item
    return { route, model, api, ...(item.default && { default: true }),
      ...(item.unavailable && { unavailable: 'no-credential' }),
      ...(contextWindow && { contextWindow }), ...(maxOutputTokens && { maxOutputTokens }) }
  })
}

function selected(models, config) {
  const entry = models.find(m => m.route === config.route && m.model === config.model)
  if (!entry) throw new ModelError(missing)
  if (entry.unavailable) throw new ModelError('该模型账户缺少凭据，请在 AGH 的模型账户设置中补全。')
  return entry
}

export function registerModels(ctx) {
  const handle = ctx.profileRuntime?.register({
    id: 'paamodels', configSchema: { type: 'object', properties: {}, additionalProperties: false }, defaultConfig: {},
    async start(init) {
      const shutdown = new AbortController()
      init.onShutdown(async () => {
        shutdown.abort()
        return { state: 'settled' }
      })
      init.ready()
      return { models: init.models, signal: AbortSignal.any([init.signal, shutdown.signal]) }
    },
  })

  async function use(signal, work) {
    if (!handle) throw new ModelError('当前 AGH 不支持后台模型，请升级底座并重新信任插件。')
    try {
      signal.throwIfAborted()
      const runtime = await wait(handle.get(), signal)
      signal = AbortSignal.any([signal, runtime.signal])
      signal.throwIfAborted()
      const entries = catalog(await wait(runtime.models.list(), signal))
      signal.throwIfAborted()
      const value = await work(entries, runtime.models, signal)
      signal.throwIfAborted()
      return value
    } catch (error) {
      if (signal.aborted) {
        if (signal.reason instanceof DevelopIdleError) throw signal.reason
        throw new ModelError(signal.reason?.name === 'TimeoutError' ? timeout : cancelled)
      }
      if (error instanceof ModelError) throw error
      if (error instanceof MaterialError) throw new ModelError(error.message)
      if (error.code === 'CAPABILITY_DENIED') throw new ModelError(denied)
      if (error.code === 'E_MODEL_UNKNOWN') throw new ModelError(missing)
      if (error.code === 'E_ENVELOPE') throw new ModelError('请求超出 AGH 模型接口限制，未发出请求。')
      throw new ModelError('AGH 后台模型不可用，请检查底座版本、插件信任和模型账户。')
    }
  }

  async function invoke(config, job, signal, current) {
    const { kind, allowCapture } = job
    if (!['probe', 'review', 'develop'].includes(kind) || !validCaptureFlag(kind, allowCapture)) throw new ModelError('无效的模型任务。')
    using idle = kind === 'develop' ? watchdog() : null
    const limit = idle?.signal ?? AbortSignal.timeout(kind === 'probe' ? 90000 : 300000)
    return await use(AbortSignal.any([signal, limit]), async (entries, models, active) => {
      const model = selected(entries, config)
      const target = { route: model.route, model: model.model }
      let retries = 0
      function checkCurrent() {
        active.throwIfAborted()
        if (current && !current()) throw new ModelError('模型或服务器配置已变化，本轮已停止。')
      }
      const ask = async ({ system, text, json, maxTokens, estimate }, charge) => {
        const request = { label: `paa.${kind}`, target, system,
          messages: [{ role: 'user', content: [{ type: 'text', text }] }],
          ...(json && { output: 'json' }), ...(maxTokens && { sampling: { maxTokens } }),
        }
        for (;;) {
          checkCurrent()
          const settle = job.reserve?.(estimate)
          const result = await wait(models.invoke(request, active), active)
          settle?.(result.usage?.tokens)
          active.throwIfAborted()
          if (kind !== 'review' || retries === 2 || !retryableReview(result)) return checked(result)
          checkCurrent()
          charge(estimate)
          const delay = Math.max(++retries * 1000, result.retryAfterMs ?? 0)
          await timers.setTimeout(delay, undefined, { signal: active })
        }
      }
      if (kind === 'probe') {
        const code = `PAA-${randomInt(100_000_000, 1_000_000_000)}`
        const reply = await ask({
          system: '这是一次文本回显测试。只输出用户指定的最后一行，不要添加解释、引号或 Markdown。',
          text: `请原样复制下一行，包括 PAA- 前缀：\n${code}`,
        })
        if (!matchesProbe(reply, code)) {
          throw new ModelError('模型已响应，但回复与本次测试码不匹配。未保存配置，请重新测试或更换模型。')
        }
        return model
      }
      return runMaterial(job, model, ask, idle?.progress)
    })
  }

  return { invoke, list: signal => use(signal, entries => entries),
    target: (config, signal) => use(signal, entries => selected(entries, config)) }
}
