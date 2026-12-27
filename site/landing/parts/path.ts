/** One order across the whole system: the map of the app, drawn by the app's own code, and its stops on the real clock. */
import { asOf, readName } from '../../../web/src/kit/names.ts'
import { flowOf, pathOf, sheetOf, type Sheet, type Size } from '../../../web/src/map/flow.ts'
import { Ribbons } from '../../../web/src/map/ribbons.ts'
import { all, one, say, still, whenSeen } from '../lib/dom.ts'
import { type Icon, icon } from '../lib/draw.ts'
import { inked, read, readHttp } from '../lib/read.ts'
import { SHOP } from '../lib/shop-map.ts'

type Stop = { at: string; name: string; kind: Icon; row: string; way?: string; shows?: string; took: string; seconds: number; from: number; wait?: boolean; bad?: boolean; proof: string }
const CHECKOUT = 'module:shop-api/checkout', PAYMENTS = 'module:shop-api/payments', PAYNEST = 'provider:api.paynest.example', INGEST = 'queue:paynest.payment.ingest', SHIP = 'queue:parcelo.ship', WORKERS = 'worker:shop-worker', PARCELO = 'provider:api.parcelo.example'
/** Order 7779. `from` is seconds after the click; the bars are drawn on the real clock, waits included. `way` is the ribbon it came by, `shows` the figure its row has then. */
const STOPS: readonly Stop[] = [
  { at: '13:58:41', name: 'Checkout', kind: 'service', row: CHECKOUT, way: `caller:browsers>${CHECKOUT}`, shows: '421 ms', took: '421 ms', from: 0, seconds: 0.42, proof: 'POST /v1/orders/7779/checkout\n200 OK\n\ntrace 4bf92f35, order 7779' },
  { at: '13:58:41', name: 'Paynest', kind: 'provider', row: PAYNEST, way: `${CHECKOUT}>${PAYNEST}`, shows: '312 ms', took: '312 ms', from: 0.05, seconds: 0.31, proof: 'POST https://api.paynest.example/v1/payments\n201 Created' },
  { at: '13:58:42', name: 'Payments', kind: 'service', row: PAYMENTS, way: `caller:webhooks>${PAYMENTS}`, shows: '38 ms', took: '38 ms', from: 1.2, seconds: 0.04, proof: 'POST /v1/payments/webhook\n200 OK\n\nPaynest calls back, in a new trace.\nThe order number is the same.' },
  { at: '13:58:42', name: 'paynest.payment.ingest', kind: 'queue', row: INGEST, way: `${PAYMENTS}>${INGEST}`, took: '240 ms', from: 1.3, seconds: 0.24, proof: 'trace 5c81d2e0, order 7779' },
  { at: '13:58:43', name: 'parcelo.ship', kind: 'queue', row: SHIP, way: `${INGEST}>${SHIP}`, shows: '6.4 s', took: '6.4 s', from: 1.6, seconds: 6.4, wait: true, proof: 'Waits for a worker.' },
  { at: '13:58:49', name: 'worker-1, try 1', kind: 'worker', row: WORKERS, way: `${SHIP}>${WORKERS}`, shows: 'try 1', took: '2.2 s', from: 8, seconds: 2.2, proof: 'trace 815cac67, order 7779' },
  { at: '13:58:51', name: 'Parcelo', kind: 'provider', row: PARCELO, way: `${WORKERS}>${PARCELO}`, shows: '429', took: '429', from: 10, seconds: 0.4, bad: true, proof: 'POST https://api.parcelo.example/v2/shipments\n429 Too Many Requests\nretry-after: 60' },
  { at: '13:58:52', name: 'Waits for try 2', kind: 'clock', row: SHIP, shows: '60 s', took: '60 s', from: 10.6, seconds: 60, wait: true, proof: 'The provider said 60 seconds.\nThe queue waits 60 seconds.' },
  { at: '13:59:52', name: 'worker-1, try 2', kind: 'worker', row: WORKERS, way: `${SHIP}>${WORKERS}`, shows: 'try 2', took: '597 ms', from: 70.6, seconds: 0.6, proof: 'trace 91aec005, order 7779' },
  { at: '13:59:52', name: 'Parcelo', kind: 'provider', row: PARCELO, way: `${WORKERS}>${PARCELO}`, shows: '201', took: '201', from: 70.7, seconds: 0.5, proof: 'POST https://api.parcelo.example/v2/shipments\n201 Created' },
]
const LAST = STOPS.length - 1
const LONG = 71.2
const HOPS = [...new Set(STOPS.flatMap(({ way }) => way ?? []))]
const FLOW = flowOf(SHOP)

