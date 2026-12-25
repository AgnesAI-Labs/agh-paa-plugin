import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const valid = text => /^sk-[A-Za-z0-9_-]{12,256}$/.test(text)

function unseal(frame, secret, aad) {
  const cipher = createDecipheriv('aes-256-gcm', secret, frame.subarray(0, 12))
  cipher.setAAD(Buffer.from(aad))
  cipher.setAuthTag(frame.subarray(-16))
  const bytes = cipher.update(frame.subarray(12, -16))
  try {
    cipher.final()
    const key = bytes.toString('utf8')
    if (!valid(key)) throw Error('PAA_INVALID_KEY')
    return key
  } finally {
    bytes.fill(0)
  }
}

// Each session belongs to one AGH profile and principal. The admission journal
// contains only ciphertext; neither issued secrets nor decrypted keys are returned by settings.
export function challenges() {
  const pending = new Map()
  function discard(token) {
    pending.get(token)?.secret.fill(0)
    pending.delete(token)
  }
  return {
    issue(revision) {
      const now = Date.now()
      for (const [token, item] of pending) if (item.expires <= now) discard(token)
      if (pending.size >= 8) discard(pending.keys().next().value)
      const token = randomBytes(16).toString('hex')
      const secret = randomBytes(32)
      pending.set(token, { secret, expires: now + 10 * 60 * 1000, revision })
      return { token, key: secret.toString('base64') }
    },
    consume(path, { token, payload }, revision) {
      const item = pending.get(token)
      try {
        if (item && item.revision === revision && Date.now() < item.expires) {
          const bytes = Buffer.from(payload, 'base64')
          if (bytes.toString('base64') === payload) return unseal(bytes, item.secret, `paa:${path}:${token}`)
        }
      } catch {
        // Authentication failures must never include cipher inputs in an AGH receipt.
      } finally {
        discard(token)
      }
      throw Error('密钥提交已失效或校验失败，请重新输入。')
    },
    clear() {
      for (const token of pending.keys()) discard(token)
    },
  }
}

// Keep per-generation wrapping keys outside SQLite and its WAL/backups. Erasing
// a retired key also makes old encrypted records unusable by detached workers.
function privatePath(state, id) {
  if (!/^[a-f0-9]{32}$/.test(id)) throw Error('PAA_INVALID_CREDENTIAL_ID')
  const dir = join(state, '.credentials')
  const info = lstatSync(dir)
  if (!info.isDirectory() || !privateOwner(info)) throw Error('PAA_UNSAFE_CREDENTIAL_DIRECTORY')
  return join(dir, id)
}

function privateOwner(info) {
  // Windows inherits the AGH user profile ACL. Unix must be owner-only.
  return process.platform === 'win32' || (info.uid === process.getuid() && !(info.mode & 0o077))
}

export function readKey(db, state, id) {
  const row = db.prepare('SELECT sealed FROM review_key WHERE id=?').get(id)
  if (!row) throw Error('PAA_RETIRED_CREDENTIAL')
  const path = privatePath(state, id)
  const info = lstatSync(path)
  if (!info.isFile() || info.nlink !== 1 || info.size !== 32 || !privateOwner(info)) throw Error('PAA_UNSAFE_CREDENTIAL_FILE')
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
  try {
    const opened = fstatSync(fd)
    if (opened.ino !== info.ino || opened.dev !== info.dev) throw Error('PAA_CREDENTIAL_CHANGED')
    const secret = readFileSync(fd)
    try { return unseal(row.sealed, secret, `paa:deepseek:${id}`) } finally { secret.fill(0) }
  } finally {
    closeSync(fd)
  }
}

function wrap(state, key) {
  mkdirSync(join(state, '.credentials'), { recursive: true, mode: 0o700 })
  const id = randomBytes(16).toString('hex')
  const secret = randomBytes(32)
  try {
    const iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', secret, iv)
    cipher.setAAD(Buffer.from(`paa:deepseek:${id}`))
    const sealed = Buffer.concat([iv, cipher.update(key, 'utf8'), cipher.final(), cipher.getAuthTag()])
    writeFileSync(privatePath(state, id), secret, { mode: 0o600, flag: 'wx' })
    return { id, sealed }
  } finally {
    secret.fill(0)
  }
}

export function changeKey(db, state, version, key) {
  db.exec('BEGIN IMMEDIATE')
  let next
  try {
    const changed = db.prepare('UPDATE server SET version=lower(hex(randomblob(16))) WHERE id=1 AND version=?').run(version)
    if (!changed.changes) {
      db.exec('ROLLBACK')
      return false
    }
    const previous = db.prepare('SELECT id FROM review_key').get()
    if (key) next = wrap(state, key)
    db.exec('DELETE FROM review_key')
    if (next) db.prepare('INSERT INTO review_key(id,sealed) VALUES(?,?)').run(next.id, next.sealed)
    db.exec('COMMIT')
    if (previous) {
      try { rmSync(privatePath(state, previous.id), { force: true }) } catch {
        throw Error('凭据已更新，但旧的本机保护文件无法清理，请检查目录权限。')
      }
    }
    return true
  } catch (error) {
    if (db.isTransaction) {
      db.exec('ROLLBACK')
      if (next) rmSync(privatePath(state, next.id), { force: true })
    }
    throw error
  }
}
