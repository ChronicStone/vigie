/** The same question put to an agent: what it asks Vigie, what it finds, and what it may not do alone. */
import { all, one, say } from '../lib/dom.ts'
import { icon } from '../lib/draw.ts'
import { read } from '../lib/read.ts'

const code = (text: string) => read(text)
const CALLS = [
  ['find', '<span data-ink="code-function">now</span>', `${code('parcelo.ship')} has 13 jobs waiting.`],
  ['file', '<span data-ink="code-function">open</span> job:parcelo.ship', `${code('worker-2')} started ${code('order_7781')} at 14:02:10 and stopped reporting.`],
  ['file', '<span data-ink="code-function">open</span> latest run', 'No completion or reply from Parcelo was recorded. Check with Parcelo before retrying.'],
] as const

export const agent = () => `<section id="agents"><div class="wrap"><p class="over">Investigate a job with your coding agent</p>
<h2 class="prompt">“Which job is blocking <em>order 7781</em>? Check the queue without changing it.”</h2>
<div class="side"><ol class="calls" data-see>${CALLS.map(([kind, call, answer], i) => `<li style="--i:${i}">${icon(kind, 18)}<div><code>${call}</code><p>${answer}</p></div></li>`).join('')}</ol>
<div class="text"><p class="lead">Connect Claude Code, Cursor or Codex to Vigie over MCP. Read access lets your agent inspect jobs and link to the results.</p>
<p class="lead">Requeuing a job takes a separate request. If your app supports it and you grant write access through browser sign-in, the agent waits for you to allow it.</p>
<div class="blk ask"><p><b>Requeue</b> ${code('parcelo.ship')} ${code('order_7781')}</p><div class="acts"><button class="b first" type="button" data-answer="You allowed the agent to requeue the job.">Allow</button><button class="b" type="button" data-answer="You refused the request.">Refuse</button></div><p class="said" hidden><span></span> <button type="button" class="again">Reset example</button></p></div></div></div></div></section>`

export function startAgent() {
  const ask = one('#agents .ask'), acts = one('.acts', ask), said = one('.said', ask)
  for (const button of all('[data-answer]', ask)) button.addEventListener('click', () => {
    one('span', said).textContent = button.dataset.answer!
    acts.hidden = true
    said.hidden = false
    one('.again', said).focus({ preventScroll: true })
    say(button.dataset.answer!)
  })
  one('.again', said).addEventListener('click', () => {
    acts.hidden = false
    said.hidden = true
    one('button', acts).focus({ preventScroll: true })
  })
}