/** What was answered is read as a status, and so is a time or a try as what it is. */
const shown = (text: string) => read(text, /^\d{3}$/.test(text) ? 'status' : undefined)
const bands = (sheet: Sheet) => sheet.bands.map(({ title, aside, icon: kind, rows, x, y, w }) => `<div class="band" style="left:${x}px;top:${y}px;width:${w}px">${title === undefined ? '' : `<header>${icon(kind as Icon)}<b>${title}</b><i>${aside ?? ''}</i></header>`}${rows.map(({ id, name, figure, h }) => `<p data-row="${id}" style="height:${h}px">${title === undefined ? icon(kind as Icon) : ''}<span>${read(name, asOf(kind as Icon))}</span><i>${figure}</i></p>`).join('')}</div>`).join('')
const bar = ({ from, seconds, wait, bad }: Stop) => `<i class="${wait ? 'wait' : ''} ${bad ? 'bad' : ''}" style="left:${(from / LONG) * 100}%;width:${(seconds / LONG) * 100}%"></i>`

export const path = () => `
<div class="blk c8" id="path"><header>${icon('service')}<b>Map</b><small data-at>13:58</small><button class="b quiet" type="button" data-play>Play</button></header>
  <div class="room"><div class="system" role="img" aria-label="The whole shop: the code of shop-api, its tables, queues, workers and providers, and the way order 7779 took through them"><canvas></canvas><canvas></canvas><i data-hue="blue"></i><i data-hue="red"></i><i data-hue="lit"></i><div>${bands(sheetOf(FLOW, { width: 799, height: 584 }))}</div></div></div>
</div>
<div class="blk c4" id="stops"><header>${icon('run')}<b>Order 7779</b></header>
  <p class="figure"><b>${read('71 s')}</b>in 3 runs<i>since 13:58</i></p>
  <div class="heads">Stops ${STOPS.length}</div>
  <ol class="stops">${STOPS.map((stop, i) => `<li><button type="button" data-stop="${i}" class="${stop.bad ? 'bad' : ''}">${icon(stop.kind, 12.6)}<span>${read(stop.name)}</span><span class="track">${bar(stop)}</span><b>${shown(stop.took)}</b></button></li>`).join('')}</ol>
  <pre class="code proof"></pre>
</div>`

