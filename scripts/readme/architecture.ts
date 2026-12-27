import { adonisjs, clickhouse, discord, modelcontextprotocol, nestjs, nextdotjs, opentelemetry, python, react, slack, svelte, vuedotjs } from './logos.ts'
import { DARK, type Page, type Theme } from './things.ts'

const SENDS = [react, vuedotjs, svelte, nextdotjs, adonisjs, nestjs, python, opentelemetry]
const MAIL = 'M1 4h22v16H1zM3 7v11h18V7l-9 7z', SCREEN = 'M1 3h22v15h-9v2h4v2H6v-2h4v-2H1zM3 5v11h18V5zM5 11h2v3H5zM9 8h2v6H9zM13 10h2v4h-2zM17 7h2v7h-2z', BOARD = 'M1 3h22v18H1zM3 5v14h18V5zM5 7h3v2H5zM10 7h9v2h-9zM5 11h3v2H5zM10 11h7v2h-7zM5 15h3v2H5zM10 15h9v2h-9z'

/**
 * Each square is an event. It leaves your stack, has its key checked and its secrets masked, waits for a batch, and is written in the columns
 * of ClickHouse. A phone reads the same from top to bottom.
 */
export function architecture(theme: Theme = DARK, narrow = false): Page {
  const width = narrow ? 660 : 1280, height = narrow ? 1250 : 560, middle = narrow ? 330 : 280
  // `along` is the way the events go, `across` the distance from the middle.
  const at = (along: number, across: number): [number, number] => (narrow ? [middle + across, along] : [along, middle + across])
  const xy = (along: number, across: number) => at(along, across).join(' ')
  const line = (d: string, colour: string, dash: string, name = '', size = 7) => `<path class="${name}" d="${d}" fill="none" stroke="${colour}" stroke-width="${size}" stroke-dasharray="${dash}"/>`
  const text = (along: number, across: number, words: string, { colour = theme.quiet, size = 19, mono = false, anchor = 'middle', weight = 500, dx = 0, dy = 0 } = {}) => { const [x, y] = at(along, across); return `<text x="${x + dx}" y="${y + dy}" font-size="${size}" font-weight="${weight}" fill="${colour}" text-anchor="${anchor}"${mono ? ' class="m"' : ''}>${words}</text>` }
  const logo = (along: number, across: number, d: string, size = 30, colour = theme.text) => { const [x, y] = at(along, across); return `<path transform="translate(${x - size / 2} ${y - size / 2}) scale(${size / 24})" fill="${colour}" d="${d}"/>` }
  const squares = (list: [number, number][], size: number) => list.map(([x, y]) => `M${x - size / 2} ${y - size / 2}h${size}v${size}h-${size}z`).join('')

  const from = 60, enter = 392, key = 452, mask = 560, batch = 668, store = 850, leave = narrow ? 985 : 985, out = narrow ? 1165 : 1120, LANE = 15
  const lanes = SENDS.map((_, k) => k - (SENDS.length - 1) / 2)
  const PERIOD = 84, spread = narrow ? 80 : 60

  // From your stack to the door, each at its own pace.
  const arrive = lanes.map((k, i) => {
    const a = k * spread, b = k * LANE, d = `M${xy(from + 34, a)}C${xy(enter - 150, a)} ${xy(enter - 150, b)} ${xy(enter, b)}`
    const dash = [`7 35 7 35`, `7 21 7 49`, `7 63 7 7`, `7 14 7 56`][i % 4]!
    return `<path d="${d}" fill="none" stroke="${theme.lit}" stroke-opacity="${theme.way}"/>${line(d, theme.text, dash, `run r${i % 4}`)}`
  }).join('')
  // Inside: behind the key an event belongs to a project (blue). One in three carries a secret (red), and leaves the mask without it.
  const inside = lanes.map((k, i) => {
    const b = k * LANE, go = (x: number, y: number) => `M${xy(x, b)}L${xy(y, b)}`, secret = i % 3 === 1, pace = `run r${(i * 3) % 4}`
    return line(go(enter, key - 7), theme.text, '7 35', pace) + line(go(key + 7, mask - 7), secret ? theme.bad : theme.blue, '7 35', pace) + line(go(mask + 7, batch - 7), theme.blue, '7 35', pace) + (secret ? line(go(mask + 7, batch - 7), theme.sea, '3 39', `${pace} hole`, 3) : '')
  }).join('')
  const gate = (along: number, name: string) => {
    const [x0, y0] = at(along, -78), [x1, y1] = at(along, 78)
    return `<path d="M${x0} ${y0}L${x1} ${y1}" stroke="${theme.text}" stroke-width="3"/>${narrow ? text(along, 92, name, { colour: theme.text, mono: true, anchor: 'start', dy: 6 }) : text(along, -94, name, { colour: theme.text, mono: true })}`
  }
  // A batch fills, column by column, then goes in one piece.
  const columns = Array.from({ length: 4 }, (_, c) => `<path class="fill f${c}" fill="${theme.blue}" d="${squares(lanes.map((k) => at(batch + 22 + c * 13, k * 13)), 9)}"/>`).join('')
  const block = `<g class="batch">${columns}</g>`

  // ClickHouse, a table in columns
  const [sx, sy] = at(store, 0), PITCH = 14, tall = [9, 9, 9, 9, 0, 7, 7, 7, 7, 7, 0, 5, 5, 5], base = sy + 62
  const cells = [0, 1].map((shade) => tall.flatMap((count, c) => Array.from({ length: count }, (_, r): [number, number] => [sx - ((tall.length - 1) / 2 - c) * PITCH, base - r * PITCH]).filter((_, r) => ((r + c * 2) % 3 === 0) === (shade === 0)))) as [number, number][][]
  const landed = tall.flatMap((count, c): [number, number][] => (count ? [[sx - ((tall.length - 1) / 2 - c) * PITCH, base - count * PITCH]] : []))
  const under = (c: number, name: string) => `<text class="m" x="${sx - ((tall.length - 1) / 2 - c) * PITCH}" y="${base + 32}" font-size="16" fill="${theme.quiet}" text-anchor="middle">${name}</text>`
  const table = `<path fill="${theme.text}" d="${squares(cells[0]!, 11)}"/><path fill="${theme.pale}" d="${squares(cells[1]!, 11)}"/><path class="land" fill="${theme.blue}" d="${squares(landed, 11)}"/>${under(1.5, 'logs')}${under(7, 'traces')}${under(12.2, 'metrics')}`

  // When ClickHouse is away, the batch waits on the disk.
  const wait = narrow ? '' : `<path d="M${batch + 42} ${sy + 62}V${sy + 150}H${store}V${base + 48}" fill="none" stroke="${theme.quiet}" stroke-width="2" stroke-dasharray="3 6"/><rect x="${batch + 62}" y="${sy + 132}" width="100" height="36" fill="${theme.sea}"/>${text(0, 0, 'disk', { mono: true, size: 17 }).replace(/x="[^"]*" y="[^"]*"/, `x="${batch + 112}" y="${sy + 156}"`)}`

  const outs = [[-165, 'Dashboards', [SCREEN]], [-55, 'Alerts', [slack, discord, MAIL]], [55, 'Agents', [modelcontextprotocol]], [165, 'Status page', [BOARD]]] as const
  const leaving = outs.map(([b], k) => {
    const start = (k - 1.5) * 24, d = `M${xy(leave - 20, start)}C${xy(leave + 60, start)} ${xy(leave + 40, narrow ? b * 1.35 : b)} ${xy(out - 34, narrow ? b * 1.35 : b)}`
    return `<path d="${d}" fill="none" stroke="${theme.lit}" stroke-opacity="${theme.way}"/>${line(d, k === 1 ? theme.bad : theme.blue, '7 35', `run r${k}`)}`
  }).join('')
  const ends = outs.map(([b, name, signs]) => {
    if (narrow) return signs.map((d, i) => logo(out, b * 1.35 + (i - (signs.length - 1) / 2) * 34, d, 27)).join('') + text(out, b * 1.35, name, { colour: theme.text, size: 22, dy: 46 })
    return signs.map((d, i) => logo(out + i * 38, b, d, 28)).join('') + text(out - 14, b, name, { colour: theme.text, size: 20, anchor: 'start', dy: 44 })
  }).join('')

  // Corners around what runs on your server
  const [ax, ay] = at(enter - 20, narrow ? -300 : -232), [bx, by] = at(leave - 8, narrow ? 300 : 232), c = 22
  const frame = `<path fill="none" stroke="${theme.quiet}" stroke-width="2" d="M${ax} ${ay + c}V${ay}H${ax + c}M${bx - c} ${ay}H${bx}V${ay + c}M${bx} ${by - c}V${by}H${bx - c}M${ax + c} ${by}H${ax}V${by - c}"/>`
  const heads = narrow
    ? `<text x="${ax + 20}" y="${ay + 40}" font-size="25" font-weight="600" fill="${theme.text}">Vigie</text><g transform="translate(${ax + 20} ${sy - 96})"><path transform="scale(1)" fill="${theme.text}" d="${clickhouse}"/><text x="34" y="20" font-size="25" font-weight="600" fill="${theme.text}">ClickHouse</text></g><text class="m" x="${bx - 20}" y="${ay + 38}" text-anchor="end" font-size="18" fill="${theme.quiet}">your server</text>`
    : `<text x="${ax + 24}" y="${ay + 42}" font-size="25" font-weight="600" fill="${theme.text}">Vigie</text><g transform="translate(${sx - 90} ${ay + 22})"><path fill="${theme.text}" d="${clickhouse}"/><text x="34" y="20" font-size="25" font-weight="600" fill="${theme.text}">ClickHouse</text></g><text class="m" x="${ax + 24}" y="${by - 20}" font-size="17" fill="${theme.quiet}">your server, 1 GB</text>`
  const port = narrow ? text(enter - 48, 92, 'OTLP', { mono: true, colour: theme.text, anchor: 'start' }) : text(enter - 84, -116, 'OTLP', { mono: true, colour: theme.text })

  const style = `.run{animation:run 2.4s linear infinite}@keyframes run{to{stroke-dashoffset:-${PERIOD}}}.r1{animation-duration:3s}.r2{animation-duration:2s}.r3{animation-duration:3.6s}
.hole{stroke-dashoffset:-2}.fill{animation:fill 3.2s steps(1) infinite}@keyframes fill{0%{opacity:0}20%{opacity:1}100%{opacity:1}}${[0, 1, 2, 3].map((k) => `.f${k}{animation-name:fill${k}}@keyframes fill${k}{0%{opacity:0}${15 + k * 15}%{opacity:1}}`).join('')}
.batch{animation:batch 3.2s cubic-bezier(.5,0,.2,1) infinite}@keyframes batch{0%,74%{transform:none;opacity:1}92%{transform:translate(${narrow ? '0,46px' : '46px,0'});opacity:0}100%{transform:none;opacity:0}}
.land{animation:land 3.2s steps(1) infinite}@keyframes land{0%{opacity:1}30%{opacity:0}90%{opacity:1}}`
  return { width, height, style, about: 'How an event travels. React, Vue, Svelte, Next.js, AdonisJS, NestJS, Python and anything with OpenTelemetry send over OTLP to Vigie on your server. Vigie checks the key, masks secrets and writes in batches to the columns of ClickHouse: logs, traces, metrics. Dashboards, alerts, agents and a status page read from it.', body: `<rect width="${width}" height="${height}" fill="${theme.sea}"/>${frame}${arrive}${inside}${gate(key, 'key')}${gate(mask, 'mask')}${gate(batch, 'batch')}${block}${table}${wait}${leaving}${ends}${SENDS.map((d, i) => logo(from, lanes[i]! * spread, d)).join('')}${heads}${port}` }
}
