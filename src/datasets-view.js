import template from './datasets-view.html'
import { prepareUpload } from './dataset-upload.js'
import { raw } from './i18n.js'

function size(bytes) {
  if (bytes < 1024) return `${bytes} B`
  return bytes < 1048576 ? `${(bytes / 1024).toFixed(1)} KiB` : `${(bytes / 1048576).toFixed(2)} MiB`
}

export function mountDatasets(panel, { signal, request, settings, isVisible, openSetup, openTune }) {
  panel.innerHTML = template
  const get = selector => panel.querySelector(selector)
  const list = get('[data-list]'), file = get('input'), upload = get('[data-upload]'), refresh = get('[data-refresh]')
  const fileName = get('[data-file-name]'), fileSize = get('[data-file-size]')
  const pickerLabel = '选择 JSON 或 JSONL 文件'
  const message = get('[data-message]'), status = get('[data-status]')
  const config = settings()
  const managed = config.managed && config.ready !== false && !config.paused
  if (managed) get('[data-target]').translate = false
  get('[data-target]').textContent = managed
    ? `SSH · ${config.user ? config.user + '@' : ''}${config.host}:${config.port} · ${config.workspace}`
    : config.paused ? 'SSH 已断开。可离线管理数据，重新连接后再部署到工作区。'
    : '可离线管理数据。部署前，请在服务器环境中初始化 SSH 工作区。'
  get('[data-next]').textContent = managed ? '进入参数调优' : config.paused ? '前往服务器环境' : '配置服务器环境'
  get('[data-next]').onclick = managed ? openTune : openSetup
  if (!managed) refresh.textContent = '刷新数据集'

  let epoch = 0, busy = false, loading = false, checked = false, items
  const deployed = new Set()
  const current = token => token === epoch && !signal.aborted && isVisible()
  function notice(node, text = '', error = false) {
    node.textContent = text
    node.hidden = !text
    node.dataset.error = String(error)
  }

  function receipt(name, text) {
    notice(message, text)
    message.prepend(raw(name), ' · ')
  }

  function showFile() {
    const selected = file.files[0]
    fileName.replaceChildren(selected ? raw(selected.name) : pickerLabel)
    fileSize.hidden = !selected
    fileSize.textContent = selected ? `${size(selected.size)} · 重新选择` : ''
  }

  function controls() {
    file.disabled = busy
    upload.disabled = busy || !items || !file.files.length
    refresh.disabled = busy || loading
    get('[data-next]').disabled = busy
    for (const row of list.children) {
      const ready = deployed.has(row.dataset.id)
      const state = row.querySelector('[data-state]')
      state.textContent = !managed ? '未连接工作区' : ready ? '已部署 · 已校验' : loading ? '校验中' : checked ? '未部署' : '状态未知'
      state.dataset.ready = String(ready)
      row.querySelector('[data-deploy]').disabled = busy || loading || !managed || ready
      row.querySelector('[data-remove]').disabled = busy
    }
  }

  function render() {
    get('#datasets-retention').hidden = !items.some(item => !item.builtin)
    list.replaceChildren(...items.map(item => {
      const row = get('template').content.firstElementChild.cloneNode(true)
      row.dataset.id = item.id
      row.toggleAttribute('data-builtin', item.builtin)
      const title = row.querySelector('h3')
      title.id = `dataset-${item.id}`
      title.textContent = item.name
      row.setAttribute('aria-labelledby', title.id)
      row.querySelector('[data-origin]').textContent = item.builtin
        ? '内置 · OpenAI GSM8K · MIT 许可 · 离线可用 · L1 / L2 / L3'
        : '用户上传 · 仅 L1 / L2'
      row.querySelector('[data-size]').textContent = `${item.count} 条 · ${size(item.bytes)}`
      row.querySelector('code').textContent = `SHA-256 · ${item.id}`
      const deploy = row.querySelector('[data-deploy]')
      deploy.setAttribute('aria-describedby', title.id)
      deploy.onclick = () => effect('deploy', item)
      if (!item.builtin) {
        const remove = row.querySelector('[data-remove]')
        remove.hidden = false
        remove.setAttribute('aria-describedby', `${title.id} datasets-retention`)
        remove.onclick = () => effect('remove', item)
      }
      return row
    }))
    controls()
  }

  async function show() {
    const token = ++epoch
    items = undefined
    busy = checked = false
    loading = true
    deployed.clear()
    list.replaceChildren()
    get('#datasets-retention').hidden = true
    controls()
    notice(message)
    notice(status, '正在读取本地数据集…')
    try {
      const data = await request('/datasets')
      if (!current(token)) return
      items = data.items
      render()
      notice(status)
      if (managed) {
        const { ids } = await request('/datasets/status')
        if (!current(token)) return
        for (const id of ids) deployed.add(id)
        checked = true
      }
    } catch (error) {
      if (current(token)) notice(status, `${items ? '无法校验部署状态' : '无法读取数据集'}：${error.message}`, true)
    } finally {
      if (current(token)) {
        loading = false
        controls()
      }
    }
  }

  async function effect(action, item) {
    const token = epoch
    busy = true
    controls()
    if (action === 'upload') upload.after(message)
    else list.after(message)
    notice(message, action === 'upload' ? '正在准备上传…' : '正在等待 AGH 审批…')
    try {
      if (action === 'upload') {
        const body = await prepareUpload(file.files[0], request, (part, total) => {
          if (!current(token)) throw new DOMException('已离开评测数据页', 'AbortError')
          notice(message, `上传第 ${part} / ${total} 片 · 请在 AGH 中逐次授权。`)
        })
        if (!current(token)) return
        const result = await request('/datasets/upload', { method: 'POST', body })
        if (!current(token)) return
        if (!items.some(row => row.id === result.item.id)) items.push(result.item)
        file.value = ''
        showFile()
        render()
        receipt(result.item.name, result.reused ? '内容相同，已复用本地数据。' : '已保存到当前 AGH 配置。')
      } else {
        const result = await request(`/datasets/${action}`, { method: 'POST', body: { datasetId: item.id } })
        if (!current(token)) return
        if (action === 'deploy') {
          deployed.add(result.id)
          receipt(item.name, result.reused ? '已校验并复用服务器副本。' : '已部署到当前工作区。')
        } else {
          items = items.filter(row => row.id !== item.id)
          render()
          receipt(item.name, '已从本地移除。服务器副本和已有任务均保留。')
        }
      }
    } catch (error) {
      if (current(token)) notice(message, error.message, true)
    } finally {
      if (current(token)) {
        busy = false
        controls()
      }
    }
  }

  file.onchange = () => { showFile(); notice(message); controls() }
  upload.onclick = () => effect('upload')
  refresh.onclick = show
  return show
}
