import { action, el } from './canvas-ui.js'

const worldWidth = 1340, worldHeight = 540
const clamp = (n, low, high) => Math.min(high, Math.max(low, n))

function tool(parent, glyph, title, run) {
  const button = action(parent, '', run, 'studio-tool', glyph)
  button.title = title
  button.setAttribute('aria-label', title)
  return button
}

export function mountCanvas(root, { signal, isVisible }, title) {
  const studio = document.createElement('section')
  studio.className = 'paa-studio'
  root.prepend(studio)
  const main = el(studio, 'div', null, 'studio-main')
  const bar = el(main, 'header', null, 'studio-bar')
  const head = el(bar, 'div', null, 'studio-heading')
  const heading = el(head, 'h1', title)
  const badge = el(head, 'span', null, 'studio-badge')
  const caption = el(head, 'p')
  const ops = el(bar, 'div', null, 'studio-ops')
  const surface = el(main, 'div', null, 'studio-surface')
  const scene = el(surface, 'div', null, 'studio-scene')
  const dock = el(main, 'div', null, 'studio-dock')
  const footer = el(main, 'footer', null, 'studio-footer')
  const veil = action(studio, '', () => close(), 'studio-veil')
  veil.tabIndex = -1
  veil.setAttribute('aria-hidden', 'true')
  const sheet = el(studio, 'aside', null, 'studio-sheet')
  sheet.hidden = true
  const top = el(sheet, 'header', null, 'studio-sheet-head')
  const label = el(top, 'div')
  const name = el(label, 'h2')
  const summary = el(label, 'p')
  const dismiss = tool(top, 'close', '关闭面板', () => close())
  dismiss.classList.add('studio-close')
  const drawer = el(sheet, 'div', null, 'studio-drawer')
  const shadow = root.getRootNode()
  const camera = viewport({ main, surface, scene, footer, signal })
  let previous
  function overlay() {
    main.inert = !sheet.hidden && studio.clientWidth <= 960
  }
  function open(title, subtitle = '') {
    if (sheet.hidden) previous = shadow.activeElement
    name.textContent = title
    sheet.setAttribute('aria-label', title)
    summary.textContent = subtitle
    sheet.hidden = false
    overlay()
    sheet.scrollTop = 0
    dismiss.focus({ preventScroll: true })
  }
  function close(restore = true) {
    if (sheet.hidden) return
    sheet.hidden = true
    main.inert = false
    if (restore && previous?.isConnected) previous.focus({ preventScroll: true })
    previous = null
  }
  root.addEventListener('studio-leave', () => {
    close(false)
    main.scrollTop = 0
    camera.hand(false)
  }, { signal })
  root.addEventListener('keydown', event => {
    if (event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey || root.querySelector('dialog[open]')) return
    if (event.key === 'Escape') {
      if (!sheet.hidden) close()
      else camera.hand(false)
    } else if (event.key === '0' && sheet.hidden && !event.target.closest('input,select,textarea')) camera.fit()
  }, { signal })
  const resize = new ResizeObserver(() => {
    if (!isVisible() || !studio.clientWidth) return
    overlay()
    camera.resize()
  })
  resize.observe(surface)
  resize.observe(studio)
  const theme = new MutationObserver(camera.refresh)
  theme.observe(shadow.host, { attributes: true, attributeFilter: ['data-theme'] })
  signal.addEventListener('abort', () => { resize.disconnect(); theme.disconnect() }, { once: true })
  function update(text, tone, subtitle) {
    badge.textContent = text
    badge.dataset.tone = tone
    caption.title = caption.textContent = subtitle || ''
    camera.refresh()
  }
  return { scene, dock, ops, drawer, heading, sheet, open, close, update, isOpen: () => !sheet.hidden, refresh: camera.refresh }
}

