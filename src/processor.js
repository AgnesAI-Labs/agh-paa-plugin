const repeat = (count, draw) => Array.from({length:count}, (_, i) => draw(i)).join('')
const around = draw => repeat(4, i => `<g transform="rotate(${90*i})">${draw(i)}</g>`)
let instance = 0

// Local chip coordinates project onto the same two axes on every deck.
const plane = 'matrix(1 .525 -1 .525 0 0)'
function deck(id, y, radius, depth, finish, surface) {
  const x = radius*2-4, h = x*.525
  const outline = `M-${x} -2.1 -4 -${h}H4L${x} -2.1v4.2L4 ${h}H-4L-${x} 2.1Z`
  const lip = `M-${x} 2.1 -4 ${h}H4L${x} 2.1`
  const skirt = `${lip}v${depth}L4 ${h+depth}H-4L-${x} ${2.1+depth}Z`
  return `<g transform="translate(170 ${y})">
    <path d="${skirt}" fill="url(#${id}-wall)" stroke="#3ca3ff" stroke-width=".8"/>
    <path d="${lip}" transform="translate(0 ${depth-1.8})" stroke="#42dbff" stroke-opacity=".6" stroke-width=".65"/>
    ${repeat(2,i=>`<g transform="scale(${i?-1:1} 1)">
      <path d="M4 ${h} ${x} 2.1v${depth}L4 ${h+depth}Z" fill="${i?'#53efff':'#0c155a'}" opacity=".17"/>
      <g transform="matrix(1 -.525 0 1 4 ${h})">
        <rect x="3" y="1.6" width="${x-10}" height="${depth-3.5}" fill="url(#${id}-pins)" opacity="${finish==='cap'?'.42':'.9'}"/>
        <path d="M7 1h19m${x-51} 0h12" stroke="#f0ffff" stroke-width="1.1"/>
      </g>
      <path d="M4 ${h}v${depth}M${x} 2.1v${depth}" stroke="#9cfbff" stroke-width=".8"/>
    </g>`)}
    <path d="M-4 ${h}h8v${depth}h-8Z" fill="#96faff" opacity=".42"/>
    <path d="${outline}" fill="url(#${id}-${finish})" stroke="#8ceaff" stroke-width="1.2"/>
    <g transform="${plane}">${surface}</g>
    <path d="${lip}" stroke="#23eeff" stroke-width="3" filter="url(#${id}-bloom)" opacity=".76"/>
    <path d="${lip}" stroke="url(#${id}-edge)" stroke-width="1.25"/>
    <path class="ocp-current" d="${lip}" stroke="#fff" stroke-width="1.5" stroke-dasharray="8 58 2 24"/>
    <use href="#${id}-spark" y="${h}"/>
  </g>`
}

// Backlit columns run between the working surfaces, inside the outer pin rows.
function bridge(id, bottom, span, height) {
  return `<g transform="translate(170 ${bottom})">${repeat(2,side=>`
    <g transform="matrix(${side?-1:1} -.525 0 1 0 ${span*.525})">
      <rect y="-${height}" width="${span}" height="${height}" fill="url(#${id}-shaft)"/>
      <path d="M0 0H${span}" stroke="#58f6ff" stroke-width=".8" opacity=".6"/>
      <path d="${repeat(Math.floor(span/4),i=>`M${i*4+1} 0v-${height}`)}" stroke="#69dfff" stroke-width=".7" opacity=".5"/>
      ${repeat(5,i=>`<path d="M${i*20+6} 0v-${height}" stroke="#a4ffff" stroke-width="1.4" stroke-dasharray="3 20" class="ocp-current" style="animation-delay:-${i*.36}s"/>`)}
    </g>`)}
  </g>`
}

