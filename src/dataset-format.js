export const maxSource = 4 * 1024 * 1024
export const maxCanonical = 8 * 1024 * 1024
export const maxCompressed = 512 * 1024
export const maxRows = 10000
// Both the incoming and prepared request are included in AGH's 128 KiB decision.
export const partSize = 40 * 1024
export const datasetId = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
export const filename = value => typeof value === 'string' && value.length <= 180 &&
  !/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}/\\]/u.test(value) && /.+\.jsonl?$/i.test(value)

const text = value => typeof value === 'string' && value.trim() && !/[\0\p{Cs}]/u.test(value)

// Canonicalize before transfer. Never store answers, request credentials, model
// options or any other fields from a production trace in a performance workload.
export function normalize(rows) {
  if (!Array.isArray(rows) || !rows.length || rows.length > maxRows) throw Error('请提供 1 至 10000 条请求。')
  return rows.map((row, index) => {
    const fail = message => { throw Error(`第 ${index + 1} 条请求：${message}`) }
    if (!row || typeof row !== 'object' || ['prompt', 'question', 'messages'].filter(key => Object.hasOwn(row, key)).length !== 1) {
      fail('请仅提供 prompt、question 或 messages 中的一种输入。')
    }
    if (!Object.hasOwn(row, 'messages')) {
      const prompt = row.prompt ?? row.question
      if (!text(prompt)) fail('提示词不能为空或包含无效字符。')
      return { prompt }
    }
    if (!Array.isArray(row.messages) || row.messages.at(-1)?.role !== 'user') fail('messages 必须是以 user 消息结尾的数组。')
    return { messages: row.messages.map(entry => {
      if (!['user', 'assistant', 'system'].includes(entry?.role) || !text(entry.content)) fail('消息需含合法 role 和非空文本 content。')
      return { role: entry.role, content: entry.content }
    }) }
  })
}

export function partIdentity({ token, datasetId, name, count, bytes, part, parts }) {
  return JSON.stringify([token, datasetId, name, count, bytes, part, parts])
}
