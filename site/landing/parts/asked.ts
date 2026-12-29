/** What people ask before they install, with the parts that are not to our advantage. */
import { more } from '../lib/kit.ts'

const ASKED = [
  ['What does it cost?', 'Vigie is open source under MIT. You pay for your own server and its storage. If you connect a paid model, its usage is on your account.', 'Deploy it', 'self-host/deploy'],
  ['What do I need to try it?', 'Node.js 22 and npm, or Bun 1.5. The command looks for ClickHouse, and can start it with Docker or download it. Then open the address it prints.', 'Quickstart', 'start/quickstart'],
  ['Can I keep my current tracing setup?', 'Yes. Send a copy of your spans over OTLP/HTTP. With a Sentry SDK, a changed DSN sends its errors to Vigie. Replays and profiles stay out.', 'Keep your tracer', 'start/beside'],
  ['How does Vigie know a job is missing?', 'You define the step that must follow, and send the same ID on both sides. When its time is up and nothing came, Vigie shows it as blocked, and an alert can tell you. An optional step counts once its job was asked for. Check that the worker still reports before you retry.', 'Define a flow', 'guides/flows'],
  ['Can an agent retry a job?', 'Only if you let it, and if your app offers the action. Signed in through your browser, it then waits for your yes. An agent on your own machine, or with a service token, does not.', 'Rights of agents', 'agents/mcp'],
  ['What leaves my server?', 'Alerts, to the channels you add. The answers an agent asks for. Your questions to Ask Vigie, to the model you chose. The page on privacy lists every other connection.', 'Read the list', 'self-host/privacy'],
  ['How long do you keep data?', 'By default 90 days of logs, 30 of traces and metrics, and 400 of the counts per minute. You change it for each project.', 'Storage', 'self-host/storage'],
  ['What if my server goes down?', 'The standard install runs on one host, and its status page goes down with it. Watch that host from elsewhere, and keep the backups off the machine.', 'Plan backups', 'self-host/backups'],
] as const

export const asked = () => `<section id="asked"><div class="wrap side"><div class="text"><h2>Before you install</h2><p class="lead">Try the shop on your computer first. For production, plan where the data lives and how you would get it back.</p></div>
<div class="list">${ASKED.map(([question, answer, link, to]) => `<details name="asked"><summary>${question}<svg viewBox="0 0 7 7" aria-hidden="true"><path d="M0 3h7v1h-7z"/><path class="up" d="M3 0h1v7h-1z"/></svg></summary><p>${answer} ${more(link, `/docs/${to}`)}</p></details>`).join('')}</div></div></section>`