function ground(id) {
  return `<ellipse cx="170" cy="173" rx="167" ry="146" fill="url(#${id}-aura)" opacity=".45"/>
    <g transform="translate(170 247) scale(1 .335)">
      <circle r="146" fill="url(#${id}-aura)"/>
      <g stroke="#349fff">
        <circle r="139" stroke-width=".85" opacity=".32"/>
        <circle r="132" stroke-dasharray="1 5.48" stroke-width="3" opacity=".42"/>
        <circle r="124" opacity=".57"/>
        <circle r="103" opacity=".36"/>
      </g>
      <circle r="124" stroke="#52ddff" stroke-width="2" stroke-dasharray="68 24 6 95 29 168" opacity=".75"/>
      <circle class="ocp-current" r="139" stroke="#94faff" stroke-width="1.8" stroke-dasharray="12 80" opacity=".64"/>
    </g>
    <g transform="translate(170 211)"><g transform="${plane}">${around(()=>`<use href="#${id}-fan"/>`)}</g></g>`
}

function carrier(id) {
  return `<rect x="-63" y="-63" width="126" height="126" rx="3" fill="url(#${id}-grid)" stroke="#45ceff" stroke-width=".7"/>
    ${around(()=>`<use href="#${id}-board"/>`)}
    <rect x="-49" y="-49" width="98" height="98" rx="2.5" fill="#092467" fill-opacity=".65" stroke="#75cfff"/>`
}

function matrix(id) {
  return `<rect x="-57" y="-57" width="114" height="114" rx="2" fill="#061e52" stroke="#55b3ff"/>
    ${repeat(7,row=>`<g transform="translate(-55 ${row*16-55})">${repeat(7,col=>`<use href="#${id}-core" x="${col*16}" opacity="${[.62,.96,.78,.48,.85][(row*3+col*2+row*col)%5]}"/>`)}</g>`)}
    ${around(()=>`<path d="M-52 58h21m4 0h2m52 0h16" stroke="#93faff" stroke-width="1.1"/>`)} `
}

function crown(id) {
  return `<rect x="-47" y="-47" width="94" height="94" rx="3" fill="url(#${id}-grid)" stroke="#95faff" stroke-width=".7"/>
    <rect x="-43" y="-43" width="86" height="86" rx="4" fill="url(#${id}-glass)" stroke="#22caff" stroke-width="1.6"/>
    ${around(()=>`<g stroke="#9ffaff">
      <path d="M-38 -22v-13l3-3h14M-35 -28v-4l3-3h4" stroke-width="1.2"/>
      <path d="M-29 -45H29" stroke-width="2.3" stroke-dasharray=".9 2.3"/>
      <path d="M-14 -38h24m-25 3h2m2 0h2m2 0h13" stroke-width=".65" opacity=".8"/>
      <circle cx="-41" cy="-41" r="1.1" fill="#fff"/>
    </g>`)}
    <path d="M-40 -22v-15l3-3h74l3 3v8L-40 8Z" fill="#bcffff" opacity=".09"/>
    <g clip-path="url(#${id}-window)"><rect class="ocp-scan" x="-64" y="-17" width="128" height="18" fill="url(#${id}-scan)"/></g>
    <g stroke-linejoin="round" stroke-width="5.4">
      <use href="#${id}-letters" y="2.2" stroke="#0048ad"/>
      <use href="#${id}-letters" stroke="#54ffff" filter="url(#${id}-bloom)"/>
      <use href="#${id}-letters" stroke="#fff"/>
    </g>`
}

