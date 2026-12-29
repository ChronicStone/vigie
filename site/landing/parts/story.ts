/** What happened to order 7781, as one line of squares: what worked, what waits, what never came. */
import { noise } from '../lib/draw.ts'

const STEPS = [
  ['14:02:08', 'The shop receives payment', 'Hôtel des Trois Écluses pays €412.60. The shop generates a receipt and emails it to the customer.'],
  ['14:02:10', '<span data-name>worker-2</span> starts the label job', 'The worker stops reporting before it confirms that the label printed. The next job can’t start.'],
  ['15 minutes later', 'The label is overdue', 'The job has exceeded its 15-minute limit. Open the order in Vigie to see which worker took the job and how many orders are waiting behind it.'],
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
<div class="side"><h2>Order 7781 is still waiting<br>for a shipping label</h2><p class="lead">Checkout succeeded at 14:02. The shop queued a job to print the label. A queue holds jobs until a program called a worker picks them up.</p></div>
<div class="line" data-see>${track(76, 'wide')}${track(28, 'narrow')}
<ol>${STEPS.map(([at, title, text], i) => `<li style="--s:${i}"><span class="at">${at}</span><h3>${title}</h3><p>${text}</p></li>`).join('')}</ol></div>
<a class="screen" href="/docs/guides/flows"><img src="/shots/order.webp" width="2432" height="1520" loading="lazy" alt="Order 7781 has been blocked at Label for 42 minutes. Worker-2 stopped reporting and 13 more orders are waiting in parcelo.ship."></a>
</div></section>`
