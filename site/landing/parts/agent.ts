/** The same question put to an agent: what it asks Vigie, what it finds, and what it may not do alone. */
import { all, one, say, whenSeen } from '../lib/dom.ts'
import { icon } from '../lib/draw.ts'
import { read } from '../lib/read.ts'

const code = (text: string) => read(text)
const CALLS = [
  ['find', '<span data-ink="code-function">now</span>', `${code('parcelo.ship')} is held. 13 wait.`],
  ['file', '<span data-ink="code-function">open</span> job:parcelo.ship', `${code('worker-2')} took ${code('order_7781')} at 14:02:10 and went silent.`],
  ['file', '<span data-ink="code-function">open</span> its last try', 'Started, never ended. No answer from Parcelo on record.'],
] as const

export const agent = () => `<section id="agents"><div class="wrap"><p class="over">Or ask the agent you already have</p>
<h2 class="prompt">“Find <em>order 7781</em>. Which job is holding the queue? Make no changes.”</h2>
<div class="side"><ol class="calls" data-see>${CALLS.map(([kind, call, answer], i) => `<li style="--i:${i}">${icon(kind, 18)}<div><code>${call}</code><p>${answer}</p></div></li>`).join('')}</ol>
<div class="text"><p class="lead">Vigie speaks MCP, so Claude Code, Cursor and Codex read the same pages you do and send back links to them.</p>
<p class="lead">Read access changes nothing. With more, an agent signed in through your browser waits for your yes before it retries a job.</p>
<div class="blk ask"><p><b>Requeue</b> ${code('parcelo.ship')} ${code('order_7781')}</p><div class="acts"><button class="b first" type="button" data-answer="Allowed. order_7781 is back in the queue.">Allow</button><button class="b" type="button" data-answer="Refused. Nothing changed.">Refuse</button></div><p class="said" hidden><span></span> <button type="button" class="again">Ask again</button></p></div></div></div></div></section>`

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
  whenSeen(ask, () => ask.classList.add('seen'), 0.5)
}
