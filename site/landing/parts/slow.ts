/** The dots of web/src/traces: an hour of traces, one square each. Box some, and what they share is counted against the others of the same moments. */
import { one, say } from '../lib/dom.ts'
import { icon, noise } from '../lib/draw.ts'
import { read } from '../lib/read.ts'

type Request = { minute: number; ms: number; fields: Record<string, string> }
const ROUTES = [['GET /v1/products/:id', 0.36, 74], ['GET /v1/search', 0.22, 190], ['GET /v1/cart', 0.17, 96], ['GET /v1/orders/:id', 0.12, 88], ['POST /v1/orders/:id/checkout', 0.13, 360]] as const
const SLOWEST = { 'GET /v1/products/:id': 'select from product', 'GET /v1/search': 'select from product_index', 'GET /v1/cart': 'select from cart_line', 'GET /v1/orders/:id': 'select from order', 'POST /v1/orders/:id/checkout': 'POST api.paynest.example' } as const
const FROM = 13 * 60 + 43, LONG = 60, RELEASED = 7

/** Release 1ed5c2dc makes the cart ask for each price on its own. Everything else is an ordinary hour. */
const REQUESTS: readonly Request[] = Array.from({ length: 1500 }, (_, i) => {
  const minute = noise(i, 1) * LONG, pick = noise(i, 2)
  let sum = 0
  const [route, , usual] = ROUTES.find(([, part]) => (sum += part) > pick) ?? ROUTES[0]
  const after = minute > RELEASED, many = after && route === 'GET /v1/cart' && noise(i, 3) < 0.86
  const spread = Math.exp((noise(i, 4) + noise(i, 5) + noise(i, 6) - 1.5) * 1.7)
  return {
    minute,
    ms: many ? 1700 * Math.exp((noise(i, 4) + noise(i, 5) - 1) * 0.75) : noise(i, 7) > 0.985 ? 900 * spread : usual * spread,
    fields: { Slowest: many ? 'select from price' : SLOWEST[route], Route: route, Release: after && noise(i, 8) > 0.12 ? '1ed5c2dc' : '287f5d61', Service: 'shop-api', Customer: noise(i, 10) > 0.7 ? 'company' : 'person' },
  }
})
type Range = { from: number; to: number; low: number; high: number }
const LOW = 10, HIGH = 10_000
const START: Range = { from: 1.5, to: 31, low: 900, high: 4200 }

const clock = (minute: number) => `${Math.floor((FROM + minute) / 60)}:${String(Math.floor(FROM + minute) % 60).padStart(2, '0')}`
const spoken = (ms: number) => (ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms)} ms`)
const inRange = ({ minute, ms }: Request, { from, to, low, high }: Range) => minute >= from && minute <= to && ms >= low && ms <= high

function shared(range: Range) {
  const boxed = REQUESTS.filter((each) => inRange(each, range)), others = REQUESTS.filter(({ minute, ms }) => minute >= range.from && minute <= range.to && (ms < range.low || ms > range.high))
  const part = (group: readonly Request[], field: string, value: string) => (group.length ? group.filter((each) => each.fields[field] === value).length / group.length : 0)
  const best = Object.keys(REQUESTS[0]!.fields).map((field) => {
    const values = [...new Set(boxed.map((each) => each.fields[field]!))].map((value) => ({ field, value, here: part(boxed, field, value), there: part(others, field, value) }))
    return values.toSorted((a, b) => b.here - b.there - (a.here - a.there))[0]
  }).filter((each) => each !== undefined).toSorted((a, b) => b.here - b.there - (a.here - a.there))
  return { boxed, rows: best.filter(({ here, there }) => here - there > 0.12).slice(0, 4) }
}
const percent = (part: number) => `${Math.round(part * 100)}%`
const result = (range: Range) => {
  const { boxed, rows } = shared(range), middle = boxed.map(({ ms }) => ms).toSorted((a, b) => a - b)[Math.floor(boxed.length / 2)]
  if (!boxed.length) return '<p class="none">No trace in the box</p>'
  return `<p class="figure"><b>${read(spoken(middle!))}</b><span>p50 of ${boxed.length} traces</span><i>${clock(range.from)} to ${clock(range.to)}</i></p>
<div class="heads"><span>Set apart by</span><span>In the box</span><span>Others</span></div>
${rows.length ? `<ol class="shared">${rows.map(({ field, value, here, there }) => `<li><span>${field}</span><b>${read(value, field === 'Release' ? 'release' : undefined)}</b><em>${percent(here)}</em><em>${percent(there)}</em><i style="--here:${percent(here)};--there:${percent(there)}"></i></li>`).join('')}</ol>` : '<p class="none">Nothing sets them apart</p>'}`
}

export const slow = () => `
<div class="blk c8" id="slow"><header>${icon('traces')}<b>Traces</b><small>1 h</small></header>
  <div class="field"><canvas aria-hidden="true"></canvas>
    <div class="axis" aria-hidden="true">${['10 s', '1 s', '100 ms', '10 ms'].map((each, i) => `<span style="top:${(i / 3) * 100}%">${each}</span>`).join('')}</div>
    <div class="times" aria-hidden="true">${[10, 20, 30, 40, 50].map((minute) => `<span style="left:${(minute / LONG) * 100}%">${clock(minute)}</span>`).join('')}</div>
    <button class="box" type="button" aria-label="The box. Arrow keys move it, Shift and arrow keys size it."></button>
  </div></div>
