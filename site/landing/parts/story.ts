/** What happened to order 7781, as one line of squares: what worked, what waits, what never came. */
import { noise } from '../lib/draw.ts'

const STEPS = [
  ['14:02:08', 'The payment goes through', '€412.60 for the Hôtel des Trois Écluses. The receipt is made and sent two seconds later.'],
  ['14:02:10', '<span data-name>worker-2</span> takes the label', 'Then it stops reporting. No exception, no failed run. Only a job that started and never ended.'],
  ['15 minutes later', 'Vigie says what is missing', 'You said a label takes 15 minutes at most. When the time is up, Vigie shows the order, the worker that went silent, and the 13 jobs waiting behind it.'],
] as const

/** `all` columns of 16: events, then the 13 jobs that wait, then the hours in which nothing came. */
function track(all: number, name: string) {
  const until = Math.round(all * 0.553), square = (x: number, row: number, more = '') => `M${x * 16} ${12 + row * 16}h8v8h-8z${more}`
  const column = (x: number, kind: string, rows: number[]) => `<path class="${kind}" d="${rows.map((row) => square(x, row)).join('')}"/>`
  const events = Array.from({ length: until - 1 }, (_, x) => { const n = noise(x, 3); return n < 0.1 ? '' : column(x, 'did', n < 0.62 ? [1] : n < 0.78 ? [0, 1] : n < 0.92 ? [1, 2] : [0, 1, 2]) })
  const waits = Array.from({ length: 5 }, (_, k) => column(until + k, 'wait', k < 4 ? [0, 1, 2] : [0]))
  const from = until + 7, never = Array.from({ length: all - from }, (_, k) => `<path class="never" style="--k:${k}" d="M${(from + k) * 16 + 0.5} 28.500h7v7h-7z"/>`)
  return `<svg class="track ${name}" viewBox="0 0 ${all * 16 - 8} 64" aria-hidden="true">${events.join('')}${waits.join('')}<path class="limit" d="M${(until + 5.75) * 16} 0v64"/>${never.join('')}</svg>`
}

export const story = () => `<section id="story"><div class="wrap">
<div class="side"><h2>Paid at 14:02.<br>Still on the shelf at 14:45.</h2><p class="lead">Every request answered 200 and no log said error. An error tracker has nothing to show you, because nothing threw.</p></div>
<div class="line" data-see>${track(76, 'wide')}${track(28, 'narrow')}
<ol>${STEPS.map(([at, title, text], i) => `<li style="--s:${i}"><span class="at">${at}</span><h3>${title}</h3><p>${text}</p></li>`).join('')}</ol></div>
<a class="screen" href="/docs/guides/flows"><img src="/shots/order.webp" width="2432" height="1520" loading="lazy" alt="The page of order 7781 in Vigie: paid, its receipt and its e-mail sent, blocked at Label for 42 minutes, with the queue parcelo.ship and worker-2 that went silent."></a>
</div></section>`
