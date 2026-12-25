// Keys are the Chinese messages emitted by the views and the PAA service. Only
// {t0} requests translation of a nested label. {0} keeps its value verbatim.
const slots = /\{(\d+)\}/g
const substitution = /\{(t?)(\d+)\}/g
const separators = ['\n', ' · ', ' ｜ ', ' / ', '：']
const normalize = text => text.trim().replace(/\s+/g, ' ')

function template(key, output) {
  const parts = key.split(slots)
  const prefix = parts[0], suffix = parts.at(-1)
  const weight = key.replace(slots, '').length
  return { prefix, weight, match(text, translate) {
    if (!text.startsWith(prefix) || !text.endsWith(suffix)) return
    // A generic count such as "{0} 条" must not swallow earlier status labels.
    if (!prefix && !key.includes(' · ') && text.includes(' · ') && !output.includes('{t0}')) return
    // Locate delimiters in order. Never backtrack over untrusted diagnostic text.
    const values = []
    let start = prefix.length
    for (let i = 1; i < parts.length; i += 2) {
      const end = i === parts.length - 2 ? text.length - suffix.length : text.indexOf(parts[i + 1], start)
      if (end < start) return
      values[parts[i]] = text.slice(start, end)
      start = end + parts[i + 1].length
    }
    return output.replace(substitution, (_, nested, i) => nested ? translate(values[i]) : values[i])
  } }
}

export function catalog(...resources) {
  const messages = new Map(), patterns = new Map()
  for (const [key, value] of Object.entries(Object.assign({}, ...resources))) {
    if (!/\{\d+\}/.test(key)) {
      messages.set(normalize(key), value)
      continue
    }
    const rule = template(key, value)
    const initial = rule.prefix[0] ?? ''
    if (!patterns.has(initial)) patterns.set(initial, [])
    patterns.get(initial).push(rule)
  }
  for (const list of patterns.values()) list.sort((a, b) => b.weight - a.weight)

  function english(source, depth = 0) {
    const text = source.trim()
    if (!text || depth > 10) return source
    let output = messages.get(normalize(text))
    if (output === undefined && (/\p{Script=Han}/u.test(text) || text.includes('，'))) {
      const nested = part => english(part, depth + 1)
      for (const initial of [text[0], '']) {
        for (const rule of patterns.get(initial) ?? []) {
          output = rule.match(text, nested)
          if (output !== undefined) break
        }
        if (output !== undefined) break
      }
      if (output === undefined) {
        // Try each status before splitting counts such as “1 / 3” within it.
        const separator = separators.find(value => text.includes(value))
        if (separator) {
          const parts = text.split(separator)
          const translated = parts.map(nested)
          if (translated.some((part, i) => part !== parts[i])) {
            output = translated.join(separator === '：' ? ': ' : separator)
          }
        }
      }
    }
    return output === undefined ? source : source.replace(text, () => output)
  }
  return english
}
