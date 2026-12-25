import { createDecipheriv, randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { datasetId, filename, maxCanonical, maxCompressed, maxRows, normalize, partIdentity, partSize } from './dataset-format.js'
import { SetupError, sha256 } from './tools.js'

export const gsmId = '411884fa11679ddb90848820a469c78a73c82b8eb8a401559ca31f6a6df748b7'
const planHash = '01119cf3d2155241e05e038084f75f81d87d2359f93fd72bc5958c04ae57f6ee'
const columns = 'id, name, count, bytes'
const maxItems = 128
const maxPending = 4
const expires = 30 * 60 * 1000

function asset(file, digest) {
  const bytes = readFileSync(new URL(`../assets/gsm8k/${file}`, import.meta.url))
  if (sha256(bytes) !== digest) throw new SetupError('内置 GSM8K 资源校验失败，请重新安装插件。')
  return bytes
}

let builtin
function gsm() {
  if (!builtin) {
    const data = asset('full-tasks.json', gsmId)
    const item = { id: gsmId, name: 'GSM8K-1319', count: 1319, bytes: data.length, builtin: true }
    builtin = { item, data, plan: asset('plan.json', planHash) }
  }
  return builtin
}

export function validPart(body) {
  const { token, name, count, bytes, part, parts, payload } = body
  return datasetId(body.datasetId) && body.datasetId !== gsmId && filename(name) &&
    typeof token === 'string' && /^[0-9a-f]{32}$/.test(token) &&
    Number.isInteger(count) && count >= 1 && count <= maxRows &&
    Number.isInteger(bytes) && bytes > 0 && bytes <= maxCanonical &&
    Number.isInteger(parts) && parts > 0 && parts <= Math.ceil(maxCompressed / partSize) &&
    Number.isInteger(part) && part >= 1 && part <= parts &&
    typeof payload === 'string' && payload.length <= 4 * Math.ceil((partSize + 28) / 3) && /^[A-Za-z0-9+/]+={0,2}$/.test(payload)
}

function decrypt(body, key) {
  const frame = Buffer.from(body.payload, 'base64')
  const size = frame.length - 28
  if (size < 1 || size > partSize || (body.part < body.parts && size !== partSize) ||
      (body.part - 1) * partSize + size > maxCompressed || frame.toString('base64') !== body.payload) {
    throw new SetupError('上传分片长度或编码不正确，请重新上传。')
  }
  const cipher = createDecipheriv('aes-256-gcm', key, frame.subarray(0, 12))
  cipher.setAAD(Buffer.from(partIdentity(body)))
  cipher.setAuthTag(frame.subarray(-16))
  const chunk = cipher.update(frame.subarray(12, -16))
  try { cipher.final() } catch { throw new SetupError('文件分片校验失败，请重新上传。') }
  return chunk
}

function unpack(parts, { bytes, count, datasetId }) {
  let data, rows
  try {
    data = gunzipSync(parts.length === 1 ? parts[0] : Buffer.concat(parts), { maxOutputLength: bytes })
    rows = JSON.parse(data)
  } catch {
    throw new SetupError('数据解压或 JSON 解析失败，请重新上传。')
  }
  if (data.length !== bytes || sha256(data) !== datasetId || !Array.isArray(rows) || rows.length !== count) {
    throw new SetupError('上传数据与已审批的摘要、数量或长度不一致。')
  }
  let normalized
  try { normalized = normalize(rows) } catch (error) { throw new SetupError(error.message) }
  if (!data.equals(Buffer.from(JSON.stringify(normalized)))) throw new SetupError('含未授权的评测字段，未保存。')
  return data
}

// The session owns both its SQLite connection and transient encryption keys.
// Only a complete, approved and validated dataset is committed to disk.
export function datasetStore(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS datasets (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, count INTEGER NOT NULL, bytes INTEGER NOT NULL, data BLOB NOT NULL)`)
  const uploads = new Map()
  const metadata = row => ({ ...row, builtin: false })
  function key() {
    const now = Date.now()
    for (const [id, pending] of uploads) if (pending.until <= now) uploads.delete(id)
    if (uploads.size >= maxPending) uploads.delete(uploads.keys().next().value)
    const token = randomBytes(16).toString('hex')
    const secret = randomBytes(32)
    uploads.set(token, { secret, until: now + expires, chunks: [] })
    return { token, key: secret.toString('base64') }
  }
  function upload(body) {
    const { token, datasetId: id, name, count, bytes, part, parts } = body
    const session = uploads.get(token)
    if (!session || session.until <= Date.now()) throw new SetupError('上传会话失效，请重新选择文件。')
    const identity = JSON.stringify([id, name, count, bytes, parts])
    if (session.chunks.length + 1 !== part || (session.identity && session.identity !== identity)) {
      throw new SetupError('文件或分片顺序发生变化，请重新上传。')
    }
    session.chunks.push(decrypt(body, session.secret))
    session.identity = identity
    if (part < parts) return { received: part }
    uploads.delete(token)
    const data = unpack(session.chunks, body)
    const result = db.prepare(`INSERT INTO datasets(${columns},data) SELECT ?,?,?,?,?
      WHERE (SELECT COUNT(*) FROM datasets) < ? ON CONFLICT(id) DO NOTHING`).run(id, name, count, bytes, data, maxItems)
    const row = db.prepare(`SELECT ${columns} FROM datasets WHERE id=?`).get(id)
    if (!row) throw new SetupError(`最多保存 ${maxItems} 个上传数据集，请先移除不用的数据。`)
    return { item: metadata(row), reused: result.changes === 0 }
  }
  function list() {
    return [gsm().item, ...db.prepare(`SELECT ${columns} FROM datasets ORDER BY rowid DESC`).all().map(metadata)]
  }
  function load(id) {
    if (id === gsmId) return gsm()
    const row = db.prepare(`SELECT ${columns}, data FROM datasets WHERE id=?`).get(id)
    if (!row) throw new SetupError('当前用户没有该评测数据集，请刷新后重试。')
    const { data, ...item } = row
    if (data.byteLength !== item.bytes || sha256(data) !== id) throw new SetupError('评测数据已变化，请移除后重新上传。')
    return { item: metadata(item), data: Buffer.from(data.buffer, data.byteOffset, data.byteLength) }
  }
  function remove(id) {
    const result = db.prepare('DELETE FROM datasets WHERE id=?').run(id)
    if (!result.changes) throw new SetupError('未找到当前用户的上传数据集。')
    return { id }
  }
  return { key, upload, list, load, remove }
}
