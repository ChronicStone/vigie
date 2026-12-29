/** Every request of an hour as a square, and a line to draw through them. The shares are counted from the squares, wherever the line is. */
import { one, still, whenSeen } from '../lib/dom.ts'
import { noise } from '../lib/draw.ts'
import { methodInk } from '../../../web/src/kit/names.ts'

const SLOW = 43, OTHERS = 829, LIMIT = 304, LEAST = 40, MOST = 1400
/** `at` and `ms` of each request, and whether it was a POST: 42 of the slow ones, 108 of the others. */
const requests = () => [
  ...Array.from({ length: SLOW }, (_, i) => ({ at: noise(i, 1), ms: LIMIT + 8 + 1700 * noise(i, 2) ** 1.7, post: i !== 7, slow: true })),
  ...Array.from({ length: OTHERS }, (_, i) => ({ at: noise(i, 4), ms: i < 108 ? 70 + 226 * noise(i, 5) ** 0.8 : 9 + 285 * noise(i, 6) ** 2.2, post: i < 108, slow: false })),
]
const bar = (part: number, name: string) => `<div class="share ${name}"><span aria-hidden="true">${Array.from({ length: 40 }, (_, i) => `<i${i < Math.round(part * 40) ? ' class="on"' : ''}></i>`).join('')}</span><b>${Math.round(part * 100)}%</b></div>`

export const slow = () => `<section id="slow"><div class="wrap"><div class="text"><h2>What do the slow ones share?</h2>
<p class="lead">Draw a line through your requests. Vigie sets the ones above it against all the others and names the field that tells them apart.</p>
<div class="answer" aria-live="polite"><p><code><span data-ink="log-field">method</span> <b data-ink="${methodInk('POST')}">POST</b></code></p>${bar(0.98, 'these')}${bar(0.13, 'rest')}<p class="counts"><span class="many">43 slow requests</span><span class="few">829 others</span></p></div></div></div>
<div class="field"><canvas aria-hidden="true"></canvas><div class="cut"><button type="button" role="slider" aria-label="Slow from" aria-orientation="vertical" aria-valuemin="${LEAST}" aria-valuemax="${MOST}" aria-valuenow="${LIMIT}" aria-valuetext="${LIMIT} ms"><b>${LIMIT}<small> ms</small></b><i></i></button></div></div></section>`

export function startSlow() {
  const section = one('#slow'), field = one('.field', section), canvas = one<HTMLCanvasElement>('canvas', field), pen = canvas.getContext('2d')!, cut = one('.cut', field), handle = one<HTMLButtonElement>('button', cut), label = one('b', handle)
  const list = requests(), shares = [one('.these', section), one('.rest', section)] as const
  let width = 0, height = 0, limit = LIMIT, start = 0, shown = 0, frame = 0
  // Slow ones have the room they need, the many fast ones share the foot.
  const middle = 0.62, yOf = (ms: number) => height * (ms > LIMIT ? middle - 0.5 * (Math.log(ms / LIMIT) / Math.log(2050 / LIMIT)) : middle + 0.37 * (Math.log(LIMIT / ms) / Math.log(LIMIT / 9)))
  const msOf = (y: number) => { const part = y / height; return part < middle ? LIMIT * (2050 / LIMIT) ** ((middle - part) / 0.5) : LIMIT * (LIMIT / 9) ** -((part - middle) / 0.37) }

  // Read from the page once: a canvas does not know light-dark().
  const blue = getComputedStyle(one('.these .on', section)).backgroundColor, faint = getComputedStyle(canvas).color, lit = getComputedStyle(handle).color

  function draw() {
    frame = 0
    const density = Math.min(devicePixelRatio || 1, 2), size = width < 700 ? 5 : 6
    if (canvas.width !== width * density || canvas.height !== height * density) Object.assign(canvas, { width: width * density, height: height * density })
    pen.setTransform(density, 0, 0, density, 0, 0)
    pen.clearRect(0, 0, width, height)
    list.forEach((it, i) => {
      if (i / list.length > shown) return
      const y = yOf(it.ms), over = it.ms >= limit, from = y < height * 0.6 ? start : 0
      const x = Math.round((from + it.at * (width - from - 12)) / 8) * 8
      pen.fillStyle = over ? (it.post ? blue : lit) : faint
      pen.fillRect(x, Math.round(y / 8) * 8, size, size)
    })
  }
  const redraw = () => { frame ||= requestAnimationFrame(draw) }
  function set(ms: number) {
    limit = Math.round(Math.min(MOST, Math.max(LEAST, ms)))
    const over = list.filter((it) => it.ms >= limit), rest = list.filter((it) => it.ms < limit)
    ;[over, rest].forEach((group, i) => {
      const part = group.filter(({ post }) => post).length / (group.length || 1)
      one('b', shares[i]!).textContent = `${Math.round(part * 100)}%`
      shares[i]!.querySelectorAll('i').forEach((square, k) => square.classList.toggle('on', k < Math.round(part * 40)))
    })
    one('.many', section).textContent = `${over.length} slow requests`
    one('.few', section).textContent = `${rest.length} others`
    label.firstChild!.textContent = String(limit)
    handle.ariaValueNow = String(limit)
    handle.ariaValueText = `${limit} ms`
    const y = yOf(limit)
    cut.style.translate = `0 ${y}px`
    cut.style.left = `${y < height * 0.6 ? Math.max(0, start - 24) : 0}px`
    redraw()
  }
  const layout = () => {
    width = field.offsetWidth
    height = field.offsetHeight
    const words = one('.text', section).getBoundingClientRect(), at = field.getBoundingClientRect()
    start = words.bottom > at.top + 40 ? words.right - at.left + 48 : 0
    set(limit)
  }
  let held = false
  const move = (event: PointerEvent) => held && set(msOf(event.clientY - field.getBoundingClientRect().top))
  handle.addEventListener('pointerdown', (event) => {
    held = true
    handle.setPointerCapture(event.pointerId)
  })
  handle.addEventListener('pointermove', move)
  for (const name of ['pointerup', 'pointercancel'] as const) handle.addEventListener(name, () => (held = false))
  handle.addEventListener('keydown', (event) => {
    const way = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1 }[event.key]
    if (!way) return
    event.preventDefault()
    set(limit * (event.shiftKey ? 1.25 : 1.05) ** way)
  })
  new ResizeObserver(layout).observe(field)
  if (still.matches) shown = 1
  whenSeen(field, () => {
    const from = performance.now()
    const step = (now: number) => {
      const part = still.matches ? 1 : Math.min(1, (now - from) / 1500), eased = 1 - (1 - part) ** 3
      shown = Math.min(1, part * 1.6)
      if (!held) set(MOST * (LIMIT / MOST) ** eased)
      if (part < 1) requestAnimationFrame(step)
    }
    requestAnimationFrame(step)
  }, 0.35)
  layout()
}
