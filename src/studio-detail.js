import { action, el } from './canvas-ui.js'

export function detailDrawer(panel, title) {
  const dialog = el(panel, 'dialog', null, 'studio-detail')
  dialog.setAttribute('aria-label', title)
  const header = el(dialog, 'header', null, 'studio-detail-head')
  el(header, 'h2', title)
  const close = () => dialog.close()
  action(header, '关闭详情', close, 'text-button', 'close')
  const body = el(dialog, 'div')
  dialog.addEventListener('click', event => {
    if (event.target === dialog && event.clientX < dialog.getBoundingClientRect().left) close()
  })
  return {
    close,
    show(...nodes) {
      body.replaceChildren(...nodes)
      dialog.showModal()
      dialog.scrollTop = 0
    },
  }
}