export function startPath() {
  const map = one('#path'), room = one('.room', map), system = one('.system', map), boxes = one('.system > div', map), list = one('#stops')
  const buttons = all<HTMLButtonElement>('[data-stop]', list), play = one<HTMLButtonElement>('[data-play]', map), clock = one('[data-at]', map)
  const [under, over] = all<HTMLCanvasElement>('canvas', map) as [HTMLCanvasElement, HTMLCanvasElement]
  const inks = () => Object.fromEntries(all('[data-hue]', map).map((ink) => [ink.dataset.hue, getComputedStyle(ink).color])) as { blue: string; red: string; lit: string }
  let colours = inks(), sheet: Sheet, drawn: Ribbons | null = null, timer = 0, at = -1, pointed = ''

  /** On a small screen several places share a row. */
  const seat = (id: string) => sheet.rowOf.get(id)!, wayOf = (way: string) => way.split('>').map(seat).join('>')

  /* What is lit: under the pointer all that a row is tied to, otherwise what the order has seen so far. */
  function look() {
    const been = STOPS.slice(0, at + 1)
    const lit = pointed ? pathOf(sheet, pointed) : at < 0 ? null : new Set(been.flatMap(({ row, way }) => [seat(row), ...(way ? [wayOf(way), seat(way.split('>')[1]!)] : [])]))
    drawn?.light(lit)
    for (const row of all('[data-row]', boxes)) {
      const id = row.dataset.row!, last = been.findLast(({ row: stop }) => seat(stop) === id)
      row.toggleAttribute('data-dim', lit !== null && !lit.has(id))
      row.toggleAttribute('data-here', at >= 0 && seat(STOPS[at]!.row) === id)
      row.toggleAttribute('data-bad', Boolean(last?.bad))
      one('i', row).innerHTML = last?.shows ? shown(last.shows) : sheet.rows.get(id)!.figure
    }
  }
  function draw() {
    const size: Size = { width: room.clientWidth, height: room.clientHeight }, pen = over.getContext('2d')!
    pen.font = "500 14px 'Host Grotesk'"
    sheet = sheetOf(FLOW, { ...size, measure: (text) => (readName(text) ? Math.ceil(text.length * 13 * 0.59) : pen.measureText(text).width) })
    system.style.width = `${sheet.width}px`
    boxes.innerHTML = bands(sheet)
    drawn?.show(sheet)
    look()
  }
  function show(index: number, told = false) {
    const stop = STOPS[index]!, over = index === LAST && !told
    at = index
    clock.textContent = stop.at
    buttons.forEach((button, i) => {
      button.setAttribute('aria-pressed', String(i === index))
      button.parentElement!.classList.toggle('later', i > index)
    })
    one('.proof', list).innerHTML = stop.proof.split('\n').map((line) => inked(readHttp(line))).join('\n')
    look()
    drawn?.follow(stop.way ? { hops: (over && !timer ? HOPS : [stop.way]).map(wayOf), stuck: Boolean(stop.bad) } : null)
    const row = sheet.rows.get(seat(stop.row))!
    room.scrollTo({ left: row.x + row.w / 2 - room.clientWidth / 2, behavior: still.matches ? 'auto' : 'smooth' })
    if (told) say(`${stop.name}, ${stop.took}`)
  }
  const stopPlaying = () => {
    clearTimeout(timer)
    timer = 0
    play.textContent = 'Play'
  }
  function start() {
    let index = 0
    play.textContent = 'Stop'
    const next = () => {
      show(index)
      if (++index <= LAST) return void (timer = window.setTimeout(next, 1350))
      timer = window.setTimeout(() => {
        stopPlaying()
        show(LAST)
      }, 1500)
    }
    timer = 1
    next()
  }
  buttons.forEach((button, i) => button.addEventListener('click', () => {
    stopPlaying()
    show(i, true)
  }))
  play.addEventListener('click', () => (timer ? stopPlaying() : start()))
  const point = (id: string) => {
    if (id === pointed) return
    pointed = id
    look()
  }
  system.addEventListener('pointermove', ({ target, pointerType }) => {
    const id = pointerType === 'mouse' ? ((target as Element).closest<HTMLElement>('[data-row]')?.dataset.row ?? '') : ''
    point(id)
  })
  system.addEventListener('pointerleave', () => point(''))

  draw()
  new ResizeObserver(draw).observe(room)
  void document.fonts.ready.then(draw)
  new MutationObserver(() => {
    colours = inks()
    drawn?.recolour()
  }).observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
  // The squares only move while someone can see them.
  new IntersectionObserver(([entry]) => {
    drawn?.destroy()
    drawn = entry!.isIntersecting ? new Ribbons(under, over, () => colours) : null
    if (!drawn) return
    drawn.show(sheet)
    look()
    if (at === LAST && !timer) drawn.follow({ hops: HOPS.map(wayOf), stuck: false })
  }).observe(map)
  if (still.matches) show(LAST)
  else whenSeen(map, () => (timer = window.setTimeout(start, 900)), 0.6)
}
