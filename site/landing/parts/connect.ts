/** Two ways in: the command, or the exporter that is already there. */
import stacks from '../../app/lib/stacks.json'
import { all, one, pause, say, still, whenSeen } from '../lib/dom.ts'
import { block } from '../lib/code.ts'
import { COPY } from '../lib/kit.ts'

const INIT = 'npx @vigiejs/cli init', APPS = [['shop-api', 'AdonisJS', 'apps/api'], ['shop-web', 'Nuxt', 'apps/web'], ['shop-worker', 'Node', 'apps/worker']] as const
const OTLP = `OTEL_SERVICE_NAME=shop-api
OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf
OTEL_EXPORTER_OTLP_ENDPOINT=https://vigie.example.com/otlp
OTEL_EXPORTER_OTLP_HEADERS="authorization=$VIGIE_KEY"`
const NAMES: Record<string, string> = { 'Full stack': 'Browser and server', Backend: 'Server', Frontend: 'Browser', 'Not JavaScript': 'OTLP over HTTP' }
const copy = (text: string, what: string) => `<button class="b icon" type="button" data-copy="${text.replaceAll('"', '&quot;')}" aria-label="Copy ${what}">${COPY}</button>`
/** The logo in a square of its own: some come in 24 by 24, one in 512. */
const logo = (paths: readonly { d: string }[]) => `<svg viewBox="0 0 ${paths.length > 1 ? '512 512' : '24 24'}" aria-hidden="true">${paths.map(({ d }) => `<path d="${d}"/>`).join('')}</svg>`

export const connect = async () => `<section id="connect"><div class="wrap"><h2>Connect your app to Vigie</h2>
<div class="ways"><div><h3>JavaScript and TypeScript</h3><p>Run the CLI in your project. It detects supported apps, configures them where possible and lists any manual steps. Send a request to check the connection.</p>
<div class="blk term"><pre class="type"><i>$</i> <code>${await block(INIT, 'bash')}</code></pre>
<pre class="out">${APPS.map(([name, made, at]) => `<span>  ${name.padEnd(13)}<i>${made.padEnd(10)}</i><em>${at}</em></span>`).join('')}</pre>
<pre class="out"><span><b>✓</b> Vigie takes what this key sends</span><span><b>✓</b> Vigie heard shop-api: ${await block('GET /v1/cart', 'http')}</span></pre>${copy(INIT, 'the setup command')}</div></div>
<div><h3>OpenTelemetry over HTTP</h3><p>Keep your exporter. Add Vigie with its URL and key. Use OTLP/HTTP with Protobuf or JSON. Vigie doesn’t accept gRPC.</p>
<div class="blk term env"><pre>${await block(OTLP, 'dotenv')}</pre>${copy(OTLP, 'the OpenTelemetry environment variables')}</div></div></div>
<dl class="stacks">${stacks.map(({ name, stacks: list }) => `<div><dt>${NAMES[name] ?? name}</dt><dd>${list.map(({ name: stack, to, paths }) => `<a href="${to}">${paths.length && !stack.includes(',') ? logo(paths) : ''}${stack}</a>`).join('')}</dd></div>`).join('')}</dl></div></section>`

export function startConnect() {
  for (const button of all('[data-copy]')) button.addEventListener('click', async () => {
    const done = await navigator.clipboard.writeText(button.dataset.copy!).then(() => true, () => false)
    say(done ? 'Copied to clipboard' : 'Copy failed. Select and copy the text manually.')
    if (!done) return
    button.classList.add('done')
    setTimeout(() => button.classList.remove('done'), 1400)
  })
  const term = one('#connect .term'), typed = one('.type code', term), lines = all('.out span', term)
  if (still.matches) return
  term.classList.add('runs')
  whenSeen(term, async () => {
    const whole = typed.innerHTML, words = typed.textContent!
    for (let i = 1; i <= words.length; i++) {
      typed.textContent = words.slice(0, i)
      await pause(18)
    }
    typed.innerHTML = whole
    await pause(200)
    for (const line of lines) {
      line.classList.add('here')
      await pause(line.textContent!.startsWith('✓') ? 260 : 70)
    }
    term.classList.add('ended')
  }, 0.6)
}
