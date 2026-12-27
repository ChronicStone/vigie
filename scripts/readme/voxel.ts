// A small world made of cubes, drawn as flat shapes in an SVG.
//
// x goes down to the right, y down to the left, z up. A cube is 4u wide on the page, its sides are 2u high, so every corner is on one
// grid of triangles. Each triangle shows one face of one cube: what is hidden is never written, and neighbours of one colour are one shape.

export type Rgb = readonly [number, number, number]
export type Light = { at: Rgb; colour: Rgb; reach: number }
type Cube = { colour: Rgb; glow: boolean }

export const rgb = (hex: string): Rgb => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16)) as unknown as Rgb
const hex = (colour: number[]) => `#${colour.map((it) => Math.max(0, Math.min(255, Math.round(it))).toString(16).padStart(2, '0')).join('')}`
const id = (x: number, y: number, z: number) => (x + 512) * 1048576 + (y + 512) * 1024 + (z + 512)
const n = (value: number) => String(Math.round(value * 10) / 10)

/** The same number for the same place, between 0 and 1. */
export const chance = (x: number, y: number, z = 0) => {
  const it = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453
  return it - Math.floor(it)
}

/** Where the moon is, and how much of it each side takes. */
const TOWARDS: Rgb = [-0.5, 0.35, 1]
const SIDES = { top: 1, left: 0.62, right: 0.12 }

export class World {
  cubes = new Map<number, Cube>()
  lights: Light[] = []
  constructor(private theme: { sky: Rgb; moon: Rgb }) {}

  set(x: number, y: number, z: number, colour: string, glow = false) {
    this.cubes.set(id(Math.round(x), Math.round(y), Math.round(z)), { colour: rgb(colour), glow })
  }
  cut(x: number, y: number, z: number) {
    this.cubes.delete(id(x, y, z))
  }
  has(x: number, y: number, z: number) {
    return this.cubes.has(id(x, y, z))
  }
  box(x: number, y: number, z: number, wide: number, deep: number, tall: number, colour: string | ((x: number, y: number, z: number) => string | null), glow = false) {
    for (let k = z; k < z + tall; k++) for (let j = y; j < y + deep; j++) for (let i = x; i < x + wide; i++) {
      const it = typeof colour === 'string' ? colour : colour(i, j, k)
      if (it) this.set(i, j, k, it, glow)
    }
  }
  /** A round tower: `radius` may change with the height. */
  round(x: number, y: number, z: number, tall: number, radius: number | ((k: number) => number), colour: string | ((k: number, i: number, j: number) => string), glow = false) {
    for (let k = 0; k < tall; k++) {
      const r = typeof radius === 'number' ? radius : radius(k)
      for (let j = -Math.ceil(r); j <= r; j++) for (let i = -Math.ceil(r); i <= r; i++) {
        if (i * i + j * j <= r * r + 0.3) this.set(x + i, y + j, z + k, typeof colour === 'string' ? colour : colour(k, i, j), glow)
      }
    }
  }

