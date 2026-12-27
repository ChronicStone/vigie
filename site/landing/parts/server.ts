/** What runs, what it keeps, and what leaves only once someone turns it on. */
import { all, one, say } from '../lib/dom.ts'
import { type Icon, icon, step, wave } from '../lib/draw.ts'

const PLACES: readonly { name: string; kind: Icon; at: string; facts: [string, string][] }[] = [
  { name: 'Your apps', kind: 'service', at: 'apps', facts: [['Servers', 'OpenTelemetry'], ['Pages', 'visits, errors']] },
  { name: 'Vigie', kind: 'worker', at: 'vigie', facts: [['Runs', 'one Bun process'], ['Receives', 'port 4318']] },
  { name: 'ClickHouse', kind: 'database', at: 'clickhouse', facts: [['Logs', '90 days'], ['Traces, metrics', '30 days']] },
  { name: 'SQLite', kind: 'database', at: 'sqlite', facts: [['Keeps', 'accounts, settings']] },
]
const EXITS = [
  { name: 'Alert channels', kind: 'message', sends: 'The alert, its values and a link' },
  { name: 'A model for Ask Vigie', kind: 'agent', sends: 'Your question and what its tools read' },
  { name: 'Your agents, through MCP', kind: 'find', sends: 'What each tool answers' },
] as const satisfies readonly { name: string; kind: Icon; sends: string }[]

export const server = () => `
<div class="blk c8" id="server"><header>${icon('service')}<b>Your server</b><small>1 GB of memory is enough</small></header>
  <div class="plan">${PLACES.map(({ name, kind, at, facts }) => `<div class="place here been ${at}"><header>${icon(kind)}<b>${name}</b></header><dl>${facts.map(([term, fact]) => `<dt>${term}</dt><dd>${fact}</dd>`).join('')}</dl>${at === 'vigie' ? step(wave(3, 30), 46, 1.4) : ''}</div>`).join('')}<i class="pipe been in"></i><i class="pipe been out"></i><i class="pipe been out two"></i></div></div>
<div class="blk c4" id="exits"><header>${icon('provider')}<b>Leaves it</b><small data-count>nothing</small></header>
  <ul class="exits">${EXITS.map(({ name, kind, sends }) => `<li><button type="button" role="switch" aria-checked="false"><i class="pipe"></i>${icon(kind)}<span><b>${name}</b><small>${sends}</small></span><i class="switch"></i></button></li>`).join('')}</ul></div>`

export function startServer() {
  const switches = all<HTMLButtonElement>('#exits [role=switch]'), count = one('#exits [data-count]')
  for (const each of switches) each.addEventListener('click', () => {
    each.setAttribute('aria-checked', String(each.getAttribute('aria-checked') !== 'true'))
    const open = switches.filter((one_) => one_.getAttribute('aria-checked') === 'true').length
    count.textContent = open ? `${open} turned on` : 'nothing'
    say(`Leaves your server: ${count.textContent}`)
  })
}
