/** The commands for each kind of app, what they print, then a request that shows up in Logs. */
import { all, one, say } from '../lib/dom.ts'
import { icon } from '../lib/draw.ts'
import { block } from '../lib/code.ts'
import { level, log, read } from '../lib/read.ts'

const WAYS = [
  { name: 'JavaScript', command: 'npx @vigiejs/cli init\nnpm run dev', after: '  shop-api   AdonisJS  apps/api\n  shop-web   React     apps/web\n\n✓ Vigie is at http://localhost:5310' },
  { name: 'OpenTelemetry', command: 'export OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318\nexport OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf', after: '# Any language. Restart the app and call a route.' },
] as const
const ROUTE = '/v1/orders/7781'
const ASKED = [
  ['Does it know my stack?', 'AdonisJS, NestJS, Nuxt, Next.js, Express, Hono, Fastify, and what Vite builds. Anything else sends OpenTelemetry.'],
  ['Does it follow my pages too?', 'Yes. Visits, how fast each page is, its errors and the clicks that do nothing, in one trace with your server. No cookie.'],
  ['What does it need?', 'Node.js 22 on your machine: it finds or fetches ClickHouse. On a server, Docker and 1 GB of memory hold 10 million events a month.'],
  ['How long is data kept?', 'Traces and metrics 30 days, logs 90 days, counts per minute 400 days.'],
  ['What does it cost?', 'Nothing. MIT licensed, no hosted version, no key to buy.'],
] as const

const SPANS = [['GET /v1/orders/:id', 'service', 0, 1], ['select from order', 'database', 0.12, 0.3], ['select from order_line', 'database', 0.46, 0.38]] as const
/** The request as Vigie has it: its log line, then its trace. */
const arrived = (at: string, took: number) => `<div class="heads"><span>Logs</span></div><ol class="logs"><li class="fresh"><time>${at}</time><i>${level('info')}</i><b>shop-api</b>${log(`GET ${ROUTE} 200 in ${took}ms`)}</li></ol>
<div class="heads"><span>Trace</span></div><ol class="spans">${SPANS.map(([name, kind, from, long]) => `<li><span>${icon(kind)}<span>${read(name)}</span></span><span class="track"><i style="left:${from * 100}%;width:${long * 100}%"></i></span><em>${read(`${Math.max(1, Math.round(long * took))} ms`)}</em></li>`).join('')}</ol>`

export const COPY = '<svg class="copy" viewBox="0 0 16 16" aria-hidden="true"><path d="M5.5 5.500V2.500h8v8h-3M2.500 5.500h8v8h-8z"/></svg>'
export const start = async () => `
<div class="blk c7" id="connect"><header class="tabs" role="tablist" aria-label="Your app">${WAYS.map(({ name }, i) => `<button type="button" role="tab" id="tab-${i}" aria-controls="way-${i}" aria-selected="${!i}" tabindex="${i ? -1 : 0}">${name}</button>`).join('')}</header>
${(await Promise.all(WAYS.map(async ({ command, after }, i) => `<div class="way" role="tabpanel" id="way-${i}" aria-labelledby="tab-${i}"${i ? ' hidden' : ''}><div class="run"><pre class="code">${await block(command, 'bash')}</pre><button class="b icon" type="button" data-copy="${command.replaceAll('"', '&quot;')}" aria-label="Copy">${COPY}</button></div><pre class="code after">${await block(after, 'ini')}</pre></div>`))).join('')}
<div class="run try"><pre class="code">${await block(`curl localhost:3333${ROUTE}`, 'bash')}</pre><button class="b" type="button" data-send>Send</button></div>
<div class="arrived">${arrived('14:43:20', 14)}</div></div>
<div class="blk c5" id="asked"><header>${icon('message')}<b>Before you start</b></header><dl class="asked">${ASKED.map(([question, answer]) => `<dt>${question}</dt><dd>${answer}</dd>`).join('')}</dl></div>`

export function startConnect() {
  const tabs = all<HTMLButtonElement>('#connect [role=tab]')
  const choose = (index: number, focus = false) => tabs.forEach((tab, i) => {
    tab.setAttribute('aria-selected', String(i === index))
    tab.tabIndex = i === index ? 0 : -1
    one(`#way-${i}`).hidden = i !== index
    if (focus && i === index) tab.focus()
  })
  tabs.forEach((tab, i) => {
    tab.addEventListener('click', () => choose(i))
    tab.addEventListener('keydown', ({ key }) => {
      const by = key === 'ArrowRight' ? 1 : key === 'ArrowLeft' ? -1 : 0
      if (by) choose((i + by + tabs.length) % tabs.length, true)
    })
  })
  const screen = one('#connect .arrived')
  let sent = 0
  one('[data-send]').addEventListener('click', () => {
    const took = 11 + ((sent++ * 7) % 13)
    screen.innerHTML = arrived(new Date().toTimeString().slice(0, 8), took)
    say(`GET ${ROUTE}, 200, ${took} ms`)
  })
  for (const button of all<HTMLButtonElement>('[data-copy]')) button.addEventListener('click', async () => {
    const copied = await navigator.clipboard.writeText(button.dataset.copy!).then(() => true, () => false)
    if (!copied) return say('The browser refused the copy.')
    button.classList.add('done')
    say('Copied')
    setTimeout(() => button.classList.remove('done'), 900)
  })
}
