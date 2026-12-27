/** An agent works a problem out by reading, then stops where a person has to agree. */
import { one, pause, say, still, whenSeen } from '../lib/dom.ts'
import { icon } from '../lib/draw.ts'
import { block } from '../lib/code.ts'
import { read } from '../lib/read.ts'

type Said = { who: 'you' | 'agent' | 'tool'; text: string; answer?: string }
const TALK: readonly Said[] = [
  { who: 'you', text: 'Labels are late. What happened?' },
  { who: 'tool', text: 'now()', answer: '14 orders wait at Label' },
  { who: 'tool', text: "open({ id: 'job:parcelo.ship' })", answer: 'worker-2 silent since 14:02' },
  { who: 'agent', text: 'worker-2 stopped at 14:02 with the label of order 7781 in its hands, and 13 more wait behind it. worker-1 can take them.' },
  { who: 'tool', text: "run_action({ name: 'jobs.requeue', … })", answer: 'waits for your yes' },
]
const AFTER = { yes: 'worker-1 has it, and the 13 behind it left at 14:43.', no: 'I changed nothing. To do it yourself: Jobs, parcelo.ship, Hand over.' }
const line = async ({ who, text, answer }: Said) => (who === 'tool' ? `<li class="tool"><code>${await block(text)}</code><span>${answer}</span></li>` : `<li class="${who}">${read(text)}</li>`)
const CALL = 'jobs.requeue({\n  "ids": ["run:tsk_9c4da4697bcd"],\n  "why": "worker-2 stopped at 14:02"\n})'

/** Beside it, what the person reads: web/src/routes/_app.approvals.$id.tsx. */
export const agent = async () => `
<div class="blk c7" id="talk"><header>${icon('agent')}<b>Claude Code</b><small>through MCP</small></header><ol class="talk">${(await Promise.all(TALK.map(line))).join('')}</ol></div>
<div class="blk c5" id="ask"><header>${icon('queue')}<b>${read('Requeue parcelo.ship order_7781')}</b><span class="tag calm" data-state>9:41 left</span></header>
  <dl><dt>Asks for</dt><dd>Tom Vidal</dd><dt>Changes</dt><dd>Comptoir Lune, prod</dd><dt>Why</dt><dd>worker-2 stopped at 14:02</dd></dl>
  <pre class="code">${await block(CALL)}</pre>
  <div class="acts"><button class="b" type="button" data-no>Refuse</button><button class="b first" type="button" data-yes>Allow once</button><button class="b" type="button" data-again hidden>Ask again</button></div></div>`

export function startAgent() {
  const talk = one('#talk .talk'), ask = one('#ask'), state = one('[data-state]', ask), yes = one<HTMLButtonElement>('[data-yes]', ask), no = one<HTMLButtonElement>('[data-no]', ask), again = one<HTMLButtonElement>('[data-again]', ask), said = talk.innerHTML
  const waiting = (open: boolean) => {
    yes.hidden = no.hidden = !open
    again.hidden = open
  }
  const answer = (allowed: boolean) => {
    state.textContent = allowed ? 'Allowed, and done' : 'Refused'
    waiting(false)
    one('li:nth-child(5) > span', talk).textContent = allowed ? 'requeued' : 'refused'
    talk.insertAdjacentHTML('beforeend', `<li class="agent">${read(allowed ? AFTER.yes : AFTER.no)}</li>`)
    say(allowed ? AFTER.yes : AFTER.no)
    again.focus({ preventScroll: true })
  }
  yes.addEventListener('click', () => answer(true))
  no.addEventListener('click', () => answer(false))
  again.addEventListener('click', () => {
    state.textContent = '9:41 left'
    talk.innerHTML = said
    waiting(true)
    yes.focus({ preventScroll: true })
  })
  if (still.matches) return
  const rows = [...talk.children]
  rows.forEach((row) => row.classList.add('later'))
  whenSeen(talk, async () => {
    for (const row of rows) {
      row.classList.remove('later')
      await pause(row.classList.contains('tool') ? 520 : 760)
    }
  }, 0.5)
}
