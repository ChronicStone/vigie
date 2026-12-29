/** The drawings of the app, as strings: its pixel icons and its stepped curves. Used at build time and in the browser. */

// Same squares as web/src/kit/pixel.tsx.
const ICONS = {
  service: '111111111 1.......1 1.11.11.1 1.......1 111111111 1.......1 1.11.11.1 1.......1 111111111',
  worker: '...111... .1.111.1. ..11111.. 111...111 111...111 111...111 ..11111.. .1.111.1. ...111...',
  release: '....1.... ...111... ..11.11.. .11...11. ....1.... ....1.... ....1.... ......... .1111111.',
  queue: '1111..... 1111..... ......... 1111.1111 1111.1111 ......... 1111.1111 1111.1111 .........',
  run: '111...... 111...... 111...... .1....... .1..11111 .1..1...1 .1111...1 ....1...1 ....11111',
  database: '..11111.. .1.....1. 1.......1 111...111 1..111..1 1.......1 111...111 1..111..1 .1111111.',
  provider: '....11111 ......111 .....1111 1111.1.11 1...1...1 1..1..... 1......1. 1......1. 11111111.',
  cache: '.....11.. ....11... ...11.... ..11..... .1111111. .....11.. ....11... ...11.... ..11.....',
  person: '...111... ..11111.. ..11111.. ...111... ......... .1111111. 111111111 111111111 111111111',
  clock: '..11111.. .1.....1. 1...1...1 1...1...1 1...111.1 1.......1 1.......1 .1.....1. ..11111..',
  alert: '....1.... ...111... ...1.1... ..11.11.. ..11.11.. .1111111. .111.111. 111111111 111111111',
  message: '111111111 1.......1 1.11111.1 1.......1 1.111...1 1.......1 111111111 ..11..... ..1......',
  file: '111111... 1....11.. 1....111. 1.......1 1.11111.1 1.......1 1.11111.1 1.......1 111111111',
  logs: '1.1111111 ......... 1.11111.. ......... 1.1111111 ......... 1.111.... ......... 1.111111.',
  traces: '11111.... 11111.... ......... ..11111.. ..11111.. ......... ....11111 ....11111 .........',
  steps: '111...... 1.1...... 111111... .....1... ...111... ...1.1... ...111111 ......1.1 ......111',
  settings: '..111.... 111.11111 ..111.... ......... ......... .....111. 111111.11 .....111. .........',
  find: '..1111... .1....1.. 1......1. 1......1. 1......1. .1....1.. ..11111.. ......11. .......11',
  browser: '111111111 1.1.1...1 111111111 1.......1 1.......1 1.......1 1.......1 1.......1 111111111',
  agent: '....1.... .1111111. .1.....1. .1.1.1.1. 11.....11 .1.111.1. .1.....1. .1111111. .1.....1.',
  issue: '..11111.. .1.....1. 1.1...1.1 1..1.1..1 1...1...1 1..1.1..1 1.1...1.1 .1.....1. ..11111..',
  home: '....1.... ...111... ..11.11.. .11...11. 111...111 .1.....1. .1..1..1. .1..1..1. .1111111.',
  bell: '....1.... ..11111.. .1.....1. .1.....1. .1.....1. .1.....1. 111111111 ......... ...111...',
  chart: '1........ 1......1. 1.....1.. 1..1.1... 1.1.1.... 1........ 1........ 1........ 111111111',
  boards: '111111111 1...1...1 1...1...1 1...11111 1...1...1 11111...1 1...1...1 1...1...1 111111111',
  antenna: '1.1...1.1 1.1.1.1.1 1.1.1.1.1 1.1...1.1 ....1.... ....1.... ...111... ...111... ..11111..',
} as const
export type Icon = keyof typeof ICONS

const squares = (rows: string) => rows.split(' ').flatMap((row, y) => [...row].map((dot, x) => (dot === '1' ? `M${x} ${y}h1v1h-1z` : ''))).join('')
export const icon = (name: Icon, size = 14.4) => `<svg class="px" width="${size}" height="${size}" viewBox="0 0 9 9" aria-hidden="true"><path fill="currentColor" d="${squares(ICONS[name])}"/></svg>`

/** The lighthouse, on ten squares. The lamp is the bright part. */
export const mark = (size = 22) => `<svg class="px mark" width="${size}" height="${size}" viewBox="0 0 12 12" aria-hidden="true"><path class="tower" d="M5 0h2v1h-2zM4 1h4v1h-4zM2 4h8v1h-8zM4 5h4v3h-4zM3 8h6v3h-6zM1 11h10v1h-10z"/><path class="lamp" d="M4 2h4v2h-4z"/></svg>`

/** A stepped curve that touches both sides of its box. `max` keeps the scale while the values change. */
export function step(values: readonly number[], height: number, max = Math.max(...values) * 1.12 || 1) {
  const wide = 600, y = (value: number) => (height - 1 - Math.min(1, value / max) * (height - 3)).toFixed(1)
  const line = `M0 ${y(values[0]!)}${values.map((value, i) => `V${y(value)}H${(((i + 1) * wide) / values.length).toFixed(1)}`).join('')}`
  return `<svg class="step" viewBox="0 0 ${wide} ${height}" height="${height}" preserveAspectRatio="none" aria-hidden="true"><path class="under" d="${line}V${height}H0Z"/><path class="line" d="${line}"/></svg>`
}

/** The same number for the same place, so that the page and the browser draw the same picture. */
export const noise = (n: number, k = 0) => {
  const x = Math.sin(n * 127.1 + k * 311.7) * 43758.5453
  return x - Math.floor(x)
}
export const wave = (k: number, n = 40, low = 0.35, more = 0.5) => Array.from({ length: n }, (_, i) => low + more * (0.5 + 0.3 * Math.sin(i * 0.33 + k * 2) + 0.2 * Math.sin(i * 1.3 + k)) * (0.8 + 0.4 * noise(i, k)))
