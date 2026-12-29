/** The quay at noon: the crates that came, in their order, and the place of the ones that did not. */
import { LIGHT, sea, type Theme } from '../../../scripts/readme/things.ts'
import { FIGURES } from './harbour.ts'
import { painted, place, World } from '../../../scripts/readme/voxel.ts'

const number = (it: string) => [...it].map((one, k) => FIGURES[one]!.split('|').flatMap((row, y) => [...row].map((on, x) => (on === '#' ? `M${k * 6 + x} ${y}h1v1h-1z` : ''))).join('')).join('')

const LONG = 29, DEEP = 11, HIGH = 11, GAP = 3, u = 4

/** A place on the quay: its number, where to write under it, and for one that is empty its outline and its floor. */
export type Berth = { number: string; under: [number, number]; empty?: { line: string; sign: string; floor: [number, number] } }

/** `came`: the crates that stand there. `awaited`: those whose place is empty. */
export function quay({ came, awaited, from, wide, theme = LIGHT, quiet }: { came: string[]; awaited: string[]; from: [number, number]; /** How far the picture goes to the right, for a large screen. */ wide: number; theme?: Theme; quiet: (x: number, y: number) => boolean }) {
  const world = new World(theme), at = place(u, ...from), signs: string[] = [], all = [...came, ...awaited], end = all.length * (LONG + GAP) + GAP
  world.box(-3, -end + 1, -3, DEEP + 7, end, 3, theme.grass[0]!)
  const berths = all.map((it, k): Berth => {
    const y = -(k + 1) * (LONG + GAP) + 1, sign = at(DEEP, y + LONG - 3, HIGH - 2), under = at(DEEP + 6, y + LONG - 4, -4)
    if (k < came.length) {
      world.box(0, y, 0, DEEP, LONG, HIGH, theme.white)
      for (const edge of [y, y + LONG - 1]) world.box(DEEP, edge, 0, 1, 1, HIGH, theme.band)
      signs.push(painted(u, sign, 24, 'right', number(it), theme.ink))
      return { number: it, under }
    }
    const p = (x: number, j: number, h: number) => at(x ? DEEP : 0, y + (j ? LONG : 0), h ? HIGH : 0).join(' ')
    const line = `M${p(0, 0, 1)}L${p(1, 0, 1)}L${p(1, 1, 1)}L${p(0, 1, 1)}zM${p(1, 0, 0)}L${p(1, 1, 0)}L${p(0, 1, 0)}M${p(1, 0, 1)}L${p(1, 0, 0)}M${p(1, 1, 1)}L${p(1, 1, 0)}M${p(0, 1, 1)}L${p(0, 1, 0)}`
    return { number: it, under, empty: { line, sign: painted(u, sign, 24, 'right', number(it), 'currentColor'), floor: at(DEEP / 2, y + LONG / 2, 4) } }
  })
  return { svg: `${sea(theme, u, [0, 0, wide, 900], 230, quiet)}<g stroke-width=".7" stroke-linejoin="round">${world.draw(u, ...from)}</g>${signs.join('')}`, berths }
}
