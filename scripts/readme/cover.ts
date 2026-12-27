import { adonisjs, clickhouse, nestjs, nextdotjs, nuxt, opentelemetry, react, solid, svelte, tanstack, vite, vuedotjs } from './logos.ts'
import { beam, cubes, DARK, halo, island, lighthouse, night, sea, ship, tree, type Page, type Theme } from './things.ts'
import { place, World } from './voxel.ts'

const STACK = [['OpenTelemetry', opentelemetry], ['ClickHouse', clickhouse], ['AdonisJS', adonisjs], ['NestJS', nestjs]] as const
/** The frontends: `@vigiejs/web` serves whatever Vite builds, and Next.js. */
const PAGES = [react, vuedotjs, svelte, solid, tanstack, nuxt, nextdotjs, vite]

/** The name, what it is, what it works with. The lighthouse has found a ship, and the ship carries the stack. */
export function cover(theme: Theme = DARK, narrow = false): Page {
  const width = narrow ? 660 : 1280, height = narrow ? 1040 : 640, u = 3, [left, top] = narrow ? [450, 640] : [1010, 336]
  const world = new World(theme), at = place(u, left, top)
  island(theme, world, 0, 0, 20, 18, 5)
  const lamp = lighthouse(theme, world, -4, -4, 5)
  for (const [x, y, s] of [[-15, 6, 3], [-10, 10, 4], [14, -8, 4], [9, -12, 3], [12, 3, 3], [6, 11, 4]] as const) tree(theme, world, x, y, 5, s)
  const [sx, sy] = narrow ? [-24, 42] : [-24, 58]
  const signs = ship(theme, world, at, u, sx, sy, [opentelemetry, clickhouse, adonisjs, nestjs])
  world.lights.push({ at: [lamp.x, lamp.y + 3, lamp.z], colour: theme.lamp, reach: 55 }, { at: [sx + 28, sy + 28, 34], colour: theme.soft, reach: 62 })
  const lit = at(lamp.x, lamp.y, lamp.z), to = at(sx + 26, sy + 4, 8), text = (x: number, y: number) => (narrow ? y < 290 : x < 656 && y < 336) || (narrow ? y > 870 : x < 470 && y > 420)
  const size = narrow ? { name: 150, line: 34, y: 150, first: 222, second: 268, stack: 892 } : { name: 168, line: 33, y: 176, first: 266, second: 309, stack: 440 }
  const x0 = narrow ? 40 : 68
  const logos = STACK.map(([name, d], i) => {
    const columns = 2, x = x0 + (i % columns) * (narrow ? 300 : 206), y = size.stack + Math.floor(i / columns) * 50
    return `<path transform="translate(${x} ${y}) scale(1.17)" fill="${theme.text}" d="${d}"/><text x="${x + 40}" y="${y + 21}" font-size="21" font-weight="500" fill="${theme.text}">${name}</text>`
  }).join('') + PAGES.map((d, i) => `<path transform="translate(${x0 + i * (narrow ? 58 : 47)} ${size.stack + 104}) scale(${narrow ? 1.35 : 1.17})" fill="${theme.text}" d="${d}"/>`).join('')
  return { width, height, about: 'Vigie. Logs, traces, jobs and web analytics. OpenTelemetry native, on your own server. A lighthouse lights a ship that carries the logos of OpenTelemetry, ClickHouse, AdonisJS and NestJS. Beside it, those of the frontends: React, Vue, Svelte, Solid, TanStack, Nuxt, Next.js and Vite.', body: `${night(theme, width, height)}${sea(theme, u, [0, 0, width, height], 150, text)}${beam(theme, lit, to, narrow ? 110 : 116, (x, y) => !text(x, y))}${cubes(world.draw(u, left, top))}${signs}${halo(lit)}
<text x="${x0 - 8}" y="${size.y}" font-size="${size.name}" font-weight="700" fill="${theme.text}" letter-spacing="-.045em">Vigie</text>
<text x="${x0}" y="${size.first}" font-size="${size.line}" font-weight="500" fill="${theme.text}">Logs, traces, jobs and web analytics.</text>
<text x="${x0}" y="${size.second}" font-size="${size.line}" font-weight="500" fill="${theme.quiet}">OpenTelemetry native, on your server.</text>${logos}` }
}
export const coverPhone = (theme?: Theme) => cover(theme, true)
