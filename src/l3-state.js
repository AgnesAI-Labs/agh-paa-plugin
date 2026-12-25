const steps = { check: '复核环境与显卡', build: '生成站点和评测输入', freeze: '冻结评测协议',
  launch: '启动 SGLang 服务', smoke: '执行 41 请求冒烟', verify: '校验 S0 记录' }

// A sealed remote run is not an active site until the local configuration points to it.
export function describeS0(job, config) {
  const { status, step, id, seal, reference, requests, zeroErrors, outputLengthsOk } = job
  if (status === 'queued' || status === 'running') {
    return { phase: 'running', title: `S0 · ${status === 'queued' ? '排队中' : steps[step] || '执行中'}` }
  }
  if (status !== 'review' && status !== 'sealed') {
    return { phase: 'failed', title: `S0 失败 · ${steps[step] || '请查看原因'}` }
  }
  if (requests !== 41 || zeroErrors !== true || outputLengthsOk !== true || !id || !seal) {
    return { phase: 'incomplete', title: 'S0 核验信息不完整，无法启用' }
  }
  if (status === 'review') return { phase: 'review', title: '冒烟通过 · 等待确认封存' }
  if (config.configured && reference && reference === config.reference) return { phase: 'enabled', title: 'S0 已封存 · L3 已启用' }
  return { phase: 'sealed', title: 'S0 已封存 · 尚未启用' }
}
