/** The whole page as HTML, made once at build time. It reads and links without any script. */
import { block } from './lib/code.ts'
import { mark } from './lib/draw.ts'
import { agent } from './parts/agent.ts'
import { code } from './parts/code.ts'
import { path } from './parts/path.ts'
import { server } from './parts/server.ts'
import { slow } from './parts/slow.ts'
import { COPY, start } from './parts/start.ts'
import { stuck } from './parts/stuck.ts'
import { web } from './parts/web.ts'

const GITHUB = 'https://github.com/ChronicStone/vigie', INSTALL = 'npx @vigiejs/cli --seed'
const links = `<a href="/docs">Docs</a><a href="/docs/self-host/privacy">Security</a><a href="${GITHUB}">GitHub</a>`
const actions = async () => `<div class="acts"><a class="b first tall" data-dark href="/docs">Get started</a><button class="b tall command" data-dark type="button" data-copy="${INSTALL}" aria-label="Copy the command ${INSTALL}"><code>${await block(INSTALL, 'bash')}</code>${COPY}</button></div>`

const section = (id: string, title: string, text: string, link: [string, string], piece: string, more = '') => `
<section class="row" id="${id}"${more}><div class="wrap"><div class="head"><h2 data-dark>${title}</h2><p data-dark>${text} <a href="${link[1]}">${link[0]}</a></p></div>
<div class="sheet">${piece}</div></div></section>`

export const page = async () => `
<canvas id="light" aria-hidden="true"></canvas>
<a class="skip" href="#stuck">Skip the picture</a>
<header class="top"><div class="wrap"><a class="logo" href="/">${mark()}Vigie</a><nav>${links}<button class="b quiet icon" id="theme" type="button" aria-label="Dark or light"><svg class="px" width="14.4" height="14.4" viewBox="0 0 9 9" aria-hidden="true"><path fill="currentColor" d="M3 0h3v1h-3zM2 1h1v1h-1zM6 1h1v1h-1zM1 2h1v5h-1zM5 1h1v7h-1zM6 2h1v5h-1zM7 2h1v5h-1zM2 7h1v1h-1zM6 7h1v1h-1zM3 8h3v1h-3z"/></svg></button></nav></div></header>
<main>
<div class="scene" id="hero"><div class="wrap"><div class="words">
  <h1 data-dark>What happened<br>after the request?</h1>
  <p data-dark>Follow one order across workers and retries.<br>Self-hosted observability, on OpenTelemetry.</p>
  ${await actions()}
</div></div></div>
${section('stuck', 'See what never happened.', 'An order that stops raises no error. Vigie knows the steps it should take, and how long each may last.', ['Follow a flow', '/docs/guides/flows#define-a-flow'], stuck(), ' data-beam')}
${section('order', 'Follow one order.', 'The request took 421 ms. The label came 71 seconds later, from a worker, on its second try. The order number joins the traces.', ['Follow a worker', '/docs/start/workers'], path())}
${section('compare', 'Box the slow ones.', 'Drag over any traces. Vigie counts what they share against the others of the same minutes.', ['Read a trace', '/docs/guides/traces'], slow())}
${section('visits', 'See where people stop.', 'No cookie is set. The click that failed opens the trace of your server.', ['Follow a visit', '/docs/guides/web'], web())}
${section('define', 'Change the screen from your code.', 'A definition points at your own job class. Rename the class, and your editor renames it here.', ['Name what Vigie sees', '/docs/guides/code'], await code())}
${section('agents', 'Your agent asks first.', 'It reads what you read. To change something, it needs a yes from a person.', ['Connect an agent', '/docs/agents/mcp'], await agent())}
${section('yours', 'It stays on your server.', 'One process and two stores. Nothing leaves until you turn it on.', ['Deploy on a server', '/docs/self-host/deploy'], server())}
${section('start', 'Send it a request.', 'Two commands, and no file to edit. A new Nuxt app was on screen after 65 seconds, 48 of them npm.', ['Connect your app', '/docs/start/connect'], await start())}
<div class="row last"><div class="wrap"></div></div>
<div class="scene" id="end"><div class="wrap"><div class="words">
  <h2 data-dark>Tried again at 14:43.<br>On its way.</h2>
  <p data-dark>Open source, MIT licensed, on your own server.</p>
  ${await actions()}
</div></div></div>
</main>
<footer><div class="wrap"><span>Vigie, MIT licensed</span><nav>${links}</nav></div></footer>
<span class="sr" role="status" id="said"></span>`
