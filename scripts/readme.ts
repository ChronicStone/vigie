/**
 * The pictures of README.md: the cover, the trace of one order, and the way of an event through Vigie. One run writes them all, dark and light, wide and
 * for a phone:
 *
 *     bun scripts/readme.ts
 *
 * The cover is a scene made of cubes (readme/voxel.ts). In the two others a square is an event, or a moment of a step.
 * GitHub plays what moves in an SVG; somebody who asked for less movement sees it still.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { architecture } from './readme/architecture.ts'
import { cover } from './readme/cover.ts'
import { DARK, LIGHT, type Page } from './readme/things.ts'
import { trace } from './readme/trace.ts'

const OUT = new URL('../.github/readme/', import.meta.url)
const FONT = readFileSync(new URL('../site/public/fonts/host-grotesk.woff2', import.meta.url)).toString('base64')

const MONO = readFileSync(new URL('../site/public/fonts/geist-mono.woff2', import.meta.url)).toString('base64')

const MOVES = `.w{animation:w 3.2s linear infinite}${Array.from({ length: 8 }, (_, at) => `.w${at}{animation-delay:${Math.round((at * 0.4 - 3.2) * 10) / 10}s}`).join('')}@keyframes w{0%,100%{opacity:1}50%{opacity:.55}}
.glint{animation:t 6s steps(1) infinite}.g1{animation-delay:-2s}.g2{animation-delay:-4s}@keyframes t{0%{opacity:1}66%{opacity:0}}`

const file = ({ width, height, about, body, style = '' }: Page) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-labelledby="d"><desc id="d">${about}</desc><style>
@font-face{font-family:H;src:url(data:font/woff2;base64,${FONT}) format("woff2");font-weight:300 800}
${body.includes('class="m"') ? `@font-face{font-family:M;src:url(data:font/woff2;base64,${MONO}) format("woff2");font-weight:100 900}` : ''}
text{font-family:H,system-ui,-apple-system,"Segoe UI",sans-serif}.m{font-family:M,ui-monospace,monospace}
${MOVES}
${style}
@media (prefers-reduced-motion:reduce){*{animation:none!important}}
</style>${body}</svg>\n`

mkdirSync(OUT, { recursive: true })
for (const [name, draw] of Object.entries({ cover, trace, architecture })) {
  for (const [size, narrow] of [['', false], ['-phone', true]] as const) {
    for (const [end, theme] of [['', DARK], ['-light', LIGHT]] as const) writeFileSync(new URL(`${name}${size}${end}.svg`, OUT), file(draw(theme, narrow)))
  }
}
