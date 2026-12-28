import { catalog } from './messages.js'
import bridge from './locales/bridge.js'
import environment from './locales/environment.js'
import research from './locales/research.js'
import setup from './locales/setup.js'
import data from './locales/data.js'
import tune from './locales/tune.js'
import experiment from './locales/experiment.js'
import stages from './locales/console.js'
import workbench from './locales/workbench.js'
import sync from './locales/sync.js'
import dial from './locales/dial.js'
import wiring from './locales/wiring.js'

const english = catalog(bridge, environment, research, setup, data, tune, experiment, stages, workbench, sync, dial, wiring)
const attributes = ['aria-label', 'aria-description', 'aria-valuetext', 'placeholder', 'title', 'alt', 'label']
const dates = new WeakMap()
const errors = new WeakMap()

export function raw(text) {
  const span = document.createElement('span')
  span.translate = false
  span.textContent = text
  return span
}

function language(element) {
  return element.getRootNode().host?.lang === 'en' ? 'en' : 'zh-CN'
}

export function translate(element, source) {
  return language(element) === 'en' ? english(source) : source
}

export function validity(input, source) {
  if (source) errors.set(input, source)
  else errors.delete(input)
  input.setCustomValidity(translate(input, source))
}

export function formatNumber(element, number, options) {
  return number.toLocaleString(language(element), options)
}

const formats = {
  clock: { hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' },
  time: { timeStyle: 'medium' }, date: { dateStyle: 'short' },
  datetime: { dateStyle: 'short', timeStyle: 'medium' },
}
const dateFormats = new Map()
function dateText(date, style, locale) {
  const key = `${locale}:${style}`
  if (!dateFormats.has(key)) dateFormats.set(key, new Intl.DateTimeFormat(locale, formats[style]))
  return dateFormats.get(key).format(date)
}

// Mark only formatted timestamps, never date-like tokens in a path, ID or log.
export function formatDate(element, date, style) {
  if (!Number.isFinite(date.getTime())) return '—'
  const source = dateText(date, style, 'zh-CN')
  dates.set(element, { date, style, source })
  return source
}

// PAA views update imperatively, including while a modal is open or a job polls.
// Store the original on the individual Text/Attr node, not translated strings as
// reverse keys: the same English caption can represent several different labels.
export function bindLanguage(root, locale, signal) {
  const host = root.getRootNode().host
  const originals = new WeakMap()
  function render(node, element) {
    const current = node.nodeValue
    const previous = originals.get(node)
    const source = previous?.display === current ? previous.source : current
    if (!source.trim()) return
    let display = source
    if (host.lang === 'en') {
      display = english(source)
      const stamp = dates.get(element)
      if (stamp && display.includes(stamp.source)) {
        display = display.replace(stamp.source, dateText(stamp.date, stamp.style, 'en'))
      }
    }
    if (display === source) originals.delete(node)
    else originals.set(node, { source, display })
    if (display !== current) node.nodeValue = display
  }

  function visit(node) {
    if (node.nodeType === Node.TEXT_NODE) return render(node, node.parentElement)
    if (node.nodeType !== Node.ELEMENT_NODE || node.matches('[translate="no"], style, script')) return
    for (const name of attributes) {
      const attr = node.getAttributeNode(name)
      if (attr) render(attr, node)
    }
    if (errors.has(node)) node.setCustomValidity(translate(node, errors.get(node)))
    if (node.matches('textarea, [contenteditable]')) return
    for (let child = node.firstChild; child; child = child.nextSibling) visit(child)
  }

  let currentLocale
  const options = { childList: true, subtree: true, characterData: true, attributeFilter: attributes }
  const observer = new MutationObserver(records => {
    observer.disconnect()
    for (const { type, target, attributeName, addedNodes } of records) {
      const parent = target.nodeType === Node.TEXT_NODE ? target.parentElement : target
      if (!root.contains(parent) || parent.closest('[translate="no"], textarea, [contenteditable], style, script')) continue
      if (type === 'childList') {
        for (const child of addedNodes) if (child.parentNode === target) visit(child)
      } else if (type === 'characterData') render(target, parent)
      else {
        const attr = target.getAttributeNode(attributeName)
        if (attr) render(attr, target)
      }
    }
    observer.observe(root, options)
  })
  function sync() {
    const next = locale.getSnapshot()
    if (currentLocale === next) return
    currentLocale = next
    observer.disconnect()
    host.lang = next
    host.setAttribute('aria-label', translate(root, '推理优化工作台'))
    visit(root)
    if (next === 'en') observer.observe(root, options)
  }
  const unsubscribe = locale.subscribe(sync)
  signal.addEventListener('abort', () => { unsubscribe(); observer.disconnect() }, { once: true })
  sync()
}
