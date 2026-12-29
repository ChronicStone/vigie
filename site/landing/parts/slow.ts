/** Every request of an hour as a square, and a line to draw through them. The shares are counted from the squares, wherever the line is. */
import { all, one, say, still, whenSeen } from '../lib/dom.ts'
import { noise } from '../lib/draw.ts'
import { more } from '../lib/kit.ts'
import { amount, read } from '../lib/read.ts'

const SLOW = 43, OTHERS = 829, LIMIT = 150, LEAST = 12, MOST = 1400
/** The hour shown, and how long its fastest and its slowest request took. The scale is a logarithm. */
const FLOOR = 6, TOP = 3000, HOURS = ['13:45', '14:00', '14:15', '14:30'], TICKS = [[10, '10 ms'], [100, '100 ms'], [1000, '1 s']] as const
const upTo = (ms: number) => Math.log(ms / FLOOR) / Math.log(TOP / FLOOR)

const FIELDS = [
  { key: 'big', html: '<span data-ink="log-field">cart.items</span> <span data-ink="log-quiet">&gt;=</span> <span data-ink="log-number">40</span>', slow: 40, others: 33 },
  { key: 'cart', html: '<span data-ink="log-field">route.name</span> cart', slow: 35, others: 100 },
  { key: 'hotel', html: '<span data-ink="log-field">customer.kind</span> hotel', slow: 25, others: 174 },
] as const
type Key = (typeof FIELDS)[number]['key']
const CART = 'GET /v1/cart', ROUTES = ['GET /v1/products', 'GET /v1/products/:id', 'POST /v1/orders', 'GET /v1/search', 'POST /v1/sessions']

type Request = { at: number; ms: number; route: number; items: number } & Record<Key, boolean>
/** `many` of `of`, spread by chance, always the same ones. */
const some = (many: number, of: number, seed: number) => new Set(Array.from({ length: of }, (_, i) => i).sort((a, b) => noise(a, seed) - noise(b, seed)).slice(0, many))
/** The first one is the click that the next section opens. */
export function requests(): Request[] {
  const group = (many: number, seed: number, side: 'slow' | 'others', msOf: (i: number, big: boolean) => number) => {
    const [big, cart, hotel] = FIELDS.map((field, k) => some(field[side], many, seed + 20 + k)) as [Set<number>, Set<number>, Set<number>]
    return Array.from({ length: many }, (_, i): Request => ({ at: noise(i, seed), ms: msOf(i, big.has(i)), big: big.has(i), cart: cart.has(i), hotel: hotel.has(i), route: cart.has(i) ? 0 : 1 + Math.floor(noise(i, seed + 9) * ROUTES.length), items: big.has(i) ? 40 + Math.floor(noise(i, seed + 7) * 60) : Math.floor(noise(i, seed + 7) * 24) }))
  }
  const list = [...group(SLOW, 1, 'slow', (i) => LIMIT + 6 + 2100 * noise(i, 2) ** 2.4), ...group(OTHERS, 4, 'others', (i, big) => (big ? 60 + 86 * noise(i, 5) : 8 + 138 * noise(i, 6) ** 2.1))]
  const click = list.findIndex((it) => it.big && it.cart && it.hotel)
  Object.assign(list[click]!, { at: 0.45, ms: 189, items: 52 })
  return [list[click]!, ...list.filter((_, i) => i !== click)]
}

const percent = (part: number) => `${Math.round(part * 100)}%`
const CELLS = 24
const row = ({ key, html, slow, others }: (typeof FIELDS)[number], i: number) => `<button type="button" data-share="${key}" aria-pressed="${!i}"><code>${html}</code><span class="gauge" aria-hidden="true" style="--others:${percent(others / OTHERS)}">${Array.from({ length: CELLS }, (_, k) => `<i${k < Math.round((slow / SLOW) * CELLS) ? ' class="on"' : ''}></i>`).join('')}</span><b>${percent(slow / SLOW)}</b><em>${percent(others / OTHERS)}</em></button>`