function viewport({ main, surface, scene, footer, signal }) {
  let width, height, x = 0, y = 0, scale = 1, drag, moving = false, frame
  let adjusted = false
  const hint = el(footer, 'span', '拖动画布 · 滚轮缩放', 'studio-help')
  const tools = el(footer, 'div', null, 'studio-tools')
  tools.setAttribute('role', 'group')
  tools.setAttribute('aria-label', '画布工具')
  const pointer = tool(tools, 'pointer', '选择', () => hand(false))
  const pan = tool(tools, 'hand', '平移', () => hand(true))
  el(tools, 'i')
  tool(tools, 'minus', '缩小', () => zoom(scale / 1.15))
  const percent = action(tools, '100%', () => zoom(1), 'studio-tool studio-zoom')
  percent.title = '恢复原始大小'
  tool(tools, 'plus', '放大', () => zoom(scale * 1.15))
  el(tools, 'i')
  tool(tools, 'fit', '适应画布', fit)
  const map = action(footer, '', locate, 'studio-map')
  map.setAttribute('aria-label', '画布缩略图 · 点击定位')
  const canvas = el(map, 'canvas')
  canvas.width = 288
  canvas.height = 116
  const ctx = canvas.getContext('2d')
  function miniature() {
    frame = 0
    if (!canvas.clientWidth || !width || !height) return
    const box = scene.getBoundingClientRect(), style = getComputedStyle(main)
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    ctx.save()
    ctx.scale(canvas.width / worldWidth, canvas.height / worldHeight)
    for (const node of scene.querySelectorAll('[data-map]')) {
      const rect = node.getBoundingClientRect(), color = node.dataset.map
      const left = (rect.left - box.left) / scale, top = (rect.top - box.top) / scale
      ctx.fillStyle = color.startsWith('var(') ? style.getPropertyValue(color.slice(4, -1)) : color
      if (node.classList.contains('dial')) {
        ctx.beginPath()
        ctx.ellipse(left + 300, top + 255, 231, 190, 0, 0, Math.PI * 2)
        ctx.ellipse(left + 300, top + 255, 160, 130, 0, 0, Math.PI * 2)
        ctx.fill('evenodd')
      } else ctx.fillRect(left + 10, top + 12, rect.width / scale - 20, rect.height / scale - 24)
    }
    ctx.restore()
    const left = Math.max(0, -x / scale / worldWidth) * canvas.width
    const top = Math.max(0, -y / scale / worldHeight) * canvas.height
    const w = Math.min(1, (width - x) / scale / worldWidth) * canvas.width - left
    const h = Math.min(1, (height - y) / scale / worldHeight) * canvas.height - top
    ctx.fillStyle = '#699cff22'
    ctx.strokeStyle = style.getPropertyValue('--blue')
    ctx.lineWidth = 2
    ctx.fillRect(left, top, w, h)
    ctx.strokeRect(left + 1, top + 1, w - 2, h - 2)
  }
  function refresh() {
    if (!frame && !signal.aborted) frame = requestAnimationFrame(miniature)
  }
  signal.addEventListener('abort', () => cancelAnimationFrame(frame), { once: true })
  function draw() {
    x = clamp(x, -worldWidth * scale * .8, width - worldWidth * scale * .2)
    y = clamp(y, -worldHeight * scale * .8, height - worldHeight * scale * .2)
    scene.style.transform = `translate(${x}px,${y}px) scale(${scale})`
    main.style.setProperty('--origin', `${x}px ${y}px`)
    percent.textContent = `${Math.round(scale * 100)}%`
    refresh()
  }
  function resize() {
    // A hidden tab or host panel can report its old dimensions again on return.
    // Don't reset a manually positioned camera when the viewport hasn't changed.
    if (width === surface.clientWidth && height === surface.clientHeight && footer.clientWidth) {
      refresh()
      return
    }
    // Translated headers and toolbars can wrap to a different height. Keep the
    // manually chosen scale and center instead of fitting the entire world again.
    if (adjusted && width === surface.clientWidth && footer.clientWidth && surface.clientHeight) {
      y += (surface.clientHeight - height) / 2
      height = surface.clientHeight
      draw()
      return
    }
    fit()
  }
  function fit() {
    adjusted = false
    if (!footer.clientWidth) {
      width = 0
      scene.style.removeProperty('transform')
      hand(false)
      return
    }
    width = surface.clientWidth
    height = surface.clientHeight
    if (!width || !height) return
    scale = Math.min(width / (worldWidth + 50), height / worldHeight, 1.45)
    x = (width - worldWidth * scale) / 2
    y = (height - worldHeight * scale) / 2
    draw()
  }
  function zoom(value, cx = width / 2, cy = height / 2) {
    adjusted = true
    const next = clamp(value, .25, 2.6)
    x = cx + (x - cx) * next / scale
    y = cy + (y - cy) * next / scale
    scale = next
    draw()
  }
  function locate(event) {
    adjusted = true
    const r = canvas.getBoundingClientRect()
    x = width / 2 - worldWidth * scale * (event.detail ? (event.clientX - r.left) / r.width : .5)
    y = height / 2 - worldHeight * scale * (event.detail ? (event.clientY - r.top) / r.height : .5)
    draw()
  }
  function hand(on) {
    moving = on
    surface.classList.toggle('hand', on)
    pan.setAttribute('aria-pressed', String(on))
    pointer.setAttribute('aria-pressed', String(!on))
    hint.textContent = on ? '拖动平移 · Esc 返回选择' : '拖动画布 · 滚轮缩放'
  }
  hand(false)
  surface.addEventListener('wheel', event => {
    if (!width || event.ctrlKey || event.metaKey) return
    event.preventDefault()
    const rect = surface.getBoundingClientRect()
    zoom(scale * Math.exp(-clamp(event.deltaY, -120, 120) * .0015), event.clientX - rect.left, event.clientY - rect.top)
  }, { passive: false, signal })
  surface.onpointerdown = event => {
    if (!width || !event.isPrimary || event.button !== 0 || (!moving && event.target.closest('button,a,input,select,[data-sector]'))) return
    drag = { id: event.pointerId, dx: event.clientX - x, dy: event.clientY - y }
    surface.setPointerCapture(event.pointerId)
    surface.classList.add('moving')
  }
  surface.onpointermove = event => {
    if (drag?.id !== event.pointerId) return
    adjusted = true
    x = event.clientX - drag.dx
    y = event.clientY - drag.dy
    draw()
  }
  surface.onlostpointercapture = () => { drag = null; surface.classList.remove('moving') }
  return { fit, resize, refresh, hand }
}
