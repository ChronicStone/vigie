// What stands in the world of the README: the lighthouse, its rock, trees, blocks with a sign.
// Black, white and greys as everywhere in Vigie. Blue is what moves, red is what stopped.
import { chance, painted, type Rgb, type World } from './voxel.ts'

export const DARK = { sea: '#0a0a0a', glint: '#1d1d1d', sky: [0.62, 0.62, 0.62] as Rgb, moon: [0.42, 0.42, 0.42] as Rgb, lamp: [0.95, 0.95, 0.95] as Rgb, soft: [0.35, 0.35, 0.35] as Rgb, grass: ['#2e2e2e', '#2a2a2a', '#323232'], rock: ['#1d1d1d', '#1a1a1a', '#212121'], sand: ['#3d3d3d', '#383838'], tree: ['#454545', '#4c4c4c', '#404040'], trunk: '#262626', white: '#f2f2f2', band: '#4a4a4a', dark: '#1b1b1b', grey: '#5a5a5a', pale: '#9a9a9a', ink: '#0a0a0a', lit: '#ffffff', text: '#ffffff', quiet: '#8f8f8f', blue: '#4a9eff', bad: '#ff8a98', way: 0.09 }
export type Theme = typeof DARK
export const LIGHT: Theme = { sea: '#ffffff', glint: '#ececec', sky: [0.84, 0.84, 0.84], moon: [0.2, 0.2, 0.2], lamp: [0.1, 0.1, 0.1], soft: [0.05, 0.05, 0.05], grass: ['#e9e9e9', '#e4e4e4', '#ededed'], rock: ['#c9c9c9', '#c3c3c3', '#cfcfcf'], sand: ['#dadada', '#d4d4d4'], tree: ['#a9a9a9', '#b0b0b0', '#a2a2a2'], trunk: '#8a8a8a', white: '#1c1c1c', band: '#8e8e8e', dark: '#f4f4f4', grey: '#8a8a8a', pale: '#6d6d6d', ink: '#ffffff', lit: '#000000', text: '#000000', quiet: '#6b6b6b', blue: '#0a72ef', bad: '#e0586a', way: 0.07 }

const pick = (list: string[], x: number, y: number, z = 0) => list[Math.floor(chance(x, y, z) * list.length)]!

/** An island with a beach, uneven on its edge. Its ground is at z = `tall`. */
export function island(theme: Theme, world: World, x: number, y: number, wide: number, deep: number, tall: number, { beach = 2, square = 2.6} = {}) {
  for (let j = -deep - beach; j <= deep + beach; j++) for (let i = -wide - beach; i <= wide + beach; i++) {
    const wave = Math.sin(i * 0.55 + x) * 0.03 + Math.cos(j * 0.6 + y) * 0.03
    const land = (Math.abs(i / wide) ** square + Math.abs(j / deep) ** square) ** (1 / square) + wave
    const sand = (Math.abs(i / (wide + beach)) ** square + Math.abs(j / (deep + beach)) ** square) ** (1 / square) + wave
    if (land <= 1) {
      for (let k = 0; k < tall - 1; k++) world.set(x + i, y + j, k, pick(theme.rock, x + i, y + j, k))
      world.set(x + i, y + j, tall - 1, pick(theme.grass, x + i, y + j))
    } else if (sand <= 1) world.set(x + i, y + j, 0, pick(theme.sand, x + i, y + j))
  }
}

export function tree(theme: Theme, world: World, x: number, y: number, z: number, size = 3) {
  world.box(x, y, z, 1, 1, 2, theme.trunk)
  for (let k = 0; k < size; k++) world.round(x, y, z + 2 + k * 2, 2, size - k - 0.3, (at, i, j) => pick(theme.tree, x + i, y + j, at + k))
}

export function lighthouse(theme: Theme, world: World, x: number, y: number, z: number, { bands = 5, high = 6, radius = 5 } = {}) {
  const tall = bands * high
  world.round(x, y, z, 2, radius + 2, theme.grey)
  world.round(x, y, z + 2, tall, (k) => (k < tall / 2 ? radius : radius - 1), (k) => (Math.floor(k / high) % 2 ? theme.band : theme.white))
  for (const k of [8, 20]) world.box(x, y + radius - (k >= tall / 2 ? 1 : 0), z + 2 + k, 1, 1, 3, theme.lit, true)
  world.box(x - 1, y + radius, z + 2, 3, 1, 5, theme.dark)
  const top = z + 2 + tall
  world.round(x, y, top, 1, radius + 1, theme.grey)
  world.round(x, y, top + 1, 5, 2.9, theme.lit, true)
  for (const [i, j] of [[-2, 2], [2, 2], [2, -2]] as const) world.box(x + i, y + j, top + 1, 1, 1, 5, theme.grey)
  for (const [k, r] of [4, 3, 2, 1].entries()) world.round(x, y, top + 6 + k, 1, r, theme.band)
  world.box(x, y, top + 10, 1, 1, 2, theme.pale)
  return { x, y, z: top + 3 }
}

