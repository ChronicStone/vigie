/** The way of an event, from the code to the store. The same drawing as the README, made by the same file. */
import { architecture } from '../../../scripts/readme/architecture.ts'
import { DARK } from '../../../scripts/readme/things.ts'
import { more } from '../lib/kit.ts'

const NOTES = [
  ['Secrets are masked on the way in', 'Passwords, tokens and card numbers are hidden before a row reaches the store. You add your own fields.'],
  ['A bad day for the database', 'When ClickHouse is away, batches wait on the disk and go in when it is back.'],
  ['You decide how long to keep it', 'By default 90 days of logs and 30 of traces, changed per project. Accounts and settings live in SQLite, beside it.'],
] as const

function flow(narrow: boolean) {
  const { width, height, style = '', body, about } = architecture({ ...DARK, sea: '#060608', ink: '#060608', blue: '#3b9eff', bad: '#ff6b81', quiet: '#8e8f98' }, narrow), name = narrow ? 'tall' : 'wide'
  // Two drawings on one page: the moves of each keep to themselves. How big a server must be is not for a drawing to promise.
  const own = style.replace(/@keyframes (\w+)/g, `@keyframes ${name}-$1`).replace(/animation:(\w+)/g, `animation:${name}-$1`).replace(/animation-name:(\w+)/g, `animation-name:${name}-$1`).replace(/(^|[}\n])(\.[\w-]+)(?=\{)/g, `$1.flow.${name} $2`)
  return `<svg class="flow ${name}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${about}"><style>${own}</style>${body.replace(/your server, 1 GB/g, 'your server')}</svg>`
}

export const how = () => `<section id="how"><div class="wrap"><h2>From your code to one server. Yours.</h2>
<p class="lead">Your apps already speak OpenTelemetry, or do after one command. Vigie checks the key, masks secrets, and writes to ClickHouse in batches. One Bun process does all of it.</p>
${flow(false)}${flow(true)}
<div class="notes">${NOTES.map(([title, text]) => `<div><h3>${title}</h3><p>${text}</p></div>`).join('')}</div>${more('Put it on a server', '/docs/self-host/deploy')}</div></section>`
