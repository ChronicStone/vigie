/** The visits of web/src/web: a flow with the step where people stop, one of those who stopped there, and what the server did when they pressed. */
import { all, one, say } from '../lib/dom.ts'
import { type Icon, icon } from '../lib/draw.ts'
import { read } from '../lib/read.ts'

/** The last 24 hours of the demo: how many came to each step, and which part of those before. */
const STEPS = [['Product', 1641, ''], ['Add to basket', 329, '20%'], ['Basket', 246, '75%'], ['Pay', 153, '62%'], ['Paid', 52, '34%']] as const
const FACTS = [['From', 'instagram.com'], ['Campaign', 'Christmas lamps'], ['With', 'Phone, Chrome 142']] as const
const CALL = 'POST /v1/orders/:id/checkout'
/** What Camille did on each page. A press that called the server leads to its trace. */
const PAGES: readonly { path: string; stayed: string; did: readonly [what: string, at: string, trace?: number][] }[] = [
  { path: '/collections/:slug', stayed: '34 s', did: [['Lamp Halo', '0:20']] },
  { path: '/products/:slug', stayed: '1 min 2 s', did: [['Add to basket', '1:06']] },
  { path: '/basket', stayed: '30 s', did: [['Pay', '1:51']] },
  { path: '/checkout', stayed: '3 min 46 s', did: [['Confirm', '3:47', 0], ['Confirm', '5:00', 1], ['Closed', '5:52']] },
]
type Step = [name: string, kind: Icon, deep: number, from: number, ms: number, more?: string]
/** The two traces of the demo behind the two presses, in milliseconds from the click. */
const TRACES: readonly { at: string; steps: readonly Step[] }[] = [
  { at: '14:25:50', steps: [[CALL, 'browser', 0, 0, 340], [CALL, 'service', 1, 18, 292], ['CheckoutController.store', 'service', 2, 21, 288], ['PriceList.total', 'service', 3, 27, 90], ['select from price', 'database', 4, 28, 81, '54 times'], ['Payment.charge', 'service', 3, 134, 166], ['paynest.example /v1/charges', 'provider', 4, 136, 163, '402']] },
  { at: '14:27:03', steps: [[CALL, 'browser', 0, 0, 205], [CALL, 'service', 1, 18, 157], ['CheckoutController.store', 'service', 2, 20, 154], ['PriceList.total', 'service', 3, 24, 31], ['select from price', 'database', 4, 24, 25, '31 times'], ['Payment.charge', 'service', 3, 63, 106], ['paynest.example /v1/charges', 'provider', 4, 64, 104, '402']] },
]
const failed = ([name, , , , , more]: Step) => name === CALL || more === '402'
const stepOf = (step: Step, whole: number) => {
  const [name, kind, deep, from, ms, more = ''] = step
  return `<li class="${failed(step) ? 'bad' : ''}" style="--deep:${deep}"><span>${icon(kind)}<span>${read(name)}</span>${more ? `<small>${read(more, 'status')}</small>` : ''}</span><span class="track"><i class="${failed(step) ? 'bad' : ''}" style="left:${(from / whole) * 100}%;width:${(ms / whole) * 100}%"></i></span><em>${read(`${ms} ms`)}</em></li>`
}
const trace = (index: number) => `<header>${icon('traces')}<b>${read(CALL)}</b><span class="tag">Failed 500</span><small>${TRACES[index]!.at}</small></header>
  <ol class="spans">${TRACES[index]!.steps.map((step) => stepOf(step, TRACES[index]!.steps[0]![4])).join('')}</ol>
  <dl><dt>Why</dt><dd>The bank refused the card.</dd></dl>`
const did = ([what, at, press]: (typeof PAGES)[number]['did'][number]) => {
  const line = `<span>${what}</span>${press === undefined ? '' : `<span>${read(CALL)}</span>${read('500', 'status')}`}<time>${at}</time>`
  return press === undefined ? `<p>${line}</p>` : `<button type="button" data-press="${press}" aria-pressed="${!press}">${line}</button>`
}

export const web = () => `
<div class="blk c7 bad" id="buying"><header>${icon('steps')}<b>Buying</b><span class="tag">Drop at Paid</span><small>24 h</small></header>
  <ol class="river">${STEPS.map(([name, reached, part], i) => `<li style="--came:${Math.max(0.8, (reached / STEPS[0][1]) * 100)}%"${i === STEPS.length - 1 ? ' class="bad"' : ''}><span>${name}</span><b>${reached.toLocaleString('en')}</b><em>${part}</em><div><i></i></div></li>`).join('')}</ol></div>
<div class="blk c5 bad" id="visit"><header>${icon('person')}<b>Camille Dumont</b><span class="tag">Failed at Paid</span></header>
  <dl>${FACTS.map(([term, fact]) => `<dt>${term}</dt><dd>${read(fact)}</dd>`).join('')}</dl>
  <ol class="seen">${PAGES.map(({ path, stayed, did: all_ }) => `<li${path === '/checkout' ? ' class="bad"' : ''}><h3>${icon('browser')}${read(path)}<small>${stayed}</small></h3>${all_.map(did).join('')}</li>`).join('')}</ol></div>
<div class="blk c7 bad" id="pressed">${trace(0)}</div>`

export function startWeb() {
  const presses = all<HTMLButtonElement>('#visit [data-press]'), out = one('#pressed')
  for (const press of presses) press.addEventListener('click', () => {
    const index = Number(press.dataset.press)
    for (const each of presses) each.setAttribute('aria-pressed', String(each === press))
    out.innerHTML = trace(index)
    say(`The trace of ${TRACES[index]!.at}, ${TRACES[index]!.steps[0]![4]} ms`)
  })
}
