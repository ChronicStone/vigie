/** The way of an event, from the code to the store. The same drawing as the README, made by the same file. */
import { architecture } from '../../../scripts/readme/architecture.ts'
import { DARK } from '../../../scripts/readme/things.ts'
import { more } from '../lib/kit.ts'

const NOTES = [
  ['Mask sensitive fields', 'Vigie masks known secrets before writing to ClickHouse. Add your own fields. During startup, raw data can wait on disk.'],
  ['Retry failed writes', 'If ClickHouse is unavailable, Vigie queues batches on disk for retry. The queue has a size limit.'],
  ['Set retention by project', 'Vigie keeps logs for 90 days and traces and metrics for 30 days by default. SQLite stores accounts and settings.'],
] as const

function flow(narrow: boolean) {
  const { width, height, style = '', body } = architecture({ ...DARK, sea: '#060608', ink: '#060608', blue: '#3b9eff', bad: '#ff6b81', quiet: '#8e8f98' }, narrow), name = narrow ? 'tall' : 'wide'
  // Two drawings on one page: the moves of each keep to themselves. How big a server must be is not for a drawing to promise.
  const own = style.replace(/@keyframes (\w+)/g, `@keyframes ${name}-$1`).replace(/animation:(\w+)/g, `animation:${name}-$1`).replace(/animation-name:(\w+)/g, `animation-name:${name}-$1`).replace(/(^|[}\n])(\.[\w-]+)(?=\{)/g, `$1.flow.${name} $2`)
  return `<svg class="flow ${name}" viewBox="0 0 ${width} ${height}" role="img" aria-label="Apps send telemetry over OTLP. Vigie checks the key, masks sensitive fields and writes batches to ClickHouse. Dashboards and alerts use the stored data."><style>${own}</style>${body.replace(/your server, 1 GB/g, 'your server')}</svg>`
}

export const how = () => `<section id="how"><div class="wrap"><h2>How Vigie stores your data</h2>
<p class="lead">Send OpenTelemetry data to your server over HTTP. One Bun process checks the project key, masks sensitive fields and writes batches to ClickHouse.</p>
${flow(false)}${flow(true)}
<div class="notes">${NOTES.map(([title, text]) => `<div><h3>${title}</h3><p>${text}</p></div>`).join('')}</div>${more('Deploy Vigie', '/docs/self-host/deploy')}</div></section>`
