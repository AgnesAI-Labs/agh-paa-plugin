const paths = {
  adjust:'M3 7h3m5 0h10M3 17h10m5 0h3 M6 7a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0 -5 0 M13 17a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0 -5 0',
  layers:'m2 7 10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5',
  cube:'m3 7 9-5 9 5v10l-9 5-9-5zM3 7l9 5 9-5M12 12v10M7.5 4.5l9 5',
  data:'M4 6a8 3.5 0 1 0 16 0 8 3.5 0 1 0-16 0v12c0 4.5 16 4.5 16 0V6M4 12c0 4.5 16 4.5 16 0',
  gpu:'M5 5h14v14H5zM9 9h6v6H9zM9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3m14-6h3m-3 6h3',
  flask:'M9 3h6m-5 0v6L4 19q-1 2 2 2h12q3 0 2-2L14 9V3M7 14h10',
  right:'m9 5 7 7-7 7', arrow:'M4 12h16m-6-6 6 6-6 6', down:'m6 9 6 6 6-6', close:'M6 6l12 12M18 6 6 18',
  refresh:'M20 4v6h-6M4 20v-6h6M4.5 9a8 8 0 0 1 15-1M4.5 16a8 8 0 0 0 15-1',
  pause:'M6 4h4v16H6zM14 4h4v16h-4z',
  history:'M3 4v5h5m-5 0a9 9 0 1 1 0 6M12 7v5l3 2', play:'M6 3v18l14-9Z',stop:'M5 5h14v14H5z',chart:'M3 3v18h18M8 16V9m5 7V4m5 12v-5',
  plus:'M4 12h16M12 4v16', check:'m4 12 5 5L20 6', file:'M5 3h9l5 5v13H5zM14 3v5h5M9 12h6m-6 4h4',
  download:'M12 2v13m-5-5 5 5 5-5M4 16v5h16v-5', code:'m7 7-5 5 5 5m10-10 5 5-5 5M14 4l-4 16',
  pulse:'M2 12h5l3-9 4 18 3-9h5', minus:'M4 12h16', fit:'M3 9V3h6m6 0h6v6M3 15v6h6m6 0h6v-6',
  pointer:'m4 3 16 10-8 1-4 7Z', hand:'M6 12V6a1.5 1.5 0 1 1 3 0v5-7a1.5 1.5 0 1 1 3 0v7-6a1.5 1.5 0 1 1 3 0v7-4a1.5 1.5 0 1 1 3 0v7c0 9-10 8-12 4l-4-7q-.5-3 2-2l2 2Z',
  target:'M12 1v4m0 14v4M1 12h4m14 0h4M3 12a9 9 0 1 0 18 0 9 9 0 1 0-18 0M9 12a3 3 0 1 0 6 0 3 3 0 1 0-6 0',
}
export function icon(key, size=17) {
  return `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[key]}"/></svg>`
}
export function el(parent, tag, text, cls) {
  const node = document.createElement(tag)
  if (text != null) node.textContent = text
  if (cls) node.className = cls
  parent.append(node)
  return node
}
export function action(root, label, onClick, cls='btn', glyph) {
  const b = el(root,'button',label,cls)
  if (glyph) b.insertAdjacentHTML('afterbegin',icon(glyph))
  b.type = 'button'
  b.onclick = onClick
  return b
}
