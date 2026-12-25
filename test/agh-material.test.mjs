import assert from 'node:assert/strict'
import { test } from 'node:test'
import { MaterialError, runMaterial } from '../src/agh-material.js'

const files = {
  'context/task.md': '核对实际源码后给出草稿。',
  'context/knowledge.json': '{"hits":[]}',
  'context/priority.json': '{"mode":"explore"}',
}
const develop = { kind: 'develop', prompt: '研究当前热点。', files }
const review = { kind: 'review', prompt: '请复核。' }
const small = { contextWindow: 8192, maxOutputTokens: 1024 }
const hold = JSON.stringify({ 'hold.json': '{"reason":"证据不足"}' })
const draft = { 'plan.json': '{}', 'patch.py': 'raise Exception("禁止执行")', 'functions.py': 'def case(): pass' }
const hotspots = 'context/hotspots.json'
const source = 'context/srt/layers/模型.py'
const capture = { mode: 'latency', lines: [2], reason: '核对本轮尾部耗时' }
const encodeCapture = data => JSON.stringify({ 'capture.json': JSON.stringify(data) })
const read = (path, offset = 0, notes = '累计证据') => JSON.stringify({ read: { path, offset }, notes })

function bounded({ text, system, maxTokens }, model = small) {
  assert.ok(maxTokens > 0 && maxTokens <= model.maxOutputTokens)
  assert.ok(Buffer.byteLength(text) + Buffer.byteLength(system) + maxTokens <= model.contextWindow)
}

test('review preserves the entire answer verbatim, with one call whenever the evidence fits', async () => {
  const prompt = '任务证据：' + '待核实'.repeat(9000)
  const answer = '  ' + JSON.stringify({ decision: 'HOLD', reason: '待核实'.repeat(7000) }) + '\n'
  const model = { contextWindow: 131072, maxOutputTokens: 16384 }
  assert.equal(await runMaterial({ ...review, prompt }, model, async request => {
    bounded(request, model)
    assert.equal(request.json, false)
    assert.equal(request.text, prompt)
    return answer
  }), answer)
  assert.equal(await runMaterial(review, { api: 'bedrock-converse-stream' }, async request => {
    assert.ok(!Object.hasOwn(request, 'maxTokens'))
    return 'PASS'
  }), 'PASS')
  for (const text of [' ', 'PASS[Unverified preview truncated]', '{', encodeCapture(capture),
    JSON.stringify({ 'review.txt': encodeCapture(capture) }), JSON.stringify(draft)]) {
    await assert.rejects(runMaterial(review, {}, async () => text), MaterialError)
  }
})

test('paged review covers every UTF-8 byte, retains original excerpts and cannot override a blocker', async () => {
  const job = { ...review, prompt: '审核任务\n' + '𠮷测试'.repeat(3000) + '\n结束' }
  const answer = '{"decision":"HOLD","reason":"问题未解决"}'
  async function run(final) {
    let seen = '', first = true
    return runMaterial(job, small, async request => {
      bounded(request)
      assert.ok(request.text.startsWith('审核任务'))
      if (request.json) {
        const [head, page] = request.text.split('\n本页材料：\n')
        assert.ok(page.includes('𠮷测试'))
        seen += (first ? head : '') + page
        const hold = first
        first = false
        return JSON.stringify({ evidence: ['𠮷测试'], hold })
      }
      const [evidence, tail] = request.text.split('\n最后一页原文：\n')
      assert.match(evidence, /\["𠮷测试"\]/)
      assert.equal(seen + tail, job.prompt)
      return final
    })
  }
  assert.equal(await run(answer), answer)
  for (const pass of ['PASS', '{"decision":"PASS"}']) await assert.rejects(run(pass), /阻断证据/)
  for (const bad of ['PASS', '{"evidence":["伪造引文"],"hold":false}', '{"evidence":[],"hold":false}']) {
    await assert.rejects(runMaterial(job, small, async () => bad), MaterialError)
  }
})

