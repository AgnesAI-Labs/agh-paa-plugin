import html from './knowledge-view.html'

const pageSize = 20

function element(type, text, className) {
  const node = document.createElement(type)
  node.textContent = text
  if (className) node.className = className
  return node
}

export function mountKnowledge(panel, { request, openSetup, signal, isVisible }) {
  panel.innerHTML = html
  const $ = name => panel.querySelector(`#kb-${name}`)
  let items, searchIndex, matches, loading = false, offset = 0

  function render(start) {
    offset = start
    const end = Math.min(start + pageSize, matches.length)
    const rows = []
    for (let i = start; i < end; i++) {
      const { category, title, summary, id } = matches[i]
      const row = document.createElement('li')
      row.translate = false
      const meta = document.createElement('div')
      meta.className = 'kb-meta'
      meta.append(element('span', category, 'kb-category'), element('code', id))
      const content = document.createElement('div')
      content.append(element('strong', title), element('p', summary))
      row.append(meta, content)
      rows.push(row)
    }
    $('items').replaceChildren(...rows)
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
  $('category').onchange = $('query').oninput = filter
  $('prev').onclick = () => render(offset - pageSize)
  $('next').onclick = () => render(offset + pageSize)
  return show
}