function optics(id) {
  return `<radialGradient id="${id}-aura">
      <stop stop-color="#14e7ff" stop-opacity=".86"/><stop offset=".45" stop-color="#098bff" stop-opacity=".46"/><stop offset="1" stop-color="#0651fd" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="${id}-shine">
      <stop stop-color="#fff"/><stop offset=".13" stop-color="#90ffff" stop-opacity=".9"/><stop offset=".46" stop-color="#2beaff" stop-opacity=".36"/><stop offset="1" stop-color="#00caff" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="${id}-base" x2=".4" y2="1">
      <stop stop-color="#108fd4" stop-opacity=".76"/><stop offset=".5" stop-color="#081d51" stop-opacity=".96"/><stop offset="1" stop-color="#144bb1" stop-opacity=".88"/>
    </linearGradient>
    <linearGradient id="${id}-silicon" x2=".84" y2="1">
      <stop stop-color="#56faff"/><stop offset=".34" stop-color="#06397b"/><stop offset=".77" stop-color="#1262e0"/><stop offset="1" stop-color="#3de3ff"/>
    </linearGradient>
    <linearGradient id="${id}-cap" x2=".48" y2="1">
      <stop stop-color="#b5ffff"/><stop offset=".27" stop-color="#32e2ff"/><stop offset=".61" stop-color="#086bdf"/><stop offset="1" stop-color="#52efff"/>
    </linearGradient>
    <linearGradient id="${id}-glass" x1=".05" y1=".92" x2=".86" y2="0">
      <stop stop-color="#19c6ff"/><stop offset=".26" stop-color="#0570cf"/><stop offset=".6" stop-color="#064cb6"/><stop offset=".89" stop-color="#0880df"/><stop offset="1" stop-color="#22dbff"/>
    </linearGradient>
    <linearGradient id="${id}-wall">
      <stop stop-color="#65faff"/><stop offset=".04" stop-color="#236ef1"/><stop offset=".17" stop-color="#075bcd"/><stop offset=".3" stop-color="#19bcff"/><stop offset=".43" stop-color="#0b54c7"/><stop offset=".5" stop-color="#65faff"/><stop offset=".54" stop-color="#1669db"/><stop offset=".72" stop-color="#09225c"/><stop offset=".94" stop-color="#084a9b"/><stop offset="1" stop-color="#43deff"/>
    </linearGradient>
    <linearGradient id="${id}-edge">
      <stop stop-color="#fff"/><stop offset=".22" stop-color="#61feff"/><stop offset=".5" stop-color="#fff"/><stop offset=".78" stop-color="#50c6ff"/><stop offset="1" stop-color="#bbffff"/>
    </linearGradient>
    <linearGradient id="${id}-shaft">
      <stop stop-color="#48fbff" stop-opacity=".62"/><stop offset=".07" stop-color="#229bff" stop-opacity=".38"/><stop offset=".49" stop-color="#1444b1" stop-opacity=".26"/><stop offset=".76" stop-color="#33dcff" stop-opacity=".45"/><stop offset="1" stop-color="#15b1ff" stop-opacity=".18"/>
    </linearGradient>
    <linearGradient id="${id}-scan" x2="0" y2="1">
      <stop stop-color="#5bffff" stop-opacity="0"/><stop offset=".92" stop-color="#5bffff" stop-opacity=".4"/><stop offset="1" stop-color="#fff"/>
    </linearGradient>
    <filter id="${id}-bloom" x="-40%" y="-60%" width="180%" height="220%"><feGaussianBlur stdDeviation="3.2"/></filter>
    <clipPath id="${id}-window"><rect x="-42" y="-42" width="84" height="84" rx="3"/></clipPath>
    <g id="${id}-spark" class="ocp-glint">
      <circle r="13" fill="url(#${id}-shine)"/><ellipse rx="16" ry="1.3" fill="url(#${id}-shine)"/><circle r="1.55" fill="#fff"/>
    </g>`
}

function etchings(id) {
  return `<pattern id="${id}-pins" width="20" height="10" patternUnits="userSpaceOnUse">
      <path d="M1 0v10M5 0v10M9 0v10M13 0v10" stroke="#91efff" stroke-width="1.9"/>
      <path d="M2 0v10M6 0v10M10 0v10M14 0v10" stroke="#0455b8" stroke-width=".85"/>
    </pattern>
    <pattern id="${id}-grid" width="6" height="6" patternUnits="userSpaceOnUse">
      <path d="M0 6V0H6" stroke="#a0f9ff" stroke-width=".8" opacity=".52"/><circle cx=".7" cy=".7" r=".6" fill="#94faff"/>
    </pattern>
    <g id="${id}-core">
      <rect width="14" height="14" rx="1.2" stroke="#6aeaff" stroke-width=".7" fill="#1050b1"/>
      <path d="M2 3h10M2 6.5h10M2 10h10" stroke="#4adeff" stroke-dasharray="2.7 .95" stroke-width="2.3"/>
      <path d="M2 12.5h4m1 0h1" stroke="#e2ffff"/>
    </g>
    <g id="${id}-board">
      ${repeat(19,i=>{
        const x = (i-9)*6, s = Math.sign(x)*3, end = 60-i%3
        return `<path d="M${x-s} 36v${13-i%3}l${s} 3V${end}" stroke="${i%3?'#369fff':'#99ffff'}" stroke-width=".92"/><circle cx="${x}" cy="${end}" r="1.37" fill="#94edff"/>`
      })}
      <circle cx="-58" cy="58" r="2.8" stroke="#b0faff" stroke-width=".9"/><circle cx="-58" cy="58" r="1.35" fill="#ebffff"/>
    </g>
    <g id="${id}-fan">
      ${repeat(15,i=>{
        const x = (i-7)*7, bend = Math.sign(x)*(4+Math.abs(i-7)), end = [79,86,82,89,84][i%5]
        const trace = `M${x} 55V${66+i%3}l${bend} ${Math.abs(bend)}V${end}`
        return `<path d="${trace}" stroke="#2fa3ff" stroke-width=".9" opacity=".56"/>
          ${i%3===1?`<path class="ocp-current" d="${trace}" stroke="#6effff" stroke-width="1.3" stroke-dasharray="4 19"/>`:''}
          <circle cx="${x+bend}" cy="${end}" r="${i%3?1.12:1.7}" fill="${i%3?'#499dff':'#87fbff'}"/>`
      })}
    </g>
    <path id="${id}-letters" d="M-17 -6v-2q0-5-5-5h-7q-5 0-5 5V8q0 5 5 5h7q5 0 5-5V2h-9 M-8 15V-13H3q6 0 6 6v3q0 6-6 6H-8 M17 -15V6q0 7 7 7h3q7 0 7-7V-15"/>`
}

