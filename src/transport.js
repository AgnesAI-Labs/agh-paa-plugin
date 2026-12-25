const service = 'paa.console.execute'

export async function read(services, path, revision) {
  const result = await services.query('paa.console.read', revision ? { path, revision } : { path })
  if (!Number.isInteger(result?.status)) throw Error('无法读取 PAA 服务回执。')
  return result
}

export async function execute(services, input, signal, inform) {
  const operationId = crypto.randomUUID()
  const dispatch = () => services.effect(service, input, { operationId })
  let receipt = await dispatch()
  let approved = false
  let displayed
  while (receipt?.state === 'running' || receipt?.state === 'approval-required') {
    signal.throwIfAborted()
    const waiting = receipt.state === 'approval-required'
    if (displayed !== receipt.state) {
      inform(waiting ? '请在 AGH「待处理 → 插件请求」中核对本次操作，选择「允许一次」或「拒绝」。' : '正在等待 PAA 操作回执…')
      displayed = receipt.state
    }
    await new Promise(resolve => setTimeout(resolve, waiting ? 1000 : 350))
    signal.throwIfAborted()
    receipt = await services.readOperation(service, operationId, { includeApprovalStatus: true })
    signal.throwIfAborted()
    if (receipt.state !== 'approval-required' || receipt.approvalStatus === 'pending') continue
    if (receipt.approvalStatus !== 'allowed' || approved) throw Error('本次操作未获得有效批准。')
    approved = true
    receipt = await dispatch()
  }
  if (receipt?.state === 'completed' && Number.isInteger(receipt.output?.status)) return receipt.output
  if (receipt?.state === 'refused' || receipt?.state === 'cancelled') throw Error('本次操作已被拒绝或取消。')
  throw Error('执行结果尚不明确，请先刷新任务列表核对。')
}

function download(filename, blob) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(blob)
  link.download = filename
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}

export function savePatch({ filename, base64 }) {
  const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0))
  download(filename, new Blob([bytes], { type: 'application/octet-stream' }))
}

export function showReport(root, markdown, id) {
  const dialog = document.createElement('dialog')
  dialog.setAttribute('aria-label', 'S7 验收报告')
  dialog.className = 'report-dialog'
  const actions = document.createElement('div')
  actions.className = 'report-actions'
  const save = document.createElement('button')
  save.className = 'primary'
  save.textContent = '下载报告'
  save.onclick = () => download(`${id}-S7.md`, new Blob([markdown], { type: 'text/markdown;charset=utf-8' }))
  const close = document.createElement('button')
  close.className = 'secondary'
  close.textContent = '关闭报告'
  close.onclick = () => dialog.close()
  const content = document.createElement('pre')
  content.translate = false
  content.textContent = markdown
  actions.append(save, close)
  dialog.append(actions, content)
  dialog.addEventListener('close', () => dialog.remove(), { once: true })
  root.append(dialog)
  dialog.showModal()
}
