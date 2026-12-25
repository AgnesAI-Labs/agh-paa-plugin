import { describeS0 } from './l3-state.js'
import { raw } from './i18n.js'

export function mountExperimentEntry(root, { request, signal, settings, isVisible, openSetup, openWorkspace, openL3, openAgent, reloadExperiments }, create, onEntry) {
  const title = root.querySelector('#placeholder h2')
  const guide = root.querySelector('#placeholder p')
  const button = root.querySelector('#new-run')
  const config = settings()
  let timer, version = 0, running = false

  function render(heading, description, label, action, badge = '待配置', tone = 'warn') {
    title.textContent = heading
    guide.textContent = description
    button.textContent = label
    button.disabled = !action
    button.onclick = action || null
    onEntry?.({ label, action, badge, tone, glyph: action === create ? 'plus' : 'arrow' })
  }

  function showJob(job) {
    if (job.status === 'idle') {
      render('工作区已就绪，尚未启用 L3', 'SSH 服务器已配置。请在第 4 步选择模型和 GPU，完成 S0 冒烟测试并封存参考实验。', '初始化 L3', openL3)
      return
    }
    const { phase, title } = describeS0(job, config)
    running = phase === 'running'
    if (running) {
      const target = [job.model, job.gpus != null && `GPU ${job.gpus}`].filter(Boolean)
      render('L3 环境初始化中', title, '查看执行进度', openL3, '初始化中', 'live')
      if (target.length) guide.append(' · ', raw(target.join(' · ')))
      if (!document.hidden) timer = setTimeout(poll, 3000)
    } else if (phase === 'review') {
      render('S0 冒烟通过，等待确认封存', '41 条请求均无错误，输出长度检查通过。请在向导中核对记录并授权启用 L3。', '确认封存 S0', openL3, '待封存')
    } else if (phase === 'sealed') {
      render(title, '参考实验已封存，请在向导中重新启用，无需重复执行冒烟测试。', '重试启用 L3', openL3)
    } else {
      render(title, job.reason || '请在向导中核对 S0 记录和服务器日志。', '查看 S0 详情', openL3, '待核对')
    }
  }

  async function poll() {
    if (signal.aborted || !isVisible()) return
    const token = ++version
    const current = () => token === version && !signal.aborted && isVisible()
    running = false
    try {
      const job = await request('/l3/status')
      if (current()) showJob(job)
    } catch (error) {
      if (!current()) return
      render('暂时无法读取 L3 状态', error.message, '刷新状态', reloadExperiments, '读取失败')
    }
  }

  signal.addEventListener('abort', () => clearTimeout(timer), { once: true })
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) clearTimeout(timer)
    else if (running) void poll()
  }, { signal })

  return function show(archive) {
    clearTimeout(timer)
    version++
    running = false
    if (archive) return
    if (config.configured && config.agent?.engine === 'agh' && !config.agent.ready) {
      render('L3 已启用，助手尚未就绪', '请由 AGH 所有者测试并保存模型。SSH 上的 OpenCode 仅支持复核，不能替代 AGH 自主开发。', '配置 AGH 助手', openAgent)
    } else if (config.configured) {
      const note = config.agent?.engine === 'opencode' && config.remote
        ? 'OpenCode 在 SSH 上仅支持复核。新建实验需要托管 SSH 和 AGH 助手。'
        : '选择模型和 GPU，按冻结的 GSM8K 协议建立基线，再根据实测热点和公开资料研究新补丁。'
      render('暂无优化实验', `L3 已启用。${note}`, '新建实验', create, '待创建', 'idle')
    } else if (!config.host) {
      render('尚未配置 SSH 服务器', '请先配置 GPU 服务器的 SSH 连接，再检测运行环境。', '配置服务器', openSetup)
    } else if (!config.managed || !config.ready) {
      render('SSH 已配置，工作区尚未就绪', '请检测服务器环境，再点击「初始化并使用」。无需重新填写 SSH 连接。', '初始化工作区', openWorkspace)
    } else {
      render('正在读取 L3 状态…', '工作区已就绪，正在核对 S0 记录。', '读取中…', null, '读取中', 'idle')
      void poll()
    }
  }
}