<div class="blk c4" id="shared"><header>${icon('find')}<b>In the box</b></header><div class="found-in">${result(START)}</div></div>`

export function startSlow() {
  const field = one('#slow .field'), canvas = one<HTMLCanvasElement>('canvas', field), box = one<HTMLButtonElement>('.box', field), out = one('#shared .found-in')
  const PAD = { top: 18, bottom: 34 }
  let range = START, width = 0, height = 0
  const x = (minute: number) => (minute / LONG) * width, y = (ms: number) => PAD.top + (1 - Math.log(ms / LOW) / Math.log(HIGH / LOW)) * (height - PAD.top - PAD.bottom)
  const minuteAt = (at: number) => Math.min(LONG, Math.max(0, (at / width) * LONG))
  const msAt = (at: number) => LOW * (HIGH / LOW) ** (1 - Math.min(1, Math.max(0, (at - PAD.top) / (height - PAD.top - PAD.bottom))))

  function draw() {
    const pen = canvas.getContext('2d')!, density = Math.min(devicePixelRatio || 1, 2), style = getComputedStyle(canvas)
    width = field.clientWidth
    height = field.clientHeight
    if (canvas.width !== width * density || canvas.height !== height * density) Object.assign(canvas, { width: width * density, height: height * density })
    pen.setTransform(density, 0, 0, density, 0, 0)
    pen.clearRect(0, 0, width, height)
    pen.fillStyle = style.getPropertyValue('--rule')
    for (const ms of [10, 100, 1000, 10_000]) pen.fillRect(0, Math.round(y(ms)), width, 1)
    const side = width < 500 ? 3 : 4
    for (const each of REQUESTS) {
      pen.fillStyle = style.getPropertyValue(inRange(each, range) ? '--dot-in' : '--dot')
      pen.fillRect(Math.round(x(each.minute)), Math.round(y(Math.min(HIGH, Math.max(LOW, each.ms)))) - 2, side, side)
    }
    Object.assign(box.style, { left: `${x(range.from)}px`, width: `${x(range.to) - x(range.from)}px`, top: `${y(range.high)}px`, height: `${y(range.low) - y(range.high)}px` })
  }
  function choose(next: Range, done = true) {
    range = next
    draw()
    out.innerHTML = result(range)
    if (done) say(one('.figure', out)?.textContent ?? '')
  }

  let held: { x: number; y: number } | null = null
  const at = (event: PointerEvent) => {
    const rect = field.getBoundingClientRect()
    return { x: event.clientX - rect.left, y: event.clientY - rect.top }
  }
  const between = (a: { x: number; y: number }, b: { x: number; y: number }): Range => ({ from: minuteAt(Math.min(a.x, b.x)), to: minuteAt(Math.max(a.x, b.x)), high: msAt(Math.min(a.y, b.y)), low: msAt(Math.max(a.y, b.y)) })
  field.addEventListener('pointerdown', (event) => {
    held = at(event)
    if (event.pointerType === 'mouse') event.preventDefault()
  })
  field.addEventListener('pointermove', (event) => {
    if (!held) return
    const now = at(event)
    if (Math.abs(now.x - held.x) < 6 && Math.abs(now.y - held.y) < 6) return
    if (!field.hasPointerCapture(event.pointerId)) field.setPointerCapture(event.pointerId)
    choose(between(held, now), false)
  })
  const drop = () => {
    if (held) say(one('.figure', out)?.textContent ?? '')
    held = null
  }
  field.addEventListener('pointerup', drop)
  field.addEventListener('pointercancel', drop)
  box.addEventListener('keydown', (event) => {
    const [across, up] = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] } as Record<string, [number, number]>)[event.key] ?? [0, 0]
    if (!across && !up) return
    event.preventDefault()
    const by = 1.12 ** up, { from, to, low, high } = range
    const next = event.shiftKey ? { from, to: Math.min(LONG, Math.max(from + 1, to + across)), low, high: Math.min(HIGH, Math.max(low * 1.2, high * by)) } : { from: from + across, to: to + across, low: low * by, high: high * by }
    if (next.from >= 0 && next.to <= LONG && next.low >= LOW && next.high <= HIGH) choose(next)
  })
  new ResizeObserver(draw).observe(field)
  new MutationObserver(draw).observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
}
