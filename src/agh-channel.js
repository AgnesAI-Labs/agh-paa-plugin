import { randomBytes, timingSafeEqual } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { DevelopIdleError, ModelError, validCaptureFlag } from './agh-models.js'

// One private callback per actor/site runtime. Only the local driver knows this
// capability: no account material, session handle or model endpoint enters Python.
export async function openChannel({ selection, invoke, current, reserve }, lifetime) {
  const token = randomBytes(32).toString('hex')
  const bearer = Buffer.from(`Bearer ${token}`)
  const server = createServer(async (req, res) => {
    const auth = Buffer.from(req.headers.authorization ?? '')
    if (req.method !== 'POST' || req.url !== '/invoke' || auth.length !== bearer.length || !timingSafeEqual(auth, bearer)) {
      res.writeHead(403).end()
      return
    }
    const controller = new AbortController()
    res.once('close', () => controller.abort())
    try {
      const length = Number(req.headers['content-length'])
      if (!Number.isSafeInteger(length) || length < 1 || length > 64 * 1024 * 1024 || !current()) throw Error()
      const data = []
      for await (const part of req) data.push(part)
      const { kind, prompt, files, deadline, allowCapture, runId } = JSON.parse(Buffer.concat(data, length))
      if (!['review', 'develop'].includes(kind) || typeof prompt !== 'string' || !prompt.trim() ||
          (kind === 'develop' && !selection.autonomous) || !validCaptureFlag(kind, allowCapture) ||
          (reserve && (typeof runId !== 'string' || !/^\d{8}-api-[a-f0-9]{24}$/.test(runId))) ||
          !Number.isSafeInteger(deadline)) throw Error()
      const remaining = deadline * 1000 - Date.now()
      const ms = kind === 'develop' ? remaining : Math.min(600000, remaining)
      if (ms <= 0 || ms > 0x7fffffff) throw Error()
      const signal = AbortSignal.any([lifetime, controller.signal, AbortSignal.timeout(ms)])
      let text
      try {
        text = await invoke(selection, { kind, prompt, files, allowCapture,
          reserve: reserve && (estimate => reserve(runId, estimate)) }, signal, current)
      } catch (error) {
        if (signal.aborted || !current() || !(error instanceof ModelError)) throw error
        if (kind === 'develop' && error instanceof DevelopIdleError) {
          res.writeHead(408, { 'Content-Type': 'application/json' }).end(JSON.stringify({ reason: 'idle' }))
        } else {
          res.writeHead(422, { 'Content-Type': 'application/json' }).end(JSON.stringify({ detail: error.message }))
        }
        return
      }
      signal.throwIfAborted()
      if (!current() || typeof text !== 'string' || !text.trim() || Buffer.byteLength(text) > 1024 * 1024) throw Error()
      res.setHeader('Content-Type', 'application/json')
      res.end(JSON.stringify({ text }))
    } catch {
      if (!res.destroyed) res.writeHead(502).end()
    }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const close = () => {
    server.close()
    server.closeAllConnections()
    lifetime.removeEventListener('abort', close)
  }
  lifetime.addEventListener('abort', close, { once: true })
  if (lifetime.aborted) {
    close()
    lifetime.throwIfAborted()
  }
  return { close, env: { PAA_AGH_PORT: String(server.address().port), PAA_AGH_TOKEN: token } }
}
