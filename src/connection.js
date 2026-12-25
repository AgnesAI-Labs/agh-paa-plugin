import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'

export const connectionActions = {
  '/settings/disconnect': '断开 SSH 连接并保留配置',
  '/settings/reconnect': '只读检查并重新连接已保存的 SSH 服务器',
  '/settings/delete': '删除当前用户的 SSH 配置并停止访问该服务器',
}

export function connectionState(config, observation) {
  if (!config.remote) return 'none'
  if (observation?.error) return 'error'
  if (config.paused) return 'disconnected'
  if (config.ready === false || (!config.managed && !config.configured)) return 'pending'
  return observation ? 'connected' : 'unchecked'
}

// Generations can overlap. Keep the shared lock for the whole request, or an
// exclusive one from the idle check through the configuration commit. A separate
// SQLite file avoids locking the settings/dataset store while awaiting SSH.
export function acquireAccess(state, exclusive) {
  const gate = new DatabaseSync(join(state, 'access.db'))
  try {
    gate.exec(exclusive ? 'BEGIN EXCLUSIVE' : 'BEGIN; SELECT count(*) FROM sqlite_schema')
    return gate
  } catch (error) {
    gate.close()
    if (error.errcode === 5) return null // SQLITE_BUSY
    throw error
  }
}
