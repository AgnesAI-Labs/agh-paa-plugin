// Cache raw pages, not the rendered list: callers sort rows and may insert a
// linked record, neither of which should shift the next server offset.
export function historyPages(request, field, key, live) {
  let pages = []

  async function load(path, current, append = false) {
    const next = append ? pages.slice() : []
    let offset = next.reduce((count, page) => count + page.items.length, 0)
    let shifted = false
    do {
      const cached = pages[next.length]
      let page = cached
      // Poll the head and any pages still in flight. If records move, all
      // subsequent boundaries must be refreshed before publishing the list.
      if (!cached || !offset || shifted || !live || cached.items.some(live)) {
        const suffix = offset ? `${path.includes('?') ? '&' : '?'}offset=${offset}` : ''
        const data = await request(path + suffix)
        if (!current()) return
        const items = data[field]
        if (!Array.isArray(items) || (data.hasMore && !items.length)) throw Error('历史列表格式无效。')
        if (cached && (items.length !== cached.items.length || items.some((item, i) => item[key] !== cached.items[i][key]))) shifted = true
        page = { items, hasMore: Boolean(data.hasMore) }
      }
      next.push(page)
      offset += page.items.length
    } while (next.at(-1).hasMore && next.length < pages.length)

    pages = next
    if (pages.length === 1) return { items: pages[0].items.slice(), hasMore: pages[0].hasMore }
    // New arrivals between clicks can push the last row onto the next page.
    const records = new Map()
    for (const page of pages) {
      for (const item of page.items) if (!records.has(item[key])) records.set(item[key], item)
    }
    return { items: [...records.values()], hasMore: pages.at(-1).hasMore }
  }
  return { load, reset() { pages = [] } }
}
