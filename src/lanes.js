// The x-coordinate encodes throughput only. Motion indicates the current trial, not parallel jobs.
const repeat = (count, draw) => Array.from({length:count},(_,i)=>draw(i)).join('')
export const hues = ['var(--tint-0)', 'var(--tint-1)', 'var(--tint-2)', 'var(--tint-3)']
export function fan(index, active, measured) {
  const to = 89 + 112*index
  const from = 224 + 19*index
  const curve = (d) => `M228 ${from+d*.42} C338 ${from+4*d} 335 ${to-2*d} 449 ${to+d*.86}`
  const tint = hues[index]
  return `<g stroke="${tint}" opacity="${active?1:measured?.85:.42}" fill="none">
    <path d="${curve(0)}" opacity=".055" stroke-width="18"/>
    ${repeat(11,i=>`<path d="${curve(i-5)}" opacity="${i===5?.75:.3}" stroke-width="${i===5?1.2:.75}"/>`)}
    ${active||measured?repeat(active?8:3,i=>`<path class="bit${active?' rapid':''}" style="animation-delay:-${i*.76}s" d="${curve(i*3%9-4)}" stroke-width="1.8" stroke-linecap="round" stroke="#e8ffff"/>`):''}
    <circle cx="449" cy="${to}" r="6" fill="var(--canvas)" stroke-width="1.4"/><circle cx="449" cy="${to}" r="2.5" fill="${tint}"/>
  </g>`
}
export function channel(index,ratio,active,best) {
  const id = `paa-lane-${index}`, tint = hues[index], length = ratio * 646
  return `<svg class="channel" aria-hidden="true" viewBox="0 0 646 50" preserveAspectRatio="none" fill="none">
    <defs>
      <linearGradient id="${id}-fog"><stop stop-color="${tint}" stop-opacity=".07"/><stop offset=".82" stop-color="${tint}" stop-opacity=".27"/><stop offset="1" stop-color="${tint}" stop-opacity=".62"/></linearGradient>
      <linearGradient id="${id}-face" x2="0" y2="1"><stop stop-color="#fff" stop-opacity=".88"/><stop offset=".09" stop-color="${tint}" stop-opacity=".92"/><stop offset=".5" stop-color="${tint}" stop-opacity=".28"/><stop offset="1" stop-color="${tint}" stop-opacity=".77"/></linearGradient>
      <radialGradient id="${id}-light"><stop stop-color="white"/><stop offset=".14" stop-color="${tint}" stop-opacity=".76"/><stop offset="1" stop-color="${tint}" stop-opacity="0"/></radialGradient>
      <pattern id="${id}-packets" width="17" height="50" patternUnits="userSpaceOnUse">
        <path d="M2 18h12v14H2z" fill="url(#${id}-face)" stroke="${tint}" stroke-width=".7"/>
        <path d="M2 18l3-4h12l-3 4z" fill="${tint}" opacity=".9"/><path d="M14 18l3-4v14l-3 4Z" fill="${tint}" opacity=".46"/>
        <path d="M4 20v9M7 22h5" stroke="#fff" opacity=".32"/>
      </pattern>
    </defs>
    <path d="M0 12H646V37H0Z" stroke="${tint}" stroke-opacity=".25" fill="${tint}" fill-opacity=".045"/>
    <path d="M0 25H646" stroke="${tint}" stroke-opacity=".32" stroke-dasharray="2 5"/>
    ${length?`<g opacity="${best?1:.82}"><rect y="12" width="${length}" height="25" fill="url(#${id}-fog)"/>
      <rect y="0" width="${length}" height="50" fill="url(#${id}-packets)"/>
      <path d="M0 12H${length}M0 37H${length}" stroke="${tint}" stroke-opacity=".8"/>
      <ellipse cx="${length}" cy="24.5" rx="${best?47:29}" ry="25" fill="url(#${id}-light)"/>
      <path d="M${length} 9v31" stroke="#edffff" stroke-width="2"/>
      <path d="M0 12H${length}M0 37H${length}" class="bit" stroke="white"/>
    </g>`:active?`<g class="sampling">${repeat(7,i=>`<path d="M0 ${16+3*i}H646" class="bit rapid" stroke="${tint}" style="animation-delay:-${i*.2}s"/>`)}<ellipse rx="54" ry="23" cy="25" fill="url(#${id}-light)" class="probe"/></g>`:''}
  </svg>`
}

const box = `<path d="M7 18 28 7l21 11v23L28 52 7 41Z M7 18l21 11 21-11M28 29v23"/><path d="M7 29l21 11 21-11M7 36l21 11 21-11M17 13l21 11v22M39 13 18 24v22" opacity=".5"/>`
const chip = `<rect x="10" y="10" width="36" height="36" rx="6"/><rect x="17" y="17" width="22" height="22" rx="2"/>${repeat(5,i=>`<path d="M${16+i*6} 4v6m0 36v6M4 ${16+i*6}h6m36 0h6"/>`)}<path d="M22 23h12m-12 5h7m-7 5h12"/>`
const requests = repeat(3,i=>`<g transform="translate(0 ${-11*i})"><path d="M9 35v8a19 7 0 0 0 38 0v-8"/><ellipse cx="28" cy="35" rx="19" ry="7"/><circle fill="currentColor" cx="39" cy="43" r="1"/></g>`)
const sliders = repeat(3,i=>`<g transform="translate(${i*4} ${-i*5})"><path d="M5 24 41 13v24L5 49z" fill-opacity=".13"/></g>`)+`<path d="M13 29 35 22M13 38 35 31"/><circle cx="26" cy="25" r="3" fill="currentColor"/><circle cx="20" cy="36" r="3" fill="currentColor"/>`
export const glyphs = [box,chip,requests,sliders].map(content=>`<svg class="etched" viewBox="0 0 56 56" aria-hidden="true" stroke-linejoin="round" stroke-linecap="round" fill="currentColor" fill-opacity=".08" stroke="currentColor" stroke-width="1.45">${content}</svg>`)