test('repair includes every mandatory page and old draft before accepting a terminal response', async () => {
  const job = { ...develop, allowCapture: true, files: { ...files,
    'context/knowledge.json': JSON.stringify({ hits: ['公开经验'.repeat(900)] }),
    'context/projections.json': JSON.stringify({ groups: ['投影配对'.repeat(800)] }),
    'context/captures.json': JSON.stringify({ captures: [{ rows: ['耗时'.repeat(1200)] }] }),
    'draft/patch.py': draft['patch.py'].repeat(200),
    'draft/plan.json': draft['plan.json'], 'draft/functions.py': draft['functions.py'],
  } }
  const seen = {}
  let notes = ''
  const result = await runMaterial(job, small, async request => {
    bounded(request)
    assert.equal(request.json, true)
    const input = JSON.parse(request.text)
    assert.equal(input.notes, notes)
    for (const { path, text, offset } of input.pages) {
      assert.equal(offset, Buffer.byteLength(seen[path] ?? ''))
      seen[path] = (seen[path] ?? '') + text
    }
    if (!input.more) return hold
    notes += '已核对。'
    return JSON.stringify({ notes })
  })
  assert.equal(result, hold)
  assert.deepEqual(seen, { null: job.prompt, ...job.files })
  for (const premature of [hold, JSON.stringify(draft), read('draft/patch.py'), encodeCapture(capture)]) {
    await assert.rejects(runMaterial(job, small, async () => premature), MaterialError)
  }
})

test('only requested source pages cross the boundary, retaining byte offsets, escaped text and model notes', async () => {
  const content = ('\t"\\\n𠮷算子\u0001').repeat(1200)
  const excluded = 'PRIVATE_SOURCE' + 'x'.repeat(1000000)
  const available = { ...files, [source]: content, 'draft/历史.py': '# 上次草稿' }
  for (let i = 0; i < 32; i++) available[`context/srt/layers/extra${i}.py`] = excluded
  available['context/files.txt'] = Object.keys(available).filter(name => name.startsWith('context/srt/')).join('\n')
  const job = { ...develop, files: available }
  const output = JSON.stringify({ ...draft, 'patch.py': draft['patch.py'] + '\n#' + 'x'.repeat(50000) })
  let seen = '', progress = 0, reads = 0
  const result = await runMaterial(job, small, async request => {
    bounded(request)
    assert.doesNotMatch(request.text, /PRIVATE_SOURCE/)
    const { available, pages, history, notes } = JSON.parse(request.text)
    const page = pages.at(-1)
    if (!notes) {
      assert.ok(available.includes('context/files.txt'))
      assert.ok(available.includes('draft/历史.py'))
      assert.ok(!request.text.includes(source))
      reads++
      return read('context/files.txt')
    }
    if (page.path === 'context/files.txt') {
      assert.ok(page.text.includes(source))
      assert.ok(history.some(part => part.path === 'context/task.md'))
      reads++
      return read('draft/历史.py')
    }
    if (page.path === 'draft/历史.py') {
      assert.equal(page.text, '# 上次草稿')
      reads++
      return read(source, 0, '核对旧草稿')
    }
    assert.equal(page.path, source)
    assert.equal(notes, '核对旧草稿')
    assert.equal(page.offset, Buffer.byteLength(seen))
    seen += page.text
    if (page.next === null) return output
    assert.equal(page.next, Buffer.byteLength(seen))
    reads++
    return read(source, page.next, notes)
  }, () => progress++)
  assert.equal(result, output)
  assert.equal(seen, content)
  assert.equal(progress, reads)
})

test('unauthorized, partial or out-of-range hotspot evidence never permits capture', async () => {
  const job = { ...develop, allowCapture: true, files: { ...files,
    [hotspots]: JSON.stringify([{ line: 2, name: '解码'.repeat(2500) }, { line: 9 }]),
  } }
  const answer = encodeCapture({ ...capture, mode: 'replay', lines: [9, 2] })
  const respond = ({ text }) => {
    const page = JSON.parse(text).pages.at(-1)
    if (page.path !== hotspots) return read(hotspots)
    return page.next === null ? answer : read(hotspots, page.next)
  }
  assert.equal(await runMaterial(job, small, respond), answer)
  assert.equal(await runMaterial(job, small, async () => hold), hold)
  for (const allowCapture of [undefined, false]) {
    await assert.rejects(runMaterial({ ...job, allowCapture }, small, respond), /授权/)
  }
  await assert.rejects(runMaterial(job, small, async () => answer), /完整读取/)
  await assert.rejects(runMaterial(job, small, async ({ text }) => JSON.parse(text).notes ? answer : read(hotspots)), /完整读取/)
  await assert.rejects(runMaterial(job, small, async () => read(hotspots, 12)), /位置无效/)
})

