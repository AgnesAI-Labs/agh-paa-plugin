// Draw in the circular plane. One projection keeps the glass, dial and sweeps aligned.
const outer = 231, inner = 164, depth = 29
const palette = [
  ['var(--sp-cyan)','#0089bc','#cdffff'],
  ['var(--sp-violet)','#6736df','#eee3ff'],
  ['var(--sp-amber)','#d36915','#fff0c7'],
  ['var(--sp-slate)','#345686','#c2d8f9'],
]
let instance = 0
const round = n => Math.round(n * 100) / 100
function point(r, angle, drop=0) {
  const a = angle * Math.PI / 180
  return `${round(r*Math.cos(a))} ${round(r*Math.sin(a)+drop)}`
}
function curve(r, a, b, drop=0) {
  if (Math.abs(b-a) >= 360) {
    const mid = (a+b)/2
    return curve(r,a,mid,drop) + curve(r,mid,b,drop)
  }
  return `A${r} ${r} 0 ${Math.abs(b-a)>180?1:0} ${b>a?1:0} ${point(r,b,drop)}`
}
const arc = (r,a,b,drop=0) => `M${point(r,a,drop)}${curve(r,a,b,drop)}`
const band = (r,s,a,b) => `${arc(r,a,b)}L${point(s,b)}${curve(s,b,a)}Z`

// Combine the fine engravings into paths rather than animating hundreds of elements.
function marks(a,b,step,draw) {
  let d = ''
  for (let i=Math.floor(a/step); i*step>b; --i) d += draw(i*step,i)
  return d
}
const scale = marks(360,0,2,(a,i)=>`M${point(244,a)}L${point(i%15===0?258:i%5===0?252:247,a)}`)
const indices = marks(360,0,30,a=>arc(261,a-1.6,a+1.6))
const dust = marks(360,0,3,(a,i)=>`M${point(252+((i*73)%37),a+Math.sin(i)*4)}h.1`)
const satellites = marks(360,0,15,(a,i)=>`M${point(276+(i*7)%15,a+4)}h.1`)
const sweep = `<g class="agh-sp-sweep">
  <path d="${arc(241,0,28)}${arc(241,180,208)}" stroke="var(--sp-gauge)" stroke-width="1.4" opacity=".44"/>
  <path d="${arc(241,0,6)}${arc(241,180,186)}" stroke="var(--sp-beacon)" stroke-width="2"/>
  <path d="M241 0h.1M-241 0h.1" stroke="#fff" stroke-linecap="round" stroke-width="4"/>
</g>`

function glass(id,[tint,deep,light]) {
  return `<radialGradient id="${id}-face" gradientUnits="userSpaceOnUse" cx="0" cy="0" r="231">
    <stop offset=".71" stop-color="${light}" stop-opacity=".83"/>
    <stop offset=".725" stop-color="${tint}" stop-opacity=".72"/>
    <stop offset=".746" stop-color="${deep}" stop-opacity=".56"/>
    <stop offset=".78" stop-color="${tint}" stop-opacity=".42"/>
    <stop offset=".85" stop-color="${deep}" stop-opacity=".51"/>
    <stop offset=".94" stop-color="${tint}" stop-opacity=".55"/>
    <stop offset=".972" stop-color="${tint}" stop-opacity=".79"/>
    <stop offset=".985" stop-color="${deep}" stop-opacity=".62"/>
    <stop offset="1" stop-color="${light}" stop-opacity=".88"/>
  </radialGradient>
  <linearGradient id="${id}-edge" gradientUnits="userSpaceOnUse" x1="-231" x2="231">
    <stop stop-color="${tint}" stop-opacity=".6"/>
    <stop offset=".07" stop-color="${deep}" stop-opacity=".18"/>
    <stop offset=".23" stop-color="${tint}" stop-opacity=".44"/>
    <stop offset=".36" stop-color="${deep}" stop-opacity=".38"/>
    <stop offset=".59" stop-color="${deep}" stop-opacity=".16"/>
    <stop offset=".75" stop-color="${tint}" stop-opacity=".55"/>
    <stop offset=".81" stop-color="${deep}" stop-opacity=".33"/>
    <stop offset=".95" stop-color="${deep}" stop-opacity=".17"/>
    <stop offset="1" stop-color="${tint}" stop-opacity=".72"/>
  </linearGradient>
  <radialGradient id="${id}-flare">
    <stop stop-color="#fff"/>
    <stop offset=".12" stop-color="${light}" stop-opacity=".83"/>
    <stop offset=".32" stop-color="${tint}" stop-opacity=".46"/>
    <stop offset="1" stop-color="${tint}" stop-opacity="0"/>
  </radialGradient>`
}

function flare(id,r,a,size) {
  return `<g transform="translate(${point(r,a)}) scale(${size})" fill="url(#${id}-flare)" stroke="none">
    <circle r="22"/><ellipse rx="35" ry="2.1"/><ellipse ry="11" rx="1.3"/><circle r="2.1" fill="#fff"/>
  </g>`
}

