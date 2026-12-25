import { ModelError } from './agh-models.js'

// Eight full material budgets: up to five patch attempts plus collection and reviews.
// A crash or ambiguous network result must not free a reservation for automatic replay.
export function experimentBudget(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS agent_usage(
    run TEXT PRIMARY KEY, calls INTEGER NOT NULL, reserved INTEGER NOT NULL,
    reported INTEGER NOT NULL DEFAULT 0, tokens INTEGER NOT NULL DEFAULT 0)`)
  const reserve = db.prepare(`INSERT INTO agent_usage(run,calls,reserved) SELECT ?,1,? WHERE ? <= 16000000
    ON CONFLICT(run) DO UPDATE SET calls=calls+1, reserved=reserved+excluded.reserved
    WHERE calls < 512 AND reserved+excluded.reserved <= 16000000`)
  const record = db.prepare('UPDATE agent_usage SET reported=reported+1, tokens=tokens+? WHERE run=?')
  return (id, estimate) => {
    if (!reserve.run(id, estimate, estimate).changes) {
      throw new ModelError('本实验已达后台模型调用次数或预计用量上限，已停止发送。')
    }
    return tokens => {
      if (tokens) record.run(tokens.input + tokens.output + tokens.cacheRead + tokens.cacheWrite, id)
    }
  }
}
