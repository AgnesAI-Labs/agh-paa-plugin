import { createElement, useEffect, useRef, useSyncExternalStore } from 'react'
import html from './console.html'
import css from './console.css'
import serverCss from './server-view.css'
import taskCss from './task-view.css'
import resourceCss from './resources.css'
import setupCss from './setup-view.css'
import rackCss from './setup-rack.css'
import knowledgeCss from './knowledge-view.css'
import canvasCss from './canvas.css'
import studioCss from './studio.css'
import experimentCss from './experiment-canvas.css'
import tuneCss from './tune-view.css'
import datasetsCss from './datasets-view.css'
import { mountWorkbench } from './workbench.js'
import { bindLanguage } from './i18n.js'

const styles = [css, canvasCss, studioCss, serverCss, resourceCss, taskCss, setupCss, rackCss,
  knowledgeCss, datasetsCss, tuneCss, experimentCss].join('\n')

function Workbench({ ctx }) {
  const ref = useRef(null)
  const theme = useSyncExternalStore(ctx.theme.subscribe, ctx.theme.getSnapshot)
  const binding = useSyncExternalStore(ctx.availability.subscribe, ctx.availability.getSnapshot)
  const active = binding?.availability === 'active'
  useEffect(() => {
    if (!active) return
    const host = ref.current
    const shadow = host.shadowRoot ?? host.attachShadow({ mode: 'open' })
    const sheet = new CSSStyleSheet()
    sheet.replaceSync(styles)
    shadow.adoptedStyleSheets = [sheet]
    // Only the bundled fragment is HTML. All PAA data is rendered as text.
    const root = document.createElement('div')
    root.className = 'workbench'
    root.innerHTML = html
    shadow.replaceChildren(root)
    const controller = new AbortController()
    bindLanguage(root, ctx.locale, controller.signal)
    mountWorkbench(root, ctx.profile.services, controller.signal)
    return () => {
      controller.abort()
      root.remove()
    }
  }, [ctx, active, binding?.profileId, binding?.activationId, binding?.owner, binding?.integrity, binding?.packageId])
  return active ? createElement('div', { ref, 'data-theme': theme }) : null
}

export function apply(ctx) {
  ctx.effect(() => ctx.locale.register('@agh/paa-plugin', {
    en: { 'paa.console.title': 'Inference optimization' },
    'zh-CN': { 'paa.console.title': '推理优化工作台' },
  }))
  ctx.homeEntries.register({
    id: 'paa-workbench', placement: 'primary', order: 101, icon: 'route', titleKey: 'paa.console.title',
    component: () => createElement(Workbench, { ctx }),
  })
}