function wall(id,r,a,b) {
  if (a<=b) return ''
  const d = `${arc(r,a,b)}v${depth}${curve(r,b,a,depth)}Z`
  const flutes = marks(a,b,1.5,t=>`M${point(r,t,3)}v${depth-7}`)
  return `<path d="${d}" fill="var(--sp-wall)" fill-opacity=".9"/>
    <path d="${d}" fill="url(#${id}-edge)" stroke="currentColor" stroke-opacity=".58"/>
    <path d="${flutes}" stroke="currentColor" stroke-width=".6" opacity=".22"/>
    <path d="${arc(r,a,b,4)}${arc(r,a,b,depth-5)}" stroke="currentColor" opacity=".41"/>
    <path d="${arc(r,a,b,depth-2)}" stroke="currentColor" stroke-width="2.5" opacity=".26"/>
    <path d="${arc(r,a,b,depth-9)}" stroke="currentColor" stroke-dasharray="1 4" opacity=".46"/>`
}

function sector(prefix,i,start,end,measured,selected) {
  const id = `${prefix}-${i}`
  const [tint,deep,light] = palette[i]
  const active = measured && selected===i
  const emphasis = !measured ? .72 : selected<0 || active ? 1 : .58
  const gap = start-end===360 ? 0 : Math.min(.95,(start-end)*.09)
  const a = start-gap, b = end+gap
  const at = f => a+(b-a)*f
  const top = band(outer,inner,a,b)
  const cap = t => `<path d="M${point(inner,t)}L${point(outer,t)}v${depth}L${point(inner,t,depth)}Z" fill="${deep}" fill-opacity=".56" stroke="${tint}" stroke-opacity=".73"/>`
  const cuts = marks(a,b,1.5,(t,n)=>`M${point(222,t)}L${point(n%10===0?201:n%5===0?208:216,t)}`)
  const ribs = marks(a,b,7.5,t=>`M${point(173,t)}L${point(222,t)}`)
  const attributes = measured ? `data-sector="${i}" style="pointer-events:visiblePainted;cursor:pointer"` : ''
  // The near half exposes the outside wall; the far half exposes the bore.
  return {
    defs:glass(id,palette[i]),
    glow:`<path d="${arc(198,a,b,10)}" stroke="${tint}" stroke-width="77" opacity="${emphasis*(active?.72:.43)}"/>`,
    caps:gap ? `${Math.cos(a*Math.PI/180)>0?cap(a):''}${Math.cos(b*Math.PI/180)<0?cap(b):''}` : '',
    sides:`<g color="${tint}" opacity="${emphasis}">
      ${wall(id,inner,a,Math.max(b,-180))}
      ${wall(id,inner,Math.min(a,-360),b)}
      ${wall(id,outer,Math.min(a,-180),Math.max(b,-360))}
    </g>`,
    face:`<g class="agh-sp-plate" opacity="${emphasis}" color="${tint}">
      <path d="${top}" fill="var(--sp-face)" fill-opacity=".65"/>
      <path d="${top}" ${attributes} fill="url(#${id}-face)" stroke="${light}" stroke-width="${active?2:1.1}" stroke-opacity="${gap?.91:0}"/>
      <path class="agh-sp-light" d="${top}" fill="${tint}" opacity="${active?.26:0}"/>
      <path d="${top}" fill="url(#${prefix}-reflection)"/>
      <path d="${ribs}" stroke="${light}" stroke-width=".65" opacity=".24"/>
      <path d="${cuts}" stroke="${light}" stroke-width=".95" opacity=".71"/>
      <path d="${arc(224,a,b)}${arc(171,a,b)}" stroke="${light}" stroke-width=".85" opacity=".64"/>
      <path d="${arc(177,a,b)}" stroke="${light}" stroke-dasharray="1 3" opacity=".58"/>
      <path d="${arc(192,a,b)}${arc(195,a,b)}" stroke="currentColor" stroke-width=".8" opacity=".54"/>
      <path d="${arc(outer,a,b)}${arc(inner,a,b)}" stroke="${light}" stroke-width="1.45" opacity=".87"/>
      <path d="${arc(229,at(.09),at(.28))}${arc(166,at(.53),at(.81))}" stroke="#fff" stroke-width="1.65" opacity=".83"/>
      ${measured && a-b>12 ? `<g class="agh-sp-glints">${flare(id,230,at(.19),active?1.32:1)}${flare(id,166,at(.73),.66)}</g>` : ''}
      ${active ? `<path d="${arc(237,a,b)}${arc(158,a,b)}" stroke="currentColor" stroke-width="2"/>` : ''}
    </g>`,
  }
}

