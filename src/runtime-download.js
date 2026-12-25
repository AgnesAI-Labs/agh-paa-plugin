import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { lstat } from 'node:fs/promises'
import { pipeline } from 'node:stream/promises'

const release = 'https://github.com/AgnesAI-Labs/agh-paa-plugin/releases/download/'
const assetHosts = new Set(['release-assets.githubusercontent.com', 'objects.githubusercontent.com'])

export class RuntimeIntegrityError extends Error {
  constructor() { super('PAA_RUNTIME_INTEGRITY') }
}

export async function verifyArchive(file, image, signal) {
  const info = await lstat(file)
  if (!info.isFile() || info.size !== image.bytes) throw new RuntimeIntegrityError()
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file, { signal })) hash.update(chunk)
  if (hash.digest('hex') !== image.sha256) throw new RuntimeIntegrityError()
}

// GitHub issues a short-lived signed URL. Never forward credentials, follow a
// caller-provided URL, or include the signed URL in a diagnostic.
async function asset(image, signal) {
  let url = `${release}${image.version}/${image.file}`
  for (let hop = 0; hop <= 3; hop++) {
    const response = await fetch(url, { signal, redirect: 'manual', credentials: 'omit',
      headers: { 'Accept-Encoding': 'identity' } })
    if (response.status === 200 && response.body) return response
    await response.body?.cancel()
    if (![301, 302, 303, 307, 308].includes(response.status)) break
    const next = new URL(response.headers.get('location'))
    if (next.protocol !== 'https:' || next.username || next.password || next.port || !assetHosts.has(next.hostname)) break
    url = next.href
  }
  throw Error('PAA_RUNTIME_DOWNLOAD')
}

// Only write into the caller's private staging directory. The caller owns
// cleanup and publishes the file or extracted tree after this resolves.
export async function downloadRuntime(image, destination, signal, onProgress = () => {}) {
  const response = await asset(image, signal)
  const length = response.headers.get('content-length')
  if (length !== null && Number(length) !== image.bytes) {
    await response.body.cancel()
    throw new RuntimeIntegrityError()
  }
  const hash = createHash('sha256')
  let received = 0
  await pipeline(response.body, async function* (chunks) {
    for await (const chunk of chunks) {
      received += chunk.length
      if (received > image.bytes) throw new RuntimeIntegrityError()
      hash.update(chunk)
      onProgress(received)
      yield chunk
    }
  }, createWriteStream(destination, { flags: 'wx', mode: 0o600 }), { signal })
  if (received !== image.bytes || hash.digest('hex') !== image.sha256) throw new RuntimeIntegrityError()
}
