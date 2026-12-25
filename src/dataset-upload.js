import { filename, maxCanonical, maxCompressed, maxRows, maxSource, normalize, partIdentity, partSize } from './dataset-format.js'

function parse(source, lines) {
  if (lines) {
    const rows = []
    for (const [index, line] of source.split(/\r?\n/).entries()) {
      if (!line.trim()) continue
      if (rows.length === maxRows) throw Error('最多支持 10000 条请求。')
      try { rows.push(JSON.parse(line)) } catch { throw Error(`JSONL 第 ${index + 1} 行格式错误。`) }
    }
    return rows
  }
  let value
  try { value = JSON.parse(source) } catch { throw Error('JSON 格式错误，请提供请求数组。') }
  return Array.isArray(value) ? value : [value]
}

export async function prepareUpload(file, request, onProgress) {
  if (!filename(file?.name)) throw Error('请选择文件名不超过 180 字符的 .json 或 .jsonl 文件。')
  if (!file.size || file.size > maxSource) throw Error('文件不能为空或超过 4 MiB。')
  if (!globalThis.crypto?.subtle || !globalThis.CompressionStream) throw Error('请使用支持安全上传的新版浏览器，通过 localhost 或 HTTPS 访问 AGH。')
  let source
  try { source = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()) }
  catch { throw Error('无法读取文件，请使用 UTF-8 编码。') }
  const rows = normalize(parse(source, /\.jsonl$/i.test(file.name)))
  const encoder = new TextEncoder()
  const data = encoder.encode(JSON.stringify(rows))
  if (data.length > maxCanonical) throw Error('规范化后的请求超过 8 MiB，请拆分后再上传。')
  const compressed = new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer())
  if (compressed.length > maxCompressed) throw Error('压缩后超过 512 KiB，请拆分后再上传。')
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', data))
  const datasetId = Array.from(hash, b => b.toString(16).padStart(2, '0')).join('')
  // AGH records effect arguments in its journal. Encrypt each part with an
  // ephemeral upload key so the decision contains no prompt or answer text.
  const { key, token } = await request('/datasets/key')
  const aes = await crypto.subtle.importKey('raw', Uint8Array.from(atob(key), c => c.charCodeAt(0)), 'AES-GCM', false, ['encrypt'])
  const parts = Math.ceil(compressed.length / partSize)
  for (let part = 1; part <= parts; part++) {
    const meta = { token, datasetId, name: file.name, count: rows.length, bytes: data.length, part, parts }
    const iv = crypto.getRandomValues(new Uint8Array(12))
    const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: encoder.encode(partIdentity(meta)) },
      aes, compressed.subarray((part - 1) * partSize, part * partSize))
    const frame = new Uint8Array(12 + cipher.byteLength)
    frame.set(iv)
    frame.set(new Uint8Array(cipher), 12)
    const body = { ...meta, payload: btoa(String.fromCharCode(...frame)) }
    onProgress?.(part, parts)
    if (part === parts) return body
    const accepted = await request('/datasets/upload', { method: 'POST', body })
    if (accepted.received !== part) throw Error('分片回执不匹配，未完成导入。请重新上传。')
  }
}