export function spectrum(shares, selected, live) {
  const prefix = `agh-sp-${++instance}`
  const measured = shares.length>0
  const plates = []
  let start = -90
  for (let i=0;i<=shares.length;i++) {
    const end = i===shares.length ? -450 : Math.max(-450,start-shares[i]*3.6)
    if (start-end>.001) plates.push(sector(prefix,measured?i:3,start,end,measured,selected))
    start = end
  }
  const layer = key => plates.map(p=>p[key]).join('')
  return `<svg xmlns="http://www.w3.org/2000/svg" aria-hidden="true" width="100%" height="100%" viewBox="0 0 600 540" fill="none" stroke-linejoin="round" style="pointer-events:none">
  <style>
    .agh-sp-plate:hover{opacity:1}
    .agh-sp-plate:hover .agh-sp-light{opacity:.28}
    @media (prefers-reduced-motion:no-preference){
      .agh-sp-plate,.agh-sp-light{transition:opacity .18s ease}
      .agh-sp-beacons{animation:agh-sp-breathe 5s ease-in-out infinite alternate}
      .agh-sp-sweep{transform-box:fill-box;transform-origin:center;animation:agh-sp-orbit 9s linear infinite}
      ${live?'.agh-sp-glints{animation:agh-sp-breathe 2.4s ease-in-out infinite alternate}.agh-sp-plate:nth-child(even) .agh-sp-glints{animation-delay:-2s}':''}
    }
    @keyframes agh-sp-breathe{to{opacity:.52}}
    @keyframes agh-sp-orbit{to{transform:rotate(-360deg)}}
  </style>
  <defs>
    ${layer('defs')}
    <filter id="${prefix}-bloom" x="-22%" y="-22%" width="144%" height="144%" color-interpolation-filters="sRGB"><feGaussianBlur stdDeviation="17"/></filter>
    <linearGradient id="${prefix}-reflection" gradientUnits="userSpaceOnUse" x1="-205" y1="-95" x2="205" y2="95">
      <stop stop-color="#fff" stop-opacity=".02"/><stop offset=".125" stop-color="#fff" stop-opacity=".24"/>
      <stop offset=".155" stop-color="#fff" stop-opacity=".07"/><stop offset=".21" stop-color="#fff" stop-opacity="0"/>
      <stop offset=".36" stop-color="var(--sp-wall)" stop-opacity=".25"/><stop offset=".52" stop-color="#fff" stop-opacity=".06"/>
      <stop offset=".65" stop-color="#fff" stop-opacity=".22"/><stop offset=".672" stop-color="#fff" stop-opacity=".05"/>
      <stop offset=".78" stop-color="var(--sp-wall)" stop-opacity=".26"/><stop offset=".98" stop-color="#fff" stop-opacity=".15"/>
    </linearGradient>
    <radialGradient id="${prefix}-well">
      <stop offset=".58" stop-color="var(--sp-well)" stop-opacity=".96"/>
      <stop offset=".86" stop-color="var(--sp-well-mid)" stop-opacity=".87"/>
      <stop offset="1" stop-color="var(--sp-well-edge)" stop-opacity=".67"/>
    </radialGradient>
  </defs>
  <g transform="translate(300 255) scale(1 ${190/outer})">
    <g stroke="var(--sp-dust)">
      <circle r="269" opacity=".19"/>
      <circle r="243" cy="${depth+10}" opacity=".19"/>
      <circle r="234" cy="${depth+10}" stroke-dasharray="2 5" opacity=".32"/>
      <path d="${dust}" stroke-width="1.6" stroke-linecap="round" opacity=".44"/>
      <path d="${satellites}" stroke-width="2.2" stroke-linecap="round" opacity=".48"/>
    </g>
    <g filter="url(#${prefix}-bloom)">${layer('glow')}</g>
    <circle r="${inner}" cy="${depth}" fill="url(#${prefix}-well)"/>
    <g stroke="var(--sp-gauge)" transform="translate(0 ${depth})">
      <circle r="155" opacity=".34"/><circle r="150" stroke-dasharray="1 4.9" stroke-width="2.7" opacity=".38"/>
      <path d="${arc(142,-66,-114)}${arc(142,14,-14)}${arc(142,194,166)}" stroke-width="1.3" opacity=".35"/>
    </g>
    ${layer('caps')}${layer('sides')}${layer('face')}
    <g stroke="var(--sp-scale)">
      <circle r="240" opacity=".31"/>
      <path d="${scale}" opacity=".53"/>
      <path d="${indices}" stroke-width="2.2" opacity=".64"/>
      <path d="${arc(261,-113,-146)}${arc(261,-190,-212)}${arc(261,76,41)}${arc(261,-8,-48)}" opacity=".41"/>
      <path class="agh-sp-beacons" d="${marks(360,0,60,a=>`M${point(269,a+12)}h.1`)}" stroke="var(--sp-beacon)" stroke-width="3.4" stroke-linecap="round"/>
    </g>
    ${live ? sweep : ''}
  </g>
</svg>`
}