export const slow = () => `<section id="slow"><div class="wrap"><div class="text"><h2>Compare fast and slow requests</h2>
<p class="lead">Each square is a request. Drag the line to mark requests at or above it as slow. Vigie compares them with the rest field by field, biggest differences first.</p>
<div class="fields" role="group" aria-label="Share of slow and faster requests matching each condition"><p><span>Condition</span><span></span><b><i></i><span class="many">${SLOW}</span> slow</b><em><i></i><span class="few">${OTHERS}</span> faster</em></p>${FIELDS.map(row).join('')}<p class="same">Carts with 40+ items make up 93% of slow requests and 4% of faster requests. Select a row to see matches in blue.</p></div>${more('Compare events in Logs', '/docs/guides/logs#compare-events')}</div></div>
<div class="field"><div class="plot"><canvas aria-hidden="true"></canvas>${TICKS.map(([ms, says]) => `<span class="tick" style="bottom:${(upTo(ms) * 100).toFixed(2)}%">${says}</span>`).join('')}${HOURS.map((hour, i) => `<span class="hour" style="left:${i * 25}%">${hour}</span>`).join('')}
<p class="request" aria-hidden="true"><span class="name">${read(CART)}</span><span class="ms">${amount('189 ms')}</span><span class="items">52 items</span></p><div class="routes" hidden>${[CART, ...ROUTES].map((route) => `<span>${read(route)}</span>`).join('')}</div>
<div class="cut"><button type="button" role="slider" aria-label="Minimum duration of a slow request" aria-orientation="vertical" aria-valuemin="${LEAST}" aria-valuemax="${MOST}" aria-valuenow="${LIMIT}" aria-valuetext="${LIMIT} ms"><b>${LIMIT}<small> ms</small></b><i></i></button></div></div></div></section>`