function atmosphere(id) {
  return repeat(2,side=>`<g transform="translate(170 0) scale(${side?-1:1} 1)">
    ${repeat(19,i=>{
      const x = (i*39+17*side)%141, y = 34+x*.52+(i*17+13*side)%63
      return `<g class="ocp-mote" style="animation-delay:-${i*.37+side}s" opacity="${i%3?'.8':'.54'}">
        ${i%4===1?`<path d="M${x} ${y}v${18+i}" stroke="#53eeff" stroke-width=".65" opacity=".35"/><circle cx="${x}" cy="${y}" r="6" fill="url(#${id}-shine)"/>`:''}
        <circle cx="${x}" cy="${y}" r="${i%4===1?1.16:.74}" fill="#9afaff"/>
      </g>`
    })}
  </g>`)
}

export function processor(live) {
  const id = `ocp${++instance}`
  return `<svg xmlns="http://www.w3.org/2000/svg" aria-hidden="true" width="100%" height="100%" viewBox="0 0 340 340" class="ocp-gpu${live?' ocp-live':''}" fill="none" stroke-linejoin="round">
    <style>
      .ocp-gpu .ocp-scan {opacity:0}
      @media (prefers-reduced-motion:no-preference) {
        .ocp-gpu .ocp-glint {animation:ocp-breathe 4.8s ease-in-out infinite alternate}
        .ocp-live .ocp-glint {animation-duration:1.4s}
        .ocp-live .ocp-scan {opacity:.78;animation:ocp-sweep 3.2s linear infinite}
        .ocp-live .ocp-current {animation:ocp-travel 3.6s linear infinite}
        .ocp-live .ocp-mote {animation:ocp-rise 4.8s ease-out infinite}
      }
      @keyframes ocp-breathe {from {opacity:.58} to {opacity:1}}
      @keyframes ocp-sweep {from {transform:translateY(-45px)} 75%,to {transform:translateY(62px)}}
      @keyframes ocp-travel {to {stroke-dashoffset:-92}}
      @keyframes ocp-rise {0% {transform:translateY(14px);opacity:0} 38% {opacity:1} 100% {transform:translateY(-18px);opacity:0}}
    </style>
    <defs>${optics(id)}${etchings(id)}</defs>
    ${ground(id)}${atmosphere(id)}
    ${deck(id,196,66,10,'base',carrier(id))}
    ${bridge(id,196,98,39)}
    ${deck(id,150,60,8,'silicon',matrix(id))}
    ${bridge(id,150,86,32)}
    ${deck(id,106,50,13,'cap',crown(id))}
    <use href="#${id}-spark" x="74" y="106"/><use href="#${id}-spark" x="266" y="108"/>
    <use href="#${id}-spark" x="286" y="152"/><use href="#${id}-spark" x="42" y="198"/>
  </svg>`
}
