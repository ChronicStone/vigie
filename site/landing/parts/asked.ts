/** What people ask before they install, with the parts that are not to our advantage. */
import { more } from '../lib/kit.ts'

const ASKED = [
  ['How much does Vigie cost?', 'The MIT license lets you run Vigie for free. You pay for your server and storage, plus any paid services you connect, such as a model provider.', 'Review deployment requirements', 'self-host/deploy'],
  ['What do I need to run the demo?', 'Use Node.js 22 with npm or Bun 1.5. The CLI looks for ClickHouse. It can start a Docker container or download a binary if needed. Open the local address it prints.', 'Run the demo', 'start/quickstart'],
  ['Can I keep my existing tracer?', 'Yes. Configure a second exporter to send spans to Vigie over OTLP/HTTP. If you use a Sentry SDK, you can point its DSN at Vigie for errors. Vigie skips replays and profiles.', 'Configure your exporter', 'start/beside'],
  ['How does Vigie detect a missing job?', 'Define a required step with a deadline and send the same order ID on related events. If no matching event arrives in time, the step is overdue. An optional job can also run late once queued. Check for gaps in reporting before retrying.', 'Set step deadlines', 'guides/flows'],
  ['Can my coding agent requeue jobs?', 'Read access alone cannot requeue jobs. Your app must support the action and the agent needs permission. With browser sign-in, the agent waits for you to allow it. Local mode and service tokens skip this prompt.', 'Review agent permissions', 'agents/mcp'],
  ['Which data can leave my server?', 'Your notification channels receive alerts. Connected agents can read tool results. Ask Vigie sends questions and context to the configured model. Other connections depend on the integrations you enable.', 'Check outgoing data', 'self-host/privacy'],
  ['How long does Vigie keep telemetry?', 'By default, Vigie keeps logs for 90 days, traces and metrics for 30 days, and per-minute summaries for 400 days. You can change these periods for each project.', 'Change retention settings', 'self-host/storage'],
  ['What happens if the host goes offline?', 'The standard installation runs Vigie and its status page on the same host. Both go offline together. Monitor the host from elsewhere and store backups on another machine.', 'Back up Vigie', 'self-host/backups'],
] as const

export const asked = () => `<section id="asked"><div class="wrap side"><div class="text"><h2>Before you install Vigie</h2><p class="lead">You can run the demo on your computer. Before deploying Vigie, decide who can access your data and where to store backups.</p></div>
<div class="list">${ASKED.map(([question, answer, link, to]) => `<details name="asked"><summary>${question}<svg viewBox="0 0 7 7" aria-hidden="true"><path d="M0 3h7v1h-7z"/><path class="up" d="M3 0h1v7h-1z"/></svg></summary><p>${answer} ${more(link, `/docs/${to}`)}</p></details>`).join('')}</div></div></section>`