export function startSlow() {
  const section = one('#slow'), plot = one('.plot', section), canvas = one<HTMLCanvasElement>('canvas', plot), pen = canvas.getContext('2d')!, cut = one('.cut', plot), handle = one<HTMLButtonElement>('button', cut), label = one('b', handle), note = one('.request', plot)
  const list = requests(), rows = all<HTMLButtonElement>('[data-share]', section), routes = all('.routes span[data-name]', plot).map((it) => it.outerHTML)
  let width = 0, height = 0, limit = LIMIT, shown = 0, frame = 0, field: Key = 'big', pointed = list[0]!
  let spots = new Map<Request, { x: number; y: number }>(), grid = 14
  const yOf = (ms: number) => height * (1 - upTo(ms)), msOf = (y: number) => FLOOR * (TOP / FLOOR) ** (1 - y / height)

  // Read from the page once: a canvas does not know light-dark().
  const [blue, faint, lit] = [getComputedStyle(one('.gauge .on', section)).backgroundColor, getComputedStyle(canvas).color, getComputedStyle(handle).color]

  function draw() {
    frame = 0
    const density = Math.min(devicePixelRatio || 1, 2), size = grid - 4
    if (canvas.width !== width * density || canvas.height !== height * density) Object.assign(canvas, { width: width * density, height: height * density })
    pen.setTransform(density, 0, 0, density, 0, 0)
    pen.clearRect(0, 0, width, height)
    for (const [it, { x, y }] of spots) {
      if (x > shown * width) continue
      const over = it.ms >= limit, has = it[field]
      // Those that have the field are blue on both sides of the line: many above, few below.
      pen.globalAlpha = over || !has ? 1 : 0.5
      pen.fillStyle = has ? blue : over ? lit : faint
      pen.fillRect(x, y, size, size)
    }
    pen.globalAlpha = 1
    const at = spots.get(pointed)!
    pen.strokeStyle = lit
    pen.lineWidth = 2
    if (at.x < shown * width) pen.strokeRect(at.x - 3, at.y - 3, size + 6, size + 6)
  }
  const redraw = () => { frame ||= requestAnimationFrame(draw) }
  function count() {
    const over = list.filter((it) => it.ms >= limit), rest = list.filter((it) => it.ms < limit)
    for (const it of rows) {
      const key = it.dataset.share as Key, [mine, theirs] = [over, rest].map((group) => group.filter((each) => each[key]).length / (group.length || 1)) as [number, number]
      if (key === 'big') one('.same', section).textContent = `Carts with 40+ items make up ${percent(mine)} of slow requests and ${percent(theirs)} of faster requests. Select a row to see matches in blue.`
      one('b', it).textContent = percent(mine)
      one('em', it).textContent = percent(theirs)
      one('.gauge', it).style.setProperty('--others', percent(theirs))
      all('i', it).forEach((square, k) => square.classList.toggle('on', k < Math.round(mine * CELLS)))
    }
    one('.many', section).textContent = String(over.length)
    one('.few', section).textContent = String(rest.length)
  }
  function set(ms: number) {
    limit = Math.round(Math.min(MOST, Math.max(LEAST, ms)))
    count()
    label.firstChild!.textContent = String(limit)
    handle.ariaValueNow = String(limit)
    handle.ariaValueText = `${limit} ms`
    cut.style.translate = `0 ${yOf(limit)}px`
    redraw()
  }
  function point(it: Request) {
    pointed = it
    one('.name', note).innerHTML = routes[it.route]!
    one('.ms', note).innerHTML = amount(it.ms < 1000 ? `${Math.round(it.ms)} ms` : `${(it.ms / 1000).toFixed(1)} s`)
    one('.items', note).textContent = `${it.items} items`
    // Over its square, and never past the sides.
    const { x, y } = spots.get(it)!, wide = note.offsetWidth
    note.style.translate = `${Math.round(Math.max(0, Math.min(width - wide - 12, x + grid / 2 - wide / 2)))}px ${y - 50}px`
    redraw()
  }
  const layout = () => {
    width = plot.offsetWidth
    height = plot.offsetHeight
    grid = width < 560 ? 9 : 14
    // One square for one request: a place that is taken sends the next one beside it.
    const taken = new Set<string>(), columns = Math.floor(width / grid)
    spots = new Map(list.map((it) => {
      let column = Math.floor(it.at * columns)
      const line = Math.floor(yOf(it.ms) / grid)
      for (let k = 0; k < columns && taken.has(`${column} ${line}`); k++) column = (column + 1) % columns
      taken.add(`${column} ${line}`)
      return [it, { x: column * grid + 2, y: line * grid + 2 }]
    }))
    set(limit)
    point(pointed)
  }
  /** Once the reader has the line, nothing else moves it. What it says is told once it rests. */
  let held = false, taken = false, rest = 0
  const tell = () => {
    clearTimeout(rest)
    rest = window.setTimeout(() => say(`${section.querySelector('.many')!.textContent} requests took at least ${limit} ms. ${rows.map((it) => `${one('code', it).textContent}: ${one('b', it).textContent} of them, ${one('em', it).textContent} of faster requests`).join('. ')}`), 600)
  }
  handle.addEventListener('pointerdown', (event) => {
    held = taken = true
    handle.setPointerCapture(event.pointerId)
  })
  handle.addEventListener('pointermove', (event) => held && set(msOf(event.clientY - plot.getBoundingClientRect().top)))
  for (const name of ['pointerup', 'pointercancel'] as const) handle.addEventListener(name, () => {
    held = false
    tell()
  })
  handle.addEventListener('keydown', (event) => {
    const end = { Home: LEAST, End: MOST }[event.key], way = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1 }[event.key]
    if (!end && !way) return
    event.preventDefault()
    taken = true
    set(end ?? limit * (event.shiftKey ? 1.25 : 1.05) ** way!)
    tell()
  })
  plot.addEventListener('pointermove', (event) => {
    if (held) return
    const box = plot.getBoundingClientRect(), x = event.clientX - box.left, y = event.clientY - box.top
    let near: Request | undefined, least = 22
    for (const [it, spot] of spots) {
      const far = Math.hypot(spot.x + grid / 2 - x, spot.y + grid / 2 - y)
      if (far < least) [near, least] = [it, far]
    }
    if (near && near !== pointed) point(near)
  })
  plot.addEventListener('pointerleave', () => pointed !== list[0] && point(list[0]!))
  for (const it of rows) it.addEventListener('click', () => {
    field = it.dataset.share as Key
    for (const each of rows) each.ariaPressed = String(each === it)
    redraw()
  })
  new ResizeObserver(layout).observe(plot)
  if (still.matches) shown = 1
  else {
    plot.classList.add('waits')
    whenSeen(plot, () => {
      const from = performance.now()
      const step = (now: number) => {
        const part = Math.min(1, Math.max(0, now - from) / 700), eased = 1 - (1 - part) ** 4
        shown = Math.min(1, part * 1.8)
        if (!taken) set(MOST * (LIMIT / MOST) ** eased)
        if (part < 1) requestAnimationFrame(step)
        else plot.classList.remove('waits')
      }
      requestAnimationFrame(step)
    }, 0.35)
  }
  layout()
}
