/** One click opened, down to the query it repeats, and what it would cost to ask once. */
import { all, one, whenSeen } from '../lib/dom.ts'
import { block } from '../lib/code.ts'
import { more } from '../lib/kit.ts'
import { read } from '../lib/read.ts'

const LONG = 189, MANY = 52
/** From and long in ms, now and once the price is asked in one go. */
const SPANS = [
  { name: 'GET /v1/cart', deep: 0, kind: '', now: [0, 189], once: [0, 38] },
  { name: 'get session:*', deep: 1, kind: 'cache', now: [1, 2], once: [1, 2] },
  { name: 'CartController.show', deep: 1, kind: '', now: [4, 184], once: [4, 33] },
  { name: 'select from cart_line', deep: 2, kind: 'db', now: [8, 10], once: [8, 10] },
  { name: 'PriceList.total', deep: 2, kind: '', now: [18, 164], once: [18, 13] },
  { name: 'select from price', deep: 3, kind: 'db many', now: [19, 154], once: [19, 3] },
] as const
const DIFF = [['-', 'select "amount"'], ['+', 'select "product_id", "amount"'], [' ', 'from "price"'], ['-', 'where "product_id" = $1'], ['+', 'where "product_id" = any($1)']] as const
const place = ([from, long]: readonly [number, number]) => `left:${((from / LONG) * 100).toFixed(2)}%;width:${((long / LONG) * 100).toFixed(2)}%`

export const trace = async () => `<section id="trace"><div class="wrap">
<div class="side"><h2>One cart request ran 52 price queries</h2><p class="lead">Open a request’s trace to see each recorded call and how long it took. This request spent 154 of its 189 ms fetching prices, one query per item.</p></div>
<div class="spans" data-see><p class="scale" aria-hidden="true">${[0, 50, 100, 150].map((ms) => `<span style="left:${(ms / LONG) * 100}%">${ms || '0'}${ms ? ' ms' : ''}</span>`).join('')}</p>
<ol>${SPANS.map(({ name, deep, kind, now, once }, i) => `<li style="--i:${i}"><span class="name" style="--deep:${deep}">${read(name, kind === 'cache' ? 'cache' : undefined)}</span><span class="way"><span class="span ${kind}" style="${place(now)}" data-now="${place(now)}" data-once="${place(once)}">${kind.includes('many') ? Array.from({ length: MANY }, (_, k) => `<i style="--k:${k}"></i>`).join('') : ''}</span></span><span class="took"><b data-now="${now[1]}" data-once="${once[1]}">${now[1]}</b> ms</span></li>`).join('')}</ol></div>
<svg class="zoom" viewBox="0 0 1216 98" preserveAspectRatio="none" aria-hidden="true"><path class="fill" d="M410 0L528 98H1216L1075 0z"/><path d="M410 0L528 98M1075 0L1216 98"/></svg>
<div class="side fix"><div class="text"><h3>Fetch all prices in one query</h3><p class="lead">Pass the product IDs to SQL as a list. Switch between the two examples to see how a single query changes the total request time.</p>${more('Inspect a trace', '/docs/guides/traces')}</div>
<div class="blk" data-see><header>${read('select from price')}<span class="times">52 queries</span></header>
<div class="diff">${(await Promise.all(DIFF.map(async ([sign, sql], i) => `<p class="${sign === '-' ? 'less' : sign === '+' ? 'plus' : ''}" style="--i:${i}"><i>${sign}</i><code>${await block(sql, 'sql')}</code></p>`))).join('')}</div>
<div class="pick" role="group" aria-label="Compare example query times"><button type="button" aria-pressed="true" data-pick="now"><span>Per item</span><strong>154<small> ms</small></strong></button><button type="button" aria-pressed="false" data-pick="once"><span>All items</span><strong>3<small> ms</small></strong></button></div></div></div>
</div></section>`

export function startTrace() {
  const section = one('#trace'), picks = all<HTMLButtonElement>('[data-pick]', section), times = one('.times', section)
  const show = (pick: 'now' | 'once') => {
    section.dataset.pick = pick
    for (const it of picks) it.ariaPressed = String(it.dataset.pick === pick)
    for (const it of all('.span', section)) it.style.cssText = it.dataset[pick]!
    for (const it of all('.took b', section)) it.textContent = it.dataset[pick]!
    times.textContent = pick === 'now' ? '52 queries' : '1 query'
  }
  for (const it of picks) it.addEventListener('click', () => show(it.dataset.pick as 'now' | 'once'))
  whenSeen(one('.zoom', section), () => section.classList.add('open'), 0.6)
}
