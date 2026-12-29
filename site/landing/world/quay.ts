/** The quay at noon: the crates of the day in their order, and the place of the one that never came. */
import { LIGHT, sea, type Theme } from '../../../scripts/readme/things.ts'
import { FIGURES } from './harbour.ts'
import { painted, place, World } from '../../../scripts/readme/voxel.ts'

const number = (it: string) => [...it].map((one, k) => FIGURES[one]!.split('|').flatMap((row, y) => [...row].map((on, x) => (on === '#' ? `M${k * 6 + x} ${y}h1v1h-1z` : ''))).join('')).join('')

const LONG = 29, DEEP = 11, HIGH = 11, GAP = 3

export function quay({ width = 1440, height = 900, u = 4, from = [250, 700], theme = LIGHT as Theme, crates = ['7779', '7780', '', '7782', '7783'], quiet = (_x: number, _y: number): boolean => false } = {}) {
  const world = new World(theme), at = place(u, from[0]!, from[1]!), front = new World(theme), signs: string[] = [], close: string[] = []
  const all = crates.length * (LONG + GAP) + GAP
  world.box(-3, -all + 1, -3, DEEP + 7, all, 3, theme.grass[0]!)
  let missing = { line: '', at: [0, 0] as [number, number] }
  crates.forEach((it, k) => {
    const y = -(k + 1) * (LONG + GAP) + 1, z = 0
    if (it) {
      const near = k < crates.indexOf('')
      for (const one of near ? [world, front] : [world]) {
        one.box(0, y, z, DEEP, LONG, HIGH, theme.white)
        for (const edge of [y, y + LONG - 1]) one.box(DEEP, edge, z, 1, 1, HIGH, theme.band)
      }
      ;(near ? close : signs).push(painted(u, at(DEEP, y + LONG - 3, HIGH - 2), 24, 'right', number(it), theme.ink))
      return
    }
    const p = (x: number, j: number, h: number) => at(x ? DEEP : 0, y + (j ? LONG : 0), h ? HIGH : 0).join(' ')
    missing = { at: at(DEEP / 2, y + LONG / 2, 0), line: `M${p(0, 0, 1)}L${p(1, 0, 1)}L${p(1, 1, 1)}L${p(0, 1, 1)}zM${p(1, 0, 0)}L${p(1, 1, 0)}L${p(0, 1, 0)}M${p(1, 0, 1)}L${p(1, 0, 0)}M${p(1, 1, 1)}L${p(1, 1, 0)}M${p(0, 1, 1)}L${p(0, 1, 0)}` }
  })
  const drawn = (one: World) => `<g stroke-width=".7" stroke-linejoin="round">${one.draw(u, from[0]!, from[1]!)}</g>`
  // The two crates in front are drawn again over the light and the empty place.
  return { crates: drawn(world) + signs.join(''), front: drawn(front) + close.join(''), missing, glints: sea(theme, u, [0, 0, width, height], 170, quiet) }
}
