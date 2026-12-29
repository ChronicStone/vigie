/**
 * The night at sea, in cubes: the lighthouse of the README, and the ship of order 7781 that waits for its light.
 * Drawn once, when the site is built. What moves on it (the light, the glints, a boat that goes by) is in light.ts.
 */
import { island, lighthouse, sea, tree, type Theme } from '../../../scripts/readme/things.ts'
import { painted, place, World } from '../../../scripts/readme/voxel.ts'

/** Figures of five squares by seven. */
export const FIGURES: Record<string, string> = { 0: '.###.|#...#|#...#|#...#|#...#|#...#|.###.', 1: '..#..|.##..|..#..|..#..|..#..|..#..|.###.', 2: '.###.|#...#|....#|...#.|..#..|.#...|#####', 3: '.###.|#...#|....#|..##.|....#|#...#|.###.', 4: '...#.|..##.|.#.#.|#..#.|#####|...#.|...#.', 5: '#####|#....|####.|....#|....#|#...#|.###.', 6: '..##.|.#...|#....|####.|#...#|#...#|.###.', 7: '#####|....#|...#.|..#..|..#..|..#..|..#..', 8: '.###.|#...#|#...#|.###.|#...#|#...#|.###.', 9: '.###.|#...#|#...#|.####|....#|...#.|.##..' }
/** A figure on the wall of a crate, in the 24 by 24 of a sign. */
const sign = (figure: string) => FIGURES[figure]!.split('|').flatMap((row, y) => [...row].map((on, x) => (on === '#' ? `M${4.5 + x * 3} ${1.5 + y * 3}h3v3h-3z` : ''))).join('')

type Boat = { x: number; y: number; number: string; size?: number; lit?: boolean; sign?: string }
function cargo(theme: Theme, world: World, at: ReturnType<typeof place>, u: number, { x, y, number, size = 9, lit = false, sign: ink = theme.ink }: Boat) {
  const deep = 9, long = number.length * (size + 1) + 17, hull = lit ? theme.grey : '#3d3d3d', deck = lit ? theme.white : '#8a8a8a', crate = lit ? theme.white : '#6e6e6e'
  for (let k = 0; k < 6; k++) for (let i = 0; i < long; i++) for (let j = 0; j < deep; j++) {
    const nose = Math.max(0, i - (long - 6) + (5 - k) * 0.7)
    if (Math.abs(j - 4) <= 4 - nose * 0.8) world.set(x + i, y + j, k, k === 5 ? deck : hull)
  }
  world.box(x + 1, y + 1, 6, 7, deep - 2, 8, deck)
  for (const i of [2, 4, 6]) world.box(x + i, y + deep - 2, 10, 1, 1, 2, theme.ink, true)
  world.box(x + 3, y + 3, 14, 2, 2, 3, theme.pale)
  return [...number].map((figure, k) => {
    const left = x + 10 + k * (size + 1)
    world.box(left, y + 1, 6, size, deep - 2, 8, crate)
    return painted(u, at(left + 1, y + deep - 1, 13), size - 2, 'left', sign(figure), ink)
  }).join('')
}

const cubes = (inside: string) => `<g stroke-width=".7" stroke-linejoin="round">${inside}</g>`

export type Box = readonly [x: number, y: number, width: number, height: number]
export type Drawing = { svg: string; box: Box }

/** The lighthouse on its island, and where its lamp is. */
export function lighthouseOf(theme: Theme, u = 4): Drawing & { lamp: [number, number] } {
  const world = new World(theme), left = 280, top = 440, at = place(u, left, top)
  island(theme, world, 0, 0, 20, 18, 5)
  const lamp = lighthouse(theme, world, -4, -4, 5)
  for (const [x, y, s] of [[-15, 6, 3], [-10, 10, 4], [14, -8, 4], [9, -12, 3], [12, 3, 3], [6, 11, 4]] as const) tree(theme, world, x, y, 5, s)
  world.lights.push({ at: [lamp.x, lamp.y + 3, lamp.z], colour: theme.lamp, reach: 55 })
  return { svg: cubes(world.draw(u, left, top)), box: [0, 0, 560, 600], lamp: at(lamp.x, lamp.y, lamp.z) }
}
/** A ship with a number on its crates, in a box that fits it. `lit`: white, under the light. */
export function vessel(theme: Theme, number: string, { u = 4, lit = false } = {}): Drawing {
  const world = new World(theme), long = number.length * 10 + 17, left = 20 * u, top = 36 * u, at = place(u, left, top)
  if (lit) world.lights.push({ at: [30, 26, 34], colour: theme.soft, reach: 62 })
  const signs = cargo(theme, world, at, u, { x: 0, y: 0, number, lit })
  return { svg: cubes(world.draw(u, left, top)) + signs, box: [0, 0, (long * 2 + 22) * u, (long + 48) * u] }
}
export const waves = (theme: Theme, box: Box, many: number, quiet: (x: number, y: number) => boolean) => sea(theme, 4, [box[0], box[1], box[0] + box[2], box[1] + box[3]], many, quiet)
