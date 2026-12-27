import { DARK, type Page, type Theme } from './things.ts'

type Step = { where: string; name: string; from: number; to: number; took: string; state?: 'wait' | 'never' }
/** From 0 to 1 over the drawing. The last one should have begun, and did not. */
const STEPS: Step[] = [
  { where: 'browser', name: 'click Pay', from: 0, to: 0.47, took: '430 ms' },
  { where: 'api', name: 'POST /orders/:id/pay', from: 0.05, to: 0.43, took: '350 ms' },
  { where: 'postgres', name: 'INSERT', from: 0.09, to: 0.1, took: '6 ms' },
  { where: 'stripe', name: 'POST /charges', from: 0.17, to: 0.38, took: '210 ms' },
  { where: 'redis', name: 'waits in line', from: 0.4, to: 0.56, took: '1.2 s', state: 'wait' },
  { where: 'worker', name: 'send-receipt', from: 0.56, to: 0.7, took: '180 ms' },
  { where: 'worker', name: 'print-label', from: 0.72, to: 1, took: '47 min late', state: 'never' },
]

/** One order across every process, drawn as its trace: squares for the time each step took, and the step that never began. */
export function trace(theme: Theme = DARK, narrow = false): Page {
  const width = narrow ? 660 : 1280, row = narrow ? 92 : 66, top = narrow ? 64 : 46, height = top + STEPS.length * row + (narrow ? 0 : 10), left = narrow ? 30 : 190, right = narrow ? 630 : 1240, PITCH = 12, SIZE = 9
  const x = (part: number) => left + Math.round((part * (right - left)) / PITCH) * PITCH
  const ink = (it: Step) => (it.state === 'never' ? theme.bad : it.where === 'browser' ? theme.text : it.where === 'api' || it.where === 'worker' ? theme.blue : theme.pale)
  const bar = (it: Step, y: number) => {
    const many = Math.max(1, Math.round((x(it.to) - x(it.from)) / PITCH)), open = it.state !== undefined
    const inset = open ? 1 : 0, size = SIZE - inset * 2
    const columns = Array.from({ length: many }, (_, i) => [0, 1].map((r) => `M${x(it.from) + i * PITCH + inset} ${y + r * PITCH + inset}h${size}v${size}h-${size}z`).join(''))
    if (it.state === 'never') return columns.map((d, i) => `<path class="late" style="animation-delay:${Math.round((i * 0.09 - 3) * 100) / 100}s" d="${d}" fill="none" stroke="${theme.bad}" stroke-width="2" opacity="${Math.round((1 - i / many * 0.75) * 100) / 100}"/>`).join('')
    return `<path d="${columns.join('')}" ${open ? `fill="none" stroke="${ink(it)}" stroke-width="2"` : `fill="${ink(it)}"`}/>`
  }
  const rows = STEPS.map((it, k) => {
    const y = top + k * row, words = `<tspan fill="${it.state === 'never' ? theme.bad : theme.text}">${it.name}</tspan>  <tspan fill="${it.state === 'never' ? theme.bad : theme.quiet}">${it.took}</tspan>`
    if (narrow) {
      const end = it.from > 0.45
      return `<text class="m" xml:space="preserve" x="${end ? right : x(it.from)}" y="${y - 12}" font-size="21"${end ? ' text-anchor="end"' : ''}><tspan fill="${theme.quiet}">${it.where}  </tspan>${words}</text>${bar(it, y)}`
    }
    const inside = it.state === 'never', place = inside ? `x="${x(it.from) - 16}" text-anchor="end"` : `x="${x(it.to) + 12}"`
    return `<text class="m" x="40" y="${y + 17}" font-size="19" fill="${theme.quiet}">${it.where}</text><text class="m" xml:space="preserve" ${place} y="${y + 17}" font-size="19" paint-order="stroke" stroke="${theme.sea}" stroke-width="10">${words}</text>${bar(it, y)}`
  }).join('')
  // Who started whom: a thread from each step down to the next one it caused.
  const starts: [number, number][] = [[0, 1], [1, 2], [1, 3], [1, 4], [4, 5], [5, 6]]
  const threads = starts.map(([a, b]) => {
    const px = x(STEPS[b]!.from) + 4, y0 = top + a * row + 24, y1 = top + b * row - (narrow ? 34 : 2)
    if (narrow && b !== a + 1) return ''
    return `<path d="M${px} ${y0}V${y1}" stroke="${b === 6 ? theme.bad : theme.quiet}" stroke-opacity=".6" stroke-width="2" stroke-dasharray="3 5" class="thread"/>`
  }).join('')
  const lines = narrow ? '' : STEPS.map((_, k) => `<path d="M40 ${top + k * row + 44}H${right}" stroke="${theme.lit}" stroke-opacity="${theme.way}"/>`).slice(0, -1).join('')
  const style = `.thread{animation:thread 1s linear infinite}@keyframes thread{to{stroke-dashoffset:-8}}.late{animation:late 3s linear infinite}@keyframes late{0%,60%,100%{stroke-opacity:1}30%{stroke-opacity:.5}}`
  return { width, height, style, about: 'The trace of one order. Browser: click Pay, 430 ms. API: POST /orders/:id/pay, 350 ms. Postgres: INSERT, 6 ms. Stripe: POST /charges, 210 ms. Redis: waits in line, 1.2 s. Worker: send-receipt, 180 ms. Then print-label, in red, that never began: 47 minutes late.', body: `<rect width="${width}" height="${height}" fill="${theme.sea}"/>${lines}${threads}${rows}` }
}