/** Glints on the sea, that come and go. Drawn under the world. */
export function sea(theme: Theme, u: number, box: [number, number, number, number], many: number, far: (x: number, y: number) => boolean, seed = 1) {
  const waves = ['', '', '']
  for (let k = 0; k < many; k++) {
    const x = box[0] + chance(k, seed) * (box[2] - box[0]), y = box[1] + chance(seed, k, 3) * (box[3] - box[1])
    if (far(x, y)) continue
    const i = 1 + Math.floor(chance(k, k, seed) * 4)
    waves[k % 3] += `M${Math.round(x)} ${Math.round(y)}l${2 * u * i} ${u * i}l${2 * u} ${-u}l${-2 * u * i} ${-u * i}z`
  }
  return waves.map((d, k) => `<path class="glint g${k}" fill="${theme.glint}" d="${d}"/>`).join('')
}

type At = (x: number, y: number, z?: number) => [number, number]
export type Page = { width: number; height: number; about: string; body: string; style?: string }

/** The sea, and the light with its halo, for every drawing. */
export const night = (theme: Theme, width: number, height: number) => `<defs><radialGradient id="halo"><stop stop-color="${theme.lit}" stop-opacity=".5"/><stop offset="1" stop-color="${theme.lit}" stop-opacity="0"/></radialGradient></defs><rect width="${width}" height="${height}" fill="${theme.sea}"/>`
export const cubes = (inside: string) => `<g stroke-width=".7" stroke-linejoin="round">${inside}</g>`


/** The light, in squares as on the site: from the lamp to what it shows, brighter in waves. */
export function beam(theme: Theme, [fx, fy]: [number, number], [tx, ty]: [number, number], wide: number, free: (x: number, y: number) => boolean) {
  const angle = Math.atan2(ty - fy, tx - fx), cos = Math.cos(angle), sin = Math.sin(angle), far = Math.hypot(tx - fx, ty - fy), gap = 14, waves = Array.from({ length: 8 }, () => '')
  for (let y = 7; y < 2000; y += gap) for (let x = 7; x < 1300; x += gap) {
    const dx = x - fx, dy = y - fy, along = dx * cos + dy * sin, part = along / far
    if (along < 34 || part > 1 || Math.abs(dy * cos - dx * sin) > 12 + wide * part || !free(x, y)) continue
    const size = part < 0.2 ? 8 : part < 0.4 ? 7 : part < 0.6 ? 6 : part < 0.8 ? 5 : 4
    waves[Math.floor(part * 24) % 8] += `M${x - size / 2} ${y - size / 2}h${size}v${size}h-${size}z`
  }
  return waves.map((d, k) => `<path class="w w${k}" fill="${theme.lit}" d="${d}"/>`).join('')
}
export const halo = ([x, y]: [number, number], size = 66) => `<circle cx="${x}" cy="${y}" r="${size}" fill="url(#halo)"/>`

/** A cargo ship along x. Gives back the signs of its crates. */
export function ship(theme: Theme, world: World, at: At, u: number, x: number, y: number, load: readonly string[], size = 9) {
  const deep = 9, long = load.length * (size + 1) + 17
  for (let k = 0; k < 6; k++) for (let i = 0; i < long; i++) for (let j = 0; j < deep; j++) {
    const nose = Math.max(0, i - (long - 6) + (5 - k) * 0.7), side = Math.abs(j - (deep - 1) / 2)
    if (side <= (deep - 1) / 2 - nose * 0.8) world.set(x + i, y + j, k, k === 5 ? theme.white : theme.grey)
  }
  world.box(x + 1, y + 1, 6, 7, deep - 2, 8, theme.white)
  for (const i of [2, 4, 6]) world.box(x + i, y + deep - 2, 10, 1, 1, 2, theme.ink, true)
  world.box(x + 3, y + 3, 14, 2, 2, 3, theme.pale)
  return load.map((sign, k) => {
    const left = x + 10 + k * (size + 1)
    world.box(left, y + 1, 6, size, deep - 2, 8, theme.white)
    return painted(u, at(left + 1, y + deep - 1, 13), size - 2, 'left', sign, theme.ink)
  }).join('')
}
