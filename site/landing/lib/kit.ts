/** What every part of the page is made of. Used at build time only. */
import { DARK } from '../../../scripts/readme/things.ts'
import { type Box, type Drawing, lighthouseOf, vessel, waves } from '../world/harbour.ts'
import { block } from './code.ts'

export const GITHUB = 'https://github.com/ChronicStone/vigie'
const INSTALL = 'npx @vigiejs/cli --seed'
export const COPY = '<svg class="copy" viewBox="0 0 16 16" aria-hidden="true"><path d="M5.500 5.500h8v8h-8zM3 11V3h8"/></svg>'
export const actions = async () => `<div class="acts"><a class="b first tall" data-dark href="/docs/start/demo">Try the demo</a><button class="b tall command" data-dark type="button" data-copy="${INSTALL}" aria-label="Copy the local demo command ${INSTALL}"><code>${await block(INSTALL, 'bash')}</code>${COPY}</button></div>`
export const more = (words: string, to: string) => `<a class="more" href="${to}">${words} <span aria-hidden="true">→</span></a>`

/* Marked pure: the browser starts the page from the same files, and must not draw this again. */
const NIGHT = { ...DARK, sea: '#060608', ink: '#060608', glint: '#19191c' }
const tower = /* @__PURE__ */ lighthouseOf(NIGHT), ship = /* @__PURE__ */ vessel(NIGHT, '7781', { lit: true })
/** Where a drawing stands in a world of 1440 by 900. */
const piece = (name: string, [x, y]: [number, number], { box }: Drawing, inside: string, more = '', size = 1) => `<div class="piece ${name}" style="--x:${x};--y:${y};--w:${Math.round(box[2] * size)};--h:${Math.round(box[3] * size)}"><svg viewBox="${box.join(' ')}" aria-hidden="true">${inside}</svg>${more}</div>`
const GLOW = '<radialGradient id="glow"><stop stop-color="#fff" stop-opacity=".5"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>'

type Night = { /** How large the lighthouse and the ship are. */ size?: number; tower: [number, number]; ship: [number, number]; quiet: (x: number, y: number) => boolean; caption?: string; others?: { number: string; at: [number, number]; says: string }[] }
/** The sea at night. The first one on the page holds the drawings, the others point at them. */
export function night({ size, tower: rock, ship: at, quiet, caption = '', others = [] }: Night, first = false) {
  const sea: Box = [-500, -200, 2440, 1100]
  return `<div class="world"><svg class="sea" viewBox="0 0 1440 900" aria-hidden="true">${waves(NIGHT, sea, 330, quiet)}</svg>
${others.map(({ number, at, says }) => { const small = vessel(NIGHT, number, { u: 2, lit: true }); return piece('other', at, small, small.svg, `<span class="found">${says}</span>`) }).join('')}
${piece('tower', rock, tower, first ? `<defs>${GLOW}</defs><g id="tower">${tower.svg}</g><circle cx="280" cy="88" r="96" fill="url(#glow)"/>` : '<use href="#tower"/><circle cx="280" cy="88" r="96" fill="url(#glow)"/>', `<i class="lamp" style="left:50%;top:${((88 / tower.box[3]) * 100).toFixed(2)}%"></i>`, size)}
${piece('me', at, ship, first ? `<g id="ship">${ship.svg}</g>` : '<use href="#ship"/>', caption, size)}</div><canvas aria-hidden="true"></canvas>`
}