  private shaded(x: number, y: number, z: number, side: keyof typeof SIDES) {
    const [dx, dy, dz] = side === 'top' ? [0, 0, 1] : side === 'left' ? [0, 1, 0] : [1, 0, 0]
    // Corners are darker: how many cubes stand around the face.
    let around = 0
    for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const [i, j, k] = side === 'top' ? [a, b, 0] : side === 'left' ? [a, 0, b] : [0, a, b]
      if (this.has(x + dx + i, y + dy + j, z + dz + k)) around++
    }
    let moon = SIDES[side]
    for (let step = 1; step < 34 && moon; step++) {
      const i = Math.round(x + dx * 0.6 + TOWARDS[0] * step), j = Math.round(y + dy * 0.6 + TOWARDS[1] * step), k = Math.round(z + dz * 0.6 + TOWARDS[2] * step)
      if ((i !== x || j !== y || k !== z) && this.has(i, j, k)) moon = 0
    }
    const light = this.theme.sky.map((it, at) => it * (1 - around * 0.1) * (side === 'top' ? 1 : side === 'left' ? 0.86 : 0.7) + this.theme.moon[at]! * moon)
    for (const { at: [lx, ly, lz], colour, reach } of this.lights) {
      const to = [lx - x, ly - y, lz - z], far = Math.hypot(...to) || 1
      if (far > reach) continue
      const facing = Math.max(0, (to[0]! * dx + to[1]! * dy + to[2]! * dz) / far) * 0.8 + 0.2
      const strong = (1 - far / reach) ** 1.5 * facing
      for (let c = 0; c < 3; c++) light[c]! += colour[c]! * strong
    }
    return light.map((it) => Math.round(it * 14) / 14)
  }

  /** The shapes, with the corner of cube 0,0,0 at `left`,`top`. */
  draw(u: number, left: number, top: number) {
    const seen = new Map<string, { far: number; colour: string }>()
    for (const [key, { colour, glow }] of this.cubes) {
      const x = Math.floor(key / 1048576) - 512, y = Math.floor((key % 1048576) / 1024) - 512, z = (key % 1024) - 512, far = x + y + z
      const column = x - y, row = x + y - 2 * z
      const faces = [['top', 0, 0, 1, z + 1], ['left', 0, 1, 0, 0], ['right', 1, 0, 0, 0]] as const
      for (const [side, dx, dy, dz] of faces) {
        if (this.has(x + dx, y + dy, z + dz)) continue
        let ink: string | undefined
        const places = side === 'top' ? [[column - 1, row + 1], [column, row + 1]] : side === 'left' ? [[column - 1, row + 2], [column - 1, row + 3]] : [[column, row + 2], [column, row + 3]]
        for (const [c, r] of places) {
          const place = `${c},${r}`, before = seen.get(place)
          if (before && before.far >= far) continue
          ink ??= hex(glow ? colour.map((it) => it * (side === 'top' ? 1 : side === 'left' ? 0.94 : 0.86)) : this.shaded(x, y, z, side).map((it, at) => it * colour[at]!))
          seen.set(place, { far, colour: ink })
        }
      }
    }
    const columns = new Map<number, [number, string][]>()
    for (const [place, { colour }] of seen) {
      const [c, r] = place.split(',').map(Number) as [number, number]
      if (!columns.has(c)) columns.set(c, [])
      columns.get(c)!.push([r, colour])
    }
    const paths = new Map<string, string>()
    for (const [c, list] of columns) {
      list.sort((a, b) => a[0] - b[0])
      for (let at = 0; at < list.length;) {
        const [from, colour] = list[at]!
        let to = from
        while (++at < list.length && list[at]![0] === to + 1 && list[at]![1] === colour) to++
        const single = (r: number) => (((c - r) % 2) + 2) % 2 === 0
        const x0 = left + c * 2 * u, x1 = x0 + 2 * u, l0 = single(from) ? from : from - 1, l1 = single(to) ? to : to + 1, r0 = single(from) ? from - 1 : from, r1 = single(to) ? to + 1 : to
        const y = (r: number) => top + r * u
        const down = r1 - r0 ? `v${n((r1 - r0) * u)}` : '', step = (to: number, from: number) => { const by = (to - from) * u; return by < 0 ? n(by) : ` ${n(by)}` }
        paths.set(colour, `${paths.get(colour) ?? ''}M${n(x0)} ${n(y(l0))}l${n(x1 - x0)}${step(r0, l0)}${down}l${n(x0 - x1)}${step(l1, r1)}z`)
      }
    }
    return [...paths].map(([colour, d]) => `<path fill="${colour}" stroke="${colour}" d="${d}"/>`).join('')
  }
}

/** Where the corner of a cube is on the page. */
export const place = (u: number, left: number, top: number) => (x: number, y: number, z = 0): [number, number] => [left + (x - y) * 2 * u, top + (x + y - 2 * z) * u]

/** A sign of 24 by 24 painted on a wall: `left` is the wall that looks down to the left, `right` the other, `top` the floor. */
export function painted(u: number, [x, y]: [number, number], size: number, wall: 'left' | 'right' | 'top', d: string, colour: string, more = '') {
  const s = (size * u) / 24, m = wall === 'left' ? [2 * s, s, 0, 2 * s] : wall === 'right' ? [2 * s, -s, 0, 2 * s] : [2 * s, s, -2 * s, s]
  return `<path transform="matrix(${m.map((it) => Math.round(it * 1e4) / 1e4).join(' ')} ${n(x)} ${n(y)})" fill="${colour}" d="${d}"${more}/>`
}
