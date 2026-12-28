import html from './knowledge-view.html'
import { detailDrawer } from './studio-detail.js'

const pageSize = 20

function element(type, text, className) {
  const node = document.createElement(type)
  node.textContent = text
  if (className) node.className = className
  return node
}

// The angles describe categories, not similarity. One dot represents one catalog entry.
function clusterMap(root, groups, select) {
  const clusters = new Map()
  const largest = groups[0]?.[1] || 1
  const twoRings = groups.length > 12
  for (const [i, [name, count]] of groups.entries()) {
    const angle = Math.PI * 2 * i / groups.length - Math.PI / 2
    const radius = twoRings ? (i % 2 ? 40 : 27) : 34
    const button = element('button', null, 'kb-cluster')
    button.translate = false
    button.type = 'button'
    const x = Math.cos(angle), y = Math.sin(angle)
    button.style.left = `${50 + x * radius}%`
    button.style.top = `${50 + y * radius}%`
    // Drift tangentially in opposite directions, keeping the hit targets stationary.
    const drift = radius === 40 ? -14 : 10
    button.style.setProperty('--kb-dx', `${-y * drift}%`)
    button.style.setProperty('--kb-dy', `${x * drift}%`)
    button.title = `${name} (${count})`
    button.setAttribute('aria-label', button.title)
    button.setAttribute('aria-controls', 'kb-items')
    button.onclick = () => select(name)
    const ns = 'http://www.w3.org/2000/svg'
    const dots = document.createElementNS(ns, 'svg')
    dots.setAttribute('viewBox', '-38 -38 76 76')
    dots.setAttribute('aria-hidden', 'true')
    const step = Math.min(7, 33 / Math.sqrt(largest))
    for (let j = 0; j < count; j++) {
      const dot = document.createElementNS(ns, 'circle')
      const distance = step * Math.sqrt(j)
      dot.setAttribute('cx', distance * Math.cos(j * 2.4))
      dot.setAttribute('cy', distance * Math.sin(j * 2.4))
      dot.setAttribute('r', j ? step * .58 : 4)
      dots.append(dot)
    }
    button.append(dots)
    if ((!twoRings || i % 2) && Math.abs(x) > .65) {
      button.append(element('span', name, x > 0 ? 'east' : 'west'))
    }
    root.append(button)
    clusters.set(name, { button, dots, visible: count })
  }
  return (category, counts) => {
    for (const [name, group] of clusters) {
      const { button, dots, visible } = group
      const count = counts.get(name) || 0
      button.setAttribute('aria-pressed', String(name === category))
      button.classList.toggle('dim', !count)
      for (let j = Math.min(visible, count); j < Math.max(visible, count); j++) {
        dots.children[j].classList.toggle('dim', j >= count)
      }
      group.visible = count
    }
  }
}

export function mountKnowledge(panel, { request, openSetup, signal, isVisible }) {
  panel.innerHTML = html
  const $ = name => panel.querySelector(`#kb-${name}`)
  const drawer = detailDrawer(panel, '经验摘要')
  let items, searchIndex, matches, updateMap, loading = false, offset = 0

  function render(start) {
    offset = start
    const end = Math.min(start + pageSize, matches.length)
    const rows = []
    for (let i = start; i < end; i++) {
      const { category, title, summary, id } = matches[i]
      const row = document.createElement('li')
      row.translate = false
      const entry = element('button')
      entry.type = 'button'
      entry.append(element('span', category, 'kb-category'), element('strong', title), element('p', summary))
      entry.onclick = () => {
        const detail = element('article')
        detail.translate = false
        detail.append(element('span', category, 'kb-category'), element('h3', title), element('p', summary), element('code', id))
        drawer.show(detail)
      }
      row.append(entry)
      rows.push(row)
    }
    $('items').replaceChildren(...rows)
    $('items').scrollTop = 0
    $('empty').hidden = matches.length !== 0
    $('range').textContent = matches.length ? `第 ${start + 1}–${end} 条，共 ${matches.length} 条` : '共 0 条'
    $('prev').disabled = start === 0
    $('next').disabled = end === matches.length
  }

  function filter() {
    const category = $('category').value
    const query = $('query').value.trim().toLowerCase()
    if (query) searchIndex ??= items.map(({ title, summary, id }) => `${title}\n${summary}\n${id}`.toLowerCase())
    matches = category || query ? items.filter((item, i) =>
      (!category || item.category === category) && (!query || searchIndex[i].includes(query))) : items
    const counts = new Map()
    for (const item of matches) counts.set(item.category, (counts.get(item.category) || 0) + 1)
    $('total').textContent = matches.length
    updateMap(category, counts)
    render(0)
  }

  async function show() {
    if (items || loading || signal.aborted) return
    loading = true
    $('retry').hidden = true
    $('message').textContent = '正在读取公开经验…'
    $('message').dataset.error = 'false'
    try {
      const catalog = await request('/knowledge/public')
      if (signal.aborted || !isVisible()) return
      const counts = new Map()
      for (const { category } of catalog.items) counts.set(category, (counts.get(category) || 0) + 1)
      $('category').replaceChildren(new Option(`全部分类 (${catalog.items.length})`, ''),
        ...Array.from(counts, ([category, count]) => {
          const option = new Option(`${category} (${count})`, category)
          option.translate = false
          return option
        }))
      $('count').textContent = `${catalog.items.length} 条经验 · ${counts.size} 个分类`
      $('license').textContent = catalog.license
      items = catalog.items
      updateMap = clusterMap($('stars'), Array.from(counts).sort((a, b) => b[1] - a[1]), name => {
        $('category').value = $('category').value === name ? '' : name
        filter()
      })
      filter()
      $('message').hidden = true
      $('detail').hidden = false
    } catch (error) {
      if (signal.aborted || !isVisible()) return
      $('message').dataset.error = 'true'
      $('message').textContent = error.message || '无法读取公开经验。'
      $('retry').hidden = false
    } finally {
      loading = false
    }
  }

  $('setup').onclick = () => openSetup()
  $('retry').onclick = show
  $('motion').onclick = () => {
    const paused = $('map').classList.toggle('paused')
    $('motion').textContent = paused ? '继续动效' : '暂停动效'
  }
  $('category').onchange = $('query').oninput = filter
  $('prev').onclick = () => render(offset - pageSize)
  $('clear').onclick = () => {
    $('category').value = $('query').value = ''
    filter()
  }
  $('next').onclick = () => render(offset + pageSize)
  return show
}