test('capture is an exclusive, size-bounded JSON string with exact fields and listed line numbers', async () => {
  const job = { ...develop, allowCapture: true, files: { ...files, [hotspots]: '[{"line":2}]' } }
  const run = text => runMaterial(job, {}, async request => JSON.parse(request.text).notes ? text : read(hotspots))
  const valid = JSON.stringify({ ...capture, reason: '𠮷'.repeat(480) })
  const padded = valid + ' '.repeat(4096 - Buffer.byteLength(valid))
  const answer = JSON.stringify({ 'capture.json': padded })
  assert.equal(await run(answer), answer)
  for (const invalid of [{ 'capture.json': padded + ' ' }, { 'capture.json': capture }, { 'capture.json': '{' },
    { 'capture.json': valid, ...draft }]) await assert.rejects(run(JSON.stringify(invalid)), MaterialError)
  for (const extra of [{ command: 'uname' }, { mode: 'shell' }, { reason: ' ' }, { reason: '字'.repeat(481) },
    ...[[], [1], [3], [2.5], [true], ['2'], Array(101).fill(2)].map(lines => ({ lines }))]) {
    await assert.rejects(run(encodeCapture({ ...capture, ...extra })), MaterialError)
  }
})

test('unsafe inputs, stale reads and malformed responses stop without exposing data or faking progress', async () => {
  const job = { ...develop, files: { ...files, [source]: 'code' } }
  for (const path of ['owner.txt', 'context/../owner.txt', 'draft/..\\owner.txt', 'context//file', 'context/.hidden']) {
    await assert.rejects(runMaterial({ ...job, files: { ...files, [path]: 'private' } }, {}, assert.fail), /路径无效/)
  }
  for (const path of Object.keys(files)) {
    await assert.rejects(runMaterial({ ...job, files: { ...files, [path]: '' } }, {}, assert.fail), /材料缺失/)
  }
  for (const bad of ['{', 'null', read('context/private.py'), read('toString'), read(source, -1), read(source, null),
    read(source, 1), read(source, 0, 'x'.repeat(30000)), read(source, 0, ' '), JSON.stringify({ ...draft, read: { path: source } }),
    ...[{ 'hold.json': {} }, { 'hold.json': '{}' }, { ...draft, extra: 'file' }, { ...draft, 'patch.py': ' ' },
      { ...draft, 'plan.json': '{' }, { ...draft, 'functions.py': '测'.repeat(22000) }].map(value => JSON.stringify(value))]) {
    await assert.rejects(runMaterial(job, {}, async () => bad, assert.fail), error =>
      error instanceof MaterialError && !error.message.includes('private'))
  }
  let progress = 0
  await assert.rejects(runMaterial(job, {}, async () => read(source), () => progress++), /重复读取/)
  assert.equal(progress, 1)
})

test('impossible contexts, per-job budgets and interrupted calls fail closed', async () => {
  for (const model of [{ contextWindow: 128 }, { contextWindow: -1 }, { maxOutputTokens: 0 }]) {
    await assert.rejects(runMaterial(develop, model, assert.fail), /额度不足/)
  }
  await assert.rejects(runMaterial({ ...review, prompt: 'x'.repeat(2000001) }, small, assert.fail), /用量/)
  const job = { ...develop, files: { ...files, [source]: 'x'.repeat(1000000) } }
  let calls = 0
  await assert.rejects(runMaterial(job, small, async ({ text }) => {
    calls++
    const page = JSON.parse(text).pages.at(-1)
    return read(source, page.path === source ? page.next : 0)
  }), /调用次数/)
  assert.equal(calls, 64)
  const failure = Error('cancelled')
  await assert.rejects(runMaterial(job, small, async () => { throw failure }, assert.fail), error => error === failure)
})
