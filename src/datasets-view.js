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
  const drawer = get('dialog'), openUpload = get('[data-open-upload]'), actions = get('.dataset-actions')
  const deploy = get('[data-deploy]'), remove = get('[data-remove]'), next = get('[data-next]')
  const art = get('.studio-art'), detail = get('.dataset-detail')
  const fileName = get('[data-file-name]'), fileSize = get('[data-file-size]')
  const pickerLabel = '选择 JSON 或 JSONL 文件'
  const message = get('[data-message]'), status = get('[data-status]')
  const config = settings()
  const managed = config.managed && config.ready !== false && !config.paused
  if (managed) get('[data-target]').translate = false
  get('[data-target]').textContent = managed
    ? `SSH · ${config.user ? config.user + '@' : ''}${config.host}:${config.port}`
    : config.paused ? 'SSH 已断开。可离线管理数据，重新连接后再部署到工作区。'
    : '可离线管理数据。部署前，请在服务器环境中初始化 SSH 工作区。'
  if (managed) get('[data-workspace]').textContent = config.workspace
  else {
    refresh.querySelector('span').textContent = '刷新数据集'
    deploy.className = 'secondary'
  }
  next.textContent = managed ? '进入参数调优' : config.paused ? '前往服务器环境' : '配置服务器环境'
  next.onclick = managed ? openTune : openSetup

  let epoch = 0, pending = '', loading = false, items, selected
  const copies = new Map()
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

  function copyState(id) {
    if (!managed) return '未连接工作区'
    if (pending === 'deploy' && id === selected.id) return '等待回执'
    if (loading) return '校验中'
    if (!copies.has(id)) return '状态未知'
    return copies.get(id) ? '已部署 · 已校验' : '未部署'
  }

  function badge(node, id) {
    node.textContent = copyState(id)
    node.dataset.tone = copies.get(id) ? 'ready' : managed ? 'live' : ''
  }

  function controls() {
    const busy = Boolean(pending)
    file.disabled = busy
    openUpload.disabled = busy || !items
    upload.disabled = openUpload.disabled || !file.files.length
    for (const close of drawer.querySelectorAll('[data-close]')) close.disabled = busy
    refresh.disabled = busy || loading
    next.disabled = remove.disabled = busy
    message.toggleAttribute('data-pending', busy)
    for (const row of list.children) {
      row.querySelector('[data-pick]').disabled = busy
      badge(row.querySelector('[data-state]'), row.dataset.id)
    }
    showCopy(busy)
  }

  function showCopy(busy = false) {
    const ready = selected && copies.get(selected.id)
    art.toggleAttribute('data-waiting', pending === 'deploy')
    detail.hidden = !selected
    deploy.hidden = !selected || ready
    deploy.disabled = busy || loading || !managed || !selected || ready
    remove.hidden = !selected || selected.builtin
    next.className = ready || !managed ? 'primary' : 'text-button'
    art.dataset.tone = ready ? 'ready' : managed && selected ? 'live' : ''
    get('[data-transfer]').textContent = !selected ? '' : ready ? '副本已校验'
      : !managed ? '离线' : copyState(selected.id)
    get('[data-hint]').textContent = !selected ? '' : ready ? '内容相同的副本可复用，不会覆盖其他版本。'
      : managed ? '经 AGH 审批后，通过 SSH 同步到指定工作区。' : '可离线管理本地数据集。'
    if (selected) badge(get('[data-copy]'), selected.id)
  }

  function select(item) {
    selected = item
    get('#dataset-name').textContent = item?.name ?? ''
    const origin = get('[data-origin]')
    origin.replaceChildren()
    if (item) {
      origin.append(`${item.count} 条`, ' · ', item.builtin
        ? '内置 · OpenAI GSM8K · MIT 许可 · 离线可用 · L1 / L2 / L3'
        : '用户上传 · 仅 L1 / L2')
      get('[data-digest]').textContent = `SHA-256 · ${item.id}`
      get('[data-scope]').textContent = item.builtin ? 'L3 始终使用标准 GSM8K。' : '业务请求仅用于吞吐测量，不评估答案质量。'
      get('#datasets-retention').hidden = item.builtin
    }
  }

  function render(id) {
    const chosen = items.find(item => item.id === id) ?? items[0]
    get('[data-total]').textContent = `共 ${items.length} 份`
    const template = get('template').content.firstElementChild
    list.replaceChildren(...items.map(item => {
      const row = template.cloneNode(true)
      row.dataset.id = item.id
      row.toggleAttribute('data-builtin', item.builtin)
      const title = row.querySelector('strong')
      title.id = `dataset-${item.id}`
      title.textContent = item.name
      row.setAttribute('aria-labelledby', title.id)
      row.querySelector('[data-size]').textContent = `${item.count} 条 · ${size(item.bytes)}`
      const pick = row.querySelector('[data-pick]')
      pick.setAttribute('aria-pressed', String(item === chosen))
      pick.onclick = () => {
        if (selected === item) return
        list.querySelector('[aria-pressed=true]').setAttribute('aria-pressed', 'false')
        pick.setAttribute('aria-pressed', 'true')
        notice(message)
        select(item)
        showCopy()
      }
      return row
    }))
    select(chosen)
    controls()
    list.scrollTop = chosen === items[0] ? 0 : list.querySelector('[aria-pressed=true]').offsetTop
  }

  async function show() {
    const token = ++epoch
    const previous = selected?.id
    items = undefined
    pending = ''
    loading = true
    copies.clear()
    list.replaceChildren()
    get('[data-total]').textContent = ''
    select()
    controls()
    notice(message)
    notice(status, '正在读取本地数据集…')
    try {
      const data = await request('/datasets')
      if (!current(token)) return
      items = data.items
      render(previous)
      notice(status)
      if (managed) {
        const { ids } = await request('/datasets/status')
        if (!current(token)) return
        for (const item of data.items) copies.set(item.id, false)
        for (const id of ids) copies.set(id, true)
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
    pending = action
    controls()
    notice(message, action === 'upload' ? '正在准备上传…' : action === 'deploy' ? '正在等待部署审批与校验回执…' : '正在等待 AGH 审批…')
    try {
      if (action === 'upload') {
        const body = await prepareUpload(file.files[0], request, (part, total) => {
          if (!current(token)) throw new DOMException('已离开评测数据页', 'AbortError')
          if (drawer.open) closeDrawer()
          notice(message, `上传第 ${part} / ${total} 片 · 请在 AGH 中逐次授权。`)
        })
        if (!current(token)) return
        const result = await request('/datasets/upload', { method: 'POST', body })
        if (!current(token)) return
        if (!items.some(row => row.id === result.item.id)) items = [result.item, ...items]
        file.value = ''
        showFile()
        render(result.item.id)
        receipt(result.item.name, result.reused ? '内容相同，已复用本地数据。' : '已保存到当前 AGH 配置。')
      } else {
        const result = await request(`/datasets/${action}`, { method: 'POST', body: { datasetId: item.id } })
        if (!current(token)) return
        if (action === 'deploy') {
          copies.set(result.id, true)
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
        pending = ''
        controls()
      }
    }
  }

  function closeDrawer() {
    drawer.close()
    actions.after(message)
  }

  function cancelUpload() {
    if (pending) return
    file.value = ''
    showFile()
    notice(message)
    closeDrawer()
    upload.disabled = true
  }

  openUpload.onclick = () => {
    notice(message)
    drawer.querySelector('footer').prepend(message)
    drawer.showModal()
  }
  drawer.oncancel = event => { event.preventDefault(); cancelUpload() }
  for (const close of drawer.querySelectorAll('[data-close]')) close.onclick = cancelUpload
  signal.addEventListener('abort', () => drawer.close(), { once: true })
  deploy.onclick = () => effect('deploy', selected)
  remove.onclick = () => effect('remove', selected)
  file.onchange = () => {
    showFile()
    notice(message)
    upload.disabled = !file.files.length
  }
  upload.onclick = () => effect('upload')
  refresh.onclick = show
  return show
}
